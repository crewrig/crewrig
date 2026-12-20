// hook-recognition.ts — recognition of a registered hook command by CONTENT
// (spec 0243 R20).
//
// The TypeScript twin of `uc_sig_re`/`uc_legacy_re` in
// retired scripts/lib/usage-capture-optin.sh. The two SHALL accept and reject the same
// commands: both are run over scripts/tests/fixtures/usage-capture/
// recognition-corpus.json, and neither may change without that corpus changing.
//
// A command is a hook command when its WHOLE shape matches: an optional
// `VAR=value` / `env` / `bash|sh|node` prefix, a script path ending in
// `/hooks/<basename>.sh` or `.ts` (double-quoted, single-quoted or a bare
// token), and exactly the arguments the descriptor names. An operator's own
// hook that merely names a script called `<basename>.sh` with other arguments
// is never recognised.
//
// The guarded form of spec 0243 R34 is a separate, stricter grammar,
// tried only for a descriptor that sets `guardedPrefix`: exactly
// `GUARDED_PREFIX`, then `node`, one space, an unquoted forward-slash absolute
// path (optionally with a drive) ending in `/hooks/<basename>.ts`, then the
// descriptor's arguments. Any byte of difference falls through to the shared
// signature, whose prefix cannot match a leading `set `, so it parses `null`.
// The shared signature, and so the Bash twin, is unchanged.
//
// Standard library only (spec 0240 R16).

import { GUARDED_PREFIX } from "./hook-command.ts";
import type { HookDescriptor } from "./hook-descriptor.ts";

export interface HookCommandParse {
  /** Everything before the script path (env/interpreter prefix), verbatim. */
  readonly pre: string;
  /** The registered script path, quotes stripped. */
  readonly path: string;
  /** Which form the registered path is: the legacy shell script or the direct entry. */
  readonly ext: "sh" | "ts";
  /** Everything after the script path (the arguments), verbatim. */
  readonly post: string;
  /** Whether the path was quoted in the command. */
  readonly quoted: boolean;
  /** Whether the command carries the framework's guarded prefix (R34); then `pre` starts with it. */
  readonly guarded: boolean;
}

export interface RecognitionOptions {
  /**
   * Existence test for the legacy spaced-path form, which is ambiguous
   * (`bash /x/tool /a b/hooks/…` is a tool with an argument) and so counts
   * only when its whole path names an existing file. Without it that form is
   * never recognised, which is what the Bash corpus run does too.
   */
  readonly pathExists?: (path: string) => boolean;
}

/**
 * An existence test for `RecognitionOptions.pathExists` that also accepts the direct entry
 * replacing a deleted shell script: true when `exists(path)` or, for a `.sh` path, when the
 * sibling `.ts` of the same directory and basename exists (spec 0266 R9).
 */
export function orDirectSibling(exists: (path: string) => boolean): (path: string) => boolean {
  // test-select: loads hooks/*.ts
  return (p) => exists(p) || (p.endsWith(".sh") && exists(`${p.slice(0, -".sh".length)}.ts`));
}

const ESCAPE = /[.*+?^${}()|[\]\\]/g;
const escapeRe = (text: string): string => text.replace(ESCAPE, "\\$&");

const PREFIX =
  "(?<pre>\\s*(?:[A-Za-z_][A-Za-z0-9_]*=\\S*\\s+)*(?:(?:\\S*/)?env\\s+)?(?:(?:\\S*/)?(?:bash|sh|node)\\s+)?)";

function defaultArgsPattern(descriptor: HookDescriptor): string {
  const ids = Object.values(descriptor.cliIds).map(escapeRe).join("|");
  return `\\s+(?:${ids})\\s+[A-Za-z]+\\s*`;
}

/** The arguments pattern, admitting no argument too for a `bareArgs` descriptor (spec 0247 R28). */
function argsOf(descriptor: HookDescriptor): string {
  const args = descriptor.argsPattern ?? defaultArgsPattern(descriptor);
  return descriptor.bareArgs === true ? `(?:\\s*|${args})` : args;
}

/** The directory part of the script path: `/hooks/`, or any `/` for an `anyScriptDir` descriptor. */
const scriptDir = (descriptor: HookDescriptor): string =>
  descriptor.anyScriptDir === true ? "/" : "/hooks/";

