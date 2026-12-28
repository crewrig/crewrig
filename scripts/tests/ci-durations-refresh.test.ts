// ci-durations-refresh.test.ts — the sampling, the triggers and the refresh pull request of spec 0147 R39 and R46
// (issue #2421). Offline: an in-memory GitHub API stands in for the network (scripts/tests/fixtures/ci-budget/), and
// the CLI is driven against the same API served on a loopback port. The retry waits are recorded, never slept.
//
// Fixture window (api-window.json): kept runs 9001 (push main), 9002 (merge_group on the main queue ref), 9003
// (workflow_dispatch main) and 9006 (push main, jobs answer 502); rejected: 9004 (push release/x), 9005 (dispatch on
// ci/durations-refresh), 9007 (merge_group on a release queue ref) and 9008 (pull_request).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  parseDurations,
  serializeDurations,
  type DurationEntry,
  type DurationsFile,
} from "../lib/ci-budget/data.ts";
import {
  keptRun,
  planRefresh,
  publishRefresh,
  ReadLimitError,
  RefreshError,
  sampleWindow,
  selectWindow,
  WINDOW_RUNS,
  type Io,
  type Listing,
  type RunRecord,
  type Sample,
  type Window,
} from "../lib/ci-budget/refresh.ts";
import {
  FakeGithub,
  makeRepo,
  payload,
  runRefresh,
  serve,
  type FakeOptions,
  type Payload,
} from "./fixtures/ci-budget/support.ts";

const REPO = "o/r";
const IDS = ["pr-scope", "gate / a", "gate / b", "gate / c", "ci-result"];
const NOW = Date.parse("2026-12-18T00:00:00Z");
const DAY = 86_400_000;
const GAPS = [2000, 4000, 8000, 16000];
const run = (id: number, event: string, head_branch: string, minute = 0): RunRecord => ({
  id,
  event,
  head_branch,
  created_at: new Date(Date.parse("2026-12-01T00:00:00Z") + minute * 60_000).toISOString(),
});

/** The fixture payload without the run that answers 502: every kept run is readable. */
const readable = (): Payload => {
  const data = payload();
  return { ...data, runs: data.runs.filter((r) => r.id !== 9006), bad_gateway: [] };
};

function harness(data: Payload = readable(), opts: FakeOptions = {}) {
  const fake = new FakeGithub(data, opts);
  const sleeps: number[] = [];
  const io: Io = { api: fake.api, sleep: (ms) => Promise.resolve(void sleeps.push(ms)) };
  return { fake, io, sleeps };
}

/** `count` kept push runs on main, oldest first by id; run i has one job `a` of i + 1 seconds. */
function bulk(count: number): Payload {
  const runs = Array.from({ length: count }, (_, i) => run(1000 + i, "push", "main", i));
  const jobs = Object.fromEntries(
    runs.map((r, i) => [String(r.id), [["a", "success", i + 1] as const]]),
  );
  return { runs, jobs, bad_gateway: [] };
}

