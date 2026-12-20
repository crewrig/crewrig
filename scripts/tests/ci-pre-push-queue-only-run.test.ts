// Tests the run of `ci:queue-only` (spec 0279 R24e to R24g; acceptance 2, 3, 7, 9 to 12): failures, exit codes, the
// spawned environment, --list, the bound, the timeout and the summary. Capabilities are injected runners, except where
// the acceptance needs a real spawn (7, 9, 11): there a fake `task` on a hermetic PATH stands in for Task.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseOptions } from "../lib/ci-pre-push/queue-only.ts";
import { git } from "./lib/governance-git-fixture.ts";
import { makeSandbox } from "./lib/governance-sandbox.ts";
import {
  capCalls,
  fakeTask,
  fullProbes,
  hermeticPath,
  makeRepo,
  sharedRepo,
  readCalls,
  runQ,
  type CapSpec,
} from "./lib/queue-only-fixture.ts";

const POSIX = { skip: process.platform === "win32" };
const caps = (...ids: string[]): CapSpec[] => ids.map((id) => ({ id, group: "governance" }));
const text = (r: { out: string[] }): string => r.out.join("\n");

describe("failures and exit codes (acceptance 2, 3, R24g)", () => {
  it("(2) a failing capability gives exit 1, FAILED, the last 40 lines of its log and the log path", async () => {
    const repo = sharedRepo({ caps: caps("good", "bad") });
    const log = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

    const r = await runQ(repo.top, ["--jobs", "1"], { runs: { bad: { exit: 2, out: log } } });

    assert.equal(r.code, 1);
    assert.match(text(r), /\[\d\/2\] FAILED bad \d+\.\ds/);
    assert.match(text(r), /\[\d\/2\] ok good /);
    assert.match(text(r), /---- bad failed \(exit 2\): last 40 lines of its log ----/);
    assert.ok(r.out.includes("ci-queue-only: line 50") && r.out.includes("ci-queue-only: line 11"));
    assert.ok(!r.out.includes("ci-queue-only: line 10"), "only the last 40 lines");
    assert.ok(r.out.some((l) => /^ci-queue-only: log: \/.*bad\.log$/.test(l)));
    assert.match(text(r), /1 passed, 1 failed, 0 skipped/);
    assert.ok(r.out.includes("ci-queue-only: failed: bad"));
    assert.ok(
      r.out.every((l) => l.startsWith("ci-queue-only: ")),
      "every line has the prefix",
    );
  });

  it("(3) a run where every runnable capability passes and some are skipped exits 0", async () => {
    const specs: CapSpec[] = [...caps("a", "b"), { id: "windows-x", group: "windows" }];
    const r = await runQ(sharedRepo({ caps: specs }).top, []);
    assert.equal(r.code, 0);
    assert.match(text(r), /2 passed, 0 failed, 1 skipped/);
  });

  it("(3) a plan with nothing to run exits 0 and says so, whether all are skipped or none is queue-only", async () => {
    const allSkipped = await runQ(
      sharedRepo({ caps: [{ id: "windows-x", group: "windows" }] }).top,
      [],
    );
    const none = await runQ(
      sharedRepo({ caps: [{ id: "sel", group: "governance", paths: ["README.md"] }] }).top,
      [],
    );
    for (const r of [allSkipped, none]) {
      assert.equal(r.code, 0);
      assert.match(text(r), /nothing to run/);
      assert.deepEqual(r.ran, []);
    }
    assert.match(
      text(none),
      /queue members 1, selected by the pull request run 1, queue-only 0, to run 0/,
    );
  });

  it("(12) prints the wall-clock and the sum in the summary line", async () => {
    const repo = sharedRepo({ caps: caps("a", "b") });
    const r = await runQ(repo.top, ["--jobs", "2"], {
      runs: { a: { sleepMs: 150 }, b: { sleepMs: 150 } },
    });
    const m =
      /(\d+) passed, (\d+) failed, (\d+) skipped, wall-clock (\d+\.\d)s \(sum (\d+\.\d)s\)/.exec(
        text(r),
      );
    assert.ok(m !== null, text(r));
    assert.ok(Number(m[5]) > Number(m[4]), "two parallel runs: the sum exceeds the wall-clock");
  });

  it("hands the runner the merge-base SHA as the base and the --timeout value", async () => {
    const repo = sharedRepo({ caps: caps("a") });
    const r = await runQ(repo.top, ["--timeout", "77"]);
    assert.deepEqual(r.runnerOpts, [
      { baseRef: repo.sha("origin/main"), timeoutS: 77, cwd: repo.top },
    ]);
    assert.match(text(r), /pool \d+ jobs, timeout 77s per capability/);
  });

  it("fails closed on a malformed option, a missing node_modules and an absent task, running nothing", async () => {
    const repo = sharedRepo({ caps: caps("a") });
    for (const argv of [["--jobs", "0"], ["--jobs"], ["--timeout", "x"], ["--bogus"]]) {
      const r = await runQ(repo.top, argv);
      assert.equal(r.code, 1, argv.join(" "));
      assert.match(r.err.join("\n"), /^ci-queue-only: .*fix: /);
      assert.deepEqual(r.ran, []);
    }
    const none = makeRepo({ caps: caps("a") });
    fs.rmSync(path.join(none.top, "node_modules"), { recursive: true });
    const noModules = await runQ(none.top, []);
    assert.equal(noModules.code, 1);
    assert.match(noModules.err.join("\n"), /node_modules is missing.*run task lint-bootstrap/);

    const empty = makeSandbox("queue-only-empty-path-");
    const noTask = await runQ(repo.top, [], { env: { PATH: empty }, deps: { probes: undefined } });
    assert.equal(noTask.code, 1);
    assert.match(noTask.err.join("\n"), /task is not on PATH: install Task/);
  });

  it("parses --jobs and --timeout, the default pool is min(4, availableParallelism)", () => {
    assert.equal(parseOptions([], 2).jobs, 2);
    assert.equal(parseOptions([], 16).jobs, 4);
    assert.deepEqual(parseOptions(["--", "--jobs", "3", "--timeout", "5"], 16), {
      list: false,
      linux: false,
      jobs: 3,
      timeoutS: 5,
    });
  });
});

