// classify.ts — pure outcome classes of GitHub Actions workflow runs (ticket #2414, Part A).
//
// Usage: imported by scripts/ci-run-outcomes.ts (never run directly).
// Classes (docs/ci-run-outcomes.md is the reference):
//   failed           a job or a step with conclusion failure or timed_out, whatever the run conclusion.
//                    A run cancelled by cancel-on-failure carries a failing composite step
//                    (`Run ./.github/actions/ci-job`) while its jobs read `cancelled`.
//                    Exception (issue #2642): a replaced run whose only failing unit sits in the job
//                    `ci-result` is superseded, since ci-result fails on the cancelled jobs it needs.
//   superseded       cancelled, no failing unit other than in `ci-result`, and a newer run of the same
//                    workflow on the same head branch and head repository started after this run started
//                    and before this run's updated_at (a push replaced it).
//   cancelled-other  any other cancellation (a manual cancel, a timeout of the cancel itself).
//   passed           conclusion success and no failing unit.
//   pending          status is not completed; excluded from every rate.
//   unknown          the job listing could not be read (a fetch gap) or the conclusion is none of the
//                    above; excluded from every rate.
// Finding format: none; the functions return values or throw nothing.
//
// Static imports: none. Types only; the module is pure.

/** The four outcome classes that enter the rates, in the order of the report. */
export type OutcomeClass = "passed" | "failed" | "superseded" | "cancelled-other";

/** Every class a run can receive. */
export type RunClass = OutcomeClass | "pending" | "unknown";

export const OUTCOME_CLASSES: readonly OutcomeClass[] = [
  "passed",
  "failed",
  "superseded",
  "cancelled-other",
];

export interface StepRecord {
  readonly name: string;
  readonly conclusion: string | null;
}

export interface JobRecord {
  readonly id: number;
  readonly name: string;
  readonly conclusion: string | null;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly steps?: readonly StepRecord[];
}

export interface RunRecord {
  readonly id: number;
  readonly workflow_id: number;
  readonly event?: string;
  readonly status: string | null;
  readonly conclusion: string | null;
  readonly head_branch: string | null;
  readonly head_repository?: { readonly full_name: string } | null;
  readonly run_started_at: string | null;
  readonly updated_at: string;
  readonly created_at: string;
}

/** A run and the jobs read for it; `jobs` is null when the listing stayed unreadable (a gap). */
export interface Entry {
  readonly class: RunClass;
  readonly jobs: readonly JobRecord[] | null;
}

export interface ClassRow {
  readonly class: OutcomeClass;
  readonly runs: number;
  /** Runs of this class over the classified runs, 4 decimals. */
  readonly share: number;
  readonly runnerMinutes: number;
  /** Runner-minutes of this class over the classified runner-minutes, 4 decimals. */
  readonly minuteShare: number;
}

export interface Summary {
  readonly rows: readonly ClassRow[];
  readonly classified: number;
  readonly runnerMinutes: number;
  readonly pending: number;
  readonly unknown: number;
}

const FAILING = new Set(["failure", "timed_out"]);
// A run can also end failed without a failing job or step (the workflow did not start).
const FAILING_RUN = new Set(["failure", "timed_out", "startup_failure"]);
// GitHub reports a job that never started with a zero-time start: durations from before 2000 are dropped.
const EPOCH_FLOOR = Date.UTC(2000, 0, 1);
const MINUTE_MS = 60_000;

function millis(stamp: string | null | undefined): number | undefined {
  if (stamp === null || stamp === undefined) return undefined;
  const value = Date.parse(stamp);
  return Number.isNaN(value) ? undefined : value;
}

function repoOf(run: RunRecord): string {
  return run.head_repository?.full_name ?? "";
}

const AGGREGATE_JOB = "ci-result";

function failingJob(job: JobRecord): boolean {
  return (
    FAILING.has(job.conclusion ?? "") ||
    (job.steps ?? []).some((step) => FAILING.has(step.conclusion ?? ""))
  );
}

function hasFailingUnit(run: RunRecord, jobs: readonly JobRecord[]): boolean {
  if (FAILING_RUN.has(run.conclusion ?? "")) return true;
  return jobs.some(failingJob);
}

