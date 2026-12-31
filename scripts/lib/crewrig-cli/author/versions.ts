// versions.ts — the version check of `author check` (spec 0320 R12 (c)). A component source whose base carries
// `metadata.provenance.version` must change that version in the working tree. The base is `--base <ref>`, else the
// upstream of the current branch. Nothing is fetched and nothing is written: git runs as an argument vector in the
// organization directory, with the GIT_* environment scrubbed (spec 0279 R21), no optional lock and no file-system
// monitor (`safeGitConfigEnv`), and its output bounded. The commands are plumbing, which runs no hook, and a file that
// names a filter driver is hashed raw, so the configuration of the repository runs no program. A source is compared by
// blob id, never by `git diff`: a diff applies the filters of the attributes, and `--attr-source` does not cover
// `.git/info/attributes` (git 2.54). An added, deleted or renamed source is not governed, so a promotion by move needs
// no bump. The organization extensions (spec 0332 R8) use the same base, skipping and hashing, over their own pathspec
// (extensions/versions.ts).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { scrubGitEnv } from "../../git-env.ts";
import type { YamlNamespace } from "../../skill-quality/types.ts";
import { parseSkill } from "../../skill-quality/frontmatter.ts";
import { linkOn, MAX_FILE_BYTES, underComponentLocation } from "./components.ts";
import { provenanceVersion } from "./metadata.ts";
import type { Finding } from "./output.ts";

const GIT_OUTPUT_BOUND = 16 * 1024 * 1024;

export type BaseResolution =
  | { readonly ok: true; readonly sha: string }
  | { readonly ok: false; readonly reason: string };

export type Modified =
  | { readonly ok: true; readonly files: ReadonlySet<string> }
  | { readonly ok: false; readonly reason: string };

/** One component source that the checks read, with the `metadata.provenance.version` it holds now (any type). */
export interface VersionSource {
  readonly file: string;
  readonly version: unknown;
}

export interface GitOutput {
  /** git exited with a failure, or could not run, or its output exceeded the bound. */
  readonly failed: boolean;
  /** The output exceeded the bound (`failed` is then true). */
  readonly overflow: boolean;
  readonly stdout: Buffer;
}

/**
 * The git configuration that keeps a command of this package from running a program the organization configured: no
 * file-system monitor and no optional lock (spec 0320 R2). GIT_CONFIG_COUNT sets the monitor switch on top of the local
 * file, which the repository cannot switch back on. The system and global files are read as usual: a null device is not
 * a configuration path that git reads on Windows (on the Windows CI leg the check then found no git work tree). No
 * command of this package runs a hook, so no hook directory is set.
 */
export function safeGitConfigEnv(): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.fsmonitor",
    GIT_CONFIG_VALUE_0: "false",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

/** The environment of a git call of this module: the GIT_* scrub (spec 0279 R21), `safeGitConfigEnv` and `extra`. */
function gitEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return { ...scrubGitEnv(process.env), ...safeGitConfigEnv(), ...extra };
}

/**
 * What a version comparison lists and governs (spec 0320 R12 (c), spec 0332 R8). `pathspec` bounds the base listing; `governed`
 * says whether a path is judged at all. An odd name (see `ambiguousName`) under a governed path skips the whole comparison
 * with `reason`, since git could read it as another file; an odd name elsewhere is not compared and skips nothing.
 */
export interface ChangeScope {
  readonly pathspec: string;
  readonly governed: (file: string) => boolean;
  readonly reason: string;
}

/** The scope of the components (spec 0320 R12 (c)): the whole organization directory, the component locations governed. */
export const COMPONENT_SCOPE: ChangeScope = {
  pathspec: ".",
  governed: underComponentLocation,
  reason:
    "a path under a component location with a control character, a leading quote or a byte that is not UTF-8 is not compared",
};

export function git(
  orgDir: string,
  args: readonly string[],
  bound: number = GIT_OUTPUT_BOUND,
): GitOutput {
  // core.precomposeunicode=false: when the global file sets it to true (common on macOS), git precomposes a path argument
  // to NFC, while a name on stdin keeps its bytes. One attribute could then judge one spelling of a name and another
  // command hash the other, and run its filter. Every call of this module reads a name as its bytes.
  const result = spawnSync(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.precomposeunicode=false",
      ...args,
    ],
    {
      cwd: orgDir,
      env: gitEnv(),
      maxBuffer: bound,
      shell: false,
      windowsHide: true,
    },
  );
  const overflow = (result.error as NodeJS.ErrnoException | undefined)?.code === "ENOBUFS";
  const failed = result.error !== undefined || result.status !== 0;
  return { failed, overflow, stdout: result.stdout ?? Buffer.alloc(0) };
}

