// verdict.ts — the per-CLI table of the organization hooks (spec 0324 R4, R6, R9): for each of the four CLIs, the native
// event of each neutral event, the native tools of the `shell` class with the field that carries each one's command, and
// the standard output of an allow and of a deny. The runner (runner.ts) renders every answer from this table, and the
// floor shim (hooks/org-hook-runner.cjs) keeps an ES5 copy of the same answers, which a test keeps equal. The matchers
// of the native wiring (a later change) read the same `shellTools` list.
//
// Where each answer form comes from. Measured on 2026-12-23, in the probe sessions: Claude Code 2.1.357 (the empty
// allow and the deny) and Antigravity CLI 1.6.3 (the allow `{"decision": "ask"}` and the deny) both work as written.
// The others are documented only, and the probe of the runbook (docs/runbooks/org-hook-runner-probe.md) measures them
// before any wiring:
//  - Antigravity CLI allow `{"decision": "ask"}` and a line feed: measured on agy (spec 0248 R40, issue #1489); an
//    empty standard output is read there as a fail-closed denial.
//  - Antigravity CLI deny `{"decision": "deny", "reason": "..."}` on stdout with exit 0: measured 2026-12-23 (see above),
//    and the reference shipped with the CLI (`agy-customizations/docs/hooks.md`, section Error Handling).
//  - Claude Code deny (`hookSpecificOutput.permissionDecision` "deny" with `permissionDecisionReason`): measured
//    2026-12-23 (see above), and the vendor form that spec 0117 R2 cites.
//  - Gemini CLI deny (`decision` "deny" with `reason`): documented, not measured.
//  - Copilot CLI deny (`permissionDecision` "deny" with `permissionDecisionReason`): both keys are documented in the
//    Copilot CLI hooks reference (https://docs.github.com/en/copilot/reference/hooks-configuration); not measured.
//  - An empty standard output with exit 0 is the allow of Claude Code, Gemini CLI and Copilot CLI: a zero-byte allow
//    (spec 0248 R42); documented, not measured here.
//  - The native tool names of the shell class come from docs/extension-hook-events.md (`Bash`, `run_shell_command`,
//    `bash`, `run_command`), from the Claude Code hooks reference (`PowerShell`, `Monitor`) and from the Copilot CLI hooks
//    reference (`powershell`). The field of a Copilot tool's arguments that carries the command is not documented: the
//    runner keeps `command` there, and the probe checks it.
//  - Antigravity CLI's `manage_task` is measured on agy 1.6.3 (2026-12-23): with Action `send_input` it types its `Input`
//    into a shell that `run_command` started (the model ran `echo typed > typed.txt` through it, and PreToolUse fired
//    with the arguments `Action`, `Input` and `TaskId`), so that call is the shell class with the command in `Input`.
//    `kill` is measured as `other`; any other string Action is `other` without a measurement. A call with no string
//    Action is an error that follows on-error.
//  - Copilot CLI documents `write_bash` and `write_powershell` ("Send input to a shell session") with no argument names
//    (https://docs.github.com/en/copilot/reference/cli-command-reference). They are not in the list: the Copilot list is
//    incomplete until they are measured, and that measurement comes before the `pre-tool` gap of Copilot CLI is lifted.
//  - The Copilot payload fields `toolName` and `toolArgs` are documented, not measured; the probe checks them.

/** The four CLIs that the organization hooks are wired for, by the id of spec 0324 R6. */
export const CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type Cli = (typeof CLIS)[number];

/** The two neutral events of spec 0324 R4. */
export const EVENTS = ["pre-tool", "session-end"] as const;
export type NeutralEvent = (typeof EVENTS)[number];

/** The longest reason shown (spec 0324 R5), in characters; a longer reason is cut to it. */
export const REASON_LIMIT = 1000;

/**
 * The reason as the CLI shows it (spec 0324 R5): each control character and bidirectional mark or override replaced by
 * U+FFFD, then the first REASON_LIMIT characters, counted in code points. A longer reason is cut, never an error.
 */
export function showReason(reason: string): string {
  return Array.from(reason, (char) => (isControl(char.codePointAt(0) ?? 0) ? "\uFFFD" : char))
    .slice(0, REASON_LIMIT)
    .join("");
}