describe("the pool bound (acceptance 10)", () => {
  it("never runs more than --jobs capabilities at once, and reaches the bound", async () => {
    const repo = sharedRepo({ caps: caps("a", "b", "c", "d", "e", "f") });
    const runs = Object.fromEntries(
      ["a", "b", "c", "d", "e", "f"].map((i) => [i, { sleepMs: 40 }]),
    );
    const r = await runQ(repo.top, ["--jobs", "2"], { runs });
    assert.equal(r.ran.length, 6);
    assert.equal(r.maxActive, 2);
  });

  it("uses min(4, availableParallelism) by default", async () => {
    const repo = sharedRepo({ caps: caps("a", "b", "c", "d", "e", "f") });
    const runs = Object.fromEntries(
      ["a", "b", "c", "d", "e", "f"].map((i) => [i, { sleepMs: 40 }]),
    );
    const r = await runQ(repo.top, [], { runs });
    const bound = Math.min(4, os.availableParallelism());
    assert.ok(r.out.includes(`ci-queue-only: pool ${bound} jobs, timeout 900s per capability`));
    assert.ok(r.maxActive <= bound && r.maxActive >= Math.min(bound, 2));
  });
});

describe("real spawns of a fake task (acceptance 7, 9, 11)", POSIX, () => {
  it("(7) no CREWRIG_PR_DRAFT and no GIT_* reach a task, BASE_REF is the merge-base SHA, argv has no shell", async () => {
    const repo = sharedRepo({ caps: caps("a", "b") });
    const fake = fakeTask(["ci:a", "ci:b"]);
    const env = {
      PATH: hermeticPath(fake),
      CREWRIG_PR_DRAFT: "true",
      GIT_DIR: "/nonexistent/.git",
      GIT_PREFIX: "sub/",
      GIT_WORK_TREE: "/nonexistent",
      BASE_REF: "stale-name",
    };

    const r = await runQ(repo.top, [], {
      env,
      deps: { probes: () => fullProbes(), hostRunner: undefined },
    });

    assert.equal(r.code, 0, r.err.join("\n") + text(r));
    const calls = capCalls(fake);
    assert.deepEqual(calls.map((c) => c.argv).sort(), [["ci:a"], ["ci:b"]]);
    for (const c of calls) {
      assert.equal(c.env["CREWRIG_PR_DRAFT"], undefined);
      assert.deepEqual(
        Object.keys(c.env).filter((k) => k.startsWith("GIT_")),
        [],
      );
      assert.equal(c.env["BASE_REF"], repo.sha("origin/main"));
      assert.equal(c.env["PWD"], repo.top);
      assert.equal(fs.realpathSync(c.cwd), repo.top);
    }
  });

  it("(9) --list starts no capability process: the task listing is the only task call", async () => {
    const repo = sharedRepo({ caps: caps("a", "b") });
    const fake = fakeTask(["ci:a", "ci:b"]);

    const r = await runQ(repo.top, ["--list"], {
      env: { PATH: hermeticPath(fake) },
      deps: { probes: undefined, hostRunner: undefined },
    });

    assert.equal(r.code, 0, r.err.join("\n"));
    assert.deepEqual(
      readCalls(fake).map((c) => c.argv),
      [["--list-all", "--json"]],
    );
    assert.match(text(r), /to run 2, skipped 0/);
    assert.ok(!r.out.some((l) => /\] ok /.test(l)));
  });

  it("(11) a capability over --timeout fails with the reason timeout and its process group is gone", async () => {
    const repo = sharedRepo({ caps: caps("hang", "fine") });
    const fake = fakeTask(["ci:hang", "ci:fine"], { hang: { sleepMs: 60000, grandchild: true } });

    const r = await runQ(repo.top, ["--timeout", "1"], {
      env: { PATH: hermeticPath(fake) },
      deps: { probes: () => fullProbes(), hostRunner: undefined },
    });

    assert.equal(r.code, 1);
    assert.match(text(r), /FAILED hang /);
    assert.match(text(r), /---- hang failed \(timeout\)/);
    assert.match(text(r), /\] ok fine /);
    const pgid = capCalls(fake).find((c) => c.argv[0] === "ci:hang")?.pid;
    assert.ok(pgid !== undefined, "the hanging task started");
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) {
      try {
        process.kill(-pgid, 0);
        await new Promise((res) => setTimeout(res, 50));
      } catch (e) {
        gone = (e as NodeJS.ErrnoException).code === "ESRCH";
      }
    }
    assert.ok(gone, "kill(-pgid, 0) gives ESRCH: the group, grandchild included, is dead");
  });
});
