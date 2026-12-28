// Spec 0287 R34 (issue #2424): the push dedupe. (a) decide() and main() of scripts/ci-push-dedupe.ts with injected
// dependencies: no network, no git. (b) the truth table of the `gate` and `windows` conditions read from the
// committed build.yml, evaluated by the closed evaluator of the push check (scripts/lib/ci-push/gha-if.ts), with
// the mutants that each change at least one row. The ci-result rows are R34 (c), in ci-result.test.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, mock } from "node:test";

import { evalJobIf, pushContext } from "../lib/ci-push/gha-if.ts";
import { decide, main, MAX_PAGES, PER_PAGE, runsUrl, type Deps } from "../ci-push-dedupe.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const TREE = "acd0622a1a99f4a0fd3e1b8a7e5a6c1d9e0b3f42";
const OTHER_TREE = "0123456789abcdef0123456789abcdef01234567";
const MAIN = "refs/heads/main";
const WORKFLOW = ".github/workflows/build.yml";

interface Run {
  [key: string]: unknown;
}
/** A successful merge_group run of build.yml whose head commit has `tree`; `over` replaces its fields. */
function queueRun(id: number, tree: string, over: Run = {}): Run {
  return {
    id,
    event: "merge_group",
    conclusion: "success",
    status: "completed",
    path: WORKFLOW,
    head_commit: { id: "c".repeat(40), tree_id: tree },
    ...over,
  };
}
const runsOf = (...workflowRuns: unknown[]): unknown => ({
  total_count: workflowRuns.length,
  workflow_runs: workflowRuns,
});
const decideMain = (runs: unknown, tree: string | null = TREE) => decide({ ref: MAIN, tree, runs });

