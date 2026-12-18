// refresh.ts — the sampling, the triggers and the write of ci/ci-durations.json (spec 0147 R39, R46).
//
// Usage: imported by scripts/ci-durations-refresh.ts (never run directly). sampleWindow() and
//   publishRefresh() call the API through an injected Api; planRefresh() and renderBody() are pure.
// Window (R39): the build.yml runs with status success, listed per event (push, merge_group, workflow_dispatch),
//   100 per page, until WINDOW_RUNS kept runs are read, the listing ends or MAX_RUN_PAGES pages are read. A run is
//   kept when its event is push or workflow_dispatch on main, or merge_group on a gh-readonly-queue/main/ ref:
//   the event is the key, the branch only confirms it. A listing that stopped early is known only down to its
//   oldest run read, so the window keeps runs newer than the newest such bound (no run on a later page can
//   then be newer than one kept); the newest WINDOW_RUNS kept runs form the window. Each window run's jobs are
//   read page by page (filter=latest, 100 per page) until total_count is reached; a listing that cannot complete
//   within MAX_JOB_PAGES is a ReadLimitError, never a partial sample.
// Retries: an HTTP 5xx, a 429, a network failure or a malformed 200 answer is tried five times, waiting 2, 4, 8 and
//   16 s. A run whose jobs stay unreadable is reported in `unreadable` and contributes no sample; no gap is filled.
// Samples: per job id, the newest SAMPLE_SIZE green samples of the window (completed_at - started_at, seconds).
// Re-measurable set R: the ids of the checked tiers that run and have at least one sample.
// Write: every id of R gets a measured entry (p50, p90 by nearest rank, n, runs, measured_at). A checked-tier id
//   outside R keeps its entry, listed as unsampled. A non-provisional entry in no checked tier is pruned; a
//   provisional one stays.
// Triggers (R46): drift = an id of R whose p90 drifted (stats.ts); age = the oldest measured_at of a
//   non-provisional entry of R is over REFRESH_AGE_DAYS. An id outside R raises neither.
// Finding format: the caller prints; errors are RefreshError (exit 1), ReadLimitError (exit 2).
// Refused PR (R46): a refusal of the refresh PR (any answer but the expected one, or a transient failure that stayed)
//   does not throw. publishRefresh still dispatches build.yml and returns the Refusal; the caller prints the notices
//   and fails the run (exit 1), so the scheduled-failure alert of spec 0284 reports it.

import type { Api, ApiResponse } from "../release-pr.ts";
import { type DurationEntry, type DurationsFile, SAMPLE_SIZE, serializeDurations } from "./data.ts";
import { drifted, percentile, REFRESH_AGE_DAYS, stale } from "./stats.ts";

export const WINDOW_RUNS = 60;
const PAGE_SIZE = 100;
/** Pages of 100 jobs read per run: a run of up to 1,000 jobs is read in full. */
const MAX_JOB_PAGES = 10;
/** Pages of 100 runs read per event; the window stops at WINDOW_RUNS kept runs before that. */
const MAX_RUN_PAGES = 10;
const EVENTS = ["push", "merge_group", "workflow_dispatch"] as const;
const QUEUE_REF_PREFIX = "gh-readonly-queue/main/";
const BACKOFF_MS = [2000, 4000, 8000, 16000];
export const METHOD =
  "p50 and p90 of the green durations (started_at to completed_at, seconds) of each job, by nearest rank, over its newest 20 green samples in the newest 60 kept build.yml runs (push and workflow_dispatch on main, merge_group on gh-readonly-queue/main/); spec 0147 R39";
export const REFRESH_BRANCH = "ci/durations-refresh";
export const REFRESH_PATH = "ci/ci-durations.json";
export const REFRESH_TITLE = "⏱️ Refresh CI job durations";

export interface Io {
  readonly api: Api;
  readonly sleep: (ms: number) => Promise<void>;
}

/** A refresh that cannot measure: no kept run, an empty re-measurable set, a malformed API answer (exit 1). */
export class RefreshError extends Error {}

/** A jobs listing that does not hold every job of its run (exit 2). */
export class ReadLimitError extends Error {}

/** A call that stayed transient (5xx, 429 or a network failure) through every try. */
export class TransientError extends Error {}

export interface RunRecord {
  readonly id: number;
  readonly event: string;
  readonly head_branch: string;
  readonly created_at: string;
}

export interface JobRecord {
  readonly name: string;
  readonly conclusion: string | null;
  readonly started_at: string | null;
  readonly completed_at: string | null;
}

export interface Sample {
  readonly runId: number;
  readonly seconds: number;
}

