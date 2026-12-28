// Spec 0287 R9, R38, R39 and R40 (issue #2492): the reuse operand and the wiring of the lookup in build.yml.
// test-select: scans .github/workflows/build.yml, .github/workflows/_ci-*.yml, .github/actions/**, scripts/*, scripts/e2e/**, scripts/lib/**
// (a) R39 (a): a hand-written truth table (fixtures/ci-draft-reuse-condition.json, rows) and the generated product
// event x pr-scope result x tier x reuse x cancelled() over the four `if:` texts read from the committed build.yml, the
// single skipping row being pull_request, success, ready, true, not cancelled; with mutants that each change a row.
// Spec 0329 R39 (issue #2639): the two delta callers, their `with.selected` over the same product, the jobs that start
// in their callees under the delta selection, and the agreement of build.yml, the callees and REUSE_DELTA.
// (b) R40 items 12 and 14, which no decide() case can pin: the tier guard of the lookup step and the rows of the table.
// (c) The step wiring of pr-scope (R38): `if:`, continue-on-error, timeout-minutes, values only through `env:`, the
// token on the lookup step alone, the permissions and the outputs, and the informational step `ci-draft-reused` of spec
// 0329 R39; with mutants. (d) checkJobConditions of spec 0309
// R6(c) reports nothing, and reports an unguarded mutant. (e) The draft-flag guard of R9 and R38: no job, step or script
// that a reused job can reach reads the draft flag unless a committed row (the `readers` of the fixture, keyed by file,
// pattern and place, never by line number) maps it to the delta or to a reason; a `delta` row in a workflow is valid
// only if its job starts under the delta selection; one mutant per pattern fails it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { load } from "js-yaml";

import { REUSE_DELTA } from "../ci-result.ts";
import { readReference } from "../lib/ci-parity/reference-read.ts";
import { checkJobConditions, show } from "../lib/ci-push/evaluate.ts";
import type { PushInputs } from "../lib/ci-push/evaluate.ts";
import { evalJobIf, pushContext } from "../lib/ci-push/gha-if.ts";
import { loadTaskfileTree } from "../lib/taskfile-tree.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

type Obj = Record<string, unknown>;
const REPO = path.resolve(import.meta.dirname, "..", "..");
const BUILD = ".github/workflows/build.yml";
const BUILD_TEXT = fs.readFileSync(path.join(REPO, BUILD), "utf8");
const parseYaml = (text: string): unknown => load(text.replace(/!reference\s*\[/g, "["));

interface Row {
  name: string;
  event: string;
  scope: string;
  tier: string;
  reuse: string;
  cancelled: boolean;
  run: boolean;
  item?: number;
}
interface ReaderRow {
  file: string;
  pattern: string;
  job?: string;
  step?: string;
  site?: string;
  category: string;
  reason: string;
}
const FIXTURE = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "fixtures", "ci-draft-reuse-condition.json"),
    "utf8",
  ),
) as { rows: Row[]; readers: ReaderRow[] };
const ROWS = FIXTURE.rows;

const jobsOf = (text: string): Record<string, Obj> =>
  (yaml.load(text) as { jobs: Record<string, Obj> }).jobs;
const norm = (v: unknown): string => String(v).replace(/\s+/g, " ").trim();
/** The six jobs whose work the reuse output changes. */
const REUSED = ["ratchet", "lint-typescript", "modules", "governance", "extensions", "integration"];
/** The four that the reuse operand skips (spec 0329 R39), and the two that run the delta instead. */
const SKIPPED = ["ratchet", "lint-typescript", "modules", "extensions"];
const DELTA_CALLERS = ["governance", "integration"];
const CONDS = Object.fromEntries(REUSED.map((j) => [j, String(jobsOf(BUILD_TEXT)[j]?.["if"])]));
/** The delta of spec 0329 R39 as the selection that reduces a caller to it. */
const DELTA_SELECTED = ",lint-specs,check-spec-id-reserved,skill-evals-attestation,";
/** The reuse operand of R39, character for character. */
const REUSE_OPERAND =
  "(github.event_name != 'pull_request' || needs.pr-scope.result != 'success' || needs.pr-scope.outputs.tier != 'ready' || needs.pr-scope.outputs.reuse != 'true')";

/** Whether a job runs under `row`: gate succeeded, the selection output is empty (the fail-open value), so the R28 predicate is true. */
function runs(
  cond: string,
  row: Pick<Row, "event" | "scope" | "tier" | "reuse" | "cancelled">,
): boolean {
  return evalJobIf(cond, {
    ...pushContext("main"),
    event_name: row.event,
    cancelled: row.cancelled,
    needs: {
      gate: { result: "success" },
      "pr-scope": {
        result: row.scope,
        outputs: { tier: row.tier, reuse: row.reuse, selected: "" },
      },
    },
  });
}

// ---- (a) R39 (a): the truth tables ----

const EVENTS = ["pull_request", "push", "merge_group", "workflow_dispatch"];
const SCOPES = ["success", "failure", "cancelled"];
const TIERS = ["draft", "ready", "queue", "push", "full", ""];
const REUSES = ["true", "false", ""];
/** The product of the five dimensions, generated, never typed: 4 x 3 x 6 x 3 x 2 = 432 rows. */
const PRODUCT = EVENTS.flatMap((event) =>
  SCOPES.flatMap((scope) =>
    TIERS.flatMap((tier) =>
      REUSES.flatMap((reuse) =>
        [false, true].map((cancelled) => ({ event, scope, tier, reuse, cancelled })),
      ),
    ),
  ),
);
/** R39: the reuse operand skips exactly on pull_request, success, ready, true; `!cancelled()` skips a cancelled run. */
const expectRun = (r: (typeof PRODUCT)[number]): boolean =>
  !r.cancelled &&
  !(
    r.event === "pull_request" &&
    r.scope === "success" &&
    r.tier === "ready" &&
    r.reuse === "true"
  );
const mismatches = (cond: string): string[] =>
  PRODUCT.filter((r) => runs(cond, r) !== expectRun(r)).map((r) => JSON.stringify(r));

describe("R39 (a): the hand-written truth table of the reuse operand (fixture rows)", () => {
  it("holds the single skipping row, the rows of R40 items 12 and 14, and every event", () => {
    const names = ROWS.map((r) => r.name);
    assert.equal(new Set(names).size, names.length, "row names are unique");
    const skips = ROWS.filter((r) => !r.run && !r.cancelled);
    assert.equal(skips.length, 1);
    assert.deepEqual(
      [skips[0]?.event, skips[0]?.scope, skips[0]?.tier, skips[0]?.reuse],
      ["pull_request", "success", "ready", "true"],
    );
    for (const tier of ["draft", "queue", "push", "full", ""])
      assert.ok(
        ROWS.some((r) => r.item === 12 && r.tier === tier),
        `item 12, tier ${tier}`,
      );
    for (const scope of ["failure", "cancelled"])
      assert.ok(
        ROWS.some((r) => r.item === 14 && r.scope === scope),
        `item 14, ${scope}`,
      );
    for (const event of EVENTS)
      assert.ok(
        ROWS.some((r) => r.event === event),
        event,
      );
  });
  for (const job of SKIPPED)
    it(`${job}: the \`if:\` of the committed build.yml gives the expected run or skip on every hand-written row`, () => {
      const wrong = ROWS.filter((r) => runs(CONDS[job] ?? "", r) !== r.run).map((r) => r.name);
      assert.deepEqual(wrong, []);
    });
});

