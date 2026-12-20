// ci-draft-reuse.ts: the draft evidence and the lookup of a reusable draft result of .github/workflows/build.yml (spec
// 0287 R38 and R40, issue #2492). A sibling of ci-push-dedupe.ts.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts --evidence   (the draft run)
//        node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts               (the ready run)
// --evidence reads HEAD_SHA (the head SHA of the pull request) and SELECTED (the `selected` output of pr-scope), takes
// the tree of HEAD, and writes the one line `::notice title=ci-draft-evidence::<json>` to stdout. Exit 0 written, 1
// refused (the step is continue-on-error: the draft run stays green and only a later reuse is forgone).
// The lookup reads TIER, HEAD_SHA, SELECTED, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN, GITHUB_API_URL,
// GITHUB_OUTPUT and GITHUB_STEP_SUMMARY. It refuses before any API call when its tier is not ready, when `selected` is
// empty, `all` or names skill-evals-attestation, and when a changed file is under specs/ or the changed files cannot be
// read (R40 items 12, 13, 18 and 19). Otherwise it lists the newest runs of build.yml for this head SHA (one page), keeps
// the runs of this repository, this workflow file and this head, and for at most EXAMINED of them reads the jobs (the
// anchor of R40 item 16: the pr-scope job and its ci-draft-evidence step, both `success`), then the annotations of that
// job. It accepts the first run whose one evidence annotation matches this head, this tree and this selection.
// Bounds: 3 s per request, 6 s for the whole lookup, at most 7 requests. decide() is pure: it names the next request,
// and main() makes it. The job summary is written first; `reuse=<true|false>` and `reuse-run-id=<id or empty>` are
// appended to GITHUB_OUTPUT once, as the last act. Fail open: every error is a miss, with the cause on stderr.
// Exit: 0 in lookup mode, always.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  EVIDENCE_TITLE,
  RUN_ID_GRAMMAR,
  SELECTED_GRAMMAR,
  SHA_GRAMMAR,
  encodeEvidence,
  isRecord,
  parseEvidence,
  type Evidence,
} from "./lib/ci-draft-reuse/evidence.ts";

/** The runs requested and examined: the newest page of this size only (R38; a match beyond it is a miss). */
export const PER_PAGE = 10;
/** The candidate runs whose jobs are read, at most (R38, R40 item 11). */
export const EXAMINED = 3;
/** The jobs of one run and the annotations of one job, one page each (R38). */
export const JOBS_PER_PAGE = 100;
export const ANNOTATIONS_PER_PAGE = 100;
/** The timeout of one request (R38: at most 3 s). */
export const REQUEST_MS = 3_000;
/** The deadline of the whole lookup, the script included (R38: at most 10 s; PLAN v2 chose 6 s). */
export const DEADLINE_MS = 6_000;
/** The requests of one lookup: one listing, and a job page and an annotation page per examined run. */
export const MAX_CALLS = 1 + 2 * EXAMINED;

