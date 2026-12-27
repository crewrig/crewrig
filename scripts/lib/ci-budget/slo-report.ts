// slo-report.ts — the measured SLOs of the build.yml runs of a window (spec 0147 R48, issue #2642).
//
// Usage: imported by scripts/ci-durations-refresh.ts (never run directly). measureSlos() reads the runs through the gh
//   api client of lib/ci-run-outcomes/fetch.ts and the merged pull requests through one search request; it writes
//   nothing. renderSlos() and warningsOf() turn the result into lines; the caller prints and appends them.
// Placement: a merge_group run is queue; a pull_request run is draft when the ci-draft-evidence step of pr-scope ran,
//   ready when the step named ...scripts/ci-draft-reuse.ts ran, unidentified otherwise; a run of any other event counts
//   only in the runner-minutes. A ready run is reused when pr-scope has the step ci-draft-reused and it succeeded. A
//   pr-scope without that step (before #2639) reads reused when every gate / job succeeded and the four callers modules,
//   governance, extensions and integration were all skipped: a narrow full run skips modules while governance runs.
// Classes: classifyRun of lib/ci-run-outcomes/classify.ts, the one classification of outcomes, given the runs of the
//   same event as the run. passed and failed enter the percentiles (nearest rank, stats.ts) of the wall time
//   updated_at - run_started_at; every other class is a count in a note.
// Runner-minutes: the job runner-minutes of every run read (latest attempt, filter=latest), over the pull requests
//   merged in the span. A gap (unreadable jobs) and a failed search make the report incomplete.
// Span: the requested window; when the listing holds more runs than LIMIT, the newest LIMIT are read and the span
//   starts at the oldest of them, which the caller states.
// Finding format: none; the caller prints the lines, the warnings and the exit code. Errors: a read that stays
//   failing throws (fetch.ts ReadError, or the gh runner's own error); measureSlos catches only the merged count.

import {
  classifyRun,
  runnerMillis,
  type JobRecord,
  type RunClass,
  type RunRecord,
  type StepRecord,
} from "../ci-run-outcomes/classify.ts";
import { readJson, readRuns, type JsonIo } from "../ci-run-outcomes/fetch.ts";
import type { BudgetFile } from "./data.ts";
import { percentile } from "./stats.ts";

export const WORKFLOW = "build.yml";
/** The runs read at most (spec 0147 R48); the workflow token has 1,000 requests an hour. */
export const LIMIT = 500;
const CONCURRENCY = 8;
/** Job pages of the attempts: a run of up to 100 jobs is one request (the largest run has 67). */
const JOB_PAGES: readonly number[] = [100, 100, 50, 25];
const MINUTE_MS = 60_000;
const SCOPE_JOB = "pr-scope";
const DRAFT_STEP = "ci-draft-evidence";
const REUSE_STEP_SUFFIX = "scripts/ci-draft-reuse.ts";
const REUSED_STEP = "ci-draft-reused";
const GATE_PREFIX = "gate / ";
const CALLERS: readonly string[] = ["modules", "governance", "extensions", "integration"];

export type RowKey = "draft" | "ready" | "ready-reused" | "queue";
export type Placement = RowKey | "unidentified" | "other";

const ROWS: readonly { readonly key: RowKey; readonly label: string }[] = [
  { key: "draft", label: "draft" },
  { key: "ready", label: "ready (full set)" },
  { key: "ready-reused", label: "ready (draft result reused)" },
  { key: "queue", label: "queue" },
];

export interface SloRow {
  readonly key: RowKey;
  readonly label: string;
  /** Completed runs: passed and failed. */
  readonly runs: number;
  readonly failed: number;
  /** Seconds; undefined when the row holds no run. */
  readonly p50?: number;
  readonly p90?: number;
  /** The p90 SLO of the tier, seconds (both ready rows use the ready SLO). */
  readonly slo: number;
}

export interface SloNotes {
  readonly superseded: number;
  readonly cancelledOther: number;
  readonly pending: number;
  readonly unknown: number;
  readonly unidentified: number;
  readonly otherEvents: number;
}

