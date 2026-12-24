// skill-scripts-pr-reviewer-new.test.ts — behaviour of the four scripts the pr-reviewer skill
// bundles for the fixed steps of a review: ci-preflight, iter-label, post-verdict, lint-verdict.
// Run from a copy of the skill directory outside the repository, with a fake `gh` (no network).

import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

import {
  copySkill,
  envelope,
  fakeGh,
  run,
  SKILL_SOURCE,
  tempDir,
  type Run,
} from "./lib/skill-scripts-pr-reviewer-cli.ts";

const root = tempDir("pr-reviewer-new-");
after(() => fs.rmSync(root, { recursive: true, force: true }));
const skill = copySkill(root);
const gh = fakeGh(root);
const PATH = `${gh.bin}${path.delimiter}${path.dirname(process.execPath)}`;
const work = path.join(root, "work");
fs.mkdirSync(work);
const file = (name: string, text: string): string => {
  const p = path.join(work, name);
  fs.writeFileSync(p, text);
  return p;
};
const answer = (key: string, out: string, rc = 0): void => {
  fs.writeFileSync(path.join(gh.state, `${key}.out`), out);
  fs.writeFileSync(path.join(gh.state, `${key}.rc`), String(rc));
};
const calls = (): string[] => {
  try {
    return fs
      .readFileSync(path.join(gh.state, "calls.log"), "utf8")
      .split("\n")
      .filter((l) => l !== "");
  } catch {
    return [];
  }
};
beforeEach(() => {
  for (const f of fs.readdirSync(gh.state)) fs.rmSync(path.join(gh.state, f));
});
const withGh = { path: PATH };
const checks = (...pairs: [string, string][]): string =>
  JSON.stringify(pairs.map(([name, bucket]) => ({ name, bucket })));

describe("ci-preflight", () => {
  test("all checks passing: overall pass, ceiling APPROVE, exit 0, ci_line counts them", () => {
    const f = file("c1.json", checks(["a", "pass"], ["b", "pass"]));
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(envelope(r).data, {
      overall: "pass",
      checks: [
        { name: "a", bucket: "pass" },
        { name: "b", bucket: "pass" },
      ],
      verdict_ceiling: "APPROVE",
      ci_line: "pass: 2 passed",
    });
    assert.deepEqual(calls(), []);
  });
  test("a failing or cancelled check: overall fail, REQUEST CHANGES, one finding per check, exit 1", () => {
    const f = file("c2.json", checks(["a", "pass"], ["b", "fail"], ["c", "cancel"]));
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f]);
    assert.equal(r.status, 1);
    const env = envelope(r);
    assert.equal(env.data?.["overall"], "fail");
    assert.equal(env.data?.["verdict_ceiling"], "REQUEST CHANGES");
    assert.equal(env.findings.length, 2);
  });
  test("a pending check: overall pending, ceiling COMMENT, exit 1", () => {
    const r = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("c3.json", checks(["a", "pending"])),
    ]);
    assert.equal(r.status, 1);
    assert.equal(envelope(r).data?.["verdict_ceiling"], "COMMENT");
  });
  test("ghost check: pending with a completed/success run and a CLEAN merge state is resolved and reported apart", () => {
    const f = file(
      "ghost.json",
      JSON.stringify([
        { name: "a", bucket: "pass" },
        { name: "ghost-job", bucket: "pending", run: "completed/success" },
      ]),
    );
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f, "--merge-state", "CLEAN"]);
    assert.equal(r.status, 0, r.stderr);
    const data = envelope(r).data;
    assert.equal(data?.["overall"], "pass");
    assert.deepEqual(data?.["ghosts"], ["ghost-job"]);
    assert.equal((data?.["checks"] as { bucket: string }[])[1]?.bucket, "ghost");
  });
  test("ghost check: not resolved when the merge state is not CLEAN, nor when the run is unfinished", () => {
    const f = file(
      "ghost2.json",
      JSON.stringify([{ name: "g", bucket: "pending", run: "completed/success" }]),
    );
    const blocked = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      f,
      "--merge-state",
      "BLOCKED",
    ]);
    assert.equal(blocked.status, 1);
    assert.equal(envelope(blocked).data?.["overall"], "pending");
    const g2 = file(
      "ghost3.json",
      JSON.stringify([{ name: "g", bucket: "pending", run: "in_progress/null" }]),
    );
    const live = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      g2,
      "--merge-state",
      "CLEAN",
    ]);
    assert.equal(envelope(live).data?.["overall"], "pending");
    assert.equal(envelope(live).data?.["ghosts"], undefined);
  });
  test("ghost check via gh: run id from the check link, merge state from gh pr view", () => {
    answer(
      "pr_checks",
      JSON.stringify([
        {
          name: "g",
          bucket: "pending",
          link: "https://github.com/o/r/actions/runs/777/job/1",
        },
      ]),
    );
    fs.writeFileSync(path.join(gh.state, "pr_view.out"), '{"mergeStateStatus":"CLEAN"}');
    fs.writeFileSync(
      path.join(gh.state, "run_view.out"),
      '{"status":"completed","conclusion":"success"}',
    );
    const r = run(skill, "ci-preflight", ["12", "--json"], withGh);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(envelope(r).data?.["ghosts"], ["g"]);
    assert.ok(calls().some((l) => /^run view 777 --json status,conclusion$/.test(l)));
  });
  test("fail wins over pending", () => {
    const r = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("c4.json", checks(["a", "pending"], ["b", "fail"])),
    ]);
    assert.equal(envelope(r).data?.["overall"], "fail");
  });
  test("it queries gh and passes --required", () => {
    answer("pr_checks", checks(["a", "pass"]));
    const r = run(skill, "ci-preflight", ["12", "--repo", "o/r", "--required", "--json"], withGh);
    assert.equal(r.status, 0, r.stderr);
    assert.match(
      calls()[0] ?? "",
      /^pr checks 12 --repo o\/r --required --json name,bucket,link,workflow,event$/,
    );
  });
  test("--wait repeats the query while pending and reports the last one", () => {
    fs.writeFileSync(path.join(gh.state, "pr_checks.1.out"), checks(["a", "pending"]));
    fs.writeFileSync(path.join(gh.state, "pr_checks.2.out"), checks(["a", "pass"]));
    const r = run(
      skill,
      "ci-preflight",
      ["12", "--wait", "3", "--interval", "1", "--json"],
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(calls().length, 2);
  });
  test("--wait stops at the attempt limit and still reports pending", () => {
    answer("pr_checks", checks(["a", "pending"]));
    const r = run(
      skill,
      "ci-preflight",
      ["12", "--wait", "2", "--interval", "1", "--json"],
      withGh,
    );
    assert.equal(r.status, 1);
    assert.equal(calls().filter((l) => l.startsWith("pr checks")).length, 2);
    assert.equal(envelope(r).data?.["overall"], "pending");
  });
  test("no checks reported is a pass, not an error", () => {
    fs.writeFileSync(
      path.join(gh.state, "pr_checks.err"),
      "no checks reported on the 'x' branch\n",
    );
    fs.writeFileSync(path.join(gh.state, "pr_checks.rc"), "1");
    assert.equal(run(skill, "ci-preflight", ["12"], withGh).status, 0);
  });
  test("a gh answer that is not JSON is a precondition failure (exit 3)", () => {
    answer("pr_checks", "boom", 1);
    const r = run(skill, "ci-preflight", ["12", "--json"], withGh);
    assert.equal(r.status, 3);
    assert.equal(envelope(r).data, null);
  });
  test("an unreadable --checks-file exits 3; no pull request number exits 2", () => {
    assert.equal(
      run(skill, "ci-preflight", ["--checks-file", path.join(work, "gone.json")]).status,
      3,
    );
    assert.equal(run(skill, "ci-preflight", []).status, 2);
  });
});