describe("decide(): the identity is the tree of a green merge_group run (R34 a)", () => {
  it("a run of the same tree is a dedupe, with its run id", () => {
    const d = decideMain(runsOf(queueRun(50360663356, TREE)));
    assert.equal(d.deduped, true);
    assert.equal(d.runId, "50360663356");
    assert.ok(d.reason.includes("50360663356"));
  });
  it("a run of another tree is not", () => {
    const d = decideMain(runsOf(queueRun(1, OTHER_TREE), queueRun(2, OTHER_TREE)));
    assert.deepEqual([d.deduped, d.runId], [false, ""]);
  });
  it("the head commit SHA is not the identity: a run whose commit id equals the tree is not a match", () => {
    const run = queueRun(1, OTHER_TREE, { head_commit: { id: TREE, tree_id: OTHER_TREE } });
    assert.equal(decideMain(runsOf(run)).deduped, false);
  });
  it("no queue run at all: an empty list, and a response without workflow_runs", () => {
    assert.equal(decideMain(runsOf()).deduped, false);
    assert.equal(decideMain({ total_count: 0 }).deduped, false);
    assert.equal(decideMain({ workflow_runs: "nope" }).deduped, false);
  });
  it("a failed and a cancelled run of the same tree are not a dedupe", () => {
    const failed = queueRun(1, TREE, { conclusion: "failure" });
    const cancelled = queueRun(2, TREE, { conclusion: "cancelled" });
    const skipped = queueRun(3, TREE, { conclusion: "skipped" });
    const pending = queueRun(4, TREE, { conclusion: null, status: "in_progress" });
    assert.equal(decideMain(runsOf(failed, cancelled, skipped, pending)).deduped, false);
  });
  it("a green run of the same tree still wins after failed ones", () => {
    const d = decideMain(runsOf(queueRun(1, TREE, { conclusion: "failure" }), queueRun(2, TREE)));
    assert.deepEqual([d.deduped, d.runId], [true, "2"]);
  });
  it("a same-tree run of another event is ignored", () => {
    for (const event of ["push", "pull_request", "workflow_dispatch", "schedule"])
      assert.equal(decideMain(runsOf(queueRun(1, TREE, { event }))).deduped, false, event);
  });
  it("a same-tree run of another workflow path is ignored", () => {
    for (const p of [
      ".github/workflows/other.yml",
      ".github/workflows/_ci-gate.yml",
      "build.yml",
      undefined,
    ])
      assert.equal(decideMain(runsOf(queueRun(1, TREE, { path: p }))).deduped, false, String(p));
  });
  it("the first matching run wins", () => {
    const d = decideMain(runsOf(queueRun(7, OTHER_TREE), queueRun(8, TREE), queueRun(9, TREE)));
    assert.equal(d.runId, "8");
  });
  it("a run id given as digits is kept; a missing, zero, negative, fractional or non-numeric id is no dedupe", () => {
    assert.equal(decideMain(runsOf(queueRun(1, TREE, { id: "123" }))).runId, "123");
    for (const id of [undefined, null, 0, -5, 1.5, "", "abc", "12x", {}, true])
      assert.equal(decideMain(runsOf(queueRun(1, TREE, { id }))).deduped, false, String(id));
  });
  it("malformed input never throws and is never a dedupe", () => {
    const malformed: unknown[] = [
      null,
      undefined,
      "a string",
      42,
      [],
      {},
      { workflow_runs: null },
      runsOf(null, "x", 3, [], undefined),
      runsOf({}),
      runsOf(queueRun(1, TREE, { head_commit: undefined })),
      runsOf(queueRun(1, TREE, { head_commit: null })),
      runsOf(queueRun(1, TREE, { head_commit: "abc" })),
      runsOf(queueRun(1, TREE, { head_commit: {} })),
      runsOf(queueRun(1, TREE, { head_commit: { tree_id: 12 } })),
    ];
    for (const runs of malformed)
      assert.deepEqual(
        [decideMain(runs).deduped, decideMain(runs).runId],
        [false, ""],
        JSON.stringify(runs),
      );
  });
  it("a malformed entry does not hide a later match", () => {
    const d = decideMain(runsOf(null, { head_commit: null }, queueRun(5, TREE)));
    assert.equal(d.runId, "5");
  });
  it("an unreadable tree (null, empty, blank) is not a dedupe", () => {
    const runs = runsOf(queueRun(1, TREE), queueRun(2, ""));
    for (const tree of [null, "", "   "]) assert.equal(decideMain(runs, tree).deduped, false);
  });
  it("any ref but main is not a dedupe, even with a matching run", () => {
    const runs = runsOf(queueRun(1, TREE));
    for (const ref of [
      "refs/heads/release/x",
      "refs/heads/release/1.2",
      "refs/tags/v1",
      "refs/pull/12/merge",
      "refs/heads/gh-readonly-queue/main/pr-1",
      "refs/heads/main2",
      "refs/heads/maine",
      "main",
      "",
    ])
      assert.equal(decide({ ref, tree: TREE, runs }).deduped, false, ref);
  });
});

