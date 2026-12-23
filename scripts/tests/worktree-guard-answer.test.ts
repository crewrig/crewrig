// worktree-guard-answer.test.ts — the refusal answer per payload shape and the
// command each shape yields (spec 0248 R5, R9, R10, R42; #2566).
//
// Black-box: every test spawns the real entry the way a CLI does. The same
// working directory and command are sent in each shape (R42), so only the shape
// differs between two assertions.

import { after, before, describe, test } from "node:test";

import {
  agyPayload,
  allowed,
  allowedFor,
  copilotPayload,
  payload,
  refused,
  refusedAs,
} from "./lib/guard-asserts.ts";
import { cleanupAll, makeFixture, runGuard, type Fixture } from "./lib/worktree-fixtures.ts";

let unclaimed: Fixture;

before(() => {
  unclaimed = makeFixture({ ticket: "771" });
});
after(cleanupAll);

const cwd = (): string => unclaimed.wt;
const ticketRefusal = "771";

describe("Claude Code shape: exit 2 and the message on standard error (R9)", () => {
  test("a prohibited Bash command is refused with exit 2, one line on standard error", () => {
    const res = runGuard(payload("git reset --hard", cwd()), { cwd: cwd() });
    refused(res, ticketRefusal);
  });

  test("a safe Bash command is allowed silently", () => {
    allowed(runGuard(payload("git status", cwd()), { cwd: cwd() }));
  });

  test("a tool named Bash with the command under tool_input is read the same way", () => {
    const text = JSON.stringify({
      cwd: cwd(),
      tool_name: "Bash",
      tool_input: { command: "git clean -fd" },
    });
    refused(runGuard(text, { cwd: cwd() }), ticketRefusal);
  });

  test("a payload naming no tool is read through the chain (R5)", () => {
    const text = JSON.stringify({ cwd: cwd(), command: "git stash" });
    refused(runGuard(text, { cwd: cwd() }), ticketRefusal);
  });
});

describe("Antigravity shape: a deny object on standard output, exit 0 (R9)", () => {
  test("a prohibited command answers the deny object and exits 0", () => {
    const input = agyPayload("git reset --hard", cwd());
    refusedAs(runGuard(input, { cwd: cwd() }), input, `.worktrees/${ticketRefusal}`);
  });

  test("a safe command keeps the ask line of R40", () => {
    const input = agyPayload("git status", cwd());
    allowedFor(runGuard(input, { cwd: cwd() }), input);
  });

  test("the same command in the Claude shape is refused on standard error with exit 2", () => {
    refused(runGuard(payload("git reset --hard", cwd()), { cwd: cwd() }), ticketRefusal);
  });
});

describe("Copilot CLI shape: toolName and toolArgs (R5, R9)", () => {
  test("bash with toolArgs as a JSON string: a permissionDecision deny object, exit 0", () => {
    const input = copilotPayload("git reset --hard", cwd());
    refusedAs(runGuard(input, { cwd: cwd() }), input, `.worktrees/${ticketRefusal}`);
  });

  test("bash with toolArgs as an object: the same deny answer", () => {
    const input = JSON.stringify({
      cwd: cwd(),
      toolName: "bash",
      toolArgs: { command: "git stash" },
    });
    refusedAs(runGuard(input, { cwd: cwd() }), input, `.worktrees/${ticketRefusal}`);
  });

  test("powershell is a shell tool and is refused the same way", () => {
    const input = copilotPayload("git clean -fd", cwd(), "powershell");
    refusedAs(runGuard(input, { cwd: cwd() }), input, `.worktrees/${ticketRefusal}`);
  });

  test("a safe bash command is allowed with zero bytes on both streams", () => {
    allowed(runGuard(copilotPayload("git status", cwd()), { cwd: cwd() }));
  });

  test("a non-shell tool carrying the phrase in its arguments is not read as a command", () => {
    const input = JSON.stringify({
      cwd: cwd(),
      toolName: "edit",
      toolArgs: JSON.stringify({ path: "notes.md", new_str: "do not run git reset --hard" }),
    });
    allowed(runGuard(input, { cwd: cwd() }));
  });

  test("toolArgs that is not JSON keeps its raw text as the command (fail-safe reading)", () => {
    const input = JSON.stringify({
      cwd: cwd(),
      toolName: "bash",
      toolArgs: "git reset --hard (not json)",
    });
    refusedAs(runGuard(input, { cwd: cwd() }), input, `.worktrees/${ticketRefusal}`);
  });

  test("the same bash command in the Claude shape is refused on standard error", () => {
    refused(runGuard(payload("git reset --hard", cwd()), { cwd: cwd() }), ticketRefusal);
  });
});

describe("Gemini CLI shape: BeforeTool (R5, R9)", () => {
  test("run_shell_command is read and refused with exit 2 on standard error", () => {
    const text = JSON.stringify({
      hook_event_name: "BeforeTool",
      cwd: cwd(),
      tool_name: "run_shell_command",
      tool_input: { command: "git clean -fd" },
    });
    refused(runGuard(text, { cwd: cwd() }), ticketRefusal);
  });

  test("write_file is not read: its content carrying the phrase is allowed (R5)", () => {
    const text = JSON.stringify({
      hook_event_name: "BeforeTool",
      cwd: cwd(),
      tool_name: "write_file",
      tool_input: { file_path: "notes.md", content: "git reset --hard, never run it" },
    });
    allowed(runGuard(text, { cwd: cwd() }));
  });

  test("a non-shell tool with a command-shaped input is not read as a command (R5)", () => {
    const text = JSON.stringify({
      hook_event_name: "BeforeTool",
      cwd: cwd(),
      tool_name: "replace",
      tool_input: { command: "git stash" },
    });
    allowed(runGuard(text, { cwd: cwd() }));
  });

  test("a BeforeTool payload without a tool name is read through the chain", () => {
    const text = JSON.stringify({
      hook_event_name: "BeforeTool",
      cwd: cwd(),
      tool_input: { command: "git stash" },
    });
    refused(runGuard(text, { cwd: cwd() }), ticketRefusal);
  });
});
