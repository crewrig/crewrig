// git-recorder.ts — a `git` that records each call and then runs the real one, to show whether, and how often,
// `crewrig init` consults git (spec 0314 R14, R21).
//
// POSIX only: `init` runs git with no shell, which on Windows resolves `git.exe` alone, so an `sh` shim there would
// never be reached and a test built on it could not fail. The suites skip the recording cases on win32 with
// RECORDER_SKIP; the Linux legs keep them, and each suite shows that the recorder does record.

import fs from "node:fs";
import path from "node:path";
import { findTool } from "./harness-curator-observe.ts";

export const RECORDER_SKIP =
  process.platform === "win32"
    ? "a sh shim is not git.exe, which `init` resolves with no shell: the Linux legs cover this"
    : undefined;

export interface GitRecorder {
  /** The environment that puts the recording `git` first on PATH. */
  readonly env: Record<string, string>;
  /** The arguments of every call so far, one line per call. */
  calls(): string[];
}

/** A recording `git` in a fresh directory under `root` (outside the working directory of the run). */
export function recordingGit(root: string): GitRecorder {
  const real = findTool("git");
  if (real === undefined) throw new Error("git is not installed");
  const dir = fs.mkdtempSync(path.join(root, "git-recorder-"));
  const log = path.join(dir, "calls.log");
  fs.writeFileSync(
    path.join(dir, "git"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`,
    { mode: 0o755 },
  );
  return {
    env: { PATH: `${dir}${path.delimiter}${process.env["PATH"] ?? ""}` },
    calls: () =>
      fs.existsSync(log)
        ? fs
            .readFileSync(log, "utf8")
            .split("\n")
            .filter((line) => line !== "")
        : [],
  };
}
