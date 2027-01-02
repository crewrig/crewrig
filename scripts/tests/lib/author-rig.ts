// author-rig.ts — the rig of the `author check` and `author evals` tests (spec 0320 R1, R2, R11 to R13, R18).
//
// The `author` dispatch of scripts/crewrig-cli.ts does not exist yet, so a test cannot go through the launcher. It
// runs the module (`runAuthorCheck`, `runAuthorEvals`, `runAuthorPromote`) as a REAL CHILD PROCESS: a tiny runner script written by the
// rig, in a directory of its own, imports the module from a version root and prints the lines the module writes on
// its two streams, so a test sees the bytes a terminal would see. The child gets a temporary HOME, a controlled PATH
// (node, git and what the test adds) and a scrubbed environment, never the caller's HOME or credentials. The version
// root is the checkout, or a per-test extraction of an archive built from manifest.txt alone.
//
// Organization directories are real directories with `crewrig.config.toml`, real git repositories (git init in a
// temporary tree, the identity given with -c) and real files. Nothing under test is replaced.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { inThread } from "./cli-thread.ts";
import { REPO } from "./launcher-rig.ts";
import { treeDigest } from "./org-toolchain.ts";
import { assertIsolatedHome } from "./real-account-guard.ts";
import { readTarGz } from "./tar-reader.ts";

export { REPO, treeDigest };

export const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

export const WINDOWS = process.platform === "win32";

export const CONFIG_TOML =
  'canonical_repo = "https://github.com/crewrig/crewrig"\nfeedback_repo = "https://github.com/acme/crewrig-config"\n';

// ------------------------------------------------------------------------------------ the sandbox

export interface Sandbox {
  /** A real temporary root outside the checkout; everything of a test lives under it. */
  readonly root: string;
  /** HOME and USERPROFILE of every child; a sibling of `tmp`, never its parent. */
  readonly home: string;
  /** TMPDIR of every child. */
  readonly tmp: string;
  /** A directory first on the PATH of every child: a test puts a stand-in binary here. */
  readonly bin: string;
  /** A fresh empty directory under the root. */
  dir(name: string): string;
  dispose(): void;
}

const sandboxes: Sandbox[] = [];

/** Every sandbox is removed when the process ends, whatever the test did. */
process.once("exit", () => {
  for (const sandbox of sandboxes) sandbox.dispose();
});

/** Remove every sandbox made so far (called after each test). */
export function disposeSandboxes(): void {
  for (const sandbox of sandboxes.splice(0)) sandbox.dispose();
}

export function makeSandbox(): Sandbox {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-author-")),
  );
  let counter = 0;
  const make = (name: string): string => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const sandbox: Sandbox = {
    root,
    home: make("home"),
    tmp: make("tmp"),
    bin: make("bin"),
    dir(name) {
      counter += 1;
      return make(`${name}-${counter}`);
    },
    dispose() {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
  sandboxes.push(sandbox);
  return sandbox;
}

/** Directory of the first `git` found on the caller's PATH (the tool, not the environment, is borrowed). */
export function gitDirectory(): string {
  const names = WINDOWS ? ["git.exe"] : ["git"];
  for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
    if (dir !== "" && names.some((name) => fs.existsSync(path.join(dir, name)))) return dir;
  }
  throw new Error("git is not on the PATH of the test process");
}

/**
 * The environment of a child: a temporary HOME, a PATH of the sandbox's `bin`, node and git only, no CREWRIG_*, no
 * credential, no GIT_*. `extra` adds variables; an `undefined` value removes one.
 */
export function childEnv(
  sandbox: Sandbox,
  extra: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    HOME: sandbox.home,
    USERPROFILE: sandbox.home,
    TMPDIR: sandbox.tmp,
    TEMP: sandbox.tmp,
    TMP: sandbox.tmp,
    PATH: [sandbox.bin, path.dirname(process.execPath), gitDirectory()].join(path.delimiter),
    LANG: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(sandbox.home, ".gitconfig-absent"),
    GIT_CEILING_DIRECTORIES: sandbox.root,
  };
  if (WINDOWS) {
    for (const name of ["SystemRoot", "SYSTEMROOT", "windir", "ComSpec"]) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  assertIsolatedHome(env);
  return env;
}

// ------------------------------------------------------------------------------------ the runner

export type Kind = "check" | "evals" | "promote";

export interface Outcome {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** stdout and stderr, for a message that names what failed. */
  readonly out: string;
}

