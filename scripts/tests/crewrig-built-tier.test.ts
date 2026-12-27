// crewrig-built-tier.test.ts — the built library tier that the launcher rigs share (plan of issue #2641, step 3; the rig is
// scripts/tests/lib/launcher-rig.ts, `ensureTierAt`): the processes of one test run build the tier once, and none returns
// before the tier is complete. An incomplete tier is rebuilt, a marker of another run is not accepted, a lock of another
// run blocks nobody, a failed build leaves neither a marker nor a lock, and a held lock fails the bounded wait with its path.
// Only temporary roots are built here, never the checkout's dist/. Processes are synchronised on their output and on their
// exit, never on a delay: the one polling loop is a bounded wait for a release file, inside a helper child, as a safety limit.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test, type TestContext } from "node:test";

import { REMOVE_OPTIONS } from "./lib/build-fixture-tree.ts";
import { ensureTierAt, NO_TYPELESS_WARNING, TIER_MARKER } from "./lib/launcher-rig.ts";

/** The argument that makes this file a helper child (one process of a run) instead of a test file. */
const CHILD = "--tier-child";
/** Two run ids: the marker of one run is not accepted by the other. */
const RUN_A = 4242;
const RUN_B = 4343;
/** The files of a complete tier of the fixture; the first is written before a held build waits, the rest after. */
const TIER_FILES = [
  "dist/library/.claude/settings.json",
  "dist/library/.claude/rules.md",
  "dist/library/skills/alpha/SKILL.md",
  "dist/library/skills/beta/SKILL.md",
];
/** Files of the root that the helpers write: one line per build, and the file that releases a held build. */
const BUILDS = "builds.log";
const RELEASE = "release";
/** The cell that `Atomics.wait` blocks on, so a helper's wait is synchronous. */
const PAUSE = new Int32Array(new SharedArrayBuffer(4));

interface ChildSpec {
  root: string;
  runId: number;
  /** True: the build writes its first file, then waits for the release file before it writes the rest. */
  hold: boolean;
  /** True: the build fails after it has written every file. */
  fail: boolean;
  /** The bounded wait of ensureTierAt (default: the rig's own limit). */
  waitMs?: number;
}

interface PeerResult {
  code: number | null;
  /** The completeness the peer found after ensureTierAt returned; undefined when it did not return. */
  complete: boolean | undefined;
  stderr: string;
}

interface Peer {
  /** Resolves once the peer has started, before it calls ensureTierAt. */
  entered: Promise<void>;
  done: Promise<PeerResult>;
}

function writeFile(root: string, rel: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), rel);
}

function buildCount(root: string): number {
  const file = path.join(root, BUILDS);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length : 0;
}

function tempRoot(t: TestContext): string {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-built-tier-")),
  );
  t.after(() => fs.rmSync(root, REMOVE_OPTIONS));
  return root;
}

/** The lock of the run `runId` in `root`, at the path that ensureTierAt names. */
function lockOf(root: string, runId: number): string {
  return path.join(root, "dist", `library-tier.${runId}.lock`);
}

/** Leaves a lock of the run `runId` in `root`, as a build of that run holds it. */
function holdLock(root: string, runId: number): void {
  fs.mkdirSync(path.join(root, "dist"), { recursive: true });
  fs.writeFileSync(lockOf(root, runId), "");
}

function spawnPeer(spec: ChildSpec): Peer {
  const child = spawn(
    process.execPath,
    [NO_TYPELESS_WARNING, import.meta.filename, CHILD, JSON.stringify(spec)],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  let markEntered: () => void = () => {};
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve;
  });
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
    if (stdout.includes("entered\n")) markEntered();
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const done = new Promise<PeerResult>((resolve) => {
    child.on("close", (code) => {
      markEntered();
      const line = stdout.split("\n").find((text) => text.startsWith("{"));
      const complete =
        line === undefined ? undefined : (JSON.parse(line) as { complete: boolean }).complete;
      resolve({ code, complete, stderr });
    });
  });
  return { entered, done };
}

/**
 * Starts `count` processes of one run at once, waits until each has started, then writes the release file, so a held build
 * is released only after every peer has arrived at the lock. Resolves with the result of each process.
 */
async function runPeers(
  root: string,
  count: number,
  spec: Omit<ChildSpec, "root">,
): Promise<PeerResult[]> {
  const peers = Array.from({ length: count }, () => spawnPeer({ ...spec, root }));
  await Promise.all(peers.map((peer) => peer.entered));
  fs.writeFileSync(path.join(root, RELEASE), "");
  return Promise.all(peers.map((peer) => peer.done));
}

/** The helper child: one process of a run. It prints `entered` before its call, and its completeness after the call. */
function runTierChild(spec: ChildSpec): void {
  const build = (): void => {
    fs.appendFileSync(path.join(spec.root, BUILDS), `${process.pid}\n`);
    writeFile(spec.root, TIER_FILES[0] as string);
    if (spec.hold) awaitRelease(spec.root);
    for (const file of TIER_FILES.slice(1)) writeFile(spec.root, file);
    if (spec.fail) throw new Error("the fixture build failed on purpose");
  };
  process.stdout.write("entered\n");
  ensureTierAt(spec.root, spec.runId, build, spec.waitMs);
  const complete = TIER_FILES.every((file) => fs.existsSync(path.join(spec.root, file)));
  process.stdout.write(`${JSON.stringify({ complete })}\n`);
}

/** Holds a build until the parent writes the release file; the bound only ends a helper whose parent has died. */
function awaitRelease(root: string): void {
  const limit = Date.now() + 60_000;
  while (!fs.existsSync(path.join(root, RELEASE))) {
    if (Date.now() >= limit) throw new Error("no release file: the parent of this build is gone");
    Atomics.wait(PAUSE, 0, 0, 20);
  }
}

