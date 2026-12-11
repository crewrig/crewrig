// runtime-command.cjs — the form of a command that a message names (spec 0319 R11 b; spec 0315 delta-12 R51).
// CommonJS on purpose: it loads with no module-type warning from any context, whatever the `type` of the nearest
// package.json (the archive root is `type: module`, the checkout declares none). A version root with a Taskfile.yml
// is a checkout and keeps the task form; one without it is an archive and names the launcher form, the only form
// that exists there.

"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** The version root of the running framework: this file sits in scripts/lib, two directories below the root. */
const RUNNING_VERSION_ROOT = path.resolve(__dirname, "..", "..");

/**
 * The R2 table of spec 0319, task form to launcher form. A key is a spelling that a message names: a `task` target,
 * or the `node scripts/<name>.ts` entry that the target runs (an entry is not in the archive, so its spelling maps
 * to the same launcher form).
 */
const FORMS = new Map([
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
]);

/** Whether `versionRoot` is a checkout of the framework (it holds a Taskfile.yml) rather than an archive. */
function isCheckout(versionRoot = RUNNING_VERSION_ROOT) {
  return fs.existsSync(path.join(versionRoot, "Taskfile.yml"));
}

/**
 * The spelling to print for `task`: itself when `versionRoot` holds a Taskfile.yml, else the launcher form from the
 * table. A spelling the table does not hold is printed as it is, so a missing row shows up in a scan, not as a crash.
 */
function commandForm(task, versionRoot = RUNNING_VERSION_ROOT) {
  if (isCheckout(versionRoot)) return task;
  return FORMS.get(task) ?? task;
}

/**
 * The route of spec 0319 R9 for an absent MemPalace or daemon: the launcher form of `setup`, which owns the install
 * offer (matrix row mempalace-install). It has no task form, so it is not in FORMS. A checkout keeps its output as it
 * was, so there is no route to print there and the result is undefined.
 */
function installRoute(versionRoot = RUNNING_VERSION_ROOT) {
  return isCheckout(versionRoot) ? undefined : "node crewrig setup --cli <name>";
}

module.exports = { commandForm, installRoute, RUNNING_VERSION_ROOT, FORMS };