/** The C0 and C1 controls, DEL, and the bidirectional marks, embeddings, overrides and isolates. */
function isControl(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** A test on one argument of a native call. Each field given must hold for the call to match the test. */
export interface ArgTest {
  /** The argument tested. */
  readonly arg: string;
  /** The argument is set: it is neither absent nor `null`. */
  readonly present?: true;
  /** The argument is a string. */
  readonly text?: true;
  /** The argument is this string. */
  readonly equals?: string;
  /** The argument is not this string (with `text`, it is a string other than this one). */
  readonly notEquals?: string;
}

/**
 * A native tool of the `shell` class: a tool known to run a command that the model gives (spec 0324 R6). A call of it is
 * `other` when `otherWhen` holds; otherwise it is a shell call whose command is the argument `command`, and it is a shell
 * call only when `shellWhen` holds. A shell call with no string command is an error that follows on-error.
 */
export interface ShellTool {
  /** The native name of the tool, as the CLI sends it. */
  readonly name: string;
  /** The argument that carries the command. */
  readonly command: string;
  /** A call that matches this test runs no command the model gives, so it is `other`: `Monitor` with a `ws` input. */
  readonly otherWhen?: ArgTest;
  /** A call is a shell call only when it matches this test: `manage_task` with the Action `send_input`. */
  readonly shellWhen?: ArgTest;
}

export interface CliEntry {
  /** The native event of each neutral event; `undefined` is a [GAP] (spec 0324 R4, R10). */
  readonly events: Readonly<Record<NeutralEvent, string | undefined>>;
  /** Every native tool of the `shell` class (spec 0324 R6); a tool outside this list is `other`. */
  readonly shellTools: readonly ShellTool[];
  /** The exact standard output of an allow: empty for the CLIs that allow by silence. */
  readonly allow: string;
  /** The standard output of a deny that carries `reason`. */
  readonly deny: (reason: string) => string;
}

const LINE_FEED = "\n";

export const VERDICTS: Readonly<Record<Cli, CliEntry>> = {
  claude: {
    events: { "pre-tool": "PreToolUse", "session-end": "SessionEnd" },
    shellTools: [
      { name: "Bash", command: "command" },
      { name: "PowerShell", command: "command" },
      { name: "Monitor", command: "command", otherWhen: { arg: "ws", present: true } },
    ],
    allow: "",
    deny: (reason) =>
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      }) + LINE_FEED,
  },
  gemini: {
    events: { "pre-tool": "BeforeTool", "session-end": "SessionEnd" },
    shellTools: [{ name: "run_shell_command", command: "command" }],
    allow: "",
    deny: (reason) => JSON.stringify({ decision: "deny", reason }) + LINE_FEED,
  },
  copilot: {
    events: { "pre-tool": "preToolUse", "session-end": "sessionEnd" },
    // Incomplete: `write_bash` and `write_powershell` send input to a shell and are not measured (see the header).
    shellTools: [
      { name: "bash", command: "command" },
      { name: "powershell", command: "command" },
    ],
    allow: "",
    deny: (reason) =>
      JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: reason }) + LINE_FEED,
  },
  antigravity: {
    events: { "pre-tool": "PreToolUse", "session-end": undefined },
    shellTools: [
      { name: "run_command", command: "CommandLine" },
      {
        name: "manage_task",
        command: "Input",
        otherWhen: { arg: "Action", text: true, notEquals: "send_input" },
        shellWhen: { arg: "Action", equals: "send_input" },
      },
    ],
    allow: '{"decision": "ask"}' + LINE_FEED,
    deny: (reason) => JSON.stringify({ decision: "deny", reason }) + LINE_FEED,
  },
};

/** The shell tool of a CLI with this native name, or `undefined` when the tool is not of the shell class. */
export function shellToolOf(cli: Cli, name: string): ShellTool | undefined {
  return VERDICTS[cli].shellTools.find((tool) => tool.name === name);
}

/**
 * What a call of a shell tool is, from its arguments (spec 0324 R6): `other` when `otherWhen` holds; otherwise a shell
 * call, whose command is the argument `command` when `shellWhen` holds (`undefined` when it does not, or when the
 * argument is absent or not given).
 */
export function callOf(
  tool: ShellTool,
  args: Readonly<Record<string, unknown>>,
): { readonly kind: "other" } | { readonly kind: "shell"; readonly command: unknown } {
  if (tool.otherWhen !== undefined && holds(tool.otherWhen, args)) return { kind: "other" };
  const met = tool.shellWhen === undefined || holds(tool.shellWhen, args);
  return { kind: "shell", command: met ? args[tool.command] : undefined };
}

/** Whether the arguments satisfy a test: each field that the test gives must hold. */
function holds(test: ArgTest, args: Readonly<Record<string, unknown>>): boolean {
  const value = args[test.arg];
  if (test.present === true && (value === undefined || value === null)) return false;
  if (test.text === true && typeof value !== "string") return false;
  if (test.equals !== undefined && value !== test.equals) return false;
  if (test.notEquals !== undefined && value === test.notEquals) return false;
  return true;
}

/** Whether `value` is one of the four CLI ids. */
export function isCli(value: string): value is Cli {
  return (CLIS as readonly string[]).includes(value);
}