describe("main(): one bounded request, one output, fail open (R34 a)", () => {
  interface Harness {
    deps: Deps;
    writes: { path: string; text: string }[];
    urls: string[];
    reads: number;
    stderr: string;
    stdout: string;
  }
  /** Runs main() with fakes; `fetchJson` and `readTree` default to a matching queue run and TREE. */
  async function drive(
    env: Record<string, string | undefined>,
    over: Partial<Deps> = {},
  ): Promise<{ code: number; h: Harness }> {
    const h: Harness = {
      writes: [],
      urls: [],
      reads: 0,
      stderr: "",
      stdout: "",
      deps: {
        readTree: () => {
          h.reads++;
          return TREE;
        },
        fetchJson: async (url) => {
          h.urls.push(url);
          return runsOf(queueRun(50360663356, TREE));
        },
        appendFile: (p, text) => {
          h.writes.push({ path: p, text });
        },
        ...over,
      },
    };
    const err = mock.method(process.stderr, "write", (c: unknown) => {
      h.stderr += String(c);
      return true;
    });
    const out = mock.method(process.stdout, "write", (c: unknown) => {
      h.stdout += String(c);
      return true;
    });
    try {
      const code = await main(
        {
          GITHUB_REF: MAIN,
          GITHUB_REPOSITORY: "crewrig/crewrig",
          GITHUB_OUTPUT: "/out/github_output",
          GITHUB_STEP_SUMMARY: "/out/summary.md",
          ...env,
        } as NodeJS.ProcessEnv,
        h.deps,
      );
      return { code, h };
    } finally {
      err.mock.restore();
      out.mock.restore();
    }
  }
  const outputs = (h: Harness) => h.writes.filter((w) => w.path === "/out/github_output");

  it("exports the bound: one page of 50", () => {
    assert.equal(PER_PAGE, 50);
    assert.equal(MAX_PAGES, 1);
  });
  it("on main with a match: one output append with deduped=true and the run id, after the summary, last", async () => {
    const { code, h } = await drive({});
    assert.equal(code, 0);
    assert.equal(outputs(h).length, 1);
    assert.equal(outputs(h)[0]?.text, "deduped=true\nrun-id=50360663356\n");
    assert.ok(h.writes.some((w) => w.path === "/out/summary.md"));
    assert.equal(h.writes.at(-1)?.path, "/out/github_output", "the output is the last write");
    assert.ok(h.writes.findIndex((w) => w.path === "/out/summary.md") < h.writes.length - 1);
    assert.match(h.writes[0]?.text ?? "", /50360663356/, "the summary names the run");
  });
  it("on a tree mismatch: deduped=false and an empty run-id", async () => {
    const { code, h } = await drive({}, { fetchJson: async () => runsOf(queueRun(1, OTHER_TREE)) });
    assert.equal(code, 0);
    assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
    assert.equal(h.writes.at(-1)?.path, "/out/github_output");
  });
  it("makes exactly one request, to runsUrl(repo) with per_page=50", async () => {
    const { h } = await drive({});
    assert.deepEqual(h.urls, [runsUrl("crewrig/crewrig")]);
    assert.equal(h.reads, 1);
    const url = new URL(h.urls[0] ?? "", "https://api.github.com");
    assert.equal(url.pathname, "/repos/crewrig/crewrig/actions/workflows/build.yml/runs");
    assert.equal(url.searchParams.get("per_page"), "50");
    assert.equal(url.searchParams.get("event"), "merge_group");
    assert.equal(url.searchParams.get("status"), "success");
    assert.equal(url.searchParams.get("page"), null, "the newest page only");
  });
  it("a rejecting fetchJson (API error): exit 0, deduped=false, the cause on stderr", async () => {
    const { code, h } = await drive(
      {},
      {
        fetchJson: async () => {
          throw new Error("the runs request answered HTTP 403");
        },
      },
    );
    assert.equal(code, 0);
    assert.equal(outputs(h).length, 1);
    assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
    assert.match(h.stderr, /HTTP 403/);
    assert.equal(h.writes.at(-1)?.path, "/out/github_output");
  });
  it("a throwing readTree: exit 0, deduped=false, the cause on stderr, no request", async () => {
    const { code, h } = await drive(
      {},
      {
        readTree: () => {
          throw new Error("not a git repository");
        },
      },
    );
    assert.equal(code, 0);
    assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
    assert.match(h.stderr, /not a git repository/);
    assert.deepEqual(h.urls, []);
  });
  it("an unreadable (empty) tree is deduped=false", async () => {
    const { code, h } = await drive({}, { readTree: () => "" });
    assert.equal(code, 0);
    assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
  });
  it("a missing GITHUB_REPOSITORY fails open with no request", async () => {
    const { code, h } = await drive({ GITHUB_REPOSITORY: undefined });
    assert.equal(code, 0);
    assert.deepEqual(h.urls, []);
    assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
  });
  for (const ref of ["refs/heads/release/x", "refs/tags/v1", "refs/pull/3/merge", undefined])
    it(`ref ${ref}: neither readTree nor fetchJson is called, deduped=false`, async () => {
      const { code, h } = await drive({ GITHUB_REF: ref });
      assert.equal(code, 0);
      assert.deepEqual(h.urls, []);
      assert.equal(h.reads, 0);
      assert.equal(outputs(h).length, 1);
      assert.equal(outputs(h)[0]?.text, "deduped=false\nrun-id=\n");
      assert.equal(h.writes.at(-1)?.path, "/out/github_output");
    });
  it("a missing GITHUB_OUTPUT does not throw: exit 0, nothing written to it", async () => {
    const { code, h } = await drive({ GITHUB_OUTPUT: undefined });
    assert.equal(code, 0);
    assert.equal(outputs(h).length, 0);
    assert.match(h.stderr, /GITHUB_OUTPUT/);
  });
  it("a missing GITHUB_STEP_SUMMARY still writes the output", async () => {
    const { code, h } = await drive({ GITHUB_STEP_SUMMARY: undefined });
    assert.equal(code, 0);
    assert.deepEqual(
      h.writes.map((w) => w.path),
      ["/out/github_output"],
    );
  });
  it("a throwing appendFile still exits 0", async () => {
    const { code, h } = await drive(
      {},
      {
        appendFile: () => {
          throw new Error("disk full");
        },
      },
    );
    assert.equal(code, 0);
    assert.match(h.stderr, /disk full/);
  });
  it("a throwing summary write still exits 0 and still writes the output", async () => {
    const written: string[] = [];
    const { code, h } = await drive(
      {},
      {
        appendFile: (p, text) => {
          if (p === "/out/summary.md") throw new Error("summary denied");
          written.push(text);
        },
      },
    );
    assert.equal(code, 0);
    assert.equal(written.length, 1);
    // The default fakes hold a matching queue run: a cosmetic summary failure must not discard it.
    assert.equal(written[0], "deduped=true\nrun-id=50360663356\n");
    assert.match(h.stderr, /summary denied/);
  });
});

