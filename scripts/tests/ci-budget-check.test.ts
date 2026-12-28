// ci-budget-check.test.ts — the CI time budget check of spec 0147 R39 to R46 (issue #2421): the percentile and the
// trigger rules, the two data files, the critical-path projection and the CLI exit codes. Offline: the CLI runs in
// throwaway git repositories that hold the fixture tree of scripts/tests/fixtures/ci-budget/.
//
// Fixture projection (queue, merge_group): pr-scope p50 5 s and p90 10, gate / a 50 and 100, gate / b 100 and 200
// (needs a), gate / c 20 and 50, ci-result 5 and 10. Critical path (spec 0147 R43): the chain pr-scope, gate / a,
// gate / b, ci-result has m = (19 + 5) + (19 + 50) + (19 + 100) + (19 + 5) = 236 and v = 5^2 + 50^2 + 100^2 + 5^2
// = 12550, so 236 + sqrt(12550) = 348.0, rounded up to 349 s; runner-minutes = (5 + 50 + 100 + 20 + 5) / 60 = 3.
// The fixture budget is 400 s and 3 minutes.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { checkClasses, countClass, type ClassDeps } from "../lib/ci-budget/classes.ts";
import {
  type ClassBudget,
  parseBudget,
  parseDurations,
  SchemaError,
  serializeDurations,
} from "../lib/ci-budget/data.ts";
import {
  GraphError,
  loadGraph,
  project,
  runningIds,
  START_OFFSET_S,
  type DurationSource,
} from "../lib/ci-budget/graph.ts";
import { drifted, percentile, stale } from "../lib/ci-budget/stats.ts";
import * as tiers from "../lib/ci-budget/tiers.ts";
import {
  checkedContexts,
  DRAFT_CONTEXT,
  QUEUE_CONTEXT,
  READY_CONTEXT,
  TIER_PLANS,
  tierGuard,
  type TierPlan,
} from "../lib/ci-budget/tiers.ts";
import { evalJobIf, type IfContext } from "../lib/ci-push/gha-if.ts";
import { readReference } from "../lib/ci-parity/reference-read.ts";
import { trackedFiles } from "../lib/ts-scope.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";
import {
  branchOff,
  commit,
  fixture,
  git,
  makeRepo,
  runCheck,
  treeFiles,
  write,
} from "./fixtures/ci-budget/support.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const DAY = 86_400_000;
const NOW = "2026-12-18T00:00:00Z";
const PR_CONTEXT = {
  ...QUEUE_CONTEXT,
  event_name: "pull_request",
  ref: "refs/pull/1/merge",
  ref_name: "1/merge",
};

type Obj = Record<string, unknown>;
const obj = (text: string): Obj => JSON.parse(text) as Obj;
const durationsText = (patch: Record<string, unknown> = {}): string => {
  const file = obj(fixture("ci-durations.json"));
  const jobs = { ...(file.jobs as Obj) };
  for (const [id, entry] of Object.entries(patch)) {
    if (entry === null) delete jobs[id];
    else jobs[id] = { ...(jobs[id] as Obj), ...(entry as Obj) };
  }
  return `${JSON.stringify({ ...file, jobs }, null, 2)}\n`;
};
// Edits the queue block only: draft and ready carry the same 400 s path in the fixture budget. With `all`, the
// draft and ready values follow `cp` (path) and `rm` (minutes) so that one edit moves every tier.
const budgetText = (queue: Record<string, number> = {}, all = false): string => {
  const text = fixture("ci-budget.yml");
  const at = text.indexOf("\n  queue:\n");
  const head = all
    ? text
        .slice(0, at)
        .replaceAll("critical_path_s: {value: 400,", `critical_path_s: {value: ${queue.cp ?? 400},`)
        .replaceAll("runner_minutes: {value: 4,", `runner_minutes: {value: ${queue.rm ?? 4},`)
    : text.slice(0, at);
  return (
    head +
    text
      .slice(at)
      .replace("critical_path_s: {value: 400,", `critical_path_s: {value: ${queue.cp ?? 400},`)
      .replace("runner_minutes: {value: 3,", `runner_minutes: {value: ${queue.rm ?? 3},`)
  );
};
const memRead =
  (files: Record<string, string>) =>
  (rel: string): string | null =>
    files[rel] ?? null;
const treeRead = memRead(treeFiles());
const fixtureDurations = (): DurationSource => parseDurations(fixture("ci-durations.json")).jobs;
const withBuild = (build: string, lane?: string) =>
  memRead({
    ...treeFiles(),
    ".github/workflows/build.yml": build,
    ...(lane === undefined ? {} : { ".github/workflows/_ci-lane.yml": lane }),
  });

describe("percentile: nearest rank, no interpolation (R39)", () => {
  const ranks = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
  for (const [n, p50, p90] of [
    [1, 1, 1],
    [9, 5, 9],
    [11, 6, 10],
    [19, 10, 18],
    [20, 10, 18],
    [60, 30, 54],
  ] as const)
    it(`n=${n}: p50 is rank ${p50} and p90 is rank ${p90}`, () => {
      assert.equal(percentile(ranks(n), 0.5), p50);
      assert.equal(percentile(ranks(n), 0.9), p90);
    });

  it("ties: the value at the rank, and the input is not reordered", () => {
    const input = [9, 5, 9, 5, 9, 5, 9, 5, 9, 9];
    assert.equal(percentile(input, 0.5), 9);
    assert.equal(percentile([1, 1, 1, 1, 1, 1, 1, 1, 1, 100], 0.9), 1);
    assert.deepEqual(input, [9, 5, 9, 5, 9, 5, 9, 5, 9, 9]);
  });

  it("returns a value some run took, never an interpolation", () => {
    assert.equal(percentile([10, 20], 0.5), 10);
    assert.equal(percentile([10, 20], 0.9), 20);
  });

  it("rejects an empty sample and a quantile outside (0, 1]", () => {
    assert.throws(() => percentile([], 0.5), RangeError);
    assert.throws(() => percentile([1], 0), RangeError);
    assert.throws(() => percentile([1], 1.01), RangeError);
  });
});

describe("drifted: both thresholds exceeded, strictly (R46)", () => {
  it("a move over 30 s and over 15 % drifts", () => assert.equal(drifted(100, 150), true));
  it("a drop drifts the same way", () => assert.equal(drifted(200, 150), true));
  it("only the percentage exceeded (10 -> 20) is not drift", () =>
    assert.equal(drifted(10, 20), false));
  it("only the seconds exceeded (40 s at 5 %) is not drift", () =>
    assert.equal(drifted(800, 840), false));
  it("exactly 15 % (400 -> 460) is not drift", () => assert.equal(drifted(400, 460), false));
  it("just over 15 % and over 30 s (400 -> 461) is drift", () =>
    assert.equal(drifted(400, 461), true));
  it("exactly 30 s (100 -> 130) is not drift", () => assert.equal(drifted(100, 130), false));
  it("30 s and one more (100 -> 131) is drift", () => assert.equal(drifted(100, 131), true));
  it("an unchanged value is not drift", () => assert.equal(drifted(500, 500), false));
  it("a recorded 0 drifts exactly when the move exceeds 30 s", () => {
    assert.equal(drifted(0, 30), false);
    assert.equal(drifted(0, 31), true);
  });
});

describe("stale: strictly older than the window (R44 30 days, R46 23 days)", () => {
  const now = Date.parse(NOW);
  const at = (ms: number): string => new Date(now - ms).toISOString();
  it("exactly 30 days is not stale, 30 days and 1 ms is", () => {
    assert.equal(stale(at(30 * DAY), now, 30), false);
    assert.equal(stale(at(30 * DAY + 1), now, 30), true);
  });
  it("24 days is stale for the 23-day refresh trigger, 23 days is not", () => {
    assert.equal(stale(at(24 * DAY), now, 23), true);
    assert.equal(stale(at(23 * DAY), now, 23), false);
  });
});

