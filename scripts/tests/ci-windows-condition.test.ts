// Spec 0287 R24 (b): the truth table of the `windows` job condition. The condition text is
// read from `jobs.windows.if` of the committed build.yml (not a copy of it) and evaluated by the
// one closed evaluator of the push check (scripts/lib/ci-push/gha-if.ts). The rows skip in two situations only: a
// pull_request whose pr-scope succeeded with output true or with tier draft (R23 (a), R35); and a push whose
// push-dedupe succeeded with deduped true (spec 0287 R34, whatever pr-scope holds). The row pull_request / failure /
// true runs (D4), and so does every row with another tier, or no tier (absent, or the empty string of a failed
// pr-scope). A row without `dedupe` carries the state the job really has: skipped off a push, success with deduped
// false (the fail-open state) on a push. A row without `tier` is the state before the tier existed: the output is absent.
//
// Spec 0287 R36 (b): the second table, fixtures/ci-windows-successor-condition.json, pins the condition of the five
// queue-only successors of _ci-windows.yml over event x inputs.tier x cancelled().

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { evalJobIf, pushContext } from "../lib/ci-push/gha-if.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");

interface Row {
  event: string;
  result: "success" | "failure";
  output: string | null;
  /** The `tier` output of pr-scope; absent means no tier output at all. */
  tier?: string;
  /** The `push-dedupe` operand; absent means the state of a run with no deduplication. */
  dedupe?: { result: "success" | "failure" | "skipped"; deduped: string | null };
  expected: "run" | "skip";
}
const ROWS = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "fixtures", "ci-windows-condition.json"), "utf8"),
) as Row[];

const buildDoc = yaml.load(
  fs.readFileSync(path.join(REPO, ".github", "workflows", "build.yml"), "utf8"),
) as { jobs: Record<string, Record<string, unknown>> };
const COND = String(buildDoc.jobs["windows"]?.["if"]);

/** Whether the job runs under `row`; a missing output reads as the empty string. */
function runs(cond: string, row: Row): boolean {
  const dedupe =
    row.dedupe ??
    (row.event === "push"
      ? { result: "success", deduped: "false" }
      : { result: "skipped", deduped: null });
  return evalJobIf(cond, {
    ...pushContext("main"),
    event_name: row.event,
    success: row.result === "success",
    cancelled: false,
    needs: {
      "pr-scope": {
        result: row.result,
        outputs: {
          "spec-only": row.output ?? "",
          ...(row.tier === undefined ? {} : { tier: row.tier }),
        },
      },
      "push-dedupe": {
        result: dedupe.result,
        outputs: { deduped: dedupe.deduped ?? "" },
      },
    },
  });
}
/** The `tier` operand moved from inside the pull-request-guarded group to the top level of the condition. */
const TIER_IN_GROUP = " && needs.pr-scope.outputs.tier != 'draft'";
const liftTier = (c: string): string =>
  c
    .replace(TIER_IN_GROUP, "")
    .replace(
      ") && (needs.push-dedupe",
      `) && needs.pr-scope.outputs.tier != 'draft' && (needs.push-dedupe`,
    );
const mismatches = (cond: string): Row[] =>
  ROWS.filter((r) => runs(cond, r) !== (r.expected === "run"));

