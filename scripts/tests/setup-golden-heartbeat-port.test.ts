// setup-golden-heartbeat-port.test.ts — the stand-ins of the setup golden (the Chroma heartbeat and the
// MCP daemon) never take an OS-assigned port that is a standalone token of the sandbox they run in
// (issue #2321). The golden normalises such a port to a placeholder in the after-tree only, so a
// colliding port flags every sandbox file holding its digits as changed (41893 flagged the 7 files of
// the flaky run, and the copied tree holds 13 other such numbers). Cases: (a) the heartbeat redraw and
// (b) the daemon redraw, each with an injected token set (60000 is a token of the copied tree), the
// real set (41893 and 8021), and 200 / 20 real draws; (c) the set is derived from the copied tree (a
// drift guard over the Linux ephemeral range, and a new number in a copied file is read), plus the
// mechanism that makes the guard necessary, pinned on a small tree. No Linux recordings are needed.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { PORT_DRAWS, collidingPorts, tokensUnder } from "./lib/golden-port-guard.ts";
import { PROD_PORTS } from "./lib/production-ports.ts";
import { startChromaHeartbeat } from "./lib/setup-golden-common.ts";
import type { Beat } from "./lib/setup-golden-common.ts";
import { startGoldenDaemon } from "./lib/setup-golden-daemon.ts";
import type { DaemonOpener } from "./lib/setup-golden-daemon.ts";
import { createSetupSandbox } from "./lib/setup-sandbox.ts";
import { snapshot, treeOf } from "./lib/setup-golden-tree.ts";
import type { Roots } from "./lib/setup-golden-tree.ts";

/** An injected opener: draw n returns draws[n] (the last value repeats); every stop is recorded. */
function scripted(draws: readonly number[]): {
  open: () => Promise<Beat>;
  closed: number[];
  calls: () => number;
} {
  const closed: number[] = [];
  let calls = 0;
  const open = async (): Promise<Beat> => {
    const port = draws[Math.min(calls, draws.length - 1)] as number;
    calls += 1;
    return {
      port,
      stop: () => {
        closed.push(port);
      },
    };
  };
  return { open, closed, calls: () => calls };
}

/** An injected daemon opener: the same script as `scripted`, with the `wanted` port of each call recorded. */
function scriptedDaemon(draws: readonly number[]): {
  open: DaemonOpener;
  closed: number[];
  wanted: string[];
} {
  const closed: number[] = [];
  const wanted: string[] = [];
  let calls = 0;
  const open: DaemonOpener = async (_probe, want) => {
    wanted.push(want);
    const port = draws[Math.min(calls, draws.length - 1)] as number;
    calls += 1;
    return {
      port,
      stop: () => {
        closed.push(port);
      },
      requests: async () => [],
    };
  };
  return { open, closed, wanted };
}

/** A real loopback listener on an OS-assigned port: the draw the heartbeat child makes, in process. */
function listenLoopback(): Promise<Beat> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      resolve({
        port,
        stop: () => {
          server.close();
        },
      });
    });
  });
}

/**
 * The standalone five-digit numbers of the text files under `dir`, by a walk of its own (the snapshot's
 * rules: no `.git` or `node_modules`, no symlink, no binary file). The oracle of the drift guard.
 */
function numbersIn(dir: string, out: Set<string>): void {
  for (const name of fs.readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      numbersIn(full, out);
      continue;
    }
    const bytes = fs.readFileSync(full);
    if (bytes.includes(0)) continue;
    for (const m of bytes.toString("utf8").matchAll(/(?<![0-9A-Za-z])\d{5}(?![0-9A-Za-z])/g))
      out.add(m[0]);
  }
}

const inEphemeralRange = (digits: string): boolean => {
  const value = Number(digits);
  return value >= 32768 && value <= 60999;
};

