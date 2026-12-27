// ci-slo-report.test.ts — the SLO report of build.yml (spec 0147 R48, issue #2642): the placement of a run, the reuse of a
// ready run, the rows, the percentiles, the runner-minutes, the span, the breaches and the failed reads of
// scripts/lib/ci-budget/slo-report.ts, the guard on the build.yml names it reads, and the --slo-report CLI of
// scripts/ci-durations-refresh.ts. Offline: the library reads through an injected gh runner and an injected sleep; the
// CLI reads through a fake `gh` on PATH under mkdtemp, its retries under the fast clock. The budget is the fixture of
// scripts/tests/fixtures/ci-budget/, whose SLOs (240, 420 and 780 seconds) and 240 runner-minutes equal ci/ci-budget.yml.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { load } from "js-yaml";
import { parseBudget, type BudgetFile } from "../lib/ci-budget/data.ts";
import {
  failureText,
  formatDuration,
  LIMIT,
  measureSlos,
  placementOf,
  renderSlos,
  warningsOf,
  type Placement,
  type SloReport,
  type SloRow,
} from "../lib/ci-budget/slo-report.ts";
import type { JobRecord, RunRecord, StepRecord } from "../lib/ci-run-outcomes/classify.ts";
import type { GhRunner } from "../lib/ci-run-outcomes/fetch.ts";
import { fixture } from "./fixtures/ci-budget/support.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUILD_YML = path.join(root, ".github/workflows/build.yml");
const script = path.join(root, "scripts/ci-durations-refresh.ts");
const fastClock = pathToFileURL(path.join(root, "scripts/tests/lib/fast-clock.ts")).href;

const BUDGET: BudgetFile = parseBudget(fixture("ci-budget.yml"));
const REPO = "o/r";
const T0 = Date.parse("2026-12-20T00:00:00Z");
const SINCE = "2026-12-20T00:00:00Z";
const UNTIL = "2026-12-27T00:00:00Z";
const REUSE = "Run node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts";

const iso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");

/** A completed build.yml run of `event` on feat/x, lasting `seconds` (default 10 minutes) unless updated_at is given. */
function run(id: number, event: string, seconds = 600, over: Partial<RunRecord> = {}): RunRecord {
  const started = over.run_started_at ?? iso(T0);
  return {
    id,
    event,
    workflow_id: 7,
    status: "completed",
    conclusion: "success",
    head_branch: "feat/x",
    head_repository: { full_name: REPO },
    run_started_at: started,
    updated_at: iso(Date.parse(started) + seconds * 1000),
    created_at: iso(T0),
    ...over,
  };
}

/** A job of `minutes` runner-minutes, started at T0. */
function job(
  name: string,
  conclusion: string | null,
  steps: StepRecord[] = [],
  minutes = 5,
): JobRecord {
  return {
    id: 0,
    name,
    conclusion,
    started_at: iso(T0),
    completed_at: iso(T0 + minutes * 60_000),
    steps,
  };
}

const step = (name: string, conclusion: string | null): StepRecord => ({ name, conclusion });
const scope = (steps: StepRecord[]): JobRecord => job("pr-scope", "success", steps, 1);
const draftScope = (): JobRecord =>
  scope([step("ci-draft-evidence", "success"), step(REUSE, "skipped")]);
const readyScope = (...extra: StepRecord[]): JobRecord =>
  scope([step("ci-draft-evidence", "skipped"), step(REUSE, "success"), ...extra]);
const callers = (state: "success" | "skipped"): JobRecord[] =>
  ["modules", "governance", "extensions", "integration"].map((name) => job(name, state));

interface Entry {
  readonly run: RunRecord;
  readonly jobs: JobRecord[] | null;
}
const entry = (r: RunRecord, jobs: JobRecord[] | null): Entry => ({ run: r, jobs });

