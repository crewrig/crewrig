// manifest-files.ts — the file checks of an organization hook directory (spec 0324 R2, R7): the tree of the directory,
// which holds no link, no node_modules and at most 1 MiB, and the script that hook.json names, which is parsed by
// `node --check` and never run. Split from manifest.ts, which reads hook.json, to keep both under the size limit.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** The most bytes of files one hook directory may hold (R2). */
export const DIRECTORY_LIMIT = 1024 * 1024;
const PARSE_TIMEOUT_MS = 30_000;

/** The error code of a failed file operation, or its first message line when it carries none. */
export function codeOf(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  if (typeof code === "string") return code;
  return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

/** What a path is, not following a link: absent only when it does not exist (ENOENT, the absent case of R1). */
export type PathState =
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly stat: fs.Stats }
  | { readonly kind: "unreadable"; readonly code: string };

export function pathState(file: string): PathState {
  try {
    return { kind: "present", stat: fs.lstatSync(file) };
  } catch (error) {
    const code = codeOf(error);
    return code === "ENOENT" ? { kind: "absent" } : { kind: "unreadable", code };
  }
}

/** The problem of a path that must exist and is absent or cannot be read. */
export function missingProblem(
  shown: string,
  state: Exclude<PathState, { kind: "present" }>,
): string {
  return state.kind === "absent"
    ? `${shown}: is absent`
    : `${shown}: cannot be read (${state.code})`;
}

/** The entries of a directory in name order, not following links. A directory that cannot be listed is a problem (R7). */
export function entriesOf(dir: string, shown: string, problems: string[]): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (error) {
    problems.push(`${shown}: cannot be read (${codeOf(error)})`);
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
  for (const entry of entriesOf(dir, rel, problems)) {
    const entryRel = `${rel}/${entry.name}`;
    const abs = path.join(dir, entry.name);
    if (entry.name === "node_modules") problems.push(`${entryRel}: a hook holds no node_modules`);
    if (entry.isSymbolicLink()) problems.push(`${entryRel}: a hook holds no symbolic link`);
    else if (entry.isDirectory()) bytes += treeProblems(abs, entryRel, problems);
    else if (entry.isFile()) {
      const state = pathState(abs);
      if (state.kind === "present") bytes += state.stat.size;
      else problems.push(missingProblem(entryRel, state));
    } else problems.push(`${entryRel}: is neither a regular file nor a directory`);
  }
  return bytes;
}

/** The problems of the script that hook.json names: absent, not a regular file, or not parsed as its module type. */
export function scriptProblems(dir: string, rel: string, script: string, problems: string[]): void {
  const shown = `${rel}/${script}`;
  const state = pathState(path.join(dir, script));
  if (state.kind === "absent") {
    problems.push(`${shown}: the script that hook.json names is absent`);
    return;
  }
  if (state.kind === "unreadable") {
    problems.push(missingProblem(shown, state));
    return;
  }
  if (!state.stat.isFile()) {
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

/** The text of hook.json, or undefined with its problem: absent, not a regular file, or one that cannot be read (R3, R7). */
export function hookJsonText(dir: string, rel: string, problems: string[]): string | undefined {
  const file = `${rel}/hook.json`;
  const state = pathState(path.join(dir, "hook.json"));
  if (state.kind !== "present") {
    problems.push(
      state.kind === "absent"
        ? `${file}: is absent or not a regular file`
        : missingProblem(file, state),
    );
    return undefined;
  }
  if (!state.stat.isFile()) {
    problems.push(`${file}: is absent or not a regular file`);
    return undefined;
  }
  try {
    return fs.readFileSync(path.join(dir, "hook.json"), "utf8");
  } catch (error) {
    problems.push(`${file}: cannot be read (${codeOf(error)})`);
    return undefined;
  }
}

/**
 * The entries of one tier's hooks home, `artifacts/<tier>/hooks`, in name order. An absent level is the absent case of R1
 * and holds nothing. Each level from `artifacts` down must be a directory: a link or a file in its place is a problem, as
 * is a home that cannot be listed. A problem is pushed and the home holds nothing (R2, R7).
 */
export function homeEntries(orgDir: string, tier: string, problems: string[]): fs.Dirent[] {
  const home = `artifacts/${tier}/hooks`;
  for (const level of ["artifacts", `artifacts/${tier}`, home]) {
    const state = pathState(path.join(orgDir, level));
    if (state.kind === "absent") return [];
    if (state.kind === "unreadable") {
      problems.push(missingProblem(level, state));
      return [];
    }
    if (state.stat.isSymbolicLink()) {
      problems.push(`${level}: is a link, not a directory; the organization holds no link here`);
      return [];
    }
    if (!state.stat.isDirectory()) {
      problems.push(`${level}: is not a directory`);
      return [];
    }
  }
  return entriesOf(path.join(orgDir, home), home, problems);
}
