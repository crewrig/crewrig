// crewrig-cli-thread.test.ts — the warm thread of cli-thread.ts answers a command as the child that it replaces would (#2641).
//
// Five claims. The thread and a child give the same exit code and the same bytes for each command and exit code that the
// refusal tables move: the author modules (check, evals, promote), the refusals of `init`, and a family. No variable of one call
// survives into the next. A call runs in its own working directory: a relative write and a child started without `cwd` land
// there, not in the checkout, and the test process keeps its directory after an answer or an error. A call that never answers fails at its limit: the test process names the call and is killed, also when
// the thread is blocked in a child process of its own. The glue of the entry point (env-strip.ts, entry-commands.ts) is shared
// with the thread, not copied; a fault in it is proved red by a mutation, recorded in the pull request, not by this file.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { stageJsYaml } from "../lib/framework-release/vendor.ts";
import { inThread } from "./lib/cli-thread.ts";
import {
  childEnv,
  disposeSandboxes,
  evalsText,
  makeOrg,
  makeSandbox,
  NODE_FLAGS,
  runAuthor,
  skillFiles,
  type Kind,
} from "./lib/author-rig.ts";
import { REPO, trackRigs } from "./lib/launcher-rig.ts";
import { runInit, templateOnlyDir } from "./lib/init-scaffold.ts";

const rigs = trackRigs();

before(() => {
  stageJsYaml(REPO);
});
after(() => disposeSandboxes());

const SKILL = (name: string): Record<string, string> =>
  skillFiles(name, { files: { "evals/evals.json": evalsText(name) } });

/** The command line of the entry point of the checkout, which a child of a family runs as the launcher would. */
const ENTRY = path.join(REPO, "scripts", "crewrig-cli.ts");

describe("the author modules: the thread and a child give the same code and bytes", () => {
  const CASES: ReadonlyArray<readonly [Kind, readonly string[], number]> = [
    ["check", ["--bogus"], 2],
    ["evals", ["--bogus"], 2],
    ["promote", ["--bogus"], 2],
    ["check", [], 0],
    ["evals", ["alpha", "--mock"], 0],
    ["promote", ["--dry-run", "skill", "alpha"], 1],
  ];

  for (const [kind, args, code] of CASES) {
    test(`${kind} ${args.join(" ")}: exit ${code}, the same in the thread and in a child`, () => {
      const sb = makeSandbox();
      const org = makeOrg(sb, SKILL("alpha"), { git: true });

      const thread = runAuthor(sb, kind, REPO, org, args);
      const child = runAuthor(sb, kind, REPO, org, args, { spawned: true });

      assert.equal(thread.code, code, thread.out);
      assert.deepEqual(
        { code: thread.code, stdout: thread.stdout, stderr: thread.stderr },
        { code: child.code, stdout: child.stdout, stderr: child.stderr },
      );
    });
  }
});

describe("the refusals of init: the thread and a child give the same code and bytes", () => {
  test("an unknown option: exit 2, the same in the thread and in a child", () => {
    const rig = rigs.make();
    const dir = templateOnlyDir(rig);

    return Promise.all([
      runInit(rig, dir, ["--bogus"], { thread: true }),
      runInit(rig, dir, ["--bogus"], { spawned: true }),
    ]).then(([thread, child]) => {
      assert.equal(thread.code, 2, thread.out);
      assert.deepEqual(
        { code: thread.code, stdout: thread.stdout, stderr: thread.stderr },
        { code: child.code, stdout: child.stdout, stderr: child.stderr },
      );
    });
  });

  test("an existing crewrig.config.toml: exit 1, the same in the thread and in a child", () => {
    const rig = rigs.make();
    const dir = templateOnlyDir(rig);
    fs.writeFileSync(path.join(dir, "crewrig.config.toml"), "# mine\n");

    return Promise.all([
      runInit(rig, dir, ["--feedback-repo", "https://example.invalid/x/y"], { thread: true }),
      runInit(rig, dir, ["--feedback-repo", "https://example.invalid/x/y"], { spawned: true }),
    ]).then(([thread, child]) => {
      assert.equal(thread.code, 1, thread.out);
      assert.deepEqual(
        { code: thread.code, stdout: thread.stdout, stderr: thread.stderr },
        { code: child.code, stdout: child.stdout, stderr: child.stderr },
      );
    });
  });
});

describe("a family: the thread and the entry point give the same code and bytes", () => {
  test("a refused option of a family: exit 2, the same in the thread and in a child", () => {
    const sb = makeSandbox();
    const dir = makeOrg(sb);
    const env = childEnv(sb);
    const args = ["mempalace", "--bogus"];

    const thread = inThread({ kind: "family", versionRoot: REPO, cwd: dir, argv: args, env });
    const child = spawnSync(process.execPath, [...NODE_FLAGS, ENTRY, ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });

    assert.equal(thread.code, 2, thread.out);
    assert.deepEqual(
      { code: thread.code, stdout: thread.stdout, stderr: thread.stderr },
      { code: child.status, stdout: child.stdout, stderr: child.stderr },
    );
  });
});

