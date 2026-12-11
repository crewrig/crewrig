// org-mcp-members.ts — the members of an organisation MCP declaration that a CLI would misread (spec 0315 R39 to R41),
// split from org-mcp-claude-argv.ts, which re-exports `checkOrgMcpMembers`. For the transport the declaration names, the
// check refuses a `cwd` that is not a string; an `args` that is not an array of strings; an `env` or `headers` key that
// does not match `ENV_KEY` or `HEADER_NAME`, a value that is neither a string nor null, or a value that holds a control
// character (U+0000 to U+001F, U+007F, U+0080 to U+009F); and a `timeout` that is not an integer of at least 0. The
// messages name the server and the member, never a value. This module imports nothing from org-mcp-claude-argv.ts.

import { escapeControl, isC1Code, isControlCode } from "../escape-control.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";

/** An environment variable name: no empty key, no '=' and no leading '-' that `claude mcp add -e` could misread. */
export const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An HTTP header name, a token of RFC 7230: no colon, space or control character that `claude mcp add --header` could split. */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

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
 * The entries of an `env` or a `headers` map (spec 0315 R39, R41): a key that `keyRule` accepts, and a value that is
 * null or a string without a control character. The messages name the member and never the value.
 */
function checkPairs(
  shown: string,
  what: "env" | "headers",
  pairs: ReadonlyMap<string, JsonValue>,
  keyRule: RegExp,
): void {
  const member = `mcpServers.${shown}.${what}`;
  for (const [key, value] of pairs) {
    if (!keyRule.test(key))
      throw new ExtError(`${member} key '${escapeControl(key)}' must match ${keyRule.source}`);
    if (value === null) continue;
    if (typeof value !== "string")
      throw new ExtError(`${member}.${escapeControl(key)} is not a string or null`);
    if (holdsControl(value))
      throw new ExtError(`${member}.${escapeControl(key)} holds a control character`);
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
  const shown = escapeControl(name);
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
      checkPairs(shown, "env", env, ENV_KEY);
    }
  } else {
    const headers = declaredMember(entry, "headers");
    if (headers !== undefined) {
      if (!(headers instanceof Map)) throw new ExtError(`${at("headers")} is not an object`);
      checkPairs(shown, "headers", headers, HEADER_NAME);
    }
  }
  const timeout = declaredMember(entry, "timeout");
  if (
    timeout !== undefined &&
    !(typeof timeout === "number" && Number.isInteger(timeout) && timeout >= 0)
  )
    throw new ExtError(`${at("timeout")} is not an integer of at least 0`);
}