/** The runs of one event, newest first, read page by page; `exhausted` when the last page was not full. */
export interface Listing {
  readonly event: string;
  readonly runs: readonly RunRecord[];
  readonly pages: number;
  readonly exhausted: boolean;
}

export interface Window {
  /** The kept runs of the window, newest first. */
  readonly runs: readonly RunRecord[];
  /** Per job id, its green samples, newest first, at most SAMPLE_SIZE. */
  readonly samples: ReadonlyMap<string, readonly Sample[]>;
  /** The window runs whose jobs stayed unreadable; they contribute nothing. */
  readonly unreadable: readonly number[];
  readonly listings: readonly Listing[];
}

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function asRun(value: unknown): RunRecord {
  if (!isObj(value) || typeof value.id !== "number" || typeof value.event !== "string")
    throw new RefreshError("the runs listing holds a malformed run");
  if (typeof value.created_at !== "string")
    throw new RefreshError(`run ${value.id} has no created_at`);
  return {
    id: value.id,
    event: value.event,
    head_branch: typeof value.head_branch === "string" ? value.head_branch : "",
    created_at: value.created_at,
  };
}

function asJob(value: unknown): JobRecord {
  if (!isObj(value) || typeof value.name !== "string")
    throw new RefreshError("the jobs listing holds a malformed job");
  const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
  return {
    name: value.name,
    conclusion: str(value.conclusion),
    started_at: str(value.started_at),
    completed_at: str(value.completed_at),
  };
}

/**
 * Sends one request, retrying transient answers with the backoff of R39. A 4xx is returned to the caller. A 200
 * whose body fails `shaped` is transient too: the API has answered a truncated listing once, and a retry reads it whole.
 */
