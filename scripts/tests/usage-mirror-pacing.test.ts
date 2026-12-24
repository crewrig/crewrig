// usage-mirror-pacing.test.ts — the write-time pacing of the usage mirror (spec 0207 R13(a)-(d),
// spec 0253 R7 back-off gate): a pause after each call, a stop at the first timeout and at the
// limit of the whole drain, the 2-minute back-off after a timeout, a lock kept fresh through a
// long drain, and the explicit run's own rules (no pause, says how many are left, exit 1 when it
// gives up the lock). Each test builds its own rig against the fake daemon. The limits are
// shortened through the options of catchUp(); the lock's staleness through its environment
// variable. A timeout still costs the client's real two-second limit (mcp.js CALL_TIMEOUT_MS).

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, test } from "node:test";

import { seedOpts } from "./lib/usage-mirror-records.ts";
import {
  callCount,
  closeRig,
  control,
  createRig,
  drawerCount,
  drawersForSource,
  entryPath,
  logLines,
  mirroredPath,
  openRig,
  pendingCount,
  pendingPath,
  type Rig,
  runShim,
  SKIP_REASON,
  setMarkerMtime,
  sourceToolFailure,
  startFake,
  waitFor,
  writeRecord,
} from "./lib/usage-mirror-rig.ts";
import { REPO } from "./lib/worktree-fixtures.ts";

const CLI = "claude-code";
const PERIOD = "2022-11";
const INSTANT = "2022-11-01T00:00:00.000Z";
const ADD = "mempalace_add_drawer";
const LATENCY_MS = 200;
const TIMEOUT_DELAY_MS = 2500; // answers after the client's 2 s limit

interface CatchUpOpts {
  explicit?: boolean;
  pauseFactor?: number;
  drainLimitMs?: number;
}
const require = createRequire(import.meta.url);
// test-select: loads scripts/lib/usage-store/mirror.js
const mirror = require(path.join(REPO, "scripts/lib/usage-store/mirror.js")) as {
  catchUp(opts?: CatchUpOpts): Promise<{ ran: boolean; pending?: number }>;
};

async function withRig(name: string, fn: (rig: Rig) => Promise<void>): Promise<void> {
  const rig = await openRig(createRig(name));
  try {
    await fn(rig);
  } finally {
    await closeRig(rig);
  }
}

/** `n` quiet records, journaled and pending, dated one second apart so the drain visits them in order. */
function seedOrdered(rig: Rig, tag: string, n: number): string[] {
  const rids = seedOpts(tag, CLI, INSTANT, n).map((o) => writeRecord(o));
  rids.forEach((rid, i) =>
    setMarkerMtime(pendingPath(rig, CLI, PERIOD, rid), Date.now() - (n - i) * 1000),
  );
  return rids;
}

/** Arrival instants (ms) of the add_drawer calls the fake received, in order. */
function arrivals(rig: Rig): number[] {
  return logLines(rig)
    .filter((l) => l.includes(`"tool":"${ADD}"`))
    .map((l) => Date.parse((JSON.parse(l) as { ts: string }).ts));
}

const stampPath = (rig: Rig): string => path.join(rig.root, "mirror", "unreachable.stamp");
const lockPath = (rig: Rig): string => path.join(rig.root, "locks", "mirror.lock");

/** An unreachable stamp with the given text, dated `ageMs` ago. */
function stamp(rig: Rig, text: string, ageMs: number): void {
  fs.mkdirSync(path.dirname(stampPath(rig)), { recursive: true });
  fs.writeFileSync(stampPath(rig), text);
  setMarkerMtime(stampPath(rig), Date.now() - ageMs);
}

