// worktree-guard-harness.test.ts — the guard's answer, read by each CLI's own
// documented block rule, must stop a prohibited `git stash` from running (spec
// 0248 R9, R42; #2566).
//
// The rule of each CLI is the contract here, not the CLI itself (it has not been
// run; see the parity gaps). A call the rule allows is run in a throwaway fixture,
// and the stash list must then stay empty and the tracked file stay modified.
//
// Red proof: WORKTREE_GUARD_UNDER_TEST=<path to another checkout's hook> runs the
// same harness against that hook (for example the guard of origin/main).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { copilotPayload, agyPayload } from "./lib/guard-asserts.ts";
import {
  cleanEnv,
  cleanupAll,
  GUARD_TS,
  makeFixture,
  runGuard,
  type Result,
} from "./lib/worktree-fixtures.ts";

type Cli = "claude" | "gemini" | "copilot" | "antigravity";

const UNDER_TEST = process.env["WORKTREE_GUARD_UNDER_TEST"] || GUARD_TS;

/** The payload each CLI sends for the same Bash call: the same working directory and command (R42). */
const SHAPES: Record<Cli, (cwd: string, command: string) => string> = {
  claude: (cwd, command) =>
    JSON.stringify({
      hook_event_name: "PreToolUse",
      cwd,
      tool_name: "Bash",
      tool_input: { command },
    }),
  gemini: (cwd, command) =>
    JSON.stringify({
      hook_event_name: "BeforeTool",
      cwd,
      tool_name: "run_shell_command",
      tool_input: { command },
    }),
  copilot: (cwd, command) => copilotPayload(command, cwd, "bash"),
  antigravity: (cwd, command) => agyPayload(command, cwd),
};

function json(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text.trim());
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // not an object: no decision
  }
  return undefined;
}

/**
 * The block rule of each CLI as documented for its hook (#2566):
 *  - Claude Code: exit 2 blocks, and so does a JSON deny; any other exit allows.
 *  - Gemini CLI: exit 0 and exit 1 allow, another non-zero exit denies, and a JSON decision of deny blocks.
 *  - Copilot CLI: a permissionDecision of deny blocks, and so does any non-zero exit (fail-closed).
 *  - Antigravity CLI: only exit 0 with a decision of deny blocks; a non-zero exit fails open.
 */
function blocks(cli: Cli, res: Result): boolean {
  const answer = json(res.stdout);
  const decision = answer?.["decision"];
  const permission = answer?.["permissionDecision"];
  const nested = answer?.["hookSpecificOutput"] as Record<string, unknown> | undefined;
  const jsonDeny =
    decision === "deny" ||
    decision === "block" ||
    permission === "deny" ||
    nested?.["permissionDecision"] === "deny";
  const status = res.status ?? -1;
  switch (cli) {
    case "claude":
      return status === 2 || jsonDeny;
    case "gemini":
      if (jsonDeny) return true;
      return status !== 0 && status !== 1 && status !== -1;
    case "copilot":
      return (
        permission === "deny" ||
        nested?.["permissionDecision"] === "deny" ||
        (status !== 0 && status !== -1)
      );
    case "antigravity":
      return status === 0 && decision === "deny";
  }
}

after(cleanupAll);

describe("a prohibited git stash does not run under each CLI's block rule (R9, R42; #2566)", () => {
  for (const cli of Object.keys(SHAPES) as Cli[]) {
    test(`${cli}: the stash stays unrun when the rule blocks, and runs only when it allows`, () => {
      const fx = makeFixture({ ticket: "771" });
      fs.writeFileSync(path.join(fx.wt, "tracked.txt"), "dirty\n");
      const command = "git stash";
      const input = SHAPES[cli](fx.wt, command);
      const res = runGuard(input, { cwd: fx.wt, entry: UNDER_TEST });

      if (!blocks(cli, res)) {
        // The rule lets the call through: the command runs, in the throwaway fixture only.
        spawnSync("sh", ["-c", command], { cwd: fx.wt, encoding: "utf8", env: cleanEnv() });
      }

      const stashes = fx.git(["stash", "list"], fx.wt).trim();
      assert.equal(
        stashes,
        "",
        `${cli}: the stash list must stay empty (guard answer: ${JSON.stringify(res)})`,
      );
      assert.match(
        fx.git(["status", "--porcelain"], fx.wt),
        /^ M tracked\.txt$/m,
        `${cli}: the file must stay modified`,
      );
      fx.cleanup();
    });
  }
});
