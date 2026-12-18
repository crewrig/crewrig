// tiers.ts — the tiers the budget check projects, and the contexts that select each tier's jobs
// (spec 0147 R1, R43).
//
// Usage: imported by scripts/ci-budget-check.ts and scripts/lib/ci-budget/refresh.ts (never run directly).
// queue is checked: its context is a merge_group event, so the 4 pull-request-only jobs drop out and the
//   rest of the set runs (the reference run is run 50287586393, 62 jobs). draft and ready are declared and
//   skipped with their reason until tier detection lands (#2423): every pull request runs the queue set.
// tierGuard() fails while pr-scope exposes a `tier` output and a tier is still skipped, so the skip cannot
//   outlive the change that makes the tiers distinguishable.
// Finding format: each finding is one line, returned to the caller, which prints it.

import { CANONICAL_REPOSITORY, type IfContext } from "../ci-push/gha-if.ts";
import type { TierName } from "./data.ts";
import { BUILD_WORKFLOW, parseWorkflow } from "./graph.ts";

export type TierPlan =
  | { readonly tier: TierName; readonly checked: true; readonly context: IfContext }
  | { readonly tier: TierName; readonly checked: false; readonly reason: string };

const UNDISTINGUISHED = "tiers not distinguishable until #2423 (spec 0147 R1)";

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
};

export const TIER_PLANS: readonly TierPlan[] = [
  { tier: "draft", checked: false, reason: UNDISTINGUISHED },
  { tier: "ready", checked: false, reason: UNDISTINGUISHED },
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

/** Findings when pr-scope exposes a `tier` output while some tier is still skipped (spec 0147 R1). */
export function tierGuard(buildText: string): string[] {
  const exposed = scopeOutputs(parseWorkflow(buildText, BUILD_WORKFLOW)).includes("tier");
  const skipped = TIER_PLANS.filter((plan) => !plan.checked).map((plan) => plan.tier);
  if (!exposed || skipped.length === 0) return [];
  return [
    `pr-scope exposes a tier output, but ${skipped.join(" and ")} is still skipped: check the tiers in TIER_PLANS (ci-budget tiers.ts)`,
  ];
}
