// mappings.ts — the mapping files of `author check` (spec 0320 R12 (e)). Each `model-mappings/<target>.org.yml` of the
// organization directory is checked by `checkFile` with the arguments the preflight of `build` and `setup` passes to it
// (spec 0315 delta-05 R29): the file, its target, `isOrg` true and the failure callback. Once the checker accepts the
// file, `mappingSafetyProblems` runs as the preflight runs it (spec 0315 delta-04 R17), so that a mapping `build` refuses
// is never a pass. A file that is absent is not checked. A finding names the file by its organization path and carries
// the checker's own rule id in its message.

import fs from "node:fs";
import path from "node:path";

import { checkFile } from "../../model-mappings/check-file.ts";
import type { Fail } from "../../model-mappings/types.ts";
import { mappingSafetyProblems } from "../../setup/org-mapping-safety.ts";
import { fileFindings } from "./components.ts";
import type { Finding } from "./output.ts";

/** The four CLIs whose organization mapping file the checker reads (spec 0315 R22). */
export const MAPPING_TARGETS: readonly string[] = ["claude", "gemini", "copilot", "antigravity"];

/**
 * The findings of the mapping files of the organization directory `orgDir`. `versionRoot` holds the framework mapping
 * that the safety problems compare with, and `yaml` is the js-yaml namespace the version root vendors.
 */
export function mappingFindings(orgDir: string, versionRoot: string, yaml: unknown): Finding[] {
  const out: Finding[] = [];
  for (const target of MAPPING_TARGETS) {
    const rel = `model-mappings/${target}.org.yml`;
    const blocked = fileFindings(orgDir, rel);
    if (blocked.length > 0) {
      out.push(...blocked);
      continue;
    }
    const file = path.join(orgDir, rel);
    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile() !== true) continue;
    const fail: Fail = (id, message) => {
      out.push({
        severity: "error",
        file: rel,
        rule: "model-mapping",
        message: `${id} ${message}`,
      });
    };
    const before = out.length;
    try {
      checkFile(file, target, true, fail);
      if (out.length > before) continue;
      for (const problem of mappingSafetyProblems({ yaml, file, rel, target, versionRoot })) {
        const prefix = `${rel}: `;
        out.push({
          severity: "error",
          file: rel,
          rule: "model-mapping",
          message: problem.startsWith(prefix) ? problem.slice(prefix.length) : problem,
        });
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      out.push({
        severity: "error",
        file: rel,
        rule: "model-mapping",
        message: text.split(file).join(rel).split("\n")[0] ?? "",
      });
    }
  }
  return out;
}
