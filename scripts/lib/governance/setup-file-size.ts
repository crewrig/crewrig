// setup-file-size.ts — the 300-line limit of the setup migration (spec 0256 R3), as a gate that
// needs no Windows host: every TypeScript module under scripts/lib/setup/, every
// scripts/setup-<cli>-interactive.ts entry and every scripts/tests/setup-*.test.ts file.
//
// Usage: evaluateSetupFileSize(root) -> { code, stdout, stderr }
// Every line counts, blank lines and comments included; a final line feed ends the last line
// (lineCount). A length greater than LIMIT fails.
// Exit codes: 0 every scanned file is at most LIMIT lines; 1 at least one file is longer;
// 2 `scripts/lib/setup` is missing under `root`, or a file cannot be read (fail closed: a
// missing module tree never passes vacuously).
// Finding-line format: `setup-file-size: <repo-relative path>: <n> lines (limit 300)`, one line
// per file on stderr, in scan order. Success is one `OK:` line on stdout.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { findFiles } from "./walk.ts";

export const LIMIT = 300;

const SETUP_DIR = "scripts/lib/setup";

export interface SetupSizeOutcome {
  code: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

/** Lines of a file: a final line feed ends the last line, it does not open another one. */
export function lineCount(text: string): number {
  if (text === "") return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function isDirectory(abs: string): boolean {
  return existsSync(abs) && statSync(abs).isDirectory();
}

/** Repo-relative POSIX paths of the regular files directly inside `dir` whose name matches `re`. */
function directFiles(root: string, dir: string, re: RegExp): string[] {
  const abs = path.join(root, dir);
  if (!isDirectory(abs)) return [];
  return readdirSync(abs)
    .filter((name) => re.test(name) && statSync(path.join(abs, name)).isFile())
    .sort()
    .map((name) => `${dir}/${name}`);
}

/** The files under the rule, repo-relative, in scan order: the three scopes, each sorted. */
export function scannedFiles(root: string): string[] {
  const modules = isDirectory(path.join(root, SETUP_DIR))
    ? findFiles(path.join(root, SETUP_DIR), (rel) => rel.endsWith(".ts")).map(
        (rel) => `${SETUP_DIR}/${rel}`,
      )
    : [];
  return [
    ...modules,
    ...directFiles(root, "scripts", /^setup-[a-z]+-interactive\.ts$/),
    ...directFiles(root, "scripts/tests", /^setup-.*\.test\.ts$/),
  ];
}

export function evaluateSetupFileSize(root: string): SetupSizeOutcome {
  if (!isDirectory(path.join(root, SETUP_DIR))) {
    return { code: 2, stdout: "", stderr: `Error: ${SETUP_DIR} not found under ${root}\n` };
  }
  const findings: string[] = [];
  let scanned = 0;
  try {
    for (const rel of scannedFiles(root)) {
      const lines = lineCount(readFileSync(path.join(root, rel), "utf8"));
      scanned += 1;
      if (lines > LIMIT) findings.push(`setup-file-size: ${rel}: ${lines} lines (limit ${LIMIT})`);
    }
  } catch (err) {
    return { code: 2, stdout: "", stderr: `Error: ${(err as Error).message}\n` };
  }
  if (findings.length > 0) return { code: 1, stdout: "", stderr: `${findings.join("\n")}\n` };
  return {
    code: 0,
    stdout: `OK: ${scanned} setup file(s) at most ${LIMIT} lines\n`,
    stderr: "",
  };
}