describe("R39 (a): the generated product over the four `if:` texts of build.yml", () => {
  it("is 432 rows with exactly one skipping row that is not cancelled", () => {
    assert.equal(PRODUCT.length, 4 * 3 * 6 * 3 * 2);
    const skipping = PRODUCT.filter((r) => !r.cancelled && !expectRun(r));
    assert.deepEqual(skipping, [
      { event: "pull_request", scope: "success", tier: "ready", reuse: "true", cancelled: false },
    ]);
    assert.equal(
      PRODUCT.filter((r) => r.cancelled).every((r) => !expectRun(r)),
      true,
    );
  });
  it("the four texts are the ones named by R39 and each carries the reuse operand once, after !cancelled()", () => {
    for (const job of SKIPPED) {
      const cond = norm(CONDS[job]);
      assert.ok(cond.startsWith("${{ !cancelled() && "), job);
      assert.equal(cond.split(REUSE_OPERAND).length - 1, 1, `${job}: one reuse operand`);
      assert.ok(cond.endsWith(`${REUSE_OPERAND} }}`), `${job}: the operand is the last one`);
    }
  });
  for (const job of SKIPPED)
    it(`${job}: ${PRODUCT.length} rows, one skipping, give the run or skip the spec states`, () => {
      assert.deepEqual(mismatches(CONDS[job] ?? ""), []);
    });
  it("gate and windows carry no reuse operand: their condition does not move with the reuse output", () => {
    const jobs = jobsOf(BUILD_TEXT);
    for (const job of ["gate", "windows"]) {
      const cond = String(jobs[job]?.["if"]);
      assert.ok(!cond.includes("outputs.reuse"), job);
      for (const r of PRODUCT.filter((x) => x.reuse === "true")) {
        const ctx = (reuse: string) =>
          evalJobIf(cond, {
            ...pushContext("main"),
            event_name: r.event,
            cancelled: r.cancelled,
            needs: {
              "push-dedupe": { result: "skipped", outputs: {} },
              "pr-scope": {
                result: r.scope,
                outputs: { tier: r.tier, reuse, "spec-only": "false", selected: "" },
              },
            },
          });
        assert.equal(ctx("true"), ctx("false"), `${job} ${JSON.stringify(r)}`);
      }
    }
  });

  const WHOLE_TEXT = ["the operand dropped", "!cancelled() dropped"];
  const mutants: [string, (c: string) => string][] = [
    ["the operand dropped", (c) => c.replace(` && ${REUSE_OPERAND}`, "")],
    ["!cancelled() dropped", (c) => c.replace("!cancelled() && ", "")],
    [
      "the event guard moved out of the operand",
      (c) =>
        c.replace(
          "(github.event_name != 'pull_request' || needs.pr-scope.result",
          "(needs.pr-scope.result",
        ),
    ],
    ["the result clause dropped", (c) => c.replace("needs.pr-scope.result != 'success' || ", "")],
    [
      "!= to == on the result",
      (c) => c.replace("needs.pr-scope.result != 'success'", "needs.pr-scope.result == 'success'"),
    ],
    [
      "!= to == on the tier",
      (c) => c.replace("outputs.tier != 'ready'", "outputs.tier == 'ready'"),
    ],
    [
      "!= to == on the reuse",
      (c) => c.replace("outputs.reuse != 'true'", "outputs.reuse == 'true'"),
    ],
    [
      "the ready literal changed to draft",
      (c) => c.replace("outputs.tier != 'ready'", "outputs.tier != 'draft'"),
    ],
    [
      "the true literal changed",
      (c) => c.replace("outputs.reuse != 'true'", "outputs.reuse != 'yes'"),
    ],
    ["the tier clause dropped", (c) => c.replace("needs.pr-scope.outputs.tier != 'ready' || ", "")],
    [
      "the reuse clause dropped",
      (c) => c.replace(" || needs.pr-scope.outputs.reuse != 'true'", ""),
    ],
    [
      "|| to && between the clauses",
      (c) =>
        c.replace(
          "'success' || needs.pr-scope.outputs.tier",
          "'success' && needs.pr-scope.outputs.tier",
        ),
    ],
    [
      "the success literal changed",
      (c) =>
        c.replace(
          "result != 'success' || needs.pr-scope.outputs.tier",
          "result != 'failure' || needs.pr-scope.outputs.tier",
        ),
    ],
  ];
  for (const job of SKIPPED)
    for (const [name, mutate] of mutants)
      it(`mutation of ${job}: ${name} mismatches at least one row`, () => {
        const cond = CONDS[job] ?? "";
        // The edits of the operand apply inside the operand only: ratchet and lint-typescript carry the same tokens in
        // their R28 predicate, which a bare replace would reach first.
        const m = WHOLE_TEXT.includes(name)
          ? mutate(cond)
          : cond.replace(REUSE_OPERAND, mutate(REUSE_OPERAND));
        assert.notEqual(m, cond, "the mutation must apply");
        assert.ok(mismatches(m).length > 0);
      });
});

// ---- spec 0329 R39 (issue #2639): the delta callers, the reduced selection and the agreement ----

const GATE_SELECTED = ",gate-picked,";
const calleeOf = (caller: string): string => `.github/workflows/_ci-${caller}.yml`;
const readRepo = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8");
function withSelected(caller: string, text: string = BUILD_TEXT): string {
  return norm((jobsOf(text)[caller]?.["with"] as Obj | undefined)?.["selected"]);
}
/** The one accepted form of the delta `with.selected`: `<condition> && '<list>' || needs.gate.outputs.selected`. */
const SELECTION_FORM = /^\$\{\{ (.+) && '([a-z0-9,-]+)' \|\| needs\.gate\.outputs\.selected \}\}$/;
/**
 * The value of a delta `with.selected` under `row`. The closed evaluator answers a boolean only (the push check of spec
 * 0309 R6(c) uses it), so the whole text is matched here, the condition is evaluated and the branch picked from it.
 */
function selectionOf(text: string, row: Pick<Row, "event" | "scope" | "tier" | "reuse">): string {
  const m = SELECTION_FORM.exec(text);
  assert.ok(m !== null, `an accepted with.selected, got ${text}`);
  const condition = m[1] ?? "";
  assert.ok(!condition.includes("||"), "the condition is a conjunction");
  return evalJobIf(`\${{ ${condition} }}`, {
    ...pushContext("main"),
    event_name: row.event,
    needs: { "pr-scope": { result: row.scope, outputs: { tier: row.tier, reuse: row.reuse } } },
  })
    ? (m[2] ?? "")
    : GATE_SELECTED;
}
const isReused = (r: Pick<Row, "event" | "scope" | "tier" | "reuse">): boolean =>
  r.event === "pull_request" && r.scope === "success" && r.tier === "ready" && r.reuse === "true";
const selectionMismatches = (text: string): string[] =>
  PRODUCT.filter(
    (r) => selectionOf(text, r) !== (isReused(r) ? DELTA_SELECTED : GATE_SELECTED),
  ).map((r) => JSON.stringify(r));

describe("R39 (a): the two delta callers over the generated product", () => {
  const DELTA_IF = "${{ !cancelled() && needs.gate.result == 'success' }}";
  for (const job of DELTA_CALLERS) {
    it(`${job}: runs on every row that is not cancelled, without a reuse operand`, () => {
      assert.equal(norm(CONDS[job]), DELTA_IF);
      for (const r of PRODUCT)
        assert.equal(runs(CONDS[job] ?? "", r), !r.cancelled, JSON.stringify(r));
    });
    it(`${job}: does not run when gate did not succeed`, () => {
      for (const result of ["failure", "cancelled", "skipped"])
        assert.equal(
          evalJobIf(CONDS[job], {
            ...pushContext("main"),
            event_name: "pull_request",
            needs: { gate: { result } },
          }),
          false,
          result,
        );
    });
    it(`${job}: with.selected is the delta exactly on pull_request, success, ready, true`, () => {
      assert.deepEqual(selectionMismatches(withSelected(job)), []);
    });
    const mutants: [string, string, string][] = [
      ["the event clause dropped", "github.event_name == 'pull_request' && ", ""],
      ["the result clause dropped", "needs.pr-scope.result == 'success' && ", ""],
      ["the tier clause dropped", "needs.pr-scope.outputs.tier == 'ready' && ", ""],
      ["the reuse clause reading false", "outputs.reuse == 'true'", "outputs.reuse == 'false'"],
      ["the tier literal changed", "outputs.tier == 'ready'", "outputs.tier == 'draft'"],
    ];
    for (const [name, from, to] of mutants)
      it(`mutation of ${job} with.selected: ${name} mismatches at least one row`, () => {
        const text = withSelected(job);
        const mutated = text.replace(from, to);
        assert.notEqual(mutated, text, "the mutation must apply");
        assert.ok(selectionMismatches(mutated).length > 0);
      });
  }
  // GitHub compares without case, so the workflow reduces where ci-result sees no reuse: the closed rule of the script
  // refuses that run (ci-result.test.ts).
  it("a reuse output of TRUE also reduces the selection, which ci-result must therefore refuse", () => {
    for (const job of DELTA_CALLERS)
      assert.equal(
        selectionOf(withSelected(job), {
          event: "pull_request",
          scope: "success",
          tier: "ready",
          reuse: "TRUE",
        }),
        DELTA_SELECTED,
      );
  });
});

const jobNeeds = (job: Obj | undefined): string[] => [job?.["needs"] ?? []].flat().map(String);
/** Every job `key` needs, directly or through another one. */
function ancestorsOf(jobs: Record<string, Obj>, key: string): string[] {
  const seen = new Set<string>();
  const visit = (k: string): void => {
    for (const n of jobNeeds(jobs[k]))
      if (!seen.has(n)) {
        seen.add(n);
        visit(n);
      }
  };
  visit(key);
  return [...seen].sort();
}
/**
 * The jobs of a callee that start on a pull request under `selected`. A job succeeds or is skipped. `success()` is false
 * behind a skipped job anywhere up the needs chain, and a condition without a status function gets it implicitly.
 */