const RUNNER = `// A runner of the author tests: imports the module from the version root and prints what it writes.
import path from "node:path";
import { pathToFileURL } from "node:url";

const [kind, moduleRoot, versionRoot, cwd, ...argv] = process.argv.slice(2);
const file = { check: "check.ts", evals: "evals.ts", promote: "promote.ts" }[kind];
const entry = { check: "runAuthorCheck", evals: "runAuthorEvals", promote: "runAuthorPromote" }[kind];
const module = await import(
  pathToFileURL(path.join(moduleRoot, "scripts", "lib", "crewrig-cli", "author", file)).href
);
const io = {
  out: (line) => process.stdout.write(line + "\\n"),
  err: (line) => process.stderr.write(line + "\\n"),
  errRaw: (text) => process.stderr.write(text),
};
const code = await module[entry]({ argv, cwd, versionRoot, io });
process.exitCode = code;
`;

/** Write the runner into a directory of its own (never the organization directory, never the version root). */
export function writeRunner(sandbox: Sandbox): string {
  const dir = sandbox.dir("runner");
  const file = path.join(dir, "author-runner.mjs");
  fs.writeFileSync(file, RUNNER);
  return file;
}

export interface RunOptions {
  /** The working directory the module is given (the organization directory by default). */
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly runner?: string;
  /** Where the module is imported from, when it is not the version root handed to it as data (default: the same). */
  readonly moduleRoot?: string;
  /** How long the child may run before it is killed and the run throws (default 120 s); a case that must not hang gives less. */
  readonly timeoutMs?: number;
  /** true keeps the case in a child process: a case that tests the process itself (its exit, its streams) says so here. */
  readonly spawned?: boolean;
}

/**
 * Run `runAuthorCheck`, `runAuthorEvals` or `runAuthorPromote` of `versionRoot` (the module and the data it reads) and resolve
 * once it has exited. The checkout's modules of a case with no own runner, module root, environment, hang limit or `spawned`
 * flag run in the warm thread (cli-thread.ts); every other case runs in a child process, as before.
 */
export function runAuthor(
  sandbox: Sandbox,
  kind: Kind,
  versionRoot: string,
  org: string,
  argv: readonly string[],
  options: RunOptions = {},
): Outcome {
  const cwd = options.cwd ?? org;
  if (
    versionRoot === REPO &&
    options.runner === undefined &&
    options.moduleRoot === undefined &&
    options.env === undefined &&
    options.timeoutMs === undefined &&
    options.spawned !== true
  ) {
    const thread = inThread({ kind, versionRoot, cwd, argv, env: childEnv(sandbox) });
    return { code: thread.code, stdout: thread.stdout, stderr: thread.stderr, out: thread.out };
  }
  const runner = options.runner ?? writeRunner(sandbox);
  const run = spawnSync(
    process.execPath,
    [...NODE_FLAGS, runner, kind, options.moduleRoot ?? versionRoot, versionRoot, cwd, ...argv],
    {
      cwd,
      env: childEnv(sandbox, options.env),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: options.timeoutMs ?? 120_000,
    },
  );
  const stdout = run.stdout ?? "";
  const stderr = run.stderr ?? "";
  if (run.status === null) {
    throw new Error(`the runner did not exit: ${String(run.signal)} ${run.error?.message ?? ""}`);
  }
  return { code: run.status, stdout, stderr, out: `${stdout}${stderr}` };
}

// ------------------------------------------------------------------------------------ the archive

/** Extract the archive `file` into a fresh directory of the sandbox (a per-test copy, never shared). */
export function extractArchive(sandbox: Sandbox, file: string): string {
  const root = sandbox.dir("version");
  for (const record of readTarGz(file)) {
    if (record.type !== "file") continue;
    const target = path.join(root, ...record.path.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, record.data);
  }
  return root;
}

// ------------------------------------------------------------------------------------ git

/**
 * Run git in `cwd` with the sandbox environment and a fixed identity; throws on failure. Background maintenance is off
 * for every command (a detached `git maintenance run --auto` after a commit would create and remove
 * `.git/objects/maintenance.lock` while a test hashes the tree), and `git init` persists the same switches in the new
 * repository so a later `git` of the code under test cannot start it either. The code under test reads the system file
 * (a Git for Windows install may set `core.autocrlf` there), so `git init` also pins `core.autocrlf` off in the repository.
 */
