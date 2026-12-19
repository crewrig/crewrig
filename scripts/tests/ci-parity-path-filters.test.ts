// Replaces scripts/tests/test-check-ci-parity.sh (GitHub path filters FX1-FX17, spec 0049
// R12-R18). One shared run of the mutated GHA-only matrix (lib/ci-parity-matrix.ts); expected lists
// of FX12/FX13/FX17 are derived from the REAL reference, never hard-coded. FX6 and FX14 read the
// fixture hosts' own lists (FX6_PATHS, FX14_PATHS), which the matrix writes into the temp copy.
// The shape D cases (spec 0049 R34) run each on its own mkdtemp copy, outside the matrix.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, test } from "node:test";

import { expectNBlocks, expectSide, needBlock } from "./lib/ci-parity-blocks.ts";
import { FX14_HOST, FX14_PATHS, FX6_HOST, FX6_PATHS, matrixRun } from "./lib/ci-parity-matrix.ts";
import { makeFixture, refPaths, replaceOnce, runCheck } from "./lib/ci-parity-fixture.ts";

let err = "";
before(() => {
  const run = matrixRun();
  err = run.stderr;
  assert.equal(run.status, 1, `PF matrix: the mutated tree fails closed\n${run.stderr}`);
});

const block = (cap: string, frag: string, label: string) => needBlock(err, cap, frag, label);
const nb = (cap: string, n: number, label: string) => expectNBlocks(err, cap, n, label);
const has = (b: string, s: string, label: string) =>
  assert.ok(b.includes(s), `${label}: '${s}'\n${b}`);

test("FX3: dedicated pull_request gains an entry the workflow lacks", () => {
  const b = block(
    "usage-storage",
    "event 'pull_request'",
    "FX3: dedicated workflow, pull_request block",
  );
  has(b, "reference trigger 'pull-request'", "FX3: names the reference trigger compared");
  expectSide(b, "ref", "FX3: reference-only entry", ["zz/d/**"]);
  expectSide(b, "gh", "FX3: GitHub-only list is empty", []);
  nb("usage-storage", 1, "FX3: event-specific, no block for push");
});

test("FX4: dedicated push gains an entry the reference lacks", () => {
  const b = block("usage-capture", "event 'push'", "FX4: dedicated workflow, push block");
  has(b, "reference trigger 'push'", "FX4: names the reference trigger compared");
  expectSide(b, "gh", "FX4: GitHub-only entry", ["zz/e/**"]);
  expectSide(b, "ref", "FX4: reference-only list is empty", []);
  nb("usage-capture", 1, "FX4: event-specific, no block for pull_request");
});

test("FX6: a different spelling of the same glob (dedicated, R13)", () => {
  const b = block(FX6_HOST, "event 'pull_request'", "FX6: dedicated workflow, pull_request block");
  expectSide(b, "ref", "FX6: reference-only spelling", [FX6_PATHS[0] ?? ""]);
  expectSide(b, "gh", "FX6: GitHub-only spelling", [`${FX6_PATHS[0] ?? ""}/*`]);
  nb(FX6_HOST, 1, "FX6: push is unchanged, no block for it");
});

test("FX8: negated entry in a dedicated workflow is reported (R16)", () => {
  const b = block("usage-capture", "negated entries", "FX8: dedicated negation reported");
  has(b, "event 'pull_request'", "FX8: names the event");
  has(b, "- !zz/neg/**", "FX8: names the negated entry");
  // The negation is its own message; the only divergence block of usage-capture stays the push one (FX4).
  nb("usage-capture", 1, "FX8: no set divergence on pull_request beside the negation");
});

test("FX9: paths-ignore in a dedicated workflow is reported (R16)", () => {
  const b = block("usage-storage", "declares paths-ignore", "FX9: paths-ignore reported");
  has(b, "event 'push'", "FX9: names the event");
  has(b, "- docs/**", "FX9: names the ignored entry");
  // The exclusion is its own message; the only divergence block of usage-storage stays the pull_request one (FX3).
  nb("usage-storage", 1, "FX9: no set divergence on push beside the exclusion");
});

test("FX13: filtered reference vs deleted filter step", () => {
  const pr = block(
    "lint-specs-selftest",
    "event 'pull_request'",
    "FX13: filtered reference vs unfiltered job (pull_request)",
  );
  expectSide(
    pr,
    "ref",
    "FX13: pull_request block lists the reference paths",
    refPaths("lint-specs-selftest", "pull-request"),
  );
  expectSide(pr, "gh", "FX13: pull_request block GitHub-only list is empty", []);
  // A push is unfiltered on both sides (spec 0309 R6), so it has no block.
  nb("lint-specs-selftest", 1, "FX13: one block, for the pull_request event only");
});

test("FX14: unfiltered reference vs filtered workflow", () => {
  const pr = block(
    FX14_HOST,
    "event 'pull_request'",
    "FX14: unfiltered reference vs filtered workflow (pull_request)",
  );
  expectSide(pr, "gh", "FX14: pull_request block lists the workflow paths", [...FX14_PATHS]);
  expectSide(pr, "ref", "FX14: pull_request block reference-only list is empty", []);
  // The push of the host is unfiltered on both sides (spec 0309 R6), so it has no block.
  nb(FX14_HOST, 1, "FX14: one block, the unfiltered push agrees (spec 0309 R6)");
});