describe("window: which runs are sampled (R39)", () => {
  const table: [string, RunRecord, boolean][] = [
    ["push on main", run(1, "push", "main"), true],
    ["workflow_dispatch on main", run(2, "workflow_dispatch", "main"), true],
    [
      "merge_group on the main queue ref",
      run(3, "merge_group", "gh-readonly-queue/main/pr-1-abc"),
      true,
    ],
    ["pull_request, even from main", run(4, "pull_request", "main"), false],
    ["push on release/**", run(5, "push", "release/x"), false],
    [
      "workflow_dispatch on the refresh branch",
      run(6, "workflow_dispatch", "ci/durations-refresh"),
      false,
    ],
    [
      "merge_group on a release queue ref",
      run(7, "merge_group", "gh-readonly-queue/release/x/pr-2-def"),
      false,
    ],
    ["merge_group on a branch named like main", run(8, "merge_group", "main"), false],
    [
      "push on a queue-looking branch (the event is the key)",
      run(9, "push", "gh-readonly-queue/main/pr-1-abc"),
      false,
    ],
    ["schedule on main", run(10, "schedule", "main"), false],
  ];
  for (const [what, r, kept] of table)
    it(`${kept ? "keeps" : "rejects"} ${what}`, () => assert.equal(keptRun(r), kept));

  it("reads each listing and job list with the documented query shape (per_page=100, filter=latest)", async () => {
    const { fake, io } = harness();
    await sampleWindow(io, REPO);
    const lists = fake.calls.filter((c) => c.path.includes("/runs?"));
    assert.deepEqual(
      lists.map((c) => c.path),
      ["push", "merge_group", "workflow_dispatch"].map(
        (e) =>
          `/repos/${REPO}/actions/workflows/build.yml/runs?status=success&event=${e}&per_page=100&page=1`,
      ),
    );
    const jobCalls = fake.calls.filter((c) => c.path.includes("/jobs"));
    assert.ok(jobCalls.length > 0);
    for (const c of jobCalls) assert.match(c.path, /\/jobs\?filter=latest&per_page=100&page=1$/);
  });

  it("samples push, merge_group (main queue) and dispatch on main, and no other run", async () => {
    const { fake, io } = harness(payload());
    const w = await sampleWindow(io, REPO);
    assert.deepEqual(
      w.runs.map((r) => r.id),
      [9001, 9002, 9003, 9006],
    );
    for (const id of [9004, 9005, 9007, 9008])
      assert.equal(fake.count("GET", `/runs/${id}/jobs`), 0);
  });

  it("keeps the sample of a job to green runs: the failed gate / b of run 9003 is not counted", async () => {
    const { io } = harness();
    const w = await sampleWindow(io, REPO);
    assert.deepEqual(
      w.samples.get("gate / b")?.map((s) => s.runId),
      [9001, 9002],
    );
    assert.deepEqual(
      w.samples.get("gate / a")?.map((s) => s.seconds),
      [100, 110, 120],
    );
  });

  it("takes the last 20 of 25 runs: p50 is rank 10 and p90 rank 18 of those 20 (scenario)", async () => {
    const { io } = harness(bulk(25));
    const w = await sampleWindow(io, REPO);
    const seconds = w.samples.get("a")?.map((s) => s.seconds) ?? [];
    assert.equal(seconds.length, 20);
    assert.equal(Math.min(...seconds), 6);
    const plan = planRefresh({ window: w, ids: ["a"], current: null, nowMs: NOW });
    assert.deepEqual(
      [plan.measured.a.p50_s, plan.measured.a.p90_s, plan.measured.a.n],
      [15, 23, 20],
    );
    assert.equal(plan.measured.a.runs.length, 20);
  });

  it("stops at 60 runs: the newest 60, at most 63 requests with no retries", async () => {
    const { fake, io } = harness(bulk(100));
    const w = await sampleWindow(io, REPO);
    assert.equal(WINDOW_RUNS, 60);
    assert.equal(w.runs.length, 60);
    assert.equal(w.runs[0].id, 1099);
    assert.equal(w.runs[59].id, 1040);
    assert.ok(fake.calls.length <= 63, `${fake.calls.length} requests`);
    assert.equal(fake.count("GET", "/jobs"), 60);
  });

  it("selectWindow drops runs older than the oldest run read of a listing that was cut short", () => {
    const cut: Listing = {
      event: "push",
      runs: [run(1, "push", "main", 50), run(2, "push", "main", 40)],
      pages: 1,
      exhausted: false,
    };
    const full: Listing = {
      event: "workflow_dispatch",
      runs: [run(3, "workflow_dispatch", "main", 45), run(4, "workflow_dispatch", "main", 10)],
      pages: 1,
      exhausted: true,
    };
    assert.deepEqual(
      selectWindow([cut, full]).map((r) => r.id),
      [1, 3],
    );
  });

  it("an empty window reads three listings and nothing else", async () => {
    const { fake, io } = harness({ runs: [], jobs: {}, bad_gateway: [] });
    const w = await sampleWindow(io, REPO);
    assert.equal(w.runs.length, 0);
    assert.equal(fake.calls.length, 3);
  });

  describe("an unreadable run (HTTP 5xx after retries)", () => {
    it("is reported, retried with 2, 4, 8 and 16 s, contributes nothing and is never filled", async () => {
      const { fake, io, sleeps } = harness(payload());
      const w = await sampleWindow(io, REPO);
      assert.deepEqual(w.unreadable, [9006]);
      assert.deepEqual(sleeps, GAPS);
      assert.equal(fake.count("GET", "/runs/9006/jobs"), 5);
      assert.deepEqual(
        w.samples.get("pr-scope")?.map((s) => s.seconds),
        [10, 12, 14],
      );
      assert.ok(!w.samples.get("pr-scope")?.some((s) => s.runId === 9006));
    });

    it("a 502 followed by a success is retried once after 2 s and the run is read", async () => {
      const { io, sleeps } = harness(undefined, { flaky: { prefix: "/jobs", statuses: [502] } });
      const w = await sampleWindow(io, REPO);
      assert.deepEqual(sleeps, [2000]);
      assert.deepEqual(w.unreadable, []);
      assert.equal(w.samples.get("pr-scope")?.length, 3);
    });

    it("a 429 and two 5xx before success wait 2, 4 and 8 s", async () => {
      const { io, sleeps } = harness(undefined, {
        flaky: { prefix: "/jobs", statuses: [429, 500, 503] },
      });
      const w = await sampleWindow(io, REPO);
      assert.deepEqual(sleeps, [2000, 4000, 8000]);
      assert.deepEqual(w.unreadable, []);
    });

    it("a 404 is not retried: it fails the refresh", async () => {
      const { io, sleeps } = harness(undefined, { flaky: { prefix: "/jobs", statuses: [404] } });
      await assert.rejects(sampleWindow(io, REPO), RefreshError);
      assert.deepEqual(sleeps, []);
    });
  });

  describe("a jobs listing cut short", () => {
    it("total_count 101 with 100 jobs listed refuses a partial sample (ReadLimitError naming the run)", async () => {
      const data = bulk(1);
      const jobs = {
        "1000": Array.from({ length: 100 }, (_, i) => [`j${i}`, "success", 5] as const),
      };
      const { io } = harness({ ...data, jobs }, { totalCount: { "1000": 101 } });
      await assert.rejects(
        sampleWindow(io, REPO),
        (e) =>
          e instanceof ReadLimitError &&
          /run 1000 has 101 jobs and 100 were listed/.test(e.message),
      );
    });

    it("reads a second page when total_count says so", async () => {
      const data = bulk(1);
      const jobs = {
        "1000": Array.from({ length: 150 }, (_, i) => [`j${i}`, "success", 5] as const),
      };
      const { fake, io } = harness({ ...data, jobs });
      const w = await sampleWindow(io, REPO);
      assert.equal(w.samples.size, 150);
      assert.equal(fake.count("GET", "page=2"), 1);
    });
  });
});