/** A green draft run, lasting `seconds`. */
const greenDraft = (id: number, seconds = 600, over: Partial<RunRecord> = {}): Entry =>
  entry(run(id, "pull_request", seconds, over), [
    draftScope(),
    job("gate / checks", "success"),
    ...callers("success"),
    job("ci-result", "success"),
  ]);

/** A green ready run that reused the draft result: the callers skipped, no ci-draft-reused step. */
const reusedReady = (id: number, seconds = 300): Entry =>
  entry(run(id, "pull_request", seconds), [
    readyScope(),
    job("gate / checks", "success"),
    ...callers("skipped"),
    job("ci-result", "success"),
  ]);

const greenQueue = (id: number, seconds = 600): Entry =>
  entry(run(id, "merge_group", seconds), [job("gate / checks", "success")]);

interface Corpus {
  readonly runs: RunRecord[];
  readonly jobs: Record<number, JobRecord[] | "gap">;
  readonly listed?: number;
  readonly merged?: number | "incomplete";
  readonly listingStatus?: number;
  readonly searchStatus?: number;
}

const corpus = (entries: readonly Entry[], over: Partial<Corpus> = {}): Corpus => ({
  runs: entries.map((e) => e.run),
  jobs: Object.fromEntries(entries.map((e) => [e.run.id, e.jobs ?? "gap"])),
  merged: 0,
  ...over,
});

const httpError = (status: number): Error => new Error(`gh: failure (HTTP ${status})`);

/** A fake gh that serves the corpus, and records every endpoint it is asked for. */
function fakeGh(data: Corpus): { runner: GhRunner; calls: string[] } {
  const calls: string[] = [];
  const runner: GhRunner = async (args) => {
    const endpoint = args[args.length - 1];
    calls.push(endpoint);
    if (endpoint.startsWith("search/issues?")) {
      if (data.searchStatus !== undefined) throw httpError(data.searchStatus);
      const merged = data.merged ?? 0;
      return JSON.stringify(
        merged === "incomplete"
          ? { total_count: 0, incomplete_results: true, items: [] }
          : { total_count: merged, incomplete_results: false, items: [] },
      );
    }
    const jobsOf = /\/actions\/runs\/(\d+)\/jobs\?/.exec(endpoint);
    if (jobsOf !== null) {
      const listing = data.jobs[Number(jobsOf[1])];
      if (listing === "gap" || listing === undefined) throw httpError(502);
      return JSON.stringify({ total_count: listing.length, jobs: listing });
    }
    if (data.listingStatus !== undefined) throw httpError(data.listingStatus);
    const page = Number(new URL(`https://x/${endpoint}`).searchParams.get("page") ?? "1");
    return JSON.stringify({
      total_count: data.listed ?? data.runs.length,
      workflow_runs: data.runs.slice((page - 1) * 100, page * 100),
    });
  };
  return { runner, calls };
}

async function measure(data: Corpus, window: { since?: string; until?: string } = {}) {
  const gh = fakeGh(data);
  const sleeps: number[] = [];
  const report = await measureSlos({
    repo: REPO,
    since: window.since ?? SINCE,
    until: window.until ?? UNTIL,
    budget: BUDGET,
    io: { runner: gh.runner, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 1000 },
  });
  return { report, calls: gh.calls, sleeps };
}

const rowOf = (report: SloReport, key: SloRow["key"]): SloRow => {
  const found = report.rows.find((row) => row.key === key);
  assert.ok(found, `row ${key}`);
  return found;
};

const lineStarting = (report: SloReport, prefix: string): string | undefined =>
  renderSlos(report).find((text) => text.startsWith(prefix));

