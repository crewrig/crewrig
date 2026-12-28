// Replaces scripts/tests/test-check-ci-parity.sh (positive group P1-P6).
// Spec 0049 (CI drift harness) through the TypeScript entry scripts/check-ci-parity.ts,
// over hermetic copies of ci/, .github/ and .gitlab-ci.yml (scripts/tests/lib/ci-parity-fixture.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  capOf,
  editYaml,
  list,
  makeFixture,
  map,
  replaceOnce,
  runCheck,
} from "./lib/ci-parity-fixture.ts";
import { editReference } from "./lib/ci-reference-fixtures.ts";

const OK_LINE =
  "OK: reference, GitHub Actions, GitLab agree on the portable capability set; every pipeline job is traceable.";
const ANNOTATION = "  alert: # ci-capability: alert-scheduled-failure";

const buildYml = (fx: string) => path.join(fx, ".github", "workflows", "build.yml");
const gitlabYml = (fx: string) => path.join(fx, ".gitlab-ci.yml");

test("P1 + P2a: conforming tree passes, names both engines, alert fallback resolves", () => {
  const fx = makeFixture();
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK:/);
  assert.ok(r.stdout.includes("GitHub Actions"));
  assert.ok(r.stdout.includes("GitLab"));
  // R18/R24: the path-filter comparison adds nothing to the success reporting.
  assert.equal(r.stdout.trimEnd(), OK_LINE);
  // P2a: the load-bearing fallback guard (`alert` resolves through its annotation).
  assert.ok(!r.stderr.includes("untraceable job 'alert'"), r.stderr);
});

test("P2b: stripped `# ci-capability:` annotation fails closed", () => {
  const fx = makeFixture();
  const changeset = path.join(fx, ".github", "workflows", "changeset-coverage.yml");
  assert.ok(
    fs.readFileSync(changeset, "utf8").includes(ANNOTATION),
    "precondition: annotation present",
  );
  replaceOnce(changeset, ANNOTATION, "  alert:");
  const r = runCheck(fx);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes("untraceable job 'alert'"), r.stderr);
  assert.ok(r.stderr.includes("github-actions"), r.stderr);
});

test("P3: an extra hand-authored setup step is tolerated", () => {
  const fx = makeFixture();
  editYaml(buildYml(fx), (doc) => {
    const steps = list(map(map(doc["jobs"])["build"])["steps"]);
    steps.push({ uses: "actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9" });
  });
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK:/);
});

test("P4a: GitLab absent, GHA-only repo passes", () => {
  const fx = makeFixture();
  fs.rmSync(gitlabYml(fx), { force: true });
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("GitHub Actions"));
  assert.ok(!r.stdout.includes("GitLab"), r.stdout);
});

test("P4b: GitHub Actions absent, GitLab-only repo passes; path filters skipped (R20)", () => {
  const fx = makeFixture();
  fs.rmSync(path.join(fx, ".github"), { recursive: true, force: true });
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("GitLab"));
  assert.ok(!r.stdout.includes("GitHub Actions"), r.stdout);
  assert.ok(!r.stderr.includes("path filters diverge"), r.stderr);
});

for (const [label, tool] of [
  ["P5a", "git"],
  ["P5b", "diff"],
] as const) {
  test(`${label}: '${tool}' requirement is exempt on GitHub Actions (GHA-only)`, () => {
    const fx = makeFixture();
    fs.rmSync(gitlabYml(fx), { force: true });
    editReference(fx, (doc) => {
      map(capOf(doc, "check-agents-size")["requires"])["tools"] = [tool, "task"];
    });
    const r = runCheck(fx);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stderr.includes(`requires tool '${tool}'`), r.stderr);
  });
}

test("P6: python3 requirement satisfied by actions/setup-python alone (GHA-only)", () => {
  const fx = makeFixture();
  fs.rmSync(gitlabYml(fx), { force: true });
  editReference(fx, (doc) => {
    list(map(capOf(doc, "figure-labels")["requires"])["tools"]).push("python3");
  });
  editYaml(buildYml(fx), (doc) => {
    list(map(map(doc["jobs"])["figure-labels"])["steps"]).push({
      name: "Set up Python",
      uses: "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0",
      with: { "python-version": "3.12" },
    });
  });
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stderr.includes("requires tool 'python3'"), r.stderr);
});

test("P7 (spec 0287 R8): a caller job (uses, no steps) is not a capability and passes", () => {
  const fx = makeFixture();
  fs.appendFileSync(buildYml(fx), "\n  extra-stage:\n    uses: ./.github/workflows/_ci-gate.yml\n");
  const r = runCheck(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stderr.includes("extra-stage"), r.stderr);
});
