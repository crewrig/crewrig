// Tests the container lifecycle of `ci:queue-only --linux` (spec 0279 R24(i)5, acceptance 20, 21): the container is
// removed with `docker rm -f` on every exit path, and every failed start is a closed failure with no fallback to the
// host. `queueOnlyMain` runs in this process over a mkdtemp fixture repository with a fake `docker` executable alone on
// PATH (scripts/tests/lib/queue-only-fake-docker.ts), and a fake `task` records any host capability process, which must
// never start. The signal cases run the entry in a subprocess (scripts/tests/lib/queue-only-docker-rig.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  CAP_IDS,
  capOf,
  execOf,
  fakeDocker,
  makeQueueRepo,
  runLinux,
  type Call,
  type FakeDocker,
  type LinuxRun,
  type QueueRepo,
  type Scenario,
} from "./lib/queue-only-fake-docker.ts";
import { execs, interrupted, MIXED, subs } from "./lib/queue-only-docker-rig.ts";

let root = "";
let repo: QueueRepo;
let n = 0;

/** A fake docker of its own directory under the fixture root. */
const fake = (scenario: Scenario, withDocker = true): FakeDocker =>
  fakeDocker(fs.mkdtempSync(path.join(root, `fd${(n += 1)}-`)), scenario, { withDocker });

interface Case {
  fd: FakeDocker;
  run: LinuxRun;
}
const cases: Record<string, Case> = {};

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "queue-only-container-"));
  fs.mkdirSync(path.join(root, "repo"));
  repo = makeQueueRepo(path.join(root, "repo"));
  const start = async (
    name: string,
    scenario: Scenario,
    args: string[] = [],
    env: NodeJS.ProcessEnv = {},
    withDocker = true,
  ): Promise<void> => {
    const fd = fake(scenario, withDocker);
    cases[name] = { fd, run: await runLinux(repo, fd, args, env) };
  };
  await Promise.all([
    start("merge", MIXED),
    start("ancestor", { imagePresent: true }, [], { CREWRIG_PRE_PUSH_BASE: "base" }),
    start("nodocker", {}, [], {}, false),
    start("info", { infoExit: 1 }),
    start("build", { buildExit: 1 }),
    start("start", { runExit: 125 }),
    start("npm", { npmExit: 1 }),
    interruptedCase("sigint", { signal: "SIGINT" }),
    interruptedCase("sighup", { signal: "SIGHUP" }),
    interruptedCase("sigint-start", { signal: "SIGINT", during: "start" }),
    interruptedCase("sigterm-start", { signal: "SIGTERM", during: "start" }),
  ]);
});

/** A run interrupted by `signal` while a capability hangs (`exec`) or while `docker run` is in flight (`start`). */
async function interruptedCase(
  name: string,
  opts: { signal: NodeJS.Signals; during?: "exec" | "start" },
): Promise<void> {
  const scenario: Scenario =
    opts.during === "start" ? { runHold: true } : { exec: { "cap-plain": { hang: true } } };
  const fd = fake(scenario);
  const r = await interrupted(fd, repo.dir, opts);
  cases[name] = { fd, run: { code: r.code ?? -1, out: r.out.split("\n"), err: [], hostRuns: [] } };
}

after(() => fs.rmSync(root, { recursive: true, force: true }));

const c = (name: string): Case => cases[name] as Case;
/** The value after --name of the first `docker run` recorded, or "" when no run was made. */
const runName = (calls: readonly Call[]): string => {
  const run = calls.find((x) => x.argv[0] === "run");
  return run === undefined ? "" : (run.argv[run.argv.indexOf("--name") + 1] ?? "");
};

