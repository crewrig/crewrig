// lib.ts — shared helpers of the issue #2466 replay scripts (see README.md). Every script runs from the repository
// root; committed inputs live in data/, fetched inputs and outputs in the cache directory (REPLAY_CACHE).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const REPO = process.cwd();
export const HERE = import.meta.dirname;
export const DATA = path.join(HERE, "data");
export const CACHE = process.env.REPLAY_CACHE ?? path.join(os.tmpdir(), "crewrig-2466-replay");
export const R = (p: string): string => path.join(REPO, p);

export const git = (args: string[]): string =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

/** The value after `--key` on the command line, or the default. */
export function opt(key: string, fallback: string): string {
  const args = process.argv.slice(2);
  const i = args.indexOf(key);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
}

export const readText = (p: string): string | null =>
  fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;

export interface Duration {
  p50_s: number;
  p90_s: number;
}

/** The per-job p50/p90 of ci/ci-durations.json (spec 0147). */
export function durations(): Record<string, Duration> {
  const doc = JSON.parse(fs.readFileSync(R("ci/ci-durations.json"), "utf8")) as {
    jobs: Record<string, Duration>;
  };
  return doc.jobs;
}

/** The first-parent squash merges of origin/main: [sha, subject], newest first. */
export function merges(n: number): [string, string][] {
  return git(["log", "--first-parent", "--format=%H%x09%s", "origin/main", "-n", String(n)])
    .trim()
    .split("\n")
    .map((l) => l.split("\t") as [string, string]);
}

/** The files a commit changed (no rename detection, as the paths gate). */
export const filesOf = (sha: string): string[] =>
  git(["diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", sha])
    .trim()
    .split("\n")
    .filter(Boolean);