describe("placementOf: the row of a run (R48)", () => {
  const table: [string, RunRecord, JobRecord[] | null, Placement][] = [
    ["merge_group is queue", run(1, "merge_group"), [job("gate / checks", "success")], "queue"],
    ["a draft run: the evidence step ran", run(2, "pull_request"), [draftScope()], "draft"],
    [
      "a ready run: the reuse lookup ran, no ci-draft-reused step, callers skipped",
      run(3, "pull_request"),
      [readyScope(), job("gate / checks", "success"), ...callers("skipped")],
      "ready-reused",
    ],
    [
      "ready and the ci-draft-reused step succeeded: reused",
      run(4, "pull_request"),
      [readyScope(step("ci-draft-reused", "success")), ...callers("skipped")],
      "ready-reused",
    ],
    [
      "ready and the ci-draft-reused step skipped: not reused",
      run(5, "pull_request"),
      [readyScope(step("ci-draft-reused", "skipped")), ...callers("skipped")],
      "ready",
    ],
    [
      "a narrow full ready run skips modules but runs governance: not reused",
      run(6, "pull_request"),
      [
        readyScope(),
        job("gate / checks", "success"),
        job("modules", "skipped"),
        job("governance", "success"),
        job("governance / checks", "success"),
        job("extensions", "skipped"),
        job("integration", "skipped"),
      ],
      "ready",
    ],
    [
      "all four callers skipped but a gate job failed: not reused",
      run(7, "pull_request"),
      [readyScope(), job("gate / checks", "failure"), ...callers("skipped")],
      "ready",
    ],
    [
      "the reuse lookup did not run: the tier is not identified",
      run(8, "pull_request"),
      [scope([step("ci-draft-evidence", "skipped"), step(REUSE, "skipped")])],
      "unidentified",
    ],
    ["no pr-scope job: the tier is not identified", run(9, "pull_request"), [], "unidentified"],
    ["no job listing: the tier is not identified", run(10, "pull_request"), null, "unidentified"],
    ["a push counts only in the runner-minutes", run(11, "push"), [draftScope()], "other"],
    ["a dispatch counts only in the runner-minutes", run(12, "workflow_dispatch"), null, "other"],
  ];
  for (const [name, r, jobs, expected] of table) {
    it(name, () => assert.equal(placementOf(r, jobs), expected));
  }
});

