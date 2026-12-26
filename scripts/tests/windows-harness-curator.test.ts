// windows-harness-curator.test.ts — the cross-system proof of the three harness-curator entries
// (spec 0258 requirements 15, 27, 34; PLAN v2 steps 20-21). The `windows-harness-curator` job runs
// this file. On Windows every case runs through PowerShell and `cmd.exe` against a sandbox whose
// PATH holds no `bash` (a tripwire stands in for `System32\bash.exe` and must never be called), a
// stub `gh.cmd`, and the runner's plain python; on POSIX the same assertions run with node directly,
// so the leg also runs on the host. The pipe of `apply.py` through a `.cmd` stub is NOT tested on
// Windows. Failures of a leg are aggregated, each with its command, stdout and stderr. The two
// legs that touch the real Task Scheduler (a read-only query, a throwaway task) run on Windows only.
// The job cases run from a copy of the skill outside any checkout, with a stand-in curate.ts (R11 (e)).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import type * as Names from "../../artifacts/library/skills/harness-curator/scripts/schedule/names.ts";
import type * as Render from "../../artifacts/library/skills/harness-curator/scripts/schedule/render.ts";
import type * as Schtasks from "../../artifacts/library/skills/harness-curator/scripts/schedule/schtasks.ts";
import type { ScheduleSpec } from "../../artifacts/library/skills/harness-curator/scripts/schedule/spec.ts";
import type * as WindowsTask from "../../artifacts/library/skills/harness-curator/scripts/schedule/windows-task.ts";
import { defaultIsFile } from "../lib/worktree-claim/launch-windows.ts";
import {
  assertNoCarriageReturn,
  copySkill,
  entryPath,
  findPython,
  golden,
  makeFixture,
  noBashCalled,
  runCurator,
  sampleFrictions,
  standInCalls,
  standInCurate,
} from "./lib/windows-curator-proof.ts";
import type { Fixture, Invocation } from "./lib/windows-curator-proof.ts";
import { expectStatus, resolveInterpreters, why, WIN } from "./lib/windows-proof-support.ts";
import type { Shell } from "./lib/windows-proof-support.ts";

const SHELLS: readonly Shell[] = WIN ? ["pwsh", "cmd"] : ["pwsh"];
const NOT_WINDOWS = "needs the real Windows Task Scheduler";
const NO_PYTHON = "no plain python3/python on the PATH of the runner";

const interpreters = () =>
  resolveInterpreters({ platform: process.platform, env: process.env, isFile: defaultIsFile });

