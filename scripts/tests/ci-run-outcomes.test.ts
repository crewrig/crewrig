// Ticket #2414 Part A: the run-outcome classifier (classify.ts), the gh api client (fetch.ts, driven by an
// injected runner and an injected sleep) and the CLI (ci-run-outcomes.ts, driven by a fake `gh` on PATH
// under mkdtemp). The real `gh` and the network are never used; no test waits on a real backoff.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { classifyRun, summarize } from "../lib/ci-run-outcomes/classify.ts";
import type { Entry, JobRecord, RunRecord } from "../lib/ci-run-outcomes/classify.ts";
import { readRuns, ReadError } from "../lib/ci-run-outcomes/fetch.ts";
import type { GhRunner } from "../lib/ci-run-outcomes/fetch.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = path.join(root, "scripts/ci-run-outcomes.ts");
const fastClock = pathToFileURL(path.join(root, "scripts/tests/lib/fast-clock.ts")).href;

const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();
const COMPOSITE = "Run ./.github/actions/ci-job";

function run(id: number, over: Partial<RunRecord> = {}): RunRecord {
  return {
    id,
    workflow_id: 7,
    status: "completed",
    conclusion: "success",
    head_branch: "feat/x",
    head_repository: { full_name: "o/r" },
    run_started_at: at(0),
    updated_at: at(10),
    created_at: at(0),
    ...over,
  };
}

function job(
  id: number,
  conclusion: string | null,
  steps: { name: string; conclusion: string | null }[] = [],
  times: [string | null, string | null] = [at(0), at(5)],
): JobRecord {
  return {
    id,
    name: `job-${id}`,
    conclusion,
    started_at: times[0],
    completed_at: times[1],
    steps,
  };
}

const okJob = (id: number): JobRecord =>
  job(id, "success", [{ name: COMPOSITE, conclusion: "success" }]);
const cancelledWithFailingStep = (id: number): JobRecord =>
  job(id, "cancelled", [{ name: COMPOSITE, conclusion: "failure" }]);
const cancelledPlain = (id: number): JobRecord =>
  job(id, "cancelled", [{ name: COMPOSITE, conclusion: "cancelled" }]);

