// crewrig-org-hook-runner-security-smoke.test.ts — regression tests of the security findings of the organization hook
// runner: every native tool that runs a command the model gives is the shell class (spec 0324 R6, finding S2).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import { digestOf, makeCopy, markerOf, probeEnv, runShim, tmp } from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function claudeCall(toolName: string, toolInput: Record<string, unknown>): string {
  return JSON.stringify({
    session_id: "smoke",
    cwd: tmp,
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: toolInput,
  });
}

describe("tools: shell covers every native tool that runs a model-given command (spec 0324 R6)", () => {
  test("a Claude Code Monitor call with a command is a shell call and runs the script under tools: shell", () => {
    const copy = makeCopy(path.join(tmp, "monitor"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: claudeCall("Monitor", { command: "echo ok", description: "d", timeout_ms: 1000 }),
      env: probeEnv(marker),
    });
    assert.equal(run.stdout, VERDICTS.claude.allow);
    assert.equal(run.stderr, "");
    assert.equal(markerOf(marker)[0]?.["toolKind"], "shell");
    assert.equal(markerOf(marker)[0]?.["toolName"], "Monitor");
  });

  test("a Claude Code Monitor call with no command (a ws input) is not a shell call: it is allowed without a run", () => {
    const copy = makeCopy(path.join(tmp, "monitor-ws"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor-ws.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: claudeCall("Monitor", { ws: "wss://feed.invalid/ticks" }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "");
    assert.deepEqual(markerOf(marker), []);
  });

  test("a Claude Code PowerShell call is a shell call and runs the script under tools: shell", () => {
    const copy = makeCopy(path.join(tmp, "powershell"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "powershell.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: claudeCall("PowerShell", { command: "Get-ChildItem" }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, VERDICTS.claude.deny("org-hook probe: denied by mode deny"));
    assert.equal(markerOf(marker)[0]?.["toolKind"], "shell");
  });

  test("a Copilot CLI powershell call is a shell call and runs the script under tools: shell", () => {
    const copy = makeCopy(path.join(tmp, "copilot-powershell"), "copilot", { tools: "shell" });
    const marker = path.join(tmp, "copilot-powershell.log");
    const payload = JSON.stringify({
      timestamp: 1,
      cwd: tmp,
      toolName: "powershell",
      toolArgs: JSON.stringify({ command: "Get-ChildItem" }),
    });
    const run = runShim(["copilot", "pre-tool", copy, digestOf(copy), "allow"], {
      payload,
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, VERDICTS.copilot.deny("org-hook probe: denied by mode deny"));
    assert.equal(markerOf(marker)[0]?.["toolKind"], "shell");
  });
});
