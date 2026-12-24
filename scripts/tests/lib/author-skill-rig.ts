// author-skill-rig.ts — the helpers of crewrig-author-skill.test.ts (spec 0320 R5, R7 to R10, R21; spec 0324 R22): the
// compiled skill in the archive, the two self-containment rules run on it, the field tables of the format reference, and
// the scaffold script run from the extracted version root. Nothing here reads the checkout's `dist/`: the suite builds it.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import type { ShippedFile } from "../../lib/framework-release/manifest.ts";
import { findSelfContainedViolations } from "../../lib/framework-release/self-contained.ts";
import { findReferencePathViolations } from "../../lib/format-reference/self-contained.ts";
import { NO_TYPELESS_WARNING, REPO } from "./launcher-rig.ts";
import type { CliName } from "./org-rig.ts";
import type { TarRecord } from "./tar-reader.ts";

/** The skill as a source of the library tier (spec 0320 R7). */
export const SKILL = "org-authoring";
export const SKILL_SOURCE = `artifacts/library/skills/${SKILL}`;
export const SOURCE_DIR = path.join(REPO, SKILL_SOURCE);

/** The folder beside `dist/library` in which each CLI's compile puts the skill (the layout of the library build). */
export const CLI_FOLDER: Readonly<Record<CliName, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".github",
  antigravity: ".agents",
};

/** The format reference the archive ships beneath `dist/reference/` (spec 0320 R4). */
export const REFERENCE = "dist/reference/organization-format.md";

/** The four per-type references of spec 0320 R8: skill, agent, command and the organization hook. */
export const REFERENCE_FILES = ["skill.md", "agent.md", "command.md", "hook.md"] as const;

/** The phrases that the procedure of SKILL.md must carry (spec 0320 R10). */
export const PROCEDURE_PHRASES = [
  "node crewrig author format",
  "cannot be read",
  "crewrig.pin.json",
  "Write no component from memory",
  "node crewrig author check <name>",
  "node crewrig build",
  "not done",
  "does not cover a hook",
  "is not a failure",
];

/** The (type, name) pairs that the scaffold refuses (spec 0320 R10): traversal, case, separators, length, control bytes. */
export const UNSAFE_NAMES: readonly (readonly [string, string])[] = [
  ["skill", "../escape"],
  ["skill", "a/b"],
  ["skill", "Upper"],
  ["skill", "-lead"],
  ["skill", "trail-"],
  ["skill", "double--hyphen"],
  ["skill", "dot.name"],
  ["skill", ""],
  ["skill", "a".repeat(65)],
  ["skill", "bad\u0001name"],
  ["agent", ".."],
  ["hook", "1digit"],
  ["hook", "a".repeat(41)],
];

/** The text of a file of the skill source in the checkout. */
export const sourceText = (rel: string): string =>
  fs.readFileSync(path.join(SOURCE_DIR, rel), "utf8");

/** The skill folder of `cli` beneath an extracted version root: where the library build puts the compiled skill. */
export function skillDirOf(root: string, cli: CliName): string {
  return path.join(root, "dist", "library", CLI_FOLDER[cli], "skills", SKILL);
}

/** The files of the skill compiled for `cli` in the archive, relative to its skill folder, `/`-separated. */
export function compiledSkillFiles(records: readonly TarRecord[], cli: CliName): string[] {
  const prefix = `dist/library/${CLI_FOLDER[cli]}/skills/${SKILL}/`;
  return records
    .filter((record) => record.type === "file" && record.path.includes(prefix))
    .map((record) => record.path.slice(record.path.indexOf(prefix) + prefix.length));
}

/** The archive root of the skill: the production rule resolves a `scripts/` path only beneath a component root. */
const COMPONENT = `dist/library/.claude/skills/${SKILL}`;

/**
 * Whether a token names a file of the skill (spec 0320 R5: a path relative to the skill's own root). The format rule has
 * no root, so the rig gives it one here: the normalised token stays in `dir` and is an existing file.
 */
