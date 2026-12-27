// env-strip.ts — the strip of the environment of a command line (spec 0315 R12, spec 0319 R6). It has no side effect, so the
// test thread can run the same strip in a worker (scripts/tests/lib/cli-thread-worker.mjs); env.ts runs it for the process.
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

import {
  inStrippedClasses,
  keepsForCommand,
  MEMPALACE_ALLOWLIST,
  stripForFamily,
} from "./runtime/env-policy.ts";
import { familyNamed } from "./runtime/families.ts";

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

/**
 * Remove from `env` the variables that the command line `argv` (the arguments after the script) strips: a family keeps
 * the list of its own family (spec 0319 R6), every other command strips as before. Returns the removed names.
 */
export function stripForCommandLine(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const family = familyNamed(argv[0]);
  if (family === undefined) return stripEnvironment(env, argv[0]);
  return stripForFamily(family, env);
}
