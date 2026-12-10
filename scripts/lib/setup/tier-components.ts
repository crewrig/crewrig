// tier-components.ts — the skills and agents a tier compiles, each with the name it is installed under and the source
// it comes from (spec 0315 delta-04 R17, R25; security pass of PR #2275, S1 and S3).
//
// The compile installs a component under the `name` of its front matter, which need not be its folder's name: a skill
// in `skills/my-dir/` with `name: other` lands in `skills/other/`. The install record therefore takes the source of a
// placement from this index, read with the YAML reader of the compile, never from the installed name. The same index
// lets the preflight refuse an organization component whose installed name is the name of a framework component that
// every run installs (an `init-*` skill, a component of the `library` tier) once case and Unicode normalization are
// ignored, since on APFS and NTFS the two would share one directory.

import fs from "node:fs";
import path from "node:path";

import { readTextLf } from "../line-endings.ts";
import { frontmatterOfText } from "../render-command.ts";
import { createYamlText, toYamlLib } from "../yaml-text.ts";
import { foldKey, sourceKey } from "./install-record.ts";
import { ORGANIZATION_TIERS } from "./org-roots.ts";
import { DISTRIBUTION_SKILLS } from "./steps-distribution.ts";

/** One compiled component: what it installs as (`kind`, `name`) and its source, relative to the root it was read in. */
export interface TierComponent {
  readonly kind: "skill" | "agent";
  readonly name: string;
  readonly source: string;
}

/** The entries a shell `*` glob matches in `dir` (no hidden names), in code-unit order. */
function entriesOf(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith("."))
      .sort();
  } catch {
    return [];
  }
}

/** The front-matter `name` of `file`, or `undefined` when the file is absent, unparseable or has none. */
function nameOf(yaml: ReturnType<typeof createYamlText>, file: string): string | undefined {
  try {
    const name = yaml.plain(yaml.parse(frontmatterOfText(readTextLf(file))), "name");
    return name === "" || name === "null" ? undefined : name;
  } catch {
    return undefined;
  }
}

/**
 * The skills (`skills/<dir>/SKILL.md`, and `commands/<file>.md`, which compile as skills) and agents
 * (`agents/<dir>/AGENT.md`) of `artifacts/<tier>/` under `root`, read with the vendored js-yaml namespace `yamlNs`.
 */
export function tierComponents(root: string, tier: string, yamlNs: unknown): TierComponent[] {
  const yaml = createYamlText(toYamlLib(yamlNs));
  const base = `artifacts/${tier}`;
  const found: TierComponent[] = [];
  const add = (kind: TierComponent["kind"], source: string, file: string): void => {
    const name = nameOf(yaml, path.join(root, ...source.split("/"), file));
    if (name !== undefined) found.push({ kind, name, source });
  };
  for (const dir of entriesOf(path.join(root, base, "skills")))
    add("skill", `${base}/skills/${dir}`, "SKILL.md");
  for (const file of entriesOf(path.join(root, base, "commands")))
    if (file.endsWith(".md")) add("skill", `${base}/commands/${file}`, "");
  for (const dir of entriesOf(path.join(root, base, "agents")))
    add("agent", `${base}/agents/${dir}`, "AGENT.md");
  return found;
}

/** Every organization component of both tiers, keyed by `sourceKey`, to its source in the organization directory. */
export function tierSources(orgDir: string, yamlNs: unknown): Map<string, string> {
  const sources = new Map<string, string>();
  for (const tier of ORGANIZATION_TIERS)
    for (const c of tierComponents(orgDir, tier, yamlNs)) {
      const key = sourceKey(tier, c.kind, c.name);
      if (!sources.has(key)) sources.set(key, c.source);
    }
  return sources;
}

/**
 * The problems of the organization components whose installed name is, ignoring case and Unicode normalization, the
 * name of an `init-*` skill or of a `library` component of the version root (spec 0315 R17, R25).
 */
export function frameworkNameProblems(
  orgDir: string,
  versionRoot: string,
  yamlNs: unknown,
): string[] {
  const reserved = new Map<string, string>();
  for (const name of DISTRIBUTION_SKILLS) reserved.set(foldKey(name), name);
  for (const c of tierComponents(versionRoot, "library", yamlNs))
    reserved.set(foldKey(c.name), c.name);
  const problems: string[] = [];
  for (const tier of ORGANIZATION_TIERS)
    for (const c of tierComponents(orgDir, tier, yamlNs)) {
      const framework = reserved.get(foldKey(c.name));
      if (framework !== undefined)
        problems.push(
          `${c.source}: the ${c.kind} name '${c.name}' is the framework's '${framework}' once case is ignored; the two would share one installed directory, so rename it`,
        );
    }
  return problems;
}
