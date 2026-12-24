// orphans.ts — the one plan of the sync over its strict and regenerable directory entries, made
// before the guard and before any write (spec 0064 R7-R13, #2575). The upstream members, the
// tracked orphans and the collisions are listed and classified here once: dirty.ts refuses from
// the plan and apply.ts acts on it, so nothing is reclassified after a restore. Each git call keeps
// the working directory of the call it replaces (CWD RULE, types.ts): the upstream listing and the
// history lookups run in the process cwd, the tracked listing in REPO_DIR.

import { lstatSync, readdirSync, type Stats } from "node:fs";
import { headBlob, objectTypeAtFetchHead, upstreamVersions, workingBlob } from "./blobs.ts";
import { git, nulFields } from "./git.ts";
import { excludedChildrenOf, isUnderExcluded } from "./manifest.ts";
import { isOrgComponentOutput } from "./org-components.ts";
import { type Ctx, SyncExit } from "./types.ts";

export type Policy = "strict" | "regenerable";

/** A file's content against upstream's history and the adopter's HEAD (spec 0064 R7). */
export type Verdict = "behind" | "edited" | "committed" | "uncommitted";

/** A working-tree file the plan governs, with the directory entry that claimed it (the first in manifest order). */
export interface Planned {
  readonly path: string;
  readonly entry: string;
  readonly policy: Policy;
  readonly verdict: Verdict;
}

/** A local directory where upstream now ships a file. `held` lists its files, for a regenerable entry only. */
export interface DirCollision {
  readonly path: string;
  readonly entry: string;
  readonly policy: Policy;
  readonly held: readonly Planned[];
}

export interface OrphanPlan {
  /** Upstream files under each directory entry, keyed by the entry path, as listed at FETCH_HEAD. */
  readonly members: ReadonlyMap<string, readonly string[]>;
  /** Tracked files upstream lacks: removed, kept, or refused by dirty.ts. */
  readonly orphans: readonly Planned[];
  /** Local files where upstream now ships a directory. */
  readonly fileCollisions: readonly Planned[];
  readonly dirCollisions: readonly DirCollision[];
  /** Every path a collision names. A collision is never an orphan and never a local modification. */
  readonly collided: ReadonlySet<string>;
}

/** A verdict whose content exists nowhere else: the sync reports it when it removes or replaces the file. */
export const heldEdit = (verdict: Verdict): boolean =>
  verdict === "edited" || verdict === "uncommitted";

const isPolicy = (policy: string): policy is Policy =>
  policy === "strict" || policy === "regenerable";

function lstatOf(full: string): Stats | undefined {
  try {
    return lstatSync(full);
  } catch {
    return undefined;
  }
}

/** Spec 0064 R12: the files of an entry could not be listed, so the sync stops before any write. */
function unlistable(ctx: Ctx, entry: string): never {
  ctx.err(`Error: cannot list the files of '${entry}'. Run the sync from the repository root.`);
  throw new SyncExit(1);
}

// Both listings are `-z`: a name with a non-ASCII byte is C-quoted otherwise, and would match no file.
function upstreamMembers(ctx: Ctx, entry: string): string[] {
  const result = git(["ls-tree", "-r", "-z", "--name-only", "FETCH_HEAD", "--", `${entry}/`]);
  const members = nulFields(result.stdout);
  if (result.status !== 0 || members.length === 0) unlistable(ctx, entry);
  return members;
}

function trackedFiles(ctx: Ctx, entry: string): string[] {
  const result = git(["ls-files", "-z", "--", `${entry}/`], { cwd: ctx.repoDir });
  if (result.status !== 0) unlistable(ctx, entry);
  return nulFields(result.stdout);
}

/** Every file under `dir` on disk, links not followed, untracked and ignored files included. */
function filesUnder(ctx: Ctx, dir: string): string[] {
  const found: string[] = [];
  const visit = (rel: string): void => {
    for (const child of readdirSync(`${ctx.repoDir}/${rel}`, { withFileTypes: true })) {
      if (child.isDirectory()) visit(`${rel}/${child.name}`);
      else found.push(`${rel}/${child.name}`);
    }
  };
  visit(dir);
  return found.sort();
}

function classify(ctx: Ctx, path: string, entry: string, policy: Policy): Planned {
  const sha = workingBlob(`${ctx.repoDir}/${path}`);
  const versions = upstreamVersions(path);
  let verdict: Verdict;
  if (versions.includes(sha)) verdict = "behind";
  else if (versions.length > 0) verdict = "edited";
  else verdict = sha !== "" && sha === headBlob(path) ? "committed" : "uncommitted";
  return { path, entry, policy, verdict };
}