describe("the warm thread: no variable of a call survives into the next one", () => {
  test("the environment of a call is exactly the one it was given", () => {
    const first = inThread({
      kind: "probe",
      versionRoot: REPO,
      cwd: os.tmpdir(),
      argv: [],
      env: { CREWRIG_PROBE_ONCE: "1" },
    });
    const second = inThread({
      kind: "probe",
      versionRoot: REPO,
      cwd: os.tmpdir(),
      argv: [],
      env: { PROBE_OTHER: "2" },
    });

    assert.deepEqual(JSON.parse(first.stdout), ["CREWRIG_PROBE_ONCE"]);
    assert.deepEqual(JSON.parse(second.stdout), ["PROBE_OTHER"]);
  });
});

describe("a call that never answers", () => {
  // The call is made by a child process of the test, so the kill ends that process and the test reads its exit status.
  for (const kind of ["hang-child", "hang-thread"] as const) {
    test(`${kind}: the test process names the call and is killed at its limit`, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-thread-"));
      try {
        const script = path.join(dir, "hang.mjs");
        const module = pathToFileURL(path.join(import.meta.dirname, "lib", "cli-thread.ts")).href;
        fs.writeFileSync(
          script,
          [
            `import { inThread } from ${JSON.stringify(module)};`,
            `inThread({ kind: ${JSON.stringify(kind)}, versionRoot: ${JSON.stringify(REPO)}, cwd: ${JSON.stringify(dir)}, argv: [], env: {}, limitMs: 500 });`,
            `console.log("answered");`,
          ].join("\n"),
        );

        const run = spawnSync(process.execPath, [...NODE_FLAGS, script], {
          encoding: "utf8",
          timeout: 60_000,
        });

        // Windows reports no signal for a terminated process: there the exit status is the proof that it was killed.
        if (process.platform === "win32") assert.notEqual(run.status, 0, run.stderr);
        else assert.equal(run.signal, "SIGKILL", `${run.stdout}${run.stderr}`);
        assert.ok(!run.stdout.includes("answered"), "the call answered");
        assert.match(run.stderr, new RegExp(`${kind} call \\[\\] did not answer within 500 ms`));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

describe("a call runs in its own working directory, and the test process keeps its own", () => {
  // The directory of the test process as the file loads: the checkout, where a write that leaked would land.
  const checkout = process.cwd();

  /** Runs `test` in a fresh directory; the names a call may have leaked into the checkout are removed afterwards. */
  function scratch(names: readonly string[], test: (dir: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-cwd-"));
    try {
      test(dir);
    } finally {
      for (const name of names) fs.rmSync(path.join(checkout, name), { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const clearFailure = (error: unknown, dir: string): boolean =>
    error instanceof Error &&
    /cannot be entered/.test(error.message) &&
    error.message.includes(dir);

  test("a relative write and a child started without cwd land in the call's directory, not in the checkout", () => {
    const names = ["relative-write.txt", "child-write.txt"];
    scratch(names, (dir) => {
      const answer = inThread({ kind: "write", versionRoot: REPO, cwd: dir, argv: names, env: {} });

      assert.equal(answer.code, 0, answer.out);
      for (const name of names) {
        assert.ok(fs.existsSync(path.join(dir, name)), `${name} is not in the call's directory`);
        assert.ok(!fs.existsSync(path.join(checkout, name)), `${name} landed in the checkout`);
      }
      assert.equal(process.cwd(), checkout, "the test process kept another directory");
    });
  });

  test("the directory of the test process is back after a normal answer", () => {
    scratch([], (dir) => {
      inThread({ kind: "probe", versionRoot: REPO, cwd: dir, argv: [], env: {} });

      assert.equal(process.cwd(), checkout);
    });
  });

  test("the directory of the test process is back after an error, and the writes before it are in the call's directory", () => {
    const names = ["failed-write.txt", "failed-child.txt"];
    scratch(names, (dir) => {
      const answer = inThread({
        kind: "write-then-fail",
        versionRoot: REPO,
        cwd: dir,
        argv: names,
        env: {},
      });

      assert.equal(answer.code, 1, answer.out);
      assert.match(answer.stderr, /the call fails after its writes/);
      for (const name of names) {
        assert.ok(fs.existsSync(path.join(dir, name)), `${name} is not in the call's directory`);
        assert.ok(!fs.existsSync(path.join(checkout, name)), `${name} landed in the checkout`);
      }
      assert.equal(process.cwd(), checkout, "the test process kept another directory");
    });
  });

  test("a call whose directory does not exist fails clearly, and the test process keeps its directory", () => {
    scratch([], (dir) => {
      const missing = path.join(dir, "missing");

      assert.throws(
        () => inThread({ kind: "probe", versionRoot: REPO, cwd: missing, argv: [], env: {} }),
        (error: unknown) => clearFailure(error, missing),
      );
      assert.equal(process.cwd(), checkout);
    });
  });

  test("a call whose directory was removed fails clearly, and the test process keeps its directory", () => {
    scratch([], (dir) => {
      const removed = path.join(dir, "removed");
      fs.mkdirSync(removed);
      fs.rmdirSync(removed);

      assert.throws(
        () => inThread({ kind: "probe", versionRoot: REPO, cwd: removed, argv: [], env: {} }),
        (error: unknown) => clearFailure(error, removed),
      );
      assert.equal(process.cwd(), checkout);
    });
  });
});
