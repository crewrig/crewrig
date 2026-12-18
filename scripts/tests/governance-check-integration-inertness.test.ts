// governance-check-integration-inertness.test.ts — scenarios of spec 0288 R39 against a
// fixture repository: an integration that adds nothing executable passes; a new push
// workflow, a synced script and an adoption-guide path are findings; a tag-only workflow
// is inert; an owner acceptance bound to the blob waives exactly that content.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { workflowMainReach } from "../lib/governance/integration-inertness.ts";

const ENTRY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "check-integration-inertness.ts",
);
const tmp = mkdtempSync(path.join(tmpdir(), "inertness-"));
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
function integration(files: Record<string, string>, wide = false): string {
  const dir = path.join(tmp, `r${n++}`);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  put(dir, {
    ".crewrig/core-paths.txt": `scripts\tstrict\ndocs\tstrict\n.crewrig/core-paths.txt\tstrict\n${wide ? ".githooks\tstrict\nextensions\tstrict\n" : ""}`,
    "docs/adoption-guide.md": "Run `taskfiles/setup/go.yml` first.\n",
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
function run(dir: string, ...extra: string[]) {
  const r = spawnSync("node", ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY, ...extra], {
    cwd: dir,
    env: { ...ENV, CREWRIG_REPO_DIR: dir },
  });
  return { code: r.status, out: String(r.stdout) + String(r.stderr) };
}

describe("R39 inertness check", () => {
  it("passes an integration that adds nothing executable", () => {
    const r = run(integration({ "docs/new.md": "x\n", "specs/s.md": "y\n" }));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /OK:/);
  });
  it("flags a new workflow triggered on push to main", () => {
    const r = run(
      integration({ ".github/workflows/w.yml": "on:\n  push:\n    branches: [main]\njobs: {}\n" }),
    );
    assert.equal(r.code, 1);
    assert.match(r.out, /FINDING \.github\/workflows\/w\.yml \[workflow\]/);
  });
  it("accepts a tag-push-only workflow (R26)", () => {
    const r = run(
      integration({
        ".github/workflows/p.yml": "on:\n  push:\n    tags: ['crewrig-v*-next.*']\njobs: {}\n",
      }),
    );
    assert.equal(r.code, 0, r.out);
  });
  it("flags a changed and an added synced script", () => {
    const r = run(integration({ "scripts/old.ts": "2\n", "scripts/new.ts": "3\n" }));
    assert.equal(r.code, 1);
    assert.match(r.out, /scripts\/old\.ts \[sync\]/);
    assert.match(r.out, /scripts\/new\.ts \[sync\]/);
  });
  it("flags an adoption-guide path even when not synced", () => {
    const r = run(integration({ "taskfiles/setup/go.yml": "version: '3'\n" }));
    assert.equal(r.code, 1);
    assert.match(r.out, /taskfiles\/setup\/go\.yml \[adoption-guide\]/);
  });
  it("waives a finding only for the accepted blob", () => {
    const first = integration({ "scripts/new.ts": "3\n" });
    const blob = git(first, "rev-parse", "HEAD:scripts/new.ts");
    const url = "https://github.com/crewrig/crewrig/issues/1822#issuecomment-1";
    const ok = integration({
      "scripts/new.ts": "3\n",
      ".crewrig/inertness-accepted.txt": `scripts/new.ts\t${blob}\t${url}\n`,
    });
    assert.equal(run(ok).code, 0);
    const stale = integration({
      "scripts/new.ts": "4\n",
      ".crewrig/inertness-accepted.txt": `scripts/new.ts\t${blob}\t${url}\n`,
    });
    assert.equal(run(stale).code, 1);
  });
  it("rejects an acceptance line without a #1822 comment URL", () => {
    const r = run(
      integration({ ".crewrig/inertness-accepted.txt": "scripts/new.ts\tabc\tnope\n" }),
    );
    assert.equal(r.code, 1);
    assert.match(r.out, /malformed line/);
  });
  it("skips a non-integration head with --only-integration", () => {
    const dir = integration({ "scripts/new.ts": "3\n" });
    put(dir, { "x.txt": "1\n" });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "plain");
    const r = run(dir, "--only-integration", "release");
    assert.equal(r.code, 0);
    assert.match(r.out, /SKIP/);
  });
  it("writes the #1822 report naming each path", () => {
    const dir = integration({ "scripts/new.ts": "3\n" });
    const f = path.join(dir, "..", "report.md");
    run(dir, "--report-file", f, "--label", "PR #9");
    const body = spawnSync("cat", [f]).stdout.toString();
    assert.match(body, /FINDINGS\*\* — PR #9/);
    assert.match(body, /`scripts\/new\.ts`/);
  });
  it("flags workflow events that run from the default branch", () => {
    assert.match(workflowMainReach("on:\n  issue_comment:\njobs: {}\n") ?? "", /issue_comment/);
    assert.match(workflowMainReach("on: release\njobs: {}\n") ?? "", /release/);
  });
  it("flags .githooks and extensions paths reached by sync", () => {
    const r = run(
      integration({ ".githooks/pre-push": "#!/bin/sh\n", "extensions/x/a.json": "{}\n" }, true),
    );
    assert.equal(r.code, 1);
    assert.match(r.out, /\.githooks\/pre-push \[sync\]/);
    assert.match(r.out, /extensions\/x\/a\.json \[sync\]/);
  });
  it("flags a deletion of a synced script", () => {
    const dir = integration({ "scripts/new.ts": "3\n" });
    git(dir, "rm", "-q", "scripts/old.ts");
    git(dir, "commit", "-qm", "rm");
    const r = run(dir, "--base", "HEAD~1");
    assert.equal(r.code, 1);
    assert.match(r.out, /scripts\/old\.ts \[sync\]/);
  });
  it("reads workflow triggers", () => {
    assert.equal(workflowMainReach("on: workflow_dispatch\njobs: {}\n"), null);
    assert.match(workflowMainReach("on:\n  workflow_call:\njobs: {}\n") ?? "", /workflow_call/);
    assert.match(
      workflowMainReach("on:\n  pull_request:\n    branches: [main]\n") ?? "",
      /pull_request/,
    );
    assert.equal(workflowMainReach("on:\n  pull_request:\n    branches: [dev]\n"), null);
  });
});

// Issue #2403: GitHub runs a `run:` step under `bash -eo pipefail`, so the step must post its
// report on #1822 when the check exits 1, not only on a pass. The step's own script is run
// under the same shell flags, with `node`, `git` and `gh` stubbed on PATH.
describe(
  "integration-inertness workflow: Check inertness step",
  {
    skip: process.platform === "win32" ? "skipped: POSIX shell stubs" : false,
  },
  () => {
    const WORKFLOW = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      ".github",
      "workflows",
      "integration-inertness.yml",
    );
    function stepScript(): string {
      const doc = yaml.load(readFileSync(WORKFLOW, "utf8")) as {
        jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
      };
      const step = doc.jobs.inertness.steps.find((s) => s.name === "Check inertness");
      assert.ok(step?.run, "no Check inertness step");
      return step.run;
    }
    function runStep(nodeExit: number, event: string): { code: number | null; gh: string } {
      const dir = mkdtempSync(path.join(tmp, "step-"));
      const bin = path.join(dir, "bin");
      mkdirSync(bin);
      const log = path.join(dir, "gh.log");
      const stub = (name: string, body: string): void =>
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      stub("git", 'case "$1" in rev-parse) echo abc1234 ;; esac\nexit 0');
      stub(
        "node",
        'while [ $# -gt 0 ]; do [ "$1" = --report-file ] && echo report > "$2"; shift; done\n' +
          `exit ${nodeExit}`,
      );
      stub("gh", `echo "$@" >> '${log}'`);
      const script = path.join(dir, "step.sh");
      writeFileSync(script, stepScript());
      const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
          EVENT: event,
          PR: "7",
          RUNNER_TEMP: dir,
        },
      });
      return { code: r.status, gh: existsSync(log) ? readFileSync(log, "utf8") : "" };
    }
    it("posts the report on #1822 and fails when the check finds something", () => {
      const r = runStep(1, "pull_request");
      assert.equal(r.code, 1);
      assert.match(r.gh, /^issue comment 1822 --body-file .*r39\.md$/m);
    });
    it("posts the report on #1822 and passes when the check passes", () => {
      const r = runStep(0, "pull_request");
      assert.equal(r.code, 0);
      assert.match(r.gh, /^issue comment 1822 /m);
    });
    it("posts the report after a failing post-merge run on main", () => {
      const r = runStep(1, "push");
      assert.equal(r.code, 1);
      assert.match(r.gh, /^issue comment 1822 /m);
    });
  },
);