describe("classifyRun", () => {
  it("classifies a success run without failing unit as passed", () => {
    const r = run(1);
    assert.equal(classifyRun(r, [okJob(1)], [r]), "passed");
  });

  it("classifies a cancelled run whose composite step failed as failed although its jobs read cancelled", () => {
    const r = run(1, { conclusion: "cancelled" });
    assert.equal(classifyRun(r, [cancelledWithFailingStep(1)], [r]), "failed");
  });

  it("classifies a failure run as failed", () => {
    const r = run(1, { conclusion: "failure" });
    assert.equal(classifyRun(r, [job(1, "failure")], [r]), "failed");
    assert.equal(classifyRun(r, [], [r]), "failed");
  });

  it("classifies a success run carrying a failing step as failed", () => {
    const r = run(1);
    const jobs = [job(1, "success", [{ name: "s", conclusion: "failure" }])];
    assert.equal(classifyRun(r, jobs, [r]), "failed");
  });

  it("classifies a timed_out step as failed", () => {
    const r = run(1, { conclusion: "cancelled" });
    const jobs = [job(1, "cancelled", [{ name: "s", conclusion: "timed_out" }])];
    assert.equal(classifyRun(r, jobs, [r]), "failed");
  });

  describe("cancelled with no failing step", () => {
    const base = run(1, { conclusion: "cancelled", run_started_at: at(0), updated_at: at(10) });
    const jobs = [cancelledPlain(1)];
    const verdict = (other: Partial<RunRecord>): string =>
      classifyRun(base, jobs, [base, run(2, other)]);

    it("is superseded by a newer same-branch same-repo run started before its updated_at", () => {
      assert.equal(verdict({ run_started_at: at(5) }), "superseded");
    });

    it("is cancelled-other when the newer same-branch run started after it ended", () => {
      assert.equal(verdict({ run_started_at: at(15) }), "cancelled-other");
    });

    it("is cancelled-other when the newer run is on another branch", () => {
      assert.equal(verdict({ run_started_at: at(5), head_branch: "feat/y" }), "cancelled-other");
    });

    it("is cancelled-other when the newer run comes from another head repository", () => {
      const other = { run_started_at: at(5), head_repository: { full_name: "fork/r" } };
      assert.equal(verdict(other), "cancelled-other");
    });

    it("is cancelled-other when the only newer run is of another workflow", () => {
      assert.equal(verdict({ run_started_at: at(5), workflow_id: 8 }), "cancelled-other");
    });

    it("is cancelled-other when an older run started before it", () => {
      assert.equal(verdict({ run_started_at: at(-5) }), "cancelled-other");
    });

    it("is cancelled-other when it is alone", () => {
      assert.equal(classifyRun(base, jobs, [base]), "cancelled-other");
    });
  });

  describe("replaced by a newer run, with ci-result failing (issue #2642)", () => {
    const replaced = run(1, { conclusion: "cancelled", run_started_at: at(0), updated_at: at(10) });
    const newer = run(2, { run_started_at: at(5) });
    const window = [replaced, newer];
    const named = (
      id: number,
      name: string,
      conclusion: string | null,
      steps: { name: string; conclusion: string | null }[] = [],
    ): JobRecord => ({ ...job(id, conclusion, steps), name });
    const aggregate = named(9, "ci-result", "failure");

    it("is superseded when ci-result is its only failing job", () => {
      const jobs = [named(1, "gate / a", "cancelled"), aggregate];
      assert.equal(classifyRun(replaced, jobs, window), "superseded");
    });

    it("is superseded when a step of ci-result is the only failing unit", () => {
      const failingStep = { name: "Check the needs", conclusion: "failure" };
      const jobs = [
        named(1, "gate / a", "cancelled"),
        named(9, "ci-result", "success", [failingStep]),
      ];
      assert.equal(classifyRun(replaced, jobs, window), "superseded");
    });

    it("stays failed when another job also fails", () => {
      const jobs = [named(1, "gate / a", "failure"), aggregate];
      assert.equal(classifyRun(replaced, jobs, window), "failed");
    });

    it("stays failed when a composite step of another job fails (cancel-on-failure)", () => {
      const jobs = [cancelledWithFailingStep(1), aggregate];
      assert.equal(classifyRun(replaced, jobs, window), "failed");
    });

    it("stays failed when no newer run replaced it", () => {
      const jobs = [named(1, "gate / a", "cancelled"), aggregate];
      assert.equal(classifyRun(replaced, jobs, [replaced]), "failed");
    });
  });

  it("classifies an in-progress run as pending whatever its jobs say", () => {
    const r = run(1, { status: "in_progress", conclusion: null });
    assert.equal(classifyRun(r, [job(1, "failure")], [r]), "pending");
  });

  it("classifies a run whose job listing is unreadable as unknown", () => {
    assert.equal(classifyRun(run(1), null, []), "unknown");
  });

  it("classifies a startup_failure run as failed and an unrecognised conclusion as unknown", () => {
    const r = run(1, { conclusion: "startup_failure" });
    assert.equal(classifyRun(r, [], [r]), "failed");
    const s = run(2, { conclusion: "skipped" });
    assert.equal(classifyRun(s, [], [s]), "unknown");
  });
});