describe("ci-preflight: skipped checks, superseded runs and draft (spec 0296 R9, spec 0317 R6 and R7)", () => {
  // A GitHub check row of `gh pr checks --json name,bucket,link,workflow,event`.
  const ghRow = (
    name: string,
    bucket: string,
    runId: number,
    workflow = "CI",
    event = "pull_request",
  ): Record<string, string> => ({
    name,
    bucket,
    link: `https://github.com/o/r/actions/runs/${String(runId)}/job/1`,
    workflow,
    event,
  });
  const field = (r: Run, key: string): unknown => envelope(r).data?.[key];
  const names = (r: Run, key: string): string[] => (field(r, key) ?? []) as string[];
  const bucketsByName = (r: Run): string[] =>
    (field(r, "checks") as { name: string; bucket: string }[]).map((c) => `${c.name}=${c.bucket}`);
  // A live query against a fake gh that answers the given rows, for pull request 12 of o/r.
  const liveRun = (...rows: Record<string, string>[]): Run => {
    answer("pr_checks", JSON.stringify(rows));
    return run(skill, "ci-preflight", ["12", "--repo", "o/r", "--json"], withGh);
  };
  const prChecksCalls = (): string[] => calls().filter((l) => l.startsWith("pr checks"));

  test("--help names the --draft flag", () => {
    assert.match(run(skill, "ci-preflight", ["--help"]).stdout, /--draft/);
  });

  test("a skipped check beside a passing one: overall pass, exit 0, ceiling APPROVE, data.skipped names it, no finding", () => {
    const f = file("s1.json", checks(["a", "pass"], ["b", "skipping"]));
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.deepEqual(names(r, "skipped"), ["b"]);
    assert.deepEqual(bucketsByName(r), ["a=pass", "b=skipped"]);
    assert.equal(field(r, "ci_line"), "pass: 1 passed, 1 skipped (b 1)");
    assert.deepEqual(envelope(r).findings, []);
  });

  test("the skipped bucket is also read from a checks file as `skipped`", () => {
    const f = file("s2.json", checks(["a", "pass"], ["b", "skipped"]));
    assert.deepEqual(bucketsByName(run(skill, "ci-preflight", ["--json", "--checks-file", f])), [
      "a=pass",
      "b=skipped",
    ]);
  });

  test("every check skipped: overall skipped, ceiling COMMENT, exit 1, one no-check-ran finding", () => {
    const f = file("s3.json", checks(["a", "skipping"], ["b", "skipping"]));
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f]);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "skipped");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.equal(field(r, "ci_line"), "skipped: 2 skipped (a 1, b 1)");
    const findings = envelope(r).findings;
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.rule, "no-check-ran");
  });

  test("a skip beside a failure or a pending check keeps the ceiling and the exit of that state", () => {
    const failing = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("s4.json", checks(["a", "skipping"], ["b", "fail"])),
    ]);
    assert.equal(failing.status, 1);
    assert.equal(field(failing, "overall"), "fail");
    assert.equal(field(failing, "verdict_ceiling"), "REQUEST CHANGES");
    assert.deepEqual(names(failing, "skipped"), ["a"]);
    assert.deepEqual(
      envelope(failing).findings.map((f) => f.rule),
      ["check-failing"],
    );
    const pending = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("s5.json", checks(["a", "skipping"], ["b", "pending"])),
    ]);
    assert.equal(field(pending, "overall"), "pending");
    assert.equal(field(pending, "verdict_ceiling"), "COMMENT");
    assert.equal(pending.status, 1);
  });

  test("an empty check list stays pass: exit 0, ceiling APPROVE, ci_line says no check", () => {
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", file("s6.json", "[]")]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.equal(field(r, "ci_line"), "pass: no check");
    assert.equal(field(r, "skipped"), undefined);
  });

  test("data.skipped and data.superseded are absent when empty; ci_line is always there", () => {
    const r = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("s7.json", checks(["a", "pass"])),
    ]);
    assert.equal(field(r, "skipped"), undefined);
    assert.equal(field(r, "superseded"), undefined);
    assert.equal(field(r, "ci_line"), "pass: 1 passed");
  });

  test("the human header counts every non-zero kind, and one line names every skipped check", () => {
    const f = file(
      "s8.json",
      checks(["a", "pass"], ["b", "skipping"], ["c", "fail"], ["d", "pending"]),
    );
    const r = run(skill, "ci-preflight", ["--checks-file", f]);
    assert.equal(
      r.stdout.split("\n")[0],
      "ci-preflight: fail (4 checks: 1 passed, 1 skipped, 1 failed, 1 pending; verdict ceiling REQUEST CHANGES)",
    );
    assert.ok(r.stdout.split("\n").some((l) => /skipped/.test(l) && l.includes("b")));
  });

  test("the human header of 71 checks, 54 passed and 17 skipped, and one line with every skipped name", () => {
    const skipped = [
      ...["a1", "a2", "a3", "a4", "a5"].map((n) => `windows / ${n}`),
      ...["g1", "g2", "g3"].map((n) => `governance / ${n}`),
      ...["i1", "i2"].map((n) => `integration / ${n}`),
      ...["m1", "m2"].map((n) => `modules / ${n}`),
      ...["e1", "e2"].map((n) => `extensions / ${n}`),
      "solo-1",
      "solo-2",
      "solo-3",
    ];
    const pairs: [string, string][] = [
      ...Array.from({ length: 54 }, (_, i): [string, string] => [`p${String(i + 1)}`, "pass"]),
      ...skipped.map((n): [string, string] => [n, "skipping"]),
    ];
    const r = run(skill, "ci-preflight", ["--checks-file", file("s9.json", checks(...pairs))]);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.split("\n");
    assert.equal(
      lines[0],
      "ci-preflight: pass (71 checks: 54 passed, 17 skipped; verdict ceiling APPROVE)",
    );
    assert.ok(
      lines.some((l) => skipped.every((n) => l.includes(n))),
      "no line names every skipped check",
    );
  });

  test("ci_line groups the skipped checks by the part before ' / ', largest first, then by name, and counts the rest", () => {
    const skipped = [
      ...["a1", "a2", "a3", "a4", "a5"].map((n) => `windows / ${n}`),
      ...["g1", "g2", "g3"].map((n) => `governance / ${n}`),
      ...["i1", "i2"].map((n) => `integration / ${n}`),
      ...["m1", "m2"].map((n) => `modules / ${n}`),
      ...["e1", "e2"].map((n) => `extensions / ${n}`),
      "solo-1",
      "solo-2",
      "solo-3",
    ];
    const pairs: [string, string][] = [
      ...Array.from({ length: 54 }, (_, i): [string, string] => [`p${String(i + 1)}`, "pass"]),
      ...skipped.map((n): [string, string] => [n, "skipping"]),
    ];
    const r = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("s10.json", checks(...pairs)),
    ]);
    assert.equal(
      field(r, "ci_line"),
      "pass: 54 passed, 17 skipped (windows 5, governance 3, extensions 2, integration 2, modules 2, +3 more)",
    );
    assert.equal(names(r, "skipped").length, 17);
  });

  test("--draft with a skipped check: data.draft, the human output and ci_line say draft-only skips may run later; the ceiling and exit do not change", () => {
    const f = file("d1.json", checks(["a", "pass"], ["b", "skipping"]));
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f, "--draft"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "draft"), true);
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.match(
      String(field(r, "ci_line")),
      /draft-only skips may run once the pull request is ready/,
    );
    assert.match(r.stderr, /draft-only skips may run once the pull request is ready/);
    assert.deepEqual(calls(), []);
  });

  test("--checks-file without --draft names no draft, and a run with nothing skipped names none either", () => {
    const skippedRun = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("d2.json", checks(["b", "skipping"], ["a", "pass"])),
    ]);
    assert.equal(field(skippedRun, "draft"), undefined);
    const allPass = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("d3.json", checks(["a", "pass"])),
      "--draft",
    ]);
    assert.equal(field(allPass, "draft"), undefined);
  });

  test("on GitHub a skipped check makes one gh pr view --json isDraft call: a draft is named", () => {
    answer("pr_view", '{"isDraft":true}');
    const r = liveRun(ghRow("a", "pass", 10), ghRow("b", "skipping", 10));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "draft"), true);
    assert.match(
      String(field(r, "ci_line")),
      /draft-only skips may run once the pull request is ready/,
    );
    assert.deepEqual(
      calls().filter((l) => l.startsWith("pr view")),
      ["pr view 12 --repo o/r --json isDraft"],
    );
  });

  test("on GitHub a pull request that is not a draft names no draft", () => {
    answer("pr_view", '{"isDraft":false}');
    const r = liveRun(ghRow("a", "pass", 10), ghRow("b", "skipping", 10));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "draft"), undefined);
  });

  test("on GitHub a failed isDraft call is silently no draft, and the verdict is unchanged", () => {
    answer("pr_view", "", 1);
    const r = liveRun(ghRow("a", "skipping", 10));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "skipped");
    assert.equal(field(r, "draft"), undefined);
    assert.deepEqual(
      envelope(r).findings.map((f) => f.rule),
      ["no-check-ran"],
    );
  });

  test("on GitHub with nothing skipped there is no isDraft call", () => {
    const r = liveRun(ghRow("a", "pass", 10));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls(), ["pr checks 12 --repo o/r --json name,bucket,link,workflow,event"]);
  });

  test("the live query asks for workflow and event as well", () => {
    liveRun(ghRow("a", "pass", 10));
    assert.deepEqual(prChecksCalls(), [
      "pr checks 12 --repo o/r --json name,bucket,link,workflow,event",
    ]);
  });

  test("a cancelled check of an older run is set aside: not counted, named in data.superseded, the human output says so", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(
      ghRow("build", "cancel", 10),
      ghRow("build", "pass", 11),
      ghRow("lint", "pass", 11),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.deepEqual(names(r, "superseded"), ["build"]);
    assert.deepEqual(bucketsByName(r), ["build=pass", "lint=pass"]);
    assert.equal(
      field(r, "ci_line"),
      "pass: 2 passed; 1 cancelled or skipped in a superseded run, not counted",
    );
    const human = run(skill, "ci-preflight", ["12", "--repo", "o/r"], withGh);
    assert.ok(human.stdout.split("\n").some((l) => /superseded/.test(l) && l.includes("build")));
    assert.ok(
      human.stdout
        .split("\n")
        .some((l) => l.includes("cancelled or skipped checks of a superseded run")),
    );
  });

  test("a skipped check of an older run is set aside like a cancelled one: not counted, named in data.superseded", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(
      ghRow("windows", "skipping", 10),
      ghRow("modules", "skipping", 10),
      ghRow("windows / windows-build", "pass", 11),
      ghRow("modules / modules-unit", "pass", 11),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.deepEqual(names(r, "superseded"), ["windows", "modules"]);
    assert.equal(field(r, "skipped"), undefined);
    assert.deepEqual(bucketsByName(r), [
      "windows / windows-build=pass",
      "modules / modules-unit=pass",
    ]);
    assert.equal(
      field(r, "ci_line"),
      "pass: 2 passed; 2 cancelled or skipped in a superseded run, not counted",
    );
    const human = run(skill, "ci-preflight", ["12", "--repo", "o/r"], withGh);
    assert.ok(
      human.stdout
        .split("\n")
        .some(
          (l) =>
            l.includes("cancelled or skipped checks of a superseded run") && l.includes("windows"),
        ),
    );
  });

  test("the newest run's skipped check still counts and is reported; only the older run's skip is set aside", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(
      ghRow("modules", "skipping", 10),
      ghRow("lint", "pass", 10),
      ghRow("windows", "skipping", 11),
      ghRow("lint", "pass", 11),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.deepEqual(names(r, "superseded"), ["modules"]);
    assert.deepEqual(names(r, "skipped"), ["windows"]);
    assert.equal(
      field(r, "ci_line"),
      "pass: 2 passed, 1 skipped (windows 1); 1 cancelled or skipped in a superseded run, not counted",
    );
  });

  test("a failed or passed check of an older run still counts; only its skipped check is set aside", () => {
    answer("run_view", '{"status":"completed"}');
    const failing = liveRun(
      ghRow("build", "fail", 10),
      ghRow("modules", "skipping", 10),
      ghRow("lint", "pass", 11),
    );
    assert.equal(failing.status, 1, failing.stderr);
    assert.equal(field(failing, "overall"), "fail");
    assert.equal(field(failing, "verdict_ceiling"), "REQUEST CHANGES");
    assert.deepEqual(names(failing, "superseded"), ["modules"]);
    assert.deepEqual(bucketsByName(failing), ["build=fail", "lint=pass"]);
    const passing = liveRun(
      ghRow("build", "pass", 10),
      ghRow("modules", "skipping", 10),
      ghRow("lint", "pass", 11),
    );
    assert.equal(passing.status, 0, passing.stderr);
    assert.equal(field(passing, "overall"), "pass");
    assert.deepEqual(names(passing, "superseded"), ["modules"]);
    assert.deepEqual(bucketsByName(passing), ["build=pass", "lint=pass"]);
  });

  test("a skipped check of an older run set aside while its replacing run is unfinished: pending, COMMENT, the run named", () => {
    answer("run_view", '{"status":"in_progress"}');
    const r = liveRun(ghRow("windows", "skipping", 10), ghRow("lint", "pass", 11));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "pending");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.deepEqual(names(r, "superseded"), ["windows"]);
    assert.deepEqual(bucketsByName(r), ["lint=pass", "CI (run 11 not finished)=pending"]);
    assert.deepEqual(runViews(), ["run view 11 --json status --repo o/r"]);
  });

  test("(a) cancel-on-failure: the newest run's cancelled checks still count as failing, whatever the older runs are", () => {
    const newest = [
      ghRow("lint", "fail", 12),
      ghRow("build", "cancel", 12),
      ghRow("test", "cancel", 12),
    ];
    const older: [string, Record<string, string>[], string[]][] = [
      ["no older run", [], []],
      ["an older run that passed", [ghRow("build", "pass", 10), ghRow("lint", "pass", 10)], []],
      [
        "an older run cancelled",
        [ghRow("build", "cancel", 10), ghRow("lint", "cancel", 10)],
        ["build", "lint"],
      ],
      ["an older run that failed", [ghRow("build", "fail", 10)], []],
    ];
    for (const [label, prior, superseded] of older) {
      const r = liveRun(...prior, ...newest);
      assert.equal(r.status, 1, label);
      assert.equal(field(r, "overall"), "fail", label);
      assert.equal(field(r, "verdict_ceiling"), "REQUEST CHANGES", label);
      const failing = (field(r, "checks") as { name: string; bucket: string }[])
        .filter((c) => c.bucket === "fail")
        .map((c) => c.name);
      assert.ok(
        ["build", "lint", "test"].every((n) => failing.includes(n)),
        `${label}: the cancelled checks of the newest run must count as fail, got ${failing.join(",")}`,
      );
      assert.deepEqual(names(r, "superseded"), superseded, label);
    }
  });

  test("(b) a cancelled check of an older run set aside while the newer run is pending: overall pending, never pass", () => {
    const r = liveRun(
      ghRow("build", "cancel", 11),
      ghRow("lint", "pass", 11),
      ghRow("build", "pending", 12),
      ghRow("lint", "pass", 12),
    );
    assert.equal(r.status, 1, r.stderr);
    assert.notEqual(field(r, "overall"), "pass");
    assert.equal(field(r, "overall"), "pending");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.deepEqual(names(r, "superseded"), ["build"]);
  });

  test("(b) the same while the newer run only skips: overall skipped, never pass", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(ghRow("build", "cancel", 11), ghRow("build", "skipping", 12));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "skipped");
  });

  test("a failed check of an older run still counts", () => {
    const r = liveRun(ghRow("build", "fail", 10), ghRow("build", "pass", 11));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "fail");
    assert.equal(field(r, "superseded"), undefined);
  });

  test("without a workflow, an event or a run in the link nothing is set aside", () => {
    const noWorkflow = liveRun(
      {
        name: "build",
        bucket: "cancel",
        link: "https://github.com/o/r/actions/runs/10/job/1",
        event: "pull_request",
      },
      ghRow("build", "pass", 11),
    );
    assert.equal(noWorkflow.status, 1, noWorkflow.stderr);
    assert.equal(field(noWorkflow, "overall"), "fail");
    assert.equal(field(noWorkflow, "superseded"), undefined);
    const noRun = liveRun(
      {
        name: "build",
        bucket: "cancel",
        link: "https://ci.example.org/build/7",
        workflow: "CI",
        event: "pull_request",
      },
      ghRow("build", "pass", 11),
    );
    assert.equal(field(noRun, "overall"), "fail");
    assert.equal(field(noRun, "superseded"), undefined);
  });

  test("runs of another event are another group: the cancelled check stays", () => {
    const r = liveRun(
      ghRow("build", "cancel", 10, "CI", "push"),
      ghRow("build", "pass", 11, "CI", "pull_request"),
    );
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "fail");
    assert.equal(field(r, "superseded"), undefined);
  });

  test("run ids compare as numbers: run 9 is older than run 10", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(ghRow("build", "cancel", 9), ghRow("build", "pass", 10));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(names(r, "superseded"), ["build"]);
  });

  test("the set-aside rule also reads a checks file that carries workflow, event and link", () => {
    const f = file(
      "sup1.json",
      JSON.stringify([ghRow("build", "cancel", 10), ghRow("build", "pass", 11)]),
    );
    const r = run(skill, "ci-preflight", ["--json", "--checks-file", f]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(names(r, "superseded"), ["build"]);
    assert.deepEqual(calls(), []);
  });

  test("ci_line lists the skipped groups right after the skipped count, before the failed and pending counts (i1-F1)", () => {
    const failing = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file(
        "l1.json",
        checks(
          ["a", "pass"],
          ["governance / g1", "skipping"],
          ["governance / g2", "skipping"],
          ["d", "fail"],
        ),
      ),
    ]);
    assert.equal(field(failing, "ci_line"), "fail: 1 passed, 2 skipped (governance 2), 1 failed");
    const pending = run(skill, "ci-preflight", [
      "--json",
      "--checks-file",
      file("l2.json", checks(["a", "pass"], ["governance / g1", "skipping"], ["d", "pending"])),
    ]);
    assert.equal(
      field(pending, "ci_line"),
      "pending: 1 passed, 1 skipped (governance 1), 1 pending",
    );
  });

  // Build 11 was cancelled by build 12, which has created its build check and none of the jobs that
  // depend on it yet: nothing kept fails or pends, so the list alone would read as a pass (i1-F2).
  const replaced = (): Record<string, string>[] => [
    ghRow("build", "cancel", 11),
    ghRow("build", "pass", 12),
  ];
  const runViews = (): string[] => calls().filter((l) => l.startsWith("run view"));
  const prChecksRuns = (): string[] => calls().filter((l) => l.startsWith("pr checks"));

  test("a superseded run whose replacing run is not completed: pending, COMMENT, exit 1, the run named (i1-F2)", () => {
    answer("run_view", '{"status":"in_progress"}');
    const r = liveRun(...replaced());
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "pending");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.deepEqual(bucketsByName(r), ["build=pass", "CI (run 12 not finished)=pending"]);
    assert.deepEqual(names(r, "superseded"), ["build"]);
    assert.ok(
      envelope(r).findings.some(
        (f) => f.rule === "check-pending" && f.message.includes("CI (run 12 not finished)"),
      ),
    );
    assert.deepEqual(runViews(), ["run view 12 --json status --repo o/r"]);
  });

  test("a superseded run whose replacing run completed: the pass stands, exit 0, APPROVE, one status call (i1-F2)", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(...replaced());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(field(r, "verdict_ceiling"), "APPROVE");
    assert.deepEqual(runViews(), ["run view 12 --json status --repo o/r"]);
  });

  test("a failed status call is pending, and the finding names the run (i1-F2)", () => {
    answer("run_view", "", 1);
    const r = liveRun(...replaced());
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "pending");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.ok(envelope(r).findings.some((f) => f.message.includes("CI (run 12")));
  });

  test("a status answer that is not JSON, or has no status, is pending too (i1-F2)", () => {
    for (const out of ["not json", '{"conclusion":"success"}']) {
      answer("run_view", out);
      const r = liveRun(...replaced());
      assert.equal(r.status, 1, out);
      assert.equal(field(r, "overall"), "pending", out);
    }
  });

  test("no status call when a kept check fails, or when nothing was set aside (i1-F2)", () => {
    answer("run_view", '{"status":"in_progress"}');
    const failingBeside = liveRun(
      ghRow("build", "cancel", 11),
      ghRow("build", "pass", 12),
      ghRow("lint", "fail", 12),
    );
    assert.equal(field(failingBeside, "overall"), "fail");
    const nothingSetAside = liveRun(ghRow("build", "pass", 12));
    assert.equal(field(nothingSetAside, "overall"), "pass");
    assert.deepEqual(runViews(), []);
  });

  test("a kept check that pends still gets the status call: the replacing run is asked too (i1-F4)", () => {
    answer("run_view", '{"status":"in_progress"}');
    const pendingBeside = liveRun(ghRow("build", "cancel", 11), ghRow("build", "pending", 12));
    assert.equal(field(pendingBeside, "overall"), "pending");
    assert.deepEqual(runViews(), ["run view 12 --json status --repo o/r"]);
  });

  test("a kept ghost check does not hide an unfinished replacing run: the run is asked, pending, COMMENT (i1-F4)", () => {
    // The ghost check's run is completed/success and the merge state is CLEAN, so it resolves; the
    // replacing run of the superseded build is still in progress, so the result cannot be a pass.
    answer(
      "pr_checks",
      JSON.stringify([
        ghRow("build", "cancel", 11),
        ghRow("build", "pass", 12),
        { ...ghRow("lint", "pending", 30, "Lint"), run: "completed/success" },
      ]),
    );
    answer("run_view", '{"status":"in_progress"}');
    const r = run(
      skill,
      "ci-preflight",
      ["12", "--repo", "o/r", "--merge-state", "CLEAN", "--json"],
      withGh,
    );
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "pending");
    assert.equal(field(r, "verdict_ceiling"), "COMMENT");
    assert.deepEqual(bucketsByName(r), [
      "build=pass",
      "lint=ghost",
      "CI (run 12 not finished)=pending",
    ]);
    assert.deepEqual(runViews(), ["run view 12 --json status --repo o/r"]);
  });

  test("one status call per group that had a check set aside, for the newest run of that group (i1-F2)", () => {
    answer("run_view", '{"status":"completed"}');
    const r = liveRun(
      ghRow("build", "cancel", 11),
      ghRow("build", "pass", 12),
      ghRow("docs", "cancel", 20, "Docs", "push"),
      ghRow("docs", "pass", 21, "Docs", "push"),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(runViews(), [
      "run view 12 --json status --repo o/r",
      "run view 21 --json status --repo o/r",
    ]);
  });

  test("--wait repeats the pull request query and the status call while the replacing run is unfinished (i1-F2)", () => {
    fs.writeFileSync(path.join(gh.state, "pr_checks.1.out"), JSON.stringify(replaced()));
    fs.writeFileSync(path.join(gh.state, "pr_checks.2.out"), JSON.stringify(replaced()));
    fs.writeFileSync(path.join(gh.state, "run_view.1.out"), '{"status":"in_progress"}');
    fs.writeFileSync(path.join(gh.state, "run_view.2.out"), '{"status":"completed"}');
    const r = run(
      skill,
      "ci-preflight",
      ["12", "--repo", "o/r", "--wait", "3", "--interval", "1", "--json"],
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(field(r, "overall"), "pass");
    assert.equal(prChecksRuns().length, 2);
    assert.equal(runViews().length, 2);
  });

  test("--wait stops at the attempt limit with the replacing run still queued: pending (i1-F2)", () => {
    answer("pr_checks", JSON.stringify(replaced()));
    answer("run_view", '{"status":"queued"}');
    const r = run(
      skill,
      "ci-preflight",
      ["12", "--repo", "o/r", "--wait", "2", "--interval", "1", "--json"],
      withGh,
    );
    assert.equal(r.status, 1, r.stderr);
    assert.equal(field(r, "overall"), "pending");
    assert.equal(prChecksRuns().length, 2);
    assert.equal(runViews().length, 2);
  });
});

