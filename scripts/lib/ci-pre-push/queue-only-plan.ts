// queue-only-plan.ts — the queue set, the pull request selection and the base of `ci:queue-only` (spec 0279 R24b, R24c).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly); loads js-yaml through the reference
//   reader, so it is imported only after the node_modules check.
// Exit: none. resolveBase and planQueueOnly throw QueueOnlyError, whose message names the cause and the fix.
// Never fetches: the base is resolved locally, and an unresolved base fails closed (R24c), with no fallback.

import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { planAll } from "../ci-paths-gate/plan.ts";
import {
  ReferenceReadError,
  docOf,
  readCapabilities,
  readReference,
} from "../ci-parity/reference-read.ts";
import type { CapRecord } from "../ci-parity/state.ts";
import { parse } from "../yq-accessors/index.ts";
import {
  changedFiles as committedChanges,
  mergeBaseSha,
  refResolves,
  targetRef,
} from "./select.ts";
import { QueueOnlyError } from "./queue-only-types.ts";

/** The base of this run: the target, its commit, HEAD, the merge-base, the committed changes and the ancestry. */
export interface Base {
  target: string;
  targetSha: string;
  headSha: string;
  mergeBase: string;
  /** Committed changes of HEAD against the merge-base with the target (never uncommitted ones). */
  files: string[];
  /** True when the target commit is an ancestor of HEAD: there is nothing to merge, the tree is HEAD. */
  ancestor: boolean;
}

/** The queue set and what the pull request run selects of it (R24b, R24c). */
export interface QueuePlan {
  /** The queue members: group set and a push trigger (R24b), in reader order. */
  members: string[];
  /** The members that planAll selects for the pull request run. */
  prSelected: string[];
  /** The members the pull request run skips: the set this task runs. */
  queueOnly: string[];
}

/** The git call planAll makes for a pull request, the only one the adapter answers (gate.ts changedFiles). */
const PR_DIFF = ["diff", "--name-only", "HEAD^1", "HEAD"] as const;

const FETCH_FIX =
  "fix: fetch the base (git fetch origin main), or set CREWRIG_PRE_PUSH_BASE to a ref that resolves here";

function gitOut(repo: string, args: readonly string[]): string {
  try {
    return execFileSync("git", [...args], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new QueueOnlyError(
      `git ${args.join(" ")} failed in ${repo}: fix: run the task from a CrewRig checkout`,
    );
  }
}

/** The reference of `repo`: its text (for planAll) and the capability records (for the queue set). */
export function loadReference(repo: string): { text: string; caps: CapRecord[] } {
  try {
    const ref = readReference(repo);
    return { text: ref.text, caps: readCapabilities(docOf(ref)) };
  } catch (err) {
    if (err instanceof ReferenceReadError) throw new QueueOnlyError(err.format());
    throw new QueueOnlyError(
      `cannot read the CI capability reference of ${repo}: ${err instanceof Error ? err.message : String(err)}; fix: restore ci/capabilities/ from the repository`,
    );
  }
}

/** The queue set (R24b): the capabilities with a non-empty group and a push trigger, in reader order. */
export function queueSet(caps: readonly CapRecord[]): string[] {
  return caps
    .filter((c) => c.group !== "" && c.triggers.some((t) => t.kind === "push"))
    .map((c) => c.id);
}

/**
 * The git adapter of planAll for a pull request: it answers exactly `PR_DIFF` with `files`, one per line, and throws
 * on any other call (planAll turns the throw into a fail-open reason, which planQueueOnly refuses).
 */
export function diffAdapter(files: readonly string[]): (a: string[]) => Promise<string> {
  return async (a) => {
    if (a.length === PR_DIFF.length && a.every((v, i) => v === PR_DIFF[i])) return files.join("\n");
    throw new QueueOnlyError(
      `internal: the queue-only diff adapter answers ${PR_DIFF.join(" ")} only, not ${a.join(" ")}`,
    );
  };
}

/**
 * The queue set, the members the pull request selection selects, and the queue-only set (their difference), with
 * the selection of planAll (R24c). A fail-open plan throws: an empty complement must never be silent.
 */
export async function planQueueOnly(refText: string, files: readonly string[]): Promise<QueuePlan> {
  const plan = await planAll(refText, "pull_request", "", diffAdapter(files));
  if (plan.failOpen !== undefined)
    throw new QueueOnlyError(
      `cannot decide the pull request selection: ${plan.failOpen}; ${FETCH_FIX}`,
    );
  const members = queueSet(readCapabilities(parse(refText)));
  const prSelected = members.filter((id) => plan.decisions[id] === true);
  return { members, prSelected, queueOnly: members.filter((id) => plan.decisions[id] !== true) };
}

function isAncestor(repo: string, ancestor: string, descendant: string): boolean {
  const r = spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
    cwd: repo,
    stdio: "ignore",
  });
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  throw new QueueOnlyError(
    `git merge-base --is-ancestor failed in ${repo}: fix: check the repository state`,
  );
}

/**
 * The base of this run, resolved locally (R24c). An unresolved target or merge-base throws, naming the fix; nothing
 * is fetched, and there is no fallback to every capability.
 */
export function resolveBase(top: string, env: NodeJS.ProcessEnv = process.env): Base {
  const target = targetRef(env);
  if (!refResolves(top, target))
    throw new QueueOnlyError(`the target ref '${target}' does not resolve locally: ${FETCH_FIX}`);
  const targetSha = gitOut(top, ["rev-parse", "--verify", `${target}^{commit}`]);
  const headSha = gitOut(top, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const mergeBase = mergeBaseSha(top, target);
  if (mergeBase === null)
    throw new QueueOnlyError(
      `no merge-base between HEAD and '${target}': fix: rebase the branch on '${target}' (a shallow clone needs git fetch --unshallow)`,
    );
  const changed = committedChanges(top, target, "HEAD", true);
  if (changed.reason !== null) throw new QueueOnlyError(`${changed.reason}; ${FETCH_FIX}`);
  return {
    target,
    targetSha,
    headSha,
    mergeBase,
    files: changed.files,
    ancestor: isAncestor(top, targetSha, headSha),
  };
}

/** The common git directory of the checkout, absolute (the container mounts it read-only, R24i4). */
export function gitCommonDir(top: string): string {
  return path.resolve(top, gitOut(top, ["rev-parse", "--git-common-dir"]));
}