describe("planRefresh: the triggers and the write (R39, R46)", () => {
  const win = (samples: Record<string, number[]>, runs = 3): Window => ({
    runs: Array.from({ length: runs }, (_, i) => run(500 + i, "push", "main", runs - i)),
    samples: new Map(
      Object.entries(samples).map(([id, secs]) => [
        id,
        secs.map((seconds, i): Sample => ({ runId: 500 + i, seconds })),
      ]),
    ),
    unreadable: [],
    listings: [],
  });
  const full = (p90: number) => Object.fromEntries(IDS.map((id) => [id, [p90, p90, p90]]));
  const entry = (p90: number, daysOld: number): DurationEntry => ({
    p50_s: p90,
    p90_s: p90,
    n: 1,
    runs: [1],
    measured_at: new Date(NOW - daysOld * DAY).toISOString(),
  });
  const file = (
    p90: number,
    daysOld: number,
    extra: Record<string, DurationEntry> = {},
  ): DurationsFile => ({
    method: "m",
    jobs: { ...Object.fromEntries(IDS.map((id) => [id, entry(p90, daysOld)])), ...extra },
  });
  const plan = (current: DurationsFile | null, samples = full(100), ids = IDS) =>
    planRefresh({ window: win(samples), ids, current, nowMs: NOW });

  it("no drift and a fresh file: no trigger, so no pull request", () => {
    const p = plan(file(100, 10));
    assert.equal(p.triggered, false);
    assert.deepEqual([p.drift, p.aged], [[], null]);
  });

  it("a drift on one job triggers, and re-measures every job of the file, not only the drifted one", () => {
    const current = file(100, 10);
    const p = plan(current, { ...full(100), "gate / a": [160, 160, 160] });
    assert.equal(p.triggered, true);
    assert.deepEqual(p.drift, ["gate / a"]);
    assert.deepEqual(Object.keys(p.measured).sort(), [...IDS].sort());
    for (const id of IDS) assert.equal(p.next.jobs[id].measured_at, new Date(NOW).toISOString());
    assert.equal(p.next.jobs["gate / a"].p90_s, 160);
    assert.equal(p.next.jobs["pr-scope"].n, 3);
  });

  it("40 s at 5 % with a 10-day-old file: no pull request (scenario)", () =>
    assert.equal(plan(file(800, 10), full(840)).triggered, false));
  it("a 100 -> 130 move (exactly 30 s) does not trigger", () =>
    assert.equal(plan(file(100, 10), full(130)).triggered, false));

  it("the oldest measured_at at 24 days with no drift triggers; 23 days does not (scenarios)", () => {
    const stableAged = plan(file(100, 24));
    assert.equal(stableAged.triggered, true);
    assert.deepEqual(stableAged.drift, []);
    assert.ok(stableAged.aged !== null);
    assert.equal(plan(file(100, 23)).triggered, false);
  });

  it("the age trigger counts only re-measurable entries: unsampled, provisional and orphan entries never fire it", () => {
    const stale40 = entry(100, 40);
    const current = file(100, 10, {
      "unsampled-job": stale40,
      "prov-job": { p50_s: 1, p90_s: 2, provisional: true, reason: "new" },
      orphan: stale40,
    });
    const p = plan(current, full(100), [...IDS, "unsampled-job"]);
    assert.equal(p.triggered, false);
    assert.deepEqual(p.unsampled, ["unsampled-job"]);
    assert.equal(p.aged, null);
  });

  it("an unsampled queue job keeps its entry unchanged, listed as unsampled, and is never written as measured", () => {
    const keep = entry(100, 40);
    const p = plan(file(100, 10, { "unsampled-job": keep }), { ...full(100), "gate / a": [160] }, [
      ...IDS,
      "unsampled-job",
    ]);
    assert.deepEqual(p.next.jobs["unsampled-job"], keep);
    assert.ok(!("unsampled-job" in p.measured));
    assert.deepEqual(p.unsampled, ["unsampled-job"]);
  });

  it("an unsampled job with no entry gets none, and n of 0 is never written", () => {
    const p = plan(file(100, 10), full(100), [...IDS, "brand-new"]);
    assert.ok(!("brand-new" in p.next.jobs));
    assert.deepEqual(p.unsampled, ["brand-new"]);
    assert.ok(Object.values(p.next.jobs).every((e) => e.n === undefined || e.n > 0));
  });

  it("drops a removed job's non-provisional entry and keeps a provisional one, on a write", () => {
    const prov: DurationEntry = {
      p50_s: 1,
      p90_s: 2,
      provisional: true,
      reason: "tier job of #2423",
    };
    const p = plan(file(100, 10, { orphan: entry(100, 5), "prov-orphan": prov }), {
      ...full(100),
      "gate / a": [160],
    });
    assert.deepEqual(p.pruned, ["orphan"]);
    assert.ok(!("orphan" in p.next.jobs));
    assert.deepEqual(p.next.jobs["prov-orphan"], prov);
  });

  it("pruning alone opens no pull request, and an old orphan cannot reopen one after the drift refresh (no loop)", () => {
    const current = file(100, 10, { orphan: entry(100, 60) });
    const alone = plan(current);
    assert.equal(alone.triggered, false);
    assert.deepEqual(alone.pruned, ["orphan"]);
    const first = plan(current, { ...full(100), "gate / a": [160, 160, 160] });
    assert.equal(first.triggered, true);
    const second = plan(first.next, { ...full(100), "gate / a": [160, 160, 160] });
    assert.equal(second.triggered, false);
    assert.deepEqual(second.pruned, []);
  });

  it("every id in R is rewritten and no other entry changes", () => {
    const kept = entry(7, 3);
    const p = plan(file(100, 10, { other: kept }), { ...full(100), "gate / a": [160] }, [
      ...IDS,
      "other",
    ]);
    assert.deepEqual(p.next.jobs.other, kept);
    for (const id of IDS) assert.equal(p.next.jobs[id].measured_at, new Date(NOW).toISOString());
  });

  it("records nearest-rank p50 and p90, n and the run ids, and lists a sample under 20 as thin", () => {
    const p = plan(null, { a: Array.from({ length: 20 }, (_, i) => i + 1), b: [4] }, ["a", "b"]);
    assert.deepEqual([p.measured.a.p50_s, p.measured.a.p90_s, p.measured.a.n], [10, 18, 20]);
    assert.deepEqual(p.measured.b, {
      p50_s: 4,
      p90_s: 4,
      n: 1,
      runs: [500],
      measured_at: new Date(NOW).toISOString(),
    });
    assert.deepEqual(p.thin, [{ id: "b", n: 1 }]);
    assert.equal(p.triggered, false);
  });

  it("an empty window cannot measure: RefreshError (exit non-zero)", () =>
    assert.throws(
      () =>
        planRefresh({
          window: { runs: [], samples: new Map(), unreadable: [], listings: [] },
          ids: IDS,
          current: null,
          nowMs: NOW,
        }),
      RefreshError,
    ));

  it("a window with no sample for any checked-tier job cannot measure either", () =>
    assert.throws(() => plan(file(100, 1), { elsewhere: [5] }), RefreshError));

  it("the file it writes validates and round-trips", () => {
    const p = plan(file(100, 10), { ...full(100), "gate / a": [160] });
    assert.deepEqual(parseDurations(serializeDurations(p.next)), p.next);
  });
});