// ---- R34 (b): the truth table of the gate and windows conditions ----

interface Row {
  name: string;
  event: string;
  dedupe: { result: string; deduped: string | null };
  prScope: { result: string; specOnly: string | null };
  cancelled?: boolean;
  gate: "run" | "skip";
  windows: "run" | "skip";
}
const ROWS = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "fixtures", "ci-push-dedupe-condition.json"),
    "utf8",
  ),
) as Row[];
const buildDoc = yaml.load(fs.readFileSync(path.join(REPO, WORKFLOW), "utf8")) as {
  jobs: Record<string, Record<string, unknown>>;
};
const CONDS = {
  gate: String(buildDoc.jobs["gate"]?.["if"]),
  windows: String(buildDoc.jobs["windows"]?.["if"]),
};

/** Whether the job runs under `row`; an absent output reads as the empty string. */
function runs(cond: string, row: Row): boolean {
  const cancelled = row.cancelled === true;
  // GitHub's implicit success(): true while no needed job failed or was cancelled.
  const bad = (r: string): boolean => r === "failure" || r === "cancelled";
  return evalJobIf(cond, {
    ...pushContext("main"),
    event_name: row.event,
    cancelled,
    success: !cancelled && !bad(row.dedupe.result) && !bad(row.prScope.result),
    needs: {
      "push-dedupe": {
        result: row.dedupe.result,
        outputs: { deduped: row.dedupe.deduped ?? "", "run-id": "50360663356" },
      },
      "pr-scope": {
        result: row.prScope.result,
        outputs: { "spec-only": row.prScope.specOnly ?? "" },
      },
    },
  });
}
type Job = "gate" | "windows";
const mismatches = (job: Job, cond: string): Row[] =>
  ROWS.filter((r) => runs(cond, r) !== (r[job] === "run"));