const WORKFLOW_FILE = "build.yml";
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILE}`;
const ANCHOR_JOB = "pr-scope";
const EVIDENCE_STEP = "ci-draft-evidence";
const DRAFT_RELAXED_ID = "skill-evals-attestation";
const REPO_GRAMMAR = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface Decision {
  reuse: boolean;
  /** The accepted run id, or empty. */
  runId: string;
  /** The tree the accepted run passed on, or empty. */
  tree: string;
  reason: string;
}

/** What this run is, read before any request. `tree` is null when git cannot read it. */
export interface Self {
  readonly repo: string;
  readonly runId: string;
  readonly tier: string;
  readonly headSha: string;
  readonly tree: string | null;
  readonly selected: string;
}

/** The next request: the listing, the jobs of the candidate `index`, or the annotations of that candidate's job. */
export type Call =
  | { readonly kind: "runs" }
  | { readonly kind: "jobs"; readonly index: number; readonly runId: number }
  | { readonly kind: "annotations"; readonly index: number; readonly jobId: number };

/** A candidate run in examined order. `annotations` is set once read, which happens only when the anchor passed. */
export interface Candidate {
  readonly jobs: unknown;
  readonly annotations?: unknown;
}

export interface DecideInput {
  readonly self: Self;
  /** The changed files of the merge ref, or null when git could not list them. */
  readonly changed: readonly string[] | null;
  /** The listing response; undefined until it has been read. */
  readonly runs?: unknown;
  readonly candidates: readonly Candidate[];
}

/** Either the decision, or the request that the next step needs. */
export type Verdict =
  | { readonly done: true; readonly decision: Decision }
  | { readonly done: false; readonly call: Call };

export interface Deps {
  /** `git rev-parse HEAD^{tree}` of the checkout. Throws when git fails. */
  readTree(): string;
  /** `git diff --no-renames --name-only -z HEAD^1 HEAD`, the command of ci-pr-scope.ts. Throws when git fails. */
  readChanged(): string[];
  /** A signal that aborts after `ms` milliseconds. */
  abortAfter(ms: number): AbortSignal;
  /** GET of an API path below the API root. Throws on a transport error, a timeout or a non-2xx answer. */
  fetchJson(url: string, signal: AbortSignal): Promise<unknown>;
  appendFile(path: string, text: string): void;
}

/** The listing of the newest runs of build.yml for this head SHA, one page (R38). */
export function listingUrl(self: Self): string {
  return `/repos/${self.repo}/actions/workflows/${WORKFLOW_FILE}/runs?event=pull_request&status=success&head_sha=${self.headSha}&per_page=${PER_PAGE}`;
}

/** The jobs of a run, the latest attempt, one page (R38). */
export function jobsUrl(self: Self, runId: number): string {
  return `/repos/${self.repo}/actions/runs/${runId}/jobs?filter=latest&per_page=${JOBS_PER_PAGE}`;
}

/** The annotations of a job, one page (R38). */
export function annotationsUrl(self: Self, jobId: number): string {
  return `/repos/${self.repo}/check-runs/${jobId}/annotations?per_page=${ANNOTATIONS_PER_PAGE}`;
}

function miss(reason: string): Verdict {
  return { done: true, decision: { reuse: false, runId: "", tree: "", reason } };
}

/** A usable run or job id: a positive safe integer, as the API sends it. */
function idOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : undefined;
}

/** The refusals decided before any request (R40 items 12, 13, 18, 19, and an unusable input). Undefined: none. */
function refusal(input: DecideInput): string | undefined {
  const { self, changed } = input;
  if (self.tier !== "ready") return `this run is tier '${self.tier}', not ready (R40 item 12)`;
  if (self.selected === "" || self.selected === "all")
    return `selected is '${self.selected}' (R40 item 13)`;
  if (!SELECTED_GRAMMAR.test(self.selected)) return "selected is not the selection grammar of R28";
  if (self.selected.includes(`,${DRAFT_RELAXED_ID},`))
    return `selected names ${DRAFT_RELAXED_ID}, a draft-relaxed check (R40 item 19)`;
  if (changed === null) return "the changed files are unreadable (R40 item 18)";
  if (changed.some((p) => p.startsWith("specs/")))
    return "a changed file is under specs/, where the draft relaxes lint-specs (R40 item 18)";
  if (self.tree === null || !SHA_GRAMMAR.test(self.tree)) return "the tree of HEAD is unreadable";
  if (!SHA_GRAMMAR.test(self.headSha)) return "the head SHA is not a 40 to 64 hexadecimal SHA";
  if (!REPO_GRAMMAR.test(self.repo)) return "GITHUB_REPOSITORY is not owner/name";
  if (!RUN_ID_GRAMMAR.test(self.runId)) return "GITHUB_RUN_ID is not a run id";
  return undefined;
}

/** A JSON array, typed as a list of unknown elements (`Array.isArray` alone would narrow to any[]). */
function isList(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

/** The `workflow_runs` array of a listing response, or undefined when the response has another shape. */
function workflowRuns(runs: unknown): unknown[] | undefined {
  if (!isRecord(runs)) return undefined;
  const list = runs["workflow_runs"];
  return isList(list) ? list : undefined;
}

/** The runs of the listing that may be reused, in listing order (newest first): R38 and R40 items 1 to 3, 7 to 9, 15. */
export function keptRuns(list: readonly unknown[], self: Self): number[] {
  const ids: number[] = [];
  for (const run of list) {
    if (!isRecord(run)) continue;
    if (run["event"] !== "pull_request" || run["conclusion"] !== "success") continue;
    if (run["path"] !== WORKFLOW_PATH) continue;
    const head = run["head_repository"];
    if (!isRecord(head) || head["full_name"] !== self.repo) continue;
    if (run["head_sha"] !== self.headSha) continue;
    const id = idOf(run["id"]);
    if (id === undefined || String(id) === self.runId) continue;
    ids.push(id);
  }
  return ids;
}

/**
 * The job id of the pr-scope job of a candidate, when that job and its ci-draft-evidence step both concluded success
 * in the `steps[]` of the jobs response (R38, R40 item 16). Undefined when either is absent, duplicated or not successful.
 */
export function anchorJobId(jobs: unknown): number | undefined {
  const listed = isRecord(jobs) ? jobs["jobs"] : undefined;
  if (!isList(listed)) return undefined;
  const named = listed.filter((j) => isRecord(j) && j["name"] === ANCHOR_JOB);
  const job = named[0];
  if (named.length !== 1 || !isRecord(job) || job["conclusion"] !== "success") return undefined;
  const steps: unknown[] = isList(job["steps"]) ? job["steps"] : [];
  const evidence = steps.filter((s) => isRecord(s) && s["name"] === EVIDENCE_STEP);
  const step = evidence[0];
  if (evidence.length !== 1 || !isRecord(step) || step["conclusion"] !== "success")
    return undefined;
  return idOf(job["id"]);
}

/**
 * The one evidence of a candidate's annotations (R38): exactly one annotation titled ci-draft-evidence whose message
 * parses. A full page is refused, since its end may be cut off. Undefined when none of this holds.
 */
function evidenceOf(annotations: unknown): Evidence | undefined {
  if (!isList(annotations) || annotations.length >= ANNOTATIONS_PER_PAGE) return undefined;
  const titled = annotations.filter((a) => isRecord(a) && a["title"] === EVIDENCE_TITLE);
  const only = titled[0];
  if (titled.length !== 1 || !isRecord(only) || typeof only["message"] !== "string")
    return undefined;
  try {
    return parseEvidence(only["message"]);
  } catch {
    return undefined;
  }
}

/**
 * The decision of this run, or the next request it needs (spec 0287 R38, R40). Pure: it reads only its input. The
 * refusals come first, so an excluded run makes no request. Candidates are examined in listing order, at most
 * EXAMINED; a candidate that cannot be read or does not match is skipped, and the first match is accepted.
 */
export function decide(input: DecideInput): Verdict {
  const refused = refusal(input);
  if (refused !== undefined) return miss(refused);
  if (input.runs === undefined) return { done: false, call: { kind: "runs" } };
  const { self } = input;
  const list = workflowRuns(input.runs);
  if (list === undefined) return miss("the listing of build.yml runs is malformed");
  const kept = keptRuns(list, self);
  const examined = Math.min(kept.length, EXAMINED);
  for (let index = 0; index < examined; index++) {
    const runId = kept[index];
    if (runId === undefined) break;
    const candidate: Candidate | undefined = input.candidates[index];
    if (candidate === undefined) return { done: false, call: { kind: "jobs", index, runId } };
    const jobId = anchorJobId(candidate.jobs);
    if (jobId === undefined) continue;
    if (candidate.annotations === undefined)
      return { done: false, call: { kind: "annotations", index, jobId } };
    const ev = evidenceOf(candidate.annotations);
    if (ev === undefined || ev.head !== self.headSha || ev.tree !== self.tree) continue;
    if (ev.selected !== self.selected) continue;
    return {
      done: true,
      decision: {
        reuse: true,
        runId: String(runId),
        tree: ev.tree,
        reason: `draft run ${runId} passed on tree ${ev.tree} with the same selection`,
      },
    };
  }
  if (kept.length === 0)
    return miss(
      `no successful pull_request run of ${WORKFLOW_PATH} for this head SHA, other than this run`,
    );
  if (kept.length > EXAMINED)
    return miss(`no match among the ${EXAMINED} newest candidate runs, the examined bound (R38)`);
  return miss(`no candidate run carries one matching ${EVIDENCE_TITLE} annotation`);
}

/** The default dependencies: git for the trees and the changed files, the REST API with the job token for the rest. */
export function defaultDeps(env: NodeJS.ProcessEnv): Deps {
  const git = (args: string[]): string =>
    execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  return {
    readTree: () => git(["rev-parse", "HEAD^{tree}"]).trim(),
    readChanged: () =>
      git(["diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD"])
        .split("\0")
        .filter((p) => p !== ""),
    abortAfter: (ms) => AbortSignal.timeout(ms),
    fetchJson: async (url, signal) => {
      const token = env["GITHUB_TOKEN"] ?? "";
      if (token === "") throw new Error("GITHUB_TOKEN is not set");
      const root = env["GITHUB_API_URL"] || "https://api.github.com";
      const res = await fetch(`${root}${url}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal,
      });
      if (!res.ok) throw new Error(`a request answered HTTP ${res.status}`);
      return res.json();
    },
    appendFile: (path, text) => fs.appendFileSync(path, text),
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A local read that may fail: null when it does, so decide() refuses. */
function tryRead<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function urlOf(self: Self, call: Call): string {
  if (call.kind === "runs") return listingUrl(self);
  if (call.kind === "jobs") return jobsUrl(self, call.runId);
  return annotationsUrl(self, call.jobId);
}