const latencyOn = (rig: Rig, ms: number, recordIds: string[] | null = null): Promise<void> =>
  control(rig, { latency: { tool: ADD, ms, recordIds } });

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("usage mirror pacing", { skip: SKIP_REASON }, () => {
  // R13(a): a write-time pause of three times each call, an explicit run without one
  test("a write-time drain pauses three times as long as a call; an explicit run does not pause", async () => {
    await withRig("pace-pause", async (rig) => {
      seedOrdered(rig, "pace-w", 3);
      await startFake(rig);
      await latencyOn(rig, LATENCY_MS);
      assert.equal((await mirror.catchUp({ explicit: false })).ran, true);
      const write = arrivals(rig);
      assert.equal(write.length, 3, "three calls");
      for (let i = 1; i < write.length; i++) {
        const gap = write[i] - write[i - 1];
        assert.ok(gap >= 3 * LATENCY_MS, `write-time gap before call ${i + 1}: ${gap} ms`);
      }
      seedOrdered(rig, "pace-e", 3);
      assert.equal((await mirror.catchUp({ explicit: true })).ran, true);
      const explicit = arrivals(rig).slice(write.length);
      assert.equal(explicit.length, 3, "three explicit calls");
      for (let i = 1; i < explicit.length; i++) {
        const gap = explicit[i] - explicit[i - 1];
        assert.ok(gap < 3 * LATENCY_MS, `explicit gap before call ${i + 1}: ${gap} ms`);
      }
    });
  });

  // R13(a): the whole drain ends at its limit; what is left stays pending and nothing is lost
  test("a write-time drain ends at its limit and every record it did not reach stays pending", async () => {
    await withRig("pace-limit", async (rig) => {
      const rids = seedOrdered(rig, "pace-lim", 3);
      await startFake(rig);
      await latencyOn(rig, LATENCY_MS);
      assert.equal((await mirror.catchUp({ explicit: false, drainLimitMs: 1500 })).ran, true);
      const calls = callCount(rig, ADD);
      assert.ok(calls >= 1 && calls <= 2, `calls before the limit: ${calls}`);
      assert.equal(pendingCount(rig), 3 - calls);
      assert.ok(!fs.existsSync(stampPath(rig)), "no timeout, so no stamp");
      for (const rid of rids.slice(calls))
        assert.ok(fs.existsSync(pendingPath(rig, CLI, PERIOD, rid)), "reached record not pending");
    });
  });

  // R13(a) regression: a timeout ends the WHOLE drain, not one pass of it
  test("a timeout ends the whole write-time drain: no further call, the stamp stays, the rest stays pending", async () => {
    await withRig("pace-timeout", async (rig) => {
      const rids = seedOrdered(rig, "pace-to", 3);
      await startFake(rig);
      await control(rig, { latency: { tool: ADD, ms: TIMEOUT_DELAY_MS, recordIds: [rids[1]] } });
      assert.equal((await mirror.catchUp({ explicit: false })).ran, true);
      assert.equal(
        callCount(rig, ADD),
        2,
        "the first record, then the one that timed out; no third call",
      );
      assert.ok(fs.existsSync(mirroredPath(rig, CLI, PERIOD, rids[0])), "first record mirrored");
      assert.equal(
        drawersForSource(rig, entryPath(rig, CLI, PERIOD, rids[1])).length,
        1,
        "the late write landed",
      );
      assert.equal(
        drawersForSource(rig, entryPath(rig, CLI, PERIOD, rids[2])).length,
        0,
        "third never sent",
      );
      assert.ok(
        fs.existsSync(pendingPath(rig, CLI, PERIOD, rids[1])),
        "timed-out record still pending",
      );
      assert.ok(
        fs.existsSync(pendingPath(rig, CLI, PERIOD, rids[2])),
        "unsent record still pending",
      );
      assert.equal(
        fs.readFileSync(stampPath(rig), "utf8").trim(),
        "timeout",
        "stamp records the timeout",
      );
    });
  });

  // R13(a) regression: a stopping call that is not a timeout ends the whole write-time drain too
  test("a stop that is not a timeout ends the whole write-time drain: no further call, the rest stays pending", async () => {
    await withRig("pace-stop", async (rig) => {
      const rids = seedOrdered(rig, "pace-st", 3);
      await startFake(rig);
      // the daemon answers the second record without a success key: tool-unavailable, not a timeout
      await sourceToolFailure(rig, ADD, "no-success-key", [rids[1]]);
      assert.equal((await mirror.catchUp({ explicit: false })).ran, true);
      assert.equal(callCount(rig, ADD), 2, "the first record, then the refused one; no third call");
      assert.ok(fs.existsSync(mirroredPath(rig, CLI, PERIOD, rids[0])), "first record mirrored");
      assert.equal(
        drawersForSource(rig, entryPath(rig, CLI, PERIOD, rids[2])).length,
        0,
        "third never sent",
      );
      assert.ok(
        fs.existsSync(pendingPath(rig, CLI, PERIOD, rids[1])),
        "refused record still pending",
      );
      assert.ok(
        fs.existsSync(pendingPath(rig, CLI, PERIOD, rids[2])),
        "unsent record still pending",
      );
      assert.ok(!fs.existsSync(stampPath(rig)), "the daemon answered, so no stamp");
    });
  });

  // R13(a) regression: two timeouts in a row, over two catch-ups, end with exactly one drawer
  test("two timeouts in a row over two catch-ups still end with exactly one drawer per record", async () => {
    await withRig("pace-two", async (rig) => {
      const rids = seedOrdered(rig, "pace-two", 3);
      await startFake(rig);
      await latencyOn(rig, TIMEOUT_DELAY_MS, [rids[0]]);
      assert.equal((await mirror.catchUp({ explicit: false })).ran, true);
      assert.equal(callCount(rig, ADD), 1, "first catch-up: one call, a timeout");
      assert.equal((await mirror.catchUp({ explicit: false })).ran, true);
      assert.equal(callCount(rig, ADD), 2, "second catch-up: one more call, a timeout");
      assert.equal(drawersForSource(rig, entryPath(rig, CLI, PERIOD, rids[0])).length, 1);
      await latencyOn(rig, 0);
      assert.equal((await mirror.catchUp({ explicit: true })).ran, true);
      for (const rid of rids) {
        assert.equal(
          drawersForSource(rig, entryPath(rig, CLI, PERIOD, rid)).length,
          1,
          `${rid}: one drawer`,
        );
        assert.ok(fs.existsSync(mirroredPath(rig, CLI, PERIOD, rid)), `${rid}: mirrored`);
      }
      assert.equal(drawerCount(rig), 3);
    });
  });

  // R13(d): the lock stays fresh through a pause longer than its staleness limit
  test("the lock is kept fresh through a long pause, so a second catch-up cannot take it over", async () => {
    await withRig("pace-lock", async (rig) => {
      seedOrdered(rig, "pace-lk", 2);
      await startFake(rig);
      await latencyOn(rig, 400);
      await withEnv({ CREWRIG_USAGE_MIRROR_LOCK_STALE_MS: "1000" }, async () => {
        const drain = mirror.catchUp({ explicit: false });
        await sleep(1500);
        assert.deepEqual(await mirror.catchUp({ explicit: false }), { ran: false });
        assert.equal((await drain).ran, true);
      });
    });
  });

  // R13(c): an explicit run says how many records it leaves, and does not report completion
  test("an explicit run that stops with records pending says how many, and not that it completed", async () => {
    await withRig("pace-left", async (rig) => {
      seedOrdered(rig, "pace-left", 3);
      const run = runShim(rig, "usage-mirror");
      assert.equal(run.status, 0, "the explicit run keeps its exit status");
      assert.match(run.stdout, /catch-up stopped with 3 record\(s\) still pending/);
      assert.doesNotMatch(run.stdout, /catch-up complete/);
    });
  });

  // R13(c): giving up on the lock is a failure for the explicit run; the write-time run keeps 0
  test("an explicit run that gives up the lock exits 1; a write-time run that finds it held exits 0", async () => {
    await withRig("pace-lockx", async (rig) => {
      seedOrdered(rig, "pace-lockx", 1);
      fs.mkdirSync(path.dirname(lockPath(rig)), { recursive: true });
      fs.writeFileSync(lockPath(rig), "");
      const explicit = runShim(rig, "usage-mirror", [], { CREWRIG_USAGE_MIRROR_WAIT_MS: "300" });
      assert.equal(explicit.status, 1);
      assert.match(explicit.stdout, /gave up waiting for the catch-up lock/);
      const write = runShim(rig, "usage-mirror", ["--from-write"]);
      assert.equal(write.status, 0);
      assert.match(write.stdout, /already holds the catch-up lock/);
      fs.rmSync(lockPath(rig), { force: true });
    });
  });

  // R13(b): the back-off after a timeout is 2 minutes, an empty stamp keeps the configured delay
  test("after a timeout the next write waits 2 minutes; an empty stamp still waits the configured delay", async () => {
    await withRig("pace-backoff", async (rig) => {
      const [o1, o2, o3] = seedOpts("pace-bo", CLI, INSTANT, 3);
      await startFake(rig);
      const quiet = async (): Promise<void> => {
        await sleep(1000);
        assert.equal(callCount(rig, ADD), 0, "a write inside the back-off spawned a catch-up");
      };
      stamp(rig, "timeout\n", 60_000);
      writeRecord(o1!, true);
      await quiet();
      stamp(rig, "", 180_000);
      writeRecord(o2!, true);
      await quiet();
      stamp(rig, "timeout\n", 180_000);
      writeRecord(o3!, true);
      assert.ok(
        await waitFor(() => drawerCount(rig) === 3, 150, 100),
        "a write after 2 minutes spawned no catch-up",
      );
    });
  });
});
