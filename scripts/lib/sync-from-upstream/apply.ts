// apply.ts — the per-policy apply loop of scripts/sync-from-upstream.sh (spec 0253 R19-R21).
// `git restore --source=FETCH_HEAD --worktree` neither stages nor commits. The loop acts on the
// OrphanPlan of orphans.ts: it clears the paths upstream now needs, restores the members, then
// removes or keeps the orphans of each entry. A strict edit never reaches it (dirty.ts refuses).

import { rmSync } from "node:fs";
import { gitInherit } from "./git.ts";
import {
  blobEntryDecision,
  blobSha,
  objectTypeAtFetchHead,
  resolvesAtFetchHead,
  strictBlobIsDirty,
  writeMarker,
} from "./blobs.ts";
import { excludedChildrenOf, isUnderExcluded, pathspecFor } from "./manifest.ts";
import { heldEdit, type OrphanPlan, type Planned } from "./orphans.ts";
import { reconcileDir } from "./reconcile.ts";
import { SyncExit, type Ctx } from "./types.ts";

/** An unguarded `git restore` under `set -e`: git's own output, and its status ends the run. */
function restore(args: readonly string[]): void {
  const status = gitInherit(["restore", "--source=FETCH_HEAD", "--worktree", "--", ...args]);
  if (status !== 0) throw new SyncExit(status);
}

function warnPhantom(ctx: Ctx, path: string): void {
  ctx.err(`Warning: skipping manifest entry absent from upstream: ${path}`);
}

/** Spec 0064 R11: a path upstream now needs is cleared before any restore writes into it. */
function clearCollisions(ctx: Ctx, plan: OrphanPlan): void {
  for (const file of plan.fileCollisions) {
    if (file.policy === "regenerable" && heldEdit(file.verdict)) {
      ctx.out(`Replaced (path taken upstream, held a local edit): ${file.path}`);
    }
    rmSync(`${ctx.repoDir}/${file.path}`, { force: true });
  }
  for (const dir of plan.dirCollisions) {
    // A strict directory collision is refused by dirty.ts before this runs.
    if (dir.policy !== "regenerable") continue;
    for (const held of dir.held) {
      if (heldEdit(held.verdict)) {
        ctx.out(`Replaced (path taken upstream, held a local edit): ${held.path}`);
      }
    }
    rmSync(`${ctx.repoDir}/${dir.path}`, { recursive: true, force: true });
  }
}

/** Spec 0064 R2, R10: an orphan is removed, or kept and reported while it is uncommitted. */
function settle(ctx: Ctx, orphan: Planned): void {
  if (orphan.verdict === "uncommitted") {
    ctx.out(
      `Preserved (not in upstream, uncommitted; move it outside the core-layer paths, a later sync removes it once committed): ${orphan.path}`,
    );
    return;
  }
  rmSync(`${ctx.repoDir}/${orphan.path}`, { force: true });
  ctx.out(
    orphan.verdict === "edited"
      ? `Removed (upstream-deleted, held a local edit): ${orphan.path}`
      : `Removed (upstream-deleted): ${orphan.path}`,
  );
}

/** `strict` / `regenerable`: restore from FETCH_HEAD, then settle the orphans the plan holds for the entry. */
function applyRestoring(ctx: Ctx, path: string, policy: string, plan: OrphanPlan): void {
  const upstream = plan.members.get(path);
  if (upstream === undefined) {
    if (!resolvesAtFetchHead(path)) {
      warnPhantom(ctx, path);
      return;
    }
    if (policy === "regenerable" && strictBlobIsDirty(ctx, path)) {
      ctx.out(`Restored (diverged, regenerable): ${path}`);
    }
    restore(pathspecFor(ctx.entries, path));
    return;
  }
  const excluded = excludedChildrenOf(ctx.entries, path);
  // Spec 0059 R3-R4: every upstream member individually, so new-in-upstream files appear.
  for (const member of upstream) {
    if (isUnderExcluded(excluded, member)) continue;
    // Spec 0199 R42/R48: reported BEFORE the restore, afterwards the member no longer looks dirty.
    // A collision is replaced, not diverged (spec 0064 R11).
    if (policy === "regenerable" && !plan.collided.has(member) && strictBlobIsDirty(ctx, member)) {
      ctx.out(`Restored (diverged, regenerable): ${member}`);
    }
    restore([member]);
  }
  for (const orphan of plan.orphans) {
    if (orphan.entry === path) settle(ctx, orphan);
  }
}

/** `adopt-on-edit`: directory entries reconcile member by member, blob entries use the two-tier decision. */
function applyAdoptOnEdit(ctx: Ctx, path: string): void {
  if (!resolvesAtFetchHead(path)) {
    warnPhantom(ctx, path);
    return;
  }
  if (objectTypeAtFetchHead(path) === "tree") {
    if (ctx.isShallow) {
      ctx.err(
        `Warning: refusing to reconcile adopt-on-edit directory '${path}' on a shallow clone.`,
      );
      ctx.err("         History-based add/delete decisions cannot be trusted (a truncated history");
      ctx.err("         can hide an old deletion and wrongly re-add a file). Run sync from a full");
      ctx.err(`         (non-shallow) clone to reconcile '${path}'.`);
      return;
    }
    reconcileDir(ctx, path);
    return;
  }
  const { decision, current } = blobEntryDecision(ctx, path);
  if (decision === "update") {
    restore(pathspecFor(ctx.entries, path));
    // Refresh the marker so subsequent syncs short-circuit on Tier 1.
    const newSha = blobSha(ctx, path);
    if (newSha !== "") writeMarker(ctx, path, newSha);
    return;
  }
  // Freeze marker = the adopter's OWN current blob, never an upstream one.
  if (current !== "") writeMarker(ctx, path, current);
  ctx.err(`Preserved (adopter customisation): ${path}`);
}

export function applyPolicies(ctx: Ctx, plan: OrphanPlan): void {
  clearCollisions(ctx, plan);
  for (const { path, policy } of ctx.entries) {
    switch (policy) {
      case "excluded":
        break; // Org-owned: never touched.
      case "strict":
      case "regenerable":
        applyRestoring(ctx, path, policy, plan);
        break;
      case "adopt-on-edit":
        applyAdoptOnEdit(ctx, path);
        break;
      default:
        ctx.err(`Error: unknown policy '${policy}' for path '${path}' in ${ctx.manifestPath}`);
        throw new SyncExit(1);
    }
  }
}
