// crewrig-org-hook-runner-shell-tools.test.ts — the `shell` class of each CLI and the `tools` filter (spec 0324 R6,
// R21; finding S2): every native tool that runs a command the model gives reaches a `tools: shell` hook with its command,
// and any other tool does not.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS, type Cli } from "../lib/org-hooks/verdict.ts";
import {
  CLIS,
  digestOf,
  makeCopy,
  markerOf,
  otherPayload,
  probeEnv,
  runShim,
  shellPayload,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Written out from spec 0324 R6 and the matrix, not read from the runner's table: a tool dropped from the table fails.
// `extra` holds the other arguments that the CLI sends with a call of the tool; the table test sends them with the field.
interface Expected {
  readonly name: string;
  readonly field: string;
  readonly extra?: Readonly<Record<string, string>>;
}

const SHELL_TOOLS: Readonly<Record<Cli, readonly Expected[]>> = {
  claude: [
    { name: "Bash", field: "command" },
    { name: "PowerShell", field: "command" },
    { name: "Monitor", field: "command" },
  ],
  gemini: [{ name: "run_shell_command", field: "command" }],
  copilot: [
    { name: "bash", field: "command" },
    { name: "powershell", field: "command" },
  ],
  antigravity: [
    { name: "run_command", field: "CommandLine" },
    // Types its Input into a shell that run_command started, with the Action send_input (any Action outside list, status
    // and kill, with a string Input, is a shell call too).
    { name: "manage_task", field: "Input", extra: { Action: "send_input", TaskId: "task-1" } },
  ],
};

/** A call of one native tool, in the payload shape of its CLI. */
function call(cli: Cli, name: string, input: Record<string, unknown>): string {
  if (cli === "antigravity") return JSON.stringify({ cwd: tmp, toolCall: { name, args: input } });
  if (cli === "copilot")
    return JSON.stringify({ cwd: tmp, toolName: name, toolArgs: JSON.stringify(input) });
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

describe("each tool of the shell class reaches a tools: shell hook as a shell call (spec 0324 R6)", () => {
  for (const cli of CLIS) {
    test(`${cli}: the table of the runner holds these shell tools and no other`, () => {
      assert.deepEqual(
        VERDICTS[cli].shellTools.map((tool) => [tool.name, tool.command]),
        SHELL_TOOLS[cli].map((tool) => [tool.name, tool.field]),
      );
    });

    for (const { name, field, extra } of SHELL_TOOLS[cli]) {
      test(`${cli} ${name}: the script runs and is given kind shell, the name and the command`, () => {
        const copy = makeCopy(path.join(tmp, `class-${name}`), cli, { tools: "shell" });
        const input = { ...extra, [field]: "echo ok" };
        // The mode deny-quote returns the neutral input the script was given as its reason.
        const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
          payload: call(cli, name, input),
          env: probeEnv(path.join(tmp, `class-${cli}-${name}.log`), "deny-quote"),
        });
        assert.equal(run.stderr, "");
        const given = JSON.parse(reasonOf(run.stdout)) as Record<string, unknown>;
        assert.deepEqual(given, {
          event: "pre-tool",
          cli,
          cwd: tmp,
          tool: { kind: "shell", name, input, command: "echo ok" },
        });
      });
    }
  }
});

describe("a tools: shell hook does not see a tool outside the class (spec 0324 R6, R21)", () => {
  for (const cli of CLIS) {
    test(`${cli}: a non-shell call is allowed without a run, though the script would deny it`, () => {
      const copy = makeCopy(path.join(tmp, "filtered"), cli, { tools: "shell" });
      const marker = path.join(tmp, `filtered-${cli}.log`);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "deny"], {
        payload: otherPayload(cli, tmp),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.stdout, VERDICTS[cli].allow);
      assert.equal(run.stderr, "");
      assert.deepEqual(markerOf(marker), []);
    });

    test(`${cli}: a tools: any hook sees the same call, as kind other`, () => {
      const copy = makeCopy(path.join(tmp, "unfiltered"), cli);
      const marker = path.join(tmp, `unfiltered-${cli}.log`);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
        payload: otherPayload(cli, tmp),
        env: probeEnv(marker),
      });
      assert.equal(run.stdout, VERDICTS[cli].allow);
      assert.equal(markerOf(marker)[0]?.["toolKind"], "other");
    });
  }
});

describe("a Monitor call that runs no command is not a shell call (spec 0324 R6)", () => {
  test("a Claude Code Monitor call with no command (a ws input) is not a shell call: it is allowed without a run", () => {
    const copy = makeCopy(path.join(tmp, "monitor-ws"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "monitor-ws.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: call("claude", "Monitor", { ws: "wss://feed.invalid/ticks" }),
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "");
    assert.deepEqual(markerOf(marker), []);
  });
});