describe("one container per run, removed on every path (acceptance 20)", () => {
  it("records one run -d --init and one exec per runnable capability, then rm -f after a failed capability", () => {
    const { fd, run } = c("merge");
    const calls = fd.calls();
    const runs = calls.filter((x) => x.argv[0] === "run");
    const ran = execs(calls).map((x) => capOf(x));

    assert.equal(run.code, 1);
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0]?.argv.slice(0, 3), ["run", "-d", "--init"]);
    assert.deepEqual([...ran].sort(), CAP_IDS.filter((id) => id !== "cap-yq-absent").sort());
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
    assert.equal(calls[calls.length - 1]?.argv[2], execOf(execs(calls)[0] as Call)?.name);
    assert.equal(subs(calls).filter((s) => s === "rm").length, 1);
  });

  it("removes the container after success", () => {
    const calls = c("ancestor").fd.calls();

    assert.equal(c("ancestor").run.code, 0);
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
  });

  it("removes the container after SIGINT and exits 1", () => {
    const calls = c("sigint").fd.calls();

    assert.equal(c("sigint").run.code, 1);
    assert.ok(c("sigint").fd.hangStarted());
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
  });

  it("removes the container after SIGHUP (a closed terminal) and exits 1", () => {
    const calls = c("sighup").fd.calls();

    assert.equal(c("sighup").run.code, 1);
    assert.ok(c("sighup").fd.hangStarted());
    assert.ok(
      c("sighup").run.out.includes(
        "ci-queue-only: interrupted by SIGHUP: killing the running capabilities",
      ),
    );
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
    assert.equal(calls[calls.length - 1]?.argv[2], runName(calls));
  });

  for (const [name, signal] of [
    ["sigint-start", "SIGINT"],
    ["sigterm-start", "SIGTERM"],
  ] as const)
    it(`removes the container of a docker run in flight on ${signal}: no exec, exit 1`, () => {
      const { fd, run } = c(name);
      const calls = fd.calls();

      assert.equal(run.code, 1);
      assert.ok(
        run.out.includes(
          `ci-queue-only: interrupted by ${signal}: killing the running capabilities`,
        ),
      );
      assert.equal(subs(calls).filter((s) => s === "run").length, 1);
      assert.ok(!subs(calls).includes("exec"), "no git or capability exec after the interrupt");
      assert.deepEqual(run.hostRuns, []);
      assert.deepEqual(calls[calls.length - 1]?.argv, ["rm", "-f", runName(calls)]);
      assert.match(runName(calls), /^crewrig-queue-only-\d+-[0-9a-f]{8}$/);
    });
});

describe("fail closed with no fallback to the host (acceptance 21)", () => {
  const closed: [string, string[], string[]][] = [
    ["nodocker", ["docker is not on PATH", "install Docker"], []],
    ["info", ["Docker daemon is unreachable", "start Docker"], ["info"]],
    ["build", ["image build failed", "check the network"], ["info", "image", "build"]],
    [
      "start",
      ["container did not start", "docker image inspect"],
      ["info", "image", "build", "run"],
    ],
  ];
  for (const [name, words, expected] of closed)
    it(`${name}: exit 1 naming the cause and the fix, no capability run on the host`, () => {
      const { fd, run } = c(name);

      assert.equal(run.code, 1);
      for (const w of words)
        assert.ok(run.err.join("\n").includes(w), `${w} in ${run.err.join("|")}`);
      assert.ok(run.err.every((l) => l.startsWith("ci-queue-only: ")));
      assert.deepEqual(subs(fd.calls()).slice(0, expected.length), expected);
      assert.deepEqual(execs(fd.calls()), []);
      assert.deepEqual(run.hostRuns, []);
      assert.deepEqual(fd.hostTasks(), []);
    });

  it("start: the container of the failed docker run -d is removed by its name, as the last call", () => {
    const calls = c("start").fd.calls();

    assert.match(runName(calls), /^crewrig-queue-only-\d+-[0-9a-f]{8}$/);
    assert.deepEqual(calls[calls.length - 1]?.argv, ["rm", "-f", runName(calls)]);
  });

  it("npm ci failing after the start: exit 1 naming npm ci, no capability, no host task, rm -f of the container last", () => {
    const { fd, run } = c("npm");
    const calls = fd.calls();

    assert.equal(run.code, 1);
    assert.ok(run.err.join("\n").includes("npm ci in the container failed"));
    assert.deepEqual(execs(calls), []);
    assert.deepEqual(run.hostRuns, []);
    assert.deepEqual(fd.hostTasks(), []);
    assert.match(runName(calls), /^crewrig-queue-only-\d+-[0-9a-f]{8}$/);
    assert.deepEqual(calls[calls.length - 1]?.argv, ["rm", "-f", runName(calls)]);
  });
});