/** Folds the response of `call` into the input of the next decide(). */
function absorb(input: DecideInput, call: Call, body: unknown): DecideInput {
  if (call.kind === "runs") return { ...input, runs: body };
  if (call.kind === "jobs") return { ...input, candidates: [...input.candidates, { jobs: body }] };
  return {
    ...input,
    candidates: input.candidates.map((c, i) =>
      i === call.index ? { ...c, annotations: body } : c,
    ),
  };
}

/** The lookup: reads this run's inputs, then makes the requests decide() names, one at a time, within the deadline. */
async function lookup(env: NodeJS.ProcessEnv, deps: Deps): Promise<Decision> {
  const deadline = deps.abortAfter(DEADLINE_MS);
  const self: Self = {
    repo: env["GITHUB_REPOSITORY"] ?? "",
    runId: env["GITHUB_RUN_ID"] ?? "",
    tier: env["TIER"] ?? "",
    headSha: env["HEAD_SHA"] ?? "",
    tree: tryRead(() => deps.readTree()),
    selected: env["SELECTED"] ?? "",
  };
  let input: DecideInput = { self, changed: tryRead(() => deps.readChanged()), candidates: [] };
  let calls = 0;
  for (;;) {
    const verdict = decide(input);
    if (verdict.done) return verdict.decision;
    if (calls >= MAX_CALLS) throw new Error(`the lookup exceeded its ${MAX_CALLS} requests`);
    if (deadline.aborted)
      throw new Error(`the lookup exceeded its ${DEADLINE_MS / 1000} s deadline`);
    const signal = AbortSignal.any([deadline, deps.abortAfter(REQUEST_MS)]);
    const body = await deps.fetchJson(urlOf(self, verdict.call), signal);
    calls++;
    input = absorb(input, verdict.call, body);
  }
}