describe("Chroma heartbeat draw (issue #2321)", () => {
  it("a draw on a token of the copied tree is stopped and redrawn; the first other port is kept", async () => {
    const s = scripted([60000, 60000, 40123]);
    const beat = await startChromaHeartbeat(s.open, new Set(["60000"]));
    assert.equal(beat.port, 40123);
    assert.deepEqual(s.closed, [60000, 60000]);
    assert.equal(s.calls(), 3);
  });

  it("with the real set, 41893 and 8021 are refused as well", async () => {
    const s = scripted([41893, 8021, 40123]);
    const beat = await startChromaHeartbeat(s.open);
    assert.equal(beat.port, 40123);
    assert.deepEqual(s.closed, [41893, 8021]);
  });

  it("gives up after PORT_DRAWS colliding draws, stopping each one", async () => {
    const s = scripted([60000]);
    await assert.rejects(startChromaHeartbeat(s.open, new Set(["60000"])), /in 50 draws/);
    assert.equal(s.calls(), PORT_DRAWS);
    assert.equal(s.closed.length, PORT_DRAWS);
  });

  it("200 real draws never yield a colliding port", async () => {
    const colliding = collidingPorts();
    const seen: number[] = [];
    for (let i = 0; i < 200; i++) {
      const beat = await startChromaHeartbeat(listenLoopback);
      seen.push(beat.port);
      beat.stop();
    }
    assert.equal(seen.length, 200);
    assert.deepEqual(
      seen.filter((port) => colliding.has(String(port))),
      [],
    );
  });

  it("the reason for the guard: a literal that equals a token of the sandbox copy lists each file holding it", () => {
    const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "golden-heartbeat-port-"));
    try {
      const roots: Roots = {
        root: base,
        repo: path.join(base, "repo"),
        home: path.join(base, "home"),
      };
      const holder = path.join(roots.repo, "scripts/lib/service/names.ts");
      fs.mkdirSync(path.dirname(holder), { recursive: true });
      fs.mkdirSync(roots.home, { recursive: true });
      fs.writeFileSync(holder, 'export const DEFAULT_PORT = "41893";\n');
      fs.writeFileSync(
        path.join(roots.repo, "scripts/lib/other.ts"),
        'export const PORT = "8001";\n',
      );
      // The before snapshot takes no literals, as runOnce does; treeOf normalises the after-tree with them.
      const before = snapshot(roots);
      const withLiteral: Roots = { ...roots, literals: [["41893", "<CHROMA_PORT>"]] };
      assert.deepEqual(
        treeOf(withLiteral, before).map((e) => `${e.kind} ${e.path}`),
        ["file <REPO>/scripts/lib/service/names.ts"],
      );
      // Normalised on both sides alike, the same tree reads as unchanged: the guard is about the asymmetry.
      assert.deepEqual(treeOf(withLiteral, snapshot(withLiteral)), []);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("daemon stand-in draw (issue #2321)", () => {
  it("an OS-assigned draw on a token of the copied tree is stopped and redrawn", async () => {
    const s = scriptedDaemon([60000, 40123]);
    const daemon = await startGoldenDaemon({ port: "0" }, s.open, new Set(["60000"]));
    assert.equal(daemon.port, 40123);
    assert.deepEqual(s.closed, [60000]);
    assert.deepEqual(s.wanted, ["0", "0"]);
  });

  it("gives up after PORT_DRAWS colliding draws, stopping each one", async () => {
    const s = scriptedDaemon([60000]);
    await assert.rejects(
      startGoldenDaemon({ port: "0" }, s.open, new Set(["60000"])),
      /in 50 draws/,
    );
    assert.equal(s.closed.length, PORT_DRAWS);
  });

  it("an explicit port is the caller's own choice: it is not drawn again", async () => {
    const s = scriptedDaemon([60000]);
    const daemon = await startGoldenDaemon({ port: "60000" }, s.open, new Set(["60000"]));
    assert.equal(daemon.port, 60000);
    assert.deepEqual(s.closed, []);
    assert.deepEqual(s.wanted, ["60000"]);
  });

  it("20 real daemon draws never yield a colliding port", async () => {
    const colliding = collidingPorts();
    for (let i = 0; i < 20; i++) {
      const daemon = await startGoldenDaemon({ port: "0" });
      assert.ok(daemon.port > 0);
      assert.ok(!colliding.has(String(daemon.port)), `drew ${daemon.port}`);
      daemon.stop();
    }
  });
});

describe("the colliding set is derived from the copied tree (issue #2321)", () => {
  it("the real set holds 41893, a token of the copied tree, and 8021, a production port", () => {
    assert.ok(collidingPorts().has("41893"));
    assert.ok(collidingPorts().has("8021"));
  });

  it("drift guard: every ephemeral-range number standalone in a real copy is in the set", () => {
    const sb = createSetupSandbox();
    try {
      const found = new Set<string>();
      numbersIn(sb.repo, found);
      numbersIn(sb.home, found);
      const inRange = [...found].filter(inEphemeralRange);
      assert.ok(inRange.includes("41893"), "the oracle must see the known holder 41893");
      assert.deepEqual(
        inRange.filter((digits) => !collidingPorts().has(digits)),
        [],
      );
    } finally {
      sb.dispose();
    }
  });

  it("win32 returns exactly the production ports and builds no sandbox (issue #2321, Windows job)", () => {
    const set = collidingPorts("win32", () => {
      throw new Error("a sandbox was built on win32");
    });
    assert.deepEqual([...set].sort(), [...PROD_PORTS].sort());
  });

  it("a number that a copied file gains is read by the scan: nothing is listed by hand", () => {
    const sb = createSetupSandbox();
    try {
      fs.writeFileSync(
        path.join(sb.repo, "scripts", "lib", "new-port-holder.ts"),
        'export const PORT = "45678";\n',
      );
      assert.ok(tokensUnder([sb.repo, sb.home]).has("45678"));
    } finally {
      sb.dispose();
    }
  });
});
