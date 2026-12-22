// cli-tool-names.ts — a shipped Markdown source that names a CLI-specific tool introduces its
// equivalents on every host CLI (issue #2540). A tool named alone in one CLI's
// spelling tells the other CLIs nothing to do.
//
// Usage: evaluateCliToolNames(root) -> { code, stdout, stderr }
// A name counts only as an inline code span whose content is the name, optionally followed by
// `(` or a space and arguments. Frontmatter and fenced code blocks are blanked before the scan, so
// line numbers refer to the original file. CRLF is read as LF. A paragraph is a block between blank
// lines. For a row a file names, the file passes when one paragraph that names a tool of the row
// either names every tool of the row (only when no CLI is null) or holds the word "equivalent" or
// "equivalents" and the word "CLI" or "CLIs" at most 20 characters apart, in either order (the gap
// is the characters between the two words, after whitespace is flattened). One finding per file and
// row, at the first mention.
// Exit codes: 0 no finding (notices may be printed); 1 at least one finding; 2 no Markdown file
// can be scanned, or a file cannot be read (fail closed). A stale or gone exception prints a notice
// and never changes the code.
// Finding-line format: `cli-tool-names: <repo-relative path>:<line>: <tool> ...; paste "<wording>"`.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { findFiles } from "./walk.ts";

export interface ToolRow {
  /** The purpose, a noun phrase: "the <purpose> tool" is the wording of a finding. */
  readonly purpose: string;
  readonly claude: string | null;
  readonly gemini: string | null;
  readonly copilot: string | null;
  readonly antigravity: string | null;
  /** Where the names are recorded. */
  readonly source: string;
}

/** A named exception: `file` may name the row's tools without the equivalents, for `reason`. */
export interface Exception {
  readonly file: string;
  readonly purpose: string;
  readonly reason: string;
}

