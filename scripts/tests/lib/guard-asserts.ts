// guard-asserts.ts — assertions and payload helpers shared by the guard suites
// (worktree-guard-*.test.ts, spec 0248 R9, R10, R40 and R43; #2566).

import assert from "node:assert/strict";
import path from "node:path";

import { REPO, type Result } from "./worktree-fixtures.ts";

/** The refusal of R9: the head names the worktree and says the command did not run. */
const HEAD = (display: string): string =>
  `mempalace-git-guard: prohibited whole-tree operation in shared worktree '${display}' refused (Spec 0114 R2 / Spec 0153 R2). The command did not run.`;

/**
 * The hint of an installation that holds the claim tool: the tool by absolute path in double quotes with forward
 * slashes (R9, #2566), the clean-tree rule, the file rule.
 */
const CHECKOUT_HINT = (root: string): string =>
  ` To run it, take a claim through 'node "${path.join(root, "scripts", "worktree-claim.ts").replaceAll("\\", "/")}" run --agent <name> -- <command>', which needs a clean tree (an empty 'git status'), and pass quoted text (commit messages, PR bodies) through a file with 'git commit -F' or '--body-file'.`;

/** The hint of an archive, which holds no claim tool (spec 0319 R11, issue #2236; R9 of this spec). */
const ARCHIVE_HINT =
  " This installation holds no claim tool, so it cannot take a claim here: run the command in your own terminal.";

/** The note of a plain directory under `.worktrees/` that belongs to the main checkout (R6, R16). */
const PLAIN_NOTE =
  " The directory is not a worktree of its own: it lies under '.worktrees/' in the main checkout, so run the command from the ticket worktree.";

/**
 * The refusal text of R9 for a display name (`.worktrees/<id>` or a tree path). One line, without the line feed.
 * `plain` adds the note of a directory that is not a worktree of its own.
 */
export function refusalText(
  display: string,
  options: {
    readonly mode?: "checkout" | "archive";
    readonly plain?: boolean;
    readonly root?: string;
  } = {},
): string {
  const mode = options.mode ?? "checkout";
  const hint = mode === "checkout" ? CHECKOUT_HINT(options.root ?? REPO) : ARCHIVE_HINT;
  return `${HEAD(display)}${options.plain === true ? PLAIN_NOTE : ""}${hint}`;
}

/** The refusal of R9 for a ticket worktree `.worktrees/<ticket>`, one line with its line feed. */
export const refusal = (ticket: string, mode: "checkout" | "archive" = "checkout"): string =>
  `${refusalText(`.worktrees/${ticket}`, { mode })}\n`;

/** A Claude Code `PreToolUse` payload. */
export const payload = (command: string, cwd: string): string =>
  JSON.stringify({ cwd, tool_input: { command } });

/** Exit 0 and zero bytes on both streams (R10). */
export function allowed(res: Result, why = ""): void {
  assert.equal(res.status, 0, `${why}\n${res.stderr}`);
  assert.equal(res.stdout, "", why);
  assert.equal(res.stderr, "", why);
}

/** Exit 2, nothing on standard output, exactly the refusal on standard error (R9, Claude Code, Gemini CLI, other). */
export function refused(res: Result, ticket: string, why = ""): void {
  refusedText(res, refusal(ticket), why);
}

/**
 * Exit 2 and the refusal of R9 for `display`, whose checkout hint names the claim tool of the installation at `root`
 * (a guard tree copied for a test names its own tool, not the repository's).
 */
export function refusedFrom(res: Result, root: string, display: string, why = ""): void {
  refusedText(res, `${refusalText(display, { root })}\n`, why);
}

/** Exit 2, nothing on standard output, exactly `text` (with its line feed) on standard error. */
export function refusedText(res: Result, text: string, why = ""): void {
  assert.equal(res.status, 2, `${why}\n${res.stdout}${res.stderr}`);
  assert.equal(res.stdout, "", why);
  assert.equal(res.stderr, text, why);
}

/** An Antigravity `PreToolUse` payload: a `toolCall` envelope (R39). */
export const agyPayload = (command: string, cwd: string): string =>
  JSON.stringify({
    workspacePaths: [cwd],
    toolCall: { name: "run_command", args: { CommandLine: command } },
  });

/** A Copilot CLI `preToolUse` payload: `toolName` and `toolArgs`, the arguments a JSON string as the CLI sends them. */
export const copilotPayload = (command: string, cwd: string, toolName = "bash"): string =>
  JSON.stringify({
    timestamp: 1767000000000,
    cwd,
    toolName,
    toolArgs: JSON.stringify({ command, description: "test" }),
  });

/** An allow outcome for an Antigravity payload: exit 0, the single `ask` line, empty stderr (R40). */
export function askAnswer(res: Result, why = ""): void {
  assert.equal(res.status, 0, `${why}\n${res.stderr}`);
  assert.equal(res.stdout, '{"decision": "ask"}\n', why);
  assert.equal(res.stderr, "", why);
}

/** R39 as a test oracle: a parsed `toolCall` object, or unparsable text carrying `"toolCall"`. */
export function isAntigravityInput(input: string): boolean {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    const call = (parsed as Record<string, unknown>)["toolCall"];
    return typeof call === "object" && call !== null && !Array.isArray(call);
  } catch {
    return input.includes('"toolCall"');
  }
}

/** A Copilot payload as the guard recognises it: an object carrying both `toolName` and `toolArgs`. */
export function isCopilotInput(input: string): boolean {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    const record = parsed as Record<string, unknown>;
    return record["toolName"] !== undefined && record["toolArgs"] !== undefined;
  } catch {
    return false;
  }
}

/** An allow outcome for `input`: the `ask` line for an Antigravity payload, silence otherwise. */
export function allowedFor(res: Result, input: string, why = ""): void {
  if (isAntigravityInput(input)) askAnswer(res, why);
  else allowed(res, why);
}

/**
 * The refusal of R9 in the form its payload shape reads (R9, #2566): the Antigravity `deny` object and the Copilot
 * `permissionDecision` object on standard output with exit 0, otherwise exit 2 and the message on standard error.
 */
export function refusedAs(
  res: Result,
  input: string,
  display: string,
  options: {
    readonly plain?: boolean;
    readonly root?: string;
    readonly mode?: "checkout" | "archive";
  } = {},
  why = "",
): void {
  const text = refusalText(display, options);
  if (isAntigravityInput(input)) {
    assert.equal(res.status, 0, `${why}\n${res.stderr}`);
    assert.equal(res.stdout, `${JSON.stringify({ decision: "deny", reason: text })}\n`, why);
    assert.equal(res.stderr, "", why);
  } else if (isCopilotInput(input)) {
    assert.equal(res.status, 0, `${why}\n${res.stderr}`);
    assert.equal(
      res.stdout,
      `${JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: text })}\n`,
      why,
    );
    assert.equal(res.stderr, "", why);
  } else {
    refusedText(res, `${text}\n`, why);
  }
}
