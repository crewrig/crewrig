// setup-home-link-fixtures.ts — the link, file and tree helpers of the home-link tests (issues #2341, #2347). Not a test
// file: the tests that put a symbolic link on the way from HOME import it, so every case makes its link the same way.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Spawner } from "../lib/setup/context.ts";

/**
 * A link under `home` at `rel` to an empty directory beside `root` (outside HOME); returns the link and the target's
 * real path. The target is the control the test compares, so it must not be reachable from `home` but by the link.
 */
export function linkUnder(
  home: string,
  root: string,
  rel: string,
): { link: string; target: string } {
  const target = path.join(root, "elsewhere", rel.replaceAll("/", "_"));
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.symlinkSync(target, path.join(home, rel), "dir");
  return { link: path.join(home, rel), target: fs.realpathSync(target) };
}

/** Write `text` to `file`, creating its folders. */
export function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * Every entry under `dir`, sorted, with its kind and its bytes (a link by its target, a file in base64). Two equal
 * lists are two trees that are byte-identical: a written, renamed or added entry changes the list.
 */
export function treeOf(dir: string): string[] {
  const entries: string[] = [];
  const walk = (current: string): void => {
    for (const name of fs.readdirSync(current).sort()) {
      const abs = path.join(current, name);
      const rel = path.relative(dir, abs).split(path.sep).join("/");
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink()) entries.push(`${rel} -> ${fs.readlinkSync(abs)}`);
      else if (stat.isDirectory()) {
        entries.push(`${rel}/`);
        walk(abs);
      } else entries.push(`${rel} = ${fs.readFileSync(abs).toString("base64")}`);
    }
  };
  walk(dir);
  return entries;
}

/** The files under `dir` whose name holds `.bak`, a backup of a configuration file (`backupFile`, `mergeJsonEntry`). */
export function backupsUnder(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const name of fs.readdirSync(current)) {
      const abs = path.join(current, name);
      if (fs.lstatSync(abs).isDirectory()) walk(abs);
      if (name.includes(".bak")) found.push(abs);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return found;
}

/** The lines of `text` that name a symbolic link on the way: the one warning per link of a run. */
export function linkWarnings(text: string): string[] {
  return text.split("\n").filter((line) => line.includes("is a symbolic link to"));
}

/** The `Skipped:` lines of `text`: one per file a configuration write skipped in the run. */
export function skippedLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trimStart().startsWith("Skipped: "));
}

/**
 * A skipped configuration write of one run: the link is named once on standard error (with its target and the manual
 * route), each file in `files` is listed once on standard output, and nothing reports a failure. `out` and `err` are
 * the run's whole standard output and error. The link is the one path the run names, so its text is checked.
 */
export function assertSkipped(
  run: { out: string; err: string },
  link: string,
  files: readonly string[],
): void {
  const warnings = linkWarnings(run.err);
  assert.equal(warnings.length, 1, `one warning for the link:\n${run.err}`);
  assert.ok(warnings[0]?.includes(link), `the warning names ${link}:\n${run.err}`);
  const listed = skippedLines(run.out);
  assert.equal(listed.length, files.length, `one Skipped line per file:\n${run.out}`);
  for (const file of files)
    assert.ok(
      listed.some((line) => line.includes(file)),
      `${file} is listed as skipped:\n${run.out}`,
    );
  assert.doesNotMatch(run.err, /FAILED|ERROR|NOT (enabled|activated)/, run.err);
}

/** A fresh temporary directory outside any home, for the target a link names; the caller removes it. */
export function scratchRoot(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "home-link-config-")));
}

const made: string[] = [];

/** A scratch directory that `removeScratch()` removes: a HOME, a link target or a checkout of one test. */
export function scratchDir(): string {
  const dir = scratchRoot();
  made.push(dir);
  return dir;
}

/** Removes every `scratchDir()` of the test file; call it from an `afterEach`. */
export function removeScratch(): void {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

/** A standard output and error sink for a direct call: `io` is the object the call receives, `out` and `err` its lines. */
export function sink(): {
  readonly out: string[];
  readonly err: string[];
  readonly io: {
    out: (line: string) => void;
    err: (line: string) => void;
    errRaw: (text: string) => void;
  };
} {
  const out: string[] = [];
  const err: string[] = [];
  const io = {
    out: (line: string) => void out.push(line),
    err: (line: string) => void err.push(line),
    errRaw: (text: string) => void err.push(text),
  };
  return { out, err, io };
}

/** The lines of a sink or a run, joined as `assertSkipped` reads them. */
export const joined = (run: {
  readonly out: readonly string[];
  readonly err: readonly string[];
}): { out: string; err: string } => ({
  out: run.out.join("\n"),
  err: run.err.join("\n"),
});

/** A spawner that reports success for every command: the Node.js floor guard and git are met. */
export const okSpawn: Spawner = () => ({ status: 0, stdout: "", stderr: "" });

/** Whether the entry at `file` is a link: a leaf link is replaced by a write, so it is no longer one afterwards. */
export const isLink = (file: string): boolean => fs.lstatSync(file).isSymbolicLink();
