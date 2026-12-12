// env.ts — the environment that `build`, `setup` and `update` read (spec 0315 R12, delta-01). It is the first
// import of scripts/crewrig-cli.ts and runs for its side effect only: the variables of the strip classes are
// removed from `process.env` before any sibling module is evaluated, so every child process the commands start
// inherits the cleaned environment (the run that `update` starts included).
//
// Classes stripped (a name is compared in upper case, as Windows does):
//   (a) every CREWRIG_* except CREWRIG_RELEASE_BASE_URL, which only the launcher reads;
//   (b) every MEMPALACE_* except the six documented settings of MEMPALACE_ALLOWLIST (runtime/env-policy.ts, which
//       defines the classes for these commands and for the families alike);
//   (c) MCP_DAEMON_REPLACE_DEADLINE.
// Nothing else is removed: HOME, PATH, TMPDIR, NODE_EXTRA_CA_CERTS and SSL_CERT_FILE keep their meaning.
// This file must keep no top-level read of `process.env`; the closure test checks it.

import { inStrippedClasses, MEMPALACE_ALLOWLIST, stripForFamily } from "./runtime/env-policy.ts";
import { familyNamed } from "./runtime/families.ts";

export { MEMPALACE_ALLOWLIST };

/**
 * Whether a variable name belongs to a stripped class of delta-01 R12 and is not one of the six settings that the
 * commands pass through. The classes are defined once, in runtime/env-policy.ts.
 */
export function isStrippedVariable(name: string): boolean {
  return inStrippedClasses(name) && !MEMPALACE_ALLOWLIST.has(name.toUpperCase());
}

/** Remove every stripped variable from `env` (`process.env` by default); returns the removed names. */
export function stripEnvironment(env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(env)) {
    if (!isStrippedVariable(name)) continue;
    delete env[name];
    removed.push(name);
  }
  return removed;
}

// A family command keeps the list of its own family (spec 0319 R6); every other command strips as before.
const family = familyNamed(process.argv[2]);
if (family === undefined) stripEnvironment();
else stripForFamily(family);
