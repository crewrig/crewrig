// extension.ts — install or link extensions into the Gemini home (spec 0255 R9, R13, R18). Twin
// of scripts/install-extension.ts and scripts/link-extensions.ts. One extension: resolve its
// source through the three tiers, render the Gemini tree IN PROCESS (the shell ran
// build-extension.ts with its standard output sent to standard error), then replace
// `<home>/.gemini/extensions/<name>` with a link to, or a copy of, the build directory. With no
// name the loop is one process, so it prints at most one aggregated fallback notice at its end.

import fs from "node:fs";
import path from "node:path";

import { buildMain } from "../extension/build-main.ts";
import { extBuildDir } from "../extension/manifest.ts";
import { TIERS } from "../extension/resolve.ts";
import type { LaunchedDelivery } from "../extension/types.ts";
import { linkOrCopy, placeCopy, summarizeFallbacks } from "../link-or-copy.ts";
import type { LinkOutcome } from "../link-or-copy.ts";
import { geminiHome, tierNames, walkedTiers, wantsOrg } from "./ctx.ts";
import type { InstallCtx } from "./ctx.ts";

export type InstallMode = "install" | "link";

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** The inputs the install flow passes (spec 0321 R11); an absent one keeps the fork mode's value. */
export interface ExtensionInputs {
  /** Directory of the tiers, `<treeDir>/<tier>/<name>`; default `<repo>/extensions`. */
  readonly treeDir?: string;
  /** Root of the render's `build/`, `<buildRoot>/build/extensions/<name>`; default the repository. */
  readonly buildRoot?: string;
  /** The js-yaml namespace the build reads in place of `loadDependency`. */
  readonly yaml?: unknown;
  /** The launched files of an organization extension (spec 0334 R1); absent for `core` and `library`. */
  readonly delivery?: LaunchedDelivery;
}

/** The shell's `resolve_ext_dir`: the tier directory holding `name` under `treeDir`, never a path. */
function resolveSource(ctx: InstallCtx, treeDir: string, name: string): string | undefined {
  const found = TIERS.map((tier) => path.join(treeDir, tier, name)).filter((dir) => isDir(dir));
  if (found.length > 1) {
    ctx.io.err(`Error: extension '${name}' exists in multiple tiers; names must be unique.`);
    return undefined;
  }
  return found[0];
}

/** Run `build-extension --target gemini <arg>` in process, its standard output on standard error. */
async function render(ctx: InstallCtx, arg: string, inputs: ExtensionInputs): Promise<number> {
  try {
    return await buildMain({
      argv: ["--target", "gemini", arg],
      env: ctx.env,
      platform: ctx.platform,
      // Only its parent is used: the sandbox root is derived from it, as the entry does. The launcher's entry file stands for
      // the script: the archive ships it, and a reference to a script it does not ship fails the closure check (spec 0315 R10).
      entryFile: path.join(ctx.repoDir, "scripts", "crewrig-cli.ts"),
      io: { out: ctx.io.err, err: ctx.io.err, errRaw: ctx.io.errRaw },
      yaml: inputs.yaml,
      buildRoot: inputs.buildRoot,
      delivery: inputs.delivery,
    });
  } catch (error) {
    ctx.io.err(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

/** The shell's `do_install`: returns 0 or 1, pushes what it placed on `outcomes`. */
export async function installOne(
  ctx: InstallCtx,
  name: string,
  mode: InstallMode,
  outcomes: LinkOutcome[],
  inputs: ExtensionInputs = {},
): Promise<number> {
  const extensions = path.join(geminiHome(ctx), "extensions");
  fs.mkdirSync(extensions, { recursive: true });
  const tierDir = resolveSource(ctx, inputs.treeDir ?? path.join(ctx.repoDir, "extensions"), name);
  if (tierDir === undefined) {
    ctx.io.err(`Error: extension '${name}' not found.`);
    return 1;
  }
  // The fork mode passes the name, as it always did; the install flow passes the directory it resolved.
  const arg = inputs.treeDir === undefined ? name : tierDir;
  if ((await render(ctx, arg, inputs)) !== 0) {
    ctx.io.err(`Error: rendering extension '${name}' failed.`);
    return 1;
  }
  const source = extBuildDir(inputs.buildRoot ?? ctx.repoDir, name);
  const options = { env: ctx.env, platform: ctx.platform };
  const target = path.join(extensions, name);
  const outcome =
    mode === "link" ? linkOrCopy(source, target, options) : placeCopy(source, target, options);
  outcomes.push(outcome);
  ctx.io.out(`  ${outcome.method === "link" ? "Linked" : "Copied"}: ${name} (build directory)`);
  return 0;
}

/** Every extension of the walked tiers in code-unit order; the first failure ends the loop. */
export async function installAll(
  ctx: InstallCtx,
  mode: InstallMode,
  includeOrg: boolean,
  outcomes: LinkOutcome[],
): Promise<number> {
  for (const tier of walkedTiers(includeOrg)) {
    for (const name of tierNames(ctx.repoDir, tier)) {
      if ((await installOne(ctx, name, mode, outcomes)) !== 0) return 1;
    }
  }
  return 0;
}

async function withNotice(
  ctx: InstallCtx,
  run: (outcomes: LinkOutcome[]) => Promise<number>,
): Promise<number> {
  const outcomes: LinkOutcome[] = [];
  try {
    return await run(outcomes);
  } finally {
    const notice = summarizeFallbacks(outcomes);
    if (notice !== "") ctx.io.err(notice);
  }
}

/** `install-extension.ts [install|link] [name|--include-org]`: returns the exit status. */
export async function installMain(ctx: InstallCtx, argv: readonly string[]): Promise<number> {
  const mode: InstallMode = argv[0] === "link" ? "link" : "install";
  const arg = argv[1] ?? "";
  const flag = arg === "--include-org";
  return await withNotice(ctx, (outcomes) =>
    arg !== "" && !flag
      ? installOne(ctx, arg, mode, outcomes)
      : installAll(ctx, mode, wantsOrg(ctx, flag), outcomes),
  );
}

/** `link-extensions.ts [--include-org]`: links every upstream extension in process. */
export async function linkExtensionsMain(
  ctx: InstallCtx,
  argv: readonly string[],
): Promise<number> {
  return await withNotice(ctx, (outcomes) =>
    installAll(ctx, "link", wantsOrg(ctx, argv[0] === "--include-org"), outcomes),
  );
}