describe("ci/ci-durations.json schema (R39)", () => {
  const entry = { p50_s: 5, p90_s: 10, n: 2, runs: [1, 2], measured_at: "2026-12-10T00:00:00Z" };
  const file = (job: unknown): string => JSON.stringify({ method: "m", jobs: { j: job } });
  const bad: [string, string, RegExp][] = [
    ["not JSON", "{", /not valid JSON/],
    ["a list at the root", "[]", /must be a mapping/],
    ["no method", JSON.stringify({ jobs: {} }), /method/],
    ["an empty method", JSON.stringify({ method: " ", jobs: {} }), /method/],
    ["jobs that is not a mapping", JSON.stringify({ method: "m", jobs: [] }), /jobs/],
    ["an entry that is not a mapping", file(3), /jobs\["j"\]/],
    ["a negative p50", file({ ...entry, p50_s: -1 }), /p50_s/],
    ["a fractional p90", file({ ...entry, p90_s: 10.5 }), /p90_s/],
    ["a missing p90", file({ ...entry, p90_s: undefined }), /p90_s/],
    ["a p90 below the p50", file({ ...entry, p90_s: 4 }), /p90_s is below p50_s/],
    ["n of 0", file({ ...entry, n: 0, runs: [] }), /\.n/],
    [
      "n of 21",
      file({ ...entry, n: 21, runs: Array.from({ length: 21 }, (_, i) => i + 1) }),
      /\.n/,
    ],
    ["runs shorter than n", file({ ...entry, runs: [1] }), /\.runs/],
    ["runs with a non-integer id", file({ ...entry, runs: [1, "x"] }), /runs\[1\]/],
    ["a missing measured_at", file({ ...entry, measured_at: undefined }), /measured_at/],
    ["an unparsable measured_at", file({ ...entry, measured_at: "yesterday" }), /measured_at/],
    ["provisional that is not a boolean", file({ ...entry, provisional: "yes" }), /provisional/],
    ["a multi-line reason", file({ ...entry, reason: "a\nb" }), /reason/],
  ];
  for (const [what, text, message] of bad)
    it(`rejects ${what}`, () =>
      assert.throws(
        () => parseDurations(text),
        (e) => e instanceof SchemaError && message.test(e.message),
      ));

  it("accepts the fixture file and a measured entry", () => {
    assert.equal(Object.keys(parseDurations(fixture("ci-durations.json")).jobs).length, 6);
    assert.equal(parseDurations(file(entry)).jobs.j.n, 2);
  });

  describe("a provisional entry carries p50, p90 and a reason", () => {
    const prov = { provisional: true, p50_s: 5, p90_s: 10, reason: "new job, no history" };
    it("is accepted whole, with no n, runs or measured_at", () =>
      assert.equal(parseDurations(file(prov)).jobs.j.provisional, true));
    it("fails without p50_s", () =>
      assert.throws(() => parseDurations(file({ ...prov, p50_s: undefined })), /p50_s/));
    it("fails without p90_s", () =>
      assert.throws(() => parseDurations(file({ ...prov, p90_s: undefined })), /p90_s/));
    it("fails without a reason", () =>
      assert.throws(() => parseDurations(file({ ...prov, reason: undefined })), /reason/));
    it("fails with an empty reason", () =>
      assert.throws(() => parseDurations(file({ ...prov, reason: "" })), /reason/));
  });

  it("serializeDurations writes sorted ids, two-space indent and a final newline, and round-trips", () => {
    const parsed = parseDurations(
      JSON.stringify({ method: "m", jobs: { z: { ...entry }, a: { ...entry } } }),
    );
    const text = serializeDurations(parsed);
    assert.ok(text.endsWith("}\n"));
    assert.deepEqual(Object.keys(obj(text).jobs as Obj), ["a", "z"]);
    assert.deepEqual(parseDurations(text), parsed);
    assert.match(text, /\n {2}"method"/);
  });
});

describe("ci/ci-budget.yml schema (R40)", () => {
  const base = (): Obj => ({
    per_merged_pr_runner_minutes: { value: 240, reason: "r", issue: 1 },
    tiers: Object.fromEntries(
      ["draft", "ready", "queue"].map((t) => [
        t,
        Object.fromEntries(
          ["critical_path_s", "runner_minutes", "slo_p90_s", "slo_target_s"].map((k) => [
            k,
            { value: 1, reason: "r", issue: 1 },
          ]),
        ),
      ]),
    ),
  });
  const mutate = (edit: (root: Obj) => void): string => {
    const root = base();
    edit(root);
    return JSON.stringify(root);
  };
  const queue = (root: Obj): Obj => (root.tiers as Obj).queue as Obj;
  const cp = (root: Obj): Obj => queue(root).critical_path_s as Obj;
  const bad: [string, string, RegExp][] = [
    ["invalid YAML", "a: [", /not valid YAML/],
    ["a scalar root", "3", /must be a mapping/],
    ["no tiers", mutate((r) => delete r.tiers), /tiers/],
    ["a missing tier", mutate((r) => delete (r.tiers as Obj).ready), /tiers\.ready/],
    ["a missing measure", mutate((r) => delete queue(r).runner_minutes), /queue\.runner_minutes/],
    ["a missing slo_target_s", mutate((r) => delete queue(r).slo_target_s), /slo_target_s/],
    [
      "a missing per_merged_pr_runner_minutes",
      mutate((r) => delete r.per_merged_pr_runner_minutes),
      /per_merged_pr_runner_minutes/,
    ],
    ["a missing value", mutate((r) => delete cp(r).value), /critical_path_s\.value/],
    ["a negative value", mutate((r) => (cp(r).value = -1)), /critical_path_s\.value/],
    ["a string value", mutate((r) => (cp(r).value = "400")), /critical_path_s\.value/],
    ["a missing reason", mutate((r) => delete cp(r).reason), /critical_path_s\.reason/],
    ["an empty reason", mutate((r) => (cp(r).reason = "")), /critical_path_s\.reason/],
    ["a multi-line reason", mutate((r) => (cp(r).reason = "a\nb")), /critical_path_s\.reason/],
    ["a missing issue", mutate((r) => delete cp(r).issue), /critical_path_s\.issue/],
    ["an issue of 0", mutate((r) => (cp(r).issue = 0)), /critical_path_s\.issue/],
    ["a fractional issue", mutate((r) => (cp(r).issue = 1.5)), /critical_path_s\.issue/],
  ];
  for (const [what, text, message] of bad)
    it(`rejects ${what}`, () =>
      assert.throws(
        () => parseBudget(text),
        (e) => e instanceof SchemaError && message.test(e.message),
      ));

  it("accepts the fixture budget and reads the queue values", () => {
    const budget = parseBudget(fixture("ci-budget.yml"));
    assert.equal(budget.tiers.queue.critical_path_s.value, 400);
    assert.equal(budget.per_merged_pr_runner_minutes.value, 240);
  });
});