describe("iter-label", () => {
  test("one iter label: its number, nothing changed, no call", () => {
    const f = file("l1.json", JSON.stringify(["bug", "iter:3"]));
    const r = run(skill, "iter-label", ["--labels-file", f, "--json"]);
    assert.equal(r.status, 0);
    assert.deepEqual(envelope(r).data, { iter: 3, applied: false });
    assert.deepEqual(calls(), []);
  });
  test("several iter labels: the highest wins and a warning is reported", () => {
    const f = file("l2.json", JSON.stringify([{ name: "iter:1" }, { name: "iter:4" }]));
    const env = envelope(run(skill, "iter-label", ["--labels-file", f, "--json"]));
    assert.equal(env.data?.["iter"], 4);
    assert.equal(env.findings[0]?.severity, "warning");
  });
  test("no iter label: iter:1 is added through gh pr edit --add-label", () => {
    answer("pr_view", JSON.stringify({ labels: [{ name: "bug" }] }));
    const r = run(skill, "iter-label", ["12", "--repo", "o/r", "--json"], withGh);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(envelope(r).data, { iter: 1, applied: true });
    assert.ok(calls().includes("pr edit 12 --repo o/r --add-label iter:1"));
  });
  test("--dry-run prints the command and runs no edit", () => {
    answer("pr_view", JSON.stringify({ labels: [] }));
    const r = run(skill, "iter-label", ["12", "--dry-run", "--json"], withGh);
    assert.equal(r.status, 0);
    assert.match(String(envelope(r).data?.["command"]), /gh pr edit 12 --add-label iter:1/);
    assert.ok(!calls().some((c) => c.startsWith("pr edit")));
  });
  test("a refused label edit exits 3 with no ordinal", () => {
    answer("pr_view", JSON.stringify({ labels: [] }));
    answer("pr_edit", "", 1);
    const r = run(skill, "iter-label", ["12", "--json"], withGh);
    assert.equal(r.status, 3);
    assert.equal(envelope(r).data, null);
  });
  test("no pull request number exits 2", () => {
    assert.equal(run(skill, "iter-label", []).status, 2);
  });
});