describe("measureSlos: rows, percentiles and the classes they take (R48)", () => {
  it("takes the nearest-rank p50 and p90 of the wall time of the passed and failed runs", async () => {
    const walls = [60, 120, 180, 240, 300];
    const { report } = await measure(corpus(walls.map((s, i) => greenDraft(i + 1, s))));
    const draft = rowOf(report, "draft");
    assert.equal(draft.runs, 5);
    assert.equal(draft.p50, 180);
    assert.equal(draft.p90, 300);
    assert.equal(draft.slo, 240);
  });

  it("counts a failed run in its row and in the failed count", async () => {
    const failed = entry(run(2, "pull_request", 120), [
      draftScope(),
      job("gate / checks", "failure"),
      job("ci-result", "failure"),
    ]);
    const { report } = await measure(corpus([greenDraft(1, 60), failed]));
    assert.equal(rowOf(report, "draft").runs, 2);
    assert.equal(rowOf(report, "draft").failed, 1);
  });

  it("leaves a superseded draft run out of every percentile and does not count it as failed", async () => {
    // Run 2 is cancelled by run 3, which starts while it runs; its only failing job is ci-result (issue #2642).
    const replaced = entry(run(2, "pull_request", 600, { conclusion: "cancelled" }), [
      draftScope(),
      job("gate / checks", "cancelled"),
      job("ci-result", "failure"),
    ]);
    const newer = greenDraft(3, 120, { run_started_at: iso(T0 + 300_000) });
    const { report } = await measure(corpus([replaced, newer]));
    const draft = rowOf(report, "draft");
    assert.equal(draft.runs, 1);
    assert.equal(draft.failed, 0);
    assert.equal(draft.p90, 120);
    assert.equal(report.notes.superseded, 1);
  });

  it("gives a tier with no run 'no run' and no duration", async () => {
    const { report } = await measure(corpus([greenDraft(1), greenQueue(2)]));
    const reused = rowOf(report, "ready-reused");
    assert.equal(reused.runs, 0);
    assert.equal(reused.p50, undefined);
    assert.equal(reused.p90, undefined);
    assert.equal(
      lineStarting(report, "| ready (draft result reused) |"),
      "| ready (draft result reused) | 0 | 0 | no run | no run | 7m00 | no run |",
    );
  });

  it("gives both ready rows the ready SLO, and the queue row the queue SLO", async () => {
    const { report } = await measure(corpus([]));
    assert.equal(rowOf(report, "ready").slo, 420);
    assert.equal(rowOf(report, "ready-reused").slo, 420);
    assert.equal(rowOf(report, "queue").slo, 780);
    assert.equal(rowOf(report, "draft").slo, 240);
  });

  it("reads a narrow full ready run into the ready (full set) row, not into the reused row", async () => {
    const narrow = entry(run(2, "pull_request", 300), [
      readyScope(),
      job("gate / checks", "success"),
      job("modules", "skipped"),
      job("governance", "success"),
      job("governance / checks", "success"),
      job("extensions", "skipped"),
      job("integration", "skipped"),
      job("ci-result", "success"),
    ]);
    const { report } = await measure(corpus([narrow, reusedReady(3)]));
    assert.equal(rowOf(report, "ready").runs, 1);
    assert.equal(rowOf(report, "ready-reused").runs, 1);
  });

  it("counts a run of another event in the runner-minutes only", async () => {
    const push = entry(run(2, "push"), [job("gate / checks", "success"), job("lint", "success")]);
    const { report } = await measure(corpus([greenDraft(1), push]));
    assert.equal(report.notes.otherEvents, 1);
    assert.equal(rowOf(report, "draft").runs, 1);
    assert.equal(report.listed, 2);
  });

  it("sums the runner-minutes of every run read, whatever its event and outcome, over the merged pull requests", async () => {
    const pr = entry(run(1, "pull_request"), [
      draftScope(),
      job("gate / checks", "success", [], 5),
    ]);
    const push = entry(run(2, "push"), [job("a", "success", [], 5), job("b", "failure", [], 5)]);
    const cancelled = entry(run(3, "merge_group", 600, { conclusion: "cancelled" }), [
      job("gate / checks", "cancelled", [], 4),
    ]);
    const { report } = await measure(corpus([pr, push, cancelled], { merged: 4 }));
    assert.equal(report.runnerMinutes, 20);
    assert.equal(report.mean, 5);
    assert.equal(
      renderSlos(report).at(-1),
      "Runner-minutes: 20.0 over 4 merged pull requests, 5.0 per merged pull request, budget 240.",
    );
  });

  it("gives every row 'no run', no mean and no warning for an empty window", async () => {
    const { report } = await measure(corpus([], { merged: 0 }));
    assert.equal(report.total, 0);
    assert.equal(report.runnerMinutes, 0);
    assert.equal(report.mean, null);
    assert.ok(report.rows.every((row) => row.runs === 0 && row.p90 === undefined));
    assert.equal(
      renderSlos(report)[0],
      `SLO report of build.yml, span ${SINCE} .. ${UNTIL}: 0 runs read.`,
    );
    assert.deepEqual(warningsOf(report), []);
  });
});

describe("the span (R48): at most LIMIT runs, stated in one plain line", () => {
  it("reads the newest 500 of 812, starts the span at the oldest of them and warns of nothing", async () => {
    // Newest first: run i was created 812 - i minutes after T0 and lasts one minute, so no breach is possible.
    const entries = Array.from({ length: 812 }, (_, i) => {
      const created = iso(T0 + (812 - i) * 60_000);
      const over = { created_at: created, run_started_at: created };
      return entry(run(i + 1, "pull_request", 60, over), [
        draftScope(),
        job("gate / checks", "success", [], 1),
      ]);
    });
    const { report, calls } = await measure(corpus(entries, { listed: 812, merged: 7 }));
    const oldest = entries[LIMIT - 1].run.created_at;
    assert.equal(report.capped, true);
    assert.equal(report.listed, LIMIT);
    assert.equal(report.total, 812);
    assert.equal(report.spanSince, oldest);
    const search = calls.find((call) => call.startsWith("search/issues?")) ?? "";
    assert.equal(
      new URL(`https://x/${search}`).searchParams.get("q"),
      `repo:${REPO} is:pr is:merged merged:${oldest}..${UNTIL}`,
    );
    assert.match(
      renderSlos(report)[0],
      /the window holds 812 runs, the newest 500 are read, so the span starts at the oldest of them/,
    );
    assert.deepEqual(warningsOf(report), []);
  });
});

