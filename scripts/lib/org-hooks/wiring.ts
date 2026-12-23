// wiring.ts — the native wiring of one organization hook for each CLI (spec 0324 R8 to R10), pure: from the facts of a
// hook, a CLI and the platform it returns the entry that CLI's own schema takes, or the one line that names a gap (R10)
// or a refusal. It reads and writes no file, runnerOf alone resolving the links of a path; preview.ts writes the entry
// at `build`, and org-hook-file.ts writes it into the CLI's hook file at `setup`. The runner command line is built by
// hookCommandLine (scripts/lib/hook-command.ts), so the quoting of a path with a space and the Windows forms hold as they
// do for the framework hooks (R9). parseRunnerCommand inverts that line for every quoting form, so an entry can be
// recognized by the directory it runs from.

import path from "node:path";

import { GUARDED_PREFIX, hookCommandLine, physicalPath } from "../hook-command.ts";
import type { Hook } from "./manifest.ts";
import { isCli, VERDICTS, type Cli, type NeutralEvent } from "./verdict.ts";

/** The reserved prefix of the named hooks of Antigravity CLI that setup writes for an organization (spec 0324 R17). */
export const NAMED_HOOK_PREFIX = "crewrig-org-";

/** The file name of the runner that every organization hook entry runs (spec 0324 R9). */
export const RUNNER_FILE = "org-hook-runner.cjs";

/** The placeholder written where the install location goes (spec 0324 R8). */
export const INSTALL_DIR = "<install-dir>";

/**
 * The seconds an entry's timeout exceeds its hook's `timeout` (spec 0324 R8). The runner needs that time to read a payload
 * of up to 16 MiB and to end its script on Windows; a CLI that stops the runner first lets the call through, whatever
 * `on-error` says.
 */
const HOOK_TIMEOUT_MARGIN_SECONDS = 15;

/**
 * The timeout field each CLI reads on a handler, and how many of its units make one second: seconds in `timeout` for
 * Claude Code and Antigravity CLI, milliseconds in `timeout` for Gemini CLI, and seconds in `timeoutSec` for Copilot CLI
 * (docs/cli-matrix/rows/8e.md, and docs/runbooks/extension-hook-probe.md for Antigravity CLI).
 */
const TIMEOUT_FIELD: Readonly<
  Record<Cli, { readonly key: string; readonly unitsPerSecond: number }>
> = {
  claude: { key: "timeout", unitsPerSecond: 1 },
  gemini: { key: "timeout", unitsPerSecond: 1000 },
  copilot: { key: "timeoutSec", unitsPerSecond: 1 },
  antigravity: { key: "timeout", unitsPerSecond: 1 },
};

/**
 * Stands for the placeholder while the command is built. It is a plain word, so it passes the path rule of every
 * platform, and the command is rewritten with the placeholder in its place.
 */
const STAND_IN = "crewrig-install-dir-placeholder";

/** Why a pair with no native event is a gap (spec 0324 R4, R10), by CLI and neutral event. */
const GAP_REASONS: Readonly<Partial<Record<Cli, Partial<Record<NeutralEvent, string>>>>> = {
  copilot: {
    // Accepted by the owner as an unmeasured gap (OQ3). An earlier preToolUse hook once errored in the session sandbox
    // (docs/cli-matrix.md): that observation is why the pair is measured before it is wired, not why it is a gap.
    "pre-tool":
      "not measured, because Copilot CLI was not available on 2026-12-23 (spec 0324 R11, OQ3)",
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
  /** The `timeout` of R3 in seconds; the entry takes it plus HOOK_TIMEOUT_MARGIN_SECONDS. */
  readonly timeout: number;
}

/** The facts of `hook`, whose files have the digest `digest`. */
export function factsOf(hook: Hook, digest: string): HookFacts {
  const { tier, name, manifest } = hook;
  const { event, onError, timeout } = manifest;
  return { tier, name, event, onError, digest, timeout };
}

/** The physical path of the runner at the version root `versionRoot`, which every entry runs (R9). */
export function runnerOf(versionRoot: string): string {
  return physicalPath(path.join(versionRoot, "hooks", RUNNER_FILE));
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
  seconds: number,
): Record<string, unknown> {
  const field = TIMEOUT_FIELD[cli];
  const handler = { type: "command", command, [field.key]: seconds * field.unitsPerSecond };
  switch (cli) {
    case "claude":
    case "gemini":
      return { hooks: { [native]: [{ hooks: [handler] }] } };
    case "copilot":
      return { hooks: { [native]: [handler] } };
    case "antigravity":
      // Antigravity CLI takes a tool event grouped under a matcher and its hooks (the framework's own file and the probe
      // runbook agree); the only event wired for it is a tool event, and its lifecycle events stay flat. `*` matches
      // every tool, and the tools filter of the manifest stays in the runner.
      return {
        [`${NAMED_HOOK_PREFIX}${name}`]: { [native]: [{ matcher: "*", hooks: [handler] }] },
      };
  }
}

/**
 * The wiring of `hook` for `cli`. `runner` is the physical path of the runner at the version root; `installDir` is the
 * directory the hook is copied to, or INSTALL_DIR for a preview. The entry is the object the CLI's own file takes for
 * this event: a group of `hooks` (Claude Code, Gemini CLI, and the tool event of Antigravity CLI, which takes a matcher
 * too), a flat handler (Copilot CLI), or a named hook of Antigravity CLI (`crewrig-org-<name>`, spec 0324 R17), so that
 * the same hook has one entry per CLI and event. A line names `caller`, the command that prints it (R10).
 */
export function wiringOf(
  hook: HookFacts,
  cli: Cli,
  runner: string,
  platform: NodeJS.Platform,
  installDir: string,
  caller: "build" | "setup" = "build",
): Wiring {
  const where = `crewrig ${caller}: organization hook ${hook.name} (${hook.tier} tier): ${hook.event} for ${cli}`;
  const native = VERDICTS[cli].events[hook.event];
  if (native === undefined) {
    const reason = GAP_REASONS[cli]?.[hook.event] ?? "the CLI has no native event for it";
    return { kind: "gap", line: `${where} is a gap, not wired: ${reason}.` };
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
    return { kind: "refused", line: `${where} is not wired: ${built.refusal}` };
  }
  const command = placeholder ? built.command.split(STAND_IN).join(INSTALL_DIR) : built.command;
  const seconds = hook.timeout + HOOK_TIMEOUT_MARGIN_SECONDS;
  return { kind: "entry", command, entry: fragmentOf(cli, native, hook.name, command, seconds) };
}

/** One word of a runner command line: its text without quotes, and whether it was quoted. */
export interface CommandWord {
  readonly text: string;
  readonly quoted: boolean;
}

/** A runner command line as parseRunnerCommand reads it back: the guard prefix flag, the runner, and its five arguments. */
export interface ParsedCommand {
  readonly guarded: boolean;
  readonly script: string;
  readonly args: readonly CommandWord[];
}

/** A digest of R15: SHA-256 in lower-case hexadecimal. */
const DIGEST_FORM = /^[0-9a-f]{64}$/;
/** One word of a line: a double-quoted word with no double quote in it, or a bare run with no space and no quote. */
const WORD = /"([^"]*)"|([^ "]+)/y;

