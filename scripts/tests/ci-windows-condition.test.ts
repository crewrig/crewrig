// Spec 0287 R24 (b): the truth table of the `windows` job condition. The condition text is
// read from `jobs.windows.if` of the committed build.yml (not a copy of it) and evaluated by the
// one closed evaluator of the push check (scripts/lib/ci-push/gha-if.ts). Exactly two rows skip: pull_request,
// pr-scope success, output true; and a push whose push-dedupe succeeded with deduped true (spec 0287 R34, whatever
// pr-scope holds). The row pull_request / failure / true runs (D4). A row without `dedupe` carries the state the
// job really has: skipped off a push, success with deduped false (the fail-open state) on a push.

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
        outputs: { "spec-only": row.output ?? "" },
      },
      "push-dedupe": {
        result: dedupe.result,
        outputs: { deduped: dedupe.deduped ?? "" },
      },
    },
  });
}
const mismatches = (cond: string): Row[] =>
  ROWS.filter((r) => runs(cond, r) !== (r.expected === "run"));

describe("windows condition truth table", () => {
  it("has 28 rows (6 of them merge_group) and exactly two skipping rows", () => {
    assert.equal(ROWS.length, 28);
    assert.equal(ROWS.filter((r) => r.event === "merge_group").length, 6);
    assert.ok(ROWS.filter((r) => r.event === "merge_group").every((r) => r.expected === "run"));
    const skips = ROWS.filter((r) => r.expected === "skip");
    assert.deepEqual(skips, [
      { event: "pull_request", result: "success", output: "true", expected: "skip" },
      {
        event: "push",
        result: "success",
        output: null,
        dedupe: { result: "success", deduped: "true" },
        expected: "skip",
      },
    ]);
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