describe("summarize", () => {
  const entry = (cls: Entry["class"], jobs: JobRecord[] | null): Entry => ({ class: cls, jobs });

  it("sums runner-minutes per class and skips jobs without a usable start or end", () => {
    const jobs = [
      job(1, "success", [], [at(0), at(10)]),
      job(2, "success", [], [at(0), null]),
      job(3, "success", [], [null, at(5)]),
      job(4, "success", [], ["1970-01-01T00:00:00Z", at(5)]),
    ];
    const s = summarize([
      entry("passed", jobs),
      entry("failed", [job(5, "failure", [], [at(0), at(30)])]),
    ]);
    const byClass = Object.fromEntries(s.rows.map((r) => [r.class, r]));
    assert.equal(byClass["passed"].runnerMinutes, 10);
    assert.equal(byClass["failed"].runnerMinutes, 30);
    assert.equal(byClass["superseded"].runnerMinutes, 0);
    assert.equal(s.runnerMinutes, 40);
    assert.equal(byClass["failed"].minuteShare, 0.75);
    assert.equal(byClass["passed"].minuteShare, 0.25);
  });

  it("excludes pending and unknown runs from every share and counts them apart", () => {
    const s = summarize([
      entry("passed", [job(1, "success", [], [at(0), at(4)])]),
      entry("failed", [job(2, "failure", [], [at(0), at(4)])]),
      entry("failed", [job(3, "failure", [], [at(0), at(4)])]),
      entry("superseded", []),
      entry("pending", [job(4, null, [], [at(0), at(99)])]),
      entry("unknown", null),
    ]);
    assert.equal(s.classified, 4);
    assert.equal(s.pending, 1);
    assert.equal(s.unknown, 1);
    assert.equal(s.runnerMinutes, 12);
    const byClass = Object.fromEntries(s.rows.map((r) => [r.class, r]));
    assert.equal(byClass["failed"].share, 0.5);
    assert.equal(byClass["passed"].share, 0.25);
    assert.equal(byClass["cancelled-other"].share, 0);
    assert.equal(
      s.rows.reduce((sum, r) => sum + r.share, 0),
      1,
    );
  });

  it("returns zero shares for an empty window", () => {
    const s = summarize([]);
    assert.equal(s.classified, 0);
    assert.ok(s.rows.every((r) => r.share === 0 && r.minuteShare === 0));
  });
});

describe("evidence shape (issue #2414): success, cancel-on-failure, overtaken", () => {
  it("classifies the three runs exactly passed, failed, superseded", () => {
    const passed = run(1, { run_started_at: at(0), updated_at: at(8) });
    const failed = run(2, { conclusion: "cancelled", run_started_at: at(20), updated_at: at(30) });
    const overtaken = run(3, {
      conclusion: "cancelled",
      run_started_at: at(40),
      updated_at: at(50),
    });
    const newer = run(4, {
      run_started_at: at(45),
      updated_at: at(60),
      status: "in_progress",
      conclusion: null,
    });
    const window = [passed, failed, overtaken, newer];
    assert.equal(classifyRun(passed, [okJob(1)], window), "passed");
    assert.equal(classifyRun(failed, [cancelledWithFailingStep(2)], window), "failed");
    assert.equal(classifyRun(overtaken, [cancelledPlain(3)], window), "superseded");
  });
});

// --- fetch.ts through an injected runner ---------------------------------------------------------

interface Call {
  readonly endpoint: string;
}

/** A scripted runner: `answer` gets the endpoint and its call index; it returns a body or throws. */
function scripted(answer: (endpoint: string, calls: Call[]) => unknown): {
  runner: GhRunner;
  calls: Call[];
} {
  const calls: Call[] = [];
  const runner: GhRunner = async (args) => {
    assert.equal(args[0], "api");
    const endpoint = args[args.length - 1];
    calls.push({ endpoint });
    const body = answer(endpoint, calls);
    return typeof body === "string" ? body : JSON.stringify(body);
  };
  return { runner, calls };
}

const RUNS = /\/workflows\/[^/]+\/runs\?/;
const JOBS = /\/actions\/runs\/(\d+)\/jobs\?(.*)$/;
const runsBody = (items: RunRecord[], total = items.length): unknown => ({
  total_count: total,
  workflow_runs: items,
});
const jobsBody = (items: JobRecord[], total = items.length): unknown => ({
  total_count: total,
  jobs: items,
});
const http = (status: number): Error => new Error(`gh: Server Error (HTTP ${status})`);
const noSleep =
  (log: number[] = []) =>
  async (ms: number): Promise<void> =>
    void log.push(ms);
const baseOptions = {
  repo: "o/r",
  workflow: "build.yml",
  event: "pull_request",
  limit: 100,
} as const;

