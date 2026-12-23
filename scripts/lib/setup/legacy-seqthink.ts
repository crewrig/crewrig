// legacy-seqthink.ts — removal of the `sequentialthinking` MCP entry that earlier CrewRig setups wrote
// (issue #2551). CrewRig no longer registers the server. Each setup run deletes an entry only when it
// is exactly a shape CrewRig shipped; any other entry is the operator's and stays byte for byte.
//
// The recognised argv (the `command` followed by `args`), with NPX `npx` or `npx.cmd` and PKG the
// server package:
//   - F2, shell wrapper (releases before the Node wrapper): `bash <abs>/scripts/lib/tls-exec.sh NPX -y PKG`;
//   - F3, Node wrapper (the current form): `node <abs>/scripts/tls-exec.ts NPX -y PKG`, or on win32
//     `node <abs>\.crewrig\tls-exec.ts NPX -y PKG`.
// The direct form `NPX -y PKG` is never removed: it is the server's public install command, so an
// entry in that form may be the operator's own. The keys must also be the ones the CLI's writer
// produces (mempalace-stdio.ts, `entryOf`): Claude `{type: "stdio"?, command, args, env: {}?}`,
// Copilot `{type: "stdio", command, args}`, Gemini and Antigravity `{command, args}`.
//
// Delete this module, its four call sites and its tests once the oldest CrewRig release still supported as an upgrade source no longer registers `sequentialthinking`, which every release before this change did.
//
// The recogniser and the document filter are pure; only `removeClaudeSeqthink` spawns, and it only
// reads `~/.claude.json`. The module imports no setup writer (the issue #2347 scan).

import fs from "node:fs";
import path from "node:path";

import { parseJson } from "../extension/json-ordered.ts";
import type { JsonValue } from "../extension/types.ts";
import { endsWithRelative, isLegacyWrapperPath } from "../tls-exec/legacy.ts";
import type { Cli, Io, Spawner } from "./context.ts";

/** A captured set of servers and the backup that holds the file (the shape `backupAndCapture` returns). */
export interface SeqthinkCapture {
  readonly servers: JsonValue;
  /** The backup path; "" when the file did not exist. */
  readonly backup: string;
}

/** The server name the removed registration carries. */
export const SEQTHINK_NAME = "sequentialthinking";
/** The package the removed server launched. */
export const SEQTHINK_PACKAGE = "@modelcontextprotocol/server-sequential-thinking";

const NPX: readonly string[] = ["npx", "npx.cmd"];
/** The Node wrapper's path tails: the checkout's copy (POSIX) and the profile's copy (win32). */
const NODE_WRAPPER_TAILS: readonly string[] = ["scripts/tls-exec.ts", ".crewrig/tls-exec.ts"];

/** The keys of the stored entry, the optional ones included, for one CLI. */
function hasShippedFields(cli: Cli, entry: Map<string, JsonValue>): boolean {
  const allowed = ["command", "args"];
  if (cli === "claude" || cli === "copilot") allowed.push("type");
  if (cli === "claude") allowed.push("env");
  if ([...entry.keys()].some((key) => !allowed.includes(key))) return false;

  const type = entry.get("type");
  if (cli === "copilot" && type !== "stdio") return false;
  if (cli === "claude" && type !== undefined && type !== "stdio") return false;
  const env = entry.get("env");
  if (cli === "claude" && env !== undefined && !(env instanceof Map && env.size === 0))
    return false;
  return true;
}

/** True for the F2 or F3 argv of a shipped entry. */
function isShippedArgv(argv: readonly string[]): boolean {
  if (argv.length !== 5) return false;
  const [command, wrapper, npx, flag, pkg] = argv;
  if (command === undefined || wrapper === undefined || npx === undefined) return false;
  if (!NPX.includes(npx) || flag !== "-y" || pkg !== SEQTHINK_PACKAGE) return false;
  if (command === "bash") return isLegacyWrapperPath(wrapper);
  return command === "node" && NODE_WRAPPER_TAILS.some((tail) => endsWithRelative(wrapper, tail));
}