describe("push dedupe condition truth table (R34 b)", () => {
  it("holds the nine result x deduped rows and the event rows", () => {
    const pushRows = ROWS.filter((r) => r.event === "push" && !r.cancelled);
    for (const result of ["success", "failure", "skipped"])
      for (const deduped of ["true", "false", null])
        assert.ok(
          pushRows.some((r) => r.dedupe.result === result && r.dedupe.deduped === deduped),
          `${result} x ${deduped}`,
        );
    for (const event of ["pull_request", "merge_group", "workflow_dispatch", "push"])
      assert.ok(
        ROWS.some((r) => r.event === event),
        event,
      );
    const names = ROWS.map((r) => r.name);
    assert.equal(new Set(names).size, names.length);
  });
  it("gate skips only on push-dedupe success with deduped true (or a cancelled workflow)", () => {
    const skips = ROWS.filter((r) => r.gate === "skip");
    for (const r of skips)
      assert.ok(
        r.cancelled === true || (r.dedupe.result === "success" && r.dedupe.deduped === "true"),
        r.name,
      );
    for (const r of ROWS.filter(
      (x) => x.dedupe.result === "success" && x.dedupe.deduped === "true" && !x.cancelled,
    ))
      assert.equal(r.gate, "skip", r.name);
  });
  it("windows skips on a deduplicated push whatever pr-scope holds, and on a spec-only pull_request as before", () => {
    for (const r of ROWS.filter(
      (x) => x.dedupe.result === "success" && x.dedupe.deduped === "true",
    ))
      assert.equal(r.windows, "skip", r.name);
    const specOnlyPr = ROWS.filter(
      (r) =>
        r.event === "pull_request" &&
        r.prScope.result === "success" &&
        r.prScope.specOnly === "true",
    );
    assert.ok(specOnlyPr.length > 0);
    for (const r of specOnlyPr) assert.equal(r.windows, "skip", r.name);
    const prScopes = new Set(
      ROWS.filter((r) => r.windows === "skip" && r.event === "push").map((r) => r.prScope.result),
    );
    assert.deepEqual([...prScopes].sort(), ["failure", "skipped", "success"]);
  });
  it("every other row runs", () => {
    const runsBoth = ROWS.filter((r) => r.gate === "run" && r.windows === "run");
    assert.ok(runsBoth.length >= 10);
    assert.ok(runsBoth.some((r) => r.event === "pull_request"));
    assert.ok(runsBoth.some((r) => r.event === "merge_group"));
    assert.ok(runsBoth.some((r) => r.event === "workflow_dispatch"));
  });
  for (const job of ["gate", "windows"] as const)
    it(`the ${job} condition read from build.yml matches every row`, () => {
      assert.deepEqual(
        mismatches(job, CONDS[job]).map((r) => r.name),
        [],
      );
    });
  const mutants: [string, (c: string) => string][] = [
    ["drop !cancelled()", (c) => c.replace("!cancelled() && ", "")],
    ["drop the result clause", (c) => c.replace("needs.push-dedupe.result != 'success' || ", "")],
    [
      "!= to == on the deduped output",
      (c) =>
        c.replace("push-dedupe.outputs.deduped != 'true'", "push-dedupe.outputs.deduped == 'true'"),
    ],
    [
      "!= to == on the result",
      (c) => c.replace("push-dedupe.result != 'success'", "push-dedupe.result == 'success'"),
    ],
    [
      "change the 'true' literal",
      (c) =>
        c.replace("push-dedupe.outputs.deduped != 'true'", "push-dedupe.outputs.deduped != 'yes'"),
    ],
    [
      "change the 'success' literal",
      (c) => c.replace("push-dedupe.result != 'success'", "push-dedupe.result != 'passed'"),
    ],
    [
      "&& to || between the operands",
      (c) => c.replace("|| needs.push-dedupe.outputs", "&& needs.push-dedupe.outputs"),
    ],
  ];
  for (const job of ["gate", "windows"] as const)
    for (const [name, mutate] of mutants)
      it(`mutation of ${job}: ${name} mismatches at least one row`, () => {
        const m = mutate(CONDS[job]);
        assert.notEqual(m, CONDS[job], "the mutation must apply");
        assert.ok(mismatches(job, m).length > 0);
      });
});

// ---- R34 acceptance (d), issue #2424: the explicit condition of the four Linux callers ----

const LINUX = ["modules", "governance", "extensions", "integration"] as const;
const UPSTREAM = ["gate", "ratchet", "lint-typescript"] as const;
const RESULTS = ["success", "failure", "skipped", "cancelled"] as const;