describe("breaches print a warning and fail nothing (R48)", () => {
  it("warns on a queue p90 above its SLO, with both durations", async () => {
    const queue = [1, 2, 3].map((id) => greenQueue(id, 1200));
    const { report } = await measure(corpus(queue, { merged: 4 }));
    assert.equal(rowOf(report, "queue").p90, 1200);
    assert.deepEqual(warningsOf(report), [
      "::warning title=CI SLO above budget::queue p90 20m00 is above its SLO 13m00 (3 runs)",
    ]);
  });

  it("does not warn on a p90 equal to its SLO", async () => {
    const { report } = await measure(corpus([greenQueue(1, 780)], { merged: 1 }));
    assert.deepEqual(warningsOf(report), []);
  });

  it("warns on a mean above the per-merged-pull-request budget", async () => {
    const jobs = Array.from({ length: 50 }, (_, i) => job(`j${i}`, "success", [], 5));
    const { report } = await measure(corpus([entry(run(1, "push"), jobs)], { merged: 1 }));
    assert.equal(report.mean, 250);
    assert.deepEqual(warningsOf(report), [
      "::warning title=CI runner-minutes above budget::250.0 runner-minutes per merged pull request, above the budget of 240",
    ]);
  });

  it("says so and gives no mean when no pull request merged, and warns of nothing", async () => {
    const { report } = await measure(corpus([greenQueue(1, 60)], { merged: 0 }));
    assert.equal(report.mean, null);
    assert.deepEqual(warningsOf(report), []);
    assert.match(renderSlos(report).at(-1) ?? "", /no merged pull request in the span, so no mean/);
  });
});

describe("a read that fails (R48): retried, then the job fails and the output is marked incomplete", () => {
  it("rejects when the run listing still fails after four attempts, backing off 1, 2 and 4 s", async () => {
    const sleeps: number[] = [];
    const gh = fakeGh(corpus([], { listingStatus: 502 }));
    await assert.rejects(
      measureSlos({
        repo: REPO,
        since: SINCE,
        until: UNTIL,
        budget: BUDGET,
        io: { runner: gh.runner, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 1000 },
      }),
      /cannot list the runs \(page 1\) after 4 attempts/,
    );
    assert.deepEqual(sleeps, [1000, 2000, 4000]);
  });

  it("rejects at once on a 4xx answer, without a retry", async () => {
    const sleeps: number[] = [];
    const gh = fakeGh(corpus([], { listingStatus: 404 }));
    await assert.rejects(
      measureSlos({
        repo: REPO,
        since: SINCE,
        until: UNTIL,
        budget: BUDGET,
        io: { runner: gh.runner, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 1000 },
      }),
      /HTTP 404/,
    );
    assert.deepEqual(sleeps, []);
  });

  it("keeps the table of a job listing gap, marked incomplete, and counts the gap as unknown", async () => {
    const { report } = await measure(corpus([greenDraft(1), entry(run(2, "pull_request"), null)]));
    assert.deepEqual(report.incomplete, ["1 run(s) with an unreadable job listing (run 2)"]);
    assert.equal(report.notes.unknown, 1);
    assert.equal(rowOf(report, "draft").runs, 1);
    assert.match(renderSlos(report)[1], /^Incomplete: 1 run\(s\) with an unreadable job listing/);
  });

  it("marks a merged count that the search left incomplete, and gives no mean", async () => {
    const { report } = await measure(corpus([greenQueue(1)], { merged: "incomplete" }));
    assert.equal(report.merged, null);
    assert.equal(report.mean, null);
    assert.match(report.incomplete[0], /the merged pull requests could not be counted/);
    assert.match(renderSlos(report).at(-1) ?? "", /could not be counted, so no mean/);
  });

  it("marks a failed search request the same way", async () => {
    const { report } = await measure(corpus([greenQueue(1)], { searchStatus: 404 }));
    assert.match(report.incomplete[0], /could not be counted \(gh: failure \(HTTP 404\)\)/);
  });
});