function withSandbox<T>(body: (fx: Fixture) => T): T {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "windows-curator-")));
  try {
    return body(makeFixture(root, interpreters()));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** What `--dry-run --frequency weekly --hour 9` must print for the platform of the host. */
const SCHEDULE_MARKERS: Record<string, readonly string[]> = {
  win32: ["Target OS:  Windows", "CalendarTrigger", "ScheduleByWeek", "crewrig:service-task"],
  linux: ["Target OS:  Linux", "[Timer]", "OnCalendar="],
  darwin: ["Target OS:  Darwin", "StartCalendarInterval"],
};

describe("harness-curator entries from PowerShell and cmd.exe (directly on POSIX)", () => {
  for (const shell of SHELLS) {
    it(`${WIN ? shell : "direct"}: curate, setup-labels and schedule-curator`, (t) => {
      withSandbox((fx) => {
        const failures: string[] = [];
        const attempt = (name: string, fn: () => void): void => {
          try {
            fn();
          } catch (error) {
            failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
          }
        };
        const run = (entry: string, args: string[], o: Partial<Invocation> = {}) =>
          runCurator({ fx, entry, args, shell, ...o });
        const python = fx.pythonDir !== undefined;
        if (!python) t.diagnostic(`curate cases skipped: ${NO_PYTHON}`);

        attempt("wc-curate-dry-run-stdin", () => {
          if (!python) return;
          const r = run("curate", ["--from-stdin", "--dry-run"], {
            python: true,
            input: sampleFrictions(),
          });
          expectStatus(r, 0);
          assert.equal(r.out, golden("curate-stdin-sample-dry-run", "stdout"), why(r, "stdout"));
          assert.equal(r.err, golden("curate-stdin-sample-dry-run", "stderr"), why(r, "stderr"));
        });
        attempt("wc-curate-apply-without-gh", () => {
          if (!python) return;
          const r = run("curate", ["--from-stdin", "--apply"], {
            python: true,
            input: sampleFrictions(),
          });
          expectStatus(r, 3);
          assert.equal(r.err, golden("curate-apply-without-gh", "stderr"), why(r, "stderr"));
          assert.deepEqual(r.ghCalls, [], why(r, "no gh was on the PATH"));
        });
        attempt("wc-setup-labels-dry-run", () => {
          const r = run("setup-labels", ["--dry-run"]);
          expectStatus(r, 0);
          assert.equal(r.out, golden("setup-labels-dry-run", "stdout"), why(r, "stdout"));
          assert.equal(r.out.split("\n").filter((l) => l !== "").length, 9, why(r, "nine lines"));
        });
        attempt("wc-setup-labels-apply", () => {
          const r = run("setup-labels", [], { gh: true });
          expectStatus(r, 0);
          assert.equal(r.out, golden("setup-labels-all-succeed", "stdout"), why(r, "stdout"));
          assert.equal(
            r.out.split("\n").filter((l) => l.startsWith("ok: ")).length,
            9,
            why(r, "ok"),
          );
          assert.equal(r.ghCalls.length, 9, why(r, "nine gh calls"));
          for (const call of r.ghCalls)
            assert.deepEqual(call.slice(0, 2), ["label", "create"], why(r, `gh ${call.join(" ")}`));
        });
        attempt("wc-setup-labels-one-fails", () => {
          const r = run("setup-labels", [], { gh: true, env: { GH_FAIL_LABEL: "room:format" } });
          expectStatus(r, 2);
          const name = "setup-labels-fourth-label-fails";
          assert.equal(r.out, golden(name, "stdout"), why(r, "stdout"));
          assert.equal(r.err, golden(name, "stderr"), why(r, "stderr"));
          assert.equal(r.ghCalls.length, 9, why(r, "every label is attempted"));
        });
        attempt("wc-schedule-dry-run", () => {
          const scriptsDir = copySkill(fx.root);
          standInCurate(scriptsDir);
          const r = run("schedule-curator", ["--dry-run", "--frequency", "weekly", "--hour", "9"], {
            scriptsDir,
          });
          expectStatus(r, 0);
          const markers = SCHEDULE_MARKERS[process.platform] ?? [];
          assert.notEqual(markers.length, 0, `no markers for ${process.platform}`);
          for (const marker of markers)
            assert.ok(r.out.includes(marker), why(r, `stdout lacks ${JSON.stringify(marker)}`));
          assert.ok(
            r.out.includes(path.join(scriptsDir, "schedule-curator.ts")),
            why(r, "the job names the copy it was installed from"),
          );
          assert.ok(!r.out.includes(entryPath("curate")), why(r, "nothing names the checkout"));
          assert.deepEqual(
            standInCalls(scriptsDir).map((c) => c.args),
            [["--apply", "--preflight"]],
            why(r, "the preflight ran"),
          );
        });
        if (WIN)
          attempt("wc-schedule-uninstall-nothing", () => {
            // Queries the REAL Task Scheduler; a machine that holds a real curator job keeps it.
            const task = "\\CrewRig\\io.crewrig.harness-curator";
            if (spawnSync("schtasks", ["/Query", "/TN", task]).status === 0) {
              t.diagnostic(`uninstall case skipped: ${task} exists on this machine`);
              return;
            }
            const r = run("schedule-curator", ["--uninstall"], { scriptsDir: copySkill(fx.root) });
            expectStatus(r, 0);
            assert.ok(r.out.includes("nothing to remove"), why(r, "stdout"));
          });
        attempt("wc-no-cr", () => {
          assertNoCarriageReturn(fx);
          noBashCalled(fx);
        });
        assert.deepEqual(failures, [], `\n${failures.map((f, i) => `${i + 1}. ${f}`).join("\n")}`);
      });
    });
  }
});

async function waitFor(ready: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; !ready() && Date.now() < end;) await sleep(500);
}

