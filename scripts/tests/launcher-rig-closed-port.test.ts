// launcher-rig-closed-port.test.ts — closedPort() never returns a default daemon port (#2501).
// An OS-assigned port can land on 41893 (Linux ephemeral range); runtime-rig refuses a run that
// names one, so closedPort redraws. The OS draw is injected to force the collision.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOSED_PORT_DRAWS, closedPort } from "./lib/launcher-rig.ts";
import { DEFAULT_DAEMON_PORTS } from "./lib/production-ports.ts";

test("closedPort redraws past every default daemon port", async () => {
  const drawn = [41893, 8001, 8021, 52000];
  let calls = 0;
  const port = await closedPort(async () => drawn[calls++] as number);
  assert.equal(port, 52000);
  assert.equal(calls, 4, "each refused port is redrawn, none is returned");
});

test("closedPort keeps a port that is not a default daemon port, on the first draw", async () => {
  let calls = 0;
  assert.equal(await closedPort(async () => (calls++, 52001)), 52001);
  assert.equal(calls, 1);
});

test("closedPort gives up after CLOSED_PORT_DRAWS refused draws", async () => {
  let calls = 0;
  await assert.rejects(
    closedPort(async () => (calls++, 41893)),
    /no OS-assigned port outside/,
  );
  assert.equal(calls, CLOSED_PORT_DRAWS);
});

test("the default draw never returns a default daemon port", async () => {
  for (let i = 0; i < 20; i++)
    assert.ok(!DEFAULT_DAEMON_PORTS.includes(String(await closedPort())));
});
