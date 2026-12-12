// runtime-command.ts — the form of a command that a message names (spec 0319 R11 b; spec 0315 delta-12 R51).
// A version root that holds a Taskfile.yml is a checkout and keeps the task form; one without it is an archive and
// names the launcher form, the only form that exists there. The archive root is `type: module`, so this file is
// ESM like every other shipped module.

import { existsSync } from "node:fs";
import path from "node:path";

/** The version root of the running framework: this file sits in scripts/lib, two directories below the root. */
export const RUNNING_VERSION_ROOT: string = path.resolve(import.meta.dirname, "..", "..");

/**
 * The R2 table of spec 0319, task form to launcher form. A key is a spelling that a message names: a `task` target,
 * or the `node scripts/<name>.ts` entry that the target runs (an entry is not in the archive, so its spelling maps
 * to the same launcher form).
 */
export const FORMS: ReadonlyMap<string, string> = new Map([
  ["task mempalace:doctor", "node crewrig mempalace doctor"],
  ["node scripts/doctor-mempalace.ts", "node crewrig mempalace doctor"],
  ["task mempalace:status", "node crewrig mempalace status"],
  ["node scripts/status-mcp-server.ts", "node crewrig mempalace status"],
  ["task mempalace:switch-http", "node crewrig mempalace switch-http"],
  ["node scripts/switch-mempalace-http.ts", "node crewrig mempalace switch-http"],
  ["task mempalace:rotate-token", "node crewrig mempalace rotate-token"],
  ["node scripts/switch-mempalace-http.ts --rotate", "node crewrig mempalace rotate-token"],
  ["task mempalace:repair", "node crewrig mempalace repair"],
  ["task mempalace:repair -- --restore-backup", "node crewrig mempalace repair --restore-backup"],
  ["node scripts/repair-mempalace-http.ts", "node crewrig mempalace repair"],
  ["task mempalace:stop", "node crewrig mempalace stop"],
  ["node scripts/stop-mcp-server.ts", "node crewrig mempalace stop"],
  ["task mempalace:uninstall-daemon", "node crewrig mempalace uninstall-daemon"],
  ["node scripts/uninstall-mcp-daemon.ts", "node crewrig mempalace uninstall-daemon"],
  ["task import-claude-history", "node crewrig history import claude"],
  ["task import-gemini-history", "node crewrig history import gemini"],
  ["task import-copilot-history", "node crewrig history import copilot"],
  ["task import-antigravity-history", "node crewrig history import antigravity"],
  ["task prune-transcripts", "node crewrig history prune"],
  ["scripts/prune-transcripts.ts", "node crewrig history prune"],
  ["task setup:playwright-mcp", "node crewrig machine playwright-mcp"],
  ["task doctor-shell", "node crewrig machine doctor-shell"],
  ["doctor-shell", "node crewrig machine doctor-shell"],
  ["task usage:query", "node crewrig usage query"],
  ["node scripts/usage-query.ts", "node crewrig usage query"],
  ["task usage:price", "node crewrig usage price"],
  ["node scripts/usage-price.ts", "node crewrig usage price"],
  ["task usage:task", "node crewrig usage task"],
  ["node scripts/usage-task.ts", "node crewrig usage task"],
  ["task usage:attribute", "node crewrig usage attribute"],
  ["node scripts/usage-attribute.ts", "node crewrig usage attribute"],
  ["task usage:prune", "node crewrig usage prune"],
  ["node scripts/usage-prune.ts", "node crewrig usage prune"],
  ["task usage:inventory", "node crewrig usage inventory"],
  [
    "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/usage-inventory.ts",
    "node crewrig usage inventory",
  ],
  ["task usage:mirror", "node crewrig usage mirror"],
  ["node scripts/usage-mirror.ts", "node crewrig usage mirror"],
  ["task usage:drain", "node crewrig usage drain"],
  ["node scripts/usage-drain.ts", "node crewrig usage drain"],
  ["task usage:dashboard", "node crewrig usage dashboard"],
  ["task usage:dashboard:serve", "node crewrig usage dashboard serve"],
  ["task usage:dashboard:report", "node crewrig usage dashboard report"],
  ["node scripts/usage-dashboard.ts", "node crewrig usage dashboard"],
  ["task usage:backfill", "node crewrig usage backfill"],
  ["node scripts/usage-backfill.ts", "node crewrig usage backfill"],
  ["node scripts/lib/usage-store/prune.js", "node crewrig usage prune"],
]);

/**
 * Whether `versionRoot` is a checkout of the framework (it holds a Taskfile.yml) rather than an archive. A checkout
 * keeps every message as it was; an archive has no task form, so a message names its launcher form or drops a path that
 * the archive does not ship (spec 0319 R11).
 */
export function isCheckout(versionRoot: string = RUNNING_VERSION_ROOT): boolean {
  return existsSync(path.join(versionRoot, "Taskfile.yml"));
}

/**
 * The spelling to print for `task`: itself when `versionRoot` holds a Taskfile.yml, else the launcher form from the
 * table. A spelling the table does not hold is printed as it is, so a missing row shows up in a scan, not as a crash.
 */
export function commandForm(task: string, versionRoot: string = RUNNING_VERSION_ROOT): string {
  if (isCheckout(versionRoot)) return task;
  return FORMS.get(task) ?? task;
}

/**
 * The full command line that a message prints for a spelling and its arguments (R11 b). A checkout prints the spelling as
 * it was: a `task` target takes " -- " before its arguments, a `node scripts/...` spelling a space. An archive prints the
 * launcher form with the arguments after a space, so the separator of a task form disappears.
 */
export function commandLine(
  spelling: string,
  args = "",
  versionRoot: string = RUNNING_VERSION_ROOT,
): string {
  if (isCheckout(versionRoot)) {
    if (args === "") return spelling;
    return `${spelling}${spelling.startsWith("task ") ? " -- " : " "}${args}`;
  }
  const form = FORMS.get(spelling) ?? spelling;
  return args === "" ? form : `${form} ${args}`;
}

/**
 * The route of spec 0319 R9 for an absent MemPalace or daemon: the launcher form of `setup`, which owns the install
 * offer (matrix row mempalace-install). It has no task form, so it is not in FORMS. A checkout keeps its output as it
 * was, so there is no route to print there and the result is undefined.
 */
export function installRoute(versionRoot: string = RUNNING_VERSION_ROOT): string | undefined {
  return isCheckout(versionRoot) ? undefined : "node crewrig setup --cli <name>";
}
