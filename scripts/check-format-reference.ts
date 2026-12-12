// check-format-reference.ts — fails when the organization format reference disagrees with the fields
// `build` reads or validates (spec 0320 R6, R22 (e); delta-01 R22 (e), R23): it compares the field
// tables of the reference with FIELD_INVENTORY (build-components/field-inventory.ts).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-format-reference.ts [<reference.md>]
// With no argument the reference is generated in memory from artifacts/FORMAT.md (the source tree).
// With one path, that generated file is checked as it is (the file a built archive ships under
// dist/reference/organization-format.md); it needs no repository. `CREWRIG_REPO_DIR` overrides the
// repository root (default: this repository) for the source form.
//
// Exit: 0 clean, 1 findings or a malformed source, 2 usage error or missing, unreadable or
// non-file input. Finding lines (stdout): `FAIL <field path or table line> <case>`; each detail
// goes to stderr. The text taken from the checked file is escaped on the way out (escape-control.ts).

import fs from "node:fs";
import path from "node:path";

import { FIELD_INVENTORY } from "./lib/build-components/field-inventory.ts";
import { escapeControl } from "./lib/escape-control.ts";
import { divergenceFindings } from "./lib/format-reference/divergence.ts";
import { generateFormatReference } from "./lib/format-reference/generate.ts";
import { FormatReferenceError } from "./lib/format-reference/markers.ts";
import { fail, fatal, ok } from "./lib/governance/report.ts";
import { repoRootFrom } from "./lib/paths.ts";

const USAGE = "Usage: check-format-reference.ts [<reference.md>]";

/** The system error code of `error` (`ENOENT`, `EACCES`), or `error` when it carries none. */
function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "error";
}

/** Check the reference named by `args`, or the one generated from the source under `repoDir`. */
function run(args: readonly string[]): number {
  if (args.length > 1) {
    fatal(USAGE);
    return 2;
  }
  let reference: string;
  if (args.length === 0) {
    const envRoot = process.env["CREWRIG_REPO_DIR"];
    const repoDir =
      envRoot !== undefined && envRoot !== ""
        ? envRoot
        : path.resolve(repoRootFrom(import.meta.url));
    const source = path.join(repoDir, "artifacts", "FORMAT.md");
    if (!fs.existsSync(source)) {
      fatal(`missing input: ${source}`);
      return 2;
    }
    try {
      reference = generateFormatReference(fs.readFileSync(source, "utf8"));
    } catch (error) {
      if (!(error instanceof FormatReferenceError)) throw error;
      fail("FAIL artifacts/FORMAT.md malformed-source");
      fatal(error.message);
      return 1;
    }
  } else {
    const file = path.resolve(args[0]);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch (error) {
      fatal(`missing input: ${file} (${codeOf(error)})`);
      return 2;
    }
    if (!stat.isFile()) {
      fatal(`not a regular file: ${file}`);
      return 2;
    }
    try {
      reference = fs.readFileSync(file, "utf8");
    } catch (error) {
      fatal(`unreadable input: ${file} (${codeOf(error)})`);
      return 2;
    }
  }
  const findings = divergenceFindings(reference, FIELD_INVENTORY);
  if (findings.length === 0) {
    ok(
      `OK: the reference agrees with the ${FIELD_INVENTORY.length} fields build reads or validates`,
    );
    return 0;
  }
  for (const finding of findings) {
    fail(`FAIL ${escapeControl(finding.subject)} ${finding.case}`);
    fatal(`  ${escapeControl(finding.message)}`);
  }
  return 1;
}

process.exitCode = run(process.argv.slice(2));