function startedJobs(jobs: Record<string, Obj>, selected: string = DELTA_SELECTED): string[] {
  const memo = new Map<string, boolean>();
  const starts = (key: string): boolean => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    const success = ancestorsOf(jobs, key).every(starts);
    const condition = jobs[key]?.["if"];
    const result =
      condition === undefined
        ? success
        : evalJobIf(condition, {
            ...pushContext("main"),
            event_name: "pull_request",
            inputs: { selected },
            success,
          });
    memo.set(key, result);
    return result;
  };
  return Object.keys(jobs).filter(starts).sort();
}

describe("R39: under the delta selection exactly the delta jobs start in the two callees", () => {
  const governance = jobsOf(readRepo(calleeOf("governance")));
  const integration = jobsOf(readRepo(calleeOf("integration")));
  it("starts governance / checks, governance / check-spec-id-reserved and integration / skill-evals-attestation", () => {
    assert.deepEqual(startedJobs(governance), ["check-spec-id-reserved", "checks"]);
    assert.deepEqual(startedJobs(integration), ["skill-evals-attestation"]);
  });
  const behind: [string, Record<string, Obj>, string, string[]][] = [
    ["checks", governance, "checks", []],
    [
      "check-spec-id-reserved",
      governance,
      "check-spec-id-reserved",
      ["docs-and-provisioning", "frontmatter", "repo-checks", "taskfile-commands", "taskfile-tree"],
    ],
    [
      "skill-evals-attestation",
      integration,
      "skill-evals-attestation",
      ["chroma-mcp", "golden-regen-setup"],
    ],
  ];
  for (const [name, jobs, key, ancestors] of behind)
    it(`${name} starts behind ${ancestors.length} skipped jobs: ${ancestors.join(", ") || "none"}`, () => {
      assert.deepEqual(ancestorsOf(jobs, key), ancestors);
      const started = startedJobs(jobs);
      for (const a of ancestors) assert.ok(!started.includes(a), `${a} is skipped`);
      assert.ok(started.includes(key), `${key} starts`);
    });
  for (const [name, jobs, key, ancestors] of behind)
    if (ancestors.length > 0)
      it(`mutation: ${name} without !cancelled() does not start behind its skipped jobs`, () => {
        const condition = String(jobs[key]?.["if"]);
        const mutated = condition.replace("!cancelled() && ", "");
        assert.notEqual(mutated, condition, "the mutation must apply");
        assert.ok(
          !startedJobs({ ...jobs, [key]: { ...jobs[key], if: mutated } }).includes(key),
          `${key} is skipped by the implicit success()`,
        );
      });
});

/** Throws unless build.yml, REUSE_DELTA and the two callees name the same delta (spec 0329 R39). */
function assertDeltaAgreement(build: string, callees: Record<string, string>): void {
  assert.deepEqual(Object.keys(REUSE_DELTA).sort(), DELTA_CALLERS, "REUSE_DELTA: the callers");
  for (const caller of DELTA_CALLERS) {
    const m = SELECTION_FORM.exec(withSelected(caller, build));
    assert.equal(m?.[2], DELTA_SELECTED, `${caller}: the literal of with.selected`);
    const delta = [...(REUSE_DELTA[caller] ?? [])].sort();
    const doc = yaml.load(callees[caller] ?? "") as {
      on: { workflow_call?: { outputs?: Record<string, Obj> } };
      jobs: Record<string, Obj>;
    };
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(doc.on.workflow_call?.outputs ?? {}).map(([k, v]) => [k, v["value"]]),
      ),
      Object.fromEntries(delta.map((job) => [job, `\${{ jobs.${job}.result }}`])),
      `${caller}: the exported results`,
    );
    for (const job of delta) assert.ok(doc.jobs[job] !== undefined, `${caller}: job ${job}`);
    assert.deepEqual(startedJobs(doc.jobs), delta, `${caller}: the jobs that start`);
  }
  const checks = jobsOf(callees["governance"] ?? "")["checks"] as Obj;
  assert.ok(!("if" in checks), "checks: no if:");
  const lint = (checks["steps"] as Obj[]).filter((s) => s["id"] === "lint-specs");
  assert.equal(lint.length, 1, "lint-specs is a step of checks");
  assert.equal(lint[0]?.["if"], "${{ !cancelled() }}", "lint-specs: no other condition");
}