export function git(sandbox: Sandbox, cwd: string, args: readonly string[]): string {
  const run = spawnSync(
    "git",
    [
      "-c",
      "maintenance.auto=false",
      "-c",
      "gc.auto=0",
      "-c",
      "gc.autoDetach=false",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd, env: childEnv(sandbox), encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  if (args[0] === "init") {
    // The four switches are written at once, to the repository's own config: four `git config` processes cost more
    // than the fixture they prepare.
    const target = initTarget(cwd, args);
    const dotGit = path.join(target, ".git");
    fs.appendFileSync(
      path.join(fs.existsSync(dotGit) ? dotGit : target, "config"),
      "[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n\tautoDetach = false\n[core]\n\tautocrlf = false\n",
    );
  }
  return run.stdout.trim();
}

/** The directory a `git init` args list creates (its last positional argument, else `cwd`). */
function initTarget(cwd: string, args: readonly string[]): string {
  let target = cwd;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "-b" || arg === "--initial-branch") i++;
    else if (!arg.startsWith("-")) target = path.resolve(cwd, arg);
  }
  return target;
}

/** `git init`, `add -A` and a first commit of `dir`, on branch `branch`. */
export function commitAll(
  sandbox: Sandbox,
  dir: string,
  message = "organization",
  branch = "main",
): void {
  if (!fs.existsSync(path.join(dir, ".git"))) git(sandbox, dir, ["init", "-q", "-b", branch]);
  git(sandbox, dir, ["add", "-A"]);
  git(sandbox, dir, ["commit", "-q", "-m", message, "--allow-empty"]);
}

// ------------------------------------------------------------------------------------ fixtures

