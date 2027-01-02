// list.ts — the read-only listing of the `extension` family (spec 0321 R3; spec 0334 R3). For each extension of the core and library tiers
// it prints the tier, the name, the version and, per assistant, whether the extension is installed here. Claude Code and Copilot CLI are asked
// through their own `plugin list --json`; Gemini CLI and Antigravity CLI through the placement the flow and the fork mode share. In an
// organization directory, the locked organization extensions follow (org/list-rows.ts). No private file of an assistant is read, nothing is
// written, and the listing exits 0 unless the organization files are faulty (spec 0334 R5).

import fs from "node:fs";

import { homeOf } from "../../install/ctx.ts";
import type { ExtensionCli } from "../runtime/families.ts";
import { ASSISTANTS, antigravityPlacementOf, geminiPlacementOf, presentOn } from "./assistants.ts";
import type { ExtensionRun } from "./index.ts";
import { orgRows } from "./org/list-rows.ts";
import { readOrg } from "./org/source.ts";
import { claudeInstalled, copilotInstalled, pluginEntriesOf } from "./plugin-list.ts";
import type { Extension, Trees } from "./trees.ts";

export { launchFor, type Launch } from "./plugin-list.ts";

type State = "installed" | "not installed" | "not present" | "unknown";

interface Probe {
  readonly state: (extension: Extension) => State;
  /** True when the assistant is present but its own list did not give a readable result (one line of the listing). */
  readonly unreadable: boolean;
}

/** Print the listing; 0, or 1 when the organization files of the directory are faulty (spec 0334 R5). */
export function listFlow(trees: Trees, run: ExtensionRun): 0 | 1 {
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
  return listOrg(run, home);
}

/** The organization part of the listing: nothing for a directory without one, a line for an absent lock, and the locked rows otherwise. */
function listOrg(run: ExtensionRun, home: string): 0 | 1 {
  const reading = readOrg(run.orgDir, "extension list");
  if (!reading.configured) return 0;
  if (reading.faults.length > 0 || reading.source === undefined) {
    for (const line of reading.faults) run.io.err(`Error: ${line}`);
    return 1;
  }
  const source = reading.source;
  if (!source.lockPresent && source.local.length === 0 && source.place === undefined) return 0;
  if (!source.lockPresent) {
    run.io.out("The organization has published nothing: its lock is absent.");
    return 0;
  }
  const rows = orgRows(source, home, run.env, process.platform, ASSISTANTS);
  for (const line of rows.lines) run.io.out(line);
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
      return reported(pluginEntriesOf(run.env, process.platform, "claude"), claudeInstalled);
    case "copilot":
      return reported(pluginEntriesOf(run.env, process.platform, "copilot"), copilotInstalled);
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
