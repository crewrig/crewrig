// mcp-daemon-status.test.ts — group G17 of the former scripts/tests/test-mcp-daemon.sh
// (spec 0263, row D): the `status-mcp-server.ts` entry. Sections 13a-13d are pinned by
// status-mcp-lifecycle.test.ts; one cross-reference test per section fails if that
// suite loses its literal. Sections 13e and 13f (spec 0172) are asserted here, through
// the shipped entry, against the shared rig (scratch HOME, free loopback port).
// The timed palace call of spec 0252 requirement 15 is asserted here too: a daemon
// that answers healthz and tools/list but never a tools/call is not HEALTHY.
//
//

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { type FakeMcp, makeRig, type Rig, startFakeMcp, plantToken } from "./lib/mcp-daemon-rig.ts";
import { cleanupAll, REPO, SKIP_POSIX } from "./lib/worktree-fixtures.ts";

const PINNED_BY = path.join(REPO, "scripts", "tests", "status-mcp-lifecycle.test.ts");
const ENTRY = path.join(REPO, "scripts", "status-mcp-server.ts");
/** A bearer of the launcher's shape (32 or more characters of [A-Za-z0-9_-]). */
const TOKEN = "crewrig-status-test-bearer-0123456789abcdef";
const OWNED = { MEMPALACE_MCP_EXPECTED_PID: "1234", MEMPALACE_MCP_LISTENER_PID: "1234" };
/**
 * The skip-clock preload for the palace call's 10 s limit (CALL_LIMIT_MS, a setTimeout of exactly 10000 ms): it fires
 * after 500 ms on a moved clock. The 3 s and 2 s limits of healthz, tools/list and the chroma count are not named, so
 * they stay real.
 */
const SKIP_CALL_LIMIT: readonly string[] = [
  "--import",
  `${pathToFileURL(path.join(REPO, "scripts", "tests", "lib", "skip-clock.ts")).href}?ms=10000`,
];

const GEMINI_STDIO = {
  mcpServers: {
    mempalace: { command: "python3", args: ["/some/path/mempalace-http-wrapper.py"] },
  },
};
// The TypeScript entry compares the registered endpoint with the probed one (the Bash
// fixture hard-coded 41893 and the old script ignored it), so the URL carries the rig port.
const geminiHttp = (port: number): unknown => ({
  mcpServers: {
    mempalace: {
      url: `http://127.0.0.1:${port}/mcp`,
      headers: { Authorization: "Bearer token123" },
    },
  },
});

// Async on purpose: the fake daemon lives in this process, so a blocking spawn
// would starve it and the probe would time out against a dead event loop.
function runStatus(
  rig: Rig,
  owner: Record<string, string>,
  nodeArgs: readonly string[] = [],
): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ...nodeArgs, ENTRY],
      {
        cwd: rig.home,
        env: { ...rig.env, MEMPALACE_MCP_HOST: "127.0.0.1", ...owner },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("close", (code) => resolve({ status: code, out }));
  });
}

describe("mcp-daemon status: sections 13a-13d stay pinned by status-mcp-lifecycle.test.ts", () => {
  const pinned = fs.readFileSync(PINNED_BY, "utf8");
  const sections: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["13a NOT SERVING and the log arms", ["no log at", "probe log line"]],
    ["13b authentication NOT ENFORCED", ["NOT ENFORCED"]],
    ["13c launcher DRIFTED", ["DRIFTED"]],
    ["13d listener owner", ["VERIFIED", "USURPED", "UNVERIFIABLE"]],
  ];
  for (const [title, literals] of sections) {
    test(`${title}: the literals are still asserted`, () => {
      for (const literal of literals) {
        assert.ok(pinned.includes(literal), `status-mcp-lifecycle.test.ts lost ${literal}`);
      }
    });
  }
});

