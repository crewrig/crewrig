// check-test-select.ts — the governance check of the test-selection graph (spec 0325 R3, R4).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-test-select.ts
// REPO_DIR overrides the repository root. The files are the tracked files (git ls-files), the list the graph
// is built on. Exit: 0 when no finding, 1 when a finding, 2 when the repository cannot be listed.
// Output: one line per finding and per warning, then one summary line `findings=N warnings=W sources=S
// declarations=D`, so the counts can be read with grep.

import { execFileSync } from "node:child_process";
import path from "node:path";

import { checkTestSelect } from "./lib/test-select/guard.ts";

function listTracked(repo: string): string[] | undefined {
  try {
    const out = execFileSync("git", ["ls-files"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    return out.split("\n").filter((f) => f !== "");
  } catch (e) {
    process.stderr.write(
      `check-test-select: cannot list the tracked files of ${repo}: ${(e as Error).message.split("\n")[0]}\n`,
    );
    return undefined;
  }
}

const repoDir = process.env["REPO_DIR"] || path.resolve(import.meta.dirname, "..");
const tracked = listTracked(repoDir);
if (tracked === undefined) {
  process.exitCode = 2;
} else {
  const out = checkTestSelect(repoDir, tracked);
  for (const f of out.findings) process.stderr.write(`check-test-select: ${f}\n`);
  for (const w of out.warnings) process.stderr.write(`check-test-select: warning: ${w}\n`);
  process.stdout.write(
    `check-test-select: findings=${out.findings.length} warnings=${out.warnings.length} sources=${out.sources} declarations=${out.declarations}\n`,
  );
  process.exitCode = out.code;
}