test("FX15: workflow filters push, the reference has no push trigger", () => {
  const b = block(
    "changeset-coverage",
    "event 'push'",
    "FX15: workflow filters push, reference has no push trigger",
  );
  has(b, "no reference 'push' trigger", "FX15: says the reference has no push trigger");
  expectSide(b, "gh", "FX15: GitHub-only entry", ["zz/f/**"]);
  expectSide(b, "ref", "FX15: reference-only list is empty", []);
  nb("changeset-coverage", 1, "FX15: one divergence block, the push event only");
});

test("FX16: reference push trigger with paths, workflow without push", () => {
  const b = block(
    "audit",
    "event 'push'",
    "FX16: reference push trigger with paths, workflow without push",
  );
  has(b, "reference trigger 'push'", "FX16: names the reference trigger");
  expectSide(b, "ref", "FX16: reference-only entry", ["zz/g/**"]);
  expectSide(b, "gh", "FX16: GitHub-only list is empty", []);
  nb("audit", 1, "FX16: pull_request agrees");
});

test("DF1: a dorny/paths-filter step re-added to a job is rejected (spec 0285 R4)", () => {
  const b = block("figure-labels", "dorny/paths-filter step", "DF1: dorny step reported");
  has(b, "job 'figure-labels'", "DF1: names the job");
  nb("figure-labels", 0, "DF1: the capability is compared no further (no set divergence)");
});

// Spec 0049 R34, shape D: the plain-step `build` job of `_ci-extensions.yml` carries the lane-successor
// form of the selection predicate S of spec 0287 R28; its capability has a path-bearing pull-request trigger.
const EXT = ".github/workflows/_ci-extensions.yml";
const BUILD_IF =
  "    if: ${{ !cancelled() && (github.event_name != 'pull_request' || inputs.selected == '' || inputs.selected == 'all' || contains(inputs.selected, ',build,')) }}\n";
const OWN = "contains(inputs.selected, ',build,')";
const OTHER = "contains(inputs.selected, ',lint-specs,')";

/** Run the harness on a fixture whose `build` job `if:` line becomes `to` (the unmutated copy when undefined). */
function runBuild(to?: string): { status: number; err: string } {
  const root = makeFixture();
  const file = path.join(root, EXT);
  assert.ok(fs.readFileSync(file, "utf8").includes(BUILD_IF), "R34 fixture: build carries S");
  assert.notDeepEqual(refPaths("build", "pull-request"), [], "R34 fixture: a path-bearing trigger");
  if (to !== undefined) replaceOnce(file, BUILD_IF, to);
  const r = runCheck(root);
  return { status: r.status, err: r.stderr };
}

/** Not shape D: the filtered reference faces an unfiltered job (R15), one R14 block on pull_request. */
function expectUnfiltered(err: string, label: string): void {
  const b = needBlock(err, "build", "event 'pull_request'", label);
  has(b, "reference trigger 'pull-request'", `${label}: names the reference trigger`);
  expectSide(b, "ref", `${label}: lists the reference paths`, refPaths("build", "pull-request"));
  expectSide(b, "gh", `${label}: GitHub-only list is empty`, []);
  expectNBlocks(err, "build", 1, label);
}

test("R34: a shape D job whose contains operand names its own capability passes", () => {
  const r = runBuild();
  assert.equal(r.status, 0, r.err);
  assert.ok(!r.err.includes("capability 'build' ("), r.err);
});

test("R34a: a shape D job whose contains operand names another capability fails", () => {
  const r = runBuild(BUILD_IF.replace(OWN, OTHER));
  assert.equal(r.status, 1, r.err);
  assert.match(
    r.err,
    /capability 'build' \(github-actions\): job 'build' selection predicate names 'lint-specs' but its key names capability 'build'.*\(R34a\)/,
  );
  expectNBlocks(r.err, "build", 0, "R34a: a shape D job gets no R14 comparison");
});

test("R34a: two contains operands fail, even when one names the capability", () => {
  const r = runBuild(BUILD_IF.replace(OWN, `${OWN} || ${OTHER}`));
  assert.equal(r.status, 1, r.err);
  assert.match(
    r.err,
    /job 'build' selection predicate names 'build', 'lint-specs' but its key names capability 'build'.*\(R34a\)/,
  );
});

test("R34: a plain-step job with no if: keeps the filtered-versus-unfiltered verdict (R15)", () => {
  const r = runBuild("");
  assert.equal(r.status, 1, r.err);
  expectUnfiltered(r.err, "R34, no if:");
});

test("R34: an if: that lacks a fail-open operand is not shape D (R15)", () => {
  const r = runBuild(BUILD_IF.replace("inputs.selected == '' || ", ""));
  assert.equal(r.status, 1, r.err);
  expectUnfiltered(r.err, "R34, no inputs.selected == ''");
});