function namesOwnFile(dir: string, token: string): boolean {
  const rel = path.posix.normalize(token);
  if (rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel)) return false;
  const abs = path.join(dir, rel);
  return fs.existsSync(abs) && fs.statSync(abs).isFile();
}

/** The findings of the format rule as one line each: the file, its line and the token, without the own-file tokens. */
export function formatRuleFindings(dir: string, rels: readonly string[]): string[] {
  return rels.flatMap((rel) =>
    findReferencePathViolations(fs.readFileSync(path.join(dir, rel), "utf8"))
      .filter((violation) => !namesOwnFile(dir, violation.token))
      .map((violation) => `${rel}:${violation.line} ${violation.token}`),
  );
}

/** The findings of the spec 0318 R5 rule on the same files of `dir`, read as archive paths beneath the skill root. */
export function contractRuleFindings(dir: string, rels: readonly string[]): string[] {
  const files: ShippedFile[] = rels.map((rel) => ({
    path: `${COMPONENT}/${rel}`,
    abs: path.join(dir, rel),
    mode: 0o644,
  }));
  return findSelfContainedViolations(files, [], [], []).findings.map(
    (finding) => `${path.posix.relative(COMPONENT, finding.path)}:${finding.line} ${finding.token}`,
  );
}

/** Whether a line of Markdown is a table row. */
function isRow(line: string): boolean {
  return line.trim().startsWith("|");
}

/** The cells of a table row, without the outer pipes. */
function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** Whether `line` is the separator row of a table, `|---|---|`. */
function isSeparator(line: string | undefined): boolean {
  return line !== undefined && /^\s*\|[\s:|-]+\|\s*$/.test(line);
}

/**
 * The body rows of the field tables of `reference` (spec 0320 R22 (a)): each table whose header row begins with the cell
 * `Field` or `Key` followed by the cell `Type`. Each row is returned trimmed, as the text reads.
 */
export function fieldRowsOf(reference: string): string[] {
  const lines = reference.split("\n");
  const rows: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = lines[i] ?? "";
    if (!isRow(header) || !isSeparator(lines[i + 1])) continue;
    const cells = cellsOf(header);
    if (!["Field", "Key"].includes(cells[0] ?? "") || cells[1] !== "Type") continue;
    let j = i + 2;
    while (j < lines.length && isRow(lines[j] ?? "")) {
      rows.push((lines[j] ?? "").trim());
      j += 1;
    }
    i = j - 1;
  }
  return rows;
}