describe("graph: the committed needs graph and the projection (R43)", () => {
  const graph = loadGraph(treeRead);

  it("lists the jobs API ids, a caller as no job of its own", () => {
    assert.deepEqual(runningIds(graph, QUEUE_CONTEXT), [
      "pr-scope",
      "gate / a",
      "gate / b",
      "gate / c",
      "ci-result",
    ]);
  });

  it("excludes the PR-only job from the queue and keeps it for a pull request", () => {
    assert.ok(!runningIds(graph, QUEUE_CONTEXT).includes("pr-only"));
    assert.ok(runningIds(graph, PR_CONTEXT).includes("pr-only"));
  });

  it("projects the p50 chain plus the root sum of squares of the spreads, and runner-minutes on the p50 sum", () => {
    const proj = project(graph, QUEUE_CONTEXT, fixtureDurations());
    assert.equal(START_OFFSET_S, 19);
    // The chain pr-scope -> gate / a -> gate / b -> ci-result is the only chain on the frontier of ci-result.
    // Per job (p50, spread): (5, 5), (50, 50), (100, 100), (5, 5).
    // m = (19+5) + (19+50) + (19+100) + (19+5) = 236, v = 5^2 + 50^2 + 100^2 + 5^2 = 12550, and
    // 236 + sqrt(12550) = 348.03, rounded up to 349.
    assert.equal(proj.criticalPathS, 349);
    assert.equal(proj.runnerMinutes, 3);
    assert.deepEqual(proj.missing, []);
  });

  it("follows caller -> callee -> needs: the callee starts after the caller's needs, b after a", () => {
    const at = (patch: Record<string, number>): number => {
      const jobs = Object.fromEntries(
        Object.entries(fixtureDurations()).map(([id, d]) => [id, { ...d! }]),
      );
      for (const [id, p90] of Object.entries(patch)) jobs[id] = { p50_s: 0, p90_s: p90 };
      return project(graph, QUEUE_CONTEXT, jobs).criticalPathS;
    };
    // A patched job is {p50 0, p90 X}: it adds 19 s and a spread of X. Figures are rounded up.
    // pr-scope 20: the chain is 19 + 69 + 119 + 24 = 231 s, spreads 20, 50, 100, 5: 231 + sqrt(12925) = 344.7.
    assert.equal(at({ "pr-scope": 20 }), 345);
    // gate / a 110: 24 + 19 + 119 + 24 = 186 s, spreads 5, 110, 100, 5: 186 + sqrt(22150) = 334.8.
    assert.equal(at({ "gate / a": 110 }), 335);
    // gate / c 60: its chain (43 s, spread 60) is shorter than gate / b's (212 s), so the path stays at 349.
    assert.equal(at({ "gate / c": 60 }), 349);
    // gate / c 400: 43 + sqrt(160025) = 443.0 beats gate / b's 323.9, so ci-result follows c:
    // 67 + sqrt(160050) = 467.06.
    assert.equal(at({ "gate / c": 400 }), 468);
  });

  it("the `if: always()` aggregate extends the path by its own p50 + 19 s and its spread in quadrature", () => {
    const without = project(graph, QUEUE_CONTEXT, {
      ...fixtureDurations(),
      "ci-result": { p50_s: 0, p90_s: 0 },
    });
    // Without ci-result the path ends at gate / b: 231 + sqrt(12525) = 342.9, rounded up to 343.
    assert.equal(without.criticalPathS, 343);
    assert.equal(project(graph, QUEUE_CONTEXT, fixtureDurations()).criticalPathS, 349);
  });

  it("a skipped job passes its start through to the job after it", () => {
    const build = fixture("workflows/build.yml")
      .replace("  pr-only:\n", "  pr-only:\n    needs: [gate]\n")
      .replace("needs: [gate, pr-only]", "needs: [pr-only]");
    const g = loadGraph(withBuild(build));
    // pr-only is skipped under the queue context, so ci-result starts from gate's chain: 349 as before.
    assert.equal(project(g, QUEUE_CONTEXT, fixtureDurations()).criticalPathS, 349);
  });

  it("a job that needs a skipped job without always() is skipped with it", () => {
    const build = fixture("workflows/build.yml").replace("    if: ${{ always() }}\n", "");
    const g = loadGraph(withBuild(build));
    const proj = project(g, QUEUE_CONTEXT, fixtureDurations());
    assert.ok(!proj.running.includes("ci-result"));
    // The path ends at gate / b: 212 + sqrt(12525) = 323.9, rounded up to 324.
    assert.equal(proj.criticalPathS, 324);
  });

  it("lists a running job with no entry as missing and still projects it with 0 s", () => {
    const { "ci-result": _drop, ...rest } = fixtureDurations();
    const proj = project(graph, QUEUE_CONTEXT, rest);
    assert.deepEqual(proj.missing, ["ci-result"]);
    // ci-result adds 19 s and no spread: 231 + sqrt(12525) = 342.9, rounded up to 343.
    assert.equal(proj.criticalPathS, 343);
  });

  describe("fails closed, naming the job", () => {
    const build = (job: string): string => `${fixture("workflows/build.yml")}\n${job}`;
    const cases: [string, string, RegExp][] = [
      [
        "an unsupported if",
        build("  weird:\n    if: ${{ hashFiles('x') != '' }}\n    runs-on: u\n"),
        /weird/,
      ],
      [
        "a non-local uses",
        build("  remote:\n    uses: octo/repo/.github/workflows/x.yml@v1\n"),
        /remote.*non-local uses/,
      ],
      [
        "a matrix",
        build("  fan:\n    strategy:\n      matrix:\n        os: [a]\n    runs-on: u\n"),
        /fan.*matrix/,
      ],
      [
        "an unknown needs",
        build("  lost:\n    needs: [nowhere]\n    runs-on: u\n"),
        /lost.*nowhere/,
      ],
      [
        "a callee that is absent",
        build("  gone:\n    uses: ./.github/workflows/_ci-none.yml\n"),
        /gone.*_ci-none.yml/,
      ],
      [
        "a cycle",
        build("  x:\n    needs: [y]\n    runs-on: u\n  y:\n    needs: [x]\n    runs-on: u\n"),
        /cycle/,
      ],
      [
        "two jobs with one id",
        build("  twin:\n    name: pr-scope\n    runs-on: u\n"),
        /share the id 'pr-scope'/,
      ],
      ["invalid YAML", "jobs: [", /not valid YAML/],
    ];
    for (const [what, text, message] of cases)
      it(what, () =>
        assert.throws(
          () => runningIds(loadGraph(withBuild(text)), QUEUE_CONTEXT),
          (e) => e instanceof GraphError && message.test(e.message),
        ),
      );
    it("a nested call in a callee", () => {
      const lane = `${fixture("workflows/_ci-lane.yml")}  deep:\n    uses: ./.github/workflows/_ci-lane.yml\n`;
      assert.throws(
        () => loadGraph(withBuild(fixture("workflows/build.yml"), lane)),
        /gate \/ deep.*nested call/,
      );
    });
    it("an absent build.yml", () => assert.throws(() => loadGraph(memRead({})), GraphError));
  });
});

/** Durations from [p50, p90] pairs by job id. */
const timed = (pairs: Readonly<Record<string, readonly [number, number]>>): DurationSource =>
  Object.fromEntries(
    Object.entries(pairs).map(
      ([id, [p50_s, p90_s]]): [string, { p50_s: number; p90_s: number }] => [id, { p50_s, p90_s }],
    ),
  );
/** Every job of `ids` with the same [p50, p90] pair. */
const uniform = (ids: readonly string[], pair: readonly [number, number]): DurationSource =>
  timed(Object.fromEntries(ids.map((id): [string, readonly [number, number]] => [id, pair])));
/** A build.yml of plain jobs (no `if:`, no caller, so each one runs under every context), `needs` by job. */
const plainGraph = (needs: Readonly<Record<string, readonly string[]>>) =>
  loadGraph(
    withBuild(
      `jobs:\n${Object.entries(needs)
        .map(([id, deps]) => `  ${id}:\n    needs: [${deps.join(", ")}]\n    runs-on: u\n`)
        .join("")}`,
    ),
  );
/** A chain c1 -> c2 -> ... -> cn. */
const chainNeeds = (n: number): Record<string, string[]> =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i): [string, string[]] => [
      `c${i + 1}`,
      i === 0 ? [] : [`c${i}`],
    ]),
  );

