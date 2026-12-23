// verdict.ts — the per-CLI table of the organization hooks (spec 0324 R4, R6, R9): for each of the four CLIs, the native
// event of each neutral event, the native name of the `shell` tool class, the field that carries a shell command, and
// the standard output of an allow and of a deny. The runner (runner.ts) renders every answer from this table, and the
// floor shim (hooks/org-hook-runner.cjs) keeps an ES5 copy of the same answers, which a test keeps equal.
//
// Where each answer form comes from. A form the repository has measured says so; the others are documented only, and
// the probe of the runbook (docs/runbooks/org-hook-runner-probe.md) measures them before any wiring:
//  - Antigravity CLI allow `{"decision": "ask"}` and a line feed: measured on agy (spec 0248 R40, issue #1489); an
//    empty standard output is read there as a fail-closed denial.
//  - Antigravity CLI deny `{"decision": "deny", "reason": "..."}` on stdout with exit 0: the reference shipped with the
//    CLI (`agy-customizations/docs/hooks.md`, section Error Handling); documented, not measured here.
//  - Claude Code deny (`hookSpecificOutput.permissionDecision` "deny"), Gemini CLI deny (`decision` "deny" with
//    `reason`) and Copilot CLI deny (`permissionDecision` "deny"): the vendor forms that spec 0117 R2 cites; documented,
//    not measured here. Copilot's `permissionDecisionReason` key is an assumption to verify in the probe.
//  - An empty standard output with exit 0 is the allow of Claude Code, Gemini CLI and Copilot CLI: a zero-byte allow
//    (spec 0248 R42); documented, not measured here.
//  - The native tool names of the shell class (`Bash`, `run_shell_command`, `bash`, `run_command`) come from
//    docs/extension-hook-events.md, neutral tool-class matcher. The Copilot payload fields `toolName` and `toolArgs` are
//    documented, not measured; the probe checks them.

/** The four CLIs that the organization hooks are wired for, by the id of spec 0324 R6. */
export const CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type Cli = (typeof CLIS)[number];

/** The two neutral events of spec 0324 R4. */
export const EVENTS = ["pre-tool", "session-end"] as const;
export type NeutralEvent = (typeof EVENTS)[number];

/** The longest reason a script may return (spec 0324 R5), in characters. */
export const REASON_LIMIT = 1000;

export interface CliEntry {
  /** The native event of each neutral event; `undefined` is a [GAP] (spec 0324 R4, R10). */
  readonly events: Readonly<Record<NeutralEvent, string | undefined>>;
  /** The native name of the `shell` tool class (spec 0324 R6). */
  readonly shellTool: string;
  /** The field of the native tool arguments that carries the command of a shell call. */
  readonly commandField: string;
  /** The exact standard output of an allow: empty for the CLIs that allow by silence. */
  readonly allow: string;
  /** The standard output of a deny that carries `reason`. */
  readonly deny: (reason: string) => string;
}

const LINE_FEED = "\n";

export const VERDICTS: Readonly<Record<Cli, CliEntry>> = {
  claude: {
    events: { "pre-tool": "PreToolUse", "session-end": "SessionEnd" },
    shellTool: "Bash",
    commandField: "command",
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
    shellTool: "run_shell_command",
    commandField: "command",
    allow: "",
    deny: (reason) => JSON.stringify({ decision: "deny", reason }) + LINE_FEED,
  },
  copilot: {
    events: { "pre-tool": "preToolUse", "session-end": "sessionEnd" },
    shellTool: "bash",
    commandField: "command",
    allow: "",
    deny: (reason) =>
      JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: reason }) + LINE_FEED,
  },
  antigravity: {
    events: { "pre-tool": "PreToolUse", "session-end": undefined },
    shellTool: "run_command",
    commandField: "CommandLine",
    allow: '{"decision": "ask"}' + LINE_FEED,
    deny: (reason) => JSON.stringify({ decision: "deny", reason }) + LINE_FEED,
  },
};

/** Whether `value` is one of the four CLI ids. */
export function isCli(value: string): value is Cli {
  return (CLIS as readonly string[]).includes(value);
}
