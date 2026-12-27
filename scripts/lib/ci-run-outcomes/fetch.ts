// fetch.ts — the gh api client of the run-outcome reader (ticket #2414, Part A).
//
// Usage: imported by scripts/ci-run-outcomes.ts and scripts/ci-durations-refresh.ts (never run directly); readRuns()
//   is the entry, readJson() the retried read of one JSON endpoint, mapPool() the bounded parallel map.
// Endpoints, JSON only (never a log endpoint):
//   repos/<repo>/actions/workflows/<id|file>/runs?event=&created=&per_page=100&page=N  newest first; event optional
//   repos/<repo>/actions/runs/<id>/jobs?per_page=<schedule>&filter=latest&page=N        completed runs only
// Retry: an HTTP 5xx answer or a network failure is retried with exponential backoff (1 s, 2 s, 4 s)
//   over four attempts. A job listing takes per_page 50 on the first two attempts and 25 on the last two:
//   HTTP 502 persists on a 119-job run at 100 (evidence on #2414). A job listing that still fails becomes a
//   Gap and its run is never classified. A 4xx answer, an unexpected body or a missing gh is not retried
//   and throws ReadError.
// gh is spawned with an argument array, never through a shell. `--allow-escape-sequences` lets a job
//   name carrying a terminal escape pass gh's terminal check; the body is parsed as JSON, never printed.
// Exit: none; the entry maps a thrown ReadError to exit 1.
// Finding format: none.

import { execFile } from "node:child_process";
import type { JobRecord, RunRecord } from "./classify.ts";

/** A read that cannot continue: a 4xx answer, an unexpected body, or the run listing exhausted. */
export class ReadError extends Error {}

/** Runs `gh` with the argument array and resolves its stdout; rejects with gh's stderr as the message. */
export type GhRunner = (args: readonly string[]) => Promise<string>;

export interface Gap {
  readonly runId: number;
  readonly attempts: number;
  readonly lastError: string;
}

/** A listed run and its jobs; `jobs` is null when the listing stayed unreadable (a gap). */
export interface Observed {
  readonly run: RunRecord;
  readonly jobs: readonly JobRecord[] | null;
}

export interface ReadOptions {
  readonly repo: string;
  readonly workflow: string;
  /** The event filter; omitted, the listing covers every event, newest first. */
  readonly event?: string;
  readonly since?: string;
  readonly until?: string;
  readonly limit: number;
  readonly concurrency?: number;
  /** The job page sizes of the attempts (default 50, 50, 25, 25; the report reads 100, 100, 50, 25). */
  readonly jobSchedule?: readonly number[];
  readonly runner?: GhRunner;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly baseDelayMs?: number;
}

export interface ReadResult {
  readonly observed: readonly Observed[];
  readonly gaps: readonly Gap[];
  /** The total the run listing reports for the query; above `limit`, the window holds runs not read. */
  readonly total: number;
}

type Endpoint = Pick<ReadOptions, "repo" | "workflow" | "event" | "since" | "until">;

const RUNS_PAGE_SIZE = 100;
const RUN_SCHEDULE: readonly number[] = [100, 100, 100, 100];
const JOB_SCHEDULE: readonly number[] = [50, 50, 25, 25];
const DEFAULT_CONCURRENCY = 6;
const DEFAULT_BASE_DELAY_MS = 1000;
const HTTP_STATUS = /HTTP (\d{3})/;
const TRANSIENT =
  /connect|network|timed? ?out|reset|socket|ECONN|ETIMEDOUT|EAI_AGAIN|\bEOF\b|invalid JSON/i;
const MAX_BUFFER = 64 * 1024 * 1024;

type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly attempts: number; readonly lastError: string };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True for an HTTP 5xx answer or a network failure; a ReadError (our own message) is never transient. */
export function isTransient(error: unknown): boolean {
  if (error instanceof ReadError) return false;
  const text = errorText(error);
  const status = HTTP_STATUS.exec(text);
  if (status !== null) return Number(status[1]) >= 500;
  return TRANSIENT.test(text);
}

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Calls `call` once per schedule entry (its page size), backing off between attempts. */
async function attempt<T>(
  schedule: readonly number[],
  call: (perPage: number) => Promise<T>,
  sleep: (ms: number) => Promise<void>,
  baseDelayMs: number,
): Promise<Outcome<T>> {
  let lastError = "";
  for (let index = 0; index < schedule.length; index += 1) {
    if (index > 0) await sleep(baseDelayMs * 2 ** (index - 1));
    try {
      return { ok: true, value: await call(schedule[index]) };
    } catch (error) {
      if (!isTransient(error)) throw error;
      lastError = errorText(error);
    }
  }
  return { ok: false, attempts: schedule.length, lastError };
}

/** What gh is reported as when it wrote nothing: a missing binary or its exit code (no endpoint text). */
function exitReason(error: { readonly code?: unknown }): string {
  if (error.code === "ENOENT") return "gh is not installed or not on PATH";
  return `gh exited with code ${String(error.code)}`;
}

export const ghRunner: GhRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      "gh",
      [...args],
      { encoding: "utf8", maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error === null) resolve(stdout);
        else reject(new Error(stderr.trim() || exitReason(error)));
      },
    );
  });

async function ghJson(runner: GhRunner, endpoint: string): Promise<unknown> {
  const text = await runner(["api", "--allow-escape-sequences", endpoint]);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("gh returned invalid JSON");
  }
}