describe("readRuns (injected gh runner)", () => {
  it("retries a job listing after one HTTP 502 and succeeds, with exponential backoff", async () => {
    let failedOnce = false;
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1)]);
      if (!failedOnce) {
        failedOnce = true;
        throw http(502);
      }
      return jobsBody([okJob(1)]);
    });
    const sleeps: number[] = [];
    const out = await readRuns({
      ...baseOptions,
      runner,
      sleep: noSleep(sleeps),
      baseDelayMs: 1000,
    });
    assert.deepEqual(out.gaps, []);
    assert.equal(out.observed[0].jobs?.length, 1);
    assert.deepEqual(sleeps, [1000]);
    assert.equal(calls.filter((c) => JOBS.test(c.endpoint)).length, 2);
  });

  it("shrinks the job page size from 50 to 25 when 502 persists at 50", async () => {
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1)]);
      if (endpoint.includes("per_page=50")) throw http(502);
      return jobsBody([okJob(1)]);
    });
    const sleeps: number[] = [];
    const out = await readRuns({ ...baseOptions, runner, sleep: noSleep(sleeps) });
    assert.deepEqual(out.gaps, []);
    assert.equal(out.observed[0].jobs?.length, 1);
    const jobCalls = calls.filter((c) => JOBS.test(c.endpoint)).map((c) => c.endpoint);
    assert.ok(
      jobCalls.slice(0, 2).every((e) => e.includes("per_page=50")),
      jobCalls.join("\n"),
    );
    assert.ok(jobCalls[2].includes("per_page=25"), jobCalls.join("\n"));
    assert.ok(jobCalls.every((e) => e.includes("filter=latest")));
    assert.deepEqual(sleeps, [1000, 2000]);
  });

  it("reports a persistently failing run as a gap, in no class, and keeps reading the others", async () => {
    const { runner } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1), run(2)]);
      if (endpoint.includes("/runs/1/jobs")) throw http(502);
      return jobsBody([okJob(2)]);
    });
    const out = await readRuns({ ...baseOptions, runner, sleep: noSleep() });
    assert.equal(out.gaps.length, 1);
    assert.equal(out.gaps[0].runId, 1);
    assert.equal(out.gaps[0].attempts, 4);
    assert.match(out.gaps[0].lastError, /502/);
    assert.equal(out.observed.find((o) => o.run.id === 1)?.jobs, null);
    const runs = out.observed.map((o) => o.run);
    const classes = out.observed.map((o) => classifyRun(o.run, o.jobs, runs));
    assert.deepEqual(classes, ["unknown", "passed"]);
  });

  it("treats a network error like a transient failure", async () => {
    let n = 0;
    const { runner } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1)]);
      n += 1;
      if (n === 1) throw new Error("dial tcp: connection reset by peer");
      return jobsBody([okJob(1)]);
    });
    const out = await readRuns({ ...baseOptions, runner, sleep: noSleep() });
    assert.deepEqual(out.gaps, []);
  });

  it("makes a 4xx answer fatal without retry", async () => {
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1)]);
      throw new Error("gh: Not Found (HTTP 404)");
    });
    await assert.rejects(readRuns({ ...baseOptions, runner, sleep: noSleep() }), /404/);
    assert.equal(calls.filter((c) => JOBS.test(c.endpoint)).length, 1);
  });

  it("makes an unexpected body fatal with a ReadError", async () => {
    const { runner } = scripted(() => ({ nope: true }));
    await assert.rejects(readRuns({ ...baseOptions, runner, sleep: noSleep() }), ReadError);
  });

  it("makes an unreadable run listing fatal after its retries", async () => {
    const { runner } = scripted(() => {
      throw http(503);
    });
    await assert.rejects(
      readRuns({ ...baseOptions, runner, sleep: noSleep() }),
      /cannot list the runs/,
    );
  });

  it("pages the jobs through total_count", async () => {
    const all = [okJob(1), okJob(2), okJob(3)];
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) return runsBody([run(1)]);
      const page = Number(/[?&]page=(\d+)/.exec(endpoint)?.[1]);
      return jobsBody(all.slice(page - 1, page), 3);
    });
    const out = await readRuns({ ...baseOptions, runner, sleep: noSleep() });
    assert.equal(out.observed[0].jobs?.length, 3);
    assert.equal(calls.filter((c) => JOBS.test(c.endpoint)).length, 3);
  });

  it("pages the runs through total_count and stops at the limit", async () => {
    const mk = (from: number, n: number): RunRecord[] =>
      Array.from({ length: n }, (_, i) => run(from + i));
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint)) {
        const page = Number(/[?&]page=(\d+)/.exec(endpoint)?.[1]);
        return runsBody(page === 1 ? mk(1, 3) : mk(4, 3), 6);
      }
      return jobsBody([okJob(1)]);
    });
    const out = await readRuns({ ...baseOptions, limit: 5, runner, sleep: noSleep() });
    assert.deepEqual(
      out.observed.map((o) => o.run.id),
      [1, 2, 3, 4, 5],
    );
    assert.equal(calls.filter((c) => RUNS.test(c.endpoint)).length, 2);
  });

  it("does not read the jobs of an in-progress run", async () => {
    const { runner, calls } = scripted((endpoint) => {
      if (RUNS.test(endpoint))
        return runsBody([run(1, { status: "in_progress", conclusion: null })]);
      throw new Error("jobs must not be read");
    });
    const out = await readRuns({ ...baseOptions, runner, sleep: noSleep() });
    assert.equal(calls.length, 1);
    const r = out.observed[0].run;
    assert.equal(classifyRun(r, out.observed[0].jobs, [r]), "pending");
  });

  it("sends the event and the window flags to the runs query", async () => {
    const { runner, calls } = scripted(() => runsBody([]));
    await readRuns({
      ...baseOptions,
      workflow: "build.yml",
      since: "2026-11-01",
      until: "2026-11-30",
      runner,
      sleep: noSleep(),
    });
    const url = new URL(`https://x/${calls[0].endpoint}`);
    assert.equal(url.pathname, "/repos/o/r/actions/workflows/build.yml/runs");
    assert.equal(url.searchParams.get("event"), "pull_request");
    assert.equal(url.searchParams.get("created"), "2026-11-01..2026-11-30");
    const since = scripted(() => runsBody([]));
    await readRuns({ ...baseOptions, since: "2026-11-01", runner: since.runner, sleep: noSleep() });
    assert.equal(
      new URL(`https://x/${since.calls[0].endpoint}`).searchParams.get("created"),
      ">=2026-11-01",
    );
    const until = scripted(() => runsBody([]));
    await readRuns({ ...baseOptions, until: "2026-11-30", runner: until.runner, sleep: noSleep() });
    assert.equal(
      new URL(`https://x/${until.calls[0].endpoint}`).searchParams.get("created"),
      "<=2026-11-30",
    );
  });
});