/** What a probe test file records: the run id of its test run and the pid of its own process. */
interface Probe {
  runId: number;
  pid: number;
}

/** The source of a test file that writes its run id and its own pid to `out`, in its own process. */
function probeSource(rigUrl: string, out: string): string {
  return [
    `import fs from "node:fs";`,
    `import { testRunId } from ${JSON.stringify(rigUrl)};`,
    `fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ runId: testRunId(), pid: process.pid }));`,
    "",
  ].join("\n");
}

/**
 * Runs `node --test` over `files` in `cwd`, so each file is a child of this runner. Resolves with the runner's pid, its exit
 * code and its output. NODE_TEST_CONTEXT is removed: when it is set, the runner acts as a child of an outer runner and runs
 * no file.
 */
function runNodeTest(
  cwd: string,
  files: readonly string[],
): Promise<{ pid: number | undefined; code: number | null; output: string }> {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NO_TYPELESS_WARNING, "--test", ...files], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ pid: child.pid, code, output }));
  });
}

function readProbe(root: string, file: string): Probe {
  return JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as Probe;
}

if (process.argv[2] === CHILD) {
  runTierChild(JSON.parse(process.argv[3] ?? "null") as ChildSpec);
} else {
  describe("the built library tier of a test run", () => {
    test("the processes of one run build the tier once, and each returns with the tier complete", async (t) => {
      const root = tempRoot(t);
      const peers = await runPeers(root, 4, { runId: RUN_A, hold: true, fail: false });
      assert.equal(buildCount(root), 1);
      assert.deepEqual(
        peers.map((peer) => [peer.code, peer.complete]),
        [
          [0, true],
          [0, true],
          [0, true],
          [0, true],
        ],
      );
    });

    test("a partial tier with no marker of this run is rebuilt before a process returns", async (t) => {
      const root = tempRoot(t);
      writeFile(root, TIER_FILES[0] as string);
      const [peer] = await runPeers(root, 1, { runId: RUN_A, hold: false, fail: false });
      assert.equal(buildCount(root), 1);
      assert.deepEqual([peer?.code, peer?.complete], [0, true]);
    });

    test("a lock of another run over a partial tier blocks no process of this run, which rebuild it once", async (t) => {
      const root = tempRoot(t);
      writeFile(root, TIER_FILES[0] as string);
      holdLock(root, RUN_B);
      const peers = await runPeers(root, 4, { runId: RUN_A, hold: true, fail: false });
      assert.equal(buildCount(root), 1);
      assert.deepEqual(
        peers.map((peer) => [peer.code, peer.complete]),
        [
          [0, true],
          [0, true],
          [0, true],
          [0, true],
        ],
      );
    });

    test("a marker of another run is not accepted, and a complete tier of this run is kept", async (t) => {
      const root = tempRoot(t);
      await runPeers(root, 1, { runId: RUN_A, hold: false, fail: false });
      const [other] = await runPeers(root, 1, { runId: RUN_B, hold: false, fail: false });
      const [again] = await runPeers(root, 1, { runId: RUN_B, hold: false, fail: false });
      assert.equal(buildCount(root), 2);
      assert.deepEqual([other?.code, other?.complete], [0, true]);
      assert.deepEqual([again?.code, again?.complete], [0, true]);
    });

    test("a failed build leaves no marker and no lock, and its failure is reported", async (t) => {
      const root = tempRoot(t);
      const [failed] = await runPeers(root, 1, { runId: RUN_A, hold: false, fail: true });
      assert.notEqual(failed?.code, 0);
      assert.match(failed?.stderr ?? "", /the fixture build failed on purpose/);
      assert.equal(fs.existsSync(path.join(root, TIER_MARKER)), false);
      assert.equal(fs.existsSync(lockOf(root, RUN_A)), false);
      const [retry] = await runPeers(root, 1, { runId: RUN_A, hold: false, fail: false });
      assert.equal(buildCount(root), 2);
      assert.deepEqual([retry?.code, retry?.complete], [0, true]);
    });

    test("a held lock fails the bounded wait, and the error names the lock", (t) => {
      const root = tempRoot(t);
      holdLock(root, RUN_A);
      let built = false;
      assert.throws(
        () =>
          ensureTierAt(
            root,
            RUN_A,
            () => {
              built = true;
            },
            0,
          ),
        (error: Error) =>
          error.message.includes(lockOf(root, RUN_A)) && error.message.includes("delete that file"),
      );
      assert.equal(built, false);
      assert.equal(
        fs.existsSync(lockOf(root, RUN_A)),
        true,
        "a failed wait leaves the peer's lock alone",
      );
    });

    test("the files of one node --test run record one run id, the runner's pid, and not their own pid", async (t) => {
      const root = tempRoot(t);
      const rig = new URL("./lib/launcher-rig.ts", import.meta.url).href;
      fs.writeFileSync(path.join(root, "first.test.ts"), probeSource(rig, "first.json"));
      fs.writeFileSync(path.join(root, "second.test.ts"), probeSource(rig, "second.json"));
      const run = await runNodeTest(root, ["first.test.ts", "second.test.ts"]);
      assert.equal(run.code, 0, run.output);
      const first = readProbe(root, "first.json");
      const second = readProbe(root, "second.json");
      assert.equal(first.runId, second.runId);
      assert.equal(first.runId, run.pid);
      assert.notEqual(first.runId, first.pid);
      assert.notEqual(second.runId, second.pid);
    });
  });
}
