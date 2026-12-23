// manifest-files.ts — the file checks of an organization hook directory (spec 0324 R2, R7): the tree of the directory,
// which holds no link, no node_modules and at most 1 MiB, and the script that hook.json names, which is parsed by
// `node --check` and never run. Split from manifest.ts, which reads hook.json, to keep both under the size limit.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { ORGANIZATION_TIERS, OverlayLinkError, refuseEscapingLink } from "../setup/org-roots.ts";

/** A JSON object, as JSON.parse returns one: not an array and not null. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first line of the message of a failure, which names the defect (R7). */
export function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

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

/**
 * Whether `dir` lists an entry named exactly `name`, case included: a case-folding file system finds `G.mjs` for `g.mjs`,
 * which hook.json must not name (R7). A directory that cannot be listed is not judged here: treeProblems reports it.
 */
function namedExactly(dir: string, name: string): boolean {
  try {
    return fs.readdirSync(dir).includes(name);
  } catch {
    return true;
  }
}

/** The problems of the script that hook.json names: absent, not a regular file, or not parsed as its module type. */
export function scriptProblems(dir: string, rel: string, script: string, problems: string[]): void {
  const shown = `${rel}/${script}`;
  if (!namedExactly(dir, script)) {
    problems.push(
      `${shown}: the script that hook.json names is absent (its name must match the file exactly, case included)`,
    );
    return;
  }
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
  if (!namedExactly(dir, "hook.json")) {
    problems.push(`${file}: is absent or not a regular file`);
    return undefined;
  }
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

/** One level of the hooks home path: absent (R1), a directory that may be followed, a refused link, or a problem. */
type Level =
  | { readonly kind: "absent" }
  | { readonly kind: "directory" }
  | { readonly kind: "refused"; readonly line: string }
  | { readonly kind: "problem"; readonly line: string };

/**
 * Judge one level of the hooks home path. A link that leaves the organization directory is refused by the check of
 * spec 0315 R16 that the tier directories use (refuseEscapingLink), named once by the level. A link that stays inside is
 * followed: it must reach a directory, and a dangling one is a problem, not an absent home (R7, R16).
 */
function levelOf(orgDir: string, level: string): Level {
  try {
    refuseEscapingLink(orgDir, level);
  } catch (error) {
    if (error instanceof OverlayLinkError) return { kind: "refused", line: error.message };
    return { kind: "problem", line: `${level}: cannot be read (${codeOf(error)})` };
  }
  const file = path.join(orgDir, level);
  const state = pathState(file);
  if (state.kind === "absent") return { kind: "absent" };
  if (state.kind === "unreadable") return { kind: "problem", line: missingProblem(level, state) };
  if (!state.stat.isSymbolicLink()) {
    return state.stat.isDirectory()
      ? { kind: "directory" }
      : { kind: "problem", line: `${level}: is not a directory` };
  }
  let target: fs.Stats | undefined;
  try {
    target = fs.statSync(file, { throwIfNoEntry: false });
  } catch (error) {
    return { kind: "problem", line: `${level}: cannot be read (${codeOf(error)})` };
  }
  if (target === undefined)
    return { kind: "problem", line: `${level}: is a link that does not resolve` };
  return target.isDirectory()
    ? { kind: "directory" }
    : { kind: "problem", line: `${level}: is a link, not a directory` };
}

/**
 * Whether an entry directly in a hooks home is ignored (spec 0324 R1): its name starts with a dot, whatever its type, as
 * `.gitkeep` or the `.DS_Store` that macOS writes. The rule holds at that level only, never inside a hook directory.
 */
export function isIgnoredHomeEntry(name: string): boolean {
  return name.startsWith(".");
}

/**
 * The entries of one tier's hooks home, `artifacts/<tier>/hooks`, in name order, without the ignored ones, read through any
 * link that stays inside the organization directory. An absent level is the absent case of R1 and holds nothing. A link that leaves the
 * organization is pushed to `links` and nothing is read through it; any other level that is not a directory, or cannot
 * be read, is pushed to `problems` (R2, R7).
 */
export function homeEntries(
  orgDir: string,
  tier: string,
  problems: string[],
  links: string[],
): fs.Dirent[] {
  const home = `artifacts/${tier}/hooks`;
  for (const level of ["artifacts", `artifacts/${tier}`, home]) {
    const found = levelOf(orgDir, level);
    if (found.kind === "absent") return [];
    if (found.kind === "refused") {
      links.push(found.line);
      return [];
    }
    if (found.kind === "problem") {
      problems.push(found.line);
      return [];
    }
  }
  return entriesOf(path.join(orgDir, home), home, problems).filter(
    (entry) => !isIgnoredHomeEntry(entry.name),
  );
}

/**
 * Whether either tier's hooks home holds anything but ignored entries, or cannot be read as a home: the case `setup` reports on
 * its interim line. A home that is a problem or a refused link holds something `build` must check, so it counts.
 */
export function holdsHook(orgDir: string): boolean {
  return ORGANIZATION_TIERS.some((tier) => {
    const problems: string[] = [];
    const links: string[] = [];
    const entries = homeEntries(orgDir, tier, problems, links);
    return problems.length + links.length + entries.length > 0;
  });
}
