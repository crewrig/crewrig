// env-policy.ts — the environment that the commands and the families keep (spec 0319 R6). Pure functions, called by env.ts
// before any module loads, so no child process inherits a stripped variable. The classes are defined here, once: those
// of spec 0315 delta-01 R12, which every command other than a family strips (env.ts), and which a family strips except
// the names of its own list.

import type { FamilyName } from "./families.ts";

/** The six MEMPALACE_* settings of delta-01 R12 that `setup` wrote into the service and the hooks read again. */
export const MEMPALACE_ALLOWLIST: ReadonlySet<string> = new Set([
  "MEMPALACE_MCP_HOST",
  "MEMPALACE_MCP_PORT",
  "MEMPALACE_CHROMA_HOST",
  "MEMPALACE_CHROMA_PORT",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PYTHON",
]);

/** The one CREWRIG_* variable of delta-01 R12 that only the launcher reads; it is outside the classes. */
export const LAUNCHER_VARIABLE = "CREWRIG_RELEASE_BASE_URL";

/**
 * Whether a variable name belongs to a class of delta-01 R12 (a name is compared in upper case, as Windows does): every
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
  machine: new Set(),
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
