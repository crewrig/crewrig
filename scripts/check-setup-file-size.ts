// check-setup-file-size.ts — fails CI when a setup module, a setup entry or a setup test file
// passes 300 lines (spec 0256 R3).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-setup-file-size.ts
// CREWRIG_REPO_DIR overrides the repository root (default: the root of this script).
//
// Exit: 0 clean, 1 findings, 2 scripts/lib/setup missing under the root (or a file unreadable).
// Output: `OK: <n> setup file(s) at most 300 lines` on stdout; one
// `setup-file-size: <path>: <n> lines (limit 300)` line per finding and the `Error:` line on stderr.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { fatal, ok } from "./lib/governance/report.ts";
import { evaluateSetupFileSize } from "./lib/governance/setup-file-size.ts";

const repo = process.env.CREWRIG_REPO_DIR
  ? process.env.CREWRIG_REPO_DIR
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const outcome = evaluateSetupFileSize(repo);
if (outcome.stdout !== "") ok(outcome.stdout.replace(/\n$/, ""));
if (outcome.stderr !== "") fatal(outcome.stderr.replace(/\n$/, ""));
process.exitCode = outcome.code;