/** Every assignment of a result to each of `keys`, generated (4^n rows), never typed. */
function combinations(keys: readonly string[]): Record<string, string>[] {
  return keys.reduce<Record<string, string>[]>(
    (acc, key) => acc.flatMap((row) => RESULTS.map((r) => ({ ...row, [key]: r }))),
    [{}],
  );
}
/**
 * Whether a Linux caller runs: the evaluator reads `needs.<upstream>.result` and `cancelled()` from the context.
 * Spec 0329 R39 (issue #2492): the callers also need pr-scope, whose reuse operand reads its result and outputs. Here
 * pr-scope succeeded with no `reuse` output (a draft run or a ready run with no accepted draft), so the operand is true
 * and these rows pin the R34 condition alone; the reuse rows are in ci-draft-reuse-condition.test.ts.
 */
function linuxRuns(cond: string, results: Record<string, string>, cancelled: boolean): boolean {
  const bad = (r: string | undefined): boolean => r === "failure" || r === "cancelled";
  const upstream = Object.fromEntries(
    Object.entries(results).map(([k, result]) => [k, { result }]),
  );
  return evalJobIf(cond, {
    ...pushContext("main"),
    event_name: "pull_request",
    cancelled,
    success: !cancelled && !Object.values(results).some(bad),
    needs: {
      ...upstream,
      "pr-scope": { result: "success", outputs: { tier: "draft", reuse: "" } },
    },
  });
}

describe("Linux caller condition truth table (R34 d, issue #2424)", () => {
  // Spec 0287 R4 (issue #2475): the Linux callers need gate alone, so ratchet and lint-typescript change no row.
  const rows = combinations(UPSTREAM).flatMap((results) =>
    [false, true].map((cancelled) => ({ results, cancelled })),
  );
  const expectSkip = (r: (typeof rows)[number]): boolean =>
    r.cancelled || r.results["gate"] !== "success";

  it("generates the 64 result combinations of the three upstream jobs, each with cancelled() true and false", () => {
    assert.equal(combinations(UPSTREAM).length, 64);
    assert.equal(rows.length, 128);
    assert.equal(rows.filter((r) => !expectSkip(r)).length, 16, "gate success and not cancelled");
  });
  for (const job of LINUX)
    it(`${job}: skips exactly when cancelled() is true or gate is not success, whatever ratchet and lint-typescript hold`, () => {
      const cond = String(buildDoc.jobs[job]?.["if"]);
      const wrong = rows.filter((r) => linuxRuns(cond, r.results, r.cancelled) === expectSkip(r));
      assert.deepEqual(
        wrong.map((r) => JSON.stringify(r)),
        [],
      );
    });
  it("the four callers give identical results on every row", () => {
    const conds = LINUX.map((j) => String(buildDoc.jobs[j]?.["if"]));
    for (const r of rows) {
      const got = conds.map((c) => linuxRuns(c, r.results, r.cancelled));
      assert.equal(new Set(got).size, 1, JSON.stringify(r));
    }
  });
  const mutants: [string, (c: string) => string][] = [
    ["drop the gate operand", (c) => c.replace(" && needs.gate.result == 'success'", "")],
    [
      "add the ratchet operand",
      (c) => c.replace(" }}", " && needs.ratchet.result == 'success' }}"),
    ],
    [
      "add the lint-typescript operand",
      (c) => c.replace(" }}", " && needs.lint-typescript.result == 'success' }}"),
    ],
    [
      "success to failure",
      (c) => c.replace("gate.result == 'success'", "gate.result == 'failure'"),
    ],
  ];
  for (const [name, mutate] of mutants)
    it(`mutation: ${name} mismatches at least one row`, () => {
      const cond = String(buildDoc.jobs["modules"]?.["if"]);
      const m = mutate(cond);
      assert.notEqual(m, cond, "the mutation must apply");
      assert.ok(rows.some((r) => linuxRuns(m, r.results, r.cancelled) === expectSkip(r)));
    });
});

