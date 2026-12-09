// Tests of the Linux machines without a systemd user manager in scripts/lib/setup/chroma-install.ts
// (issue #2160): `systemctl` absent and the user bus unavailable fall back to the detached start instead
// of aborting setup; a manager that answers but refuses `enable --now` stays a hard failure; the macOS
// path is unchanged. The Spawner and the detached start are injected: nothing is ever run.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";

import { installChromaDaemon } from "../lib/setup/chroma-install.ts";
import {
  LABEL,
  UNIT,
  clock,
  detached,
  posixTest,
  sandbox,
  setup,
  useSandbox,
} from "./lib/chroma-install-harness.ts";

useSandbox();
const manual = () => `node ${path.join(sandbox.repoDir, "scripts", "start-chroma-server.ts")}`;

posixTest(
  "linux: an enable failure prints systemctl's message and the manual command",
  async () => {
    const r = setup({
      platform: "linux",
      answer: { match: "enable", status: 1, stderr: "Failed to enable unit: Access denied\n" },
    });
    const d = detached();
    assert.equal(
      (await installChromaDaemon(r.args, { ...clock(0).seams, startDetached: d.start })).ok,
      false,
    );
    assert.deepEqual(r.out.slice(-3), [
      "  systemctl: Failed to enable unit: Access denied",
      `  To run the daemon without the service: ${manual()}`,
      "  ERROR: systemctl --user enable --now failed.",
    ]);
    assert.equal(d.seen.length, 0);
  },
);

posixTest("linux: a failed `daemon-reload` on a ready manager is a hard failure too", async () => {
  const r = setup({ platform: "linux", fail: "daemon-reload" });
  const d = detached();
  assert.equal(
    (await installChromaDaemon(r.args, { ...clock(0).seams, startDetached: d.start })).ok,
    false,
  );
  assert.equal(r.out.at(-1), "  ERROR: systemctl --user enable --now failed.");
  assert.deepEqual(
    r.calls.map((a) => a.slice(1)),
    [
      ["--user", "show-environment"],
      ["--user", "daemon-reload"],
    ],
  );
  assert.equal(d.seen.length, 0);
});

posixTest("linux: `systemctl` absent falls back to the detached start, setup goes on", async () => {
  const r = setup({ platform: "linux", answer: { match: "show-environment", status: 127 } });
  const c = clock(1);
  const d = detached();
  const res = await installChromaDaemon(r.args, { ...c.seams, startDetached: d.start });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(
    r.calls.map((a) => a.slice(1)),
    [["--user", "show-environment"]], // never daemon-reload nor enable
  );
  assert.ok(r.out.some((l) => l.startsWith("  WARNING: systemctl not found")));
  assert.ok(
    r.out.includes("  It is not supervised and will not restart after a reboot or a logout."),
  );
  assert.ok(!r.out.some((l) => l.includes("ERROR")));
  assert.equal(d.seen.length, 1);
  const seen = d.seen[0];
  assert.equal(seen?.repoRoot, sandbox.repoDir);
  assert.equal(seen?.home, r.home);
  assert.equal(seen?.platform, process.platform);
  assert.equal(seen?.env["MEMPALACE_PYTHON"], r.args.python); // the interpreter of this run
  assert.equal(c.probes(), 2); // the health check still confirms the daemon answers
  // The unit is still written: it is picked up if systemd is later available.
  assert.ok(existsSync(path.join(r.home, ".config", "systemd", "user", `${UNIT}.service`)));
});

posixTest("linux: no user bus falls back too, and names systemctl's reason", async () => {
  const r = setup({
    platform: "linux",
    answer: {
      match: "show-environment",
      status: 1,
      stderr: "Failed to connect to bus: No medium found\n",
    },
  });
  const d = detached();
  const res = await installChromaDaemon(r.args, { ...clock(0).seams, startDetached: d.start });
  assert.deepEqual(res, { ok: true });
  assert.ok(
    r.out.includes(
      "  WARNING: the systemd user manager is not reachable (Failed to connect to bus: No medium found) — no user bus or PID 1 is not systemd.",
    ),
  );
  assert.ok(r.out.includes("           This is typical of a container or of WSL without systemd."));
  assert.deepEqual(
    r.calls.map((a) => a.slice(1)),
    [["--user", "show-environment"]],
  );
  assert.equal(d.seen.length, 1);
});

posixTest("linux: the diagnostic is plain without a stderr line", async () => {
  const r = setup({ platform: "linux", answer: { match: "show-environment", status: 1 } });
  await installChromaDaemon(r.args, { ...clock(0).seams, startDetached: detached().start });
  assert.ok(
    r.out.includes(
      "  WARNING: the systemd user manager is not reachable — no user bus or PID 1 is not systemd.",
    ),
  );
});

posixTest(
  "linux: a fallback that does not start the daemon stops with the manual command",
  async () => {
    const r = setup({ platform: "linux", answer: { match: "show-environment", status: 127 } });
    const c = clock(0);
    const d = detached(1);
    assert.deepEqual(await installChromaDaemon(r.args, { ...c.seams, startDetached: d.start }), {
      ok: false,
    });
    assert.deepEqual(r.out.slice(-2), [
      "  ERROR: the detached start of the daemon failed.",
      `         Start it yourself, then re-run setup: ${manual()}`,
    ]);
    assert.equal(c.probes(), 0);
  },
);

posixTest(
  "linux: a detached start that reports 0 but never answers still fails the health check",
  async () => {
    const r = setup({ platform: "linux", answer: { match: "show-environment", status: 127 } });
    const c = clock(Infinity);
    const res = await installChromaDaemon(r.args, { ...c.seams, startDetached: detached().start });
    assert.equal(res.ok, false);
    assert.equal(r.out.at(-2), `  ERROR: daemon '${LABEL}' did not become healthy.`);
  },
);

posixTest("darwin: launchd path is unchanged — no systemd probe, no detached start", async () => {
  const r = setup({ platform: "darwin" });
  const d = detached();
  assert.deepEqual(
    await installChromaDaemon(r.args, { ...clock(0).seams, startDetached: d.start }),
    {
      ok: true,
    },
  );
  assert.deepEqual(
    r.calls.map((a) => a.slice(1)),
    [["list"], ["load", "-w", path.join(r.home, "Library", "LaunchAgents", `${LABEL}.plist`)]],
  );
  assert.equal(d.seen.length, 0);
  const failed = setup({ platform: "darwin", fail: "load" });
  assert.equal(
    (await installChromaDaemon(failed.args, { ...clock(0).seams, startDetached: d.start })).ok,
    false,
  );
  assert.equal(d.seen.length, 0); // a launchctl failure never falls back
});
