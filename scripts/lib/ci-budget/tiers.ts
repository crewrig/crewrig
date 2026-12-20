// tiers.ts — the tiers the budget check projects, and the contexts that select each tier's jobs
// (spec 0147 R1, R43; spec 0287 R36).
//
// Usage: imported by scripts/ci-budget-check.ts and scripts/lib/ci-budget/refresh.ts (never run directly).
// All three tiers are checked (ADR-0030 decision 1, issue #2423). Each context is the worst case of its tier: pr-scope
//   succeeded with the tier output and spec-only false, push-dedupe is skipped, gate, ratchet and lint-typescript
//   succeeded, and every Linux group is selected (`selected: all`).
//   draft and ready are pull-request contexts. The windows caller is skipped under draft, and under ready it runs and
//   its five queue-only successors skip (R36). The reuse of a draft result (spec 0287 R38, issue #2492) is not projected:
//   the pr-scope output `reuse` is the empty string, so every job of the ready set is projected, as R41 requires.
//   queue is a merge_group context: its jobs are the full unfiltered set.
// The four pull-request-only jobs (governance / grep-anti-patterns, governance / check-skill-versions, governance /
//   check-spec-id-reserved, integration / skill-evals-attestation) run under draft and ready only. Their durations are
//   provisional entries of ci/ci-durations.json: spec 0147 R39 never samples them.
// tierGuard() fails while pr-scope exposes a `tier` output and a tier of the given plans is still skipped, so a skip
//   cannot outlive the change that makes the tiers distinguishable.
// Finding format: each finding is one line, returned to the caller, which prints it.

import { CANONICAL_REPOSITORY, type IfContext } from "../ci-push/gha-if.ts";
import type { TierName } from "./data.ts";
import { BUILD_WORKFLOW, parseWorkflow } from "./graph.ts";

export type TierPlan =
  | { readonly tier: TierName; readonly checked: true; readonly context: IfContext }
  | { readonly tier: TierName; readonly checked: false; readonly reason: string };

/**
 * The context of a merge-queue run: its jobs are the full unfiltered set. `push-dedupe` is skipped here (it runs
 * on a push only, spec 0287 R34), so the `if:` of gate and windows evaluate with it skipped, and no job of the
 * dedupe lands on the queue critical path. gate, ratchet and lint-typescript succeed (the projection is the green
 * run), so the explicit condition of the four Linux callers (spec 0287 R34) lets them run as before.
 */
export const QUEUE_CONTEXT: IfContext = {
  event_name: "merge_group",
  ref: "refs/heads/gh-readonly-queue/main/budget",
  ref_name: "gh-readonly-queue/main/budget",
  repository: CANONICAL_REPOSITORY,
  needs: {
    "push-dedupe": { result: "skipped" },
    gate: { result: "success" },
    ratchet: { result: "success" },
    "lint-typescript": { result: "success" },
  },
  // Spec 0287 R28 (issue #2475): the selection input of the Windows callee, `all` on the queue (every job runs).
  inputs: { selected: "all" },
};

/**
 * The context of a pull request whose tier is `tier` (spec 0287 R35, R36): a PR merge ref, pr-scope succeeded with
 * a tier output and spec-only false (so the windows condition of R23 is decided by the tier alone), every Linux
 * group selected, the worst case of the tier, and no reuse (`reuse` the empty string, R41: the fallback that runs
 * the full ready set is the projected run).
 */
function pullRequestContext(tier: "draft" | "ready"): IfContext {
  return {
    event_name: "pull_request",
    ref: "refs/pull/1/merge",
    ref_name: "1/merge",
    repository: CANONICAL_REPOSITORY,
    needs: {
      "pr-scope": {
        result: "success",
        outputs: { "spec-only": "false", tier, selected: "all", reuse: "" },
      },
      "push-dedupe": { result: "skipped" },
      gate: { result: "success" },
      ratchet: { result: "success" },
      "lint-typescript": { result: "success" },
    },
    inputs: { selected: "all", tier },
  };
}

export const DRAFT_CONTEXT: IfContext = pullRequestContext("draft");
export const READY_CONTEXT: IfContext = pullRequestContext("ready");

export const TIER_PLANS: readonly TierPlan[] = [
  { tier: "draft", checked: true, context: DRAFT_CONTEXT },
  { tier: "ready", checked: true, context: READY_CONTEXT },
  { tier: "queue", checked: true, context: QUEUE_CONTEXT },
];

/** The contexts of the checked tiers, in tier order. */
export function checkedContexts(): IfContext[] {
  return TIER_PLANS.flatMap((plan) => (plan.checked ? [plan.context] : []));
}

function scopeOutputs(build: Record<string, unknown>): string[] {
  const jobs: unknown = build.jobs;
  if (typeof jobs !== "object" || jobs === null) return [];
  const scope: unknown = (jobs as Record<string, unknown>)["pr-scope"];
  if (typeof scope !== "object" || scope === null) return [];
  const outputs: unknown = (scope as Record<string, unknown>).outputs;
  if (typeof outputs !== "object" || outputs === null) return [];
  return Object.keys(outputs);
}

/** Findings when pr-scope exposes a `tier` output while a tier of `plans` is still skipped (spec 0147 R1). */
export function tierGuard(buildText: string, plans: readonly TierPlan[] = TIER_PLANS): string[] {
  const exposed = scopeOutputs(parseWorkflow(buildText, BUILD_WORKFLOW)).includes("tier");
  const skipped = plans.filter((plan) => !plan.checked).map((plan) => plan.tier);
  if (!exposed || skipped.length === 0) return [];
  return [
    `pr-scope exposes a tier output, but ${skipped.join(" and ")} is still skipped: check the tiers in TIER_PLANS (ci-budget tiers.ts)`,
  ];
}
