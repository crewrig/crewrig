// classes.ts — the per-class job-count guard of spec 0147 R47 (ci/ci-budget.yml, per_class_jobs).
//
// Usage: imported by scripts/ci-budget-check.ts (never run directly).
//   checkClasses(entries, deps) -> { rows, failures, warnings }
// Method, per entry: a reference that is not tracked by git fails, with no row. Otherwise the synthetic pull request
//   whose only changed file is the reference gets its selection from planAll (scripts/lib/ci-paths-gate/plan.ts, the
//   real selector) and its spec-only output from classify (scripts/ci-pr-scope.ts). Both are written into a copy of
//   the draft and of the ready context (tiers.ts), and runningIds() of graph.ts counts the jobs that start under each
//   (the orchestration jobs included; a job's duration plays no part). A count over its maximum fails; a count under
//   it warns, naming the count the maximum can be lowered to; a count equal to it passes.
// Inputs are injected (ClassDeps), so the check runs offline: the caller reads the reference, the graph and the
//   tracked files.
// Finding format: each finding is one line, returned to the caller, which prints it.

import { classify } from "../../ci-pr-scope.ts";
import { planAll } from "../ci-paths-gate/plan.ts";
import type { IfContext } from "../ci-push/gha-if.ts";
import type { ClassBudget } from "./data.ts";
import { type Graph, runningIds } from "./graph.ts";
import { DRAFT_CONTEXT, READY_CONTEXT } from "./tiers.ts";

export interface ClassDeps {
  /** The text of the capability reference (ci/capabilities/), read once by the caller. */
  readonly refText: string;
  /** The committed needs graph of build.yml and its reusable workflows (graph.ts loadGraph). */
  readonly graph: Graph;
  /** Whether a repository-relative path is tracked by git. */
  readonly isTracked: (rel: string) => boolean;
}

/** One checked class: its counts under each tier beside its maxima. */
export interface ClassRow {
  readonly class: string;
  readonly reference: string;
  readonly draft: number;
  readonly ready: number;
  readonly maxDraft: number;
  readonly maxReady: number;
}

export interface ClassReport {
  readonly rows: readonly ClassRow[];
  readonly failures: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * A copy of a pull-request context, with the selection and the spec-only output of the one-file change. The selection
 * is written to pr-scope's `selected` output (spec 0287 R28, read by ratchet and lint-typescript) and to the selection
 * input of the Windows callee.
 */
function withChange(base: IfContext, selected: string, specOnly: string): IfContext {
  const ctx = structuredClone(base);
  const scope = ctx.needs?.["pr-scope"];
  if (scope?.outputs === undefined)
    throw new Error("the pull-request context has no pr-scope outputs");
  scope.outputs["spec-only"] = specOnly;
  scope.outputs["selected"] = selected;
  ctx.inputs = { ...ctx.inputs, selected };
  return ctx;
}

/** The jobs that start under the draft and under the ready tier when `reference` is the only changed file. */
export async function countClass(
  reference: string,
  deps: ClassDeps,
): Promise<{ readonly draft: number; readonly ready: number }> {
  const plan = await planAll(deps.refText, "pull_request", "", async () => `${reference}\n`);
  const specOnly = classify("pull_request", [reference]);
  const count = (base: IfContext): number =>
    runningIds(deps.graph, withChange(base, plan.selected, specOnly)).length;
  return { draft: count(DRAFT_CONTEXT), ready: count(READY_CONTEXT) };
}

function judge(
  cls: string,
  tier: "draft" | "ready",
  count: number,
  max: number,
  failures: string[],
  warnings: string[],
): void {
  if (count > max)
    failures.push(
      `class '${cls}' ${tier} tier starts ${count} jobs, exceeding its maximum of ${max} (per_class_jobs)`,
    );
  else if (count < max)
    warnings.push(
      `class '${cls}' ${tier} tier starts ${count} jobs, below its maximum of ${max}: the maximum can be lowered to ${count} (per_class_jobs)`,
    );
}

/** The rows and findings of the per-class guard, in the order of `entries` (spec 0147 R47). */
export async function checkClasses(
  entries: readonly ClassBudget[],
  deps: ClassDeps,
): Promise<ClassReport> {
  const rows: ClassRow[] = [];
  const failures: string[] = [];
  const warnings: string[] = [];
  for (const entry of entries) {
    if (!deps.isTracked(entry.reference)) {
      failures.push(
        `class '${entry.class}' reference '${entry.reference}' is not tracked by git (per_class_jobs)`,
      );
      continue;
    }
    const counts = await countClass(entry.reference, deps);
    rows.push({
      class: entry.class,
      reference: entry.reference,
      draft: counts.draft,
      ready: counts.ready,
      maxDraft: entry.draft,
      maxReady: entry.ready,
    });
    judge(entry.class, "draft", counts.draft, entry.draft, failures, warnings);
    judge(entry.class, "ready", counts.ready, entry.ready, failures, warnings);
  }
  return { rows, failures, warnings };
}
