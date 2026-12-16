// check-scripting-conventions.ts — the scripting-conventions greps of docs/scripting-conventions.md: Rule 3 (a
// chained-test exit pattern) and Rule 1 (a bare or broad except clause), over scripts/ and hooks/ (issue #2321,
// step 5b). The TypeScript form of the former grep-anti-patterns task body: the same two patterns read line by
// line as grep read them, the same roots, and the same exclusion of lines that carry `acknowledged-exception:`.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-scripting-conventions.ts
// CREWRIG_REPO_DIR overrides the repository root (default: the parent of scripts/).
//
// Exit: 0 clean, 1 a violation, 2 a file or directory that cannot be read.
// Output (stdout): `Rule 3 clean.` and `Rule 1 clean.` when clean. Otherwise the `::error::Rule N violation`
// line, then one `path:line:text` line per hit. Rule 3 runs first and stops the run on a hit, as the former job did.
// Only regular files are read; symbolic links are not followed; a file with a NUL byte or with bytes that are not
// UTF-8 is binary and yields no line (grep prints no line for it either).

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The directories scanned, relative to the repository root. */
export const SCAN_ROOTS: readonly string[] = ["scripts", "hooks"];

const EXCEPTION_TAG = "acknowledged-exception:";
const DOC = "(see docs/scripting-conventions.md)";

export interface Rule {
  readonly pattern: RegExp;
  readonly violation: string;
  readonly clean: string;
}

/** The rules in the order they run. A hit in an earlier rule ends the run. */
export const RULES: readonly Rule[] = [
  {
    // Chained test, one `&&` chain, then `exit N`; the test is `[` or `[[` up to the first closing bracket.
    pattern: /\[\[?[^\]]*\]\]?[ \t\v\f\r]+&&[ \t\v\f\r]+.*&&[ \t\v\f\r]+exit[ \t\v\f\r]+[0-9]+/s,
    violation: `Rule 3 violation — chained-test exit pattern ${DOC}`,
    clean: "Rule 3 clean.",
  },
  {
    // A bare clause, or the clause naming Exception or BaseException with an optional `as` name. `\w` reads as
    // letters, decimal digits and underscore, as GNU grep reads it in a UTF-8 locale.
    pattern:
      /except[ \t\v\f\r]*:|except[ \t\v\f\r]+(Exception|BaseException)[ \t\v\f\r]*(as[ \t\v\f\r]+[\p{L}\p{Nd}_]+)?[ \t\v\f\r]*:/u,
    violation: `Rule 1 violation — bare/broad except ${DOC}`,
    clean: "Rule 1 clean.",
  },
];

/** A text file read under a scanned root; `path` is repository-relative with `/` separators. */
export interface ScannedFile {
  readonly path: string;
  readonly text: string;
}

/** The hits of one rule in one file, formatted as `path:line:text`; a line with the exception tag is not a hit. */
export function hitLines(rule: Rule, file: ScannedFile): string[] {
  const hits: string[] = [];
  file.text.split("\n").forEach((line, index) => {
    if (!rule.pattern.test(line)) return;
    const formatted = `${file.path}:${index + 1}:${line}`;
    if (!formatted.includes(EXCEPTION_TAG)) hits.push(formatted);
  });
  return hits;
}

/** The report lines and the exit code for the files, rules in order; the first rule with a hit ends the run. */
export function evaluate(files: readonly ScannedFile[]): { code: 0 | 1; lines: string[] } {
  const lines: string[] = [];
  for (const rule of RULES) {
    const hits = files.flatMap((file) => hitLines(rule, file));
    if (hits.length > 0) {
      return { code: 1, lines: [...lines, `::error::${rule.violation}`, ...hits] };
    }
    lines.push(rule.clean);
  }
  return { code: 0, lines };
}

/** The text grep would read from a file, or undefined for a binary file. */
function readText(absPath: string): string | undefined {
  const bytes = fs.readFileSync(absPath);
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function walk(absDir: string, relDir: string, out: ScannedFile[]): void {
  const entries = fs
    .readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const absPath = path.join(absDir, entry.name);
    const relPath = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(absPath, relPath, out);
    } else if (entry.isFile()) {
      const text = readText(absPath);
      if (text !== undefined) out.push({ path: relPath, text });
    }
  }
}

/** The text files under the scanned roots of a repository; a missing root contributes nothing. */
export function scanRoots(repoDir: string, roots: readonly string[] = SCAN_ROOTS): ScannedFile[] {
  const files: ScannedFile[] = [];
  for (const root of roots) {
    const absRoot = path.join(repoDir, root);
    if (fs.statSync(absRoot, { throwIfNoEntry: false })?.isDirectory() === true) {
      walk(absRoot, root, files);
    } else {
      process.stderr.write(`check-scripting-conventions: ${root}/ not found, nothing to scan\n`);
    }
  }
  return files;
}

function main(): number {
  const envDir = process.env["CREWRIG_REPO_DIR"];
  const repoDir =
    envDir !== undefined && envDir !== "" ? envDir : path.resolve(import.meta.dirname, "..");
  const { code, lines } = evaluate(scanRoots(repoDir));
  process.stdout.write(lines.map((line) => `${line}\n`).join(""));
  return code;
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`check-scripting-conventions: ${(err as Error).message}\n`);
    process.exitCode = 2;
  }
}
