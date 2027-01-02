// plugin-list.ts — the reading of the plugin lists of Claude Code and Copilot CLI (spec 0321 R3; spec 0334 R9). `<cli> plugin list --json` is
// the only source of what an assistant holds: no private file is read, and a list that gives no readable result is undefined. The launch
// of a `.cmd` shim on Windows goes through the planner the installers use (scripts/lib/install/spawn.ts).

import { spawnSync } from "node:child_process";

import { defaultIsFile, planWindowsLaunch } from "../../worktree-claim/launch-windows.ts";

const LIST_TIMEOUT_MS = 60_000;

/** The file and arguments that run `argv` on a platform, with the planner's choice on Windows. */
export interface Launch {
  readonly file: string;
  readonly args: readonly string[];
  readonly verbatim: boolean;
}

/**
 * The file and arguments that run `argv` on `platform`: on Windows the `.cmd` shim of an assistant resolves through the
 * planner the installers use (scripts/lib/install/spawn.ts); undefined when the planner finds no runnable file. Pure but
 * for `isFile`, so the Windows branch is tested on any host (spec 0321 R3).
 */
export function launchFor(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  toplevel: string,
  isFile: (candidate: string) => boolean,
): Launch | undefined {
  if (platform !== "win32") return { file: argv[0] ?? "", args: argv.slice(1), verbatim: false };
  const plan = planWindowsLaunch(argv, { platform, env, isFile, toplevel });
  if (plan.kind === "missing" || plan.kind === "refused") return undefined;
  return { file: plan.file, args: plan.args, verbatim: plan.verbatim };
}

/**
 * The JSON array of `<cli> plugin list --json` (`agy plugin list --json` for Antigravity CLI), run in `cwd` (spec 0335 F5; the directory of the
 * process by default). Undefined on a missing tool, a non-zero exit, a failed run or output that is no array: "cannot be asked".
 */
export function pluginEntriesOf(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  cli: "claude" | "copilot" | "antigravity",
  cwd: string = process.cwd(),
): readonly unknown[] | undefined {
  const argv =
    cli === "antigravity" ? ["agy", "plugin", "list", "--json"] : [cli, "plugin", "list", "--json"];
  const launch = launchFor(argv, env, platform, cwd, defaultIsFile);
  if (launch === undefined) return undefined;
  const result = spawnSync(launch.file, launch.args, {
    env,
    cwd,
    encoding: "utf8",
    timeout: LIST_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
    windowsVerbatimArguments: launch.verbatim,
  });
  if (result.error !== undefined || result.status !== 0) return undefined;
  try {
    const doc: unknown = JSON.parse(result.stdout);
    return Array.isArray(doc) ? doc : undefined;
  } catch {
    return undefined;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Claude Code: an `id` of the form `<name>@<marketplace>`, whichever marketplace (spec 0321 R3). */
export function claudeInstalled(entries: readonly unknown[]): (name: string) => boolean {
  const ids = entries.flatMap((entry) =>
    isRecord(entry) && typeof entry["id"] === "string" ? [entry["id"]] : [],
  );
  return (name) => ids.some((id) => id.startsWith(`${name}@`));
}

/** Copilot CLI: an entry that is not a built-in and carries the extension's name (spec 0321 R3). */
export function copilotInstalled(entries: readonly unknown[]): (name: string) => boolean {
  const names = entries.flatMap((entry) =>
    isRecord(entry) && entry["source"] !== "builtin" && typeof entry["name"] === "string"
      ? [entry["name"]]
      : [],
  );
  return (name) => names.includes(name);
}
