// org-mcp-members.ts — the members of an organisation MCP declaration that a CLI would misread (spec 0315 R39 to R41),
// split from org-mcp-claude-argv.ts, which re-exports `checkOrgMcpMembers`. For the transport the declaration names, the
// check refuses a `cwd` that is not a string; an `args` that is not an array of strings; an `env` or `headers` key that
// does not match `ENV_KEY` or `HEADER_NAME`, a value that is neither a string nor null, or a value that holds a control
// character (U+0000 to U+001F, U+007F, U+0080 to U+009F); and a `timeout` that is not an integer of at least 0. The
// messages name the server and the member, never a value, and never a refused key past its first four allowed characters:
// a refused key is named by its 1-based position in the map, by the first four characters of its longest leading run of
// characters the rule allows (the RFC 7230 token characters of a header, the characters `ENV_KEY` allows of an env) and
// by its length in characters, or by its position alone when that run is empty. Names and keys are escaped by
// `escapeBidi` (`escapeControl`, then the R44 bidirectional controls).
// This module imports nothing from org-mcp-claude-argv.ts.

import { escapeControl, isC1Code, isControlCode } from "../escape-control.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";

/** An environment variable name: no empty key, no '=' and no leading '-' that `claude mcp add -e` could misread. */
export const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An HTTP header name, a token of RFC 7230: no colon, space or control character that `claude mcp add --header` could split. */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** The leading part of an env key of `[A-Za-z0-9_]`, the characters `ENV_KEY` allows. */
const ENV_KEY_PREFIX = /^[A-Za-z0-9_]*/;
/** The leading part of a header name that `HEADER_NAME` allows: its leading RFC 7230 token characters. */
const HEADER_NAME_PREFIX = /^[!#$%&'*+.^_`|~0-9A-Za-z-]*/;

/** The transport as `orgMcpToNative` reads it: absent, null or false is stdio, any other value is remote. */
export function transportOf(entry: ReadonlyMap<string, JsonValue>): JsonValue {
  const declared = entry.get("transport");
  return declared === undefined || declared === null || declared === false ? "stdio" : declared;
}

/** A value that holds a character R39 refuses: U+0000 to U+001F, U+007F or U+0080 to U+009F. */
function holdsControl(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return isControlCode(code) || isC1Code(code);
  });
}

/**
 * `escapeControl`, and each bidirectional control (U+202A to U+202E, U+2066 to U+2069) as `\u` and four lower-case hex
 * digits (spec 0315 R44). Written as code-point ranges, so that no bidirectional character sits in the source.
 */
export function escapeBidi(text: string): string {
  let out = "";
  for (const char of escapeControl(text)) {
    const code = char.codePointAt(0) ?? 0;
    const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
    out += bidi ? `\\u${code.toString(16)}` : char;
  }
  return out;
}

/** The mark that a shown part of a refused key is cut short (U+2026). */
const ELLIPSIS = String.fromCodePoint(0x2026);

/**
 * How a message names a refused key of an `env` or a `headers` map (spec 0315 delta-09 R41): the key's 1-based position
 * in the map, then, when the longest leading part of the key that the key rule allows is not empty, its first four
 * characters, escaped, in quotes and followed by the mark of truncation, then the key's length in characters, as in
 * `#2 ('sk-S' and the mark, 14 characters)`. Nothing past those four characters is named: a separator (':' or '=') or
 * a secret typed into the wrong place lies there.
 */
function refusedKeyName(key: string, prefix: RegExp, position: number): string {
  const part = key.match(prefix)?.[0] ?? "";
  if (part === "") return `#${position}`;
  const length = [...key].length;
  return `#${position} ('${escapeBidi(part.slice(0, 4))}${ELLIPSIS}', ${length} characters)`;
}

/**
 * The entries of an `env` or a `headers` map (spec 0315 R39, R41): a key that `keyRule` accepts, and a value that is
 * null or a string without a control character. The messages name the member, a refused key as `refusedKeyName` names
 * it, and never the value.
 */
function checkPairs(
  shown: string,
  what: "env" | "headers",
  pairs: ReadonlyMap<string, JsonValue>,
  keyRule: RegExp,
  keyPrefix: RegExp,
): void {
  const member = `mcpServers.${shown}.${what}`;
  for (const [index, [key, value]] of [...pairs].entries()) {
    if (!keyRule.test(key))
      throw new ExtError(
        `${member} key ${refusedKeyName(key, keyPrefix, index + 1)} must match ${keyRule.source}`,
      );
    if (value === null) continue;
    if (typeof value !== "string")
      throw new ExtError(`${member}.${escapeBidi(key)} is not a string or null`);
    if (holdsControl(value))
      throw new ExtError(`${member}.${escapeBidi(key)} holds a control character`);
  }
}

/** A member that is absent, null or false is not declared, as `addIfTruthy` reads it; any other value is the member. */
function declaredMember(map: ReadonlyMap<string, JsonValue>, key: string): JsonValue | undefined {
  const value = map.get(key);
  return value === null || value === false ? undefined : value;
}

/**
 * Refuse a member that a CLI would misread (spec 0315 R39 to R41), for the transport the declaration names: a stdio
 * server's `cwd` (a string), `args` (an array of strings) and `env` (an object of `ENV_KEY` keys with string or null
 * values); a remote server's `headers` (the same, with `HEADER_NAME` keys); and, for either, `timeout` (a JSON integer
 * at least 0). A member of the other transport is not checked, since R34 drops it. An entry that is not an object is
 * left to the translator. The message names the server and the member, never a value. Throws `ExtError`, with the
 * name escaped.
 */
export function checkOrgMcpMembers(name: string, entry: JsonValue): void {
  if (!(entry instanceof Map)) return;
  const shown = escapeBidi(name);
  const at = (member: string): string => `mcpServers.${shown}.${member}`;
  if (transportOf(entry) === "stdio") {
    const cwd = declaredMember(entry, "cwd");
    if (cwd !== undefined && typeof cwd !== "string")
      throw new ExtError(`${at("cwd")} is not a string`);
    const args = declaredMember(entry, "args");
    if (args !== undefined) {
      if (!Array.isArray(args)) throw new ExtError(`${at("args")} is not an array`);
      for (const [index, arg] of args.entries())
        if (typeof arg !== "string") throw new ExtError(`${at(`args[${index}]`)} is not a string`);
    }
    const env = declaredMember(entry, "env");
    if (env !== undefined) {
      if (!(env instanceof Map)) throw new ExtError(`${at("env")} is not an object`);
      checkPairs(shown, "env", env, ENV_KEY, ENV_KEY_PREFIX);
    }
  } else {
    const headers = declaredMember(entry, "headers");
    if (headers !== undefined) {
      if (!(headers instanceof Map)) throw new ExtError(`${at("headers")} is not an object`);
      checkPairs(shown, "headers", headers, HEADER_NAME, HEADER_NAME_PREFIX);
    }
  }
  const timeout = declaredMember(entry, "timeout");
  if (
    timeout !== undefined &&
    !(typeof timeout === "number" && Number.isInteger(timeout) && timeout >= 0)
  )
    throw new ExtError(`${at("timeout")} is not an integer of at least 0`);
}