describe("failureText: the reason of a failed read, as one printable line (R48)", () => {
  it("keeps the first line of gh's text and replaces its control characters", () => {
    assert.equal(failureText(new Error("gh: boom\nsecond line\u0007")), "gh: boom");
    assert.equal(failureText(new Error("a\u001bb")), "a?b");
    assert.equal(failureText("plain"), "plain");
  });
});

describe("formatDuration: a duration as 9m22", () => {
  it("writes whole minutes and two digits of seconds", () => {
    assert.equal(formatDuration(562), "9m22");
    assert.equal(formatDuration(240), "4m00");
    assert.equal(formatDuration(0), "0m00");
  });
});

// The names the report reads from build.yml (R48): a rename or a removal breaks the reading, so the test fails first.
const CALLER_JOBS = ["gate", "modules", "governance", "extensions", "integration", "ci-result"];
type Step = { readonly name?: string; readonly run?: string };

/** The step name GitHub shows: the name, or `Run <first line>` of an unnamed run step. */
const shownName = (s: Step): string => s.name ?? `Run ${(s.run ?? "").split("\n")[0]}`;

/** What the report reads from build.yml; empty when the workflow still has every name it reads. */
function guardFindings(workflow: unknown): string[] {
  const jobs = (workflow as { jobs?: Record<string, unknown> }).jobs ?? {};
  const findings = CALLER_JOBS.filter((id) => !(id in jobs)).map((id) => `job '${id}' is missing`);
  const steps = (jobs["pr-scope"] as { steps?: Step[] } | undefined)?.steps ?? [];
  if (!steps.some((s) => s.name === "ci-draft-evidence")) {
    findings.push("pr-scope has no step named ci-draft-evidence");
  }
  if (!steps.some((s) => shownName(s).endsWith("scripts/ci-draft-reuse.ts"))) {
    findings.push("pr-scope has no step running scripts/ci-draft-reuse.ts");
  }
  return findings;
}

describe("build.yml guard: the names the report reads (R48)", () => {
  const workflow: unknown = load(readFileSync(BUILD_YML, "utf8"));

  it("finds every job and step the report reads in build.yml", () => {
    assert.deepEqual(guardFindings(workflow), []);
  });

  it("fails when a caller job is renamed", () => {
    const doc = structuredClone(workflow) as { jobs: Record<string, unknown> };
    doc.jobs["modules-x"] = doc.jobs.modules;
    delete doc.jobs.modules;
    assert.deepEqual(guardFindings(doc), ["job 'modules' is missing"]);
  });

  it("fails when the ci-result job is removed", () => {
    const doc = structuredClone(workflow) as { jobs: Record<string, unknown> };
    delete doc.jobs["ci-result"];
    assert.deepEqual(guardFindings(doc), ["job 'ci-result' is missing"]);
  });

  it("fails when the ci-draft-evidence step is renamed", () => {
    const doc = structuredClone(workflow) as { jobs: Record<string, { steps: Step[] }> };
    doc.jobs["pr-scope"].steps = doc.jobs["pr-scope"].steps.map((s) =>
      s.name === "ci-draft-evidence" ? { ...s, name: "draft-evidence" } : s,
    );
    assert.deepEqual(guardFindings(doc), ["pr-scope has no step named ci-draft-evidence"]);
  });

  it("fails when the step running scripts/ci-draft-reuse.ts is removed", () => {
    const doc = structuredClone(workflow) as { jobs: Record<string, { steps: Step[] }> };
    doc.jobs["pr-scope"].steps = doc.jobs["pr-scope"].steps.filter(
      (s) => !shownName(s).endsWith("scripts/ci-draft-reuse.ts"),
    );
    assert.deepEqual(guardFindings(doc), [
      "pr-scope has no step running scripts/ci-draft-reuse.ts",
    ]);
  });
});

