// org-mcp-claude-argv.ts — the `claude mcp add` argv of the organisation MCP declaration (spec 0091, the shell's
// `org_mcp_to_claude_argv` of retired scripts/lib/common.sh), split from org-mcp-fold.ts, which re-exports it. The
// server name is placed where `claude mcp add` reads an option or a name, so `checkOrgMcpServer` refuses a name, a
// transport or a url that it would read as an option (spec 0315 R21); `maskedClaudeArgv` prints a re-run hint without
// the env and header values and with control characters escaped (spec 0250 R35). `checkOrgMcpEndpoint` (a server with no
// endpoint) and `droppedOrgMcpMembers` and `droppedOrgMcpWarning` (a member outside the vocabulary) are the shape gate
// that every channel shares (spec 0315 R34, R35). `checkOrgMcpMembers`, which org-mcp-members.ts holds and this file
// re-exports, refuses a member a CLI would misread: a control character in a `headers` or `env` value, a member of the
// wrong type, a key outside its rule (spec 0315 R39 to R41). `droppedOrgMcpWarning` also escapes the bidirectional
// controls of its line (R44).

import { escapeControl } from "../escape-control.ts";
import { writeJsonCompact } from "../extension/json-write.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";
import { REMOTE_KEYS, STDIO_KEYS } from "../extension/validate-mcp.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import { ENV_KEY, HEADER_NAME, checkOrgMcpMembers, transportOf } from "./org-mcp-members.ts";

export { checkOrgMcpMembers } from "./org-mcp-members.ts";

type Servers = Map<string, JsonValue>;

/** The shell's `keys[]`: names in code-point order. */
export function sortedKeys(map: ReadonlyMap<string, JsonValue>): string[] {
  const cmp = (a: string, b: string): number => {
    const x = Array.from(a);
    const y = Array.from(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const d = (x[i]?.codePointAt(0) ?? 0) - (y[i]?.codePointAt(0) ?? 0);
      if (d !== 0) return d;
    }
    return x.length - y.length;
  };
  return [...map.keys()].sort(cmp);
}

/** `jq -r` of one array element: a string verbatim, null as `null`, anything else as its JSON text. */
function token(value: JsonValue | undefined): string {
  if (typeof value === "string") return value;
  return value === undefined ? "null" : writeJsonCompact(value);
}

/** The text of `.key + "=" + .value`: null adds nothing, another non-string is a `jq` error. */
function joined(name: string, key: string, value: JsonValue, what: string): string {
  if (what === "env" && !ENV_KEY.test(key))
    throw new ExtError(
      `mcpServers.${name}.env key '${escapeControl(key)}' must match ${ENV_KEY.source}`,
    );
  if (what === "headers" && !HEADER_NAME.test(key))
    throw new ExtError(
      `mcpServers.${name}.headers key '${escapeControl(key)}' must match ${HEADER_NAME.source}`,
    );
  if (value === null) return key;
  if (typeof value !== "string")
    throw new ExtError(`mcpServers.${name}.${what}.${key} is not a string`);
  return `${key}${what === "env" ? "=" : ": "}${value}`;
}

function objectMember(name: string, entry: Servers, key: string): Servers {
  const value = entry.get(key);
  if (value === undefined || value === null || value === false) return new Map();
  if (!(value instanceof Map)) throw new ExtError(`mcpServers.${name}.${key} is not an object`);
  return value;
}

/** A server name `claude mcp add` can only read as a name: never an option, a path or a control character. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const TRANSPORTS: readonly JsonValue[] = ["stdio", "http", "sse"];

/**
 * Refuse a server that `claude mcp add` would read as something else than a server (spec 0091 R10, spec 0315 R21):
 * a name that is not `SERVER_NAME` (a key such as `--scope=user` is taken as an option, which bypasses the reserved
 * names and moves the registration out of the user scope), a transport other than `stdio`, `http` and `sse`, or a
 * url that starts with `-`. Throws `ExtError`, with the name escaped.
 */