describe("the critical-path model on purpose-built graphs (spec 0147 R43)", () => {
  const graph = loadGraph(treeRead);

  it("a chain of n equal jobs (p50 100, p90 130) projects n * 119 + 30 * sqrt(n), rounded up", () => {
    // Per job 19 + 100 = 119 s and a spread of 30 s. For n = 4: 476 + 60 = 536, against 596 (4 * 149) for the
    // sum of the p90 plus 19 s a job. Only the p50 part grows with n; the spreads add in quadrature, so they grow
    // with sqrt(n).
    for (const [n, expected] of [
      [1, 149],
      [2, 281],
      [3, 409],
      [4, 536],
      [9, 1161],
      [16, 2024],
    ] as const) {
      const needs = chainNeeds(n);
      const proj = project(
        plainGraph(needs),
        QUEUE_CONTEXT,
        uniform(Object.keys(needs), [100, 130]),
      );
      assert.equal(proj.criticalPathS, expected, `a chain of ${n}`);
    }
  });

  it("running B beside A (C needs both) never raises the figure, with every p50 and p90 fixed", () => {
    const times = uniform(["a", "b", "c"], [100, 130]);
    // A -> B -> C: 3 * 119 + 30 * sqrt(3) = 408.96, rounded up to 409.
    const chain = plainGraph({ a: [], b: ["a"], c: ["b"] });
    assert.equal(project(chain, QUEUE_CONTEXT, times).criticalPathS, 409);
    // B beside A, C needs both: 2 * 119 + 30 * sqrt(2) = 280.43, rounded up to 281.
    const beside = plainGraph({ a: [], b: [], c: ["a", "b"] });
    assert.equal(project(beside, QUEUE_CONTEXT, times).criticalPathS, 281);
  });

  it("p50 equal to p90 for every job keeps the sum of the p90 plus 19 s a job along the longest chain", () => {
    const equal = timed({
      "pr-scope": [10, 10],
      "gate / a": [100, 100],
      "gate / b": [200, 200],
      "gate / c": [50, 50],
      "ci-result": [10, 10],
      "pr-only": [20, 20],
    });
    // pr-scope 10 + gate / a 100 + gate / b 200 + ci-result 10 = 320 s, plus 4 * 19 s = 396 s.
    assert.equal(project(graph, QUEUE_CONTEXT, equal).criticalPathS, 396);
  });

  it("the order of needs does not change the figure: both chains into a join reach the job after it", () => {
    // x: m 119, v 900 (p50 100, spread 30); y: m 149, v 0 (p50 130, spread 0). Neither matches the other on both
    // m and v, so z keeps both. z (p50 0, spread 0) adds 19 s: (138, 900) and (168, 0). w (p50 0, spread 100) adds
    // 19 s and a spread of 100: (157, 10900) and (187, 10000). Figures 157 + sqrt(10900) = 261.4 and 187 + 100 = 287,
    // so the path is 287 for either order of z's needs.
    const times = timed({ x: [100, 130], y: [130, 130], z: [0, 0], w: [0, 100] });
    const xFirst = plainGraph({ x: [], y: [], z: ["x", "y"], w: ["z"] });
    const yFirst = plainGraph({ x: [], y: [], z: ["y", "x"], w: ["z"] });
    const figure = project(xFirst, QUEUE_CONTEXT, times).criticalPathS;
    assert.equal(figure, 287);
    assert.equal(project(yFirst, QUEUE_CONTEXT, times).criticalPathS, figure);
  });

  it("the join is exact: keeping one chain per node under-reports 248 as 240, and removing a needs edge cannot raise it", () => {
    // a: m 100, v 400 (p50 81, spread 20); b: m 110, v 0 (p50 91, spread 0). c needs [a, b] with (0, 0) and keeps
    // both chains: (119, 400) and (129, 0). d (p50 0, spread 100) adds 19 s and the spread: (138, 10400) and
    // (148, 10000). Figures 138 + sqrt(10400) = 239.98 and 148 + 100 = 248, so the path is 248. Keeping only the
    // larger chain at c (139 against 129) gives 240, which is the error this test guards against.
    const times = timed({ a: [81, 101], b: [91, 91], c: [0, 0], d: [0, 100] });
    const withEdge = plainGraph({ a: [], b: [], c: ["a", "b"], d: ["c"] });
    const withoutEdge = plainGraph({ a: [], b: [], c: ["b"], d: ["c"] });
    const figure = project(withEdge, QUEUE_CONTEXT, times).criticalPathS;
    const without = project(withoutEdge, QUEUE_CONTEXT, times).criticalPathS;
    // Without the a -> c edge the chains are b -> c -> d only: (148, 10000), 248 again.
    assert.equal(figure, 248);
    assert.equal(without, 248);
    assert.ok(figure >= without);
  });
});