describe(
  "the harness-curator job of a copied skill on the real Task Scheduler",
  { skip: !WIN && NOT_WINDOWS },
  () => {
    it("registers, runs and removes a throwaway task, with no carriage return in its XML", async () => {
      const root = fs.realpathSync.native(
        fs.mkdtempSync(path.join(os.tmpdir(), "windows-curator-")),
      );
      const scripts = copySkill(root);
      standInCurate(scripts);
      const load = (name: string): Promise<unknown> =>
        // test-select: loads artifacts/library/skills/harness-curator/scripts/schedule/*.ts
        import(pathToFileURL(path.join(scripts, "schedule", `${name}.ts`)).href);
      const { curatorNames } = (await load("names")) as typeof Names;
      const { renderCalendarTaskXml } = (await load("render")) as typeof Render;
      const { createScheduleBackend } = (await load("schtasks")) as typeof Schtasks;
      const { currentUserId } = (await load("windows-task")) as typeof WindowsTask;
      const names = curatorNames(`crewrig-test-curator-${process.pid}-${Date.now()}`);
      const backend = createScheduleBackend();
      const logFile = path.join(root, "curator.log");
      const spec: ScheduleSpec = {
        frequency: "weekly",
        hour: 9,
        nodePath: process.execPath,
        entry: path.join(scripts, "schedule-curator.ts"),
        args: ["--run", "--set", "CREWRIG_GITLAB_HOSTS=git.test.invalid", "--log-file", logFile],
        pathValue: process.env["PATH"] ?? "C:\\Windows\\System32",
        logFile,
      };
      const schtasks = (...args: string[]) => spawnSync("schtasks", args, { encoding: "utf8" });
      const query = () => schtasks("/Query", "/TN", names.taskPath, "/XML");
      try {
        assert.ok(
          !renderCalendarTaskXml(names, spec, currentUserId()).includes("\r"),
          "XML holds CR",
        );
        const installed = backend.install(names, spec);
        assert.ok(installed.ok, `install: ${JSON.stringify(installed)}`);
        const found = query();
        assert.equal(found.status, 0, `${found.stdout}\n${found.stderr}`);
        for (const marker of ["ScheduleByWeek", "crewrig:service-task", "--run"])
          assert.ok(found.stdout.includes(marker), `${marker} missing from ${found.stdout}`);

        const started = schtasks("/Run", "/TN", names.taskPath);
        assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
        const logged = (): string =>
          fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
        await waitFor(() => logged().includes("curate stand-in ran"), 90_000);
        assert.match(logged(), /curate stand-in ran/, "the run left its output in the log file");
        const [call] = standInCalls(scripts);
        assert.deepEqual(call?.args, ["--apply", "--dedup", "--max-issues", "5"]);
        assert.equal(call?.hosts, "git.test.invalid");
        assert.equal(call?.cwd.toLowerCase(), call?.home.toLowerCase());

        const removed = backend.uninstall(names);
        assert.ok(removed.ok, `uninstall: ${JSON.stringify(removed)}`);
        assert.notEqual(query().status, 0, "the task is still registered");
      } finally {
        backend.uninstall(names);
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      }
    });
  },
);

describe("windows curator proof helpers", () => {
  it("finds a python on a host that has one, or reports none", () => {
    const python = findPython();
    assert.ok(python === undefined || path.isAbsolute(python), String(python));
  });
});

describe("assertNoCarriageReturn", () => {
  const zones = (): Fixture => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-scan-"));
    const [home, work, tmp] = ["home", "work", "tmp"].map((n) => {
      const dir = path.join(root, n);
      fs.mkdirSync(dir);
      return dir;
    });
    return { root, home, work, tmp } as Fixture;
  };
  const seed = (fx: Fixture): void => {
    for (const zone of [fx.home, fx.work, fx.tmp]) fs.writeFileSync(path.join(zone, "k"), "k\n");
  };
  const cleanup = (fx: Fixture): void => fs.rmSync(fx.root, { recursive: true, force: true });

  it("fails when the scan reads no file in a zone", () => {
    const fx = zones();
    try {
      assert.throws(() => assertNoCarriageReturn(fx), /read no file/);
      fs.writeFileSync(path.join(fx.home, "k"), "k\n");
      fs.writeFileSync(path.join(fx.work, "k"), "k\n");
      assert.throws(() => assertNoCarriageReturn(fx), /read no file under .*tmp/);
    } finally {
      cleanup(fx);
    }
  });

  it("passes on a clean file and fails on a carriage return", () => {
    const fx = zones();
    try {
      seed(fx);
      assertNoCarriageReturn(fx);
      fs.writeFileSync(path.join(fx.tmp, "b.txt"), "one\r\n");
      assert.throws(() => assertNoCarriageReturn(fx), /carriage return in: .*b\.txt/);
    } finally {
      cleanup(fx);
    }
  });

  it("skips AppData, whose CRLF files are PowerShell's own", () => {
    const fx = zones();
    try {
      fs.mkdirSync(path.join(fx.home, "AppData"));
      fs.writeFileSync(path.join(fx.home, "AppData", "p.txt"), "x\r\n");
      seed(fx);
      assertNoCarriageReturn(fx);
    } finally {
      cleanup(fx);
    }
  });
});