export function checkOrgMcpServer(name: string, entry: JsonValue): void {
  const shown = escapeControl(name);
  if (!SERVER_NAME.test(name))
    throw new ExtError(
      `mcpServers.${shown}: the server name must match ${SERVER_NAME.source} (letters, digits, '_', '.' and '-', not first)`,
    );
  if (!(entry instanceof Map)) return;
  const transport = entry.get("transport");
  if (
    transport !== undefined &&
    transport !== null &&
    transport !== false &&
    !TRANSPORTS.includes(transport)
  )
    throw new ExtError(`mcpServers.${shown}.transport must be one of stdio, http, sse`);
  const url = entry.get("url");
  if (typeof url === "string" && url.startsWith("-"))
    throw new ExtError(`mcpServers.${shown}.url must not start with '-'`);
}

/**
 * The neutral replacement of a native remote shape the declaration holds (spec 0315 R33): `httpUrl` or `serverUrl`,
 * `type` `http` or `sse`, or `url` without `transport`. Undefined for any other declaration.
 */
function nativeHint(entry: ReadonlyMap<string, JsonValue>): string | undefined {
  for (const key of ["httpUrl", "serverUrl"])
    if (entry.has(key)) return `"${key}" is a native key: use "transport": "http" and "url"`;
  const declared = entry.get("transport");
  if (declared !== undefined && declared !== null && declared !== false) return undefined;
  const type = entry.get("type");
  if (type === "http" || type === "sse")
    return `"type": "${type}" is a native key: use "transport": "${type}" and "url"`;
  if (entry.has("url"))
    return `"url" without "transport": use "transport": "http" or "sse" with "url"`;
  return undefined;
}

/**
 * The members of a declaration that the vocabulary of its transport does not define (R21, spec 0315 R34), in
 * code-point order. Only the names are returned, never a value; a value that is not an object has none.
 */
export function droppedOrgMcpMembers(entry: JsonValue): string[] {
  if (!(entry instanceof Map)) return [];
  const vocabulary = transportOf(entry) === "stdio" ? STDIO_KEYS : REMOTE_KEYS;
  return sortedKeys(entry).filter((key) => !vocabulary.includes(key));
}

/**
 * Refuse a server with no endpoint (spec 0315 R35): a stdio server needs a non-empty string `command`, and any other
 * transport, which the translator reads as remote, a non-empty string `url`. A null entry is an empty stdio server, so
 * it is refused. An entry that is not an object is left to the translator. The message names the neutral replacement
 * of a native remote key the entry holds. Throws `ExtError`, with the name escaped.
 */
export function checkOrgMcpEndpoint(name: string, entry: JsonValue): void {
  if (entry !== null && !(entry instanceof Map)) return;
  const server = entry ?? new Map<string, JsonValue>();
  const stdio = transportOf(server) === "stdio";
  const value = server.get(stdio ? "command" : "url");
  if (typeof value === "string" && value !== "") return;
  const reason = stdio
    ? 'a stdio server needs a non-empty string "command"'
    : 'a remote server needs a non-empty string "url"';
  const hint = nativeHint(server);
  throw new ExtError(
    `mcpServers.${escapeControl(name)}: ${reason}${hint === undefined ? "" : `; ${hint}`}`,
  );
}

/**
 * `escapeControl`, and each bidirectional control (U+202A to U+202E, U+2066 to U+2069) as `\u` and four lower-case hex
 * digits (spec 0315 R44). Written as code-point ranges, so that no bidirectional character sits in the source.
 */
function escapeBidi(text: string): string {
  let out = "";
  for (const char of escapeControl(text)) {
    const code = char.codePointAt(0) ?? 0;
    const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
    out += bidi ? `\\u${code.toString(16)}` : char;
  }
  return out;
}

