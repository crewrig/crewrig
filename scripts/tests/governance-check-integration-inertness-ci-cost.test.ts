// governance-check-integration-inertness-ci-cost.test.ts — the "CI cost" section of the R39
// report through the CLI (spec 0288 R39, issue #2426): a stub budget program, named by
// CREWRIG_CI_BUDGET_SCRIPT, stands in for ci-budget-check.ts. The section shows in stdout and in
// the report file, on a pass and on a finding, and never changes the verdict or the exit code.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ENTRY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "check-integration-inertness.ts",
);
const tmp = mkdtempSync(path.join(tmpdir(), "inertness-cost-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@e.x",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@e.x",
};

function git(cwd: string, ...a: string[]): string {
  const r = spawnSync("git", a, { cwd, env: ENV });
  assert.equal(r.status, 0, String(r.stderr));
  return String(r.stdout).trim();
}
function put(dir: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    writeFileSync(path.join(dir, p), c);
  }
}
let n = 0;
/** main with a manifest + guide; a release branch with `files`; merged as an integration. */
function integration(files: Record<string, string>): string {
  const dir = path.join(tmp, `r${n++}`);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  put(dir, {
    ".crewrig/core-paths.txt": "scripts\tstrict\ndocs\tstrict\n.crewrig/core-paths.txt\tstrict\n",
    "scripts/old.ts": "1\n",
  });
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "release");
  put(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "work");
  git(dir, "checkout", "-q", "main");
  git(dir, "merge", "--no-ff", "-qm", "integration", "release");
  return dir;
}

// The stub imports no repository file: it prints a budget document, echoes BASE_REF into
// base.ref, and takes its exit code, its shape and a marker file path from the environment.
const STUB = path.join(tmp, "stub-budget.cjs");
writeFileSync(
  STUB,
  `const fs = require("node:fs");
if (process.env.STUB_MARKER) fs.writeFileSync(process.env.STUB_MARKER, "ran");
if (process.env.STUB_NOJSON) { process.stderr.write("budget crashed\\n"); process.exit(Number(process.env.STUB_EXIT)); }
const over = process.env.STUB_OVER === "1";
process.stdout.write(JSON.stringify({
  base: { available: true, ref: process.env.BASE_REF },
  tiers: [{
    tier: "ready", checked: true, within_budget: !over,
    critical_path_s: { base: 300, projected: 312, delta: 12, budget: 600 },
    runner_minutes: { base: 10, projected: 9.5, delta: -0.5, budget: 20 },
  }],
}));
process.exit(Number(process.env.STUB_EXIT ?? 0));
`,
);

function run(dir: string, env: Record<string, string>, ...extra: string[]) {
  const r = spawnSync("node", ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY, ...extra], {
    cwd: dir,
    env: { ...ENV, CREWRIG_REPO_DIR: dir, CREWRIG_CI_BUDGET_SCRIPT: STUB, ...env },
  });
  return { code: r.status, out: String(r.stdout) + String(r.stderr) };
}
const FIGURES = /\| ready \| 300 → 312 \(\+12\) \| 10 → 9\.5 \(-0\.5\) \| 600 \/ 20 \|/;
const PASS = { "docs/new.md": "x\n" };
const FINDING = { "scripts/new.ts": "3\n" };

describe("R39 report: CI cost section (CLI)", () => {
  it("prints the figures on stdout and writes them in the report file", () => {
    const dir = integration(PASS);
    const f = path.join(dir, "..", "report-figures.md");
    const r = run(dir, {}, "--report-file", f);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /### CI cost/);
    assert.match(r.out, FIGURES);
    const body = readFileSync(f, "utf8");
    assert.match(body, /### CI cost/);
    assert.match(body, FIGURES);
    assert.match(body, /PASS/);
  });
  it("gives the budget program the full SHA of the first parent as BASE_REF", () => {
    const dir = integration(PASS);
    const f = path.join(dir, "..", "report-base.md");
    run(dir, {}, "--report-file", f);
    const parent = git(dir, "rev-parse", "HEAD^1");
    // The stub echoes BASE_REF into base.ref; the section names the short form of the base.
    assert.match(parent, /^[0-9a-f]{40}$/);
    assert.match(readFileSync(f, "utf8"), new RegExp(`Before \`${parent.slice(0, 7)}\``));
    const probe = path.join(tmp, `probe-${n}.cjs`);
    writeFileSync(
      probe,
      `require("node:fs").writeFileSync(${JSON.stringify(path.join(tmp, `base-${n}.txt`))}, process.env.BASE_REF);
process.stdout.write(JSON.stringify({ base: {}, tiers: [] }));`,
    );
    run(dir, { CREWRIG_CI_BUDGET_SCRIPT: probe });
    assert.equal(readFileSync(path.join(tmp, `base-${n}.txt`), "utf8"), parent);
  });
  it("marks an over-budget tier and keeps the exit code of the check", () => {
    const r = run(integration(PASS), { STUB_OVER: "1", STUB_EXIT: "1" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\| ready \*\*over budget\*\* \|/);
    assert.match(r.out, /OK:/);
  });
  it("reads the JSON of a budget program that exits 1", () => {
    const r = run(integration(FINDING), { STUB_EXIT: "1" });
    assert.equal(r.code, 1);
    assert.match(r.out, FIGURES);
    assert.match(r.out, /FINDING scripts\/new\.ts \[sync\]/);
  });
  it("reports not available when the budget program exits 2 without JSON", () => {
    const r = run(integration(PASS), { STUB_NOJSON: "1", STUB_EXIT: "2" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /not available \(exit 2: budget crashed\)/);
  });
  it("puts the section after the findings and before the release-branch footer", () => {
    const dir = integration(FINDING);
    const f = path.join(dir, "..", "report-finding.md");
    const r = run(dir, {}, "--report-file", f);
    assert.equal(r.code, 1);
    const body = readFileSync(f, "utf8");
    const at = (s: string) => body.indexOf(s);
    assert.ok(at("FINDINGS") >= 0 && at("### CI cost") > at("`scripts/new.ts`"));
    assert.ok(at("Fix on the release branch") > at("### CI cost"));
  });
  it("puts the section on a pass report", () => {
    const dir = integration(PASS);
    const f = path.join(dir, "..", "report-pass.md");
    run(dir, {}, "--report-file", f);
    const body = readFileSync(f, "utf8");
    assert.ok(body.indexOf("### CI cost") > body.indexOf("No further action."));
  });
  it("does not run the budget program when --only-integration skips", () => {
    const dir = integration(PASS);
    put(dir, { "x.txt": "1\n" });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "plain");
    const marker = path.join(tmp, "skip-marker");
    const r = run(dir, { STUB_MARKER: marker }, "--only-integration", "release");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /SKIP/);
    assert.equal(existsSync(marker), false);
  });
  it("sanity: the marker proves the stub runs when the check is not skipped", () => {
    const marker = path.join(tmp, "ran-marker");
    run(integration(PASS), { STUB_MARKER: marker });
    assert.equal(existsSync(marker), true);
  });
  it("reports not available for a missing budget program, the verdict unchanged", () => {
    const missing = path.join(tmp, "no-such-budget.ts");
    const pass = run(integration(PASS), { CREWRIG_CI_BUDGET_SCRIPT: missing });
    assert.equal(pass.code, 0, pass.out);
    assert.match(pass.out, /not available \(/);
    const finding = run(integration(FINDING), { CREWRIG_CI_BUDGET_SCRIPT: missing });
    assert.equal(finding.code, 1);
    assert.match(finding.out, /not available \(/);
  });
});
