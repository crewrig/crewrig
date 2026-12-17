// dead-instruction-scan.ts — the scan of spec 0319 R11 and R14 ("a scan of the extracted archive finds no occurrence of a
// pattern of R11 that lacks its launcher form"). It knows the patterns of R11 (the task forms of the table of R2, and
// `node scripts/usage-task.ts`), where each one is paired with its launcher form, and which files are out of the scan.
//
// A pattern matches a WHOLE target: the next character is not a letter, a digit, `-`, `_` or `:`, so `task usage:dashboard`
// does not match inside `task usage:dashboard:serve`, which is its own pattern, and a text that merely resembles a target
// (`task usage:capture`, `task harness-curate`) is no match. The scope in which the launcher form must stand:
//   - prose (`.md`): the sentence of the paragraph, or the list item, or the table row, that holds the occurrence;
//   - code and data (everything else): the line of the occurrence or the two lines after it, since a message or a comment
//     wraps, or the occurrence is the first argument of the shared form-deciding function (R11 b), which prints the form
//     that exists where it runs and is the way a module names a command.
// Fixtures under a directory named `evals` or `tests` are outside the scan (R11).

import path from "node:path";

const IMPORT_CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;

/** One pattern of R11: the checkout spelling and the launcher form (without `node crewrig `) that names it. */
export interface Pattern {
  readonly checkout: string;
  readonly launcher: string;
}

/** The task forms of the table of spec 0319 R2, with `task import-<cli>-history` expanded, and `node scripts/usage-task.ts`. */
export const PATTERNS: readonly Pattern[] = [
  ...["doctor", "status", "switch-http", "rotate-token", "repair", "stop", "uninstall-daemon"].map(
    (sub) => ({ checkout: `task mempalace:${sub}`, launcher: `mempalace ${sub}` }),
  ),
  ...IMPORT_CLIS.map((cli) => ({
    checkout: `task import-${cli}-history`,
    launcher: `history import ${cli}`,
  })),
  { checkout: "task prune-transcripts", launcher: "history prune" },
  ...[
    "query",
    "price",
    "task",
    "attribute",
    "prune",
    "inventory",
    "mirror",
    "drain",
    "dashboard",
    "backfill",
  ].map((sub) => ({ checkout: `task usage:${sub}`, launcher: `usage ${sub}` })),
  { checkout: "task usage:dashboard:serve", launcher: "usage dashboard serve" },
  { checkout: "task usage:dashboard:report", launcher: "usage dashboard report" },
  { checkout: "task setup:playwright-mcp", launcher: "machine playwright-mcp" },
  { checkout: "task doctor-shell", launcher: "machine doctor-shell" },
  { checkout: "node scripts/usage-task.ts", launcher: "usage task" },
];

const WHOLE_TARGET_END = "(?![A-Za-z0-9_:-])";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const MATCHERS = PATTERNS.map((pattern) => ({
  pattern,
  checkout: new RegExp(
    `(?<![A-Za-z0-9_./-])${escapeRegExp(pattern.checkout)}${WHOLE_TARGET_END}`,
    "g",
  ),
  launcher: new RegExp(`node crewrig ${escapeRegExp(pattern.launcher)}${WHOLE_TARGET_END}`),
}));

/** The text extensions of the archive that the scan reads; a file of another kind is binary or data of no instruction. */
const TEXT_EXTENSIONS = new Set([
  ".md",
  ".json",
  ".toml",
  ".yml",
  ".yaml",
  ".txt",
  ".ts",
  ".js",
  ".py",
  ".sh",
  ".template",
]);

/** Whether the scan reads this archive path: a text file, and not a fixture under `evals` or `tests` (R11). */
export function isScanned(file: string): boolean {
  const parts = file.split("/");
  if (parts.some((part) => part === "evals" || part === "tests")) return false;
  return TEXT_EXTENSIONS.has(path.posix.extname(file).toLowerCase());
}

export interface DeadInstruction {
  readonly path: string;
  readonly line: number;
  readonly token: string;
}

const SHARED_FUNCTION_ARGUMENT = /\b(?:commandForm|commandLine)\(\s*$/;

/** The text of the paragraph (or list item, or table row) holding line `index`, and the offset of that line in it. */
function proseScope(lines: readonly string[], index: number): { text: string; at: number } {
  const blank = (line: string | undefined): boolean => (line ?? "").trim() === "";
  const marker = /^\s*(?:[-*+]|\d+[.)])\s/;
  const row = /^\s*\|/;
  if (row.test(lines[index] ?? "")) return { text: lines[index] ?? "", at: 0 };
  let start = index;
  while (start > 0 && !blank(lines[start - 1]) && !marker.test(lines[start] ?? "")) start -= 1;
  let end = index + 1;
  while (end < lines.length && !blank(lines[end]) && !marker.test(lines[end] ?? "")) end += 1;
  const before = lines.slice(start, index).join("\n");
  return { text: lines.slice(start, end).join("\n"), at: before === "" ? 0 : before.length + 1 };
}

/** The sentence of `text` that holds the offset: split after `.`, `!` or `?` followed by a space or the end. */
function sentenceAt(text: string, offset: number): string {
  let start = 0;
  for (const match of text.matchAll(/[.!?](?=\s|$)/g)) {
    const end = (match.index ?? 0) + 1;
    if (offset < end) return text.slice(start, end);
    start = end;
  }
  return text.slice(start);
}

/** Every occurrence of a pattern of R11 in `text` that lacks its launcher form, for the archive path `file`. */
export function findDeadInstructions(file: string, text: string): DeadInstruction[] {
  if (!isScanned(file)) return [];
  const prose = path.posix.extname(file).toLowerCase() === ".md";
  const lines = text.split("\n");
  const found: DeadInstruction[] = [];
  lines.forEach((line, index) => {
    for (const { pattern, checkout, launcher } of MATCHERS) {
      checkout.lastIndex = 0;
      for (const match of line.matchAll(checkout)) {
        const at = match.index ?? 0;
        if (!prose && SHARED_FUNCTION_ARGUMENT.test(line.slice(0, at).replace(/["'`]$/, "")))
          continue;
        let scope: string;
        if (prose) {
          const paragraph = proseScope(lines, index);
          scope = sentenceAt(paragraph.text, paragraph.at + at);
          if (
            /^\s*(?:[-*+]|\d+[.)])\s/.test(lines[index] ?? "") ||
            /^\s*\|/.test(lines[index] ?? "")
          )
            scope = paragraph.text;
        } else {
          scope = lines.slice(index, index + 3).join("\n");
        }
        if (!launcher.test(scope))
          found.push({ path: file, line: index + 1, token: pattern.checkout });
      }
    }
  });
  return found;
}
