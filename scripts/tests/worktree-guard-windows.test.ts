// worktree-guard-windows.test.ts — the `windows-worktree-git-guard` job's guard
// proof (spec 0248 R34(a), R34(b); scenarios 2, 22).
//
// (a) runs on every platform, so the Linux capability exercises it too:
//     hooks/worktree-git-guard.ts with a payload of each CLI's shape, a working
//     directory in the platform's native separators (backslashes on Windows),
//     the refusal text for a prohibited command without a claim, silence with a
//     claim and for a safe command.
// (b) needs Windows and is skipped elsewhere with an explicit SKIP line: each CLI's
//     command line, produced by the module, runs through the invocation its matrix
//     row records (row 37: Git Bash for Claude Code; Windows PowerShell 5.1 with the
//     `$LASTEXITCODE` suffix that Gemini CLI's hook runner appends; `powershell.exe
//     -nop -nol -c` for Copilot CLI; `cmd /c` for Antigravity CLI), with a payload of
//     that CLI's shape, and the refusal is asserted in the form that shape reads as a
//     denial (R9): exit 2 on standard error, or the deny object on standard output
//     with exit 0.

import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, describe, test } from "node:test";

import { GUARDED_PREFIX, hookCommandLine, type Cli } from "../lib/hook-command.ts";
import { resolveReal } from "../lib/paths.ts";
import { allowedFor, copilotPayload, payload, refused, refusedAs } from "./lib/guard-asserts.ts";
import {
  agyInvocation,
  GIT_BASH,
  invocation,
  runInvocation,
  type Invocation,
} from "./lib/windows-invocation.ts";
import {
  cleanupAll,
  GUARD_TS,
  makeFixture,
  runGuard,
  SKIP_WINDOWS,
  writeClaim,
  type Fixture,
} from "./lib/worktree-fixtures.ts";

let unclaimed: Fixture;
let claimed: Fixture;
before(() => {
  unclaimed = makeFixture({ ticket: "1328" });
  claimed = makeFixture({ ticket: "1328" });
  writeClaim(claimed, { holder: "alice" });
});
after(cleanupAll);

const CLIS = ["Claude Code", "Gemini CLI", "Copilot CLI", "Antigravity CLI"] as const;

/** The payload of `cli`'s shape for `command` in `cwd`, `cwd` in native separators. */
function shape(cli: (typeof CLIS)[number], command: string, cwd: string): string {
  switch (cli) {
    case "Claude Code":
      return JSON.stringify({ cwd, hook_event_name: "PreToolUse", tool_input: { command } });
    case "Gemini CLI":
      return JSON.stringify({
        cwd,
        hook_event_name: "BeforeTool",
        tool_name: "run_shell_command",
        tool_input: { command },
      });
    case "Copilot CLI":
      return copilotPayload(command, cwd);
    case "Antigravity CLI":
      return JSON.stringify({
        workspacePaths: [cwd],
        toolCall: { name: "run_command", args: { CommandLine: command } },
      });
  }
}

describe("the entry from a native working directory, a payload of each CLI's shape (R34(a))", () => {
  for (const cli of CLIS) {
    test(`${cli}: refused without a claim, with the refusal text`, () => {
      const input = shape(cli, "git reset --hard", unclaimed.wt);
      refusedAs(runGuard(input, { cwd: unclaimed.wt }), input, ".worktrees/1328");
    });

    test(`${cli}: allowed with a claim, empty streams`, () => {
      const input = shape(cli, "git reset --hard", claimed.wt);
      allowedFor(runGuard(input, { cwd: claimed.wt }), input);
    });

    test(`${cli}: a safe command is allowed, empty streams`, () => {
      const input = shape(cli, "git status", unclaimed.wt);
      allowedFor(runGuard(input, { cwd: unclaimed.wt }), input);
    });
  }

  test(
    "scenario 2: on Windows a backslash cwd is in scope and its id is 1328",
    { skip: SKIP_WINDOWS },
    () => {
      assert.ok(unclaimed.wt.includes("\\"), "the fixture path has backslashes");
      refused(runGuard(payload("git reset --hard", unclaimed.wt), { cwd: unclaimed.wt }), "1328");
      const mixed = unclaimed.wt.replaceAll("\\", "/").replace("/.worktrees/", "\\.worktrees\\");
      refused(runGuard(payload("git reset --hard", mixed), { cwd: unclaimed.wt }), "1328");
    },
  );
});

/** Gemini CLI on Windows: Windows PowerShell 5.1, its hook runner appends the status suffix (row 37). */
function geminiInvocation(command: string): Invocation {
  return {
    file: "powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `${command}; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`,
    ],
    verbatim: false,
  };
}

/** Copilot CLI on Windows: `"powershell.exe" -nop -nol -c "<command>"`, with no status suffix (row 37). */
function copilotInvocation(command: string): Invocation {
  return { file: "powershell.exe", args: ["-nop", "-nol", "-c", command], verbatim: false };
}

interface Leg {
  readonly cli: (typeof CLIS)[number];
  readonly hook: Cli;
  readonly invoke: (command: string) => Invocation;
  readonly input: (command: string, cwd: string) => string;
}

/** Each CLI's documented Windows invocation and the payload shape it sends. */
const LEGS: readonly Leg[] = [
  {
    cli: "Claude Code",
    hook: "claude",
    invoke: (command) => invocation("git-bash", command),
    input: (command, cwd) => shape("Claude Code", command, cwd),
  },
  {
    cli: "Gemini CLI",
    hook: "gemini",
    invoke: geminiInvocation,
    input: (command, cwd) => shape("Gemini CLI", command, cwd),
  },
  {
    cli: "Copilot CLI",
    hook: "copilot",
    invoke: copilotInvocation,
    input: (command, cwd) => copilotPayload(command, cwd, "powershell"),
  },
  {
    cli: "Antigravity CLI",
    hook: "antigravity",
    invoke: agyInvocation,
    input: (command, cwd) => shape("Antigravity CLI", command, cwd),
  },
];

/** The command line the module produces for `hook` on Windows. */
function commandLineOf(hook: Cli): string {
  const built = hookCommandLine({
    cli: hook,
    surface: "hooks",
    platform: "win32",
    scriptPath: resolveReal(GUARD_TS),
    args: [],
  });
  assert.ok(built.ok, built.ok ? "" : built.refusal);
  return built.command;
}

describe(
  "each CLI's command line, through its documented Windows invocation (R34(b))",
  { skip: SKIP_WINDOWS },
  () => {
    before(() => {
      assert.ok(fs.existsSync(GIT_BASH), `${GIT_BASH} is missing: row 37's Git Bash path moved`);
    });

    for (const leg of LEGS) {
      test(`${leg.cli}: the command line runs through its invocation and the guard refuses in its answer form`, () => {
        const command = commandLineOf(leg.hook);
        if (leg.hook === "antigravity") assert.ok(command.startsWith(GUARDED_PREFIX), command);
        const input = leg.input("git reset --hard", unclaimed.wt);
        const res = runInvocation(leg.invoke(command), { input, cwd: unclaimed.wt });
        refusedAs(res, input, ".worktrees/1328", {}, `${leg.cli}: ${command}`);
      });

      test(`${leg.cli}: with a claim the same command line allows, in its answer form`, () => {
        const command = commandLineOf(leg.hook);
        const input = leg.input("git reset --hard", claimed.wt);
        const res = runInvocation(leg.invoke(command), { input, cwd: claimed.wt });
        allowedFor(res, input, `${leg.cli}: ${command}`);
      });
    }
  },
);
