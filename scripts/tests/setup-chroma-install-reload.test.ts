// setup-chroma-install-reload.test.ts — scripts/lib/setup/chroma-install.ts on a LOADED launchd agent
// (issue #2382): loadLaunchd/refreshLaunchd through the Spawner seam. The exact launchctl call sequence is
// asserted so the former "already loaded — skipping load." behaviour fails visibly.

import assert from "node:assert/strict";
import path from "node:path";
import { installChromaDaemon } from "../lib/setup/chroma-install.ts";
import type { Spawner } from "../lib/setup/context.ts";
import { LABEL, clock, posixTest, setup, useSandbox } from "./lib/chroma-install-harness.ts";
import type { Run } from "./lib/chroma-install-harness.ts";

useSandbox();

const uid = process.getuid?.() ?? 0;
const loaded = `123\t0\t${LABEL}\n`;
const gui = `gui/${uid}/${LABEL}`;

/** The run's spawner, answering `launchctl print` with `printed` and failing the verbs in `failing`. */
function withPrint(r: Run, printed: string, failing: string[] = []): Run {
  const inner = r.args.spawn;
  const spawn: Spawner = (argv, opts) => {
    if (argv[1] === "print") {
      r.calls.push([...argv]);
      return { status: 0, stdout: printed, stderr: "" };
    }
    if (failing.includes(argv[1] ?? "")) {
      r.calls.push([...argv]);
      return { status: 1, stdout: "", stderr: "" };
    }
    return inner(argv, opts);
  };
  return { ...r, args: { ...r.args, spawn } };
}

const plistOf = (r: Run): string => path.join(r.home, "Library", "LaunchAgents", `${LABEL}.plist`);
const verbs = (r: Run): string[] => r.calls.map((a) => a[1] ?? "");

posixTest(
  "regression #2382: a loaded agent holding another program is booted out then booted in",
  async () => {
    const base = setup({ platform: "darwin", listing: loaded });
    const r = withPrint(base, `${gui} = {\n\tprogram = /removed/old/node\n}\n`);

    const res = await installChromaDaemon(r.args, clock(0).seams);

    assert.equal(res.ok, true);
    assert.deepEqual(
      r.calls.map((a) => a.slice(1)),
      [["list"], ["print", gui], ["bootout", gui], ["bootstrap", `gui/${uid}`, plistOf(r)]],
    );
    assert.match(r.out.at(-1) ?? "", /Reloaded stale launchd agent: .*held \/removed\/old\/node/);
    assert.ok(!r.out.includes("  launchd agent already loaded — skipping load."));
  },
);

posixTest("a loaded agent holding the program the plist names is kept (no restart)", async () => {
  // The rendered plist runs the current Node.js (renderUnit's nodePath is process.execPath).
  const r = withPrint(
    setup({ platform: "darwin", listing: loaded }),
    `${gui} = {\n\tprogram = ${process.execPath}\n}\n`,
  );

  assert.equal((await installChromaDaemon(r.args, clock(0).seams)).ok, true);

  assert.deepEqual(verbs(r), ["list", "print"]);
  assert.equal(r.out.at(-1), "  launchd agent already loaded — skipping load.");
});

posixTest(
  "a failing bootstrap is retried, then stops the install with the bootstrap error",
  async () => {
    const r = withPrint(
      setup({ platform: "darwin", listing: loaded }),
      `${gui} = {\n\tprogram = /removed/old/node\n}\n`,
      ["bootstrap"],
    );

    const res = await installChromaDaemon(r.args, clock(0).seams);

    assert.equal(res.ok, false);
    assert.equal(r.out.at(-1), "  ERROR: launchctl bootstrap failed.");
    assert.deepEqual(verbs(r).slice(-4), ["bootout", "bootstrap", "bootstrap", "bootstrap"]);
  },
);

posixTest("print yields nothing and the plist's program exists: kept", async () => {
  const r = withPrint(setup({ platform: "darwin", listing: loaded }), "");

  assert.equal((await installChromaDaemon(r.args, clock(0).seams)).ok, true);

  assert.deepEqual(verbs(r), ["list", "print"]);
});