/** The commit the check compares against: `requested`, else the upstream of the current branch; never fetched. */
export function resolveBase(orgDir: string, requested: string | undefined): BaseResolution {
  const tree = git(orgDir, ["rev-parse", "--is-inside-work-tree"]);
  if (tree.failed || tree.stdout.toString("utf8").trim() !== "true") {
    return { ok: false, reason: "not a git work tree" };
  }
  const found = git(orgDir, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${requested ?? "@{upstream}"}^{commit}`,
  ]);
  if (found.failed) {
    return {
      ok: false,
      reason:
        requested === undefined
          ? "no base: the current branch has no upstream and --base names none"
          : `base ${requested} does not resolve to a commit`,
    };
  }
  return { ok: true, sha: found.stdout.toString("utf8").trim() };
}

/** The regular blobs of the base commit under `pathspec` (relative to the organization directory), by path: their blob ids. */
export function baseBlobs(
  orgDir: string,
  sha: string,
  pathspec: string,
): Map<string, string> | undefined {
  const listed = git(orgDir, ["ls-tree", "-r", "-z", sha, "--", pathspec]);
  if (listed.failed) return undefined;
  const base = new Map<string, string>();
  for (const entry of listed.stdout.toString("utf8").split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const [mode, type, oid] = entry.slice(0, tab).split(" ");
    if (type !== "blob" || mode === "120000") continue;
    base.set(entry.slice(tab + 1), oid ?? "");
  }
  return base;
}

/**
 * The paths under the organization directory whose content against `sha` is modified: each regular file of the base tree
 * is hashed by git and compared with its blob id (see below for the conversions). A symbolic link on the way to a file is
 * not read; added, deleted and renamed paths are left out (not governed). `scope` bounds the listing and the governed paths
 * (`COMPONENT_SCOPE` by default, the comparison of spec 0320 R12 (c)).
 */
export function modifiedFiles(
  orgDir: string,
  sha: string,
  scope: ChangeScope = COMPONENT_SCOPE,
): Modified {
  const base = baseBlobs(orgDir, sha, scope.pathspec);
  if (base === undefined) return { ok: false, reason: "git ls-tree of the base failed" };
  const candidates: string[] = [];
  for (const file of base.keys()) {
    if (ambiguousName(file)) {
      // Not compared: git could read such a name as other bytes, and no other name depends on it. Under a governed path
      // it could be a source of the check, so the whole comparison is skipped instead (fail-safe).
      if (scope.governed(file)) return { ok: false, reason: scope.reason };
      continue;
    }
    if (linkOn(orgDir, file) !== undefined) continue;
    if (fs.lstatSync(path.join(orgDir, file), { throwIfNoEntry: false })?.isFile() === true)
      candidates.push(file);
  }
  const files = new Set<string>();
  if (candidates.length === 0) return { ok: true, files };
  // A file that names a filter driver is hashed raw, so that no driver runs; any other file is hashed with git's built-in
  // text and eol conversions, so that a CRLF checkout is not a change, as `git diff` reads it. The names reach check-attr
  // and hash-object as arguments, never on stdin: `--stdin-paths` unquotes a line that starts with a quote and drops a
  // trailing CR, so it would hash another file than the one check-attr judged.
  const driven = filterDriven(orgDir, candidates);
  if (driven === undefined)
    return { ok: false, reason: "git check-attr of the working files failed" };
  const built = candidates.filter((file) => !driven.has(file));
  const raw = candidates.filter((file) => driven.has(file));
  const builtOids = hashPaths(orgDir, built, false);
  const rawOids = hashPaths(orgDir, raw, true);
  if (builtOids === undefined || rawOids === undefined)
    return { ok: false, reason: "git hash-object of the working files failed" };
  built.forEach((file, index) => {
    if (builtOids[index] !== base.get(file)) files.add(file);
  });
  raw.forEach((file, index) => {
    if (rawOids[index] !== base.get(file)) files.add(file);
  });
  return { ok: true, files };
}

/**
 * A path name that git could read as other than its bytes, so that it is not compared: a quote at the start, a control
 * character (a line break and a CR included) or a byte that is not UTF-8 (decoded as U+FFFD).
 */
export function ambiguousName(file: string): boolean {
  return file.startsWith('"') || file.includes(String.fromCharCode(0xfffd)) || /\p{Cc}/u.test(file);
}

/** At most this many paths, and this many bytes of names, per `git hash-object` call (Windows allows 32 767 characters). */
const HASH_CALL_PATHS = 100;
const HASH_CALL_BYTES = 24 * 1024;

/** The paths in consecutive groups, each within the bounds of one `git hash-object` call. */
function groupsOf(paths: readonly string[]): string[][] {
  const groups: string[][] = [];
  let group: string[] = [];
  let bytes = 0;
  for (const file of paths) {
    const size = Buffer.byteLength(file, "utf8") + 1;
    if (group.length > 0 && (group.length === HASH_CALL_PATHS || bytes + size > HASH_CALL_BYTES)) {
      groups.push(group);
      group = [];
      bytes = 0;
    }
    group.push(file);
    bytes += size;
  }
  if (group.length > 0) groups.push(group);
  return groups;
}

/**
 * The blob ids of `paths`, in order, computed by git with its built-in conversions or raw (`raw`); undefined on failure.
 * Each name follows `--` in an argument vector, so git reads it literally; no shell is involved.
 */
function hashPaths(orgDir: string, paths: readonly string[], raw: boolean): string[] | undefined {
  const oids: string[] = [];
  for (const group of groupsOf(paths)) {
    const args = ["hash-object", ...(raw ? ["--no-filters"] : []), "--", ...group];
    const hashed = git(orgDir, args);
    if (hashed.failed) return undefined;
    const lines = hashed.stdout.toString("utf8").split("\n");
    if (lines.length !== group.length + 1 || lines[group.length] !== "") return undefined;
    oids.push(...lines.slice(0, group.length));
  }
  return oids;
}

/**
 * The paths of `paths` whose attributes name a filter driver (a `filter` value other than unspecified or unset). check-attr
 * takes the names as arguments after `--`, in the groups of hash-object, and each answer must carry the name it judges, in
 * order; undefined when git fails or does not answer for every name.
 */
function filterDriven(orgDir: string, paths: readonly string[]): Set<string> | undefined {
  const driven = new Set<string>();
  for (const group of groupsOf(paths)) {
    const answer = git(orgDir, ["check-attr", "-z", "filter", "--", ...group]);
    if (answer.failed) return undefined;
    // Each answer is three NUL-ended fields: the path, the attribute and its value.
    const fields = answer.stdout.toString("utf8").split("\0");
    if (fields.length !== 3 * group.length + 1 || fields[3 * group.length] !== "") return undefined;
    for (const [index, file] of group.entries()) {
      if (fields[3 * index] !== file) return undefined;
      const value = fields[3 * index + 2] ?? "";
      if (value !== "unspecified" && value !== "unset") driven.add(file);
    }
  }
  return driven;
}

export type BaseFile =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "too-large" }
  | { readonly kind: "absent" };

/** The text of `file` in the base commit, read as git stores it (no filter, no text conversion). */
export function baseFile(orgDir: string, sha: string, file: string): BaseFile {
  const blob = git(orgDir, ["cat-file", "blob", `${sha}:./${file}`], MAX_FILE_BYTES);
  if (blob.overflow) return { kind: "too-large" };
  if (blob.failed) return { kind: "absent" };
  return { kind: "text", text: blob.stdout.toString("utf8") };
}

/**
 * The `version-not-bumped` findings: a modified source whose base carries `metadata.provenance.version` and whose
 * working-tree version is not a different string. A base version that is not a string is not governed.
 */
export function versionFindings(
  orgDir: string,
  sha: string,
  modified: ReadonlySet<string>,
  sources: readonly VersionSource[],
  yaml: YamlNamespace,
): Finding[] {
  const out: Finding[] = [];
  for (const source of sources) {
    if (!modified.has(source.file)) continue;
    const base = baseFile(orgDir, sha, source.file);
    if (base.kind === "absent") continue;
    if (base.kind === "too-large") {
      out.push({
        severity: "error",
        file: source.file,
        rule: "too-large",
        message: "its base version is larger than 1 MiB; author check does not read it",
      });
      continue;
    }
    const baseVersion = provenanceVersion(parseSkill(base.text, yaml).front);
    if (typeof baseVersion !== "string") continue;
    if (typeof source.version === "string" && source.version !== baseVersion) continue;
    out.push({
      severity: "error",
      file: source.file,
      rule: "version-not-bumped",
      message: `metadata.provenance.version must change from ${baseVersion} in this change; bump it (PATCH for a fix, MINOR for an addition, MAJOR for a breaking change)`,
    });
  }
  return out;
}
