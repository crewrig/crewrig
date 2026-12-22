// check-cli-tool-names.ts — fails CI when a shipped Markdown source names a CLI-specific tool without
// its equivalents on the other host CLIs (issue #2540).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-cli-tool-names.ts
// CREWRIG_REPO_DIR overrides the repository root (default: the root of this script).
//
// Exit: 0 clean (notices may be printed), 1 findings, 2 no Markdown file can be scanned.
// Output: one `cli-tool-names: <path>:<line>: ...` line per finding on stdout, `notice:` lines for
// exceptions no longer needed, and `OK: ...` on success; `Error:` on stderr.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { fatal, ok } from "./lib/governance/report.ts";
import { evaluateCliToolNames } from "./lib/governance/cli-tool-names.ts";

const repo = process.env.CREWRIG_REPO_DIR
  ? process.env.CREWRIG_REPO_DIR
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const outcome = evaluateCliToolNames(repo);
if (outcome.stdout !== "") ok(outcome.stdout.replace(/\n$/, ""));
if (outcome.stderr !== "") fatal(outcome.stderr.replace(/\n$/, ""));
process.exitCode = outcome.code;