describe("ci-durations-refresh --slo-report (against a fake gh on PATH)", () => {
  interface Scenario {
    readonly runs: RunRecord[];
    readonly jobs: Record<string, JobRecord[]>;
    readonly gap?: number[];
    readonly merged?: number | "incomplete";
    readonly listingStatus?: number;
  }

  // The fake gh answers the three endpoints of the report from scenario.json, and logs every endpoint it is asked.
  const GH = `#!/usr/bin/env node
const fs = require("node:fs");
const d = process.env.FAKE_GH_DIR;
const endpoint = process.argv[process.argv.length - 1];
fs.appendFileSync(d + "/calls.log", endpoint + "\\n");
const sc = JSON.parse(fs.readFileSync(d + "/scenario.json", "utf8"));
const out = (o) => process.stdout.write(JSON.stringify(o));
const fail = (code) => { process.stderr.write("gh: failure (HTTP " + code + ")\\n"); process.exit(1); };
if (endpoint.startsWith("search/issues?")) {
  if (sc.merged === "incomplete") out({ total_count: 0, incomplete_results: true, items: [] });
  else out({ total_count: sc.merged || 0, incomplete_results: false, items: [] });
} else if (/\\/actions\\/runs\\/(\\d+)\\/jobs\\?/.test(endpoint)) {
  const id = Number(/\\/actions\\/runs\\/(\\d+)\\//.exec(endpoint)[1]);
  if ((sc.gap || []).includes(id)) fail(502);
  const jobs = sc.jobs[String(id)] || [];
  out({ total_count: jobs.length, jobs });
} else {
  if (sc.listingStatus) fail(sc.listingStatus);
  const page = Number(new URL("https://x/" + endpoint).searchParams.get("page") || "1");
  out({ total_count: sc.runs.length, workflow_runs: sc.runs.slice((page - 1) * 100, page * 100) });
}
`;

  let dir = "";
  let repoDir = "";
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), "slo-report-test-"));
    repoDir = path.join(dir, "repo");
    mkdirSync(path.join(repoDir, "ci"), { recursive: true });
    writeFileSync(path.join(repoDir, "ci/ci-budget.yml"), fixture("ci-budget.yml"));
    writeFileSync(path.join(dir, "gh"), GH);
    chmodSync(path.join(dir, "gh"), 0o755);
  });
  after(() => {
    if (dir.includes("slo-report-test-")) rmSync(dir, { recursive: true, force: true });
  });

  function cli(scenario: Scenario, args: string[]) {
    writeFileSync(path.join(dir, "scenario.json"), JSON.stringify(scenario));
    writeFileSync(path.join(dir, "calls.log"), "");
    const summaryFile = path.join(dir, "summary.md");
    writeFileSync(summaryFile, "");
    const r = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", fastClock, script, ...args],
      {
        encoding: "utf8",
        env: {
          PATH: `${dir}${path.delimiter}${process.env.PATH}`,
          FAKE_GH_DIR: dir,
          CREWRIG_REPO_DIR: repoDir,
          GITHUB_REPOSITORY: REPO,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
      },
    );
    const calls = readFileSync(path.join(dir, "calls.log"), "utf8").split("\n").filter(Boolean);
    return {
      status: r.status,
      stdout: r.stdout,
      stderr: r.stderr,
      calls,
      summary: readFileSync(summaryFile, "utf8"),
    };
  }

  const window = ["--since", SINCE, "--until", UNTIL];
  const jobsOf = (entries: Entry[]): Record<string, JobRecord[]> =>
    Object.fromEntries(entries.filter((e) => e.jobs !== null).map((e) => [e.run.id, e.jobs ?? []]));

  it("prints the table, warns on a queue p90 above its SLO, appends the summary and exits 0", () => {
    const queue = [1, 2, 3].map((id) => greenQueue(id, 1200));
    const res = cli({ runs: queue.map((e) => e.run), jobs: jobsOf(queue), merged: 4 }, [
      "--slo-report",
      ...window,
    ]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(
      res.stdout,
      /^::warning title=CI SLO above budget::queue p90 20m00 is above its SLO 13m00 \(3 runs\)$/m,
    );
    assert.match(
      res.stdout,
      /^ci-durations-refresh: \| queue \| 3 \| 0 \| 20m00 \| 20m00 \| 13m00 \| yes \|$/m,
    );
    assert.match(
      res.stdout,
      /^ci-durations-refresh: \| ready \(draft result reused\) \| 0 \| 0 \| no run \| no run \|/m,
    );
    assert.match(res.summary, /^### CI SLOs of build\.yml/m);
    assert.match(res.summary, /^\| queue \| 3 \| 0 \| 20m00 \| 20m00 \| 13m00 \| yes \|$/m);
  });

  it("reads the 7 days up to now when no window is given", () => {
    const nowBefore = Date.now();
    const res = cli({ runs: [], jobs: {} }, ["--slo-report"]);
    const nowAfter = Date.now();
    assert.equal(res.status, 0, res.stderr);
    const listing = res.calls.find((c) => c.includes("/actions/workflows/build.yml/runs?"));
    assert.ok(listing, "the run listing of build.yml was not requested");
    const created = new URL(`https://x/${listing}`).searchParams.get("created") ?? "";
    const [since, until, extra] = created.split("..");
    assert.ok(
      since !== undefined && until !== undefined && extra === undefined,
      `created=${created}`,
    );
    assert.ok(
      Date.parse(until) >= nowBefore - 1000 && Date.parse(until) <= nowAfter,
      `the span ends at ${until}, not at now`,
    );
    assert.equal(Date.parse(until) - Date.parse(since), 7 * 86_400_000, `created=${created}`);
  });

  it("exits 1 with the output marked incomplete when the run listing stays failing", () => {
    const res = cli({ runs: [], jobs: {}, listingStatus: 502 }, ["--slo-report", ...window]);
    assert.equal(res.status, 1);
    assert.match(
      res.stdout,
      /^ci-durations-refresh: Incomplete: the runs of build\.yml could not be read/m,
    );
    assert.doesNotMatch(res.stdout, /\| draft \|/);
    assert.match(res.summary, /Incomplete:/);
    assert.equal(res.calls.filter((c) => c.includes("/actions/workflows/")).length, 4);
  });

  it("prints the table marked incomplete and exits 1 when a job listing stays unreadable", () => {
    const draft = greenDraft(1);
    const res = cli(
      { runs: [draft.run, run(2, "pull_request")], jobs: jobsOf([draft]), gap: [2], merged: 1 },
      ["--slo-report", ...window],
    );
    assert.equal(res.status, 1);
    assert.match(
      res.stdout,
      /^ci-durations-refresh: Incomplete: 1 run\(s\) with an unreadable job listing \(run 2\)/m,
    );
    assert.match(res.stdout, /^ci-durations-refresh: \| draft \| 1 \| 0 \| 10m00 \|/m);
  });

  it("exits 2 on a malformed window before any read", () => {
    const res = cli({ runs: [], jobs: {} }, ["--slo-report", "--since", "2026-13-40"]);
    assert.equal(res.status, 2);
    assert.equal(res.calls.length, 0);
  });

  it("exits 2 when --since is given to another mode", () => {
    const res = cli({ runs: [], jobs: {} }, ["--check-only", "--since", SINCE]);
    assert.equal(res.status, 2);
    assert.equal(res.calls.length, 0);
  });
});
