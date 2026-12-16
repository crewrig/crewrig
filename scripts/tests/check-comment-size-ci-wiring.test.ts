// check-comment-size-ci-wiring.test.ts — the CI reference, the GitHub workflow and the GitLab
// pipeline wire the comment size tool (spec 0275 R-E2): a job that runs the script on the two
// committed fixtures (one under, one over budget), and the unit tests in the governance job.
//
// Assertions are functions over text so the mutation tests run the same functions on mutated copies.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { loadTaskfileTree, taskCmds, type TaskfileTree } from "../lib/taskfile-tree.ts";
import { REPO } from "./lib/build-fixture-tree.ts";
import { ciMemberStep, ciTaskCommands, resolveCapabilityCommands } from "./lib/ci-task-commands.ts";
import { yamlLib } from "./lib/yaml-lib.ts";
import { gatePaths } from "./lib/capability-path-scan.ts";
import { readWorkflowUnionText } from "./lib/workflow-union.ts";
import { readReferenceText } from "./lib/ci-reference-fixtures.ts";

const ID = "check-comment-size";
const SCRIPT = "scripts/check-comment-size.ts";
const NODE = "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON";
const UNDER = `${NODE} ${SCRIPT} scripts/tests/fixtures/comment-size/under.txt`;
const OVER = `! ${NODE} ${SCRIPT} scripts/tests/fixtures/comment-size/over.txt`;
const TESTS = [
  "scripts/tests/check-comment-size.test.ts",
  "scripts/tests/seat-ledger.test.ts",
  "scripts/tests/economy-measure.test.ts",
];
const read = (...p: string[]): string => fs.readFileSync(path.join(REPO, ...p), "utf8");

function jobBlock(text: string, header: RegExp, gitlab = false): string {
  const m = header.exec(text);
  assert.ok(m, `job ${header} present`);
  const rest = text.slice(m.index + 1);
  const next = rest.search(gitlab ? /\n[a-z0-9-]+:\n/ : /\n {2}[a-z0-9-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next);
}

/** The fixtures run in the task body, which is the single source of both CI engines' commands. */
function assertTaskRunsFixtures(cmds: string[] = ciTaskCommands(ID)): void {
  assert.deepEqual(cmds, [UNDER, OVER]);
}

function assertCapabilities(text: string): void {
  const caps = (
    yamlLib.load(text) as {
      capabilities: { id: string; command?: string[]; requires?: { runtime?: string } }[];
    }
  ).capabilities;
  const cap = caps.find((c) => c.id === ID);
  assert.ok(cap, `capability ${ID}`);
  assert.equal(cap.requires?.runtime, "node@24");
  assert.deepEqual(cap.command, [`task ci:${ID}`]);
  assert.deepEqual(resolveCapabilityCommands(cap.command), [UNDER, OVER]);
  const gov = caps.find((c) => c.id === "governance-checks-ts");
  assert.ok(gov);
  for (const t of TESTS)
    assert.ok(resolveCapabilityCommands(gov.command).join(" ").includes(t), `governance runs ${t}`);
}

function assertGithub(
  text: string,
  govCmds: string[] = ciTaskCommands("governance-checks-ts"),
): void {
  // check-comment-size is a named step of the grouped job docs-and-provisioning (issue #2321 step 8b, spec 0287 R2).
  const member = ciMemberStep(text, ID);
  assert.equal(member?.shape, "step", `grouped step ${ID} present`);
  assert.ok(member?.call.includes("./.github/actions/ci-job"), "thin ci-job call");
  assertTaskRunsFixtures();
  // governance-checks-ts is a named step of the grouped job modules-units-b (spec 0259 R26).
  assert.ok(
    ciMemberStep(text, "governance-checks-ts"),
    "the governance step runs the governance suites",
  );
  for (const t of TESTS) assert.ok(govCmds.join(" ").includes(t), `governance-checks-ts runs ${t}`);
  for (const p of [
    "scripts/tests/fixtures/comment-size/**",
    "scripts/tests/fixtures/seat-ledger/**",
    "scripts/tests/fixtures/economy-1410/**",
    "scripts/lib/seat-ledger*.ts",
  ])
    assert.ok(gatePaths("governance-checks-ts").includes(p), `paths have ${p}`);
}

function assertGitlab(
  text: string,
  govCmds: string[] = ciTaskCommands("governance-checks-ts"),
): void {
  const job = jobBlock(text, new RegExp(`\\n${ID}:\\n`), true);
  assert.ok(job.includes("image: node:24"));
  assert.ok(job.includes(`task ci:${ID}`), "runs the task");
  assertTaskRunsFixtures();
  const gov = jobBlock(text, /\ngovernance-checks-ts:\n/, true);
  for (const t of TESTS) assert.ok(govCmds.join(" ").includes(t), `governance-checks-ts runs ${t}`);
}

function assertTaskfile(tree: TaskfileTree): void {
  assert.ok(tree.byName.has("check-comment-size"), "Taskfile target");
  const want = `${NODE} {{.REPO_DIR}}/${SCRIPT}`;
  assert.ok(taskCmds(tree, "check-comment-size").some((c) => c.includes(want)));
}

describe("check-comment-size CI wiring", () => {
  test("capability reference", () => assertCapabilities(readReferenceText(REPO)));
  test("GitHub workflow", () => assertGithub(readWorkflowUnionText(REPO)));
  test("GitLab pipeline", () => assertGitlab(read(".gitlab-ci.yml")));
  test("Taskfile target", () => assertTaskfile(loadTaskfileTree(REPO)));

  test("mutation: a job that does not run the over-budget fixture is rejected", () => {
    assert.throws(() => assertTaskRunsFixtures(ciTaskCommands(ID).filter((c) => c !== OVER)));
  });
  test("mutation: a governance job without the ledger test is rejected", () => {
    assert.throws(() =>
      assertGitlab(
        read(".gitlab-ci.yml"),
        ciTaskCommands("governance-checks-ts").map((c) =>
          c.replaceAll("scripts/tests/seat-ledger.test.ts", ""),
        ),
      ),
    );
  });
  test("mutation: a capability on the wrong runtime is rejected", () => {
    assert.throws(() =>
      assertCapabilities(
        readReferenceText(REPO).replace(
          /(id: check-comment-size[\s\S]*?runtime: )node@24/,
          "$1node@22",
        ),
      ),
    );
  });
});