describe("R39: build.yml, REUSE_DELTA and the callees agree on the delta", () => {
  const callees = Object.fromEntries(DELTA_CALLERS.map((c) => [c, readRepo(calleeOf(c))]));
  it("holds on the committed tree", () => {
    assert.doesNotThrow(() => assertDeltaAgreement(BUILD_TEXT, callees));
  });
  for (const caller of DELTA_CALLERS)
    it(`mutation: the literal changed in ${caller} alone fails`, () => {
      const lines = BUILD_TEXT.split("\n");
      const value = String((jobsOf(BUILD_TEXT)[caller]?.["with"] as Obj)["selected"]);
      const at = lines.indexOf(`      selected: ${value}`, lines.indexOf(`  ${caller}:`));
      assert.ok(at > 0);
      lines[at] = (lines[at] ?? "").replace(",check-spec-id-reserved,", ",");
      assert.throws(
        () => assertDeltaAgreement(lines.join("\n"), callees),
        new RegExp(`${caller}: the literal`),
      );
    });
  const edits: [string, string, (t: string) => string, RegExp][] = [
    [
      "an export removed from governance",
      "governance",
      (t) => t.replace(/\n {6}check-spec-id-reserved: \{value:[^\n]*/, ""),
      /governance: the exported results/,
    ],
    [
      "the export of integration reading another job",
      "integration",
      (t) => t.replace("jobs.skill-evals-attestation.result", "jobs.chroma-mcp.result"),
      /integration: the exported results/,
    ],
    [
      "a condition on lint-specs",
      "governance",
      (t) =>
        t.replace(
          '{name: lint-specs, id: lint-specs, if: "${{ !cancelled() }}"',
          '{name: lint-specs, id: lint-specs, if: "${{ !cancelled() && false }}"',
        ),
      /lint-specs: no other condition/,
    ],
    [
      "an if: on checks",
      "governance",
      (t) => t.replace("\n  checks:\n", "\n  checks:\n    if: ${{ !cancelled() }}\n"),
      /checks: no if:/,
    ],
  ];
  for (const [name, caller, edit, pattern] of edits)
    it(`mutation: ${name} fails`, () => {
      const text = callees[caller] ?? "";
      const mutated = edit(text);
      assert.notEqual(mutated, text, "the mutation must apply");
      assert.throws(
        () => assertDeltaAgreement(BUILD_TEXT, { ...callees, [caller]: mutated }),
        pattern,
      );
    });
});

// ---- (b) R40 items 12 and 14 ----

describe("R40 items 12 and 14: the cases that decide() cannot pin", () => {
  const stepsOf = (text: string): Obj[] => (jobsOf(text)["pr-scope"]?.["steps"] as Obj[]) ?? [];
  const lookupOf = (text: string): Obj => stepsOf(text).find((s) => s["id"] === "reuse") as Obj;

  it("R40 item 12: the lookup step runs on a pull_request at tier ready only, and every other tier runs the four jobs in full", () => {
    assert.equal(
      norm(lookupOf(BUILD_TEXT)["if"]),
      "github.event_name == 'pull_request' && steps.scope.outputs.tier == 'ready'",
    );
    const rows = ROWS.filter((r) => r.item === 12);
    assert.ok(rows.length >= 7);
    for (const row of rows) {
      for (const job of SKIPPED)
        assert.equal(runs(CONDS[job] ?? "", row), true, `${job}: ${row.name}`);
      for (const job of DELTA_CALLERS) {
        assert.equal(runs(CONDS[job] ?? "", row), true, `${job}: ${row.name}`);
        assert.equal(selectionOf(withSelected(job), row), GATE_SELECTED, `${job}: ${row.name}`);
      }
    }
    // The tier operand of the step is the only tier it names: a draft, queue, push, full or empty tier runs nothing.
    for (const tier of ["draft", "queue", "push", "full", ""])
      assert.equal(
        evalLookupIf({ event: "pull_request", tier }),
        false,
        `the lookup step at tier '${tier}'`,
      );
    assert.equal(evalLookupIf({ event: "pull_request", tier: "ready" }), true);
    for (const event of ["push", "merge_group", "workflow_dispatch"])
      assert.equal(evalLookupIf({ event, tier: "ready" }), false, `the lookup step on ${event}`);
  });

  it("R40 item 14: pr-scope failed or cancelled: the lookup step does not run, and the six jobs run in full", () => {
    const text = BUILD_TEXT;
    const steps = stepsOf(text);
    const scope = steps.find((s) => s["id"] === "scope") as Obj;
    assert.ok(
      !("continue-on-error" in scope),
      "the scope step has no continue-on-error: its failure fails pr-scope",
    );
    const lookup = steps.find((s) => s["id"] === "reuse") as Obj;
    assert.ok(
      !/(always|failure|cancelled)\(\)/.test(String(lookup["if"])),
      "no status function: the implicit success() skips the step after a failed scope step",
    );
    assert.ok(steps.indexOf(lookup) > steps.indexOf(scope), "the lookup follows the scope step");
    for (const row of ROWS.filter((r) => r.item === 14)) {
      for (const job of REUSED)
        assert.equal(runs(CONDS[job] ?? "", row), true, `${job}: ${row.name}`);
      for (const job of DELTA_CALLERS)
        assert.equal(selectionOf(withSelected(job), row), GATE_SELECTED, `${job}: ${row.name}`);
    }
    for (const scopeResult of ["failure", "cancelled", "skipped"])
      for (const reuse of ["true", "false", ""])
        for (const job of REUSED)
          assert.equal(
            runs(CONDS[job] ?? "", {
              event: "pull_request",
              scope: scopeResult,
              tier: "ready",
              reuse,
              cancelled: false,
            }),
            true,
            `${job} ${scopeResult} ${reuse}`,
          );
  });
});

/** The `if:` of the lookup step as an expression over the event and the tier, through the closed evaluator. */
function evalLookupIf(v: { event: string; tier: string }): boolean {
  // The step `if:` reads `steps.scope.outputs.tier`, which the closed evaluator does not know: read it as a needs output.
  const cond = norm(
    (jobsOf(BUILD_TEXT)["pr-scope"]?.["steps"] as Obj[]).find((s) => s["id"] === "reuse")?.["if"],
  ).replace("steps.scope.outputs.tier", "needs.scope.outputs.tier");
  return evalJobIf(cond, {
    ...pushContext("main"),
    event_name: v.event,
    needs: { scope: { result: "success", outputs: { tier: v.tier } } },
  });
}

// ---- (c) the step wiring of pr-scope ----

const SCRIPT_RUN = "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts";
const DRAFT_IF = "github.event_name == 'pull_request' && steps.scope.outputs.tier == 'draft'";
const READY_IF = "github.event_name == 'pull_request' && steps.scope.outputs.tier == 'ready'";

/** Throws on the first violation of the wiring of R38 in a parsed build.yml. */
function assertStepWiring(doc: { jobs: Record<string, Obj> }): void {
  const job = doc.jobs["pr-scope"] as Obj;
  assert.deepEqual(
    job["permissions"],
    { contents: "read", actions: "read", checks: "read" },
    "pr-scope: permissions",
  );
  assert.deepEqual(
    job["outputs"],
    {
      "spec-only": "${{ steps.scope.outputs.spec-only }}",
      tier: "${{ steps.scope.outputs.tier }}",
      selected: "${{ steps.plan.outputs.selected }}",
      reuse: "${{ steps.reuse.outputs.reuse }}",
      "reuse-run-id": "${{ steps.reuse.outputs.reuse-run-id }}",
    },
    "pr-scope: outputs",
  );
  assert.ok(!("needs" in job) && !("if" in job), "pr-scope: no needs, no if");
  assert.ok(!("env" in job), "pr-scope: no job-level env");
  const steps = job["steps"] as Obj[];
  const evidence = steps.filter((s) => s["name"] === "ci-draft-evidence");
  const lookup = steps.filter((s) => s["id"] === "reuse");
  assert.equal(evidence.length, 1, "one ci-draft-evidence step");
  assert.equal(lookup.length, 1, "one reuse step");
  const [ev, lk] = [evidence[0] as Obj, lookup[0] as Obj];
  const at = (s: Obj): number => steps.indexOf(s);
  const idx = (id: string): number => steps.findIndex((s) => s["id"] === id);
  assert.ok(idx("plan") >= 0 && idx("scope") >= 0, "the plan and scope steps");
  assert.ok(at(ev) > idx("scope") && at(ev) > idx("plan"), "the evidence follows plan and scope");
  assert.ok(at(lk) > idx("scope") && at(lk) > idx("plan"), "the lookup follows plan and scope");
  assert.ok(
    !("continue-on-error" in (steps[idx("scope")] as Obj)),
    "the scope step has no continue-on-error (R24)",
  );

  assert.equal(norm(ev["if"]), DRAFT_IF, "evidence: if");
  assert.equal(norm(lk["if"]), READY_IF, "lookup: if");
  for (const [name, s] of [
    ["evidence", ev],
    ["lookup", lk],
  ] as const) {
    assert.equal(s["continue-on-error"], true, `${name}: continue-on-error`);
    assert.equal(s["timeout-minutes"], 1, `${name}: timeout-minutes`);
    assert.ok(!("uses" in s), `${name}: runs a script, not an action`);
  }
  assert.equal(ev["run"], `${SCRIPT_RUN} --evidence`, "evidence: run");
  assert.equal(lk["run"], SCRIPT_RUN, "lookup: run");
  assert.deepEqual(
    ev["env"],
    {
      HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
      SELECTED: "${{ steps.plan.outputs.selected }}",
    },
    "evidence: env",
  );
  assert.deepEqual(
    lk["env"],
    {
      GITHUB_TOKEN: "${{ github.token }}",
      HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
      SELECTED: "${{ steps.plan.outputs.selected }}",
      TIER: "${{ steps.scope.outputs.tier }}",
      PR_NUMBER: "${{ github.event.pull_request.number }}",
      BASE_REF: "${{ github.event.pull_request.base.ref }}",
    },
    "lookup: env",
  );
  // The checkout does not persist the job token, so the steps before the lookup hold no credential in .git/config.
  const checkout = steps[0] as Obj;
  assert.match(
    String(checkout["uses"]),
    /^actions\/checkout@[0-9a-f]{40}$/,
    "the first step is the checkout, pinned by a commit SHA",
  );
  assert.deepEqual(
    checkout["with"],
    { "fetch-depth": 2, "persist-credentials": false },
    "checkout: persist-credentials false, no token",
  );
  // PR_NUMBER and BASE_REF (and the token) are in the environment of the lookup step alone.
  for (const s of steps)
    if (s !== lk)
      for (const name of ["PR_NUMBER", "BASE_REF", "GITHUB_TOKEN"])
        assert.ok(
          !JSON.stringify(s["env"] ?? {}).includes(name),
          `${name} only on the lookup step`,
        );
  // Spec 0329 R39: the informational step marks a reused run for the jobs API, and nothing in build.yml reads it.
  const marks = steps.filter((s) => s["name"] === "ci-draft-reused");
  assert.equal(marks.length, 1, "one ci-draft-reused step");
  const mark = marks[0] as Obj;
  assert.ok(at(mark) > at(lk), "ci-draft-reused: follows the lookup");
  assert.equal(mark["if"], "steps.reuse.outputs.reuse == 'true'", "ci-draft-reused: if");
  assert.equal(mark["continue-on-error"], true, "ci-draft-reused: continue-on-error");
  assert.deepEqual(
    mark["env"],
    { REUSE_RUN_ID: "${{ steps.reuse.outputs.reuse-run-id }}" },
    "ci-draft-reused: env",
  );
  const run = String(mark["run"] ?? "");
  assert.ok(run.includes("${REUSE_RUN_ID}") && !run.includes("${{"), "ci-draft-reused: run");
  assert.ok(!("id" in mark), "ci-draft-reused: no id, so no step output or outcome is readable");
  // The parsed document drops comments: the one occurrence left is the name of the step.
  assert.equal(
    JSON.stringify(doc).split("ci-draft-reused").length - 1,
    1,
    "ci-draft-reused: read by no job, condition or output",
  );
  // Values reach the scripts through env only: no `run:` of the job interpolates an expression, and no secret appears.
  for (const s of steps)
    assert.ok(!String(s["run"] ?? "").includes("${{"), "no expression in a run:");
  const whole = JSON.stringify(job);
  assert.ok(!whole.includes("secrets."), "pr-scope: no secrets");
  assert.equal(whole.split("github.token").length - 1, 1, "the token is read once in pr-scope");
  assert.ok(JSON.stringify(lk).includes("github.token"), "and by the lookup step");
  assert.ok(
    !JSON.stringify(ev).includes("github.token") && !JSON.stringify(ev).includes("GITHUB_TOKEN"),
    "not by the evidence step",
  );
}
const docOf = (text: string): { jobs: Record<string, Obj> } =>
  yaml.load(text) as { jobs: Record<string, Obj> };

describe("the step wiring of pr-scope (R38, R9)", () => {
  it("the committed build.yml wires the evidence step and the lookup step as R38 states", () => {
    assert.doesNotThrow(() => assertStepWiring(docOf(BUILD_TEXT)));
  });
  it("the token is read by two jobs of build.yml only: the lookup step of pr-scope and push-dedupe", () => {
    const jobs = jobsOf(BUILD_TEXT);
    const holders = Object.keys(jobs).filter((k) =>
      JSON.stringify(jobs[k]).includes("github.token"),
    );
    assert.deepEqual(holders.sort(), ["pr-scope", "push-dedupe"]);
    assert.ok(!BUILD_TEXT.includes("secrets."));
  });
  it("no job but ratchet, lint-typescript and the four Linux callers reads the reuse output", () => {
    const jobs = jobsOf(BUILD_TEXT);
    const readers = Object.keys(jobs).filter((k) =>
      /needs\.pr-scope\.outputs\.reuse/.test(JSON.stringify(jobs[k])),
    );
    assert.deepEqual(readers.sort(), [...REUSED].sort());
  });
  const edits: [string, (t: string) => string, RegExp][] = [
    [
      "the lookup step without its tier guard",
      (t) => t.replace(` && steps.scope.outputs.tier == 'ready'`, ""),
      /lookup: if/,
    ],
    [
      "the lookup step guarded by the draft tier",
      (t) =>
        t.replace("steps.scope.outputs.tier == 'ready'", "steps.scope.outputs.tier == 'draft'"),
      /lookup: if/,
    ],
    [
      "the lookup step without its event guard",
      (t) =>
        t.replace(
          "github.event_name == 'pull_request' && steps.scope.outputs.tier == 'ready'",
          "steps.scope.outputs.tier == 'ready'",
        ),
      /lookup: if/,
    ],
    [
      "the lookup step forced by always()",
      (t) =>
        t.replace(
          "if: github.event_name == 'pull_request' && steps.scope.outputs.tier == 'ready'",
          "if: always() && github.event_name == 'pull_request' && steps.scope.outputs.tier == 'ready'",
        ),
      /lookup: if/,
    ],
    [
      "the evidence step without its tier guard",
      (t) => t.replace(` && steps.scope.outputs.tier == 'draft'`, ""),
      /evidence: if/,
    ],
    [
      "the evidence step guarded by the ready tier",
      (t) =>
        t.replace("steps.scope.outputs.tier == 'draft'", "steps.scope.outputs.tier == 'ready'"),
      /evidence: if/,
    ],
    [
      "continue-on-error removed from the lookup step",
      (t) =>
        t.replace(
          "        continue-on-error: true\n        timeout-minutes: 1\n        env:\n          GITHUB_TOKEN",
          "        timeout-minutes: 1\n        env:\n          GITHUB_TOKEN",
        ),
      /lookup: continue-on-error/,
    ],
    [
      "continue-on-error removed from the evidence step",
      (t) =>
        t.replace(
          "        continue-on-error: true\n        timeout-minutes: 1\n        env:\n          HEAD_SHA",
          "        timeout-minutes: 1\n        env:\n          HEAD_SHA",
        ),
      /evidence: continue-on-error/,
    ],
    [
      "the timeout removed from the lookup step",
      (t) =>
        t.replace(
          "        timeout-minutes: 1\n        env:\n          GITHUB_TOKEN",
          "        env:\n          GITHUB_TOKEN",
        ),
      /lookup: timeout-minutes/,
    ],
    [
      "the timeout of the lookup step raised",
      (t) =>
        t.replace(
          "        timeout-minutes: 1\n        env:\n          GITHUB_TOKEN",
          "        timeout-minutes: 30\n        env:\n          GITHUB_TOKEN",
        ),
      /lookup: timeout-minutes/,
    ],
    [
      "the timeout removed from the evidence step",
      (t) =>
        t.replace(
          "        timeout-minutes: 1\n        env:\n          HEAD_SHA",
          "        env:\n          HEAD_SHA",
        ),
      /evidence: timeout-minutes/,
    ],
    [
      "the token given to the evidence step",
      (t) =>
        t.replace(
          "        env:\n          HEAD_SHA: ${{ github.event.pull_request.head.sha }}\n          SELECTED: ${{ steps.plan.outputs.selected }}\n        run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts --evidence",
          "        env:\n          GITHUB_TOKEN: ${{ github.token }}\n          HEAD_SHA: ${{ github.event.pull_request.head.sha }}\n          SELECTED: ${{ steps.plan.outputs.selected }}\n        run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts --evidence",
        ),
      /evidence: env/,
    ],
    [
      "persist-credentials removed from the checkout",
      (t) => t.replace("          persist-credentials: false\n", ""),
      /checkout: persist-credentials false/,
    ],
    [
      "persist-credentials true on the checkout",
      (t) =>
        t.replace(
          "          persist-credentials: false\n",
          "          persist-credentials: true\n",
        ),
      /checkout: persist-credentials false/,
    ],
    [
      "a token given to the checkout",
      (t) =>
        t.replace(
          "          persist-credentials: false\n",
          "          persist-credentials: false\n          token: ${{ github.token }}\n",
        ),
      /checkout: persist-credentials false/,
    ],
    [
      "PR_NUMBER removed from the lookup step",
      (t) => t.replace("          PR_NUMBER: ${{ github.event.pull_request.number }}\n", ""),
      /lookup: env/,
    ],
    [
      "BASE_REF removed from the lookup step",
      (t) => t.replace("          BASE_REF: ${{ github.event.pull_request.base.ref }}\n", ""),
      /lookup: env/,
    ],
    [
      "BASE_REF read from the head ref",
      (t) =>
        t.replace(
          "BASE_REF: ${{ github.event.pull_request.base.ref }}",
          "BASE_REF: ${{ github.event.pull_request.head.ref }}",
        ),
      /lookup: env/,
    ],
    [
      "PR_NUMBER given to the evidence step",
      (t) =>
        t.replace(
          "          SELECTED: ${{ steps.plan.outputs.selected }}\n        run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts --evidence",
          "          SELECTED: ${{ steps.plan.outputs.selected }}\n          PR_NUMBER: ${{ github.event.pull_request.number }}\n        run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-draft-reuse.ts --evidence",
        ),
      /evidence: env/,
    ],
    [
      "BASE_REF given to the scope step",
      (t) =>
        t.replace(
          "          PR_DRAFT: ${{ github.event.pull_request.draft }}",
          "          PR_DRAFT: ${{ github.event.pull_request.draft }}\n          BASE_REF: ${{ github.event.pull_request.base.ref }}",
        ),
      /BASE_REF only on the lookup step/,
    ],
    [
      "the token given to another step of pr-scope",
      (t) =>
        t.replace(
          "          PR_DRAFT: ${{ github.event.pull_request.draft }}",
          "          PR_DRAFT: ${{ github.event.pull_request.draft }}\n          GITHUB_TOKEN: ${{ github.token }}",
        ),
      /GITHUB_TOKEN only on the lookup step|the token is read once/,
    ],
    [
      "a secret given to the lookup step",
      (t) =>
        t.replace(
          "GITHUB_TOKEN: ${{ github.token }}\n          HEAD_SHA",
          "GITHUB_TOKEN: ${{ secrets.GH_PAT }}\n          HEAD_SHA",
        ),
      /lookup: env|no secrets|the token is read once/,
    ],
    [
      "a value interpolated into the run line",
      (t) =>
        t.replace(
          "scripts/ci-draft-reuse.ts --evidence",
          "scripts/ci-draft-reuse.ts --evidence ${{ github.event.pull_request.head.ref }}",
        ),
      /evidence: run/,
    ],
    [
      "the lookup run with the evidence flag",
      (t) => t.replace(/(id: reuse[\s\S]*?scripts\/ci-draft-reuse\.ts)\n/, "$1 --evidence\n"),
      /lookup: run/,
    ],
    [
      "the evidence run without its flag",
      (t) => t.replace("scripts/ci-draft-reuse.ts --evidence", "scripts/ci-draft-reuse.ts"),
      /evidence: run/,
    ],
    [
      "the tier passed to the lookup by a literal",
      (t) => t.replace("TIER: ${{ steps.scope.outputs.tier }}", "TIER: ready"),
      /lookup: env/,
    ],
    [
      "the head SHA read from GITHUB_SHA",
      (t) =>
        t.replace(
          /HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/g,
          "HEAD_SHA: ${{ github.sha }}",
        ),
      /evidence: env/,
    ],
    [
      "continue-on-error on the scope step",
      (t) =>
        t.replace("      - id: scope\n", "      - id: scope\n        continue-on-error: true\n"),
      /scope step has no continue-on-error/,
    ],
    [
      "actions: write on pr-scope",
      (t) =>
        t.replace(
          "      actions: read\n      checks: read",
          "      actions: write\n      checks: read",
        ),
      /pr-scope: permissions/,
    ],
    [
      "checks: write on pr-scope",
      (t) => t.replace("      checks: read", "      checks: write"),
      /pr-scope: permissions/,
    ],
    [
      "checks: read missing on pr-scope",
      (t) => t.replace("      checks: read\n", ""),
      /pr-scope: permissions/,
    ],
    [
      "the reuse output missing",
      (t) => t.replace("      reuse: ${{ steps.reuse.outputs.reuse }}\n", ""),
      /pr-scope: outputs/,
    ],
    [
      "the run id output reading another step",
      (t) =>
        t.replace(
          "reuse-run-id: ${{ steps.reuse.outputs.reuse-run-id }}",
          "reuse-run-id: ${{ steps.plan.outputs.reuse-run-id }}",
        ),
      /pr-scope: outputs/,
    ],
    [
      "the lookup step moved before the scope step",
      (t) => t.replace("      - id: scope\n", "      - id: scope-moved\n"),
      /the plan and scope steps/,
    ],
    [
      "the ci-draft-reused step renamed",
      (t) => t.replace("- name: ci-draft-reused\n", "- name: ci-draft-reuse-mark\n"),
      /one ci-draft-reused step/,
    ],
    [
      "the condition of ci-draft-reused dropped",
      (t) => t.replace("        if: steps.reuse.outputs.reuse == 'true'\n", ""),
      /ci-draft-reused: if/,
    ],
    [
      "continue-on-error removed from ci-draft-reused",
      (t) =>
        t.replace(
          "        continue-on-error: true\n        env:\n          REUSE_RUN_ID",
          "        env:\n          REUSE_RUN_ID",
        ),
      /ci-draft-reused: continue-on-error/,
    ],
    [
      "the run id interpolated in the run line of ci-draft-reused",
      (t) =>
        t.replace(
          'run: echo "Reused draft run ${REUSE_RUN_ID}"',
          'run: echo "Reused draft run ${{ steps.reuse.outputs.reuse-run-id }}"',
        ),
      /ci-draft-reused: run/,
    ],
    [
      "an id given to ci-draft-reused",
      (t) => t.replace("- name: ci-draft-reused\n", "- name: ci-draft-reused\n        id: mark\n"),
      /ci-draft-reused: no id/,
    ],
    [
      "another job reading ci-draft-reused",
      (t) =>
        `${t.trimEnd()}\n  zz-mutant:\n    runs-on: ubuntu-latest\n    env:\n      MARK: ci-draft-reused\n`,
      /read by no job, condition or output/,
    ],
  ];
  for (const [name, edit, pattern] of edits)
    it(`mutation: ${name} fails the wiring assertion`, () => {
      const m = edit(BUILD_TEXT);
      assert.notEqual(m, BUILD_TEXT, "the mutation must apply");
      assert.throws(() => assertStepWiring(docOf(m)), pattern);
    });
});

// ---- (d) spec 0309 R6(c) ----

function realInputs(overrides: Record<string, string> = {}): PushInputs {
  const workflows: Record<string, string> = {};
  for (const n of fs.readdirSync(path.join(REPO, ".github/workflows")).sort())
    if (n.endsWith(".yml"))
      workflows[`.github/workflows/${n}`] = fs.readFileSync(
        path.join(REPO, ".github/workflows", n),
        "utf8",
      );
  return {
    reference: readReference(REPO).text,
    workflows: { ...workflows, ...overrides },
    gitlab: fs.readFileSync(path.join(REPO, ".gitlab-ci.yml"), "utf8"),
    exemptions: fs.readFileSync(path.join(REPO, "ci/push-main-exemptions.txt"), "utf8"),
    tree: loadTaskfileTree(REPO),
    parseYaml,
  };
}

describe("spec 0309 R6(c): the reuse operand is guarded, so a push reads the six conditions as true", () => {
  it("checkJobConditions reports no finding on the committed tree", () => {
    assert.deepEqual(checkJobConditions(realInputs()).map(show), []);
  });
  it("the six conditions evaluate to true on a push to main and to release/1.0 with no needs known", () => {
    // The Linux callers are read with gate and the others known, as checkJobConditions does; pr-scope is never known.
    const linux = ["modules", "governance", "extensions", "integration"];
    for (const job of REUSED)
      for (const ref of ["main", "release/1.0"])
        assert.equal(
          evalJobIf(CONDS[job], {
            ...pushContext(ref),
            ...(linux.includes(job) ? { needs: { gate: { result: "success" } } } : {}),
          }),
          true,
          `${job} ${ref}`,
        );
  });
  for (const job of SKIPPED)
    it(`an unguarded operand on ${job} is a finding naming that job (fail closed on a push)`, () => {
      const unguarded = REUSE_OPERAND.replace("github.event_name != 'pull_request' || ", "");
      const mutated = BUILD_TEXT.split("\n")
        .map((line) =>
          line.startsWith("    if:") && line.includes(REUSE_OPERAND) && lineOf(job, line)
            ? line.replace(REUSE_OPERAND, unguarded)
            : line,
        )
        .join("\n");
      assert.notEqual(mutated, BUILD_TEXT);
      const out = checkJobConditions(realInputs({ [BUILD]: mutated }))
        .map(show)
        .join("\n");
      assert.match(out, new RegExp(`job '${job}': condition outside the closed grammar`), out);
    });
  it("an operand that reads pr-scope and is not pull-request guarded anywhere is a finding for all four at once", () => {
    const unguarded = REUSE_OPERAND.replace("github.event_name != 'pull_request' || ", "");
    const mutated = BUILD_TEXT.split(REUSE_OPERAND).join(unguarded);
    const out = checkJobConditions(realInputs({ [BUILD]: mutated }))
      .map(show)
      .join("\n");
    for (const job of SKIPPED) assert.match(out, new RegExp(`job '${job}'`), job);
  });
});
/** Whether `line` is the `if:` line of `job` in build.yml. */
function lineOf(job: string, line: string): boolean {
  return String(jobsOf(BUILD_TEXT)[job]?.["if"]).trim() === line.replace(/^    if:\s*/, "").trim();
}

// ---- (e) the draft-flag guard of R9 and R38 ----

const DRAFT_PATTERNS = [
  "pull_request.draft",
  "CREWRIG_PR_DRAFT",
  "GITHUB_EVENT_PATH",
  "github.event.action",
];
const TIER_PATTERNS = ["needs.pr-scope.outputs.tier", "inputs.tier"];
const CATEGORIES = [
  "pr-scope-exempt",
  "delta",
  "tier-symmetric",
  "reuse-operand",
  "not-run-by-a-reused-job",
];
/** The callee files of the four reused Linux callers: any `inputs.tier` read there is a tier reader of a reused job. */
const REUSED_CALLEES = [
  ".github/workflows/_ci-modules.yml",
  ".github/workflows/_ci-governance.yml",
  ".github/workflows/_ci-extensions.yml",
  ".github/workflows/_ci-integration.yml",
];

interface Hit {
  file: string;
  pattern: string;
  job: string;
  step: string;
  site: string;
}
const hitKey = (h: Hit): string => [h.file, h.pattern, h.job, h.step, h.site].join(" | ");
const rowKey = (r: ReaderRow): string =>
  hitKey({
    file: r.file,
    pattern: r.pattern,
    job: r.job ?? "",
    step: r.step ?? "",
    site: r.site ?? "",
  });

/** The files the guard reads: build.yml, every _ci-*.yml, every file under .github/actions, and every file under scripts/ outside scripts/tests/. */
const inScope = (p: string): boolean =>
  p === BUILD ||
  /^\.github\/workflows\/_ci-[^/]+\.yml$/.test(p) ||
  p.startsWith(".github/actions/") ||
  (p.startsWith("scripts/") && !p.startsWith("scripts/tests/"));

function trackedFiles(): Record<string, string> {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) env[k] = v;
  const listed = execFileSync("git", ["ls-files", "-z", "--", ".github", "scripts"], {
    cwd: REPO,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((p) => p !== "" && inScope(p));
  const files: Record<string, string> = {};
  for (const p of listed) files[p] = fs.readFileSync(path.join(REPO, p), "utf8");
  return files;
}

const mentions = (value: unknown, pattern: string): boolean =>
  JSON.stringify(value).includes(pattern);

/** The hits of one workflow file, placed by job, step and site (the parsed YAML, so a comment is no reader). */
function workflowHits(file: string, text: string): Hit[] {
  const hits: Hit[] = [];
  const doc = yaml.load(text) as Obj;
  const jobs = (doc["jobs"] ?? {}) as Record<string, Obj>;
  const tierScope = (job: string): boolean =>
    file === BUILD ? REUSED.includes(job) : REUSED_CALLEES.includes(file);
  const add = (pattern: string, job: string, step: string, site: string): void =>
    void hits.push({ file, pattern, job, step, site });
  const scan = (value: unknown, job: string, step: string, site: string): void => {
    for (const p of DRAFT_PATTERNS) if (mentions(value, p)) add(p, job, step, site);
    if (job !== "" && tierScope(job))
      for (const p of TIER_PATTERNS) if (mentions(value, p)) add(p, job, step, site);
  };
  for (const [key, value] of Object.entries(doc)) if (key !== "jobs") scan(value, "", "", key);
  // `inputs.tier` in a callee's trigger block is a declaration, not a reader, and the four reused callees declare none.
  for (const [job, def] of Object.entries(jobs)) {
    for (const [key, value] of Object.entries(def)) {
      if (key === "steps" && Array.isArray(value)) {
        value.forEach((s, i) => {
          const step = isObj(s) ? String(s["name"] ?? s["id"] ?? `#${i}`) : `#${i}`;
          scan(s, job, step, "");
        });
      } else if ((key === "env" || key === "with") && isObj(value)) {
        for (const [k, v] of Object.entries(value)) scan({ [k]: v }, job, "", `${key}.${k}`);
      } else if (key === "if" && file === BUILD && typeof value === "string") {
        // The reuse operand (R39) is a site of its own, so the R28 predicate and the operand are mapped apart.
        scan(value.replace(REUSE_OPERAND, ""), job, "", "if");
        if (value.includes(REUSE_OPERAND)) scan(REUSE_OPERAND, job, "", "if:reuse-operand");
      } else scan(value, job, "", key);
    }
  }
  // A pattern that only a comment mentions is a hit of its own: it costs a row with a reason, loudly and locally.
  for (const p of DRAFT_PATTERNS)
    if (text.includes(p) && !hits.some((h) => h.pattern === p)) add(p, "", "", "comment");
  return hits;
}
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every hit of the in-scope files. */
function allHits(files: Record<string, string>): Hit[] {
  const hits: Hit[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (!inScope(file)) continue;
    if (file === BUILD || /^\.github\/workflows\/_ci-[^/]+\.yml$/.test(file))
      hits.push(...workflowHits(file, text));
    else
      for (const p of DRAFT_PATTERNS)
        if (text.includes(p)) hits.push({ file, pattern: p, job: "", step: "", site: "" });
  }
  return hits;
}

/** The `delta` rows of a workflow whose job does not start under the delta selection, so nothing runs the check again. */
function outsideDelta(files: Record<string, string>, table: ReaderRow[]): string[] {
  return table
    .filter((r) => r.category === "delta" && r.file.startsWith(".github/workflows/"))
    .filter((r) => {
      const caller = DELTA_CALLERS.find((c) => r.file === calleeOf(c));
      if (caller === undefined) return true;
      return !startedJobs(jobsOf(files[r.file] ?? "")).includes(r.job ?? "");
    })
    .map(rowKey)
    .sort();
}

/** The guard: hits no row maps (a new reader), rows no hit reaches (a stale row), and `delta` rows the delta does not run. */
function guard(
  files: Record<string, string>,
  table: ReaderRow[] = FIXTURE.readers,
): { unmapped: string[]; stale: string[]; outside: string[] } {
  const keys = new Set(table.map(rowKey));
  const hit = new Set(allHits(files).map(hitKey));
  return {
    unmapped: [...hit].filter((k) => !keys.has(k)).sort(),
    stale: [...keys].filter((k) => !hit.has(k)).sort(),
    outside: outsideDelta(files, table),
  };
}

describe("the draft-flag guard of R9 and R38 (no unmapped reader of the draft flag or the tier in a reused job)", () => {
  const real = trackedFiles();
  const withFile = (file: string, edit: (text: string) => string): Record<string, string> => {
    const text = real[file];
    assert.notEqual(text, undefined, file);
    const next = edit(text ?? "");
    assert.notEqual(next, text, "the mutation must apply");
    return { ...real, [file]: next };
  };

  it("scans build.yml, every _ci-*.yml, .github/actions/** and the tracked files under scripts/ outside scripts/tests/", () => {
    const names = Object.keys(real);
    assert.ok(names.includes(BUILD));
    assert.ok(names.filter((n) => /^\.github\/workflows\/_ci-/.test(n)).length >= 6);
    assert.ok(names.some((n) => n.startsWith(".github/actions/ci-job/")));
    assert.ok(names.some((n) => n === "scripts/ci-pr-scope.ts"));
    assert.ok(!names.some((n) => n.startsWith("scripts/tests/")), "tests are excluded");
    for (const ext of [".ts", ".js", ".mjs", ".py"])
      assert.ok(
        names.some((n) => n.startsWith("scripts/") && n.endsWith(ext)),
        `a tracked ${ext} file under scripts/`,
      );
  });
  it("every hit on the real tree is mapped by a row, and every row is reached by a hit", () => {
    assert.deepEqual(guard(real), { unmapped: [], stale: [], outside: [] });
  });
  it("the table is keyed by file and pattern (with the place in a workflow), carries a known category and a reason, and no line number", () => {
    const keys = FIXTURE.readers.map(rowKey);
    assert.equal(new Set(keys).size, keys.length, "keys are unique");
    for (const r of FIXTURE.readers) {
      assert.ok(CATEGORIES.includes(r.category), `${rowKey(r)}: category ${r.category}`);
      assert.ok(r.reason.length >= 20, `${rowKey(r)}: a reason`);
      assert.ok(
        [...DRAFT_PATTERNS, ...TIER_PATTERNS].includes(r.pattern),
        `${rowKey(r)}: a known pattern`,
      );
      assert.ok(!("line" in r), `${rowKey(r)}: no line number`);
      assert.ok(fs.existsSync(path.join(REPO, r.file)), `${r.file} exists`);
    }
    for (const c of CATEGORIES)
      assert.ok(
        FIXTURE.readers.some((r) => r.category === c),
        `a row of category ${c}`,
      );
    assert.ok(
      !/:\d+\b/.test(JSON.stringify(FIXTURE.readers.map(rowKey))),
      "no line number in a key",
    );
  });
  it("maps the real hits as the spec names them: pr-scope exempt, lint-specs and skill-evals-attestation delta", () => {
    const by = (file: string, pattern: string): ReaderRow | undefined =>
      FIXTURE.readers.find((r) => r.file === file && r.pattern === pattern);
    assert.equal(by(BUILD, "pull_request.draft")?.category, "pr-scope-exempt");
    assert.equal(by(BUILD, "pull_request.draft")?.job, "pr-scope");
    assert.equal(
      by(".github/workflows/_ci-governance.yml", "CREWRIG_PR_DRAFT")?.step,
      "lint-specs",
    );
    assert.equal(by(".github/workflows/_ci-governance.yml", "CREWRIG_PR_DRAFT")?.category, "delta");
    assert.equal(
      by(".github/workflows/_ci-integration.yml", "CREWRIG_PR_DRAFT")?.job,
      "skill-evals-attestation",
    );
    assert.equal(
      by(".github/workflows/_ci-integration.yml", "CREWRIG_PR_DRAFT")?.category,
      "delta",
    );
    assert.equal(by("scripts/lib/spec-linter.js", "CREWRIG_PR_DRAFT")?.category, "delta");
    assert.equal(
      by("scripts/lib/skill-evals/attest-cli.ts", "CREWRIG_PR_DRAFT")?.category,
      "delta",
    );
    for (const f of ["scripts/ci-pre-push.ts", "scripts/lib/ci-pre-push/run.ts"])
      assert.equal(by(f, "CREWRIG_PR_DRAFT")?.category, "not-run-by-a-reused-job");
    for (const job of ["ratchet", "lint-typescript"]) {
      const rows = FIXTURE.readers.filter((r) => r.job === job);
      assert.deepEqual(
        rows.map((r) => r.site).sort(),
        ["env.GATE_FORCE", "if", "if:reuse-operand"],
        job,
      );
      assert.equal(rows.find((r) => r.site === "if:reuse-operand")?.category, "reuse-operand");
      assert.equal(rows.find((r) => r.site === "if")?.category, "tier-symmetric");
    }
  });

  // One mutant per pattern, in every kind of file: each adds an unmapped reader and must fail the guard.
  const MUTANT_TEXT: Record<string, string> = {
    "pull_request.draft": "const d = ctx.github.event.pull_request.draft;",
    CREWRIG_PR_DRAFT: "const d = process.env.CREWRIG_PR_DRAFT;",
    GITHUB_EVENT_PATH: "const e = process.env.GITHUB_EVENT_PATH;",
    "github.event.action": "const a = github.event.action;",
  };
  for (const pattern of DRAFT_PATTERNS) {
    it(`mutant: a reader of ${pattern} in a workflow job, an action, or a script of any extension fails the guard`, () => {
      const text = MUTANT_TEXT[pattern] ?? "";
      // A new job of a callee (a workflow reads the flag in an expression).
      const job = `  zz-mutant:\n    runs-on: ubuntu-latest\n    env:\n      FLAG: \${{ ${pattern === "CREWRIG_PR_DRAFT" || pattern === "GITHUB_EVENT_PATH" ? `env.${pattern}` : `github.event.${pattern.replace("github.event.", "")}`} }}\n`;
      const mutants: [string, Record<string, string>][] = [
        [
          "a new job in _ci-extensions.yml",
          withFile(".github/workflows/_ci-extensions.yml", (t) => `${t.trimEnd()}\n${job}`),
        ],
        [
          "a step of an existing job in _ci-modules.yml",
          withFile(".github/workflows/_ci-modules.yml", (t) =>
            t
              .replace(
                /(\n {2}[a-z0-9-]+:\n {4}runs-on: [^\n]+\n)/,
                `$1    env:\n      ZZ_FLAG: \${{ ${pattern} }}\n`,
              )
              .replace(/(\n    steps:\n)/, `$1      - run: echo "${pattern}"\n`),
          ),
        ],
        [
          "a new job in build.yml",
          withFile(
            BUILD,
            (t) =>
              `${t.trimEnd()}\n  zz-mutant:\n    runs-on: ubuntu-latest\n    env:\n      FLAG: \${{ ${pattern} }}\n`,
          ),
        ],
        [
          "an action file",
          withFile(".github/actions/ci-job/action.yml", (t) => `${t}# ${pattern}\n`),
        ],
        ["a .ts script", { ...real, "scripts/zz-mutant.ts": text }],
        ["a .js script", { ...real, "scripts/lib/zz-mutant.js": text }],
        ["a .mjs script", { ...real, "scripts/lib/zz-mutant.mjs": text }],
        ["a .py script", { ...real, "scripts/lib/zz-mutant.py": `x = os.environ["${pattern}"]` }],
        ["a .sh script", { ...real, "scripts/zz-mutant.sh": `echo "$${pattern}"` }],
        ["a file with no extension", { ...real, "scripts/zz-mutant": text }],
      ];
      for (const [name, files] of mutants) {
        const r = guard(files);
        assert.ok(
          r.unmapped.length > 0,
          `${pattern} in ${name} must fail the guard: ${JSON.stringify(r)}`,
        );
        assert.ok(
          r.unmapped.some((k) => k.includes(pattern)),
          `${name}: names the pattern`,
        );
      }
    });
  }
  it("mutant: a reader in scripts/tests/** is not a hit (the tests are excluded, as the plan says)", () => {
    assert.deepEqual(
      guard({ ...real, "scripts/tests/zz-mutant.test.ts": "process.env.CREWRIG_PR_DRAFT" }),
      { unmapped: [], stale: [], outside: [] },
    );
    assert.deepEqual(guard({ ...real, "scripts/tests/lib/zz.ts": "github.event.action" }), {
      unmapped: [],
      stale: [],
      outside: [],
    });
  });
  it("mutant: a mapped file given a reader in another job or step is unmapped (the row binds the place, not only the file)", () => {
    const moved = withFile(
      ".github/workflows/_ci-governance.yml",
      (t) =>
        `${t.trimEnd()}\n  zz-mutant:\n    runs-on: ubuntu-latest\n    env:\n      CREWRIG_PR_DRAFT: \${{ github.event.pull_request.draft && 'true' || '' }}\n`,
    );
    assert.ok(guard(moved).unmapped.some((k) => k.includes("zz-mutant")));
    const anotherStep = withFile(".github/workflows/_ci-governance.yml", (t) =>
      t.replace(
        "{name: lint-markdown, id: lint-markdown, if:",
        "{name: lint-markdown, id: lint-markdown, env: {CREWRIG_PR_DRAFT: x}, if:",
      ),
    );
    assert.ok(guard(anotherStep).unmapped.some((k) => k.includes("lint-markdown")));
    const readerInScope = withFile(BUILD, (t) =>
      t.replace(
        "          PR_DRAFT: ${{ github.event.pull_request.draft }}",
        "          PR_DRAFT: ${{ github.event.pull_request.draft }}\n          OTHER: ${{ github.event.pull_request.draft }}",
      ),
    );
    assert.deepEqual(
      guard(readerInScope),
      { unmapped: [], stale: [], outside: [] },
      "a second read in the mapped step stays inside its row",
    );
  });
  it("mutant: a reader of the draft flag mapped as delta in a job the delta does not run fails the guard", () => {
    for (const [file, job] of [
      [".github/workflows/_ci-integration.yml", "e2e"],
      [".github/workflows/_ci-governance.yml", "governance-checks"],
    ] as const) {
      const files = withFile(file, (t) =>
        t.replace(
          `\n  ${job}:\n`,
          `\n  ${job}:\n    env:\n      CREWRIG_PR_DRAFT: \${{ github.event.pull_request.draft }}\n`,
        ),
      );
      const rows: ReaderRow[] = guard(files)
        .unmapped.map((k) => k.split(" | "))
        .map(([f, pattern, j, step, site]) => ({
          file: f ?? "",
          pattern: pattern ?? "",
          job: j ?? "",
          step: step ?? "",
          site: site ?? "",
          category: "delta",
          reason: "a mutant row that claims the delta runs this reader again",
        }));
      assert.equal(rows.length, 2, job);
      const r = guard(files, [...FIXTURE.readers, ...rows]);
      assert.deepEqual(r.unmapped, [], job);
      assert.deepEqual(r.outside, rows.map(rowKey).sort(), job);
    }
  });
  it("mutant: a delta row is outside the delta once its job no longer starts under it", () => {
    const dead = withFile(".github/workflows/_ci-integration.yml", (t) =>
      t.replace(
        "contains(inputs.selected, ',skill-evals-attestation,')",
        "contains(inputs.selected, ',zz,')",
      ),
    );
    assert.ok(guard(dead).outside.some((k) => k.includes("skill-evals-attestation")));
  });
  it("mutant: a new reader of the tier in a reused job (a callee, or another site of a build.yml job) fails the guard", () => {
    for (const file of REUSED_CALLEES) {
      const r = guard(
        withFile(
          file,
          (t) =>
            `${t.trimEnd()}\n  zz-mutant:\n    runs-on: ubuntu-latest\n    if: \${{ inputs.tier != 'ready' }}\n`,
        ),
      );
      assert.ok(
        r.unmapped.some((k) => k.includes("inputs.tier")),
        file,
      );
    }
    const env = withFile(BUILD, (t) =>
      t.replace(
        "  modules:\n    needs: [gate, pr-scope]\n",
        "  modules:\n    needs: [gate, pr-scope]\n    env:\n      ZZ: ${{ needs.pr-scope.outputs.tier }}\n",
      ),
    );
    assert.ok(guard(env).unmapped.some((k) => k.includes("modules") && k.includes("env.ZZ")));
    const predicate = withFile(BUILD, (t) =>
      t.replace(
        "  modules:\n    needs: [gate, pr-scope]\n    if: ${{ !cancelled() && needs.gate.result == 'success' && ",
        "  modules:\n    needs: [gate, pr-scope]\n    if: ${{ !cancelled() && needs.gate.result == 'success' && needs.pr-scope.outputs.tier != 'draft' && ",
      ),
    );
    assert.ok(guard(predicate).unmapped.some((k) => k.includes("modules") && k.endsWith("| if")));
    // windows reads the tier too, but no reused job runs through it: it is not a hit.
    assert.deepEqual(guard(real).unmapped, []);
  });
  it("mutant: a row whose reader is gone is stale (the table cannot rot)", () => {
    const gone = withFile("scripts/lib/spec-linter.js", (t) =>
      t
        .split("CREWRIG_PR_DRAFT")
        .join("CREWRIG_PR_DRAFTX")
        .split("CREWRIG_PR_DRAFTX")
        .join("PR_DRAFT_FLAG"),
    );
    assert.ok(guard(gone).stale.some((k) => k.startsWith("scripts/lib/spec-linter.js")));
    const noOperand = withFile(BUILD, (t) => t.split(` && ${REUSE_OPERAND}`).join(""));
    assert.ok(guard(noOperand).stale.some((k) => k.includes("if:reuse-operand")));
    const noSelection = withFile(BUILD, (t) =>
      t.split("needs.pr-scope.outputs.tier == 'ready' && ").join(""),
    );
    assert.ok(guard(noSelection).stale.some((k) => k.endsWith("| with.selected")));
  });
  it("mutant: a pattern that only a comment mentions is a hit of its own, so it needs a row with a reason", () => {
    const r = guard(
      withFile(
        ".github/workflows/_ci-modules.yml",
        (t) => `# reads GITHUB_EVENT_PATH on purpose\n${t}`,
      ),
    );
    assert.ok(r.unmapped.some((k) => k.includes("GITHUB_EVENT_PATH") && k.endsWith("comment")));
  });
  it("mutant: removing a row leaves its real hit unmapped", () => {
    for (const row of FIXTURE.readers) {
      const table = FIXTURE.readers.filter((r) => r !== row);
      const r = guard(real, table);
      assert.deepEqual(r.unmapped, [rowKey(row)], rowKey(row));
    }
  });
});