/** The words of a line: exactly one space between two words, and none at either end or doubled (otherwise undefined). */
function wordsOf(text: string): CommandWord[] | undefined {
  const words: CommandWord[] = [];
  let at = 0;
  while (at <= text.length) {
    WORD.lastIndex = at;
    const match = WORD.exec(text);
    if (match === null) return undefined;
    const quoted = match[1] !== undefined;
    words.push({ text: quoted ? (match[1] ?? "") : (match[2] ?? ""), quoted });
    at = WORD.lastIndex;
    if (at === text.length) return words;
    if (text[at] !== " ") return undefined;
    at += 1;
  }
  return undefined;
}

/**
 * The inverse of hookCommandLine for the runner line of an entry (spec 0324 R9): `node "<runner>" <cli> <event> <dir>
 * <digest> <on-error>`, with the guard prefix of Windows Antigravity CLI where the builder writes it. A line parses only
 * when the builder writes it: one space between its words, the runner by its exact file name, a known CLI, a known event,
 * a directory, a lower-case SHA-256 digest and `allow` or `deny`, and the builder, given those words, writes the same bytes
 * on Linux or on Windows. Any other line is undefined, so an entry that setup did not write for a hook is never taken.
 * The builder never writes a backslash: a Windows path is written with forward slashes, so a line with one is not its line.
 */
export function parseRunnerCommand(command: string): ParsedCommand | undefined {
  const guarded = command.startsWith(GUARDED_PREFIX);
  const words = wordsOf(guarded ? command.slice(GUARDED_PREFIX.length) : command);
  // Node, the runner and the five arguments, and nothing after them (R9).
  if (words === undefined || words.length !== 7) return undefined;
  const [node, script, cli, event, dir, digest, onError] = words;
  if (!node || !script || !cli || !event || !dir || !digest || !onError) return undefined;
  const scriptName = script.text.slice(script.text.lastIndexOf("/") + 1);
  if (node.quoted || node.text !== "node" || scriptName !== RUNNER_FILE) return undefined;
  const cliName = cli.text;
  const eventName = event.text;
  const onErrorName = onError.text;
  if (!isCli(cliName) || dir.text === "" || !DIGEST_FORM.test(digest.text)) return undefined;
  if (eventName !== "pre-tool" && eventName !== "session-end") return undefined;
  if (onErrorName !== "allow" && onErrorName !== "deny") return undefined;
  const facts = {
    tier: "org",
    name: RUNNER_FILE,
    event: eventName,
    onError: onErrorName,
    digest: digest.text,
    // The command line carries no timeout, so any valid value rebuilds the same line.
    timeout: 1,
  } as const;
  for (const platform of ["linux", "win32"] as const) {
    const wiring = wiringOf(facts, cliName, script.text, platform, dir.text);
    if (wiring.kind === "entry" && wiring.command === command) {
      return { guarded, script: script.text, args: [cli, event, dir, digest, onError] };
    }
  }
  return undefined;
}
