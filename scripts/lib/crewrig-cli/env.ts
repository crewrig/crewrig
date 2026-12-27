// env.ts — the environment that `build`, `setup`, `update`, `init` and the families read (spec 0315 R12). It is the first
// import of scripts/crewrig-cli.ts and runs for its side effect only: the variables of the strip classes are removed from
// `process.env` before any sibling module is evaluated, so every child process the commands start inherits the cleaned
// environment (the run that `update` starts included). The classes and the strip are in env-strip.ts, which the test
// thread shares; this file keeps no top-level read of `process.env`, and the closure test checks it.

import { MEMPALACE_ALLOWLIST } from "./runtime/env-policy.ts";
import { stripForCommandLine } from "./env-strip.ts";

export { isStrippedVariable, stripEnvironment } from "./env-strip.ts";
export { MEMPALACE_ALLOWLIST };

// The command line of this process: a family keeps the list of its own family, every other command strips as before.
stripForCommandLine(process.argv.slice(2));