export interface SloReport {
  readonly span: { readonly since: string; readonly until: string };
  /** The newest runs read stop at LIMIT while the listing holds more: the span then starts at the oldest read. */
  readonly capped: boolean;
  readonly spanSince: string;
  readonly total: number;
  readonly listed: number;
  readonly rows: readonly SloRow[];
  readonly notes: SloNotes;
  readonly runnerMinutes: number;
  /** Merged pull requests of the span; null when the search could not be read. */
  readonly merged: number | null;
  readonly mean: number | null;
  readonly budgetMinutes: number;
  /** Why the figures are not complete; empty when every read succeeded. */
  readonly incomplete: readonly string[];
}

export interface MeasureInput {
  readonly repo: string;
  /** The window, as given: YYYY-MM-DD or a UTC timestamp (YYYY-MM-DDTHH:MM:SSZ). */
  readonly since: string;
  readonly until: string;
  readonly budget: BudgetFile;
  readonly io: JsonIo;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A step ran when it has a conclusion other than skipped (a step still open has none). */
function ran(step: StepRecord | undefined): boolean {
  return step !== undefined && step.conclusion !== null && step.conclusion !== "skipped";
}

/** True when pr-scope reads as reused: the lookup step of R39 when present, else the gate and caller rule. */
function reusedOf(jobs: readonly JobRecord[], steps: readonly StepRecord[]): boolean {
  if (steps.some((step) => step.name === REUSED_STEP)) {
    return steps.some((step) => step.name === REUSED_STEP && step.conclusion === "success");
  }
  const gates = jobs.filter((job) => job.name.startsWith(GATE_PREFIX));
  const gatesPassed = gates.length > 0 && gates.every((job) => job.conclusion === "success");
  const callersSkipped = CALLERS.every((name) =>
    jobs.some((job) => job.name === name && job.conclusion === "skipped"),
  );
  return gatesPassed && callersSkipped;
}

/** The row of one run, from its event and, for a pull_request, the steps of pr-scope (R48). */
export function placementOf(run: RunRecord, jobs: readonly JobRecord[] | null): Placement {
  if (run.event === "merge_group") return "queue";
  if (run.event !== "pull_request") return "other";
  const steps = jobs?.find((job) => job.name === SCOPE_JOB)?.steps ?? [];
  if (steps.some((step) => step.name === DRAFT_STEP && ran(step))) return "draft";
  const lookup = steps.some((step) => step.name.endsWith(REUSE_STEP_SUFFIX) && ran(step));
  if (!lookup) return "unidentified";
  return reusedOf(jobs ?? [], steps) ? "ready-reused" : "ready";
}

function millisOf(stamp: string | null): number | undefined {
  if (stamp === null) return undefined;
  const value = Date.parse(stamp);
  return Number.isNaN(value) ? undefined : value;
}

/** Wall seconds of a run: updated_at minus run_started_at (R48); undefined when a stamp is unreadable. */
export function wallSeconds(run: RunRecord): number | undefined {
  const start = millisOf(run.run_started_at);
  const end = millisOf(run.updated_at);
  if (start === undefined || end === undefined || end < start) return undefined;
  return Math.round((end - start) / 1000);
}

const CONTROL = /[\u0000-\u001f\u007f]/g;

/** The reason of a failed read, as one printable line: gh's text comes from the API and is not trusted to be one line. */
export function failureText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text.split("\n")[0] ?? "").replace(CONTROL, "?");
}

/** The merged pull requests of the span: `total_count` of one search request; an incomplete answer is a failed read. */
async function countMerged(
  io: JsonIo,
  repo: string,
  since: string,
  until: string,
): Promise<number> {
  const params = new URLSearchParams({
    q: `repo:${repo} is:pr is:merged merged:${since}..${until}`,
    per_page: "1",
  });
  const body = await readJson(io, `search/issues?${params.toString()}`);
  const record = isRecord(body) ? body : {};
  if (record.incomplete_results === true)
    throw new Error("the search of merged pull requests is incomplete");
  if (typeof record.total_count !== "number") {
    throw new Error("unexpected response from the search of merged pull requests");
  }
  return record.total_count;
}

