// versions.ts — the version check of `author check` (spec 0320 R12 (c)). A component source whose base carries
// `metadata.provenance.version` must change that version in the working tree. The base is `--base <ref>`, else the
// upstream of the current branch. Nothing is fetched and nothing is written: git runs as an argument vector in the
// organization directory, with the GIT_* environment scrubbed (spec 0279 R21), no optional lock, and its output
// bounded. An added, deleted or renamed source is not governed, so a promotion by move needs no bump.

import { spawnSync } from "node:child_process";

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

function git(orgDir: string, args: readonly string[], bound: number = GIT_OUTPUT_BOUND): GitOutput {
  const result = spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd: orgDir,
    env: scrubGitEnv(process.env),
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

/** The paths under the organization directory whose status against `sha` is `M`; added, deleted and renamed ones are left out. */
export function modifiedFiles(orgDir: string, sha: string): Modified {
  const diff = git(orgDir, [
    "diff",
    "--no-ext-diff",
    "--no-renames",
    "--relative",
    "--name-status",
    "-z",
    sha,
    "--",
    ".",
  ]);
  if (diff.failed) return { ok: false, reason: "git diff against the base failed" };
  const parts = diff.stdout.toString("utf8").split("\0");
  const files = new Set<string>();
  for (let index = 0; index + 1 < parts.length; index += 2) {
    if (parts[index] === "M") files.add(parts[index + 1] ?? "");
  }
  return { ok: true, files };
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
