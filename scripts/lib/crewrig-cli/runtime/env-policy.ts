// env-policy.ts — the environment that the commands and the families keep (spec 0319 R6). Pure functions, called by env.ts
// before any module loads, so no child process inherits a stripped variable. The classes are defined here, once: those
// of spec 0315 R12, which every command other than a family strips (env.ts) except the names that keepsForCommand
// keeps, and which a family strips except the names of its own list.

import type { FamilyName } from "./families.ts";

/** The six MEMPALACE_* settings of spec 0315 R12 that `setup` wrote into the service and the hooks read again. */
export const MEMPALACE_ALLOWLIST: ReadonlySet<string> = new Set([
  "MEMPALACE_MCP_HOST",
  "MEMPALACE_MCP_PORT",
  "MEMPALACE_CHROMA_HOST",
  "MEMPALACE_CHROMA_PORT",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PYTHON",
]);

/**
 * The CREWRIG_* settings that the `usage` family passes through (spec 0319 R6, one decision each): each is read at run
 * time by a usage subcommand, or by the capture hooks, which the reports and the backfill must agree with.
 */
export const USAGE_CREWRIG_ALLOWLIST: readonly string[] = [
  "CREWRIG_USAGE_ROOT",
  "CREWRIG_USAGE_OFFLINE",
  "CREWRIG_USAGE_WING",
  "CREWRIG_USAGE_ALLOW_PRUNED",
  "CREWRIG_USAGE_MIRROR",
  "CREWRIG_USAGE_MIRROR_BACKOFF_MS",
  "CREWRIG_USAGE_MIRROR_LOCK_STALE_MS",
  "CREWRIG_USAGE_MIRROR_WAIT_MS",
  "CREWRIG_USAGE_MIRROR_TOOL_ERROR_BREAKER",
  "CREWRIG_USAGE_DRAIN_BUDGET_MS",
  "CREWRIG_USAGE_DRAIN_LOCK_STALE_MS",
  "CREWRIG_USAGE_TMP_STALE_MS",
  "CREWRIG_USAGE_INVENTORY_CONCURRENCY",
  "CREWRIG_SESSION_ID",
  "CREWRIG_TASK_DECLARATION_TTL_MS",
];

/** The names the `usage` family passes through: the list above and the six MEMPALACE_* settings of spec 0315 R12. */
export const USAGE_ALLOWLIST_NAMES: ReadonlySet<string> = new Set([
  ...USAGE_CREWRIG_ALLOWLIST,
  ...MEMPALACE_ALLOWLIST,
]);

/**
 * The closed stripped list of the `usage` family (spec 0319 R6): test seams, a guard that the environment must not loosen,
 * and variables that no usage subcommand reads. Every name of the prefix list is stripped too. The drift check counts the
 * names written here, so a name that is neither allowed nor listed here fails it.
 */
export const USAGE_STRIPPED_NAMES: readonly string[] = [
  "CREWRIG_USAGE_CAPTURE_TEST",
  "CREWRIG_USAGE_CAPTURE_CLI",
  "CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD",
  "CREWRIG_TASK",
  "CREWRIG_FORGE_HOSTS",
  "CREWRIG_TLS_CA",
];

/** The prefixes of the usage family's stripped list. */
export const USAGE_STRIPPED_PREFIXES: readonly string[] = ["CREWRIG_TEST_"];

/** The variable that names a custom certificate authority bundle (spec 0319 R10, spec 0315 R52). */
export const TLS_CA_VARIABLE = "CREWRIG_TLS_CA";

/** The commands whose TLS step reads `CREWRIG_TLS_CA`; every other command and every family strips it. */
export const TLS_COMMANDS: ReadonlySet<string> = new Set(["setup", "update"]);

/**
 * Whether `command` (the first argument of the entry) keeps `name` for the TLS step: only the exact name
 * `CREWRIG_TLS_CA`, only for these commands. Another spelling is not a variable that the step reads, so it stays stripped.
 */
export function keepsForTls(command: string | undefined, name: string): boolean {
  return command !== undefined && TLS_COMMANDS.has(command) && name === TLS_CA_VARIABLE;
}

/** The variable that lists the GitLab hosts of `init`, its forge detection (spec 0314 R21); no other command reads it. */
export const GITLAB_HOSTS_VARIABLE = "CREWRIG_GITLAB_HOSTS";

/**
 * Whether `command` keeps `name` from the classes: `setup` and `update` keep CREWRIG_TLS_CA, and `init` keeps
 * CREWRIG_GITLAB_HOSTS. Only these exact names, for these commands; `init` is not one of the three commands of spec 0315 R12.
 */
export function keepsForCommand(command: string | undefined, name: string): boolean {
  if (command === "init" && name === GITLAB_HOSTS_VARIABLE) return true;
  return keepsForTls(command, name);
}

/** The one CREWRIG_* variable of spec 0315 R12 that only the launcher reads; it is outside the classes. */
export const LAUNCHER_VARIABLE = "CREWRIG_RELEASE_BASE_URL";

/**
 * Whether a variable name belongs to a class of spec 0315 R12 (a name is compared in upper case, as Windows does): every
 * CREWRIG_* but the launcher's, every MEMPALACE_*, and MCP_DAEMON_REPLACE_DEADLINE. The test seams, the two secrets and
 * CREWRIG_TLS_CA are in the classes (R6, R7, R10).
 */
export function inStrippedClasses(name: string): boolean {
  const upper = name.toUpperCase();
  if (upper.startsWith("CREWRIG_")) return upper !== LAUNCHER_VARIABLE;
  if (upper.startsWith("MEMPALACE_")) return true;
  return upper === "MCP_DAEMON_REPLACE_DEADLINE";
}

/** The names a family keeps from the classes. A variable outside the classes is never stripped by this policy. */
const PASSTHROUGH: Readonly<Record<FamilyName, ReadonlySet<string>>> = {
  mempalace: MEMPALACE_ALLOWLIST,
  history: MEMPALACE_ALLOWLIST,
  usage: USAGE_ALLOWLIST_NAMES,
  machine: new Set(),
  // Spec 0321 R7: the family keeps none of the classes, so it strips every CREWRIG_* (but the launcher's base URL), every
  // MEMPALACE_* and MCP_DAEMON_REPLACE_DEADLINE. Names outside the classes are not stripped by this table.
  extension: new Set(),
};

/** Whether a family strips `name`: a name of the classes that the family does not keep (R6). */
export function isStrippedForFamily(family: FamilyName, name: string): boolean {
  return inStrippedClasses(name) && !PASSTHROUGH[family].has(name.toUpperCase());
}

/** Remove from `env` every variable that the family strips; returns the removed names. */
export function stripForFamily(family: FamilyName, env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(env)) {
    if (!isStrippedForFamily(family, name)) continue;
    delete env[name];
    removed.push(name);
  }
  return removed;
}
