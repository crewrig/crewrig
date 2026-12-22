// tools-rule-version.ts — the authored `version` of artifacts/core/rules/60-tools.md, for the tests that check
// its deployed marker. Read from the source, so a version bump of the rule does not edit those tests.

import fs from "node:fs";
import path from "node:path";

const FILE = path.resolve(import.meta.dirname, "../../../artifacts/core/rules/60-tools.md");
const match = /^ {2}version: "(\d+\.\d+\.\d+)"$/m.exec(fs.readFileSync(FILE, "utf8"));
if (match?.[1] === undefined) throw new Error(`${FILE}: no authored version`);

export const TOOLS_RULE_VERSION: string = match[1];
