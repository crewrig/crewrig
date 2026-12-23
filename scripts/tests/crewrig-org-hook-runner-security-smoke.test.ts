// crewrig-org-hook-runner-security-smoke.test.ts — regression tests of the security findings of the organization hook
// runner: every native tool that runs a command the model gives is the shell class (spec 0324 R6, finding S2).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import {
  digestOf,
  makeCopy,
  markerOf,
  probeEnv,
  runShim,
  shellPayload,
  tmp,
} from "./lib/org-hook-smoke.ts";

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

const LINK_CAUSE =
  "crewrig: org hook probe: the installed copy holds a link or a non-regular entry, which is not allowed";

/** Moves `name` out of the copy and leaves a link to it in its place; the digest is then taken of the copy as it is. */
function linkOut(copy: string, name: string, tag: string): void {
  const outside = path.join(tmp, `outside-${tag}-${name}`);
  fs.renameSync(path.join(copy, name), outside);
  fs.symlinkSync(outside, path.join(copy, name));
}

describe("a copy that holds a link is an error under R12 (spec 0324 R12, finding S8)", () => {
  test(
    "a script that is a link is refused under on-error deny, and the script does not run",
    { skip: process.platform === "win32" },
    () => {
      const copy = makeCopy(path.join(tmp, "link-script"), "claude");
      const marker = path.join(tmp, "link-script.log");
      linkOut(copy, "probe.mjs", "link-script");
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
        payload: shellPayload("claude", tmp, "x"),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.stdout, VERDICTS.claude.deny(LINK_CAUSE));
      assert.equal(run.stderr, `${LINK_CAUSE}; the call is refused (on-error deny)\n`);
      assert.deepEqual(markerOf(marker), []);
    },
  );

  test(
    "a link beside the script is an error under on-error allow: the call proceeds, with one line",
    { skip: process.platform === "win32" },
    () => {
      const copy = makeCopy(path.join(tmp, "link-beside"), "gemini");
      const marker = path.join(tmp, "link-beside.log");
      fs.symlinkSync(path.join(tmp, "elsewhere"), path.join(copy, "extra"));
      const run = runShim(["gemini", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("gemini", tmp, "x"),
        env: probeEnv(marker),
      });
      assert.equal(run.stdout, VERDICTS.gemini.allow);
      assert.equal(run.stderr, `${LINK_CAUSE}; the call proceeds (on-error allow)\n`);
      assert.deepEqual(markerOf(marker), []);
    },
  );

  test(
    "a hook.json that is a link is refused under on-error deny, and the script does not run",
    { skip: process.platform === "win32" },
    () => {
      const copy = makeCopy(path.join(tmp, "link-manifest"), "copilot");
      const marker = path.join(tmp, "link-manifest.log");
      linkOut(copy, "hook.json", "link-manifest");
      const run = runShim(["copilot", "pre-tool", copy, digestOf(copy), "deny"], {
        payload: shellPayload("copilot", tmp, "x"),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.stdout, VERDICTS.copilot.deny(LINK_CAUSE));
      assert.deepEqual(markerOf(marker), []);
    },
  );
});