function signature(descriptor: HookDescriptor): RegExp {
  const name = escapeRe(descriptor.basename);
  const tail = `${scriptDir(descriptor)}${name}\\.(?:sh|ts)`;
  const args = argsOf(descriptor);
  return new RegExp(
    `^${PREFIX}(?:"(?<dq>[^"]*${tail})"|'(?<sq>[^']*${tail})'|(?<uq>[^\\s"']*${tail}))(?<post>${args})$`,
  );
}

/**
 * The remainder after `GUARDED_PREFIX` (R34, v1-F1): the path class excludes
 * whitespace, quotes, the backslash, every `cmd.exe` metacharacter, `$` and
 * the backtick, which R17 refuses in a checkout path.
 */
function guardedSignature(descriptor: HookDescriptor): RegExp {
  const name = escapeRe(descriptor.basename);
  const args = argsOf(descriptor);
  const chars = "[^\\s\"'\\\\&|<>^%()$\x60]";
  const dir = descriptor.anyScriptDir === true ? `/(?:${chars}*/)?` : `/${chars}*/hooks/`;
  return new RegExp(`^node (?<uq>(?:[A-Za-z]:)?${dir}${name}\\.ts)(?<post>${args})$`);
}

function legacySpaced(descriptor: HookDescriptor): RegExp | null {
  const legacy = descriptor.legacySpaced;
  if (legacy === undefined) return null;
  const name = escapeRe(descriptor.basename);
  // The path class excludes every character a shell reads as syntax in an
  // unquoted word, so `bash /opt/prep.sh && <abs> …` never matches (#1174 N1).
  const pathClass = "[^\\x00-\\x1f\\x7f\"';&|<>()$`\\\\*?\\[\\]{}#~]*";
  return new RegExp(
    `^(?<pre>bash )(?<uq>/${pathClass}/hooks/${name}\\.sh)(?<post> ${escapeRe(legacy.cliId)} ${escapeRe(legacy.event)})$`,
  );
}

/** Parse a command string; `null` when it is not a hook command of `descriptor`. */
export function parseHookCommand(
  command: string,
  descriptor: HookDescriptor,
  options: RecognitionOptions = {},
): HookCommandParse | null {
  if (descriptor.guardedPrefix === true && command.startsWith(GUARDED_PREFIX)) {
    const rest = command.slice(GUARDED_PREFIX.length);
    const guarded = guardedSignature(descriptor).exec(rest)?.groups;
    if (guarded !== undefined) {
      return {
        pre: `${GUARDED_PREFIX}node `,
        path: guarded["uq"] ?? "",
        ext: "ts",
        post: guarded["post"] ?? "",
        quoted: false,
        guarded: true,
      };
    }
  }
  const direct = signature(descriptor).exec(command)?.groups;
  if (direct !== undefined) {
    const path = direct["dq"] ?? direct["sq"] ?? direct["uq"] ?? "";
    return {
      pre: direct["pre"] ?? "",
      path,
      ext: path.endsWith(".ts") ? "ts" : "sh",
      post: direct["post"] ?? "",
      quoted: direct["uq"] === undefined,
      guarded: false,
    };
  }
  const legacyRe = legacySpaced(descriptor);
  const legacy = legacyRe?.exec(command)?.groups;
  if (legacy !== undefined && options.pathExists !== undefined) {
    const path = legacy["uq"] ?? "";
    if (options.pathExists(path)) {
      return {
        pre: legacy["pre"] ?? "",
        path,
        ext: "sh",
        post: legacy["post"] ?? "",
        quoted: false,
        guarded: false,
      };
    }
  }
  return null;
}

/** A handler object of `{type?: "command", command: string}` that parses as a hook command. */
export function parseHandler(
  handler: unknown,
  descriptor: HookDescriptor,
  options: RecognitionOptions = {},
): HookCommandParse | null {
  if (typeof handler !== "object" || handler === null || Array.isArray(handler)) return null;
  const record = handler as Record<string, unknown>;
  // jq's `//` treats null and false as absent, like a missing key.
  const rawType = record["type"];
  const type = rawType === undefined || rawType === null || rawType === false ? "command" : rawType;
  const command = record["command"];
  if (type !== "command" || typeof command !== "string") return null;
  return parseHookCommand(command, descriptor, options);
}

export function isHookCommand(
  command: string,
  descriptor: HookDescriptor,
  options: RecognitionOptions = {},
): boolean {
  return parseHookCommand(command, descriptor, options) !== null;
}