function supersededBy(run: RunRecord, sameBranchRuns: readonly RunRecord[]): boolean {
  const start = millis(run.run_started_at);
  const end = millis(run.updated_at);
  if (start === undefined || end === undefined) return false;
  return sameBranchRuns.some((other) => {
    const otherStart = millis(other.run_started_at);
    return (
      other.id !== run.id &&
      other.workflow_id === run.workflow_id &&
      other.head_branch === run.head_branch &&
      repoOf(other) === repoOf(run) &&
      otherStart !== undefined &&
      otherStart > start &&
      otherStart < end
    );
  });
}

/**
 * A cancelled run that a newer run replaced, whose only failing units sit in `ci-result` (issue #2642). The job
 * fails on the cancelled jobs it needs, so its failure alone is the cancellation's, not a defect.
 */
function replacedWithAggregateFailure(
  run: RunRecord,
  jobs: readonly JobRecord[],
  sameBranchRuns: readonly RunRecord[],
): boolean {
  if (run.conclusion !== "cancelled" || !supersededBy(run, sameBranchRuns)) return false;
  const failing = jobs.filter(failingJob);
  return failing.length > 0 && failing.every((job) => job.name === AGGREGATE_JOB);
}

/** The class of one run. `sameBranchRuns` is the listed window; the same-branch filter is applied here too. */
export function classifyRun(
  run: RunRecord,
  jobs: readonly JobRecord[] | null,
  sameBranchRuns: readonly RunRecord[],
): RunClass {
  if (run.status !== "completed") return "pending";
  if (jobs === null) return "unknown";
  if (hasFailingUnit(run, jobs) && !replacedWithAggregateFailure(run, jobs, sameBranchRuns)) {
    return "failed";
  }
  if (run.conclusion === "success") return "passed";
  if (run.conclusion === "cancelled") {
    return supersededBy(run, sameBranchRuns) ? "superseded" : "cancelled-other";
  }
  return "unknown";
}

/** Runner milliseconds of a job list: completed_at minus started_at per job, skipping zero-time stamps. */
export function runnerMillis(jobs: readonly JobRecord[]): number {
  let total = 0;
  for (const job of jobs) {
    const start = millis(job.started_at);
    const end = millis(job.completed_at);
    if (start === undefined || end === undefined) continue;
    if (start < EPOCH_FLOOR || end <= start) continue;
    total += end - start;
  }
  return total;
}

function toMinutes(ms: number): number {
  return Math.round((ms / MINUTE_MS) * 100) / 100;
}

function ratio(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 10_000) / 10_000;
}

/** Per-class rows and totals. pending and unknown entries are counted apart and enter no rate. */
export function summarize(entries: readonly Entry[]): Summary {
  const runs = new Map<OutcomeClass, number>();
  const millisByClass = new Map<OutcomeClass, number>();
  let pending = 0;
  let unknown = 0;
  for (const entry of entries) {
    if (entry.class === "pending") {
      pending += 1;
      continue;
    }
    if (entry.class === "unknown") {
      unknown += 1;
      continue;
    }
    runs.set(entry.class, (runs.get(entry.class) ?? 0) + 1);
    millisByClass.set(
      entry.class,
      (millisByClass.get(entry.class) ?? 0) + runnerMillis(entry.jobs ?? []),
    );
  }
  const classified = OUTCOME_CLASSES.reduce((sum, cls) => sum + (runs.get(cls) ?? 0), 0);
  const totalMillis = OUTCOME_CLASSES.reduce((sum, cls) => sum + (millisByClass.get(cls) ?? 0), 0);
  const rows = OUTCOME_CLASSES.map((cls): ClassRow => {
    const count = runs.get(cls) ?? 0;
    const classMillis = millisByClass.get(cls) ?? 0;
    return {
      class: cls,
      runs: count,
      share: ratio(count, classified),
      runnerMinutes: toMinutes(classMillis),
      minuteShare: ratio(classMillis, totalMillis),
    };
  });
  return { rows, classified, runnerMinutes: toMinutes(totalMillis), pending, unknown };
}