function summaryText(decision: Decision): string {
  if (decision.reuse)
    return `### Draft reuse\n\nReused: draft run \`${decision.runId}\` passed on tree \`${decision.tree}\` with the same selection (spec 0287 R38). The jobs of R39 are skipped, and ci-result cites the run.\n`;
  return `### Draft reuse\n\nNot reused: ${decision.reason}. Every job of the ready set runs (spec 0287 R40).\n`;
}

/** The evidence of the draft run: one line on stdout, or a refusal on stderr with exit 1 (R38). */
function evidenceMain(env: NodeJS.ProcessEnv, deps: Deps): number {
  try {
    const line = encodeEvidence({
      head: env["HEAD_SHA"] ?? "",
      tree: deps.readTree(),
      selected: env["SELECTED"] ?? "",
    });
    process.stdout.write(`${line}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`ci-draft-reuse: the evidence is not written: ${errorText(e)}\n`);
    return 1;
  }
}

/**
 * Runs the lookup, or with `evidence` the draft evidence, and writes its results. Returns the exit code: always 0 in
 * lookup mode, since a failure of any step is a `reuse=false` with the cause on stderr, never a failed job.
 */
export async function main(
  env: NodeJS.ProcessEnv,
  deps: Deps = defaultDeps(env),
  evidence = false,
): Promise<number> {
  if (evidence) return evidenceMain(env, deps);
  let decision: Decision;
  try {
    decision = await lookup(env, deps);
  } catch (e) {
    decision = { reuse: false, runId: "", tree: "", reason: `the lookup failed: ${errorText(e)}` };
    process.stderr.write(`ci-draft-reuse: ${errorText(e)}\n`);
  }
  // The summary is cosmetic: a failed write never discards a decision.
  try {
    const summary = env["GITHUB_STEP_SUMMARY"];
    if (summary !== undefined && summary !== "") deps.appendFile(summary, summaryText(decision));
  } catch (e) {
    process.stderr.write(`ci-draft-reuse: ${errorText(e)}\n`);
  }
  process.stdout.write(`ci-draft-reuse: reuse=${decision.reuse}: ${decision.reason}\n`);
  const out = env["GITHUB_OUTPUT"];
  if (out === undefined || out === "") {
    process.stderr.write("ci-draft-reuse: GITHUB_OUTPUT is not set, no output written\n");
    return 0;
  }
  try {
    deps.appendFile(
      out,
      `reuse=${decision.reuse ? "true" : "false"}\nreuse-run-id=${decision.runId}\n`,
    );
  } catch (e) {
    process.stderr.write(`ci-draft-reuse: ${errorText(e)}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.env, defaultDeps(process.env), process.argv.includes("--evidence")).then((code) => {
    process.exitCode = code;
  });
}
