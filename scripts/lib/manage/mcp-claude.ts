// mcp-claude.ts — the Claude Code MCP registration of manage-claude-component (spec 0255
// R8, R24, plan step 9).
//
// Twins `register_mcp_server`: `claude mcp list`, then `claude mcp add --scope user <name> --
// <command> <args...>`, with the same lines on the same stream and the same statuses. The
// only program spawned is `claude`, with an argument array and no shell. It is found with
// the repository's existing lookups (`findOnPath`, and `planWindowsLaunch` on Windows, which
// also refuses a `.cmd` whose arguments cmd.exe would read as syntax). `jq` is no longer
// needed, so its diagnostic is gone (R22(a)).
//
// Listed deviations: an entry name is matched literally against the `list` output (the
// shell used it as an extended regular expression); a declaration that is not JSON throws
// an `ExtError` where `jq` printed its own error; a name that `checkOrgMcpServer` refuses is
// skipped with status 1 before any spawn, every name is printed escaped, and the FAILED line
// names the declaration file instead of echoing its command and arguments (PR #2261, S2, S6, S7); a
// framework-reserved name (`MCP_RESERVED_NAMES`) is skipped with `reservedOrgWarning` and status 1
// before any spawn (#2270); a declaration with no endpoint, or a member a CLI would misread (spec 0315 R39 to R41), is
// refused with one `Error:` line on standard error and status 1 before any spawn, and the argv is the one of the fold
// (spec 0315 R33, R35, R37), so the args are no longer split on their newlines.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { parseJson } from "../extension/json-ordered.ts";
import { ExtError } from "../extension/types.ts";
import type { Env, Io } from "../extension/types.ts";
import { escapeControl } from "../escape-control.ts";
import { findOnPath } from "../mempalace-python.ts";
import { MCP_RESERVED_NAMES, reservedOrgWarning } from "../org-mcp.ts";
import {
  checkOrgMcpEndpoint,
  checkOrgMcpMembers,
  checkOrgMcpServer,
  droppedOrgMcpMembers,
  droppedOrgMcpWarning,
  orgMcpClaudeArgv,
} from "../setup/org-mcp-claude-argv.ts";
import { escapeBidi } from "../setup/org-mcp-members.ts";
import {
  defaultIsFile,
  planWindowsLaunch,
  resolveOnPath,
} from "../worktree-claim/launch-windows.ts";

export interface SpawnResult {
  readonly status: number | null;
  readonly stdout: string;
}

/** Runs a program with an argument array; standard error is discarded, standard output captured. */
export type SpawnFn = (
  file: string,
  args: readonly string[],
  options: { readonly env: Env; readonly verbatim: boolean },
) => SpawnResult;

export interface ClaudeMcpCtx {
  readonly env: Env;
  readonly platform: NodeJS.Platform;
  readonly spawn: SpawnFn;
  /** Windows lookup only: true when the path names an existing regular file. */
  readonly isFile?: (candidate: string) => boolean;
}

/** `status` is the function's return status; `abort` is the shell's `exit 1` (stop the script). */
export interface McpOutcome {
  readonly status: number;
  readonly abort: boolean;
}

export const defaultSpawn: SpawnFn = (file, args, options) => {
  const result = spawnSync(file, [...args], {
    env: options.env as NodeJS.ProcessEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
    windowsVerbatimArguments: options.verbatim,
  });
  return { status: result.status, stdout: typeof result.stdout === "string" ? result.stdout : "" };
};

/** `command -v claude`: the file to start, or `undefined` when `claude` is not on PATH. */
function locateClaude(ctx: ClaudeMcpCtx): string | undefined {
  if (ctx.platform !== "win32") return findOnPath("claude", ctx.env, undefined);
  return resolveOnPath("claude", {
    platform: ctx.platform,
    env: ctx.env,
    isFile: ctx.isFile ?? defaultIsFile,
  });
}

