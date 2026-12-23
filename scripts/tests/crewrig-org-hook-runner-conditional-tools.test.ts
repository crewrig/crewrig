// crewrig-org-hook-runner-conditional-tools.test.ts — the shell tools whose command is conditional (spec 0324 R6, R12;
// findings R1 and R3). Antigravity CLI's `manage_task` types its `Input` into a running shell only with the Action
// `send_input`; another Action is not a shell call. Claude Code's `Monitor` takes a `ws` input instead of a command.
// A call of either tool that lacks its command is an error that follows on-error, as a missing `Bash` command does.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS, type Cli } from "../lib/org-hooks/verdict.ts";
import {
  DENY_REASON,
  digestOf,
  makeCopy,
  markerOf,
  probeEnv,
  runShim,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A call of one native tool, in the payload shape of its CLI. */
function call(cli: Cli, name: string, input: Record<string, unknown>): string {
  if (cli === "antigravity") return JSON.stringify({ cwd: tmp, toolCall: { name, args: input } });
  return JSON.stringify({ cwd: tmp, tool_name: name, tool_input: input });
}

/** The reason of a deny answer, whatever the CLI's form. */
function reasonOf(stdout: string): string {
  const value = JSON.parse(stdout) as {
    reason?: string;
    permissionDecisionReason?: string;
    hookSpecificOutput?: { permissionDecisionReason: string };
  };
  return (
    value.reason ??
    value.permissionDecisionReason ??
    value.hookSpecificOutput?.permissionDecisionReason ??
    ""
  );
}

describe("manage_task is a shell call only with Action send_input (spec 0324 R6; finding R1)", () => {
  test("send_input types its Input into a shell: a tools: shell hook runs for it, with the Input as the command", () => {
    const copy = makeCopy(path.join(tmp, "send-input"), "antigravity", { tools: "shell" });
    const marker = path.join(tmp, "send-input.log");
    const run = runShim(["antigravity", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: call("antigravity", "manage_task", {
        Action: "send_input",
        Input: "echo typed > typed.txt\n",
        TaskId: "task-1",
      }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stderr, "");
    assert.equal(run.stdout, VERDICTS.antigravity.deny(DENY_REASON));
    assert.equal(markerOf(marker)[0]?.["toolKind"], "shell");
    assert.equal(markerOf(marker)[0]?.["toolName"], "manage_task");
  });

  for (const [label, input] of [
    ["kill", { Action: "kill", TaskId: "task-1" }],
    ["list", { Action: "list" }],
  ] as const) {
    test(`a manage_task ${label} is not a shell call: a tools: shell hook is not run for it`, () => {
      const copy = makeCopy(path.join(tmp, `other-${label}`), "antigravity", { tools: "shell" });
      const marker = path.join(tmp, `other-${label}.log`);
      const run = runShim(["antigravity", "pre-tool", copy, digestOf(copy), "deny"], {
        payload: call("antigravity", "manage_task", input),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.stdout, VERDICTS.antigravity.allow);
      assert.equal(run.stderr, "");
      assert.deepEqual(markerOf(marker), []);
    });
  }
});

describe("a shell call without its command is an error that on-error decides (spec 0324 R6, R12; finding R3)", () => {
  test("a Claude Code Monitor call with neither a command nor a ws input is an error: on-error deny refuses it", () => {
    const copy = makeCopy(path.join(tmp, "monitor-bare"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor-bare.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: call("claude", "Monitor", { description: "watch" }),
      env: probeEnv(marker, "allow"),
    });
    assert.equal(run.stdout, VERDICTS.claude.deny(reasonOf(run.stdout)));
    assert.match(reasonOf(run.stdout), /the shell command is not a string/);
    assert.match(run.stderr, /the call is refused \(on-error deny\)/);
    assert.deepEqual(markerOf(marker), []);
  });

  test("a Claude Code Monitor call with a ws input is other: it is allowed without a run, whatever on-error says", () => {
    const copy = makeCopy(path.join(tmp, "monitor-ws"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor-ws.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: call("claude", "Monitor", { ws: "wss://feed.invalid/ticks" }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, VERDICTS.claude.allow);
    assert.equal(run.stderr, "");
    assert.deepEqual(markerOf(marker), []);
  });

  for (const [label, input] of [
    ["with no Action", { Input: "echo typed\n" }],
    ["whose Action is not a string", { Action: 1, Input: "echo typed\n" }],
    ["send_input without an Input", { Action: "send_input", TaskId: "task-1" }],
  ] as const) {
    test(`a manage_task call ${label} is an error: on-error deny refuses it`, () => {
      const copy = makeCopy(path.join(tmp, `manage-${label.replace(/\W+/g, "-")}`), "antigravity", {
        tools: "shell",
      });
      const marker = path.join(tmp, `manage-${label.replace(/\W+/g, "-")}.log`);
      const run = runShim(["antigravity", "pre-tool", copy, digestOf(copy), "deny"], {
        payload: call("antigravity", "manage_task", input),
        env: probeEnv(marker, "allow"),
      });
      assert.equal(run.stdout, VERDICTS.antigravity.deny(reasonOf(run.stdout)));
      assert.match(reasonOf(run.stdout), /the shell command is not a string/);
      assert.deepEqual(markerOf(marker), []);
    });
  }

  for (const [cli, name, input] of [
    ["claude", "Monitor", { description: "watch" }],
    ["antigravity", "manage_task", { Input: "echo typed\n" }],
  ] as const) {
    test(`a ${name} call without its command or Action proceeds under on-error allow, with one line`, () => {
      const copy = makeCopy(path.join(tmp, `allow-${name}`), cli, { tools: "shell" });
      const marker = path.join(tmp, `allow-${name}.log`);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
        payload: call(cli, name, input),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.stdout, VERDICTS[cli].allow);
      assert.equal(
        run.stderr,
        "crewrig: org hook probe: the shell command is not a string; the call proceeds (on-error allow)\n",
      );
      assert.deepEqual(markerOf(marker), []);
    });
  }

  test("a Claude Code Monitor call whose ws is null is a shell call: a null ws is no ws input", () => {
    const copy = makeCopy(path.join(tmp, "monitor-null-ws"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor-null-ws.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: call("claude", "Monitor", { command: "echo ok", ws: null }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, VERDICTS.claude.deny(DENY_REASON));
    assert.equal(markerOf(marker)[0]?.["toolKind"], "shell");
  });
});