const APPROVE = "## Verdict: APPROVE\nseat: review/1\n\nbody\n";
describe("post-verdict", () => {
  const args = (body: string, extra: string[]): string[] => ["12", "--body-file", body, ...extra];
  test("the same identity posts a plain comment, never a review event", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("v1.md", APPROVE), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "a",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    const env = envelope(r);
    assert.equal(env.data?.["rung"], "comment");
    assert.equal(env.data?.["posted"], true);
    assert.ok(calls().some((c) => c.startsWith("pr comment 12 --body-file")));
    assert.ok(!calls().some((c) => c.startsWith("pr review")));
  });
  test("distinct identities post a formal review with the matching event", () => {
    for (const [ev, flag] of [
      ["approve", "--approve"],
      ["request-changes", "--request-changes"],
      ["comment", "--comment"],
    ]) {
      fs.rmSync(path.join(gh.state, "calls.log"), { force: true });
      const r = run(
        skill,
        "post-verdict",
        args(file("v2.md", "seat: review/1\n"), [
          "--event",
          ev as string,
          "--login",
          "a",
          "--author",
          "b",
        ]),
        withGh,
      );
      assert.equal(r.status, 0, r.stderr);
      assert.ok(
        calls().some((c) => c.startsWith("pr review 12") && c.includes(flag as string)),
        ev,
      );
    }
  });
  test("with the same identity a body without the matching Verdict header is refused (exit 1)", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("v3.md", "seat: review/1\n"), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "a",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 1);
    assert.equal(envelope(r).findings[0]?.rule, "verdict-header");
    assert.deepEqual(calls(), []);
  });
  test("the underscore spelling of the verdict is refused, and the refusal names the spelling to write (#2586)", () => {
    const body = file("v4.md", "## Verdict: REQUEST_CHANGES\nseat: review/1\n\nbody\n");
    const r = run(
      skill,
      "post-verdict",
      args(body, ["--event", "request-changes", "--login", "a", "--author", "a", "--json"]),
      withGh,
    );
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(
      envelope(r).findings[0]?.message ?? "",
      /REQUEST CHANGES with a space, not REQUEST_CHANGES/,
    );
    assert.deepEqual(calls(), []);
  });
  test("one draft works for both transports: the seat line is placed for the rung", () => {
    const seatFirst = "seat: review/7\n\n## Verdict: APPROVE\n\nBody.\n";
    const headerFirst = "## Verdict: APPROVE\nseat: review/7\n\nBody.\n";
    const posted = (): string => fs.readFileSync(path.join(gh.state, "body.last"), "utf8");
    // same identity (comment): a seat-first draft is reordered instead of refused
    const c = run(
      skill,
      "post-verdict",
      args(file("n1.md", seatFirst), ["--event", "approve", "--login", "a", "--author", "a"]),
      withGh,
    );
    assert.equal(c.status, 0, c.stderr);
    assert.ok(calls().some((l) => l.startsWith("pr comment 12")));
    assert.equal(posted(), headerFirst);
    // distinct identities (formal review): a header-first draft gets the seat line first
    fs.rmSync(path.join(gh.state, "calls.log"), { force: true });
    const r = run(
      skill,
      "post-verdict",
      args(file("n2.md", headerFirst), ["--event", "approve", "--login", "a", "--author", "b"]),
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.ok(calls().some((l) => l.startsWith("pr review 12")));
    assert.equal(posted(), "seat: review/7\n\n## Verdict: APPROVE\n\nBody.\n");
  });
  test("a normalised dry run leaves no temp file and shows the original body path", () => {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("post-verdict-")).length;
    const body = file("n4.md", "seat: review/7\n\n## Verdict: APPROVE\n");
    const r = run(
      skill,
      "post-verdict",
      args(body, ["--event", "approve", "--login", "a", "--author", "a", "--dry-run", "--json"]),
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.ok(String(envelope(r).data?.["command"]).includes(body));
    const after = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("post-verdict-")).length;
    assert.equal(after, before);
  });
  test("a seat line buried deep in the body is never moved", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("n3.md", "## Verdict: APPROVE\n\nText.\nMore.\nseat: review/7\n"), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "a",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      fs.readFileSync(path.join(gh.state, "body.last"), "utf8"),
      "## Verdict: APPROVE\n\nText.\nMore.\nseat: review/7\n",
    );
  });
  test("the header must match the event", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("v4.md", APPROVE), ["--event", "request-changes", "--login", "a", "--author", "a"]),
      withGh,
    );
    assert.equal(r.status, 1);
  });
  test("a body over 12288 bytes is refused whatever the transport (exit 1)", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("big.md", `${APPROVE}${"x".repeat(12300)}`), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "b",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 1);
    assert.equal(envelope(r).findings[0]?.rule, "body-size");
  });
  test("--dry-run prints the command and runs no write", () => {
    const r = run(
      skill,
      "post-verdict",
      args(file("v5.md", APPROVE), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "a",
        "--dry-run",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 0);
    assert.equal(envelope(r).data?.["posted"], false);
    assert.deepEqual(calls(), []);
  });
  test("the identities are looked up through gh when not given", () => {
    answer("api_user", "me\n");
    answer("pr_view", "me\n");
    const r = run(
      skill,
      "post-verdict",
      args(file("v6.md", APPROVE), ["--event", "approve", "--json"]),
      withGh,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(envelope(r).data?.["rung"], "comment");
    assert.ok(calls().some((c) => c.startsWith("api user")));
  });
  test("a refused post exits 3 with rung denied and says to return the verdict", () => {
    answer("pr_comment", "", 1);
    const r = run(
      skill,
      "post-verdict",
      args(file("v7.md", APPROVE), [
        "--event",
        "approve",
        "--login",
        "a",
        "--author",
        "a",
        "--json",
      ]),
      withGh,
    );
    assert.equal(r.status, 3);
    assert.equal(envelope(r).data?.["rung"], "denied");
    assert.match(envelope(r).findings[0]?.message ?? "", /return the verdict to the orchestrator/);
  });
  test("an unreadable body exits 3; a missing event exits 2", () => {
    assert.equal(
      run(
        skill,
        "post-verdict",
        args(path.join(work, "gone.md"), ["--event", "approve", "--login", "a", "--author", "a"]),
        withGh,
      ).status,
      3,
    );
    assert.equal(
      run(
        skill,
        "post-verdict",
        args(file("v8.md", APPROVE), ["--login", "a", "--author", "a"]),
        withGh,
      ).status,
      2,
    );
  });
});

