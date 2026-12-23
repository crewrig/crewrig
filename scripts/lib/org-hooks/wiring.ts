// wiring.ts — the native wiring of one organization hook for each CLI (spec 0324 R8 to R10), pure: from the facts of a
// hook, a CLI and the platform it returns the entry that CLI's own schema takes, or the one line that names a gap (R10)
// or a refusal. It reads and writes no file; preview.ts writes its output at `build`, and setup writes it in a later
// change. The runner command line is built by hookCommandLine (scripts/lib/hook-command.ts), so the quoting of a path
// with a space and the Windows forms hold as they do for the framework hooks (R9). parseRunnerCommand inverts that
// line for every quoting form, so an entry can be recognized by the directory it runs from.

import { GUARDED_PREFIX, hookCommandLine } from "../hook-command.ts";
import { VERDICTS, type Cli, type NeutralEvent } from "./verdict.ts";

/** The placeholder written where the install location goes (spec 0324 R8). */
export const INSTALL_DIR = "<install-dir>";

/**
 * Stands for the placeholder while the command is built. It is a plain word, so it passes the path rule of every
 * platform, and the command is rewritten with the placeholder in its place.
 */
const STAND_IN = "crewrig-install-dir-placeholder";

/** Why a pair with no native event is a gap (spec 0324 R4, R10), by CLI and neutral event. */
const GAP_REASONS: Readonly<Partial<Record<Cli, Partial<Record<NeutralEvent, string>>>>> = {
  copilot: {
    "pre-tool":
      "a preToolUse hook errored in the Copilot CLI session sandbox, and the measurement of spec 0324 R11 is not recorded yet (OQ3)",
  },
  antigravity: {
    "session-end":
      "Antigravity CLI has no once-per-session event: its only candidate, Stop, fires once per turn (spec 0324 R4, OQ1)",
  },
};

/** The facts of a hook that its wiring depends on. */
export interface HookFacts {
  /** The tier the hook is authored in: `org` or `community`. */
  readonly tier: string;
  readonly name: string;
  readonly event: NeutralEvent;
  /** The `on-error` of R3, `allow` when the manifest names none (and for `session-end`, where it has no effect). */
  readonly onError: "allow" | "deny";
  /** The SHA-256 digest of the hook's files (R15). */
  readonly digest: string;
}

/** The wiring of one pair: the entry of the CLI's schema, a gap line (R10), or a refusal of the command line. */
export type Wiring =
  | { readonly kind: "entry"; readonly command: string; readonly entry: Record<string, unknown> }
  | { readonly kind: "gap"; readonly line: string }
  | { readonly kind: "refused"; readonly line: string };

function fragmentOf(
  cli: Cli,
  native: string,
  name: string,
  command: string,
): Record<string, unknown> {
  const handler = { type: "command", command };
  switch (cli) {
    case "claude":
    case "gemini":
      return { hooks: { [native]: [{ hooks: [handler] }] } };
    case "copilot":
      return { hooks: { [native]: [handler] } };
    case "antigravity":
      return { [`crewrig-org-${name}`]: { [native]: [handler] } };
  }
}

/**
 * The wiring of `hook` for `cli`. `runner` is the physical path of the runner at the version root; `installDir` is the
 * directory the hook is copied to, or INSTALL_DIR for a preview. The entry is the object the CLI's own file takes for
 * this event: a group of `hooks` (Claude Code, Gemini CLI), a flat handler (Copilot CLI), or a named hook of Antigravity
 * CLI (`crewrig-org-<name>`, spec 0324 R17), so that the same hook has one entry per CLI and event.
 */
export function wiringOf(
  hook: HookFacts,
  cli: Cli,
  runner: string,
  platform: NodeJS.Platform,
  installDir: string,
): Wiring {
  const where = `organization hook ${hook.name} (${hook.tier} tier): ${hook.event} for ${cli}`;
  const native = VERDICTS[cli].events[hook.event];
  if (native === undefined) {
    const reason = GAP_REASONS[cli]?.[hook.event] ?? "the CLI has no native event for it";
    return { kind: "gap", line: `crewrig build: ${where} is a gap, not wired: ${reason}.` };
  }
  const placeholder = installDir === INSTALL_DIR;
  const built = hookCommandLine({
    cli,
    surface: "hooks",
    platform,
    scriptPath: runner,
    args: [
      cli,
      hook.event,
      { path: placeholder ? STAND_IN : installDir },
      hook.digest,
      hook.onError,
    ],
  });
  if (!built.ok) {
    return { kind: "refused", line: `crewrig build: ${where} is not wired: ${built.refusal}` };
  }
  const command = placeholder ? built.command.split(STAND_IN).join(INSTALL_DIR) : built.command;
  return { kind: "entry", command, entry: fragmentOf(cli, native, hook.name, command) };
}

/** One word of a runner command line: its text without quotes, and whether it was quoted. */
export interface CommandWord {
  readonly text: string;
  readonly quoted: boolean;
}

/** A command line as parseRunnerCommand reads it back: the guard prefix flag, the script, and the arguments after it. */
export interface ParsedCommand {
  readonly guarded: boolean;
  readonly script: string;
  readonly args: readonly CommandWord[];
}

/**
 * The inverse of hookCommandLine (spec 0324 R9): `node "<script>" <args>` with the POSIX and PowerShell double quotes
 * (a quoted word may hold a space; the builder never writes a double quote, a backslash, a dollar or a backtick into
 * one), the bare words of cmd.exe, and the guard prefix of Windows Antigravity CLI. Returns undefined for any other
 * shape. A backslash of a Windows path is read as the forward slash the builder wrote.
 */
export function parseRunnerCommand(command: string): ParsedCommand | undefined {
  const guarded = command.startsWith(GUARDED_PREFIX);
  const rest = guarded ? command.slice(GUARDED_PREFIX.length) : command;
  const words: CommandWord[] = [];
  let at = 0;
  while (at < rest.length) {
    if (rest[at] === " ") {
      at += 1;
    } else if (rest[at] === '"') {
      const close = rest.indexOf('"', at + 1);
      if (close < 0) return undefined;
      words.push({ text: rest.slice(at + 1, close), quoted: true });
      at = close + 1;
      if (at < rest.length && rest[at] !== " ") return undefined;
    } else {
      const end = rest.indexOf(" ", at);
      const stop = end < 0 ? rest.length : end;
      const text = rest.slice(at, stop);
      if (text.includes('"')) return undefined;
      words.push({ text, quoted: false });
      at = stop;
    }
  }
  const [node, script, ...args] = words;
  if (node === undefined || script === undefined) return undefined;
  if (node.quoted || node.text !== "node") return undefined;
  return { guarded, script: script.text, args };
}
