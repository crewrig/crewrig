// list.ts — the read-only listing of the `extension` family (spec 0321 R3). For each extension of the core and library tiers
// it prints the tier, the name, the version and, per assistant, whether the extension is installed here. Claude Code and
// Copilot CLI are asked through their own `plugin list --json`; Gemini CLI and Antigravity CLI through the placement the
// flow and the fork mode share. No private file of an assistant is read, nothing is written, and the listing exits 0.

import { spawnSync } from "node:child_process";
import fs from "node:fs";

import { homeOf } from "../../install/ctx.ts";
import { defaultIsFile, planWindowsLaunch } from "../../worktree-claim/launch-windows.ts";
import type { ExtensionCli } from "../runtime/families.ts";
import { ASSISTANTS, antigravityPlacementOf, geminiPlacementOf, presentOn } from "./assistants.ts";
import type { ExtensionRun } from "./index.ts";
import type { Extension, Trees } from "./trees.ts";

type State = "installed" | "not installed" | "not present" | "unknown";

interface Probe {
  readonly state: (extension: Extension) => State;
  /** True when the assistant is present but its own list did not give a readable result (one line of the listing). */
  readonly unreadable: boolean;
}

const LIST_TIMEOUT_MS = 60_000;

/** Print the listing; always 0 (spec 0321 R3). */
export function listFlow(trees: Trees, run: ExtensionRun): 0 {
  const home = homeOf(run.env, process.platform);
  const probes = new Map<ExtensionCli, Probe>(
    ASSISTANTS.map((cli) => [cli, probeOf(cli, run, home)]),
  );
  for (const extension of trees.extensions) {
    run.io.out(`${extension.tier} ${extension.name} ${extension.version}`);
    for (const cli of ASSISTANTS) {
      run.io.out(`  ${cli}: ${probes.get(cli)?.state(extension) ?? "unknown"}`);
    }
  }
  for (const cli of ASSISTANTS) {
    if (probes.get(cli)?.unreadable === true) {
      run.io.out(
        `${cli}: unknown; its plugin list did not give a readable result, so no extension is reported for it.`,
      );
    }
  }
  return 0;
}

function probeOf(cli: ExtensionCli, run: ExtensionRun, home: string): Probe {
  if (!presentOn(cli, run.env, home)) return { state: () => "not present", unreadable: false };
  switch (cli) {
    case "gemini":
      return placed((extension) => geminiPlacementOf(home, extension.name));
    case "antigravity":
      return placed((extension) => antigravityPlacementOf(home, extension.pluginName));
    case "claude":
      return reported(pluginEntries(run, "claude"), claudeInstalled);
    case "copilot":
      return reported(pluginEntries(run, "copilot"), copilotInstalled);
  }
}

/** Installed when the placement of the extension exists (Gemini CLI, Antigravity CLI). */
function placed(placementOf: (extension: Extension) => string): Probe {
  return {
    state: (extension) => (fs.existsSync(placementOf(extension)) ? "installed" : "not installed"),
    unreadable: false,
  };
}

/** Installed as the assistant's own list reports it; unknown when that list is missing or unreadable. */
function reported(
  entries: readonly unknown[] | undefined,
  installedIn: (entries: readonly unknown[]) => (name: string) => boolean,
): Probe {
  if (entries === undefined) return { state: () => "unknown", unreadable: true };
  const has = installedIn(entries);
  return {
    state: (extension) => (has(extension.name) ? "installed" : "not installed"),
    unreadable: false,
  };
}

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

function launchOf(argv: readonly string[], run: ExtensionRun): Launch | undefined {
  return launchFor(argv, run.env, process.platform, process.cwd(), defaultIsFile);
}

/** The JSON array of `<cli> plugin list --json`; undefined on a non-zero exit, a failed run or output that is no array. */
function pluginEntries(
  run: ExtensionRun,
  cli: "claude" | "copilot",
): readonly unknown[] | undefined {
  const launch = launchOf([cli, "plugin", "list", "--json"], run);
  if (launch === undefined) return undefined;
  const result = spawnSync(launch.file, launch.args, {
    env: run.env,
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Claude Code: an `id` of the form `<name>@<marketplace>`, whichever marketplace (spec 0321 R3). */
function claudeInstalled(entries: readonly unknown[]): (name: string) => boolean {
  const ids = entries.flatMap((entry) =>
    isRecord(entry) && typeof entry["id"] === "string" ? [entry["id"]] : [],
  );
  return (name) => ids.some((id) => id.startsWith(`${name}@`));
}

/** Copilot CLI: an entry that is not a built-in and carries the extension's name (spec 0321 R3). */
function copilotInstalled(entries: readonly unknown[]): (name: string) => boolean {
  const names = entries.flatMap((entry) =>
    isRecord(entry) && entry["source"] !== "builtin" && typeof entry["name"] === "string"
      ? [entry["name"]]
      : [],
  );
  return (name) => names.includes(name);
}