function oldestCreated(runs: readonly RunRecord[]): string {
  const sorted = [...runs].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return sorted[0].created_at;
}

/** Appends `value` under `key`. */
function group<K, T>(map: Map<K, T[]>, key: K, value: T): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

/** The report of the window: reads the runs, counts the merged pull requests and derives every figure. */
export async function measureSlos(input: MeasureInput): Promise<SloReport> {
  const read = await readRuns({
    repo: input.repo,
    workflow: WORKFLOW,
    since: input.since,
    until: input.until,
    limit: LIMIT,
    concurrency: CONCURRENCY,
    jobSchedule: JOB_PAGES,
    runner: input.io.runner,
    sleep: input.io.sleep,
    baseDelayMs: input.io.baseDelayMs,
  });
  const runs = read.observed.map((o) => o.run);
  const capped = read.total > LIMIT;
  const spanSince = capped && runs.length > 0 ? oldestCreated(runs) : input.since;
  const incomplete: string[] = [];
  if (read.gaps.length > 0) {
    const ids = read.gaps.map((gap) => gap.runId).join(", ");
    incomplete.push(`${read.gaps.length} run(s) with an unreadable job listing (run ${ids})`);
  }
  let merged: number | null = null;
  try {
    merged = await countMerged(input.io, input.repo, spanSince, input.until);
  } catch (error) {
    incomplete.push(`the merged pull requests could not be counted (${failureText(error)})`);
  }
  const sameEvent = new Map<string, RunRecord[]>();
  for (const run of runs) group(sameEvent, run.event ?? "", run);
  const samples = new Map<RowKey, number[]>();
  const failures = new Map<RowKey, number>();
  const notes = {
    superseded: 0,
    cancelledOther: 0,
    pending: 0,
    unknown: 0,
    unidentified: 0,
    otherEvents: 0,
  };
  for (const { run, jobs } of read.observed) {
    // An in-progress run has no job listing to place it by; a run whose listing is a gap is unknown, and the gap is
    // also among the incomplete reasons.
    if (run.status !== "completed") {
      notes.pending += 1;
      continue;
    }
    if (jobs === null) {
      notes.unknown += 1;
      continue;
    }
    const placement = placementOf(run, jobs);
    if (placement === "other") notes.otherEvents += 1;
    else if (placement === "unidentified") notes.unidentified += 1;
    else {
      const cls: RunClass = classifyRun(run, jobs, sameEvent.get(run.event ?? "") ?? []);
      const wall = wallSeconds(run);
      // A passed or failed run without a readable wall time is counted as unknown, in no percentile.
      if ((cls === "passed" || cls === "failed") && wall !== undefined) {
        group(samples, placement, wall);
        if (cls === "failed") failures.set(placement, (failures.get(placement) ?? 0) + 1);
      } else if (cls === "superseded") notes.superseded += 1;
      else if (cls === "cancelled-other") notes.cancelledOther += 1;
      else notes.unknown += 1;
    }
  }
  const tiers = input.budget.tiers;
  const sloOf = (key: RowKey): number => {
    if (key === "draft") return tiers.draft.slo_p90_s.value;
    if (key === "queue") return tiers.queue.slo_p90_s.value;
    return tiers.ready.slo_p90_s.value;
  };
  const rows = ROWS.map(({ key, label }): SloRow => {
    const values = samples.get(key) ?? [];
    return {
      key,
      label,
      runs: values.length,
      failed: failures.get(key) ?? 0,
      p50: values.length > 0 ? percentile(values, 0.5) : undefined,
      p90: values.length > 0 ? percentile(values, 0.9) : undefined,
      slo: sloOf(key),
    };
  });
  const runnerMinutes =
    read.observed.reduce((sum, o) => sum + runnerMillis(o.jobs ?? []), 0) / MINUTE_MS;
  const mean = merged !== null && merged > 0 ? runnerMinutes / merged : null;
  return {
    span: { since: input.since, until: input.until },
    capped,
    spanSince,
    total: read.total,
    listed: runs.length,
    rows,
    notes,
    runnerMinutes,
    merged,
    mean,
    budgetMinutes: input.budget.per_merged_pr_runner_minutes.value,
    incomplete,
  };
}