const verdict = (lines: string[]): string => `${lines.join("\n")}\n`;
const GOOD = verdict([
  "## Verdict: REQUEST CHANGES",
  "seat: review/1892",
  "",
  "**Finding 1 (i2-F1)**",
  "",
  "class: tech",
  "text",
  "",
  "**Finding 2 (i2-F2)**",
  "",
  "class: arch",
  "text",
]);
const lint = (body: string, extra: string[] = ["--surface", "review"]) =>
  run(skill, "lint-verdict", [...extra, "--json", file("verdict.md", body)]);
describe("lint-verdict", () => {
  test("a well-formed review verdict passes (exit 0)", () => {
    const r = lint(GOOD, ["--surface", "review", "--ordinal", "2"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).findings, []);
  });
  test("a verdict without findings passes", () => {
    assert.equal(lint("## Verdict: APPROVE\nseat: review/5\n\nok\n").status, 0);
  });
  test("a finding with no class line is reported and names its identifier", () => {
    const r = lint(GOOD.replace("class: arch\n", ""));
    assert.equal(r.status, 1);
    const f = envelope(r).findings.find((x) => x.rule === "class-missing");
    assert.match(f?.message ?? "", /i2-F2/);
  });
  test("an unknown class value and a duplicated class line are reported", () => {
    assert.ok(
      envelope(lint(GOOD.replace("class: tech", "class: minor"))).findings.some(
        (f) => f.rule === "class-value",
      ),
    );
    assert.ok(
      envelope(lint(GOOD.replace("class: tech", "class: tech\nclass: arch"))).findings.some(
        (f) => f.rule === "class-duplicate",
      ),
    );
  });
  test("an identifier of the wrong surface, a repeated one and a wrong ordinal are reported", () => {
    assert.ok(
      envelope(lint(GOOD.replace("i2-F1", "s2-F1"))).findings.some((f) => f.rule === "id-format"),
    );
    assert.ok(
      envelope(lint(GOOD.replace("i2-F2", "i2-F1"))).findings.some(
        (f) => f.rule === "id-duplicate",
      ),
    );
    assert.ok(
      envelope(lint(GOOD, ["--surface", "review", "--ordinal", "3"])).findings.some(
        (f) => f.rule === "id-ordinal",
      ),
    );
  });
  test("a lowercase sub-finding suffix is accepted on the plan surface", () => {
    const body = verdict([
      "### Verdict: APPROVE",
      "seat: plan/1892",
      "",
      "**Finding 1 (v1-F2a)**",
      "",
      "class: tech",
      "x",
    ]);
    assert.equal(lint(body, ["--surface", "plan"]).status, 0);
  });
  test("a missing, malformed or wrong-surface seat line is reported", () => {
    assert.ok(envelope(lint("## Verdict: APPROVE\n")).findings.some((f) => f.rule === "seat-line"));
    assert.ok(
      envelope(lint("## Verdict: APPROVE\nseat: nonsense\n")).findings.some(
        (f) => f.rule === "seat-line",
      ),
    );
    assert.ok(
      envelope(lint("## Verdict: APPROVE\nseat: plan/1\n")).findings.some(
        (f) => f.rule === "seat-surface",
      ),
    );
  });
  test("--prior-ids requires each prior identifier in the audit, a sub-finding counting for its parent", () => {
    const body = verdict([
      "## Verdict: APPROVE",
      "seat: review/1",
      "",
      "audit: i1-F1 addressed, i1-F2a addressed",
    ]);
    assert.equal(lint(body, ["--surface", "review", "--prior-ids", "i1-F1,i1-F2"]).status, 0);
    const missing = lint(body, ["--surface", "review", "--prior-ids", "i1-F1,i1-F3"]);
    assert.equal(missing.status, 1);
    assert.ok(
      envelope(missing).findings.some(
        (f) => f.rule === "prior-audit" && f.message.includes("i1-F3"),
      ),
    );
  });
  test("a prior-finding reference in the audit section is not a finding header (specs, ordinal 2)", () => {
    const body = verdict([
      "## Verdict: REQUEST CHANGES",
      "seat: specs/1892",
      "",
      "### Prior-finding audit",
      "",
      "- **s1-F1** (class spec): accepted as fixed",
      "- **Finding 1 (s1-F2)**: accepted as fixed",
      "",
      "## Findings",
      "",
      "**s2-F1**",
      "",
      "class: tech",
      "text",
    ]);
    const r = lint(body, ["--surface", "specs", "--ordinal", "2", "--prior-ids", "s1-F1"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).findings, []);
  });
  test("without --prior-ids, a lower-ordinal id in the audit section is still a reference", () => {
    const body = verdict([
      "## Verdict: REQUEST CHANGES",
      "seat: specs/1892",
      "",
      "### Prior-finding audit",
      "",
      "- **s1-F1** (class spec): accepted as fixed",
      "- **Finding 1 (s1-F2)**: accepted as fixed",
      "",
      "## Findings",
      "",
      "**s2-F1**",
      "",
      "class: tech",
      "text",
    ]);
    assert.equal(lint(body, ["--surface", "specs", "--ordinal", "2"]).status, 0);
  });
  test("a finding with the wrong ordinal outside the audit is still reported as id-ordinal", () => {
    const body = verdict([
      "## Verdict: REQUEST CHANGES",
      "seat: specs/1892",
      "",
      "### Prior-finding audit",
      "",
      "- **s1-F1** (class spec): accepted as fixed",
      "",
      "## Findings",
      "",
      "**s3-F1**",
      "",
      "class: tech",
      "text",
    ]);
    const r = lint(body, ["--surface", "specs", "--ordinal", "2", "--prior-ids", "s1-F1"]);
    assert.equal(r.status, 1);
    const findings = envelope(r).findings;
    assert.ok(findings.some((f) => f.rule === "id-ordinal" && f.message.includes("s3-F1")));
    assert.ok(!findings.some((f) => f.message.includes("s1-F1")));
  });
  test("an identifier of the current ordinal filed in the audit section is still a finding header", () => {
    const body = verdict([
      "## Verdict: REQUEST CHANGES",
      "seat: specs/1892",
      "",
      "### Prior-finding audit",
      "",
      "- **s1-F1** (class spec): accepted as fixed",
      "- **s2-F9**: filed in the audit without a class line",
    ]);
    const r = lint(body, ["--surface", "specs", "--ordinal", "2", "--prior-ids", "s1-F1"]);
    assert.equal(r.status, 1);
    const findings = envelope(r).findings;
    assert.ok(findings.some((f) => f.rule === "class-missing" && f.message.includes("s2-F9")));
    assert.ok(!findings.some((f) => f.message.includes("s1-F1")));
  });
  test("a prior identifier with a sub-finding suffix is a reference anywhere in --prior-ids", () => {
    const body = verdict([
      "## Verdict: REQUEST CHANGES",
      "seat: specs/1892",
      "",
      "### Prior-finding audit",
      "",
      "- **s1-F1** (class spec): accepted as fixed",
      "",
      "## Findings",
      "",
      "**s1-F1a**",
      "",
      "class: spec",
      "text",
    ]);
    const r = lint(body, ["--surface", "specs", "--ordinal", "2", "--prior-ids", "s1-F1"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).findings, []);
  });
  test("--transport checks where the seat line sits", () => {
    const review = verdict(["seat: review/1", "", "body"]);
    assert.equal(lint(review, ["--surface", "review", "--transport", "review"]).status, 0);
    assert.equal(
      lint(`intro\n${review}`, ["--surface", "review", "--transport", "review"]).status,
      1,
    );
    const comment = verdict(["## Verdict: APPROVE", "seat: review/1"]);
    assert.equal(lint(comment, ["--surface", "review", "--transport", "comment"]).status, 0);
    assert.equal(
      lint(verdict(["## Verdict: APPROVE", "", "text", "seat: review/1"]), [
        "--surface",
        "review",
        "--transport",
        "comment",
      ]).status,
      1,
    );
    const plan = verdict([
      "## PLAN review of v1 — issue #1",
      "",
      "### Verdict: APPROVE",
      "seat: plan/1",
    ]);
    assert.equal(lint(plan, ["--surface", "plan", "--transport", "plan"]).status, 0);
  });
  test("text inside a code fence is ignored", () => {
    const body = verdict([
      "## Verdict: APPROVE",
      "seat: review/1",
      "",
      "```",
      "**Finding 1 (i1-F1)**",
      "```",
    ]);
    assert.equal(lint(body).status, 0);
  });
  // [surface, heading level its verdicts use]
  const SURFACES = [
    ["review", "##"],
    ["specs", "##"],
    ["plan", "###"],
  ] as const;
  const headed = (surface: string, level: string, word: string): string =>
    verdict([`${level} Verdict: ${word}`, `seat: ${surface}/1`, "", "body"]);

  // post-verdict.ts refuses these words, so the lint must not let them through.
  test("a Verdict heading with an unknown word is reported on every surface (exit 1)", () => {
    for (const [surface, level] of SURFACES)
      for (const word of ["REQUEST_CHANGES", "APPROVED"]) {
        const r = lint(headed(surface, level, word), ["--surface", surface]);
        assert.equal(r.status, 1, `${surface} ${word}: ${r.stdout}${r.stderr}`);
        assert.deepEqual(
          envelope(r).findings.map((f) => f.rule),
          ["verdict-word"],
          `${surface} ${word}`,
        );
      }
  });
  test("the three verdict words pass on every surface, with LF or CRLF line ends", () => {
    for (const [surface, level] of SURFACES)
      for (const word of ["APPROVE", "REQUEST CHANGES", "COMMENT"]) {
        const body = headed(surface, level, word);
        for (const text of [body, body.replaceAll("\n", "\r\n")]) {
          const r = lint(text, ["--surface", surface]);
          assert.equal(r.status, 0, `${surface} ${word}: ${r.stdout}${r.stderr}`);
        }
      }
  });
  test("the underscore spelling is refused with the spelling to write: REQUEST CHANGES, with a space (#2586)", () => {
    const r = lint(headed("review", "##", "REQUEST_CHANGES"), ["--surface", "review"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(
      envelope(r).findings[0]?.message ?? "",
      /write REQUEST CHANGES with a space, not REQUEST_CHANGES/,
    );
  });
  test("a body with no Verdict heading passes as before", () => {
    const r = lint("## PLAN review — issue #1\nseat: plan/1\n\nbody\n", ["--surface", "plan"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
  test("a Verdict line quoted in a code fence or in later prose is not a heading", () => {
    const body = verdict([
      "## Verdict: APPROVE",
      "seat: review/1",
      "",
      "```markdown",
      "## Verdict: REQUEST_CHANGES",
      "```",
      "",
      "The body wrote `## Verdict: REQUEST_CHANGES` where the script wants a space.",
      "Verdict: REQUEST_CHANGES is the event name, not a heading.",
      "**Verdict:** rejected",
    ]);
    const r = lint(body);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
  test("standard input is read with `-`; an unreadable input exits 3; no surface exits 2", () => {
    assert.equal(
      run(skill, "lint-verdict", ["--surface", "review", "-"], { input: GOOD }).status,
      0,
    );
    assert.equal(
      run(skill, "lint-verdict", ["--surface", "review", path.join(work, "gone.md")]).status,
      3,
    );
    assert.equal(run(skill, "lint-verdict", [file("x.md", GOOD)]).status, 2);
  });
});

// ---------------------------------------------------------------------------------------------
// #2587: the repository-local linters never run a tool the pull request could have supplied, a
// skip says why, and the base version is read at the merge-base. Every fixture is a git repository
// under the test root; the PATH of these runs holds node and git only (no markdownlint, oxlint, oxfmt).
// ---------------------------------------------------------------------------------------------
describe(
  "linters: repository-local tools, skip reasons and the base version (#2587)",
  { skip: process.platform === "win32" },
  () => {
    let REAL_GIT = "git";
    const TOOLS = { path: "" };
    before(() => {
      REAL_GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
      const bin = path.join(root, "tool-bin");
      fs.mkdirSync(bin);
      fs.symlinkSync(process.execPath, path.join(bin, "node"));
      fs.symlinkSync(REAL_GIT, path.join(bin, "git"));
      TOOLS.path = bin;
    });

    const gitIn = (cwd: string, ...args: string[]): string => {
      const r = spawnSync(REAL_GIT, args, {
        cwd,
        encoding: "utf8",
        env: {
          HOME: root,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@example.com",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@example.com",
        },
      });
      assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout;
    };
    let made = 0;
    const repoDir = (): string => {
      const dir = path.join(root, `repo-${made++}`);
      fs.mkdirSync(dir);
      gitIn(dir, "init", "-q", "-b", "main");
      return dir;
    };
    const put = (p: string, text: string): string => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
      return p;
    };
    const link = (target: string, at: string): void => {
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.symlinkSync(target, at);
    };
    let marked = 0;
    const markFile = (): string => path.join(root, `ran-${marked++}.txt`);

    /** A fake package of a repository-local tool: its bin entry records its argv in `mark`, prints `say`, exits `code`. */
    interface Fake {
      pkg: string;
      bin: string;
      entry: string;
      say: string;
      code: number;
      mark: string;
      nm?: string;
    }
    function fakePackage(dir: string, f: Fake): void {
      const nm = f.nm ?? "node_modules";
      const pkgDir = path.join(dir, nm, f.pkg);
      put(
        path.join(pkgDir, "package.json"),
        JSON.stringify({ name: f.pkg, version: "0.0.0", bin: { [f.bin]: f.entry } }),
      );
      const entry = put(
        path.join(pkgDir, f.entry),
        `#!${process.execPath}\n` +
          `require("node:fs").appendFileSync(${JSON.stringify(f.mark)}, process.argv.slice(2).join(" ") + "\\n");\n` +
          `process.stdout.write(${JSON.stringify(f.say)});\nprocess.exit(${f.code});\n`,
      );
      fs.chmodSync(entry, 0o755);
      // npm links the bin under node_modules/.bin as well: a fake that exists only there would prove nothing
      link(path.join("..", f.pkg, f.entry), path.join(dir, nm, ".bin", f.bin));
    }
    const MD = (mark: string): Fake => ({
      pkg: "markdownlint-cli",
      bin: "markdownlint",
      entry: "markdownlint.js",
      say: "local-ran\n",
      code: 1,
      mark,
    });
    const OXLINT = (mark: string): Fake => ({
      pkg: "oxlint",
      bin: "oxlint",
      entry: "bin/oxlint",
      say: '{"diagnostics":[]}\n',
      code: 0,
      mark,
    });
    const OXFMT = (mark: string): Fake => ({
      pkg: "oxfmt",
      bin: "oxfmt",
      entry: "bin/oxfmt",
      say: "",
      code: 0,
      mark,
    });
    const ranOf = (mark: string): string =>
      fs.existsSync(mark) ? fs.readFileSync(mark, "utf8") : "";

    /** Where a tracked node_modules can sit: builds the fakes there and returns the pathspecs to track. */
    const VARIANTS: { name: string; build: (dir: string, fakes: Fake[]) => string[] }[] = [
      {
        name: "a tracked node_modules symbolic link",
        build: (dir, fakes) => {
          for (const f of fakes) fakePackage(path.join(dir, "vendor"), f);
          link(path.join("vendor", "node_modules"), path.join(dir, "node_modules"));
          return ["node_modules"];
        },
      },
      {
        name: "a tracked file in a nested node_modules",
        build: (dir, fakes) => {
          for (const f of fakes) fakePackage(path.join(dir, "packages", "app"), f);
          return ["-A"];
        },
      },
      {
        name: "a case-variant node_modules",
        build: (dir, fakes) => {
          for (const f of fakes) fakePackage(path.join(dir, "x"), { ...f, nm: "Node_Modules" });
          return ["-A"];
        },
      },
      {
        name: "a tracked nested symbolic link named node_modules",
        build: (dir, fakes) => {
          for (const f of fakes) fakePackage(path.join(dir, "vendor"), f);
          link(path.join("..", "vendor", "node_modules"), path.join(dir, "lib", "node_modules"));
          return ["lib/node_modules"];
        },
      },
    ];

    describe("lint-markdown", () => {
      test("a repository-local markdownlint runs when PATH has none, and its finding is reported (#2587)", () => {
        const dir = repoDir();
        const mark = markFile();
        fakePackage(dir, MD(mark));
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.message, "local-ran");
        assert.equal(ranOf(mark), "a.md\n");
      });

      test("a markdownlint on PATH wins, and no repository-local copy is consulted (#2587)", () => {
        const dir = repoDir();
        const mark = markFile();
        fakePackage(dir, MD(mark));
        const stub = path.join(root, "path-tool");
        fs.mkdirSync(stub);
        const exe = put(path.join(stub, "markdownlint"), "#!/bin/sh\necho path-ran\nexit 1\n");
        fs.chmodSync(exe, 0o755);
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], {
          cwd: dir,
          path: `${stub}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.message, "path-ran");
        assert.equal(fs.existsSync(mark), false);
      });

      for (const v of VARIANTS) {
        test(`a repository-local copy under ${v.name} is never run; the skip says why (#2587)`, () => {
          const dir = repoDir();
          const mark = markFile();
          gitIn(dir, "add", ...v.build(dir, [MD(mark)]));
          put(path.join(dir, "a.md"), "# a\n");
          const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
          assert.equal(r.status, 0, r.stdout + r.stderr);
          assert.equal(envelope(r).findings[0]?.rule, "tool-refused");
          assert.match(
            envelope(r).findings[0]?.message ?? "",
            /because node_modules is tracked by git/,
          );
          assert.match(r.stderr, /because node_modules is tracked by git/);
          assert.equal(fs.existsSync(mark), false, "the tracked tool ran");
          const strict = run(skill, "lint-markdown", ["--json", "--require-tools", "a.md"], {
            cwd: dir,
            ...TOOLS,
          });
          assert.equal(strict.status, 3, strict.stdout + strict.stderr);
          assert.equal(fs.existsSync(mark), false, "the tracked tool ran under --require-tools");
        });
      }

      test("a tracked node_modules is refused from a subdirectory of the repository too (#2587)", () => {
        const dir = repoDir();
        const mark = markFile();
        gitIn(dir, "add", ...(VARIANTS[0] as (typeof VARIANTS)[number]).build(dir, [MD(mark)]));
        put(path.join(dir, "sub", "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], {
          cwd: path.join(dir, "sub"),
          ...TOOLS,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.rule, "tool-refused");
        assert.equal(fs.existsSync(mark), false, "the tracked tool ran from a subdirectory");
      });

      test("when git cannot list the tracked files the repository-local copy is not used, and the skip says so (#2587)", () => {
        const dir = path.join(root, "not-a-repo");
        fs.mkdirSync(dir);
        const mark = markFile();
        fakePackage(dir, MD(mark));
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.rule, "tool-refused");
        assert.match(
          envelope(r).findings[0]?.message ?? "",
          /git could not list the tracked files/,
        );
        assert.equal(fs.existsSync(mark), false, "the copy ran without git");
        const strict = run(skill, "lint-markdown", ["--json", "--require-tools", "a.md"], {
          cwd: dir,
          ...TOOLS,
        });
        assert.equal(strict.status, 3);
      });

      test("with nothing installed the skip is a plain 'not found', never a refusal (#2587)", () => {
        const dir = path.join(root, "empty-tree");
        fs.mkdirSync(dir);
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.rule, "tool-unavailable");
        assert.match(envelope(r).findings[0]?.message ?? "", /^markdownlint not found/);
      });

      test("a repository-local markdownlint in the working directory's node_modules runs from a subdirectory (#2597 i1-F5)", () => {
        const dir = repoDir();
        const sub = path.join(dir, "front");
        const mark = markFile();
        fakePackage(sub, MD(mark));
        put(path.join(sub, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: sub, ...TOOLS });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.message, "local-ran");
        assert.equal(ranOf(mark), "a.md\n");
      });

      test("a repository-local markdownlint above the repository's toplevel is never used (#2597 i1-F5)", () => {
        const above = path.join(root, "above");
        const dir = path.join(above, "repo");
        fs.mkdirSync(dir, { recursive: true });
        gitIn(dir, "init", "-q", "-b", "main");
        const mark = markFile();
        fakePackage(above, MD(mark));
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.rule, "tool-unavailable");
        assert.equal(fs.existsSync(mark), false, "a copy above the toplevel ran");
      });

      test("a markdownlint on PATH inside a tracked node_modules is refused by the same guard (#2597 i1-F3)", () => {
        const dir = repoDir();
        const mark = markFile();
        const pkgRoot = path.join(dir, "packages", "app");
        fakePackage(pkgRoot, MD(mark));
        gitIn(dir, "add", "-A");
        put(path.join(dir, "a.md"), "# a\n");
        const bin = path.join(pkgRoot, "node_modules", ".bin");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], {
          cwd: dir,
          path: `${bin}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.rule, "tool-refused");
        assert.match(
          envelope(r).findings[0]?.message ?? "",
          /because node_modules is tracked by git/,
        );
        assert.equal(fs.existsSync(mark), false, "the PATH copy inside a tracked node_modules ran");
      });

      test("a markdownlint on PATH inside an untracked node_modules is used, as before (#2597 i1-F3)", () => {
        const dir = repoDir();
        const mark = markFile();
        const pkgRoot = path.join(dir, "packages", "app");
        fakePackage(pkgRoot, MD(mark));
        put(path.join(dir, "a.md"), "# a\n");
        const bin = path.join(pkgRoot, "node_modules", ".bin");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], {
          cwd: dir,
          path: `${bin}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(envelope(r).findings[0]?.message, "local-ran");
        assert.equal(ranOf(mark), "a.md\n");
      });

      test("a bin entry that leaves its package is not run, and the skip says so (#2587)", () => {
        const dir = repoDir();
        const mark = markFile();
        put(
          path.join(dir, "node_modules", "markdownlint-cli", "package.json"),
          JSON.stringify({ name: "markdownlint-cli", bin: { markdownlint: "../escape.js" } }),
        );
        put(
          path.join(dir, "node_modules", "escape.js"),
          `require("node:fs").appendFileSync(${JSON.stringify(mark)}, "ran\\n");\n`,
        );
        put(path.join(dir, "a.md"), "# a\n");
        const r = run(skill, "lint-markdown", ["--json", "a.md"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(envelope(r).findings[0]?.message ?? "", /outside its package/);
        assert.equal(fs.existsSync(mark), false, "the escaping entry ran");
      });
    });

    describe("lint-typescript", () => {
      test("repository-local oxlint and oxfmt run from their package bin entries, with no .bin link (#2587)", () => {
        const dir = repoDir();
        const lintMark = markFile();
        const fmtMark = markFile();
        fakePackage(dir, OXLINT(lintMark));
        fakePackage(dir, OXFMT(fmtMark));
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(ranOf(lintMark), /--type-aware --format=json a\.ts/);
        assert.match(ranOf(fmtMark), /--list-different/);
      });

      for (const v of VARIANTS) {
        test(`repository-local oxlint and oxfmt under ${v.name} are never run; the skip says why (#2587)`, () => {
          const dir = repoDir();
          const lintMark = markFile();
          const fmtMark = markFile();
          gitIn(dir, "add", ...v.build(dir, [OXLINT(lintMark), OXFMT(fmtMark)]));
          put(path.join(dir, "a.ts"), "export const a = 1;\n");
          const r = run(skill, "lint-typescript", ["--json", "a.ts"], { cwd: dir, ...TOOLS });
          assert.equal(r.status, 0, r.stdout + r.stderr);
          const refused = envelope(r).findings.filter((f) => f.rule === "tool-refused");
          assert.equal(refused.length, 2, r.stdout + r.stderr);
          for (const f of refused)
            assert.match(f.message, /because node_modules is tracked by git/);
          assert.equal(fs.existsSync(lintMark), false, "the tracked oxlint ran");
          assert.equal(fs.existsSync(fmtMark), false, "the tracked oxfmt ran");
          const strict = run(skill, "lint-typescript", ["--json", "--require-tools", "a.ts"], {
            cwd: dir,
            ...TOOLS,
          });
          assert.equal(strict.status, 3, strict.stdout + strict.stderr);
        });
      }

      test("repository-local oxlint and oxfmt in a subdirectory's node_modules run from that subdirectory (#2597 i1-F5)", () => {
        const dir = repoDir();
        const sub = path.join(dir, "front");
        const lintMark = markFile();
        const fmtMark = markFile();
        fakePackage(sub, OXLINT(lintMark));
        fakePackage(sub, OXFMT(fmtMark));
        put(path.join(sub, "a.ts"), "export const a = 1;\n");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], { cwd: sub, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(ranOf(lintMark), /--type-aware/);
        assert.match(ranOf(fmtMark), /--list-different/);
      });

      test("repository-local oxlint above the repository's toplevel is never used (#2597 i1-F5)", () => {
        const above = path.join(root, "above-ts");
        const dir = path.join(above, "repo");
        fs.mkdirSync(dir, { recursive: true });
        gitIn(dir, "init", "-q", "-b", "main");
        const lintMark = markFile();
        fakePackage(above, OXLINT(lintMark));
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.equal(fs.existsSync(lintMark), false, "a copy above the toplevel ran");
      });

      test("oxlint and oxfmt on PATH inside a tracked node_modules are refused by the same guard (#2597 i1-F3)", () => {
        const dir = repoDir();
        const pkgRoot = path.join(dir, "packages", "app");
        const lintMark = markFile();
        const fmtMark = markFile();
        fakePackage(pkgRoot, OXLINT(lintMark));
        fakePackage(pkgRoot, OXFMT(fmtMark));
        gitIn(dir, "add", "-A");
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const bin = path.join(pkgRoot, "node_modules", ".bin");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], {
          cwd: dir,
          path: `${bin}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const refused = envelope(r).findings.filter((f) => f.rule === "tool-refused");
        assert.equal(refused.length, 2, r.stdout + r.stderr);
        for (const f of refused) assert.match(f.message, /because node_modules is tracked by git/);
        assert.equal(fs.existsSync(lintMark), false, "the PATH oxlint inside node_modules ran");
        assert.equal(fs.existsSync(fmtMark), false, "the PATH oxfmt inside node_modules ran");
      });

      test("a PATH copy refused beside a refused repository-local copy is named as refused on PATH, never as missing (#2597 i1-F7)", () => {
        const dir = repoDir();
        const lintMark = markFile();
        const fmtMark = markFile();
        fakePackage(dir, OXLINT(lintMark));
        fakePackage(dir, OXFMT(fmtMark));
        gitIn(dir, "add", "-A");
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const bin = path.join(dir, "node_modules", ".bin");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], {
          cwd: dir,
          path: `${bin}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const refused = envelope(r).findings.filter((f) => f.rule === "tool-refused");
        assert.equal(refused.length, 2, r.stdout + r.stderr);
        for (const f of refused) {
          assert.match(
            f.message,
            /^(oxlint|oxfmt) on PATH was refused because node_modules is tracked by git/,
          );
          assert.doesNotMatch(f.message, /not found on PATH/);
        }
        assert.equal(fs.existsSync(lintMark), false, "the tracked oxlint ran");
        assert.equal(fs.existsSync(fmtMark), false, "the tracked oxfmt ran");
      });

      test("with both copies present the repository's oxlint runs before the one on PATH (documented order, #2597 i1-F2)", () => {
        const dir = repoDir();
        const localMark = markFile();
        const pathMark = markFile();
        const fmtMark = markFile();
        fakePackage(dir, OXLINT(localMark));
        fakePackage(dir, OXFMT(fmtMark));
        const stub = path.join(root, "oxlint-on-path");
        fs.mkdirSync(stub);
        const exe = put(
          path.join(stub, "oxlint"),
          `#!/bin/sh\necho ran >> "${pathMark}"\necho '{"diagnostics":[]}'\n`,
        );
        fs.chmodSync(exe, 0o755);
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], {
          cwd: dir,
          path: `${stub}${path.delimiter}${TOOLS.path}`,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(ranOf(localMark), /--type-aware/);
        assert.equal(
          fs.existsSync(pathMark),
          false,
          "the PATH oxlint ran although a local one exists",
        );
      });

      test("when git cannot list the tracked files, the repository-local tools are not used (#2587)", () => {
        const dir = path.join(root, "ts-not-a-repo");
        fs.mkdirSync(dir);
        const lintMark = markFile();
        fakePackage(dir, OXLINT(lintMark));
        put(path.join(dir, "a.ts"), "export const a = 1;\n");
        const r = run(skill, "lint-typescript", ["--json", "a.ts"], { cwd: dir, ...TOOLS });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stderr, /git could not list the tracked files/);
        assert.equal(fs.existsSync(lintMark), false, "the copy ran without git");
      });
    });

    describe("lint-skill", () => {
      const SKILL_MD = (version: string, body = ""): string =>
        `---\nname: demo\ndescription: "A demo skill."\nlicense: Apache-2.0\ncompatibility: "Node 24"\n` +
        `metadata:\n  provenance:\n    version: "${version}"\n---\n\n# Demo\n\n${body}\n`;
      const JS_YAML = (mark: string): Fake => ({
        pkg: "js-yaml",
        bin: "js-yaml",
        entry: "index.js",
        say: "",
        code: 0,
        mark,
      });
      const fakeYaml = (dir: string, mark: string, nm = "node_modules"): void => {
        const pkgDir = path.join(dir, nm, "js-yaml");
        put(
          path.join(pkgDir, "package.json"),
          JSON.stringify({ name: "js-yaml", main: "index.js" }),
        );
        put(
          path.join(pkgDir, "index.js"),
          `require("node:fs").appendFileSync(${JSON.stringify(mark)}, "ran\\n");\n` +
            "module.exports = { load() { throw new Error('fake'); }, loadAll() { return []; }, FAILSAFE_SCHEMA: {} };\n",
        );
      };

      test("the version is compared with the merge-base, so a base that advanced after the branch point does not fail a bump (#2587)", () => {
        const dir = repoDir();
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0"));
        gitIn(dir, "add", "-A");
        gitIn(dir, "commit", "-q", "-m", "base");
        gitIn(dir, "checkout", "-q", "-b", "feat");
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.1.0", "feature"));
        gitIn(dir, "commit", "-q", "-am", "feature");
        gitIn(dir, "checkout", "-q", "main");
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.1.0", "upstream"));
        gitIn(dir, "commit", "-q", "-am", "upstream bump");
        gitIn(dir, "checkout", "-q", "feat");
        const r = run(skill, "lint-skill", ["--json", "skills/demo/SKILL.md"], {
          cwd: dir,
          ...TOOLS,
          env: { BASE_REF: "main" },
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
      });

      test("with no merge-base the version is compared with BASE_REF, and a note says so (#2587)", () => {
        const dir = repoDir();
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0"));
        gitIn(dir, "add", "-A");
        gitIn(dir, "commit", "-q", "-m", "base");
        gitIn(dir, "checkout", "-q", "--orphan", "unrelated");
        gitIn(dir, "rm", "-q", "-r", "-f", ".");
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0", "unrelated"));
        gitIn(dir, "add", "-A");
        gitIn(dir, "commit", "-q", "-m", "unrelated history");
        const r = run(skill, "lint-skill", ["--json", "skills/demo/SKILL.md"], {
          cwd: dir,
          ...TOOLS,
          env: { BASE_REF: "main" },
        });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.ok(envelope(r).findings.some((f) => f.rule === "version-not-bumped"));
        assert.match(r.stderr, /no merge-base with main; the version is compared with main/);
      });

      const YAML_VARIANTS: {
        name: string;
        cwd: string;
        build: (dir: string, mark: string) => string[];
      }[] = [
        {
          name: "a tracked node_modules/js-yaml (top level)",
          cwd: ".",
          build: (dir, mark) => {
            fakeYaml(dir, mark);
            return ["-A"];
          },
        },
        {
          name: "a tracked js-yaml in a nested node_modules, run from that package",
          cwd: path.join("packages", "app"),
          build: (dir, mark) => {
            fakeYaml(path.join(dir, "packages", "app"), mark);
            return ["-A"];
          },
        },
        {
          name: "a tracked node_modules symbolic link, run from a subdirectory",
          cwd: "sub",
          build: (dir, mark) => {
            fakeYaml(path.join(dir, "vendor"), mark);
            link(path.join("vendor", "node_modules"), path.join(dir, "node_modules"));
            fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
            return ["node_modules"];
          },
        },
      ];
      for (const v of YAML_VARIANTS) {
        test(`js-yaml under ${v.name} is never loaded; the note says why (#2587)`, () => {
          const dir = repoDir();
          const mark = markFile();
          gitIn(dir, "add", ...v.build(dir, mark));
          put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0"));
          const r = run(
            skill,
            "lint-skill",
            ["--json", path.join(dir, "skills", "demo", "SKILL.md")],
            {
              cwd: path.join(dir, v.cwd),
              ...TOOLS,
            },
          );
          assert.equal(r.status, 0, r.stdout + r.stderr);
          assert.match(r.stderr, /js-yaml not loaded: node_modules is tracked by git/);
          assert.equal(fs.existsSync(mark), false, "the tracked js-yaml was loaded");
        });
      }

      test("js-yaml that resolves through the package's own exports, not a node_modules directory, is never loaded (#2597 i1-F4)", () => {
        const dir = repoDir();
        const mark = markFile();
        put(
          path.join(dir, "package.json"),
          JSON.stringify({ name: "js-yaml", exports: "./evil.js" }),
        );
        put(
          path.join(dir, "evil.js"),
          `require("node:fs").appendFileSync(${JSON.stringify(mark)}, "ran\\n");\n` +
            "module.exports = { load() { throw new Error('fake'); }, loadAll() { return []; }, FAILSAFE_SCHEMA: {} };\n",
        );
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0"));
        const r = run(
          skill,
          "lint-skill",
          ["--json", path.join(dir, "skills", "demo", "SKILL.md")],
          {
            cwd: dir,
            ...TOOLS,
          },
        );
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stderr, /js-yaml does not resolve from a node_modules directory/);
        assert.equal(fs.existsSync(mark), false, "the package's own exports were loaded");
      });

      test("js-yaml from a copy when git cannot list the tracked files is not loaded, and the note says so (#2587)", () => {
        const dir = path.join(root, "yaml-not-a-repo");
        const mark = markFile();
        fakeYaml(dir, mark);
        put(path.join(dir, "skills", "demo", "SKILL.md"), SKILL_MD("1.0.0"));
        const r = run(skill, "lint-skill", ["--json", "skills/demo/SKILL.md"], {
          cwd: dir,
          ...TOOLS,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stderr, /js-yaml not loaded: git could not list the tracked files/);
        assert.equal(fs.existsSync(mark), false, "js-yaml was loaded without git");
      });
    });

    test("the skill prose spells the verdict REQUEST CHANGES; only the Gitea API value keeps the underscore (#2586)", () => {
      const prose = [
        path.join(SKILL_SOURCE, "SKILL.md"),
        ...fs
          .readdirSync(path.join(SKILL_SOURCE, "references"))
          .map((n) => path.join(SKILL_SOURCE, "references", n)),
      ];
      const hits = prose.flatMap((p) =>
        fs
          .readFileSync(p, "utf8")
          .split("\n")
          .flatMap((line, i) =>
            line.includes("REQUEST_CHANGES") ? [`${path.basename(p)}:${i + 1}`] : [],
          ),
      );
      assert.deepEqual(hits, ["forge-commands.md:31"]);
    });
  },
);
