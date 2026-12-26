// check-list.ts — the list file of `author check` (spec 0331 R13, R17): CREWRIG-COMPONENTS.md, checked in the run without
// component names. An organization without the file is checked as before: the file is looked up before anything else,
// and the index is read only when the file exists.

import fs from "node:fs";
import path from "node:path";

import { readTextLf } from "../../line-endings.ts";
import { COMPONENTS_FILE } from "../components/index-file.ts";
import { computeList } from "../components/list.ts";
import type { Finding } from "./output.ts";

export interface ListFileFindings {
  readonly findings: Finding[];
  readonly notices: string[];
}

function listFinding(message: string): Finding {
  return { severity: "error", file: COMPONENTS_FILE, rule: "components-list", message };
}

/**
 * The list file of `orgDir` (spec 0331 R13, R17): absent, a notice that names the command that writes it; a link or a
 * non-regular file, a file that differs from the list of the pinned version (its CRLF folded first), or a list that
 * cannot be computed, each an error that names the command or the offending file.
 */
export async function listFile(versionRoot: string, orgDir: string): Promise<ListFileFindings> {
  const target = path.join(orgDir, COMPONENTS_FILE);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat === undefined)
    return {
      findings: [],
      notices: [`author check: ${COMPONENTS_FILE} is absent; node crewrig components writes it.`],
    };
  if (stat.isSymbolicLink() || !stat.isFile())
    return {
      findings: [
        listFinding(
          "the list file is a link or not a regular file; remove it and run node crewrig components",
        ),
      ],
      notices: [],
    };
  const result = await computeList({
    versionRoot,
    orgDir,
    env: process.env,
    platform: process.platform,
  });
  if (!result.ok)
    return {
      findings: result.problems.map((problem) =>
        listFinding(`the list cannot be checked: ${problem}`),
      ),
      notices: [],
    };
  if (readTextLf(target) === result.text) return { findings: [], notices: [] };
  return {
    findings: [
      listFinding(
        "the list file differs from the list of the pinned version; run node crewrig components and commit the file",
      ),
    ],
    notices: [],
  };
}