/** A duration as 9m22: whole minutes, then seconds of two digits. */
export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}m${String(whole % 60).padStart(2, "0")}`;
}

function rowLine(row: SloRow): string {
  const slo = formatDuration(row.slo);
  if (row.p90 === undefined || row.p50 === undefined) {
    return `| ${row.label} | 0 | 0 | no run | no run | ${slo} | no run |`;
  }
  const above = row.p90 > row.slo ? "yes" : "no";
  return `| ${row.label} | ${row.runs} | ${row.failed} | ${formatDuration(row.p50)} | ${formatDuration(row.p90)} | ${slo} | ${above} |`;
}

function spanLine(report: SloReport): string {
  if (!report.capped) {
    return `SLO report of ${WORKFLOW}, span ${report.span.since} .. ${report.span.until}: ${report.listed} runs read.`;
  }
  return `SLO report of ${WORKFLOW}, span ${report.spanSince} .. ${report.span.until}: the window holds ${report.total} runs, the newest ${report.listed} are read, so the span starts at the oldest of them and the merged pull requests are counted over that span.`;
}

function runnerLine(report: SloReport): string {
  const total = report.runnerMinutes.toFixed(1);
  const budget = report.budgetMinutes;
  if (report.merged === null) {
    return `Runner-minutes: ${total} for ${report.listed} runs; the merged pull requests could not be counted, so no mean.`;
  }
  if (report.merged === 0) {
    return `Runner-minutes: ${total} for ${report.listed} runs and no merged pull request in the span, so no mean.`;
  }
  const mean = (report.mean ?? 0).toFixed(1);
  return `Runner-minutes: ${total} over ${report.merged} merged pull requests, ${mean} per merged pull request, budget ${budget}.`;
}

function notesLine(notes: SloNotes): string {
  return `Not in any row: superseded ${notes.superseded}, cancelled ${notes.cancelledOther}, pending ${notes.pending}, unknown ${notes.unknown} (gap or other conclusion), tier not identified ${notes.unidentified}, other events ${notes.otherEvents} (runner-minutes only).`;
}

/** The report as lines: the span, the incomplete marker, the table, the note and the runner-minutes line. */
export function renderSlos(report: SloReport): string[] {
  const lines = [spanLine(report)];
  if (report.incomplete.length > 0) {
    lines.push(`Incomplete: ${report.incomplete.join("; ")}. The figures below are not complete.`);
  }
  lines.push(
    "",
    "| Row | Runs | Failed | p50 | p90 | p90 SLO | Above SLO |",
    "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ...report.rows.map(rowLine),
    "",
    notesLine(report.notes),
    "",
    runnerLine(report),
  );
  return lines;
}

/** The breaches, as workflow commands: a p90 above its SLO, a mean above the budget. Neither fails the job (R48). */
export function warningsOf(report: SloReport): string[] {
  const warnings: string[] = [];
  for (const row of report.rows) {
    if (row.p90 === undefined || row.p90 <= row.slo) continue;
    warnings.push(
      `::warning title=CI SLO above budget::${row.label} p90 ${formatDuration(row.p90)} is above its SLO ${formatDuration(row.slo)} (${row.runs} runs)`,
    );
  }
  if (report.mean !== null && report.mean > report.budgetMinutes) {
    warnings.push(
      `::warning title=CI runner-minutes above budget::${report.mean.toFixed(1)} runner-minutes per merged pull request, above the budget of ${report.budgetMinutes}`,
    );
  }
  return warnings;
}