describe("windows condition truth table", () => {
  it("has 154 rows: the 28 tier-less ones, five tiers over 24 combinations, and six empty-tier rows", () => {
    assert.equal(ROWS.length, 154);
    assert.equal(ROWS.filter((r) => r.tier === undefined).length, 28);
    for (const tier of ["draft", "ready", "queue", "push", "full"])
      assert.equal(ROWS.filter((r) => r.tier === tier).length, 24, tier);
    assert.equal(ROWS.filter((r) => r.tier === "").length, 6);
    assert.equal(ROWS.filter((r) => r.event === "merge_group").length, 36);
    assert.ok(ROWS.filter((r) => r.event === "merge_group").every((r) => r.expected === "run"));
  });
  it("the skipping rows are the pull_request/success rows with output true or tier draft, and the dedupe row", () => {
    const skips = ROWS.filter((r) => r.expected === "skip");
    const byRule = ROWS.filter(
      (r) =>
        r.event === "pull_request" &&
        r.result === "success" &&
        (r.output === "true" || r.tier === "draft"),
    );
    const dedupe = skips.filter((r) => r.dedupe !== undefined);
    assert.deepEqual(dedupe, [
      {
        event: "push",
        result: "success",
        output: null,
        dedupe: { result: "success", deduped: "true" },
        expected: "skip",
      },
    ]);
    assert.deepEqual(
      skips.filter((r) => r.dedupe === undefined),
      byRule,
    );
    assert.equal(
      byRule.length,
      1 + 3 + 4 + 1,
      "tier-less true, draft x3, other tiers with true x4, empty x1",
    );
  });
  it("every row with failure, with another tier, or with no tier runs when spec-only is not true", () => {
    const notTrue = ROWS.filter((r) => r.output !== "true" && r.dedupe === undefined);
    for (const r of notTrue)
      assert.equal(
        r.expected,
        r.event === "pull_request" && r.result === "success" && r.tier === "draft" ? "skip" : "run",
        JSON.stringify(r),
      );
    for (const r of ROWS.filter((x) => x.result === "failure"))
      assert.equal(r.expected, "run", JSON.stringify(r));
    for (const r of ROWS.filter((x) => x.event !== "pull_request" && x.expected === "skip"))
      assert.deepEqual([r.event, r.dedupe], ["push", { result: "success", deduped: "true" }]);
    assert.ok(
      ROWS.some(
        (r) =>
          r.event === "pull_request" &&
          r.result === "failure" &&
          r.tier === "draft" &&
          r.output === "false" &&
          r.expected === "run",
      ),
      "a failed pr-scope with tier draft runs Windows (fail-open)",
    );
    assert.ok(
      ROWS.some(
        (r) =>
          r.event === "pull_request" &&
          r.result === "failure" &&
          r.output === "true" &&
          r.expected === "run",
      ),
    );
  });
  it("the condition read from build.yml matches every row", () => {
    assert.deepEqual(mismatches(COND), []);
  });
  const mutants: [string, (c: string) => string][] = [
    ["drop !cancelled()", (c) => c.replace("!cancelled() && ", "")],
    ["drop the result clause", (c) => c.replace("needs.pr-scope.result != 'success' || ", "")],
    ["!= to == on the output", (c) => c.replace("spec-only != 'true'", "spec-only == 'true'")],
    ["drop the event clause", (c) => c.replace("github.event_name != 'pull_request' || ", "")],
    ["change the 'true' literal", (c) => c.replace("!= 'true'", "!= 'yes'")],
    ["drop the tier operand", (c) => c.replace(" && needs.pr-scope.outputs.tier != 'draft'", "")],
    ["!= to == on the tier", (c) => c.replace("tier != 'draft'", "tier == 'draft'")],
    ["change the 'draft' literal", (c) => c.replace("tier != 'draft'", "tier != 'ready'")],
    [
      "|| instead of && between spec-only and tier",
      (c) =>
        c.replace("'true' && needs.pr-scope.outputs.tier", "'true' || needs.pr-scope.outputs.tier"),
    ],
    ["tier operand lifted out of the pull-request group", (c) => liftTier(c)],
    [
      "drop the dedupe result clause",
      (c) => c.replace("needs.push-dedupe.result != 'success' || ", ""),
    ],
    [
      "!= to == on the dedupe output",
      (c) =>
        c.replace("push-dedupe.outputs.deduped != 'true'", "push-dedupe.outputs.deduped == 'true'"),
    ],
  ];
  for (const [name, mutate] of mutants)
    it(`mutation: ${name} mismatches at least one row`, () => {
      const m = mutate(COND);
      assert.notEqual(m, COND, "the mutation must apply");
      assert.ok(mismatches(m).length > 0);
    });
});

