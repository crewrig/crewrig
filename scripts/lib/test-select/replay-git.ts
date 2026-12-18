// replay-git.ts — the git reads of the R11(b) replay (spec 0325, step 10 of the PLAN of #2415). Every read is local:
// the replay runs offline, on the history the capture of the rows fetched. The caller checks that origin/main is at
// least as new as the newest row (originMainTime), since the main tip at a time is read from that history.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { BaseGit } from "./replay.ts";

export function git(repo: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
}

/** The base port (replay.ts baseOf) on the local history; a branch name `b` reads the fetched `origin/b`. */
export function gitBasePort(repo: string): BaseGit {
  return {
    firstParent: (head) => git(repo, ["rev-parse", "--verify", `${head}^1`]).trim(),
    tipAt: (branch, createdAt) => {
      const ref = `origin/${branch}`;
      const tip = git(repo, [
        "rev-list",
        "-1",
        "--first-parent",
        `--before=${createdAt}`,
        ref,
      ]).trim();
      if (tip === "") throw new Error(`no first-parent commit of ${ref} before ${createdAt}`);
      return tip;
    },
    mergeBase: (a, b) => git(repo, ["merge-base", a, b]).trim(),
  };
}

/** The committer time of origin/main, in seconds since the epoch. */
export function originMainTime(repo: string, main = "origin/main"): number {
  return Number(git(repo, ["log", "-1", "--format=%ct", main]).trim());
}

/** The files a diff base..head changes (no renames: a rename lists both names). */
export function changedFiles(repo: string, base: string, head: string): string[] {
  return git(repo, ["diff", "--name-only", "--no-renames", "-z", base, head])
    .split("\0")
    .filter((f) => f !== "");
}

/** The tracked files of a commit, repository-relative and POSIX. */
export function treeFiles(repo: string, rev: string): string[] {
  return git(repo, ["ls-tree", "-r", "--name-only", "-z", rev])
    .split("\0")
    .filter((f) => f !== "");
}

/** The blob of a file at a revision, or undefined when the revision does not hold it. */
export function blobAt(repo: string, rev: string, file: string): string | undefined {
  try {
    return git(repo, ["rev-parse", "--verify", `${rev}:${file}`]).trim();
  } catch {
    return undefined;
  }
}

/** True when `a` is an ancestor of `b` (or equal). */
export function isAncestor(repo: string, a: string, b: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repo, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** A commit's tree extracted to a temporary directory; `cleanup` removes it. */
export interface TreeDir {
  dir: string;
  cleanup(): void;
}

export function archiveTree(repo: string, rev: string): TreeDir {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-select-replay-"));
  const tar = path.join(dir, "tree.tar");
  const tree = path.join(dir, "tree");
  fs.mkdirSync(tree);
  execFileSync("git", ["archive", `--output=${tar}`, rev], { cwd: repo });
  execFileSync("tar", ["-xf", tar, "-C", tree]);
  fs.rmSync(tar);
  return { dir: tree, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
