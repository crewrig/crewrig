// env.ts — the environment that `build`, `setup` and `update` read (spec 0315 R12). It is the first
// import of scripts/crewrig-cli.ts and runs for its side effect only: the variables of the strip classes are
// removed from `process.env` before any sibling module is evaluated, so every child process the commands start
// inherits the cleaned environment (the run that `update` starts included).
//
// Classes stripped (a name is compared in upper case, as Windows does):
//   (a) every CREWRIG_* except CREWRIG_RELEASE_BASE_URL, which only the launcher reads;
//   (b) every MEMPALACE_* except the six documented settings of MEMPALACE_ALLOWLIST (runtime/env-policy.ts, which
//       defines the classes for these commands and for the families alike);
//   (c) MCP_DAEMON_REPLACE_DEADLINE.
// `setup` and `update` keep CREWRIG_TLS_CA, which their TLS step reads as a path (spec 0319 R10, spec 0315 R52); `build`,
// every family and any other command strip it like the rest of class (a). `init` keeps CREWRIG_GITLAB_HOSTS, the GitLab
// hosts of its forge detection (spec 0314 R21); no other command keeps it.
// Nothing else is removed: HOME, PATH, TMPDIR, NODE_EXTRA_CA_CERTS and SSL_CERT_FILE keep their meaning.
// This file must keep no top-level read of `process.env`; the closure test checks it.

import {
  inStrippedClasses,
  keepsForCommand,
  MEMPALACE_ALLOWLIST,
  stripForFamily,
} from "./runtime/env-policy.ts";
import { familyNamed } from "./runtime/families.ts";

export { MEMPALACE_ALLOWLIST };

/**
 * Whether a variable name belongs to a stripped class of spec 0315 R12 and is not one of the six settings that the
 * commands pass through. The classes are defined once, in runtime/env-policy.ts.
 */
export function isStrippedVariable(name: string, command?: string): boolean {
  if (keepsForCommand(command, name)) return false;
  return inStrippedClasses(name) && !MEMPALACE_ALLOWLIST.has(name.toUpperCase());
}

/**
 * Remove every stripped variable from `env` (`process.env` by default); returns the removed names. `command` is the
 * first argument of the entry: `setup` and `update` keep `CREWRIG_TLS_CA`, and `init` keeps `CREWRIG_GITLAB_HOSTS`.
 */
export function stripEnvironment(env: NodeJS.ProcessEnv = process.env, command?: string): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(env)) {
    if (!isStrippedVariable(name, command)) continue;
    delete env[name];
    removed.push(name);
  }
  return removed;
}

// A family command keeps the list of its own family (spec 0319 R6); every other command strips as before.
const family = familyNamed(process.argv[2]);
// The environment is the default argument (`process.env`): this file keeps no top-level read of it.
if (family === undefined) stripEnvironment(undefined, process.argv[2]);
else stripForFamily(family);