async function call(
  io: Io,
  method: string,
  path: string,
  body?: unknown,
  shaped: (answer: unknown) => boolean = () => true,
): Promise<ApiResponse> {
  let last = "no answer";
  for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt += 1) {
    if (attempt > 0) await io.sleep(BACKOFF_MS[attempt - 1]);
    try {
      const res = await io.api(method, path, body);
      if (res.status === 200 && shaped(res.body)) return res;
      if (res.status !== 429 && res.status < 500 && res.status !== 200) return res;
      last = res.status === 200 ? "a malformed 200 answer" : `HTTP ${res.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
  }
  throw new TransientError(`${method} ${path} failed in ${BACKOFF_MS.length + 1} tries: ${last}`);
}

function failure(res: ApiResponse, what: string): string {
  const message =
    isObj(res.body) && typeof res.body.message === "string" ? `: ${res.body.message}` : "";
  return `${what} failed with HTTP ${res.status}${message}`;
}

function expect(res: ApiResponse, ok: readonly number[], what: string): unknown {
  if (ok.includes(res.status)) return res.body;
  throw new RefreshError(failure(res, what));
}

/** Pages of one event's build.yml runs, until WINDOW_RUNS kept runs are read, the listing ends or MAX_RUN_PAGES. */
async function listRuns(io: Io, repo: string, event: string): Promise<Listing> {
  const runs: RunRecord[] = [];
  let pages = 0;
  let exhausted = false;
  while (pages < MAX_RUN_PAGES && !exhausted) {
    pages += 1;
    const path = `/repos/${repo}/actions/workflows/build.yml/runs?status=success&event=${event}&per_page=${PAGE_SIZE}&page=${pages}`;
    const body = expect(
      await call(io, "GET", path, undefined, (b) => isObj(b) && Array.isArray(b.workflow_runs)),
      [200],
      `listing the ${event} runs`,
    );
    const listed: unknown = isObj(body) ? body.workflow_runs : undefined;
    if (!Array.isArray(listed)) throw new RefreshError(`the ${event} runs listing is not an array`);
    const page = (listed as unknown[]).map(asRun);
    runs.push(...page);
    exhausted = page.length < PAGE_SIZE;
    if (runs.filter(keptRun).length >= WINDOW_RUNS) break;
  }
  return { event, runs, pages, exhausted };
}

/** Every job of a run, read page by page; a listing that cannot complete within MAX_JOB_PAGES is a ReadLimitError. */
async function listJobs(io: Io, repo: string, runId: number): Promise<JobRecord[]> {
  const jobs: unknown[] = [];
  let total = Number.POSITIVE_INFINITY;
  for (let page = 1; page <= MAX_JOB_PAGES && jobs.length < total; page += 1) {
    const path = `/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=${PAGE_SIZE}&page=${page}`;
    const body = expect(
      await call(
        io,
        "GET",
        path,
        undefined,
        (b) => isObj(b) && typeof b.total_count === "number" && Array.isArray(b.jobs),
      ),
      [200],
      `listing the jobs of run ${runId}`,
    );
    const count: unknown = isObj(body) ? body.total_count : undefined;
    const listed: unknown = isObj(body) ? body.jobs : undefined;
    if (typeof count !== "number" || !Array.isArray(listed))
      throw new RefreshError(`the jobs listing of run ${runId} is malformed`);
    total = count;
    if (listed.length === 0) break;
    jobs.push(...(listed as unknown[]));
  }
  if (jobs.length < total)
    throw new ReadLimitError(
      `run ${runId} has ${total} jobs and ${jobs.length} were listed: refusing a partial sample`,
    );
  return jobs.map(asJob);
}

/** Whether a run is one of the window's kept runs (R39): the event is the key, the branch confirms it. */
export function keptRun(run: RunRecord): boolean {
  if (run.event === "merge_group") return run.head_branch.startsWith(QUEUE_REF_PREFIX);
  if (run.event === "push" || run.event === "workflow_dispatch") return run.head_branch === "main";
  return false;
}

/** The newest WINDOW_RUNS kept runs that the listings know completely (see the header). */
export function selectWindow(listings: readonly Listing[]): RunRecord[] {
  const bounds = listings
    .filter((l) => !l.exhausted && l.runs.length > 0)
    .map((l) => Date.parse(l.runs[l.runs.length - 1].created_at));
  const floor = bounds.length === 0 ? Number.NEGATIVE_INFINITY : Math.max(...bounds);
  return listings
    .flatMap((l) => l.runs)
    .filter((run) => keptRun(run) && Date.parse(run.created_at) > floor)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)
    .slice(0, WINDOW_RUNS);
}

function addSample(samples: Map<string, Sample[]>, runId: number, job: JobRecord): void {
  if (job.conclusion !== "success" || job.started_at === null || job.completed_at === null) return;
  const seen = samples.get(job.name) ?? [];
  if (seen.length >= SAMPLE_SIZE) return;
  const seconds = Math.round((Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000);
  seen.push({ runId, seconds });
  samples.set(job.name, seen);
}

/** Reads the listings and the jobs of the window (R39). Requests: 3 listings plus one per window run. */
export async function sampleWindow(io: Io, repo: string): Promise<Window> {
  const listings: Listing[] = [];
  for (const event of EVENTS) listings.push(await listRuns(io, repo, event));
  const runs = selectWindow(listings);
  const samples = new Map<string, Sample[]>();
  const unreadable: number[] = [];
  for (const run of runs) {
    let jobs: JobRecord[];
    try {
      jobs = await listJobs(io, repo, run.id);
    } catch (error) {
      if (!(error instanceof TransientError)) throw error;
      unreadable.push(run.id);
      continue;
    }
    for (const job of jobs) addSample(samples, run.id, job);
  }
  return { runs, samples, unreadable, listings };
}

export interface PlanInput {
  readonly window: Window;
  /** The running ids of the checked tiers. */
  readonly ids: readonly string[];
  /** ci/ci-durations.json as it is now, or null when it does not exist yet. */
  readonly current: DurationsFile | null;
  readonly nowMs: number;
}

export interface RefreshPlan {
  /** The measured entries of R, keyed by job id. */
  readonly measured: Readonly<Record<string, Measured>>;
  /** The file the refresh writes: R measured, the other entries kept or pruned. */
  readonly next: DurationsFile;
  /** Checked-tier ids with no sample in the window; their entries are kept. */
  readonly unsampled: readonly string[];
  /** Measured ids whose sample has fewer than SAMPLE_SIZE runs. */
  readonly thin: readonly { readonly id: string; readonly n: number }[];
  /** Non-provisional entries of no checked tier, dropped by this write. */
  readonly pruned: readonly string[];
  /** Ids of R whose p90 drifted from the recorded value. */
  readonly drift: readonly string[];
  /** The oldest measured_at that is over REFRESH_AGE_DAYS old, or null. */
  readonly aged: string | null;
  readonly triggered: boolean;
}

/** A measured entry: the stored fields of a non-provisional DurationEntry, all present. */
export interface Measured {
  readonly p50_s: number;
  readonly p90_s: number;
  readonly n: number;
  readonly runs: readonly number[];
  readonly measured_at: string;
}

function measure(samples: readonly Sample[], measuredAt: string): Measured {
  const seconds = samples.map((s) => s.seconds);
  return {
    p50_s: percentile(seconds, 0.5),
    p90_s: percentile(seconds, 0.9),
    n: samples.length,
    runs: samples.map((s) => s.runId),
    measured_at: measuredAt,
  };
}

/** The pure refresh: the measured set, the next file and both triggers. Throws RefreshError when it cannot measure. */
export function planRefresh(input: PlanInput): RefreshPlan {
  const { window, current, nowMs } = input;
  const ids = [...new Set(input.ids)];
  if (window.runs.length === 0)
    throw new RefreshError(
      "no kept build.yml run (push or workflow_dispatch on main, merge_group on gh-readonly-queue/main/) is in the window: nothing can be measured",
    );
  const sampled = ids.filter((id) => (window.samples.get(id) ?? []).length > 0);
  if (ids.length > 0 && sampled.length === 0)
    throw new RefreshError(
      "no job of the checked tiers has a sample in the window: nothing to re-measure",
    );
  const measuredAt = new Date(nowMs).toISOString();
  const measured: Record<string, Measured> = {};
  for (const id of sampled) measured[id] = measure(window.samples.get(id) ?? [], measuredAt);
  const old: Readonly<Record<string, DurationEntry>> = current?.jobs ?? {};
  const drift = sampled.filter((id) => {
    const prev = old[id];
    return prev !== undefined && drifted(prev.p90_s, measured[id].p90_s);
  });
  const ages = sampled.flatMap((id) => {
    const prev = old[id];
    return prev !== undefined && prev.provisional !== true && prev.measured_at !== undefined
      ? [prev.measured_at]
      : [];
  });
  const oldest = ages.reduce<string | null>(
    (least, at) => (least === null || Date.parse(at) < Date.parse(least) ? at : least),
    null,
  );
  const aged = oldest !== null && stale(oldest, nowMs, REFRESH_AGE_DAYS) ? oldest : null;
  const jobs: Record<string, DurationEntry> = {};
  const pruned: string[] = [];
  for (const [id, entry] of Object.entries(old)) {
    if (sampled.includes(id)) continue;
    if (ids.includes(id) || entry.provisional === true) jobs[id] = entry;
    else pruned.push(id);
  }
  Object.assign(jobs, measured);
  return {
    measured,
    next: { method: METHOD, jobs },
    unsampled: ids.filter((id) => !sampled.includes(id)),
    thin: sampled
      .filter((id) => measured[id].n < SAMPLE_SIZE)
      .map((id) => ({ id, n: measured[id].n })),
    pruned,
    drift,
    aged,
    triggered: drift.length > 0 || aged !== null,
  };
}

function triggers(plan: RefreshPlan): string[] {
  const out: string[] = [];
  if (plan.drift.length > 0) out.push(`p90 drift on ${plan.drift.join(", ")}`);
  if (plan.aged !== null)
    out.push(`oldest measurement ${plan.aged} is over ${REFRESH_AGE_DAYS} days old`);
  return out;
}

function renderBody(plan: RefreshPlan, window: Window): string {
  const list = (items: readonly string[]): string =>
    items.length === 0 ? "none" : items.join(", ");
  const runs = window.runs.length === 0 ? "none" : `${window.runs.length} kept runs`;
  return [
    "## CI job durations (spec 0147 R46)",
    "",
    "Opened by the `ci-durations-refresh` run. Every job of the checked tiers with a sample in the window is re-measured; the other entries are kept.",
    "",
    `- Trigger: ${triggers(plan).join("; ")}.`,
    `- Window: ${runs}; re-measured ${Object.keys(plan.measured).length} jobs.`,
    `- Unsampled (entry kept): ${list(plan.unsampled)}`,
    `- Runs unreadable after retries (not sampled): ${list(window.unreadable.map(String))}`,
    `- Fewer than ${SAMPLE_SIZE} samples: ${list(plan.thin.map((t) => `${t.id} (n ${t.n})`))}`,
    `- Pruned (in no checked tier): ${list(plan.pruned)}`,
    "",
    "Do not push to this branch: the refresh rewrites it.",
    "",
  ].join("\n");
}

/** A refused refresh PR (R46): what GitHub answered, and the compare page where a maintainer opens the PR by hand. */
export interface Refusal {
  readonly url: string;
  readonly reason: string;
}

/** The outcome of publishRefresh: the stdout lines, and the refusal when the refresh PR was not delivered. */
export interface Publish {
  readonly lines: string[];
  readonly refusal: Refusal | null;
}

/** One call of the refresh PR: its body when the answer is expected, else the reason it was refused. */
async function attempt(
  io: Io,
  method: string,
  path: string,
  body: unknown,
  ok: readonly number[],
  what: string,
): Promise<{ readonly body: unknown } | { readonly reason: string }> {
  try {
    const res = await call(io, method, path, body);
    return ok.includes(res.status) ? { body: res.body } : { reason: failure(res, what) };
  } catch (error) {
    if (!(error instanceof TransientError)) throw error;
    return { reason: `${what} failed: ${error.message}` };
  }
}

const htmlUrl = (body: unknown): string =>
  isObj(body) && typeof body.html_url === "string" ? body.html_url : "";

/** Opens or updates the one refresh PR. Returns the reason it was refused, or null when it is delivered (R46). */
async function openOrUpdate(
  io: Io,
  repo: string,
  branch: string,
  body: string,
  lines: string[],
): Promise<string | null> {
  const owner = repo.split("/")[0] ?? "";
  const q = new URLSearchParams({ state: "open", base: "main", head: `${owner}:${branch}` });
  const listed = await attempt(
    io,
    "GET",
    `/repos/${repo}/pulls?${q.toString()}`,
    undefined,
    [200],
    "listing the refresh PR",
  );
  if ("reason" in listed) return listed.reason;
  const open = Array.isArray(listed.body) ? (listed.body as unknown[])[0] : undefined;
  if (isObj(open) && typeof open.number === "number") {
    const updated = await attempt(
      io,
      "PATCH",
      `/repos/${repo}/pulls/${open.number}`,
      { title: REFRESH_TITLE, body },
      [200],
      `updating the refresh PR #${open.number}`,
    );
    if ("reason" in updated) return updated.reason;
    lines.push(`PR updated #${open.number} ${htmlUrl(updated.body)}`);
    return null;
  }
  const created = await attempt(
    io,
    "POST",
    `/repos/${repo}/pulls`,
    { title: REFRESH_TITLE, head: branch, base: "main", body },
    [201],
    "opening the refresh PR",
  );
  if ("reason" in created) return created.reason;
  lines.push(`PR opened ${htmlUrl(created.body)}`);
  return null;
}

