// skill-scripts-pr-reviewer-cli.ts — black-box runner for the bundled pr-reviewer scripts. Each
// script runs from a COPY of the whole skill directory placed outside the repository, as
// `node <entry> ...args`, with a scrubbed environment and no network: `gh` is a fake that logs its
// arguments and answers from files, so no test reaches a forge. `glab` and `tea` are fakes too (spec 0317 R22),
// and `git` is a logging wrapper around the real one.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
// PR_REVIEWER_SKILL_SOURCE points the runner at another copy of the skill: it is how a test is run
// red-before against the scripts of an earlier commit (the tester's red-before step), never in CI.
export const SKILL_SOURCE =
  process.env["PR_REVIEWER_SKILL_SOURCE"] ??
  path.join(REPO, "artifacts", "core", "skills", "pr-reviewer");

export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}
export interface Envelope {
  ok: boolean;
  data: Record<string, unknown> | null;
  findings: { rule: string; message: string; severity?: string }[];
}

export const tempDir = (prefix: string): string =>
  fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

/** A copy of the skill directory outside the repository (evals/ never ships, so it is left out). */
export function copySkill(root: string): string {
  const dir = path.join(root, "pr-reviewer");
  fs.cpSync(SKILL_SOURCE, dir, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}evals`),
  });
  return dir;
}

/** A fake `gh`: logs its arguments, answers from `<key>[.<n>].out` and exits with `<key>.rc`. */
export function fakeGh(dir: string): { bin: string; state: string } {
  const bin = path.join(dir, "bin");
  const state = path.join(dir, "gh-state");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  const script = `#!/bin/sh
PATH=/usr/bin:/bin
state="${state}"
echo "$*" >> "$state/calls.log"
echo "$GH_HOST" >> "$state/gh-host.log"
key="$1_$2"
n=$(cat "$state/$key.count" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "$state/$key.count"
if [ -f "$state/$key.$n.out" ]; then cat "$state/$key.$n.out"; elif [ -f "$state/$key.out" ]; then cat "$state/$key.out"; fi
if [ -f "$state/$key.err" ]; then cat "$state/$key.err" >&2; fi
if [ -f "$state/$key.rc" ]; then exit "$(cat "$state/$key.rc")"; fi
exit 0
`;
  fs.writeFileSync(path.join(bin, "gh"), script, { mode: 0o755 });
  return { bin, state };
}

/** The key under which a fake `glab` or `tea` answers: `<METHOD>_<endpoint>`, `/` as `_`, `%?&=` kept (v1-F3). */
export const answerKey = (method: string, endpoint: string): string =>
  `${method}_${endpoint.split("/").join("_")}`;

/**
 * A fake `glab` or `tea` (a node script): appends its exact argv to `<state>/calls.log` as one JSON array
 * per line, then answers from `<key>[.<n>].out` and exits with `<key>.rc` (stderr from `<key>.err`). The key is
 * `answerKey(method, endpoint)`, or `login-list` for `login list`. A GET of a paged endpoint with no answer file
 * returns `[]`, so the scripts' read-until-empty loops end. The calls.log file exists only once the fake was spawned.
 */
export function fakeForge(dir: string, name: "glab" | "tea"): { bin: string; state: string } {
  const bin = path.join(dir, "bin");
  const state = path.join(dir, `${name}-state`);
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const state = ${JSON.stringify(state)};
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(state, "calls.log"), JSON.stringify(argv) + "\\n");
const valued = new Set(["--hostname", "--remote", "--login", "-f", "-d", "-F", "--output", "-o"]);
let method = "GET";
let endpoint = "";
let key = "login-list";
if (argv[0] !== "login") {
  for (let i = argv[0] === "api" ? 1 : 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-X") method = argv[++i];
    else if (valued.has(a)) i++;
    else if (!a.startsWith("-") && endpoint === "") endpoint = a;
  }
  key = method + "_" + endpoint.split("/").join("_");
}
const countFile = path.join(state, key + ".count");
let n = 0;
try { n = Number(fs.readFileSync(countFile, "utf8")); } catch {}
n += 1;
fs.writeFileSync(countFile, String(n));
const read = (f) => { try { return fs.readFileSync(path.join(state, f), "utf8"); } catch { return undefined; } };
const out = read(key + "." + n + ".out") ?? read(key + ".out") ?? (method === "GET" && endpoint.includes("page=") ? "[]" : "");
process.stdout.write(out);
const err = read(key + ".err");
if (err !== undefined) process.stderr.write(err);
process.exit(Number(read(key + ".rc") ?? "0"));
`;
  fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
  return { bin, state };
}

/** A `git` wrapper that appends its arguments to `<state>/calls.log`, then execs the real git (v2-F2). */
export function fakeGit(dir: string): { bin: string; state: string } {
  const bin = path.join(dir, "bin");
  const state = path.join(dir, "git-state");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  if (real === "") throw new Error("the real git is needed to run the remote-detection tests");
  const script = `#!/bin/sh
echo "$*" >> "${state}/calls.log"
exec "${real}" "$@"
`;
  fs.writeFileSync(path.join(bin, "git"), script, { mode: 0o755 });
  return { bin, state };
}

/** The lines of a fake's calls.log (gh and git: the arguments joined by spaces); empty when never spawned. */
export function loggedLines(state: string): string[] {
  try {
    return fs
      .readFileSync(path.join(state, "calls.log"), "utf8")
      .split("\n")
      .filter((l) => l !== "");
  } catch {
    return [];
  }
}

/** The exact argv of every call a fake `glab` or `tea` logged, in order; empty when never spawned. */
export const loggedArgv = (state: string): string[][] =>
  loggedLines(state).map((l) => JSON.parse(l) as string[]);

export function run(
  skillDir: string,
  script: string,
  args: readonly string[],
  opts: { input?: string; cwd?: string; path?: string; env?: Record<string, string> } = {},
): Run {
  const entry = path.join(skillDir, "scripts", `${script}.ts`);
  const res = spawnSync(process.execPath, [entry, ...args], {
    cwd: opts.cwd ?? os.tmpdir(),
    env: {
      HOME: os.tmpdir(),
      PATH: opts.path ?? path.dirname(process.execPath),
      LC_ALL: "C",
      ...opts.env,
    },
    encoding: "utf8",
    timeout: 60_000,
    ...(opts.input === undefined ? {} : { input: opts.input }),
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

export function envelope(r: Run): Envelope {
  const lines = r.stdout.split("\n").filter((l) => l !== "");
  if (lines.length !== 1) throw new Error(`expected exactly one stdout line, got: ${r.stdout}`);
  return JSON.parse(lines[0] as string) as Envelope;
}
