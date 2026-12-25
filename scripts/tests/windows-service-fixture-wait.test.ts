// windows-service-fixture-wait.test.ts — portable proof (issue 2007) of the restart wait of
// service-windows.test.ts: a daemon restarted by the keep-alive trigger BEFORE the test's `start`
// must be found. The former pattern (clear state.json, call start, wait for a state file) hangs in
// that case; waitForNewInstance does not. Runs on every OS, no Task Scheduler involved.

import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { freePort, waitFor, type DaemonState } from "./lib/windows-service-fixture.ts";
import { waitForNewInstance } from "./lib/wait-for-instance.ts";

const st = (instance: string, port = 1): DaemonState => ({ pid: 1, ppid: 0, port, instance });
const up = () => Promise.resolve(true);

/** A net.Server stand-in: listen(0) takes the next port of `next`, as the OS would issue it. */
function osIssuing(next: () => number): net.Server {
  let port = 0;
  const srv = {
    once: () => srv,
    listen: (_p: number, _h: string, cb: () => void) => {
      port = next();
      cb();
      return srv;
    },
    address: () => ({ port, family: "IPv4", address: "127.0.0.1" }),
    close: (cb: () => void) => {
      cb();
      return srv;
    },
  };
  return srv as unknown as net.Server;
}

test("freePort: a port already handed out is skipped when the OS issues it again", async (t) => {
  const issued = [45000, 45000, 45001];
  let n = 0;
  t.mock.method(net, "createServer", () => osIssuing(() => issued[n++] ?? 45002));
  assert.deepEqual([await freePort(), await freePort()], [45000, 45001]);
});

test("freePort: a default daemon port is skipped when the OS issues it", async (t) => {
  const issued = [41893, 8021, 45010];
  let n = 0;
  t.mock.method(net, "createServer", () => osIssuing(() => issued[n++] ?? 45011));
  assert.equal(await freePort(), 45010);
});

test("freePort: gives up rather than repeat a port when the OS keeps issuing it", async (t) => {
  t.mock.method(net, "createServer", () => osIssuing(() => 46000));
  assert.equal(await freePort(), 46000);
  await assert.rejects(freePort(), /no loopback port this process has not handed out/);
});

test("former pattern: a restart that landed before the state was cleared is never seen", async () => {
  let state: DaemonState | null = st("B"); // the keep-alive restart already wrote its state
  state = null; // clearState(c)
  await assert.rejects(
    waitFor("daemon restarted by start", () => state, 300, 20),
    /timed out/,
  );
});

test("new wait: finds the instance the keep-alive trigger started before `start`", async () => {
  const got = await waitForNewInstance(() => st("B"), "A", up, 300, 20);
  assert.equal(got.instance, "B");
});

test("new wait: finds an instance that becomes ready after a delay, once healthy", async () => {
  const t0 = Date.now();
  const read = () => (Date.now() - t0 > 150 ? st("B") : st("A"));
  const probe = () => Promise.resolve(Date.now() - t0 > 250);
  const got = await waitForNewInstance(read, "A", probe, 2000, 20);
  assert.equal(got.instance, "B");
  assert.ok(Date.now() - t0 >= 250, "waited for the healthz probe");
});

test("new wait: bounded, and names what it saw", async () => {
  await assert.rejects(
    waitForNewInstance(() => st("A"), "A", up, 150, 20),
    /no new instance/,
  );
  await assert.rejects(
    waitForNewInstance(
      () => st("B"),
      "A",
      () => Promise.resolve(false),
      150,
      20,
    ),
    /not healthy/,
  );
});