export interface CliToolNamesOutcome {
  code: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

export const TOOL_ROWS: readonly ToolRow[] = [
  {
    purpose: "structured question",
    claude: "AskUserQuestion",
    gemini: "ask_user",
    copilot: "ask_user",
    antigravity: "ask_question",
    source: "docs/cli-matrix/rows/27b.md",
  },
  {
    purpose: "agent messaging",
    claude: "SendMessage",
    gemini: null,
    copilot: null,
    antigravity: "send_message",
    source: "scripts/lib/build-components/agent-tools.ts",
  },
  {
    purpose: "skill loading",
    claude: "Skill",
    gemini: "activate_skill",
    copilot: null,
    antigravity: null,
    source: "scripts/lib/build-components/agent-tools.ts",
  },
];

export const EXCEPTIONS: readonly Exception[] = [
  {
    file: "artifacts/core/skills/init-team/SKILL.md",
    purpose: "structured question",
    reason:
      "SKILL.md source outside the #2540 edit scope; its interview names AskUserQuestion only",
  },
  {
    file: "artifacts/core/skills/init-expertise/SKILL.md",
    purpose: "structured question",
    reason:
      "SKILL.md source outside the #2540 edit scope; its interview names AskUserQuestion only",
  },
  {
    file: "artifacts/core/agents/pr-reviewer/AGENT.md",
    purpose: "agent messaging",
    reason: "AGENT.md source outside the #2540 edit scope; #2373 removes SendMessage from it",
  },
  {
    file: "artifacts/core/agents/security/AGENT.md",
    purpose: "skill loading",
    reason: "AGENT.md source outside the #2540 edit scope; names Skill without an equivalent",
  },
];

/** The trees scanned for `.md` files, repo-relative. */
const ROOTS = [
  "artifacts/core",
  "artifacts/library",
  "config/level",
  "config/expertise",
  "config/teams",
  "extensions/core",
  "extensions/library",
  "extension-skeleton",
];
const SKIPPED_DIRS = new Set(["evals", "dist", "node_modules"]);
const SKIPPED_FILE = "EXTENSION-FORMAT.md";

const CLIS = [
  ["claude", "Claude Code"],
  ["gemini", "Gemini CLI"],
  ["copilot", "Copilot CLI"],
  ["antigravity", "Antigravity CLI"],
] as const;

/** An inline code span: the backtick run, its content, the same run. */
const CODE_SPAN = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g;

interface Block {
  /** Line of the block's first line, 1-based, in the original file. */
  readonly line: number;
  readonly text: string;
}

interface Mention {
  readonly line: number;
  readonly tool: string;
}

const isDirectory = (abs: string): boolean => existsSync(abs) && statSync(abs).isDirectory();

function isSource(rel: string): boolean {
  if (!rel.endsWith(".md") || path.posix.basename(rel) === SKIPPED_FILE) return false;
  return !rel
    .split("/")
    .slice(0, -1)
    .some((seg) => SKIPPED_DIRS.has(seg));
}

/** The files under the rule, repo-relative, in scan order: the roots, then config/*.md.template. */
export function scannedFiles(root: string): string[] {
  const out: string[] = [];
  for (const dir of ROOTS) {
    const abs = path.join(root, dir);
    if (isDirectory(abs)) {
      for (const rel of findFiles(abs, isSource)) out.push(`${dir}/${rel}`);
    }
  }
  const config = path.join(root, "config");
  if (isDirectory(config)) {
    for (const name of readdirSync(config).sort()) {
      if (name.endsWith(".md.template") && statSync(path.join(config, name)).isFile()) {
        out.push(`config/${name}`);
      }
    }
  }
  return out;
}

/**
 * The lines of a file with frontmatter and fenced code blocks blanked, so that line numbers are
 * those of the original file. CRLF is read as LF.
 */
function maskedLines(text: string): string[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const close = lines.findIndex((line, i) => i > 0 && /^---\s*$/.test(line));
  if (lines[0] === "---" && close > 0) {
    for (let i = 0; i <= close; i += 1) lines[i] = "";
  }
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    // A backtick fence's info string holds no backtick (CommonMark), so an inline span does not open one.
    const open = /^\s*(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(lines[i]);
    if (fence === null) {
      if (open) {
        fence = open[1] ?? open[2];
        lines[i] = "";
      }
      continue;
    }
    const sameKind = new RegExp(`^\\s*${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`);
    if (sameKind.test(lines[i])) fence = null;
    lines[i] = "";
  }
  return lines;
}

/** The paragraphs: blocks of lines separated by blank lines. */
function paragraphs(lines: string[]): Block[] {
  const out: Block[] = [];
  let start = 0;
  let current: string[] = [];
  lines.forEach((line, i) => {
    if (line.trim() === "") {
      if (current.length > 0) out.push({ line: start + 1, text: current.join("\n") });
      current = [];
      return;
    }
    if (current.length === 0) start = i;
    current.push(line);
  });
  if (current.length > 0) out.push({ line: start + 1, text: current.join("\n") });
  return out;
}

const codeSpans = (text: string): { at: number; content: string }[] =>
  [...text.matchAll(CODE_SPAN)].map((m) => ({ at: m.index, content: m[2] }));

/** The row name a code span content names, or undefined: the name, then end, `(` or a space. */
const toolOf = (content: string, names: readonly string[]): string | undefined =>
  names.find(
    (name) => content === name || content.startsWith(`${name}(`) || content.startsWith(`${name} `),
  );

const namesOf = (row: ToolRow): string[] =>
  CLIS.map(([key]) => row[key]).filter((name): name is string => name !== null);

/** The most characters allowed between the fallback words equivalent(s) and CLI(s). */
const FALLBACK_GAP = 20;

/** True when equivalent or equivalents and CLI or CLIs sit at most FALLBACK_GAP characters apart. */
function nearWords(flat: string): boolean {
  const spans = (re: RegExp): [number, number][] =>
    [...flat.matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
  const equivalents = spans(/\bequivalents?\b/gi);
  const clis = spans(/\bCLIs?\b/g);
  return equivalents.some(([eStart, eEnd]) =>
    clis.some(([cStart, cEnd]) => (eStart >= cEnd ? eStart - cEnd : cStart - eEnd) <= FALLBACK_GAP),
  );
}

/** The first mention of `row` that no paragraph introduces, or null when the row passes. */
function unintroduced(blocks: Block[], row: ToolRow): Mention | null {
  const names = namesOf(row);
  const everyCli = names.length === CLIS.length;
  let first: Mention | null = null;
  for (const block of blocks) {
    const spans = codeSpans(block.text);
    const mentions: Mention[] = [];
    for (const span of spans) {
      const tool = toolOf(span.content, names);
      if (tool === undefined) continue;
      const line = block.line + (block.text.slice(0, span.at).match(/\n/g)?.length ?? 0);
      mentions.push({ line, tool });
    }
    if (mentions.length === 0) continue;
    first ??= mentions[0];
    const flat = block.text.replace(/\s+/g, " ");
    const namesAll =
      everyCli && names.every((name) => spans.some((s) => toolOf(s.content, [name]) !== undefined));
    const fallback = nearWords(flat);
    if (namesAll || fallback) return null;
  }
  return first;
}

const hasNullCli = (row: ToolRow): boolean => CLIS.some(([key]) => row[key] === null);

/** The pasteable wording of a row: its names grouped by name, and the generic fallback if a CLI has none. */
export function wordingOf(row: ToolRow): string {
  const groups = new Map<string, string[]>();
  for (const [key, label] of CLIS) {
    const name = row[key];
    if (name !== null) groups.set(name, [...(groups.get(name) ?? []), label]);
  }
  const list = [...groups].map(([name, clis]) => `\`${name}\` on ${joinAnd(clis)}`).join(", ");
  const fallback = hasNullCli(row) ? " or the host CLI's equivalent" : "";
  return `the ${row.purpose} tool (${list})${fallback}`;
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const exceptionKey = (file: string, purpose: string): string => `${file}\u0000${purpose}`;

/** A notice for an exception that no longer applies: its file is gone, or the row passes there. */
function noticeOf(root: string, e: Exception): string {
  const why = existsSync(path.join(root, e.file))
    ? "the row passes or is not named there"
    : "the file is gone";
  return `notice: exception no longer needed: ${e.file} (${e.purpose}); ${why}`;
}

export function evaluateCliToolNames(root: string): CliToolNamesOutcome {
  const files = scannedFiles(root);
  if (files.length === 0) {
    return { code: 2, stdout: "", stderr: `Error: no Markdown file to scan under ${root}\n` };
  }
  const findings: string[] = [];
  const applied = new Set<string>();
  try {
    for (const rel of files) {
      const blocks = paragraphs(maskedLines(readFileSync(path.join(root, rel), "utf8")));
      for (const row of TOOL_ROWS) {
        const first = unintroduced(blocks, row);
        if (first === null) continue;
        const key = exceptionKey(rel, row.purpose);
        if (EXCEPTIONS.some((e) => exceptionKey(e.file, e.purpose) === key)) {
          applied.add(key);
          continue;
        }
        findings.push(
          `cli-tool-names: ${rel}:${first.line}: \`${first.tool}\` (${row.purpose}) is named without ` +
            `its CLI equivalents; paste "${wordingOf(row)}" (source ${row.source})`,
        );
      }
    }
  } catch (err) {
    return { code: 2, stdout: "", stderr: `Error: ${(err as Error).message}\n` };
  }
  const notices = EXCEPTIONS.filter((e) => !applied.has(exceptionKey(e.file, e.purpose))).map((e) =>
    noticeOf(root, e),
  );
  if (findings.length > 0)
    return { code: 1, stdout: `${[...findings, ...notices].join("\n")}\n`, stderr: "" };
  const summary =
    `OK: ${files.length} Markdown file(s) scanned against ${TOOL_ROWS.length} tool row(s); ` +
    `${applied.size} exception(s) applied`;
  return { code: 0, stdout: `${[...notices, summary].join("\n")}\n`, stderr: "" };
}