/**
 * True when `entry` is exactly a `sequentialthinking` registration that a CrewRig setup of an
 * earlier release wrote for `cli`: the whole object, its key set and its argv (F2 or F3).
 */
export function isCrewrigSeqthinkEntry(cli: Cli, entry: JsonValue | undefined): boolean {
  if (!(entry instanceof Map) || !hasShippedFields(cli, entry)) return false;
  const command = entry.get("command");
  const args = entry.get("args");
  if (typeof command !== "string" || !Array.isArray(args)) return false;
  if (!args.every((word) => typeof word === "string")) return false;
  return isShippedArgv([command, ...args]);
}

/** The line that names a removed entry and the backup that holds it (`(none)` when there is none). */
export function removedSeqthinkLine(backup: string): string {
  return `  ${SEQTHINK_NAME}: removed the entry an earlier CrewRig setup wrote (backup: ${backup || "(none)"})`;
}

/** The user-scope `mcpServers` of `~/.claude.json`; an empty map when the file is absent or unreadable. */
function userServersOf(file: string): Map<string, JsonValue> {
  try {
    const doc = parseJson(fs.readFileSync(file, "utf8"), file);
    const servers = doc instanceof Map ? doc.get("mcpServers") : undefined;
    return servers instanceof Map ? servers : new Map<string, JsonValue>();
  } catch {
    return new Map<string, JsonValue>();
  }
}

/**
 * Claude Code: removes the user-scope entry through `claude mcp remove`, when `~/.claude.json` holds
 * a shipped one. A failed removal prints the manual command and the run goes on.
 */
export function removeClaudeSeqthink(
  ctx: { readonly home: string; readonly io: Pick<Io, "out"> },
  spawn: Spawner,
  backup: string,
): void {
  const entry = userServersOf(path.join(ctx.home, ".claude.json")).get(SEQTHINK_NAME);
  if (!isCrewrigSeqthinkEntry("claude", entry)) return;
  const status = spawn(["claude", "mcp", "remove", "--scope", "user", SEQTHINK_NAME]).status;
  if (status === 0) {
    ctx.io.out(removedSeqthinkLine(backup));
    return;
  }
  ctx.io.out(
    `  ${SEQTHINK_NAME}: FAILED to remove the entry an earlier CrewRig setup wrote — run manually: claude mcp remove --scope user ${SEQTHINK_NAME}`,
  );
}

/**
 * Copilot and Antigravity: the capture of the operator's servers without the shipped entry, so that
 * the fold back (`mergePreexistingMcpServers`) does not restore it. Returns `captured` itself when
 * there is nothing to remove.
 */
export function dropCrewrigSeqthink(
  io: Pick<Io, "out">,
  cli: Cli,
  captured: SeqthinkCapture,
): SeqthinkCapture {
  const servers = captured.servers;
  if (!(servers instanceof Map) || !isCrewrigSeqthinkEntry(cli, servers.get(SEQTHINK_NAME))) {
    return captured;
  }
  const kept = new Map(servers);
  kept.delete(SEQTHINK_NAME);
  io.out(removedSeqthinkLine(captured.backup));
  return { servers: kept, backup: captured.backup };
}

/**
 * Gemini: removes the shipped entry from the operator's settings document, in place, before the
 * merge. Returns the line to print, or `undefined` when the document holds nothing to remove.
 */
export function dropGeminiSeqthink(
  document: Map<string, JsonValue>,
  backup: string,
): string | undefined {
  const servers = document.get("mcpServers");
  if (!(servers instanceof Map) || !isCrewrigSeqthinkEntry("gemini", servers.get(SEQTHINK_NAME))) {
    return undefined;
  }
  servers.delete(SEQTHINK_NAME);
  return removedSeqthinkLine(backup);
}