describe("mcp-daemon status: the entry against a serving daemon", { skip: SKIP_POSIX }, () => {
  let rig: Rig;
  let fake: FakeMcp;

  before(async () => {
    rig = await makeRig();
    rig.assertIsolated();
    fake = await startFakeMcp(rig.port, 401, { token: TOKEN });
    rig.installLauncher();
    plantToken(rig.home, TOKEN);
  });
  after(async () => {
    await fake.close();
    rig.cleanup();
    cleanupAll();
  });

  const gemini = (doc: unknown): void => {
    const file = path.join(rig.home, ".gemini", "settings.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  };
  const status = (owner: Record<string, string>) => runStatus(rig, owner);
  const owned = OWNED;

  test("13d premise: a verified owner and a fresh launcher exit 0 (non-vacuous baseline)", async () => {
    const r = await status(owned);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /VERIFIED/);
    assert.match(r.out, /state:\s+HEALTHY/);
    assert.match(r.out, /calls:\s+ANSWERED in \d+ ms/);
  });

  test("13d: a usurping listener names both PIDs and the rotation recovery, and gets no bearer", async () => {
    const sent = fake.authSeen.length;
    const r = await status({
      MEMPALACE_MCP_EXPECTED_PID: "1234",
      MEMPALACE_MCP_LISTENER_PID: "5678",
    });
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /USURPED/);
    assert.match(r.out, /PID 5678[\s\S]*PID 1234/);
    assert.match(r.out, /Rotate/);
    assert.equal(fake.authSeen.length, sent, "a usurper received an authorization header");
  });

  test("13e: a stdio assistant beside a serving daemon is LOCKED OUT (spec 0172 R1)", async () => {
    gemini(GEMINI_STDIO);
    const r = await status(owned);
    assert.notEqual(r.status, 0, r.out);
    assert.ok(r.out.includes("LOCKED OUT"), r.out);
  });

  test("13f: a fully converted http assistant exits 0 and reads http (shared daemon)", async () => {
    gemini(geminiHttp(rig.port));
    const r = await status(owned);
    assert.equal(r.status, 0, r.out);
    assert.ok(r.out.includes("http (shared daemon)"), r.out);
  });

  test("13g: a stdio assistant beside a usurping listener gets no LOCKED OUT verdict (spec 0252 R15)", async () => {
    gemini(GEMINI_STDIO);
    const sent = fake.authSeen.length;
    const r = await status({
      MEMPALACE_MCP_EXPECTED_PID: "1234",
      MEMPALACE_MCP_LISTENER_PID: "5678",
    });
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /USURPED/);
    assert.match(r.out, /calls:\s+NOT TESTED \(the listener is not the supervised daemon\)/);
    assert.ok(!r.out.includes("LOCKED OUT"), r.out);
    assert.equal(fake.authSeen.length, sent, "a usurper received an authorization header");
  });
});

describe(
  "mcp-daemon status: a listener that answers healthz and tools/list but never a palace call",
  { skip: SKIP_POSIX },
  () => {
    let rig: Rig;
    let fake: FakeMcp;

    before(async () => {
      rig = await makeRig();
      rig.assertIsolated();
      fake = await startFakeMcp(rig.port, 401, { token: TOKEN, palace: { kind: "hang" } });
      rig.installLauncher();
      plantToken(rig.home, TOKEN);
    });
    after(async () => {
      await fake.close();
      rig.cleanup();
      cleanupAll();
    });

    test("the state is not HEALTHY and the exit is 1 when tools/call never answers (spec 0252 R15)", async () => {
      const r = await runStatus(rig, OWNED, SKIP_CALL_LIMIT);
      assert.doesNotMatch(r.out, /state:\s+HEALTHY/, r.out);
      assert.equal(r.status, 1, r.out);
      assert.ok(!r.out.includes(TOKEN), "the token is printed");
    });

    test("a stdio assistant beside that stalled daemon is still LOCKED OUT, whatever the call says (spec 0252 R15)", async () => {
      const file = path.join(rig.home, ".gemini", "settings.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(GEMINI_STDIO, null, 2));
      const r = await runStatus(rig, OWNED, SKIP_CALL_LIMIT);
      assert.match(r.out, /calls:\s+\*\*\* NO ANSWER within 10 s \*\*\*/, r.out);
      assert.ok(r.out.includes("LOCKED OUT"), r.out);
      assert.equal(r.status, 1, r.out);
    });
  },
);

describe(
  "mcp-daemon status: a control, the palace call answered while the call limit is skipped",
  { skip: SKIP_POSIX },
  () => {
    let rig: Rig;
    let fake: FakeMcp;

    before(async () => {
      rig = await makeRig();
      rig.assertIsolated();
      fake = await startFakeMcp(rig.port, 401, { token: TOKEN });
      rig.installLauncher();
      plantToken(rig.home, TOKEN);
    });
    after(async () => {
      await fake.close();
      rig.cleanup();
      cleanupAll();
    });

    test("a palace that answers is ANSWERED, not NO ANSWER, with the 10 s call limit skipped (the skip only shortens the wait)", async () => {
      const r = await runStatus(rig, OWNED, SKIP_CALL_LIMIT);
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /state:\s+HEALTHY/, r.out);
      assert.match(r.out, /calls:\s+ANSWERED in \d+ ms/, r.out);
      assert.doesNotMatch(r.out, /NO ANSWER/, r.out);
    });
  },
);