describe("the tier operand sits inside the pull-request-guarded group (spec 0287 R23)", () => {
  // The state of a push for the offline check of spec 0309 R6(c): push-dedupe is known (fail-open), pr-scope is not.
  const PUSH_STATE = {
    ...pushContext("main"),
    needs: { "push-dedupe": { result: "success", outputs: { deduped: "false" } } },
  };
  it("the condition read from build.yml is true on a push whatever pr-scope holds", () => {
    assert.equal(evalJobIf(COND, PUSH_STATE), true);
    assert.equal(
      evalJobIf(COND, { ...PUSH_STATE, ref: "refs/heads/release/1.0", ref_name: "release/1.0" }),
      true,
    );
  });
  it("the operand is textually between the pull-request guard and the closing of its group", () => {
    assert.match(
      COND,
      /github\.event_name != 'pull_request' \|\| needs\.pr-scope\.result != 'success' \|\| \(needs\.pr-scope\.outputs\.spec-only != 'true' && needs\.pr-scope\.outputs\.tier != 'draft'\)\)/,
    );
    assert.equal(COND.match(/outputs\.tier/g)?.length, 1);
  });
  it("mutation: the operand lifted to the top level makes the push evaluation fail (unknown without the group)", () => {
    const lifted = liftTier(COND);
    assert.notEqual(lifted, COND);
    assert.throws(() => evalJobIf(lifted, PUSH_STATE), /unsupported/);
  });
});

// ------------------------------------------------------------------------------ spec 0287 R36: the successors

interface SuccessorRow {
  event: string;
  tier: string;
  cancelled: boolean;
  expected: "run" | "skip";
}
const SUCCESSOR_ROWS = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "fixtures", "ci-windows-successor-condition.json"),
    "utf8",
  ),
) as SuccessorRow[];
const windowsDoc = yaml.load(
  fs.readFileSync(path.join(REPO, ".github", "workflows", "_ci-windows.yml"), "utf8"),
) as {
  on: { workflow_call: { inputs?: Record<string, Record<string, unknown>> } };
  jobs: Record<string, Record<string, unknown>>;
};
const SUCCESSORS = [
  "windows-crewrig-launcher",
  "windows-crewrig-launcher-b",
  "windows-crewrig-launcher-c",
  "windows-crewrig-author",
  "windows-crewrig-extension",
];
const HEADS = [
  "windows-history-import",
  "windows-services",
  "windows-build",
  "windows-governance",
  "windows-tooling",
];
const successorRuns = (cond: string, row: SuccessorRow): boolean =>
  evalJobIf(cond, {
    ...pushContext("main"),
    event_name: row.event,
    cancelled: row.cancelled,
    inputs: { tier: row.tier },
  });
const successorMismatches = (cond: string): SuccessorRow[] =>
  SUCCESSOR_ROWS.filter((r) => successorRuns(cond, r) !== (r.expected === "run"));

