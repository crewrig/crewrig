// plugin-common.ts — the steps the three plugin installers share (spec 0255 R10): the binary
// requirement, the usage line, the tier lookup and the in-process build. Twins of the common
// head of scripts/install-{claude,copilot}-plugin.sh and install-antigravity-extension.ts, in
// the shell's order: the binary check comes first, then the usage line, then the lookup.
// Messages keep the shell's stream: the diagnostics go to standard output (`echo`), the usage
// line to standard error; the `jq` prerequisite is gone (spec 0255 R22(a)).

import fs from "node:fs";
import path from "node:path";

import { TIERS } from "../extension/resolve.ts";
import { pluginMain } from "../extension/plugin-main.ts";
import type { PluginTarget } from "../extension/types.ts";
import { buildInput, type PluginCtx } from "./plugin-ctx.ts";
import { onPath } from "./spawn.ts";

export interface Prepared {
  readonly name: string;
  /** `extensions/<tier>/<name>`. */
  readonly extDir: string;
}

/**
 * The optional inputs the install flow passes to the plugin installers (spec 0321 R11). An absent
 * input keeps the fork mode's value, so a call with none of them is the task form's call.
 */
export interface PluginInputs {
  /** Directory of the tiers, `<treeDir>/<tier>/<name>`; default `<repo>/extensions`. */
  readonly treeDir?: string;
  /** Parent of the render, `<renderRoot>/<name>` (Copilot CLI, Antigravity CLI); default `<repo>/dist-*`. */
  readonly renderRoot?: string;
  /** Claude Code: the marketplace home, which holds the render; default `<config>/local-marketplace`. */
  readonly marketHome?: string;
  /** Claude Code: the marketplace name; default `<repo folder>-local`. */
  readonly marketName?: string;
  /**
   * Copilot CLI and Antigravity CLI: the render path may hold a space (a home such as `C:\Users\John Doe`) through a
   * Windows `.cmd` shim. Default false, which keeps the fork mode's refusal (spec 0321 R11, bug #2380).
   */
  readonly allowSpaces?: boolean;
}

export interface PluginScript {
  /** The shell script's name as typed, with its `.sh` suffix (usage-text decision, R22(i)). */
  readonly script: string;
  /** The CLI that installs the plugin: `claude`, `copilot` or `agy`. */
  readonly binary: string;
  /** The line printed when the binary is absent. */
  readonly missing: string;
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * `extensions/<tier>/<name>` searched through every tier: one match, else the shell's message.
 * Unlike `resolveExtensionDir`, a directory argument is never taken as a path.
 */
export function findInTiers(
  repoDir: string,
  name: string,
  treeDir: string = `${repoDir}/extensions`,
): { readonly dir: string } | { readonly message: string } {
  let found = "";
  for (const tier of TIERS) {
    const candidate = `${treeDir}/${tier}/${name}`;
    if (!isDir(candidate)) continue;
    if (found !== "")
      return {
        message: `Error: extension '${name}' exists in multiple tiers; names must be unique.`,
      };
    found = candidate;
  }
  if (found === "") return { message: `Error: Extension '${name}' not found in extensions/` };
  return { dir: found };
}

/**
 * Binary check, usage line, tier lookup (in `treeDir` when given); `null` after the message has
 * been printed (status 1).
 */
export function prepare(ctx: PluginCtx, spec: PluginScript, treeDir?: string): Prepared | null {
  if (!onPath(ctx, spec.binary)) {
    ctx.io.out(spec.missing);
    return null;
  }
  const name = ctx.argv[0];
  if (name === undefined || name === "") {
    ctx.io.err(`Usage: ${spec.script} <extension-name>`);
    return null;
  }
  const found = findInTiers(ctx.repoDir, name, treeDir);
  if ("message" in found) {
    ctx.io.out(found.message);
    return null;
  }
  return { name, extDir: found.dir };
}

/** Build the plugin in process (`pluginMain`, spec 0254) and return its exit status. */
export function buildPlugin(
  ctx: PluginCtx,
  target: PluginTarget,
  extDir: string,
  outDir: string,
): Promise<number> {
  return pluginMain(target, buildInput(ctx, [extDir, outDir]));
}

/** `<repo>/<dist>/<name>`, or `<renderRoot>/<name>` when the install flow gives a render root. */
export function distDir(ctx: PluginCtx, dist: string, name: string, renderRoot?: string): string {
  return path.join(renderRoot ?? path.join(ctx.repoDir, dist), name);
}
