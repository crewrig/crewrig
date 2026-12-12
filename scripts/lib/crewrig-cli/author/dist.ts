// dist.ts — the compiled outputs of `author check` (spec 0320 R12 (a)): the description cap of each compiled skill and agent
// beneath `dist/org` and `dist/community`, when `build` has run. The outputs are the CLI trees of DESCRIPTION_GLOBS (spec
// 0269 R11) that are not sources. A link on the way to an output, or an output over the size bound, is a finding and is
// not read, as for a source.

import fs from "node:fs";
import path from "node:path";

import {
  DESCRIPTION_GLOBS,
  MAX_DESCRIPTION_CHARS,
  readDescription,
} from "../../governance/description-length.ts";
import { ORGANIZATION_TIERS } from "../../setup/org-roots.ts";
import type { YamlNamespace } from "../../skill-quality/types.ts";
import { fileFindings, linkOn, symlinkFinding } from "./components.ts";
import type { Finding } from "./output.ts";

const OUTPUT_GLOBS = DESCRIPTION_GLOBS.filter((glob) => !glob.startsWith("artifacts/"));

/** The component an output belongs to: the directory of a skill (`.claude/skills/<name>/SKILL.md`), the file of an agent. */
function componentOf(rel: string): string {
  return (rel.split("/")[2] ?? "").replace(/\.md$/, "");
}

/** The description findings of the compiled outputs of each tier whose component `wanted` selects. */
export function outputFindings(
  orgDir: string,
  yaml: YamlNamespace,
  wanted: (name: string) => boolean,
): Finding[] {
  const out: Finding[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    const root = `dist/${tier}`;
    const link = linkOn(orgDir, root);
    if (link !== undefined) {
      out.push(symlinkFinding(link));
      continue;
    }
    if (fs.statSync(path.join(orgDir, root), { throwIfNoEntry: false })?.isDirectory() !== true) {
      continue;
    }
    const files = fs
      .globSync(OUTPUT_GLOBS, { cwd: path.join(orgDir, root) })
      .map((rel) => rel.split(path.sep).join("/"))
      .sort();
    for (const rel of files) {
      if (!wanted(componentOf(rel))) continue;
      const file = `${root}/${rel}`;
      const blocked = fileFindings(orgDir, file);
      if (blocked.length > 0) {
        out.push(...blocked);
        continue;
      }
      const description = readDescription(fs.readFileSync(path.join(orgDir, file), "utf8"), yaml);
      const length = description === null ? 0 : [...description.trim()].length;
      if (length > MAX_DESCRIPTION_CHARS) {
        out.push({
          severity: "error",
          file,
          rule: "description-length",
          message: `description is ${length} characters; the cap is ${MAX_DESCRIPTION_CHARS}`,
        });
      }
    }
  }
  return out;
}