/**
 * The R34 warning of a declaration that holds members outside its vocabulary: one line that starts with `WARNING:`,
 * naming the source (the declaration's path, or `mcp-servers.org.json`), the server and the member names, never their
 * values, with the neutral replacement of a native key the entry holds. Control characters are escaped, and so are the
 * bidirectional controls (spec 0315 R44), which would reorder the line on a terminal.
 */
export function droppedOrgMcpWarning(
  source: string,
  name: string,
  members: readonly string[],
  entry: JsonValue,
): string {
  const names = members.map((member) => escapeBidi(member)).join(", ");
  const hint = entry instanceof Map ? nativeHint(entry) : undefined;
  return `WARNING: ${escapeBidi(source)}: MCP server '${escapeBidi(name)}': members outside the MCP vocabulary not written: ${names}.${hint === undefined ? "" : ` ${hint}.`}`;
}

/**
 * The `claude mcp add` argv of a re-run hint, safe to print: the value of each `-e K=V` and `--header "K: V"` is
 * masked (`K=****`, `K: ****`), since it may hold a secret, and control characters are escaped.
 */
export function maskedClaudeArgv(argv: readonly string[]): string {
  const shown = argv.map((tokenText, i) => {
    const option = argv[i - 1];
    if (option === "-e") return tokenText.replace(/=.*$/s, "=****");
    if (option === "--header") return tokenText.replace(/:.*$/s, ": ****");
    return tokenText;
  });
  return escapeControl(shown.join(" "));
}

/**
 * `org_mcp_to_claude_argv`: the tokens that follow `claude mcp add` for the neutral `entry` of
 * server `name` (a null entry reads as an empty stdio server).
 *   stdio    --scope user <name> [-e K=V]... -- <command> <args...>
 * `-e` and `--header` are variadic in `claude mcp add` (Claude Code 2.1.341): after `-e A=1` the next bare token is
 * read as one more env entry, so the name stays before every `-e`, and the url before every `--header`.
 *   http/sse --scope user --transport <t> <name> <url> [--header "K: V"]...
 */
export function orgMcpClaudeArgv(name: string, entry: JsonValue): string[] {
  checkOrgMcpServer(name, entry);
  checkOrgMcpEndpoint(name, entry);
  checkOrgMcpMembers(name, entry);
  const server: Servers = entry === null ? new Map() : entry instanceof Map ? entry : new Map();
  if (entry !== null && !(entry instanceof Map))
    throw new ExtError(`mcpServers.${name} is not an object`);
  const declared = server.get("transport");
  const transport =
    declared === undefined || declared === null || declared === false ? "stdio" : declared;
  if (transport === "stdio") {
    const argv = ["--scope", "user", name];
    for (const [key, value] of objectMember(name, server, "env"))
      argv.push("-e", joined(name, key, value, "env"));
    argv.push("--", token(server.get("command")));
    const args = server.get("args");
    if (args !== undefined && args !== null && args !== false) {
      if (!Array.isArray(args)) throw new ExtError(`mcpServers.${name}.args is not an array`);
      for (const arg of args) argv.push(token(arg));
    }
    return argv;
  }
  const argv = ["--scope", "user", "--transport", token(transport), name, token(server.get("url"))];
  for (const [key, value] of objectMember(name, server, "headers")) {
    argv.push("--header", joined(name, key, value, "headers"));
  }
  return argv;
}

export interface OrgMcpClaudeServer {
  readonly name: string;
  /** A framework-reserved name: not registered (`reservedOrgWarning`); `argv` is empty. */
  readonly reserved: boolean;
  /** The tokens after `claude mcp add`. */
  readonly argv: readonly string[];
}

/** One `claude mcp add` argv per manifest server, in the shell's `keys[]` order. */
export function orgMcpClaudeArgvs(manifest: Servers): OrgMcpClaudeServer[] {
  return sortedKeys(manifest).map((name) => {
    if (MCP_RESERVED_NAMES.includes(name)) return { name, reserved: true, argv: [] };
    return { name, reserved: false, argv: orgMcpClaudeArgv(name, manifest.get(name) ?? null) };
  });
}
