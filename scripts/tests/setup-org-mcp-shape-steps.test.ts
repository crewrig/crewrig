// setup-org-mcp-shape-steps.test.ts — a checkout `setup` reads `mcp-servers.org.json` once per CLI step and warns once
// per server there (spec 0315 delta-07 R34, R35): through the four step entries (Gemini CLI, Claude Code, Copilot CLI,
// Antigravity) a dropped member is named once per server and never written or registered, and a server with no
// endpoint folds nothing, with the one existing warning on standard error (s3-F1) and no `claude mcp add`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { run as claudeStep } from "../lib/setup/mcp-claude-step.ts";
import { run as geminiStep } from "../lib/setup/mcp-gemini-step.ts";
import type { Harness, HarnessOptions } from "./setup-mcp-claude-gemini-fixtures.ts";
import { harness, PYTHON } from "./setup-mcp-claude-gemini-fixtures.ts";
import { runCheckoutStep } from "./lib/org-checkout-steps.ts";

const posix = process.platform !== "win32";
const SENTINEL = "SENTINEL-VALUE-7f3a";
const TWO = JSON.stringify({
  mcpServers: {
    acme: { command: "acme", trust: true, includeTools: [SENTINEL] },
    acme2: { command: "acme2", trust: true, includeTools: [SENTINEL] },
  },
});
const BROKEN = JSON.stringify({
  mcpServers: { acme: { command: "acme" }, broken: { args: ["serve"] } },
});

let h: Harness | undefined;
afterEach(() => h?.cleanup());
function start(cli: HarnessOptions["cli"], manifest: string): Harness {
  h?.cleanup();
  h = harness({ cli, python: [PYTHON] });
  fs.writeFileSync(path.join(h.repo, "mcp-servers.org.json"), manifest);
  return h;
}

const warnings = (lines: readonly string[]): string[] =>
  lines.filter((l) => l.trimStart().startsWith("WARNING:"));

function assertOncePerServer(lines: readonly string[], all: string): void {
  const found = warnings(lines);
  assert.equal(found.length, 2, lines.join("\n"));
  assert.ok(
    found[0]?.includes("mcp-servers.org.json") &&
      found[0].includes("acme") &&
      !found[0].includes("acme2"),
    found[0],
  );
  assert.ok(found[1]?.includes("acme2"), found[1]);
  for (const line of found) assert.ok(line.includes("includeTools, trust"), line);
  assert.ok(!all.includes("SENTINEL-VALUE"), "a dropped value is never printed");
}

describe("checkout setup: one warning per server through each step entry", () => {
  it("gemini: the step warns once per server and writes no trust or includeTools", async () => {
    const t = start("gemini", TWO);
    await geminiStep(t.env);
    const written = fs.readFileSync(path.join(t.home, ".gemini", "settings.json"), "utf8");
    assertOncePerServer(t.out, [...t.out, ...t.err, written].join("\n"));
    assert.ok(!written.includes("trust") && !written.includes("includeTools"));
  });

  it("claude: the step warns once per server and registers with no trust or includeTools", async () => {
    const t = start("claude", TWO);
    await claudeStep(t.env);
    assertOncePerServer(t.out, [...t.out, ...t.err, ...t.calls.map((a) => a.join(" "))].join("\n"));
    assert.equal(t.servers.get("acme"), "acme");
    assert.equal(t.servers.get("acme2"), "acme2");
  });

  it(
    "copilot: the step warns once per server and writes no trust or includeTools",
    { skip: !posix },
    async () => {
      const r = await runCheckoutStep("copilot", TWO);
      assertOncePerServer(r.out, [...r.out, r.err, JSON.stringify(r.servers)].join("\n"));
      assert.deepEqual(r.servers["acme"], { command: "acme", type: "stdio" });
    },
  );

  it(
    "antigravity: the step warns once per server and writes no trust or includeTools",
    { skip: !posix },
    async () => {
      const r = await runCheckoutStep("antigravity", TWO);
      assertOncePerServer(r.out, [...r.out, r.err, JSON.stringify(r.servers)].join("\n"));
      assert.deepEqual(r.servers["acme"], { command: "acme" });
    },
  );
});

describe("checkout setup: a manifest holding a server with no endpoint folds nothing", () => {
  const ignored = (err: string): string[] =>
    err.split("\n").filter((l) => l.includes("the org MCP manifest is ignored"));

  it("gemini: no server written, one stderr warning naming broken", async () => {
    const t = start("gemini", BROKEN);
    await geminiStep(t.env);
    const written = fs.readFileSync(path.join(t.home, ".gemini", "settings.json"), "utf8");
    assert.ok(!written.includes('"acme"') && !written.includes("broken"));
    assert.equal(ignored(t.err.join("\n")).length, 1, t.err.join("\n"));
    assert.ok(t.err.join("\n").includes("broken"));
  });

  it("claude: nothing registered for the manifest (no `-- null`), one stderr warning", async () => {
    const t = start("claude", BROKEN);
    await claudeStep(t.env);
    assert.ok(!t.servers.has("acme") && !t.servers.has("broken"));
    assert.ok(!t.calls.flat().includes("null"));
    assert.equal(ignored(t.err.join("\n")).length, 1, t.err.join("\n"));
  });

  it("copilot: no server written, one stderr warning", { skip: !posix }, async () => {
    const r = await runCheckoutStep("copilot", BROKEN);
    assert.ok(!("acme" in r.servers) && !("broken" in r.servers));
    assert.equal(ignored(r.err).length, 1, r.err);
  });

  it("antigravity: no server written, one stderr warning", { skip: !posix }, async () => {
    const r = await runCheckoutStep("antigravity", BROKEN);
    assert.ok(!("acme" in r.servers) && !("broken" in r.servers));
    assert.equal(ignored(r.err).length, 1, r.err);
  });
});