describe("tiers: every tier is checked and the #2423 guard (R1, R43)", () => {
  it("checks draft, ready and queue, each on its own context (spec 0287 R36)", () => {
    assert.deepEqual(
      TIER_PLANS.map((p) => [p.tier, p.checked]),
      [
        ["draft", true],
        ["ready", true],
        ["queue", true],
      ],
    );
    assert.deepEqual(checkedContexts(), [DRAFT_CONTEXT, READY_CONTEXT, QUEUE_CONTEXT]);
    assert.equal(QUEUE_CONTEXT.event_name, "merge_group");
    for (const [ctx, tier] of [
      [DRAFT_CONTEXT, "draft"],
      [READY_CONTEXT, "ready"],
    ] as const) {
      assert.equal(ctx.event_name, "pull_request");
      assert.equal(ctx.needs?.["pr-scope"]?.result, "success");
      assert.equal(ctx.needs?.["pr-scope"]?.outputs?.["tier"], tier);
      assert.equal(ctx.needs?.["pr-scope"]?.outputs?.["spec-only"], "false");
      assert.equal(ctx.inputs?.["tier"], tier);
    }
  });

  // The plans are explicit: the real TIER_PLANS has no skipped tier any more.
  const skippedPlans: readonly TierPlan[] = [
    { tier: "draft", checked: true, context: DRAFT_CONTEXT },
    { tier: "ready", checked: false, reason: "tiers not distinguishable (fixture)" },
    { tier: "queue", checked: true, context: QUEUE_CONTEXT },
  ];
  const withTier = (): string =>
    fixture("workflows/build.yml").replace(
      "    outputs:\n",
      "    outputs:\n      tier: ${{ steps.scope.outputs.tier }}\n",
    );

  it("tierGuard is silent while pr-scope exposes no tier output, even with a skipped plan", () => {
    assert.deepEqual(tierGuard(fixture("workflows/build.yml"), skippedPlans), []);
    assert.deepEqual(tierGuard(fixture("workflows/build.yml")), []);
  });

  it("tierGuard fails when pr-scope exposes a tier output and a plan is still skipped", () => {
    const findings = tierGuard(withTier(), skippedPlans);
    assert.equal(findings.length, 1);
    assert.match(findings[0], /tier output, but ready is still skipped/);
  });

  it("tierGuard names every skipped tier", () => {
    const both: readonly TierPlan[] = [
      { tier: "draft", checked: false, reason: "r" },
      { tier: "ready", checked: false, reason: "r" },
      { tier: "queue", checked: true, context: QUEUE_CONTEXT },
    ];
    assert.match(tierGuard(withTier(), both)[0], /draft and ready is still skipped/);
  });

  it("tierGuard is silent on the real plans and the real build.yml: every tier is checked", () => {
    const real = fs.readFileSync(path.join(REPO, ".github/workflows/build.yml"), "utf8");
    assert.match(real, /^ {6}tier: \$\{\{/m, "the real pr-scope exposes a tier output");
    assert.deepEqual(tierGuard(real, TIER_PLANS), []);
    assert.deepEqual(tierGuard(real), []);
  });
});

describe("ci-budget-check CLI", () => {
  const withRepo = (over: Record<string, string>, test: (root: string) => void): void =>
    test(makeRepo(over));

  it("passes within budget and shows the projection of every tier, draft and ready included (R43)", () =>
    withRepo({}, (root) => {
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /queue\s+critical path \(s\)\s+349\s+400/);
      assert.match(res.stdout, /queue\s+runner-minutes\s+3\s+3/);
      assert.match(res.stdout, /draft\s+critical path \(s\)\s+349\s+400/);
      assert.match(res.stdout, /draft\s+runner-minutes\s+3\.17\s+4/);
      assert.match(res.stdout, /ready\s+critical path \(s\)\s+349\s+400/);
      assert.match(res.stdout, /ready\s+runner-minutes\s+3\.17\s+4/);
      assert.doesNotMatch(res.stdout, /skipped/);
    }));

  it("finishes in under 10 s (R45)", () =>
    withRepo({}, (root) => {
      const t0 = Date.now();
      runCheck(root, ["--now", NOW]);
      assert.ok(Date.now() - t0 < 10_000);
    }));

  it("fails over budget on the critical path, naming tier, measure, projection and budget (R43)", () =>
    withRepo({ "ci/ci-budget.yml": budgetText({ cp: 348 }) }, (root) => {
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1);
      assert.match(
        res.stdout,
        /FAIL queue critical path 349 s exceeds its budget of 348 s \(critical_path_s\)/,
      );
      assert.doesNotMatch(res.stdout, /runner-minutes 3 exceed/);
    }));

  it("fails over budget on runner-minutes alone when only the p50 sum grows (the path is unchanged)", () =>
    withRepo({ "ci/ci-durations.json": durationsText({ "gate / c": { p50_s: 50 } }) }, (root) => {
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1);
      assert.match(
        res.stdout,
        /FAIL queue runner-minutes 3\.5 exceed its budget of 3 \(runner_minutes\)/,
      );
      assert.doesNotMatch(res.stdout, /critical path .* exceeds/);
    }));

  it("a p90 off the path moves neither measure", () =>
    withRepo({ "ci/ci-durations.json": durationsText({ "gate / c": { p90_s: 60 } }) }, (root) =>
      assert.equal(runCheck(root, ["--now", NOW]).status, 0),
    ));

  it("passes against a raised budget with no flag (a reviewed edit is the only lever)", () =>
    // gate / a at p90 200 (spread 150): 236 + sqrt(32550) = 416.4, rounded up to 417, over the 400 s budget.
    withRepo(
      {
        "ci/ci-durations.json": durationsText({ "gate / a": { p90_s: 200 } }),
        "ci/ci-budget.yml": budgetText({ cp: 500 }, true),
      },
      (root) => assert.equal(runCheck(root, ["--now", NOW]).status, 0),
    ));

  it("fails on a job with no duration, naming it and the remedy", () =>
    withRepo({ "ci/ci-durations.json": durationsText({ "ci-result": null }) }, (root) => {
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1);
      assert.match(
        res.stdout,
        /FAIL no duration for job 'ci-result' run by the queue tier: add a measured or provisional entry/,
      );
    }));

  it("a provisional entry covers the new job and counts in the projection", () =>
    withRepo(
      {
        "ci/ci-durations.json": durationsText({
          "ci-result": {
            n: undefined,
            runs: undefined,
            measured_at: undefined,
            provisional: true,
            reason: "new job",
          },
        }),
      },
      (root) => {
        const res = runCheck(root, ["--now", NOW]);
        assert.equal(res.status, 0, res.stdout);
        assert.match(res.stdout, /critical path \(s\)\s+349/);
      },
    ));

  it("the PR-only job runs under draft and ready, so it needs an entry there, and never under queue", () =>
    withRepo({ "ci/ci-durations.json": durationsText({ "pr-only": null }) }, (root) => {
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /FAIL no duration for job 'pr-only' run by the draft tier/);
      assert.match(res.stdout, /FAIL no duration for job 'pr-only' run by the ready tier/);
      assert.doesNotMatch(res.stdout, /pr-only.*queue/);
    }));

  it("the PR-only job projects in draft and ready: 3.17 runner-minutes against 3 for the queue", () =>
    withRepo({}, (root) => {
      const doc = obj(runCheck(root, ["--json", "--now", NOW]).stdout);
      const [draft, ready, queue] = doc.tiers as Obj[];
      for (const t of [draft, ready]) assert.ok(Number((t.runner_minutes as Obj).projected) > 3);
      assert.equal((queue.runner_minutes as Obj).projected, 3);
    }));

  it("warns, and still exits 0, on a measured_at over 30 days old, naming the job (R44)", () =>
    withRepo(
      {
        "ci/ci-durations.json": durationsText({
          "pr-scope": { measured_at: "2026-10-01T00:00:00Z" },
        }),
      },
      (root) => {
        const res = runCheck(root, ["--now", NOW]);
        assert.equal(res.status, 0);
        assert.match(
          res.stdout,
          /WARN job 'pr-scope' measured_at 2026-10-01T00:00:00Z is over 30 days old/,
        );
        assert.doesNotMatch(res.stdout, /WARN job 'gate/);
      },
    ));

  it("--now pins the clock: the same file is fresh a week after it was measured", () =>
    withRepo({}, (root) =>
      assert.doesNotMatch(runCheck(root, ["--now", "2026-12-17T00:00:00Z"]).stdout, /WARN/),
    ));

  it("--json prints one document: tiers, base, failures and warnings (for #2426)", () =>
    withRepo({}, (root) => {
      const doc = obj(runCheck(root, ["--json", "--now", NOW]).stdout);
      const tiers = doc.tiers as Obj[];
      assert.deepEqual(
        tiers.map((t) => t.tier),
        ["draft", "ready", "queue"],
      );
      assert.deepEqual(
        tiers.map((t) => t.checked),
        [true, true, true],
      );
      assert.equal((tiers[0].critical_path_s as Obj).projected, 349);
      assert.equal(tiers[0].within_budget, true);
      assert.equal((tiers[1].critical_path_s as Obj).projected, 349);
      assert.equal((tiers[2].critical_path_s as Obj).projected, 349);
      assert.equal(tiers[2].within_budget, true);
      assert.equal((doc.base as Obj).available, false);
      assert.deepEqual(doc.failures, []);
    }));

  it("appends the table to $GITHUB_STEP_SUMMARY when it is set", () =>
    withRepo({}, (root) => {
      const summary = path.join(root, "summary.md");
      runCheck(root, ["--now", NOW], { GITHUB_STEP_SUMMARY: summary });
      const text = fs.readFileSync(summary, "utf8");
      assert.match(text, /### CI time budget/);
      assert.match(text, /\| queue \| critical path \(s\) \| 349 \| 400 \|/);
    }));

  describe("delta against the merge-base (R44)", () => {
    // gate / b at p50 160, p90 230 (spread 70). The chain pr-scope -> gate / a -> gate / b has m = 24 + 69 + 179 = 272
    // and v = 25 + 2500 + 4900 = 7425: 272 + sqrt(7425) = 358.2. ci-result adds 24 to m and 25 to v:
    // 296 + sqrt(7450) = 382.3, so 383. The base is 349, so the delta is +34 s on draft and queue.
    const feature = {
      "ci/ci-durations.json": durationsText({ "gate / b": { p50_s: 160, p90_s: 230 } }),
      "ci/ci-budget.yml": budgetText({ cp: 500, rm: 5 }, true),
    };

    it("prints the delta of the critical path and of the runner-minutes", () => {
      const root = makeRepo();
      branchOff(root, feature);
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 0, res.stdout);
      assert.match(res.stdout, /queue\s+critical path \(s\)\s+383\s+500\s+\+34 s/);
      assert.match(res.stdout, /queue\s+runner-minutes\s+4\s+5\s+\+1 min/);
      assert.match(res.stdout, /draft\s+critical path \(s\)\s+383\s+500\s+\+34 s/);
      assert.match(res.stdout, /ready\s+runner-minutes\s+4\.17\s+5\s+\+1 min/);
      assert.match(res.stdout, /base origin\/main/);
    });

    it("no base ref at all: the delta is `not available`, the exit code is unchanged", () =>
      withRepo({}, (root) => {
        const res = runCheck(root, ["--now", NOW]);
        assert.equal(res.status, 0);
        assert.match(res.stdout, /not available \(no base ref resolves\)/);
      }));

    it("an explicit BASE_REF that resolves nowhere (WiringError) is `not available`, exit 0", () =>
      withRepo({}, (root) => {
        const res = runCheck(root, ["--now", NOW], { BASE_REF: "no-such-branch" });
        assert.equal(res.status, 0, res.stderr);
        assert.match(res.stdout, /not available \(BASE_REF 'no-such-branch' does not resolve/);
      }));

    it("a base with no merge-base with HEAD is `not available`, exit 0", () => {
      const root = makeRepo();
      branchOff(root, feature);
      const orphan = git(
        root,
        "commit-tree",
        "-m",
        "unrelated",
        "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
      );
      git(root, "update-ref", "refs/remotes/origin/main", orphan);
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /not available \(no merge-base between 'origin\/main' and HEAD\)/);
    });

    it("a base that cannot be projected (no durations file there) is `not available`, exit 0", () => {
      const root = makeRepo();
      git(root, "rm", "-q", "ci/ci-durations.json");
      commit(root, "base without durations");
      branchOff(root, { "ci/ci-durations.json": fixture("ci-durations.json") });
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(
        res.stdout,
        /not available \(ci\/ci-durations.json is absent at the merge-base\)/,
      );
    });
  });

  describe("exit codes", () => {
    it("1 on an invalid durations file", () =>
      withRepo(
        { "ci/ci-durations.json": '{"method": "m", "jobs": {"x": {"p50_s": 5}}}' },
        (root) => {
          const res = runCheck(root, ["--now", NOW]);
          assert.equal(res.status, 1);
          assert.match(res.stderr, /FAIL .*p90_s/);
        },
      ));
    it("1 on an invalid budget file", () =>
      withRepo({ "ci/ci-budget.yml": "tiers: {}\n" }, (root) =>
        assert.equal(runCheck(root).status, 1),
      ));
    it("1 on an absent budget file", () => {
      const root = makeRepo();
      git(root, "rm", "-q", "ci/ci-budget.yml");
      assert.equal(runCheck(root).status, 1);
    });
    it("0 when pr-scope exposes a tier output: no tier is skipped, so the guard is silent", () => {
      const build = fixture("workflows/build.yml").replace(
        "    outputs:\n",
        "    outputs:\n      tier: x\n",
      );
      withRepo({ ".github/workflows/build.yml": build }, (root) => {
        const res = runCheck(root, ["--now", NOW]);
        assert.equal(res.status, 0, res.stdout);
        assert.doesNotMatch(res.stdout, /FAIL/);
      });
    });
    it("2 on an unsupported if, naming the job", () => {
      const build = `${fixture("workflows/build.yml")}\n  weird:\n    if: \${{ hashFiles('x') != '' }}\n    runs-on: u\n`;
      withRepo({ ".github/workflows/build.yml": build }, (root) => {
        const res = runCheck(root, ["--now", NOW]);
        assert.equal(res.status, 2);
        assert.match(res.stderr, /job 'weird'/);
      });
    });
    it("2 on a usage error: an unknown flag, --now with no value, a bad --now", () =>
      withRepo({}, (root) => {
        assert.equal(runCheck(root, ["--nope"]).status, 2);
        assert.equal(runCheck(root, ["--now"]).status, 2);
        assert.equal(runCheck(root, ["--now", "tomorrow"]).status, 2);
      }));
    it("2 outside a git work tree", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-budget-nogit-"));
      write(dir, treeFiles());
      const res = runCheck(dir);
      assert.equal(res.status, 2);
      assert.match(res.stderr, /not inside a git work tree/);
    });
  });
});

