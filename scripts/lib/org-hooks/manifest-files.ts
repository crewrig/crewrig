// manifest-files.ts — the file checks of an organization hook directory (spec 0324 R2, R7): the tree of the directory,
// which holds no link, no node_modules and at most 1 MiB, and the script that hook.json names, which is parsed by
// `node --check` and never run. Split from manifest.ts, which reads hook.json, to keep both under the size limit.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** The most bytes of files one hook directory may hold (R2). */
export const DIRECTORY_LIMIT = 1024 * 1024;
const PARSE_TIMEOUT_MS = 30_000;

/** The entries of a directory in name order, not following links; none when it cannot be read. */
export function entriesOf(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
}

/** The environment of a `node --check`: the user's, without NODE_OPTIONS, which could load code before the parse. */
function checkEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase() === "NODE_OPTIONS") delete env[key];
  return env;
}

/**
 * Walk a hook directory without following a link: a link, a `node_modules` directory and an entry that is neither a file
 * nor a directory are problems (R2). Returns the bytes of the regular files it holds.
 */
export function treeProblems(dir: string, rel: string, problems: string[]): number {
  let bytes = 0;
  for (const entry of entriesOf(dir)) {
    const entryRel = `${rel}/${entry.name}`;
    const abs = path.join(dir, entry.name);
    if (entry.name === "node_modules") problems.push(`${entryRel}: a hook holds no node_modules`);
    if (entry.isSymbolicLink()) problems.push(`${entryRel}: a hook holds no symbolic link`);
    else if (entry.isDirectory()) bytes += treeProblems(abs, entryRel, problems);
    else if (entry.isFile()) bytes += fs.lstatSync(abs).size;
    else problems.push(`${entryRel}: is neither a regular file nor a directory`);
  }
  return bytes;
}

/** The problems of the script that hook.json names: absent, not a regular file, or not parsed as its module type. */
export function scriptProblems(dir: string, rel: string, script: string, problems: string[]): void {
  const shown = `${rel}/${script}`;
  let stat: fs.Stats | undefined;
  try {
    stat = fs.lstatSync(path.join(dir, script));
  } catch {
    stat = undefined;
  }
  if (stat === undefined) {
    problems.push(`${shown}: the script that hook.json names is absent`);
    return;
  }
  if (!stat.isFile()) {
    problems.push(`${shown}: the script is not a regular file`);
    return;
  }
  // `node --check` parses the file with the module type its extension states and never runs it (R7, R18).
  const parsed = spawnSync(process.execPath, ["--check", path.join(dir, script)], {
    cwd: dir,
    env: checkEnvironment(),
    encoding: "utf8",
    timeout: PARSE_TIMEOUT_MS,
    windowsHide: true,
  });
  if (parsed.status === 0) return;
  const kind = script.endsWith(".mjs") ? "an ES module (.mjs)" : "CommonJS (.cjs)";
  const cause = parsed.stderr.split("\n").find((line) => line.startsWith("SyntaxError: "));
  problems.push(`${shown}: does not parse as ${kind}${cause === undefined ? "" : `: ${cause}`}`);
}