/**
 * The policy that governs a local directory upstream now replaces with a file. A regenerable entry
 * replaces it only when no manifest entry lies at or under it: an excluded org path (spec 0064 R4)
 * or an adopt-on-edit child is never deleted silently, so such a directory takes the strict rules.
 * A local file at a collision takes the policy of its entry.
 */
function directoryPolicy(ctx: Ctx, policy: Policy, dir: string): Policy {
  const holdsEntry = ctx.entries.some(
    (entry) => entry.path === dir || entry.path.startsWith(`${dir}/`),
  );
  return policy === "regenerable" && !holdsEntry ? "regenerable" : "strict";
}

/** The first ancestor of `member` that exists and is not a directory, the entry path included (spec 0064 R11). */
function blockerOf(ctx: Ctx, entry: string, member: string): string | undefined {
  const parts = member.split("/");
  for (let depth = entry.split("/").length; depth < parts.length; depth++) {
    const ancestor = parts.slice(0, depth).join("/");
    const stat = lstatOf(`${ctx.repoDir}/${ancestor}`);
    if (stat === undefined) return undefined;
    if (!stat.isDirectory()) return ancestor;
  }
  return undefined;
}

/** True when `file` and an upstream member differ only by case and are one file on disk (spec 0064 R13). */
function isSameFileAsMember(
  ctx: Ctx,
  file: string,
  byLower: ReadonlyMap<string, readonly string[]>,
): boolean {
  const own = lstatOf(`${ctx.repoDir}/${file}`);
  if (own === undefined) return false;
  return (byLower.get(file.toLowerCase()) ?? []).some((member) => {
    const other = lstatOf(`${ctx.repoDir}/${member}`);
    return other !== undefined && other.dev === own.dev && other.ino === own.ino;
  });
}

/** Lists and classifies every strict and regenerable directory entry; throws SyncExit(1) before any write. */
export function planOrphans(ctx: Ctx): OrphanPlan {
  const members = new Map<string, readonly string[]>();
  const orphans: Planned[] = [];
  const fileCollisions: Planned[] = [];
  const dirCollisions: DirCollision[] = [];
  const collided = new Set<string>();
  const seen = new Set<string>();

  for (const { path, policy } of ctx.entries) {
    // A phantom entry or a blob entry has no members; the apply loop owns its warning.
    if (!isPolicy(policy) || objectTypeAtFetchHead(path) !== "tree") continue;
    const upstream = upstreamMembers(ctx, path);
    members.set(path, upstream);
    const excluded = excludedChildrenOf(ctx.entries, path);

    for (const member of upstream) {
      if (isUnderExcluded(excluded, member) || collided.has(member)) continue;
      const blocker = blockerOf(ctx, path, member);
      if (blocker !== undefined && !collided.has(blocker)) {
        collided.add(blocker);
        fileCollisions.push(classify(ctx, blocker, path, policy));
      }
      if (lstatOf(`${ctx.repoDir}/${member}`)?.isDirectory() === true) {
        collided.add(member);
        const effective = directoryPolicy(ctx, policy, member);
        const held =
          effective === "regenerable"
            ? filesUnder(ctx, member).map((file) => classify(ctx, file, path, effective))
            : [];
        dirCollisions.push({ path: member, entry: path, policy: effective, held });
      }
    }

    const upstreamSet = new Set(upstream);
    const byLower = new Map<string, string[]>();
    for (const member of upstream) {
      const key = member.toLowerCase();
      byLower.set(key, [...(byLower.get(key) ?? []), member]);
    }
    const covered = (file: string): boolean =>
      collided.has(file) || dirCollisions.some((dir) => file.startsWith(`${dir.path}/`));

    for (const file of trackedFiles(ctx, path)) {
      if (seen.has(file)) continue;
      seen.add(file);
      if (isUnderExcluded(excluded, file) || upstreamSet.has(file) || covered(file)) continue;
      // Spec 0204: keep compiled outputs of active organization-tier components.
      if (isOrgComponentOutput(ctx, file) || isSameFileAsMember(ctx, file, byLower)) continue;
      const stat = lstatOf(`${ctx.repoDir}/${file}`);
      if (stat === undefined || stat.isDirectory()) continue;
      orphans.push(classify(ctx, file, path, policy));
    }
  }
  return { members, orphans, fileCollisions, dirCollisions, collided };
}