describe("publishRefresh: one pull request, opened or updated (R46)", () => {
  const sample = (): { window: Window; plan: ReturnType<typeof planRefresh> } => {
    const window: Window = {
      runs: [run(500, "push", "main", 2)],
      samples: new Map(IDS.map((id) => [id, [{ runId: 500, seconds: 60 }]])),
      unreadable: [9006],
      listings: [],
    };
    return {
      window,
      plan: planRefresh({ window, ids: [...IDS, "lonely"], current: null, nowMs: NOW }),
    };
  };
  const publish = async (opts: FakeOptions = {}) => {
    const { fake, io } = harness(undefined, opts);
    const { window, plan } = sample();
    const result = await publishRefresh(io, REPO, plan, window, "https://github.example");
    return { fake, lines: result.lines, refusal: result.refusal, plan };
  };
  const writes = (fake: FakeGithub): string[] =>
    fake.calls
      .filter((c) => c.method !== "GET")
      .map((c) => `${c.method} ${c.path.replace(`/repos/${REPO}`, "")}`);

  it("creates the branch from main, commits the file, opens one PR and dispatches build.yml on it", async () => {
    const { fake, lines, plan } = await publish();
    assert.deepEqual(writes(fake), [
      "POST /git/refs",
      "PUT /contents/ci/ci-durations.json",
      "POST /pulls",
      "POST /actions/workflows/build.yml/dispatches",
    ]);
    const put = fake.calls.find((c) => c.method === "PUT")?.body as {
      content: string;
      branch: string;
      sha: string;
    };
    assert.equal(
      Buffer.from(put.content, "base64").toString("utf8"),
      serializeDurations(plan.next),
    );
    assert.equal(put.branch, "ci/durations-refresh");
    assert.equal(put.sha, "filesha");
    const pr = fake.calls.find((c) => c.path.endsWith("/pulls") && c.method === "POST")?.body as {
      title: string;
      head: string;
      base: string;
    };
    assert.deepEqual(
      [pr.title, pr.head, pr.base],
      ["⏱️ Refresh CI job durations", "ci/durations-refresh", "main"],
    );
    assert.ok(lines.some((l) => l.startsWith("PR opened")));
  });

  it("resets an existing branch to main by force instead of creating it", async () => {
    const { fake } = await publish({ branchExists: true });
    assert.deepEqual(writes(fake).slice(0, 1), ["PATCH /git/refs/heads/ci/durations-refresh"]);
    assert.deepEqual(fake.calls.find((c) => c.method === "PATCH")?.body, {
      sha: "mainsha",
      force: true,
    });
    assert.equal(fake.count("POST", "/git/refs"), 0);
  });

  it("an open refresh PR is updated, and no other is opened", async () => {
    const { fake, lines } = await publish({ openPr: 7 });
    assert.equal(fake.count("POST", "/pulls"), 0);
    assert.equal(fake.count("PATCH", "/pulls/7"), 1);
    assert.ok(lines.some((l) => l.startsWith("PR updated #7")));
  });

  const compare = "https://github.example/o/r/compare/main...ci/durations-refresh?expand=1";

  it("a 403 on opening the PR prints the compare URL, reports a refusal and still dispatches", async () => {
    const { fake, lines, refusal } = await publish({ createStatus: 403 });
    assert.equal(refusal?.url, compare);
    assert.match(refusal?.reason ?? "", /opening the refresh PR failed with HTTP 403/);
    assert.ok(lines.includes(`PR-MANUAL ${compare}`));
    assert.equal(fake.count("POST", "/dispatches"), 1);
  });

  it("a 403 on updating an open refresh PR is a refusal too, and still dispatches", async () => {
    const { fake, lines, refusal } = await publish({ openPr: 7, updateStatus: 403 });
    assert.equal(refusal?.url, compare);
    assert.match(refusal?.reason ?? "", /updating the refresh PR #7 failed with HTTP 403/);
    assert.ok(lines.includes(`PR-MANUAL ${compare}`));
    assert.equal(fake.count("POST", "/dispatches"), 1);
  });

  it("an accepted PR open or update reports no refusal", async () => {
    const opened = await publish();
    assert.equal(opened.refusal, null);
    const updated = await publish({ openPr: 7 });
    assert.equal(updated.refusal, null);
  });

  it("the PR body names the unreadable run, the unsampled job and the trigger context", async () => {
    const { fake } = await publish();
    const body = (
      fake.calls.find((c) => c.method === "POST" && c.path.endsWith("/pulls"))?.body as {
        body: string;
      }
    ).body;
    assert.match(body, /Runs unreadable after retries \(not sampled\): 9006/);
    assert.match(body, /Unsampled \(entry kept\): lonely/);
    assert.match(body, /Do not push to this branch/);
  });
});

describe("ci-durations-refresh CLI (against a loopback API)", () => {
  const stamp = (
    daysOld: number,
    p90 = (id: string) =>
      ({ "pr-scope": 10, "gate / a": 100, "gate / b": 200, "gate / c": 50, "ci-result": 10 })[id] ??
      1,
  ): string => {
    const jobs = Object.fromEntries(
      IDS.map((id) => [
        id,
        {
          p50_s: p90(id),
          p90_s: p90(id),
          n: 1,
          runs: [1],
          measured_at: new Date(Date.now() - daysOld * DAY).toISOString(),
        },
      ]),
    );
    return `${JSON.stringify({ method: "m", jobs }, null, 2)}\n`;
  };
  async function cli(
    args: string[],
    opts: {
      files?: Record<string, string>;
      data?: Payload;
      fake?: FakeOptions;
      env?: Record<string, string>;
    } = {},
  ) {
    const root = makeRepo({ "ci/ci-durations.json": stamp(1), ...(opts.files ?? {}) });
    const fake = new FakeGithub(opts.data ?? readable(), opts.fake);
    const before = fs.readFileSync(path.join(root, "ci/ci-durations.json"), "utf8");
    const server = await serve(fake);
    try {
      const res = await runRefresh(root, args, {
        GH_TOKEN: "t",
        GITHUB_REPOSITORY: REPO,
        GITHUB_API_URL: server.url,
        ...(opts.env ?? {}),
      });
      return { res, fake, root, before };
    } finally {
      await server.close();
    }
  }
  const mutating = (fake: FakeGithub): number =>
    fake.calls.filter((c) => c.method !== "GET").length;

  it("--check-only prints the triggers and writes nothing", async () => {
    const { res, fake, root, before } = await cli(["--check-only"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /would refresh: no/);
    assert.match(res.stdout, /drift: none/);
    assert.equal(mutating(fake), 0);
    assert.equal(fs.readFileSync(path.join(root, "ci/ci-durations.json"), "utf8"), before);
  });

  it("--seed writes the measured file in the work tree and opens no pull request", async () => {
    const { res, fake, root } = await cli(["--seed"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /wrote ci\/ci-durations.json with 5 entries/);
    assert.equal(mutating(fake), 0);
    const written = parseDurations(
      fs.readFileSync(path.join(root, "ci/ci-durations.json"), "utf8"),
    );
    assert.equal(written.jobs["gate / a"].p90_s, 120);
    assert.equal(written.jobs["gate / a"].n, 3);
    assert.equal(written.jobs["gate / b"].n, 2);
  });

  it("--pr with no trigger exits 0 and opens nothing", async () => {
    const { res, fake } = await cli(["--pr"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /no refresh: no drift and no age trigger/);
    assert.equal(mutating(fake), 0);
  });

  it("--pr with a drift opens one pull request and dispatches build.yml", async () => {
    const { res, fake } = await cli(["--pr"], {
      files: { "ci/ci-durations.json": stamp(1, (id) => (id === "gate / a" ? 400 : 10)) },
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fake.count("POST", "/pulls"), 1);
    assert.equal(fake.count("POST", "/dispatches"), 1);
    assert.match(res.stdout, /PR opened/);
    assert.doesNotMatch(res.stdout, /::warning/);
  });

  describe("a refresh PR that cannot be opened or updated (R46): the run fails", () => {
    const drift = { "ci/ci-durations.json": stamp(1, (id) => (id === "gate / a" ? 400 : 10)) };
    const url = "https://github.example/o/r/compare/main...ci/durations-refresh?expand=1";
    const warning =
      /^::warning title=CI durations refresh not delivered::.*compare\/main\.\.\.ci\/durations-refresh/m;
    const summaryFile = () =>
      path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ci-budget-summary-")), "summary.md");

    it("a 403 on opening prints the compare URL, a warning and a summary block, dispatches, and exits 1", async () => {
      const summary = summaryFile();
      const { res, fake } = await cli(["--pr"], {
        files: drift,
        fake: { createStatus: 403 },
        env: { GITHUB_STEP_SUMMARY: summary, GITHUB_SERVER_URL: "https://github.example" },
      });
      assert.equal(res.status, 1, res.stderr);
      assert.ok(res.stdout.includes(`PR-MANUAL ${url}`));
      assert.match(res.stdout, warning);
      assert.match(res.stderr, /the refresh pull request could not be opened or updated/);
      assert.equal(fake.count("POST", "/dispatches"), 1);
      const block = fs.readFileSync(summary, "utf8");
      assert.match(block, /^### CI durations refresh$/m);
      assert.ok(block.includes("`ci/durations-refresh`"));
      assert.ok(block.includes(`[Open the comparison](${url})`));
    });

    it("a 403 on updating an open PR exits 1 and still dispatches", async () => {
      const summary = summaryFile();
      const { res, fake } = await cli(["--pr"], {
        files: drift,
        fake: { openPr: 9, updateStatus: 403 },
        env: { GITHUB_STEP_SUMMARY: summary, GITHUB_SERVER_URL: "https://github.example" },
      });
      assert.equal(res.status, 1, res.stderr);
      assert.match(res.stdout, warning);
      assert.equal(fake.count("POST", "/dispatches"), 1);
      assert.ok(fs.readFileSync(summary, "utf8").includes(url));
    });

    it("without GITHUB_STEP_SUMMARY the refusal still warns and exits 1", async () => {
      const { res, fake } = await cli(["--pr"], {
        files: drift,
        fake: { createStatus: 403 },
        env: { GITHUB_SERVER_URL: "https://github.example" },
      });
      assert.equal(res.status, 1, res.stderr);
      assert.match(res.stdout, warning);
      assert.equal(fake.count("POST", "/dispatches"), 1);
    });
  });

  it("--pr with an open refresh PR updates it", async () => {
    const files = { "ci/ci-durations.json": stamp(1, (id) => (id === "gate / a" ? 400 : 10)) };
    const { res, fake } = await cli(["--pr"], { files, fake: { openPr: 9 } });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fake.count("POST", "/pulls"), 0);
    assert.equal(fake.count("PATCH", "/pulls/9"), 1);
  });

  it("--pr on a stable file 24 days old opens the PR; at 22 days it does not", async () => {
    const stable = (d: number) => ({
      "ci/ci-durations.json": stamp(
        d,
        (id) =>
          ({ "pr-scope": 14, "gate / a": 120, "gate / b": 210, "gate / c": 70, "ci-result": 12 })[
            id
          ] ?? 1,
      ),
    });
    assert.equal((await cli(["--pr"], { files: stable(24) })).fake.count("POST", "/pulls"), 1);
    assert.equal((await cli(["--pr"], { files: stable(22) })).fake.count("POST", "/pulls"), 0);
  });

  it("an empty window exits 1, naming the missing runs", async () => {
    const { res } = await cli(["--check-only"], { data: { runs: [], jobs: {}, bad_gateway: [] } });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /no kept build.yml run/);
  });

  it("a jobs listing that is not complete exits 2", async () => {
    const { res } = await cli(["--check-only"], { fake: { totalCount: { "9001": 101 } } });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /run 9001 has 101 jobs and 5 were listed/);
  });

  it("an invalid durations file exits 1", async () => {
    const { res } = await cli(["--check-only"], {
      files: { "ci/ci-durations.json": '{"method":"m","jobs":{"x":{}}}' },
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /p50_s/);
  });

  it("a graph the projection cannot read exits 2, naming the job", async () => {
    const build = `${fs.readFileSync(path.join(import.meta.dirname, "fixtures/ci-budget/workflows/build.yml"), "utf8")}\n  fan:\n    strategy:\n      matrix:\n        os: [a]\n    runs-on: u\n`;
    const { res } = await cli(["--check-only"], {
      files: { ".github/workflows/build.yml": build },
    });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /job 'fan'/);
  });

  describe("usage errors exit 2", () => {
    const usage = async (args: string[], env: Record<string, string> = {}) =>
      (await cli(args, { env })).res;
    it("no mode", async () => assert.equal((await usage([])).status, 2));
    it("two modes", async () => assert.equal((await usage(["--seed", "--pr"])).status, 2));
    it("an unknown flag", async () => assert.equal((await usage(["--nope"])).status, 2));
    it("no token", async () => {
      const root = makeRepo();
      const res = await runRefresh(root, ["--check-only"], { GITHUB_REPOSITORY: REPO });
      assert.equal(res.status, 2);
      assert.match(res.stderr, /GH_TOKEN or GITHUB_TOKEN is required/);
    });
  });
});

it("runs through a symbolic link to the repository (#2642)", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "entry-link-"));
  const link = path.join(tmp, "repo");
  let made = false;
  try {
    try {
      fs.symlinkSync(path.resolve(import.meta.dirname, "..", ".."), link, "junction");
      made = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("no privilege to create a link");
      throw e;
    }
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(link, "scripts", "ci-durations-refresh.ts"),
        "--help",
      ],
      {
        cwd: tmp,
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...(process.env["SystemRoot"] !== undefined && { SystemRoot: process.env["SystemRoot"] }),
        },
      },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /usage: ci-durations-refresh\.ts/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