describe("the successor condition truth table (spec 0287 R36 (b))", () => {
  it("has 48 rows: 4 events x 6 tiers (empty included) x cancelled true and false", () => {
    assert.equal(SUCCESSOR_ROWS.length, 48);
    for (const e of ["pull_request", "merge_group", "push", "workflow_dispatch"])
      assert.equal(SUCCESSOR_ROWS.filter((r) => r.event === e).length, 12, e);
    for (const t of ["draft", "ready", "queue", "push", "full", ""])
      assert.equal(SUCCESSOR_ROWS.filter((r) => r.tier === t).length, 8, t);
  });
  it("the only skipping rows are every cancelled row and pull_request with ready", () => {
    for (const r of SUCCESSOR_ROWS)
      assert.equal(
        r.expected === "skip",
        r.cancelled || (r.event === "pull_request" && r.tier === "ready"),
        JSON.stringify(r),
      );
    assert.ok(
      SUCCESSOR_ROWS.some(
        (r) =>
          r.event !== "pull_request" && r.tier === "ready" && !r.cancelled && r.expected === "run",
      ),
      "a ready tier on another event runs",
    );
  });
  for (const id of SUCCESSORS) {
    const cond = String(windowsDoc.jobs[id]?.["if"]);
    it(`${id}: the condition read from _ci-windows.yml matches every row`, () => {
      assert.match(cond, /inputs\.tier/);
      assert.deepEqual(successorMismatches(cond), []);
    });
    it(`${id}: keeps !cancelled(), the pull-request guard and the tier operand, and no other operand`, () => {
      assert.match(cond, /^\$\{\{ !cancelled\(\) && /);
      assert.match(cond, /github\.event_name != 'pull_request' \|\| inputs\.tier != 'ready'/);
      assert.doesNotMatch(
        cond.replace(/needs\.|github\.event_name|inputs\.tier/g, ""),
        /needs|result|outputs/,
      );
    });
    it(`${id}: is true on a push whatever the input holds (spec 0309 R6(c); the real-tree check is in ci-push-unfiltered.test.ts)`, () => {
      assert.equal(evalJobIf(cond, pushContext("main")), true);
      assert.equal(evalJobIf(cond, pushContext("release/1.0")), true);
    });
  }
  const mutants: [string, (c: string) => string][] = [
    [
      "the pull-request guard removed",
      (c) => c.replace("github.event_name != 'pull_request' || ", ""),
    ],
    ["the tier operand removed", (c) => c.replace(" || inputs.tier != 'ready'", "")],
    ["!cancelled() removed", (c) => c.replace("!cancelled() && ", "")],
    ["!= to == on the tier", (c) => c.replace("tier != 'ready'", "tier == 'ready'")],
    ["ready to draft", (c) => c.replace("'ready'", "'draft'")],
    ["event guard inverted", (c) => c.replace("!= 'pull_request'", "== 'pull_request'")],
  ];
  for (const [name, mutate] of mutants)
    it(`mutation: ${name} mismatches a row, or fails the push evaluation`, () => {
      const base = String(windowsDoc.jobs["windows-crewrig-launcher"]?.["if"]);
      const m = mutate(base);
      assert.notEqual(m, base, "the mutation must apply");
      let bad = false;
      try {
        bad = successorMismatches(m).length > 0 || evalJobIf(m, pushContext("main")) !== true;
      } catch {
        bad = true;
      }
      assert.ok(bad);
    });
  it("mutation: the guard removed is a finding of the push check (inputs.* unknown on a push)", () => {
    const base = String(windowsDoc.jobs["windows-crewrig-launcher"]?.["if"]);
    assert.throws(
      () =>
        evalJobIf(base.replace("github.event_name != 'pull_request' || ", ""), pushContext("main")),
      /inputs\.\* value is unknown/,
    );
  });
});

describe("the tier wiring of _ci-windows.yml and build.yml (spec 0287 R1, R36)", () => {
  it("declares on.workflow_call.inputs.tier, a string defaulting to full", () => {
    const tier = windowsDoc.on.workflow_call.inputs?.["tier"];
    assert.equal(tier?.["type"], "string");
    assert.equal(tier?.["default"], "full");
  });
  // Spec 0287 R28 (issue #2475): the lane heads and the two single jobs read the tier only inside the pull-request
  // group of their selection predicate, so a push or a ready run is never narrowed by the tier.
  it("the lane heads and the two single jobs read inputs.tier only in the pull-request group of their predicate", () => {
    const group =
      "github.event_name != 'pull_request' || inputs.tier != 'ready' || inputs.selected == '' || inputs.selected == 'all'";
    for (const id of [...HEADS, "windows-service-task"]) {
      assert.ok(windowsDoc.jobs[id], id);
      assert.ok(String(windowsDoc.jobs[id]?.["if"] ?? "").includes(group), id);
    }
  });
  it("the five successors and the selected jobs are the only readers of inputs.tier in the file's jobs", () => {
    const readers = Object.entries(windowsDoc.jobs)
      .filter(([, j]) => JSON.stringify(j).includes("inputs.tier"))
      .map(([id]) => id);
    assert.deepEqual(readers.sort(), [...SUCCESSORS, ...HEADS, "windows-service-task"].sort());
  });
  it("the windows caller passes with: tier from pr-scope and no other caller passes tier", () => {
    const callers = Object.entries(buildDoc.jobs).filter(([, j]) => typeof j["uses"] === "string");
    assert.equal(callers.length, 6);
    for (const [id, job] of callers) {
      const withs = (job["with"] ?? {}) as Record<string, unknown>;
      if (id === "windows") assert.equal(withs["tier"], "${{ needs.pr-scope.outputs.tier }}");
      else assert.ok(!("tier" in withs), id);
    }
  });
});