// --- the CLI against a fake gh --------------------------------------------------------------------

interface Scenario {
  runs: RunRecord[];
  jobs: Record<string, JobRecord[]>;
  /** Per run id: "502" fails every job call with HTTP 502, "404" with HTTP 404, "502-at-50" only at per_page=50. */
  fail?: Record<string, "502" | "404" | "502-at-50">;
  /** When set, the runs are served this many per page (to exercise pagination). */
  runsPerPage?: number;
}

let dir = "";

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "run-outcomes-test-"));
  writeFileSync(
    path.join(dir, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const d = process.env.FAKE_GH_DIR;
const endpoint = process.argv[process.argv.length - 1];
fs.appendFileSync(d + "/calls.log", endpoint + "\\n");
const sc = JSON.parse(fs.readFileSync(d + "/scenario.json", "utf8"));
const fail = (code) => { process.stderr.write("gh: failure (HTTP " + code + ")\\n"); process.exit(1); };
const out = (o) => process.stdout.write(JSON.stringify(o));
const q = new URL("https://x/" + endpoint).searchParams;
const page = Number(q.get("page") || "1");
let m = /\\/actions\\/runs\\/(\\d+)\\/jobs\\?/.exec(endpoint);
if (m) {
  const mode = (sc.fail || {})[m[1]];
  if (mode === "502") fail(502);
  if (mode === "404") fail(404);
  if (mode === "502-at-50" && q.get("per_page") === "50") fail(502);
  const spec = sc.jobs[m[1]] || [];
  out({ total_count: spec.length, jobs: spec });
} else {
  const size = sc.runsPerPage || 100;
  out({ total_count: sc.runs.length, workflow_runs: sc.runs.slice((page - 1) * size, page * size) });
}
`,
  );
  chmodSync(path.join(dir, "gh"), 0o755);
});
after(() => {
  if (dir.includes("run-outcomes-test-")) rmSync(dir, { recursive: true, force: true });
});

function cli(
  scenario: Scenario,
  args: string[],
): { code: number | null; out: string; err: string; calls: string[] } {
  writeFileSync(path.join(dir, "scenario.json"), JSON.stringify(scenario));
  writeFileSync(path.join(dir, "calls.log"), "");
  const r = spawnSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--import",
      fastClock,
      script,
      "--repo",
      "o/r",
      ...args,
    ],
    {
      encoding: "utf8",
      env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, FAKE_GH_DIR: dir },
    },
  );
  const log = readFileSync(path.join(dir, "calls.log"), "utf8");
  return { code: r.status, out: r.stdout, err: r.stderr, calls: log.split("\n").filter(Boolean) };
}

/** The `--json` document of the CLI, as far as these tests read it. */
interface CliDoc {
  classes: { class: string; runs: number }[];
  classified: number;
  pending: number;
  runnerMinutes: number;
  complete: boolean;
  gaps: { runId: number; attempts: number; lastError: string }[];
  window: { listed: number; limitReached: boolean };
}

function parseDoc(text: string): CliDoc {
  return JSON.parse(text) as CliDoc;
}

const evidence = (): Scenario => ({
  runs: [
    run(3, {
      conclusion: "cancelled",
      run_started_at: at(40),
      updated_at: at(50),
      created_at: at(40),
    }),
    run(2, {
      conclusion: "cancelled",
      run_started_at: at(20),
      updated_at: at(30),
      created_at: at(20),
    }),
    run(1, { run_started_at: at(0), updated_at: at(8), created_at: at(0) }),
    run(4, {
      status: "in_progress",
      conclusion: null,
      run_started_at: at(45),
      updated_at: at(60),
      created_at: at(45),
    }),
  ],
  jobs: {
    "1": [job(11, "success", [{ name: COMPOSITE, conclusion: "success" }], [at(0), at(8)])],
    "2": [
      job(21, "cancelled", [{ name: COMPOSITE, conclusion: "failure" }], [at(20), at(26)]),
      job(22, "cancelled", [], [at(20), null]),
    ],
    "3": [job(31, "cancelled", [{ name: COMPOSITE, conclusion: "cancelled" }], [at(40), at(42)])],
  },
});

describe("ci-run-outcomes CLI", () => {
  it("prints the class table for the evidence shape and exits 0", () => {
    const r = cli(evidence(), []);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^ci-run-outcomes: /m);
    assert.match(r.out, /passed\s+1\s+33\.3%\s+8\.00\s+50\.0%/);
    assert.match(r.out, /failed\s+1\s+33\.3%\s+6\.00\s+37\.5%/);
    assert.match(r.out, /superseded\s+1\s+33\.3%\s+2\.00\s+12\.5%/);
    assert.match(r.out, /pending 1 /);
    assert.match(r.out, /GAPS: none/);
    assert.match(r.out, /complete: yes/);
  });

  it("emits JSON with complete:true, the four classes and no gap", () => {
    const r = cli(evidence(), ["--json"]);
    assert.equal(r.code, 0, r.err);
    const doc = parseDoc(r.out);
    assert.deepEqual(
      doc.classes.map((c) => [c.class, c.runs]),
      [
        ["passed", 1],
        ["failed", 1],
        ["superseded", 1],
        ["cancelled-other", 0],
      ],
    );
    assert.equal(doc.classified, 3);
    assert.equal(doc.pending, 1);
    assert.equal(doc.runnerMinutes, 16);
    assert.equal(doc.complete, true);
    assert.deepEqual(doc.gaps, []);
  });

  it("retries after a 502 listed at page size 50 by shrinking to 25", () => {
    const sc = evidence();
    sc.fail = { "1": "502-at-50" };
    const r = cli(sc, ["--json", "--strict"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(parseDoc(r.out).complete, true);
    assert.ok(r.calls.some((c) => c.includes("/runs/1/jobs") && c.includes("per_page=25")));
  });

  it("lists a persistent failure as a gap: non-strict exits 0 with a GAPS section", () => {
    const sc = evidence();
    sc.fail = { "1": "502" };
    const r = cli(sc, []);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /GAPS: 1 run\(s\)/);
    assert.match(r.out, /run 1 {2}attempts 4 {2}last error: .*502/);
    assert.match(r.out, /passed\s+0\s/);
    assert.match(r.out, /unknown 1 /);
    assert.match(r.out, /complete: no/);
  });

  it("exits 3 under --strict when a gap remains and still prints the report", () => {
    const sc = evidence();
    sc.fail = { "1": "502" };
    const r = cli(sc, ["--strict", "--json"]);
    assert.equal(r.code, 3);
    const doc = parseDoc(r.out);
    assert.equal(doc.complete, false);
    assert.equal(doc.gaps[0].runId, 1);
    assert.equal(doc.classes.find((c) => c.class === "passed")?.runs, 0);
    assert.match(r.err, /--strict/);
  });

  it("exits 1 on a 4xx answer", () => {
    const sc = evidence();
    sc.fail = { "1": "404" };
    const r = cli(sc, []);
    assert.equal(r.code, 1);
    assert.match(r.err, /internal error: .*404/);
  });

  it("pages the run listing through total_count and honours --limit", () => {
    const sc = evidence();
    sc.runsPerPage = 2;
    const all = cli(sc, ["--json"]);
    assert.equal(parseDoc(all.out).window.listed, 4);
    assert.ok(all.calls.filter((c) => c.includes("/runs?")).length >= 2);
    const limited = cli(sc, ["--json", "--limit", "2"]);
    const doc = parseDoc(limited.out);
    assert.equal(doc.window.listed, 2);
    assert.equal(doc.window.limitReached, true);
  });

  it("sends --since, --until and --event to the API query", () => {
    const r = cli(evidence(), [
      "--since",
      "2026-11-01",
      "--until",
      "2026-11-30T23:59:59Z",
      "--event",
      "push",
      "--workflow",
      "ci.yml",
    ]);
    assert.equal(r.code, 0, r.err);
    const first = new URL(`https://x/${r.calls[0]}`);
    assert.equal(first.pathname, "/repos/o/r/actions/workflows/ci.yml/runs");
    assert.equal(first.searchParams.get("event"), "push");
    assert.equal(first.searchParams.get("created"), "2026-11-01..2026-11-30T23:59:59Z");
  });

  const usage: [string, string[], RegExp][] = [
    ["a non-numeric --limit", ["--limit", "abc"], /--limit takes a positive integer/],
    ["a zero --limit", ["--limit", "0"], /--limit takes a positive integer/],
    ["a negative --limit", ["--limit", "-3"], /--limit/],
    ["a malformed date", ["--since", "yesterday"], /--since takes/],
    ["an impossible date", ["--until", "2026-13-45"], /--until takes/],
    ["--since after --until", ["--since", "2026-12-02", "--until", "2026-12-01"], /after --until/],
    ["an unknown flag", ["--frobnicate"], /unknown argument/],
    ["a missing value", ["--workflow"], /--workflow needs a value/],
    ["a flag as the value", ["--event", "--json"], /--event needs a value/],
    ["a malformed --repo", ["--repo", "nonsense"], /--repo takes owner\/name/],
  ];
  for (const [name, args, pattern] of usage) {
    it(`exits 2 on ${name} without calling gh`, () => {
      const r = cli(evidence(), args);
      assert.equal(r.code, 2, r.out + r.err);
      assert.match(r.err, pattern);
      assert.deepEqual(r.calls, []);
    });
  }
});