/** The body rows of the first table under the heading `title` of `reference` (the manifest key table of a hook). */
export function tableRowsUnder(reference: string, title: string): string[] {
  const lines = reference.split("\n");
  const start = lines.findIndex((line) => line.replace(/^#+\s*/, "").trim() === title);
  if (start < 0) return [];
  const rows: string[] = [];
  let inTable = false;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^#{1,6}\s/.test(line)) break;
    if (!inTable && isRow(line) && isSeparator(lines[i + 1])) {
      inTable = true;
      i += 1;
      continue;
    }
    if (inTable && isRow(line)) rows.push(line.trim());
    if (inTable && !isRow(line)) break;
  }
  return rows;
}

/** The lines of `dir` (the skill source) that copy a field row or a hook manifest row of `reference`, as `file: row`. */
export function copiedRows(reference: string, dir: string): string[] {
  const rows = [...fieldRowsOf(reference), ...tableRowsUnder(reference, "Hook manifest")];
  return filesUnder(dir).flatMap((rel) => {
    const text = fs.readFileSync(path.join(dir, rel), "utf8");
    const lines = new Set(text.split("\n").map((line) => line.trim()));
    return rows.filter((row) => lines.has(row)).map((row) => `${rel}: ${row}`);
  });
}

/** The slugs that a text names with `--section <slug>`, in order. */
export function citedSlugs(text: string): string[] {
  return [...text.matchAll(/--section ([a-z0-9-]+)/g)].map((match) => match[1] ?? "");
}

/** The scaffold script of the skill compiled for `cli` beneath an extracted version root. */
export function scaffoldOf(root: string, cli: CliName): string {
  return path.join(skillDirOf(root, cli), "scripts", "scaffold.ts");
}

/** Run the scaffold script from `cwd` (the organization directory) with `args`, in the rig's environment. */
export function runScaffold(
  script: string,
  cwd: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
): { code: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, [NO_TYPELESS_WARNING, script, ...args], {
    cwd,
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

const SCAFFOLD_SPAN = /`(node <skill-dir>\/scripts\/scaffold\.ts[^`]*)`/g;

/** The scaffold commands that the SKILL.md of `dir` documents, as written: its code spans that start with the form. */
export function documentedScaffoldCommands(dir: string): string[] {
  const text = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
  return [...text.matchAll(SCAFFOLD_SPAN)].map((match) => match[1] ?? "");
}

/** Run a documented command from `cwd` with no shell: the rig's Node stands for `node`, and each `<key>` of a token takes `values[key]`. */
export function runDocumented(
  command: string,
  values: Readonly<Record<string, string>>,
  cwd: string,
  env: Record<string, string | undefined>,
) {
  const argv = command
    .split(" ")
    .slice(1)
    .map((token) => token.replace(/<([a-z-]+)>/g, (whole, key: string) => values[key] ?? whole));
  const run = spawnSync(process.execPath, [NO_TYPELESS_WARNING, ...argv], {
    cwd,
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
  return { argv, code: run.status, stderr: run.stderr };
}

/** Run a scaffolded hook script with `input` on stdin, from its own folder, in the rig's environment. */
export function runHookScript(
  file: string,
  input: unknown,
  env: Record<string, string | undefined>,
) {
  return spawnSync(process.execPath, [file], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: env as NodeJS.ProcessEnv,
    cwd: path.dirname(file),
  });
}

/** The files beneath `dir`, relative to it and sorted by the walk, `/`-separated. */
export function filesUnder(dir: string, prefix = ""): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${prefix}${entry.name}`;
    return entry.isDirectory() ? filesUnder(path.join(dir, entry.name), `${rel}/`) : [rel];
  });
}

/** The lines of the frontmatter of a Markdown file: the text between its first two `---` lines, without blank lines. */
export function frontmatterOf(text: string): string[] {
  const [, block = ""] = text.replace(/\r\n/g, "\n").split("---\n");
  return block.split("\n").filter((line) => line !== "");
}

/** The phrases of PROCEDURE_PHRASES that `text` does not carry (spec 0320 R10): an empty list is the pass. */
export function missingPhrases(text: string): string[] {
  return PROCEDURE_PHRASES.filter((phrase) => !text.includes(phrase));
}

/** The slugs that the files beneath `dir` name with `--section`, in the order of the walk. */
export function citedSlugsIn(dir: string): string[] {
  return filesUnder(dir).flatMap((rel) => citedSlugs(fs.readFileSync(path.join(dir, rel), "utf8")));
}

/** The JSON object of a manifest file. */
export function manifestOf(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

/** The fixture of spec 0318 R5: `scripts/x.ts` is held by the fixture folder, `scripts/gone.ts` is not; FIXTURE_FINDINGS. */
export const FIXTURE_TEXT = [
  "Keep `docs/x.md` and specs/0320.md, AGENTS.md, artifacts/community/skills/a, scripts/build.ts and scripts/gone.ts out.",
  "Allowed: artifacts/org/skills/a/SKILL.md, crewrig.pin.json, node crewrig author format and scripts/x.ts.",
  "",
].join("\n");
export const FIXTURE_FINDINGS = [
  "SKILL.md:1 docs/x.md",
  "SKILL.md:1 specs/0320.md",
  "SKILL.md:1 AGENTS.md",
  "SKILL.md:1 artifacts/community/skills/a",
  "SKILL.md:1 scripts/build.ts",
  "SKILL.md:1 scripts/gone.ts",
];