// Spec 0287 R34 (issue #2424): the push dedupe reads needs.push-dedupe.* in the `if:` of gate and windows. The budget
// projects the queue run (merge_group), where push-dedupe is skipped, and never a deduplicated push.
describe("the real build.yml under every context of the budget (spec 0287 R34, spec 0147 R43)", () => {
  const realRead = (rel: string): string | null => {
    const file = path.join(REPO, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  };
  const realGraph = loadGraph(realRead);
  const realDurations = parseDurations(realRead("ci/ci-durations.json") ?? "").jobs;
  const isContext = (v: unknown): v is IfContext =>
    typeof v === "object" &&
    v !== null &&
    typeof (v as Obj).event_name === "string" &&
    typeof (v as Obj).ref === "string";
  /** Every context tiers.ts exports or uses: its exports, the contexts of its plans, and checkedContexts(). */
  const contexts = (): Map<string, IfContext> => {
    const found = new Map<string, IfContext>();
    for (const [name, value] of Object.entries(tiers)) if (isContext(value)) found.set(name, value);
    for (const plan of TIER_PLANS) if (plan.checked) found.set(`plan ${plan.tier}`, plan.context);
    checkedContexts().forEach((c, i) => found.set(`checked #${i}`, c));
    return found;
  };
  const buildJobs = (
    yaml.load(fs.readFileSync(path.join(REPO, ".github/workflows/build.yml"), "utf8")) as {
      jobs: Record<string, Record<string, unknown>>;
    }
  ).jobs;

  it("finds the contexts of tiers.ts (queue at least), not a hard-coded list", () => {
    assert.ok(contexts().size >= 1);
    assert.ok([...contexts().values()].includes(QUEUE_CONTEXT));
  });

  it("the real graph projects under every context, and the gate and windows conditions evaluate without throwing", () => {
    for (const [name, ctx] of contexts()) {
      assert.doesNotThrow(() => runningIds(realGraph, ctx), `${name}: runningIds`);
      assert.doesNotThrow(() => project(realGraph, ctx, realDurations), `${name}: project`);
      for (const job of ["gate", "windows"])
        assert.doesNotThrow(
          () => evalJobIf(buildJobs[job]?.["if"], ctx),
          `${name}: ${job} needs.push-dedupe in the context (a future tier must carry it)`,
        );
    }
  });

  it("a context that forgets push-dedupe throws on gate and windows (the check is not vacuous)", () => {
    const { needs: _needs, ...bare } = QUEUE_CONTEXT;
    assert.throws(() => evalJobIf(buildJobs["gate"]?.["if"], bare), /unsupported|unknown/);
    assert.throws(() => evalJobIf(buildJobs["windows"]?.["if"], bare), /unsupported|unknown/);
    assert.throws(() => runningIds(realGraph, bare), GraphError);
  });

  it("no tier models a deduplicated push: push-dedupe is never success with deduped true", () => {
    for (const [name, ctx] of contexts()) {
      const dedupe = ctx.needs?.["push-dedupe"];
      assert.notEqual(dedupe?.outputs?.["deduped"], "true", `${name}: deduped`);
      assert.ok(
        !(dedupe?.result === "success" && dedupe.outputs?.["deduped"] === "true"),
        `${name}: a deduplicated push is not a budgeted run`,
      );
    }
  });

  // Spec 0287 R36: the tiers differ in the Windows jobs they run, on the real committed workflow files.
  const READY_SET = [
    "windows / windows-history-import",
    "windows / windows-service-task",
    "windows / windows-services",
    "windows / windows-build",
    "windows / windows-governance",
    "windows / windows-tooling",
  ];
  const SUCCESSORS = [
    "windows / windows-crewrig-launcher",
    "windows / windows-crewrig-launcher-b",
    "windows / windows-crewrig-launcher-c",
    "windows / windows-crewrig-author",
    "windows / windows-crewrig-extension",
  ];

  it("draft and ready project fewer jobs than queue", () => {
    const n = (ctx: IfContext): number => runningIds(realGraph, ctx).length;
    assert.ok(n(DRAFT_CONTEXT) < n(READY_CONTEXT));
    assert.ok(n(READY_CONTEXT) < n(QUEUE_CONTEXT));
  });

  it("a draft run has no `windows /` job", () =>
    assert.deepEqual(
      runningIds(realGraph, DRAFT_CONTEXT).filter((id) => id.startsWith("windows /")),
      [],
    ));

  it("a ready run has exactly the six ready-set Windows jobs and none of the five successors", () => {
    const win = runningIds(realGraph, READY_CONTEXT).filter((id) => id.startsWith("windows /"));
    assert.deepEqual([...win].sort(), [...READY_SET].sort());
    for (const id of SUCCESSORS) assert.ok(!win.includes(id), id);
  });

  it("a queue run has the eleven Windows jobs: the ready set and the five successors", () => {
    const win = runningIds(realGraph, QUEUE_CONTEXT).filter((id) => id.startsWith("windows /"));
    assert.deepEqual([...win].sort(), [...READY_SET, ...SUCCESSORS].sort());
  });

  it("draft and ready cost less than queue in runner-minutes on the committed durations", () => {
    const m = (ctx: IfContext): number => project(realGraph, ctx, realDurations).runnerMinutes;
    assert.ok(m(DRAFT_CONTEXT) < m(READY_CONTEXT));
    assert.ok(m(READY_CONTEXT) < m(QUEUE_CONTEXT));
  });

  it("every job of draft and ready has a duration (the four PR-only jobs have provisional entries)", () => {
    for (const ctx of [DRAFT_CONTEXT, READY_CONTEXT])
      assert.deepEqual(project(realGraph, ctx, realDurations).missing, []);
  });

  it("the queue projection ignores push-dedupe: the same critical path and runner-minutes as a context where it is skipped", () => {
    const skipped: IfContext = {
      ...QUEUE_CONTEXT,
      needs: { ...QUEUE_CONTEXT.needs, "push-dedupe": { result: "skipped" } },
    };
    const queue = project(realGraph, QUEUE_CONTEXT, realDurations);
    const base = project(realGraph, skipped, realDurations);
    assert.equal(queue.criticalPathS, base.criticalPathS);
    assert.equal(queue.runnerMinutes, base.runnerMinutes);
    assert.deepEqual(runningIds(realGraph, QUEUE_CONTEXT), runningIds(realGraph, skipped));
    assert.ok(!runningIds(realGraph, QUEUE_CONTEXT).includes("push-dedupe"));
    assert.ok(queue.criticalPathS > 0);
  });

  it("a deduplicated push would look cheaper to the projection, which is why the budget never models one", () => {
    const deduped: IfContext = {
      ...QUEUE_CONTEXT,
      event_name: "push",
      needs: {
        ...QUEUE_CONTEXT.needs,
        "push-dedupe": { result: "success", outputs: { deduped: "true", "run-id": "1" } },
      },
    };
    const queue = project(realGraph, QUEUE_CONTEXT, realDurations);
    const cheap = project(realGraph, deduped, realDurations);
    assert.ok(
      cheap.runnerMinutes < queue.runnerMinutes,
      `${cheap.runnerMinutes} < ${queue.runnerMinutes}`,
    );
    assert.ok(
      ![...contexts().values()].some(
        (c) => c.needs?.["push-dedupe"]?.outputs?.["deduped"] === "true",
      ),
    );
  });
});

// Spec 0147 R47 (issue #2474): the per-class job-count guard. The unit tests run the real repository inputs (the
// capability reference, the committed needs graph, git ls-files) offline; counts are measured with countClass, never
// hard-coded.
const realFile = (rel: string): string | null => {
  const file = path.join(REPO, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
};
const TRACKED = new Set(trackedFiles());
const realDeps = (refText = readReference(REPO).text): ClassDeps => ({
  refText,
  graph: loadGraph(realFile),
  isTracked: (rel) => TRACKED.has(rel),
});
const entryFor = (cls: string, reference: string, draft: number, ready: number): ClassBudget => ({
  class: cls,
  reference,
  draft,
  ready,
  reason: "test",
  issue: 2474,
});
const LOCKFILE = "package-lock.json";

describe("checkClasses: the per-class job maxima on the real repository (R47)", () => {
  const deps = realDeps();

  it("a count over its maximum fails, naming class, tier, count and maximum", async () => {
    const measured = await countClass(LOCKFILE, deps);
    const report = await checkClasses(
      [entryFor("lockfile", LOCKFILE, measured.draft - 1, measured.ready)],
      deps,
    );
    assert.deepEqual(report.failures, [
      `class 'lockfile' draft tier starts ${measured.draft} jobs, exceeding its maximum of ${measured.draft - 1} (per_class_jobs)`,
    ]);
    assert.deepEqual(report.warnings, []);
    assert.equal(report.rows.length, 1);
  });

  it("a ready count over its maximum fails the same way", async () => {
    const measured = await countClass(LOCKFILE, deps);
    const report = await checkClasses(
      [entryFor("lockfile", LOCKFILE, measured.draft, measured.ready - 1)],
      deps,
    );
    assert.equal(report.failures.length, 1);
    assert.match(
      report.failures[0],
      new RegExp(
        `class 'lockfile' ready tier starts ${measured.ready} jobs, exceeding its maximum of ${measured.ready - 1}`,
      ),
    );
  });

  it("a count equal to its maximum passes with no finding", async () => {
    const measured = await countClass(LOCKFILE, deps);
    const report = await checkClasses(
      [entryFor("lockfile", LOCKFILE, measured.draft, measured.ready)],
      deps,
    );
    assert.deepEqual(report.failures, []);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(report.rows, [
      {
        class: "lockfile",
        reference: LOCKFILE,
        draft: measured.draft,
        ready: measured.ready,
        maxDraft: measured.draft,
        maxReady: measured.ready,
      },
    ]);
  });

  it("a count below its maximum warns with the lowered value and does not fail", async () => {
    const measured = await countClass(LOCKFILE, deps);
    const report = await checkClasses(
      [entryFor("lockfile", LOCKFILE, measured.draft + 3, measured.ready)],
      deps,
    );
    assert.deepEqual(report.failures, []);
    assert.deepEqual(report.warnings, [
      `class 'lockfile' draft tier starts ${measured.draft} jobs, below its maximum of ${measured.draft + 3}: the maximum can be lowered to ${measured.draft} (per_class_jobs)`,
    ]);
  });

  it("an untracked reference fails and yields no row", async () => {
    const report = await checkClasses([entryFor("ghost", "no/such/file.md", 99, 99)], deps);
    assert.deepEqual(report.rows, []);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(report.failures, [
      "class 'ghost' reference 'no/such/file.md' is not tracked by git (per_class_jobs)",
    ]);
  });

  it("an untracked entry does not hide the findings of the entries after it", async () => {
    const report = await checkClasses(
      [entryFor("ghost", "no/such/file.md", 99, 99), entryFor("lockfile", LOCKFILE, 1, 1)],
      deps,
    );
    assert.deepEqual(
      report.rows.map((r) => r.class),
      ["lockfile"],
    );
    assert.equal(report.failures.length, 3);
  });

  it("reports the entries in the order given", async () => {
    const report = await checkClasses(
      [
        entryFor("spec", "specs/0147-ci-execution-speed.md", 99, 99),
        entryFor("lockfile", LOCKFILE, 99, 99),
        entryFor("agents-md", "AGENTS.md", 99, 99),
      ],
      deps,
    );
    assert.deepEqual(
      report.rows.map((r) => r.class),
      ["spec", "lockfile", "agents-md"],
    );
  });
});

describe("checkClasses: regression #2465, a widened docs/** filter regrows the docs-prose class (R47)", () => {
  // Adds `docs/**` to every capability-level `paths:` list (four-space key, the layout of ci/capabilities/*.yml), the
  // regrowth of #2465 where a docs glob reached many capabilities. Capabilities with no `paths:` already always run.
  const widen = (text: string): string =>
    text.replace(/^ {4}paths:\n/gm, '    paths:\n      - "docs/**"\n');
  const DOCS = "docs/merge-queue.md";
  const committed = (): ClassBudget => {
    const found = parseBudget(realFile("ci/ci-budget.yml") ?? "").per_class_jobs.find(
      (e) => e.class === "docs-prose",
    );
    assert.ok(found, "ci/ci-budget.yml has a docs-prose entry");
    assert.equal(found.reference, DOCS);
    return found;
  };

  it("the widening transformation changes the reference (the test is not vacuous)", () => {
    const text = readReference(REPO).text;
    assert.notEqual(widen(text), text);
    assert.ok((widen(text).match(/- "docs\/\*\*"/g)?.length ?? 0) > 10);
  });

  it("the unwidened reference passes the committed docs-prose entry", async () => {
    const report = await checkClasses([committed()], realDeps());
    assert.deepEqual(report.failures, []);
  });

  it("the widened reference exceeds the committed docs-prose maximum, naming class, count and maximum", async () => {
    const entry = committed();
    const wide = realDeps(widen(readReference(REPO).text));
    const measured = await countClass(DOCS, wide);
    assert.ok(measured.draft > entry.draft, `${measured.draft} > ${entry.draft}`);
    const report = await checkClasses([entry], wide);
    assert.ok(
      report.failures.includes(
        `class 'docs-prose' draft tier starts ${measured.draft} jobs, exceeding its maximum of ${entry.draft} (per_class_jobs)`,
      ),
      report.failures.join("\n"),
    );
  });
});

describe("ci/ci-budget.yml per_class_jobs schema (R47)", () => {
  const goodEntry = (): Obj => ({
    class: "docs",
    reference: "docs/a.md",
    draft: 5,
    ready: 6,
    reason: "one line",
    issue: 2474,
  });
  const withClasses = (classes: unknown): string => {
    const root = obj(JSON.stringify(parseBudget(fixture("ci-budget.yml"))));
    return JSON.stringify({ ...root, per_class_jobs: classes });
  };
  const entry = (patch: Obj): string => withClasses([{ ...goodEntry(), ...patch }]);
  const without = (key: string): string => {
    const e = goodEntry();
    delete e[key];
    return withClasses([e]);
  };
  const bad: [string, string, RegExp][] = [
    [
      "a missing per_class_jobs",
      JSON.stringify({ ...obj(withClasses([])), per_class_jobs: undefined }),
      /per_class_jobs/,
    ],
    ["per_class_jobs that is not a list", withClasses({}), /per_class_jobs.*must be a list/],
    ["an entry that is not a mapping", withClasses([3]), /per_class_jobs\[0\]/],
    [
      "a class listed twice",
      withClasses([goodEntry(), { ...goodEntry(), reference: "docs/b.md" }]),
      /"docs"\]\.class.*listed twice/,
    ],
    ["an empty class", entry({ class: "" }), /per_class_jobs\[0\]\.class/],
    ["a missing class", without("class"), /per_class_jobs\[0\]\.class/],
    ["a missing reference", without("reference"), /"docs"\]\.reference/],
    ["an empty reference", entry({ reference: "" }), /"docs"\]\.reference/],
    [
      "a reference with a leading slash",
      entry({ reference: "/docs/a.md" }),
      /\.reference.*no leading slash/,
    ],
    ["a reference with ..", entry({ reference: "docs/../a.md" }), /\.reference.*no '\.\.'/],
    ["a draft of 0", entry({ draft: 0 }), /"docs"\]\.draft/],
    ["a fractional draft", entry({ draft: 1.5 }), /"docs"\]\.draft/],
    ["a string draft", entry({ draft: "5" }), /"docs"\]\.draft/],
    ["a ready of 0", entry({ ready: 0 }), /"docs"\]\.ready/],
    ["a fractional ready", entry({ ready: 2.5 }), /"docs"\]\.ready/],
    ["a missing ready", without("ready"), /"docs"\]\.ready/],
    ["a multi-line reason", entry({ reason: "a\nb" }), /"docs"\]\.reason.*one line/],
    ["an empty reason", entry({ reason: "" }), /"docs"\]\.reason/],
    ["an issue of 0", entry({ issue: 0 }), /"docs"\]\.issue/],
    ["a fractional issue", entry({ issue: 1.5 }), /"docs"\]\.issue/],
    ["a missing issue", without("issue"), /"docs"\]\.issue/],
  ];
  for (const [what, text, message] of bad)
    it(`rejects ${what}`, () =>
      assert.throws(
        () => parseBudget(text),
        (e) => e instanceof SchemaError && message.test(e.message),
      ));

  it("accepts an empty list", () =>
    assert.deepEqual(parseBudget(withClasses([])).per_class_jobs, []));

  it("accepts a valid entry, and a reference with a dot segment that is not ..", () => {
    const parsed = parseBudget(entry({ reference: "docs/.hidden/a..b.md" })).per_class_jobs;
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].reference, "docs/.hidden/a..b.md");
  });
});