/** The `needs` of every job of a parsed workflow, as arrays. */
function needsGraph(doc: typeof buildDoc): Map<string, string[]> {
  return new Map(
    Object.entries(doc.jobs).map(([k, j]) => {
      const n = j["needs"];
      return [k, n === undefined ? [] : Array.isArray(n) ? n.map(String) : [String(n)]];
    }),
  );
}
const STATUS_FUNCTION = /(?:^|[^\w.])(?:always|cancelled)\(\)/;
const hasStatusFunction = (j: Record<string, unknown> | undefined): boolean =>
  typeof j?.["if"] === "string" && STATUS_FUNCTION.test(j["if"]);

/** Every job reachable from `job` through `needs` (its direct and indirect ancestors). */
function ancestors(graph: Map<string, string[]>, job: string): Set<string> {
  const seen = new Set<string>();
  const todo = [...(graph.get(job) ?? [])];
  for (let n = todo.pop(); n !== undefined; n = todo.pop())
    if (!seen.has(n)) {
      seen.add(n);
      todo.push(...(graph.get(n) ?? []));
    }
  return seen;
}

/**
 * GitHub's rule, as observed in issue #2424: a job whose `if:` has no status function is skipped when ANY ancestor,
 * direct or indirect, is skipped, even when the intermediate jobs ran. Returns the implicitly skipped jobs.
 */
function implicitlySkipped(doc: typeof buildDoc, skipped: string[]): string[] {
  const graph = needsGraph(doc);
  const out = new Set<string>(skipped);
  for (let changed = true; changed;) {
    changed = false;
    for (const job of graph.keys())
      if (
        !out.has(job) &&
        !hasStatusFunction(doc.jobs[job]) &&
        [...ancestors(graph, job)].some((a) => out.has(a))
      ) {
        out.add(job);
        changed = true;
      }
  }
  return [...out].filter((j) => !skipped.includes(j)).sort();
}

describe("regression of issue #2424: nothing downstream of push-dedupe is skipped implicitly", () => {
  const graph = needsGraph(buildDoc);
  const downstream = (root: string): string[] => {
    const seen = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      for (const [job, needs] of graph)
        if (!seen.has(job) && needs.some((n) => n === root || seen.has(n))) {
          seen.add(job);
          grew = true;
        }
    }
    return [...seen].sort();
  };
  it("the jobs downstream of push-dedupe are gate, windows, the four Linux callers and ci-result", () => {
    assert.deepEqual(downstream("push-dedupe"), [
      "ci-result",
      "extensions",
      "gate",
      "governance",
      "integration",
      "modules",
      "windows",
    ]);
  });
  it("every job downstream of push-dedupe carries an if: with !cancelled() or always()", () => {
    const lacking = downstream("push-dedupe").filter((j) => !hasStatusFunction(buildDoc.jobs[j]));
    assert.deepEqual(lacking, [], "these jobs are skipped implicitly when push-dedupe is skipped");
  });
  it("modelled on a pull_request (push-dedupe skipped, the rest succeeded), no job is skipped but push-dedupe", () => {
    assert.deepEqual(implicitlySkipped(buildDoc, ["push-dedupe"]), []);
  });
  it("without its !cancelled(), a Linux caller is skipped implicitly (the defect of #2424)", () => {
    const broken = structuredClone(buildDoc);
    const j = broken.jobs["integration"] ?? {};
    j["if"] = String(j["if"]).replace("!cancelled() && ", "");
    assert.deepEqual(implicitlySkipped(broken, ["push-dedupe"]), ["integration"]);
  });
  it("the model does flag a job downstream of the skip that has no status function", () => {
    const broken = structuredClone(buildDoc);
    delete broken.jobs["modules"]?.["if"];
    assert.deepEqual(implicitlySkipped(broken, ["push-dedupe"]), ["modules"]);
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
        path.join(link, "scripts", "ci-push-dedupe.ts"),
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
    assert.match(r.stdout, /deduped=false: ref '' is not refs\/heads\/main/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