function runClaude(ctx: ClaudeMcpCtx, located: string, args: readonly string[]): SpawnResult {
  if (ctx.platform !== "win32") {
    return ctx.spawn(located, args, { env: ctx.env, verbatim: false });
  }
  const isFile = ctx.isFile ?? defaultIsFile;
  // "claude" holds no separator, so the toplevel that anchors a relative path is never used.
  // A remote header or an env value holds a space (`Authorization: Bearer x`): a `.cmd` shim takes it quoted, and
  // cmd.exe operators are still refused by the planner.
  const plan = planWindowsLaunch(["claude", ...args], {
    platform: ctx.platform,
    env: ctx.env,
    isFile,
    toplevel: "",
    allowSpaces: true,
  });
  if (plan.kind !== "spawn") return { status: null, stdout: "" };
  return ctx.spawn(plan.file, plan.args, { env: ctx.env, verbatim: plan.verbatim });
}

/**
 * Register one `*.json` MCP declaration with Claude Code, printing the shell's lines. `source`, when set, is the
 * declaration's path in the organization directory: a member outside the vocabulary is then named once (spec 0315 R34).
 */
export function registerClaudeMcp(
  jsonFile: string,
  ctx: ClaudeMcpCtx,
  io: Io,
  source?: string,
): McpOutcome {
  const located = locateClaude(ctx);
  if (located === undefined) {
    io.out("Error: 'claude' CLI required to register MCP servers.");
    return { status: 1, abort: true };
  }
  const name = path.basename(jsonFile, ".json");
  // The name and the file are the organization's: printed escaped (spec 0250 R35).
  const shown = escapeBidi(name);
  // A name that is not a server name would reach `claude mcp add` as an option (`--scope=project`): refused before
  // any spawn (spec 0315 R19, security pass S2 of PR #2261).
  try {
    checkOrgMcpServer(name, null);
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    io.out(`  ${shown}: not a server name, skipping (${error.message})`);
    return { status: 1, abort: false };
  }
  // A reserved name is a literal, so printing it unescaped is the same as `shown`.
  if (MCP_RESERVED_NAMES.includes(name)) {
    io.out(reservedOrgWarning(name));
    return { status: 1, abort: false };
  }
  const declaration = parseJson(fs.readFileSync(jsonFile, "utf8"), jsonFile);
  try {
    checkOrgMcpEndpoint(name, declaration);
    checkOrgMcpMembers(name, declaration);
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    io.err(escapeBidi(`Error: ${jsonFile}: ${error.message}`));
    return { status: 1, abort: false };
  }
  if (source !== undefined) {
    const dropped = droppedOrgMcpMembers(declaration);
    if (dropped.length > 0) io.out(droppedOrgMcpWarning(source, name, dropped, declaration));
  }
  const listed = runClaude(ctx, located, ["mcp", "list"]).stdout.split("\n");
  if (
    listed.some((line) => line.startsWith(`${name}:`) && /^\s/.test(line.slice(name.length + 1)))
  ) {
    io.out(`  ${shown}: already registered, skipping`);
    return { status: 0, abort: false };
  }

  // One argv builder for fork mode, a two-root setup and the fold: the whole neutral declaration, stdio or remote
  // (spec 0315 R33). A value that is not a string is refused before any spawn; its text is never printed (spec 0250 R35).
  let argv: string[];
  try {
    argv = orgMcpClaudeArgv(name, declaration);
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    io.out(`  ${shown}: invalid declaration, skipping (${escapeControl(error.message)})`);
    return { status: 1, abort: false };
  }
  const added = runClaude(ctx, located, ["mcp", "add", ...argv]);
  if (added.status === 0) {
    io.out(`  ${shown}: registered (scope=user)`);
    return { status: 0, abort: false };
  }
  // The command and its arguments may carry a secret: the line names the server and its declaration file only.
  io.out(
    `  ${shown}: FAILED — claude mcp add did not register the declaration ${escapeControl(jsonFile)}`,
  );
  return { status: 1, abort: false };
}