/** Write `text` at `rel` (`/` separators) under `dir`, making the directories; returns the absolute path. */
export function put(dir: string, rel: string, text: string | Buffer): string {
  const file = path.join(dir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

const PROVENANCE = (version: string): string =>
  `  provenance:\n    canonical: "\${CANONICAL_REPO}"\n    feedback: "\${FEEDBACK_REPO}"\n    version: ${version}\n`;

export interface SkillOptions {
  readonly description?: string;
  /** The raw YAML of the version value (default `"1.0.0"`); `null` leaves provenance out. */
  readonly version?: string | null;
  readonly body?: string;
  /** Extra files of the skill, relative to its directory. */
  readonly files?: Record<string, string>;
}

/** A skill source that passes the quality lint clean (a `Use when` clause, a compatibility line). */
export function skillText(name: string, options: SkillOptions = {}): string {
  const description =
    options.description ?? "Does the thing the fixture needs. Use when a test needs a skill.";
  const metadata =
    options.version === null ? "" : `metadata:\n${PROVENANCE(options.version ?? '"1.0.0"')}`;
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ncompatibility: "Node 22 and a shell."\ntype: skill\n${metadata}---\n\n# ${name}\n\n${options.body ?? "Do the thing."}\n`;
}

export interface AgentOptions {
  readonly description?: string;
  readonly version?: string | null;
  /** The raw YAML lines under `metadata.model:` (default a valid profile). */
  readonly model?: string;
}

export function agentText(name: string, options: AgentOptions = {}): string {
  const description = options.description ?? "An agent that the author tests compile.";
  const model = options.model ?? "    intelligence: medium\n    reasoning: medium\n";
  const provenance = options.version === null ? "" : PROVENANCE(options.version ?? '"1.0.0"');
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntype: agent\nmetadata:\n  model:\n${model}  tools: [read, search]\n${provenance}---\n\n# ${name}\n\nYou are ${name}.\n`;
}

export function commandText(name: string, options: AgentOptions = {}): string {
  const description = options.description ?? "A command that the author tests compile.";
  const provenance = options.version === null ? "" : PROVENANCE(options.version ?? '"1.0.0"');
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntype: command\n${provenance === "" ? "" : `metadata:\n${provenance}`}---\n\nRun ${name}.\n`;
}

export interface OrgDirOptions {
  /** `git init` and commit the directory once it is written (default false). */
  readonly git?: boolean;
}

/** An organization directory: `crewrig.config.toml` and the given files (repository-relative path to content). */
export function makeOrg(
  sandbox: Sandbox,
  files: Record<string, string | Buffer> = {},
  options: OrgDirOptions = {},
): string {
  const dir = sandbox.dir("org");
  put(dir, "crewrig.config.toml", CONFIG_TOML);
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  if (options.git === true) commitAll(sandbox, dir);
  return dir;
}

/** The files of one skill, as `makeOrg` takes them. */
export function skillFiles(
  name: string,
  options: SkillOptions = {},
  tier = "org",
): Record<string, string> {
  const root = `artifacts/${tier}/skills/${name}`;
  const out: Record<string, string> = { [`${root}/SKILL.md`]: skillText(name, options) };
  for (const [rel, text] of Object.entries(options.files ?? {})) out[`${root}/${rel}`] = text;
  return out;
}

/** A valid evals file for the skill `name` (three evals, five probes, both kinds). */
export function evalsText(name: string): string {
  const evals = [1, 2, 3].map((id) => ({
    id,
    prompt: `Do the thing ${id}.`,
    expected_output: "An answer.",
    files: [],
    expectations: ["The answer says it is a mock answer"],
    checks: [{ type: "file_exists", path: "answer.md" }],
  }));
  const probes = [
    { query: "do the thing", should_trigger: true },
    { query: "do the other thing", should_trigger: true },
    { query: "please do the thing now", should_trigger: true },
    { query: "bake a cake", should_trigger: false },
    { query: "paint a wall", should_trigger: false },
  ];
  return `${JSON.stringify({ skill_name: name, evals, trigger_probes: probes }, null, 2)}\n`;
}

// ------------------------------------------------------------------------------------ digests

/** A digest of every path, mode and byte of the tree, `.git` included, so any write at all is seen. */
export function digest(root: string): string {
  return treeDigest(root);
}

/** Every path of the tree, relative with `/` separators, `.git` left out. */
export function listTree(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (rel === "" && entry.name === ".git") continue;
      const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
      out.push(child);
      if (entry.isDirectory()) walk(child);
    }
  };
  walk("");
  return out.sort();
}

/**
 * Every path of the tree with what it holds, `.git` included: a file by its mode and digest, a directory by its mode, a
 * link by its target. `skip` names top-level entries that are left out (a run's `dist`). A comparison of two snapshots
 * names the path that differs, where a digest of the whole tree would only say that something did.
 */
export function treeSnapshot(root: string, skip: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
      if (rel === "" && skip.includes(name)) continue;
      const child = rel === "" ? name : `${rel}/${name}`;
      const full = path.join(root, child);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) out[child] = `link ${fs.readlinkSync(full)}`;
        else if (!stat.isFile() && !stat.isDirectory()) {
          // A pipe, a socket or a device is never opened here: a read would block on a pipe.
          out[child] = `special ${(stat.mode & 0o170000).toString(8)}`;
        } else if (stat.isDirectory()) {
          out[child] = `dir ${(stat.mode & 0o777).toString(8)}`;
          walk(child);
        } else {
          const bytes = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
          out[child] = `file ${(stat.mode & 0o777).toString(8)} ${bytes}`;
        }
      } catch (error) {
        // An entry that vanished between the listing and the stat (a lock file of a git process) is not part of the tree.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  };
  walk("");
  return out;
}

/**
 * The index of a committed organization directory made stale without a byte changing: every tracked file gets a later
 * modification time than its index entry records, and the index file an older one, so every entry is racily clean too.
 * Only mtimes are set (no waiting for a clock tick), so the state is the same on every filesystem. A diff of such a
 * tree refreshes the index, which is the write the author commands must not make (spec 0320 R2).
 */
export function makeIndexStale(org: string): void {
  const later = new Date(Date.now() + 3_600_000);
  const past = new Date("2001-09-09T01:46:40Z");
  for (const rel of listTree(org)) {
    const full = path.join(org, ...rel.split("/"));
    if (fs.lstatSync(full).isFile()) fs.utimesSync(full, later, later);
  }
  fs.utimesSync(path.join(org, ".git", "index"), past, past);
}

/** The sha256 of a string. */
export function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** True when a symbolic link can be created here (Windows needs a privilege; a test skips when it is lacking). */
export function canSymlink(sandbox: Sandbox): boolean {
  const probe = path.join(sandbox.dir("probe"), "link");
  try {
    fs.symlinkSync(sandbox.root, probe, "dir");
    return true;
  } catch {
    return false;
  }
}

/**
 * Make a named pipe at `file` (POSIX; `mkfifo` of the system). Returns false where a pipe cannot be made (Windows, a
 * system without `mkfifo`), so that a test skips with a reason that was observed, not assumed.
 */
export function makeFifo(file: string): boolean {
  if (WINDOWS) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const run = spawnSync("mkfifo", [file], { stdio: "ignore" });
  return run.status === 0 && fs.lstatSync(file).isFIFO();
}

/** True when `makeFifo` works here (tried once in a directory of the sandbox). */
export function canMkfifo(sandbox: Sandbox): boolean {
  return makeFifo(path.join(sandbox.dir("fifo-probe"), "pipe"));
}

/** `git` in `cwd` with `input` on its standard input (bytes, not text); the output as a trimmed string. */
export function gitInput(
  sandbox: Sandbox,
  cwd: string,
  args: readonly string[],
  input: Buffer,
): string {
  const run = spawnSync("git", [...args], { cwd, env: childEnv(sandbox), input });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(run.stderr)}`);
  return run.stdout.toString("utf8").trim();
}

/**
 * A commit on top of HEAD whose tree is the root tree of HEAD plus one top-level blob named by the raw bytes `name`
 * (the name goes through `git mktree -z`, so no file system has to accept it). The checked-out tree is not touched.
 * Returns the id of the new commit.
 */
export function commitWithRawName(
  sandbox: Sandbox,
  dir: string,
  name: Buffer,
  content = "raw\n",
): string {
  const blob = gitInput(sandbox, dir, ["hash-object", "-w", "--stdin"], Buffer.from(content));
  const listed = spawnSync("git", ["ls-tree", "-z", "HEAD"], { cwd: dir, env: childEnv(sandbox) });
  if (listed.status !== 0) throw new Error(`git ls-tree failed: ${String(listed.stderr)}`);
  const entry = Buffer.concat([Buffer.from(`100644 blob ${blob}\t`), name, Buffer.from([0])]);
  const tree = gitInput(sandbox, dir, ["mktree", "-z"], Buffer.concat([listed.stdout, entry]));
  return git(sandbox, dir, ["commit-tree", tree, "-p", "HEAD", "-m", "a raw name"]);
}

const LISTER = `// A runner of the author tests: prints what modifiedFiles of the version root finds.
import path from "node:path";
import { pathToFileURL } from "node:url";

const [moduleRoot, org, sha] = process.argv.slice(2);
const module = await import(
  pathToFileURL(path.join(moduleRoot, "scripts", "lib", "crewrig-cli", "author", "versions.ts")).href
);
const result = module.modifiedFiles(org, sha);
process.stdout.write(
  JSON.stringify(result.ok ? { ok: true, files: [...result.files].sort() } : result),
);
`;

export type Listing =
  | { readonly ok: true; readonly files: string[] }
  | { readonly ok: false; readonly reason: string };

/** `modifiedFiles(org, sha)` of `versionRoot` run as a child (temporary HOME, controlled PATH), as the check runs it. */
export function listModified(
  sandbox: Sandbox,
  versionRoot: string,
  org: string,
  sha: string,
): Listing {
  const file = path.join(sandbox.dir("lister"), "lister.mjs");
  fs.writeFileSync(file, LISTER);
  const run = spawnSync(process.execPath, [...NODE_FLAGS, file, versionRoot, org, sha], {
    cwd: org,
    env: childEnv(sandbox),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  });
  if (run.status !== 0) throw new Error(`the lister failed: ${run.stderr}`);
  return JSON.parse(run.stdout) as Listing;
}

/** A text that carries no raw control, DEL, C1 or bidirectional character. */
export const RAW_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/;

// ------------------------------------------------------------------------------------ tripwires

/** A command of the organization that a hostile configuration could make git or node run, and the file it writes. */
export interface Tripwire {
  /** A shell command line (POSIX): `cat`s its input, so that a filter using it stays a valid filter. */
  readonly command: string;
  /** The script file itself, for a hook directory. */
  readonly script: string;
  /** Exists once the command ran at least once. */
  readonly marker: string;
}

/** A script that appends to a marker file and copies its input to its output; both live in a directory of their own. */
export function makeTripwire(sandbox: Sandbox, name: string): Tripwire {
  const dir = sandbox.dir(`tripwire-${name}`);
  const marker = path.join(dir, "marker");
  const script = path.join(dir, "run.sh");
  fs.writeFileSync(script, `#!/bin/sh\necho ran >> '${marker}'\ncat\n`);
  fs.chmodSync(script, 0o755);
  return { command: `/bin/sh '${script}'`, script, marker };
}

/**
 * A `git` first on the PATH of every child that logs each invocation (one line per call, argument vector joined by a
 * space) and runs the real git. POSIX only. Returns the log file, which does not exist until git was started.
 */
export function recordGit(sandbox: Sandbox): string {
  const log = path.join(sandbox.dir("gitlog"), "calls.log");
  const shim = path.join(sandbox.bin, "git");
  fs.writeFileSync(
    shim,
    `#!/bin/sh\necho "$*" >> '${log}'\nexec '${path.join(gitDirectory(), "git")}' "$@"\n`,
  );
  fs.chmodSync(shim, 0o755);
  return log;
}

/** Every file under `root` (links not followed) whose bytes contain one of `needles`. */
export function filesHolding(root: string, needles: readonly string[]): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const bytes = fs.readFileSync(full);
        if (needles.some((needle) => bytes.includes(needle))) found.push(full);
      }
    }
  };
  walk(root);
  return found;
}