describe("ci-budget-check CLI: the per-class guard (R47)", () => {
  it("with per_class_jobs empty (the fixture budget) no per-class row prints and the exit code is unchanged", () => {
    const root = makeRepo();
    const res = runCheck(root, ["--now", NOW]);
    assert.equal(res.status, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /draft count\/max/);
    const doc = obj(runCheck(root, ["--json", "--now", NOW]).stdout);
    assert.deepEqual(doc.classes, []);
  });

  describe("a throwaway repository with one capability and one entry", () => {
    const capability = [
      "capabilities:",
      "  - id: docs-check",
      '    name: "Check docs"',
      "    trigger:",
      "      - on: pull-request",
      "        branches: [main]",
      "    paths:",
      '      - "docs/**"',
      "    portability: portable",
      "    requires:",
      "      runtime: node@24",
      "    command:",
      "      - true",
      "",
    ].join("\n");
    const classed = (
      draft: number,
      ready: number,
      reference = "docs/a.md",
    ): Record<string, string> => ({
      "ci/capabilities/standalone-docs.yml": capability,
      "docs/a.md": "# a\n",
      "ci/ci-budget.yml": fixture("ci-budget.yml").replace(
        "per_class_jobs: []",
        `per_class_jobs:\n  - {class: docs, reference: ${reference}, draft: ${draft}, ready: ${ready}, reason: "test", issue: 2474}`,
      ),
    });

    it("exit 1 with a FAIL line naming class, tier, count and maximum when the maximum is 1", () => {
      const root = makeRepo(classed(1, 1));
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1, res.stderr);
      assert.match(res.stdout, /docs\s+docs\/a\.md\s+\d+\/1\s+\d+\/1/);
      assert.match(
        res.stdout,
        /FAIL class 'docs' draft tier starts \d+ jobs, exceeding its maximum of 1 \(per_class_jobs\)/,
      );
    });

    it("exit 0 with a WARN line naming the lowered value when the maximum is above the count", () => {
      const root = makeRepo(classed(100, 100));
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 0, res.stdout);
      assert.doesNotMatch(res.stdout, /FAIL/);
      assert.match(
        res.stdout,
        /WARN class 'docs' draft tier starts \d+ jobs, below its maximum of 100: the maximum can be lowered to \d+/,
      );
      const doc = obj(runCheck(root, ["--json", "--now", NOW]).stdout);
      const rows = doc.classes as Obj[];
      assert.equal(rows.length, 1);
      assert.equal(rows[0].class, "docs");
      assert.equal(rows[0].max_draft, 100);
    });

    it("appends each class count beside its maximum to $GITHUB_STEP_SUMMARY (R47)", () => {
      const root = makeRepo(classed(100, 90));
      const summary = path.join(root, "summary.md");
      const res = runCheck(root, ["--now", NOW], { GITHUB_STEP_SUMMARY: summary });
      assert.equal(res.status, 0, res.stdout);
      const text = fs.readFileSync(summary, "utf8");
      assert.match(text, /### CI time budget/);
      assert.match(text, /\| class \| reference \| draft count\/max \| ready count\/max \|/);
      assert.match(text, /\| docs \| docs\/a\.md \| \d+\/100 \| \d+\/90 \|/);
    });

    it("exit 1 when the reference is not tracked", () => {
      const root = makeRepo(classed(100, 100, "docs/missing.md"));
      const res = runCheck(root, ["--now", NOW]);
      assert.equal(res.status, 1);
      assert.match(
        res.stdout,
        /FAIL class 'docs' reference 'docs\/missing\.md' is not tracked by git/,
      );
    });
  });

  describe("against the committed repository", () => {
    const res = runCheck(REPO, ["--json", "--now", NOW]);
    const doc = res.status === null ? {} : obj(res.stdout);
    const rows = (doc.classes ?? []) as Obj[];

    it("exits 0 and reports one row per committed class, each count within its maximum", () => {
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.equal(rows.length, 31);
      for (const r of rows) {
        assert.ok(Number(r.draft) <= Number(r.max_draft), `${String(r.class)} draft`);
        assert.ok(Number(r.ready) <= Number(r.max_ready), `${String(r.class)} ready`);
      }
    });

    it("the table output has a row per class", () => {
      const text = runCheck(REPO, ["--now", NOW]).stdout;
      assert.match(text, /class\s+reference\s+draft count\/max\s+ready count\/max/);
      for (const r of rows)
        assert.match(
          text,
          new RegExp(
            `${String(r.class)}\\s+${String(r.reference).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+${String(r.draft)}/${String(r.max_draft)}\\s+${String(r.ready)}/${String(r.max_ready)}`,
          ),
        );
    });
  });
});

