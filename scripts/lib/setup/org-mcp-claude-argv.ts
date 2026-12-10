// org-mcp-claude-argv.ts — the `claude mcp add` argv of the organisation MCP declaration (spec 0091, the shell's
// `org_mcp_to_claude_argv` of retired scripts/lib/common.sh), split from org-mcp-fold.ts, which re-exports it. The
// server name is placed where `claude mcp add` reads an option or a name, so `checkOrgMcpServer` refuses a name, a
// transport or a url that it would read as an option (spec 0315 R21); `maskedClaudeArgv` prints a re-run hint without
// the env and header values and with control characters escaped (spec 0250 R35).

import { escapeControl } from "../escape-control.ts";
import { writeJsonCompact } from "../extension/json-write.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";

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

/** An environment variable name: no empty key, no '=' and no leading '-' that `claude mcp add -e` could misread. */
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The text of `.key + "=" + .value`: null adds nothing, another non-string is a `jq` error. */
function joined(name: string, key: string, value: JsonValue, what: string): string {
  if (what === "env" && !ENV_KEY.test(key))
    throw new ExtError(
      `mcpServers.${name}.env key '${escapeControl(key)}' must match ${ENV_KEY.source}`,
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
