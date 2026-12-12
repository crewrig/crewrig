// versions.ts — the version check of `author check` (spec 0320 R12 (c)). A component source whose base carries
// `metadata.provenance.version` must change that version in the working tree. The base is `--base <ref>`, else the
// upstream of the current branch. Nothing is fetched and nothing is written: git runs as an argument vector in the
// organization directory, with the GIT_* environment scrubbed (spec 0279 R21), no optional lock, and its output
// bounded. `git diff` refreshes the index it reads and writes it back, and `--no-optional-locks` does not stop that
// (git 2.54), so the diff reads a private copy of the index in the system's temporary directory (spec 0320 R2). An
// added, deleted or renamed source is not governed, so a promotion by move needs no bump.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { scrubGitEnv } from "../../git-env.ts";
import type { YamlNamespace } from "../../skill-quality/types.ts";
import { parseSkill } from "../../skill-quality/frontmatter.ts";
import { MAX_FILE_BYTES } from "./components.ts";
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

interface GitOutput {
  /** git exited with a failure, or could not run, or its output exceeded the bound. */
  readonly failed: boolean;
  /** The output exceeded the bound (`failed` is then true). */
  readonly overflow: boolean;
  readonly stdout: Buffer;
}

/** The environment of a git call of this module: the GIT_* scrub (spec 0279 R21), optional locks off, and `extra`. */
function gitEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return { ...scrubGitEnv(process.env), GIT_OPTIONAL_LOCKS: "0", ...extra };
}

function git(
  orgDir: string,
  args: readonly string[],
  bound: number = GIT_OUTPUT_BOUND,
  env: NodeJS.ProcessEnv = gitEnv(),
): GitOutput {
  const result = spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd: orgDir,
    env,
    maxBuffer: bound,
    shell: false,
    windowsHide: true,
  });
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

/** A copy of the index that git reads in place of the organization's, and the environment that makes it do so. */
interface PrivateIndex {
  readonly ok: true;
  readonly env: NodeJS.ProcessEnv;
  readonly dispose: () => void;
}

type PrivateIndexResult = PrivateIndex | { readonly ok: false; readonly reason: string };

/**
 * A private copy of the index of `orgDir` in a directory of the system's temporary files. A refresh that git makes on
 * the copy lands there; the organization's index is only read (spec 0320 R2). A missing index is missing from the copy
 * too, which git reads as an empty index, as it does for the organization's.
 */
function privateIndex(orgDir: string): PrivateIndexResult {
  const located = git(orgDir, ["rev-parse", "--git-path", "index"]);
  if (located.failed)
    return { ok: false, reason: "the index of the organization cannot be located" };
  const index = path.resolve(orgDir, located.stdout.toString("utf8").trim());
  let dir: string | undefined;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-author-index-"));
    const copy = path.join(dir, "index");
    if (fs.existsSync(index)) fs.copyFileSync(index, copy);
    const scratch = dir;
    return {
      ok: true,
      env: gitEnv({ GIT_INDEX_FILE: copy }),
      dispose: () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }),
    };
  } catch {
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
    return { ok: false, reason: "a copy of the index cannot be made in the temporary directory" };
  }
}

/** The paths under the organization directory whose status against `sha` is `M`; added, deleted and renamed ones are left out. */
export function modifiedFiles(orgDir: string, sha: string): Modified {
  const scratch = privateIndex(orgDir);
  if (!scratch.ok) return { ok: false, reason: scratch.reason };
  try {
    const diff = git(
      orgDir,
      [
        "diff",
        "--no-ext-diff",
        "--no-renames",
        "--relative",
        "--name-status",
        "-z",
        sha,
        "--",
        ".",
      ],
      GIT_OUTPUT_BOUND,
      scratch.env,
    );
    if (diff.failed) return { ok: false, reason: "git diff against the base failed" };
    const parts = diff.stdout.toString("utf8").split("\0");
    const files = new Set<string>();
    for (let index = 0; index + 1 < parts.length; index += 2) {
      if (parts[index] === "M") files.add(parts[index + 1] ?? "");
    }
    return { ok: true, files };
  } finally {
    scratch.dispose();
  }
}

type BaseFile =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "too-large" }
  | { readonly kind: "absent" };

/** The text of `file` in the base commit, read as git stores it (no filter, no text conversion). */
function baseFile(orgDir: string, sha: string, file: string): BaseFile {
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