/**
 * Resets ci/durations-refresh to main, commits the file, opens or updates the one refresh PR and dispatches build.yml.
 * A refused PR is not thrown: build.yml is dispatched anyway and the Refusal is returned for the caller to report (R46).
 */
export async function publishRefresh(
  io: Io,
  repo: string,
  plan: RefreshPlan,
  window: Window,
  serverUrl: string,
): Promise<Publish> {
  const lines: string[] = [];
  const main = expect(
    await call(io, "GET", `/repos/${repo}/git/ref/heads/main`),
    [200],
    "reading main",
  );
  const mainSha =
    isObj(main) && isObj(main.object) && typeof main.object.sha === "string" ? main.object.sha : "";
  if (mainSha === "") throw new RefreshError("main has no commit sha");
  const existing = await call(io, "GET", `/repos/${repo}/git/ref/heads/${REFRESH_BRANCH}`);
  if (existing.status === 200) {
    expect(
      await call(io, "PATCH", `/repos/${repo}/git/refs/heads/${REFRESH_BRANCH}`, {
        sha: mainSha,
        force: true,
      }),
      [200],
      "resetting the refresh branch",
    );
  } else {
    expect(
      await call(io, "POST", `/repos/${repo}/git/refs`, {
        ref: `refs/heads/${REFRESH_BRANCH}`,
        sha: mainSha,
      }),
      [201],
      "creating the refresh branch",
    );
  }
  const current = await call(
    io,
    "GET",
    `/repos/${repo}/contents/${REFRESH_PATH}?ref=${REFRESH_BRANCH}`,
  );
  const fileSha =
    current.status === 200 && isObj(current.body) && typeof current.body.sha === "string"
      ? current.body.sha
      : undefined;
  const content = Buffer.from(serializeDurations(plan.next)).toString("base64");
  const put = await call(io, "PUT", `/repos/${repo}/contents/${REFRESH_PATH}`, {
    message: REFRESH_TITLE,
    content,
    branch: REFRESH_BRANCH,
    sha: fileSha,
  });
  expect(put, [200, 201], "committing the durations file");
  const reason = await openOrUpdate(io, repo, REFRESH_BRANCH, renderBody(plan, window), lines);
  const url = `${serverUrl}/${repo}/compare/main...${REFRESH_BRANCH}?expand=1`;
  const refusal: Refusal | null = reason === null ? null : { url, reason };
  if (refusal !== null) lines.push(`PR-MANUAL ${url}`);
  expect(
    await call(io, "POST", `/repos/${repo}/actions/workflows/build.yml/dispatches`, {
      ref: REFRESH_BRANCH,
    }),
    [204],
    "dispatching build.yml on the refresh branch",
  );
  lines.push(`build.yml dispatched on ${REFRESH_BRANCH}`);
  return { lines, refusal };
}
