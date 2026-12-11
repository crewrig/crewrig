// env-policy.ts — the environment that a family command keeps (spec 0319 R6). Pure functions, called by env.ts before any
// module loads, so no child process inherits a stripped variable. The classes are those of spec 0315 delta-01 R12, the
// classes that env.ts strips for build, setup and update; a family passes through only the names of its own list.

import type { FamilyName } from "./families.ts";

/** The six MEMPALACE_* settings of delta-01 R12 that `setup` wrote into the service and the hooks read again. */
const MEMPALACE_SETTINGS: readonly string[] = [
  "MEMPALACE_MCP_HOST",
  "MEMPALACE_MCP_PORT",
  "MEMPALACE_CHROMA_HOST",
  "MEMPALACE_CHROMA_PORT",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PYTHON",
];

/** The one CREWRIG_* variable of delta-01 R12 that only the launcher reads; it is outside the classes. */
const LAUNCHER_VARIABLE = "CREWRIG_RELEASE_BASE_URL";

/** The names a family keeps from the classes. A variable outside the classes is never stripped by this policy. */
const PASSTHROUGH: Readonly<Record<FamilyName, ReadonlySet<string>>> = {
  mempalace: new Set(MEMPALACE_SETTINGS),
};

/** Whether a name (in upper case) belongs to a class of R6: every CREWRIG_* but the launcher's, every MEMPALACE_*. */
function inClasses(upper: string): boolean {
  if (upper.startsWith("CREWRIG_")) return upper !== LAUNCHER_VARIABLE;
  if (upper.startsWith("MEMPALACE_")) return true;
  return upper === "MCP_DAEMON_REPLACE_DEADLINE";
}

/**
 * Whether a family strips `name`. The test seams, the two secrets (`MEMPALACE_MCP_HTTP_TOKEN`,
 * `MEMPALACE_MCP_TOKEN_FILE`) and `CREWRIG_TLS_CA` are in the classes, so every family strips them (R6, R7, R10).
 */
export function isStrippedForFamily(family: FamilyName, name: string): boolean {
  const upper = name.toUpperCase();
  return inClasses(upper) && !PASSTHROUGH[family].has(upper);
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