/** How a JSON read is sent and waited on: the gh runner, the sleep and the first backoff (doubled per retry). */
export interface JsonIo {
  readonly runner: GhRunner;
  readonly sleep: (ms: number) => Promise<void>;
  readonly baseDelayMs: number;
}

/**
 * One gh api JSON read, retried on an HTTP 5xx or a network failure over the four attempts of the run listing. A 4xx,
 * an invalid body or the last failure throws (ReadError when the retries are exhausted).
 */
export async function readJson(io: JsonIo, endpoint: string): Promise<unknown> {
  const outcome = await attempt(
    RUN_SCHEDULE,
    () => ghJson(io.runner, endpoint),
    io.sleep,
    io.baseDelayMs,
  );
  if (!outcome.ok) {
    throw new ReadError(
      `cannot read ${endpoint.split("?")[0]} after ${outcome.attempts} attempts: ${outcome.lastError}`,
    );
  }
  return outcome.value;
}

function pageOf<T>(
  body: unknown,
  key: "workflow_runs" | "jobs",
  endpoint: string,
): {
  readonly total: number;
  readonly items: T[];
} {
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const items = record[key];
  const total = record.total_count;
  if (!Array.isArray(items) || typeof total !== "number") {
    throw new ReadError(`unexpected response from ${endpoint}`);
  }
  return { total, items: items as T[] };
}

function createdFilter(since: string | undefined, until: string | undefined): string | undefined {
  if (since !== undefined && until !== undefined) return `${since}..${until}`;
  if (since !== undefined) return `>=${since}`;
  if (until !== undefined) return `<=${until}`;
  return undefined;
}

/** The runs endpoint of one page, with the event and created filters. */
export function runsEndpoint(options: Endpoint, page: number): string {
  const params = new URLSearchParams();
  if (options.event !== undefined) params.set("event", options.event);
  params.set("per_page", String(RUNS_PAGE_SIZE));
  params.set("page", String(page));
  const created = createdFilter(options.since, options.until);
  if (created !== undefined) params.set("created", created);
  const workflow = encodeURIComponent(options.workflow);
  return `repos/${options.repo}/actions/workflows/${workflow}/runs?${params.toString()}`;
}

async function listRuns(
  options: ReadOptions,
  runner: GhRunner,
  sleep: (ms: number) => Promise<void>,
  baseDelayMs: number,
): Promise<{ readonly runs: RunRecord[]; readonly total: number }> {
  const runs: RunRecord[] = [];
  let total = 0;
  for (let page = 1; runs.length < options.limit; page += 1) {
    const endpoint = runsEndpoint(options, page);
    const outcome = await attempt(
      RUN_SCHEDULE,
      async () => pageOf<RunRecord>(await ghJson(runner, endpoint), "workflow_runs", endpoint),
      sleep,
      baseDelayMs,
    );
    if (!outcome.ok) {
      throw new ReadError(
        `cannot list the runs (page ${page}) after ${outcome.attempts} attempts: ${outcome.lastError}`,
      );
    }
    total = outcome.value.total;
    runs.push(...outcome.value.items);
    if (outcome.value.items.length === 0 || runs.length >= total) break;
  }
  return { runs: runs.slice(0, options.limit), total };
}

async function listJobs(
  runner: GhRunner,
  repo: string,
  runId: number,
  perPage: number,
): Promise<JobRecord[]> {
  const jobs: JobRecord[] = [];
  for (let page = 1; ; page += 1) {
    const endpoint = `repos/${repo}/actions/runs/${runId}/jobs?per_page=${perPage}&filter=latest&page=${page}`;
    const got = pageOf<JobRecord>(await ghJson(runner, endpoint), "jobs", endpoint);
    jobs.push(...got.items);
    if (got.items.length === 0 || jobs.length >= got.total) return jobs;
  }
}

/** Maps `fn` over `items` with at most `limit` calls in flight; keeps the order; stops at the first throw. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  const failures: unknown[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (failures.length === 0 && next < items.length) {
      const index = next;
      next += 1;
      try {
        out[index] = await fn(items[index]);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failures.length > 0) throw failures[0];
  return out;
}

/** Lists the newest runs of the workflow, then the jobs of each completed run. */
export async function readRuns(options: ReadOptions): Promise<ReadResult> {
  const runner = options.runner ?? ghRunner;
  const sleep = options.sleep ?? pause;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const { runs, total } = await listRuns(options, runner, sleep, baseDelayMs);
  const schedule = options.jobSchedule ?? JOB_SCHEDULE;
  const results = await mapPool(
    runs,
    options.concurrency ?? DEFAULT_CONCURRENCY,
    async (run): Promise<{ readonly observed: Observed; readonly gap?: Gap }> => {
      // A run in progress is pending whatever its jobs say: its jobs are not read.
      if (run.status !== "completed") return { observed: { run, jobs: [] } };
      const outcome = await attempt(
        schedule,
        (perPage) => listJobs(runner, options.repo, run.id, perPage),
        sleep,
        baseDelayMs,
      );
      if (outcome.ok) return { observed: { run, jobs: outcome.value } };
      const gap = { runId: run.id, attempts: outcome.attempts, lastError: outcome.lastError };
      return { observed: { run, jobs: null }, gap };
    },
  );
  return {
    observed: results.map((result) => result.observed),
    gaps: results.flatMap((result) => (result.gap === undefined ? [] : [result.gap])),
    total,
  };
}

/** The `owner/name` of a GitHub remote URL (https or ssh), or undefined when it is not one. */
export function repoFromRemote(url: string): string | undefined {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return match === null ? undefined : `${match[1]}/${match[2]}`;
}
