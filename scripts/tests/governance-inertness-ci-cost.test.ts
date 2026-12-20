// governance-inertness-ci-cost.test.ts — the "CI cost" section of the R39 report (spec 0288 R39,
// issue #2426) against a fake runner over a throwaway git repository: figures parsed and rendered
// (signed deltas, runner-minutes, budget), the over-budget mark, every unavailable form, and the
// environment and arguments handed to the budget program.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  BUDGET_SCRIPT,
  BUDGET_TIMEOUT_MS,
  defaultRunner,
  readCiCost,
  renderCiCostSection,
  resolveBudgetScript,
  type CiCost,
  type RunResult,
  type Runner,
} from "../lib/governance/inertness-ci-cost.ts";

const tmp = mkdtempSync(path.join(tmpdir(), "ci-cost-"));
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

let repo = "";
let first = "";
let second = "";
before(() => {
  repo = path.join(tmp, "repo");
  git(tmp, "init", "-q", "-b", "main", repo);
  writeFileSync(path.join(repo, "a.txt"), "1\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "one");
  first = git(repo, "rev-parse", "HEAD");
  writeFileSync(path.join(repo, "a.txt"), "2\n");
  git(repo, "commit", "-qam", "two");
  second = git(repo, "rev-parse", "HEAD");
});

const fig = (before: number | null, projected: number, delta: number | null, budget: number) => ({
  base: before,
  projected,
  delta,
  budget,
});
const tierDoc = (over: Record<string, unknown> = {}) => ({
  tier: "ready",
  checked: true,
  critical_path_s: fig(300, 312, 12, 600),
  runner_minutes: fig(10, 9.5, -0.5, 20),
  within_budget: true,
  ...over,
});
const json = (tiers: unknown[], base: unknown = { available: true, ref: "abc" }) =>
  JSON.stringify({ base, tiers });
const fake =
  (res: RunResult): Runner =>
  () =>
    res;
function read(res: RunResult, o: { base?: string; head?: string } = {}): CiCost {
  return readCiCost({
    repoDir: repo,
    base: o.base ?? first,
    head: o.head ?? "HEAD",
    budgetScript: "/x/stub-prog.ts",
    run: fake(res),
  });
}
const SHORT = { baseShort: "aaa1111", headShort: "bbb2222" };
const section = (c: CiCost) => renderCiCostSection(c, SHORT);
const reasonOf = (c: CiCost): string => {
  assert.equal(c.available, false);
  return c.available ? "" : c.reason;
};

describe("CI cost section: figures", () => {
  it("renders signed deltas, runner-minute decimals and the budget column", () => {
    const text = section(
      read({
        status: 0,
        stdout: json([
          tierDoc(),
          tierDoc({
            tier: "full",
            critical_path_s: fig(900, 900, 0, 1200),
            runner_minutes: fig(30.125, 31.4, 1.25, 45.5),
          }),
        ]),
        stderr: "",
      }),
    );
    assert.match(text, /^### CI cost\n/);
    assert.match(text, /Before `aaa1111` \(base\), after `bbb2222`/);
    assert.match(text, /\| ready \| 300 → 312 \(\+12\) \| 10 → 9\.5 \(-0\.5\) \| 600 \/ 20 \|/);
    assert.match(
      text,
      /\| full \| 900 → 900 \(0\) \| 30\.13 → 31\.4 \(\+1\.25\) \| 1200 \/ 45\.5 \|/,
    );
    assert.doesNotMatch(text, /over budget/);
  });
  it("marks an over-budget tier and still reads the JSON on exit 1", () => {
    const c = read({
      status: 1,
      stdout: json([tierDoc({ within_budget: false })]),
      stderr: "over budget",
    });
    assert.equal(c.available, true);
    assert.match(section(c), /\| ready \*\*over budget\*\* \|/);
  });
  it("renders a null before and a null delta as n/a", () => {
    const text = section(
      read({
        status: 0,
        stdout: json([
          tierDoc({
            critical_path_s: fig(null, 50, null, 600),
            runner_minutes: fig(null, 2, null, 20),
          }),
        ]),
        stderr: "",
      }),
    );
    assert.match(text, /\| ready \| n\/a → 50 \(n\/a\) \| n\/a → 2 \(n\/a\) \| 600 \/ 20 \|/);
  });
  it("renders an unchecked tier as skipped with its reason", () => {
    const text = section(
      read({
        status: 0,
        stdout: json([{ tier: "full", checked: false, reason: "no durations" }]),
        stderr: "",
      }),
    );
    assert.match(
      text,
      /\| full \| skipped \(no durations\) \| skipped \(no durations\) \| n\/a \|/,
    );
  });
  it("is deterministic", () => {
    const res = { status: 0, stdout: json([tierDoc()]), stderr: "" };
    assert.equal(section(read(res)), section(read(res)));
  });
});

describe("CI cost section: not available", () => {
  const expectUnavailable = (c: CiCost, reason: RegExp) => {
    assert.match(reasonOf(c), reason);
    assert.match(section(c), /^### CI cost\n\nnot available \(.+\)$/);
  };
  it("reports exit 2 with no JSON and the first stderr line", () => {
    expectUnavailable(
      read({ status: 2, stdout: "", stderr: "usage: bad\nmore\n" }),
      /^exit 2: usage: bad$/,
    );
  });
  it("reports stdout that is not JSON", () => {
    expectUnavailable(
      read({ status: 0, stdout: "hello", stderr: "" }),
      /^exit 0: no JSON on stdout$/,
    );
  });
  it("reports a JSON document without tiers", () => {
    expectUnavailable(read({ status: 0, stdout: '{"base":{}}', stderr: "" }), /^exit 0: /);
  });
  it("reports a malformed tier", () => {
    expectUnavailable(
      read({ status: 0, stdout: json([{ tier: "x", checked: true }]), stderr: "" }),
      /malformed tier/,
    );
  });
  it("reports the reason of a base that is not available", () => {
    const c = read({
      status: 0,
      stdout: json([], { available: false, reason: "shallow clone" }),
      stderr: "",
    });
    assert.equal(reasonOf(c), "shallow clone");
  });
  it("reports a runner error such as a timeout", () => {
    const c = read({ status: null, stdout: "", stderr: "", error: "timed out after 120 s" });
    assert.equal(reasonOf(c), "timed out after 120 s");
  });
  it("prefers the line naming an error over a Node.js loader location line", () => {
    const c = read({
      status: 1,
      stdout: "",
      stderr:
        "node:internal/modules/cjs/loader:1607\n  throw err;\nError: Cannot find module '/x/stub-prog.ts'\n",
    });
    assert.equal(reasonOf(c), "exit 1: Error: Cannot find module '/x/stub-prog.ts'");
  });
  it("refuses a head that is not the checked-out HEAD", () => {
    const c = read({ status: 0, stdout: json([]), stderr: "" }, { head: first });
    assert.equal(reasonOf(c), `head ${first.slice(0, 7)} is not the checked-out HEAD`);
  });
  it("refuses an unresolvable base and head", () => {
    assert.equal(
      reasonOf(read({ status: 0, stdout: "", stderr: "" }, { base: "nope" })),
      "base nope is not a commit",
    );
    assert.equal(
      reasonOf(read({ status: 0, stdout: "", stderr: "" }, { head: "nope" })),
      "head nope is not a commit",
    );
  });
});

describe("CI cost section: program-supplied text", () => {
  it("keeps a reason on one line and escapes its pipes", () => {
    assert.equal(
      section({ available: false, reason: "shallow\nclone | x" }),
      "### CI cost\n\nnot available (shallow clone \\| x)",
    );
  });
  it("keeps a tier reason in one table cell", () => {
    const text = section({
      available: true,
      baseRef: first,
      tiers: [{ tier: "full", skipped: "a | b\nc" }],
    });
    assert.match(text, /^\| full \| skipped \(a \\\| b c\) \| skipped \(a \\\| b c\) \| n\/a \|$/m);
  });
});

describe("CI cost: the budget program call", () => {
  it("passes the full base SHA, the repository, the arguments, cwd and timeout", () => {
    let seen: Parameters<Runner> | undefined;
    const run: Runner = (...a) => {
      seen = a;
      return { status: 0, stdout: json([]), stderr: "" };
    };
    // A symbolic base must reach the program as a full SHA.
    readCiCost({
      repoDir: repo,
      base: "HEAD~1",
      head: "HEAD",
      budgetScript: "/x/stub-prog.ts",
      run,
    });
    assert.ok(seen);
    const [cmd, args, opts] = seen;
    assert.equal(cmd, process.execPath);
    assert.deepEqual(args, [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "/x/stub-prog.ts",
      "--json",
    ]);
    assert.equal(opts.cwd, repo);
    assert.equal(opts.timeoutMs, BUDGET_TIMEOUT_MS);
    assert.equal(opts.env.BASE_REF, first);
    assert.match(opts.env.BASE_REF ?? "", /^[0-9a-f]{40}$/);
    assert.equal(opts.env.CREWRIG_REPO_DIR, repo);
    assert.notEqual(second, first);
  });
});

describe("CI cost: defaultRunner", () => {
  it("reports a child that outlives its timeout as timed out", () => {
    const res = defaultRunner(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      cwd: tmp,
      env: process.env,
      timeoutMs: 100,
    });
    assert.match(res.error ?? "", /timed out/);
  });
});

describe("CI cost: resolveBudgetScript", () => {
  it("defaults to the sibling budget program", () => {
    assert.equal(resolveBudgetScript("/s", {}), path.join("/s", BUDGET_SCRIPT));
  });
  it("honours CREWRIG_CI_BUDGET_SCRIPT", () => {
    assert.equal(resolveBudgetScript("/s", { CREWRIG_CI_BUDGET_SCRIPT: "/o/b.ts" }), "/o/b.ts");
  });
  it("treats an empty override as unset", () => {
    assert.equal(
      resolveBudgetScript("/s", { CREWRIG_CI_BUDGET_SCRIPT: "" }),
      path.join("/s", BUDGET_SCRIPT),
    );
  });
});