describe("ci/ci-budget.yml committed per_class_jobs (R47, #2474)", () => {
  const entries = parseBudget(realFile("ci/ci-budget.yml") ?? "").per_class_jobs;
  // The classes of the owner's table in issue #2466 (decision O1): removing one silently disables its guard.
  const CLASSES = [
    "lockfile",
    "ci-capabilities",
    "workflow",
    "taskfile",
    "built-output",
    "agents-md",
    "rules",
    "skill-prose",
    "agent-prose",
    "skill-script",
    "adr",
    "spec",
    "test",
    "script-entry",
    "shared-lib",
    "extension",
    "template",
    "docs-prose",
    "docs-suite-read",
    "readme",
    "config",
    "model-mapping",
    // Worst-file entries of #2487 (spec 0147 R47): one per file that undercounts its class reference.
    "taskfile-ci",
    "ci-capabilities-extensions-other",
    "workflow-governance-former-gate",
    "agents-md-org",
    "adr-0018",
    "docs-prose-cli-matrix",
    "config-plist-chroma",
    "config-plist-mcp",
    "template-crewrig",
  ];

  it("lists exactly the 31 expected class ids", () =>
    assert.deepEqual([...entries.map((e) => e.class)].sort(), [...CLASSES].sort()));

  it("every reference is tracked by git", () => {
    for (const e of entries) assert.ok(TRACKED.has(e.reference), `${e.class}: ${e.reference}`);
  });

  it("every reason is one line", () => {
    for (const e of entries) {
      assert.doesNotMatch(e.reason, /[\r\n]/, e.class);
    }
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
        path.join(link, "scripts", "ci-budget-check.ts"),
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
    assert.match(r.stdout, /usage: ci-budget-check\.ts/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
