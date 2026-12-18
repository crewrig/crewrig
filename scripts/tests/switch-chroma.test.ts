// switch-chroma.test.ts — scripts/lib/service/switch-chroma.ts and its wiring in switch-transaction.ts
// (issue #2382): a supervised ChromaDB is regenerated and reloaded BEFORE the MCP daemon is installed; a
// machine with no supervised definition is left alone; a failed installer stops the switch before the MCP
// daemon and before any assistant is registered.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { plistPathFor } from "../lib/service/launchd.ts";
import { serviceNames } from "../lib/service/names.ts";
import { switchChroma } from "../lib/service/switch-chroma.ts";
import { runSwitch } from "../lib/service/switch-transaction.ts";
import { unitPathFor } from "../lib/service/systemd.ts";
import { backend } from "./lib/switch-fixture.ts";

const platform: NodeJS.Platform = process.platform === "darwin" ? "darwin" : "linux";
const names = serviceNames("chroma", {});

let home = "";
let out: string[] = [];
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "switch-chroma-"));
  out = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const definition = (): string =>
  platform === "darwin" ? plistPathFor(names, home) : unitPathFor(names, home);
function supervise(): void {
  mkdirSync(path.dirname(definition()), { recursive: true });
  writeFileSync(definition(), "x");
}
function counting(ok: boolean): { installer: () => Promise<{ ok: boolean }>; count: () => number } {
  let n = 0;
  return { installer: async () => (n++, { ok }), count: () => n };
}
const base = (extra: Partial<Parameters<typeof switchChroma>[0]> = {}) => ({
  repoDir: "/repo",
  env: {},
  home,
  platform,
  io: { out: (l: string) => void out.push(l), err: () => undefined },
  ...extra,
});

describe("switchChroma", { skip: process.platform === "win32" }, () => {
  test("no supervised definition on disk: skipped, installer not called", async () => {
    const c = counting(true);

    assert.equal(await switchChroma(base({ installChroma: c.installer })), true);
    assert.equal(c.count(), 0);
    assert.deepEqual(out, []);
  });

  test("a definition present and the installer ok: proceeds, the installer ran once", async () => {
    supervise();
    const c = counting(true);

    assert.equal(await switchChroma(base({ installChroma: c.installer })), true);
    assert.equal(c.count(), 1);
    assert.deepEqual(out, []);
  });

  test("a definition present and the installer failing: false with the R5 message", async () => {
    supervise();

    assert.equal(await switchChroma(base({ installChroma: counting(false).installer })), false);
    assert.ok(
      out.some((l) =>
        l.includes("the ChromaDB daemon is not serving — no assistant has been switched"),
      ),
    );
  });

  test("an unsupervised platform (win32) is skipped even with the installer failing", async () => {
    const c = counting(false);

    assert.equal(await switchChroma(base({ platform: "win32", installChroma: c.installer })), true);
    assert.equal(c.count(), 0);
  });
});

describe("runSwitch wiring of the ChromaDB step", { skip: process.platform === "win32" }, () => {
  function fixture() {
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    const claude = path.join(home, ".claude.json");
    writeFileSync(claude, JSON.stringify({ mcpServers: { mempalace: { command: "old" } } }));
    const saved = { HOME: process.env["HOME"], USERPROFILE: process.env["USERPROFILE"] };
    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home;
    return {
      claude,
      restore: () => {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      },
      opts: (order: string[], chromaOk: boolean, env: NodeJS.ProcessEnv = {}) => ({
        rotate: false,
        repoDir: path.resolve(import.meta.dirname, "..", ".."),
        env: { ...process.env, PATH: bin, HOME: home, ...env },
        home,
        platform,
        io: { out: (l: string) => void out.push(l), err: () => undefined },
        removeClaude: () => undefined,
        backend,
        installChroma: async () => (order.push("chroma"), { ok: chromaOk }),
        installDaemon: async () => (order.push("daemon"), { ok: true, lines: [] }),
        replaceProcess: async () => (order.push("replace"), true),
        register: () => void order.push("register"),
        runStatus: () => (order.push("status"), 0),
      }),
    };
  }

  test("ChromaDB is installed before the MCP daemon", async () => {
    supervise();
    const fx = fixture();
    const order: string[] = [];
    try {
      assert.equal(await runSwitch(fx.opts(order, true)), 0);
      assert.deepEqual(order.slice(0, 2), ["chroma", "daemon"]);
    } finally {
      fx.restore();
    }
  });

  test("a failing ChromaDB installer returns 1 before the MCP daemon and any registration", async () => {
    supervise();
    const fx = fixture();
    const order: string[] = [];
    const before = readFileSync(fx.claude, "utf8");
    try {
      assert.equal(await runSwitch(fx.opts(order, false)), 1);
      assert.deepEqual(order, ["chroma"]);
      assert.equal(readFileSync(fx.claude, "utf8"), before);
    } finally {
      fx.restore();
    }
  });

  test("CREWRIG_TEST_MOCK_DAEMON=true skips the ChromaDB step", async () => {
    supervise();
    const fx = fixture();
    const order: string[] = [];
    try {
      await runSwitch(fx.opts(order, false, { CREWRIG_TEST_MOCK_DAEMON: "true" }));
      assert.ok(!order.includes("chroma"));
    } finally {
      fx.restore();
    }
  });
});
