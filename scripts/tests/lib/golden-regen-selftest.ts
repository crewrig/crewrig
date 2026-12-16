// golden-regen-selftest.ts [family...] | --shard <name> — the liveness check of the golden regenerations
// (issue #2139, PR 5). For each enrolled family it runs the regeneration once on a throwaway copy of the
// tracked tree and fails the family when the regeneration exits non-zero ("dead (exit N)") or changes a
// file of the copy ("would change <files>"). On main a live regeneration reproduces the stored bytes, so
// it writes nothing. The restore and refusal proofs belong to each family's own unit test.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/golden-regen-selftest.ts [family ...]
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/golden-regen-selftest.ts --shard <name>
//
// Linux only: elsewhere it prints one line and exits 0, and the CI task appends the NOTICE
// (linux-only-notice.ts). A family argument restricts the run; `--shard <name>` runs one SHARDS entry
// (one CI job each); no argument runs every family. Exit: 0 every family ok, 1 a family failed, 2 a
// usage error or a SHARDS table that does not place every family in exactly one shard. The copy holds
// `git ls-files -co --exclude-standard`, a copy of node_modules and one baseline commit; after each
// family it is restored to that commit.
//
// A family is enrolled when its regeneration runs to an empty diff on the tree on Linux. EXCLUDED
// lists the others with the reason; each one gets an issue, never a silent skip.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const NODE = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const SETUP_SUITES = ["claude", "gemini", "copilot", "antigravity"].map(
  (cli) => `scripts/tests/setup-golden-${cli}.test.ts`,
);
const MAX_BUFFER = 64 * 1024 * 1024;
const FAMILY_TIMEOUT_MS = 15 * 60 * 1000;
const GIT_IDENTITY = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "user.name=golden-regen-selftest",
  "-c",
  "user.email=golden-regen-selftest@localhost",
];

export interface Family {
  readonly id: string;
  /** Environment that switches the family's regeneration on. */
  readonly env: Readonly<Record<string, string>>;
  /** Arguments of the node executable. */
  readonly args: readonly string[];
}

export const FAMILIES: readonly Family[] = [
  { id: "taskfile-tree", env: {}, args: [...NODE, "scripts/regen-taskfile-tree.ts"] },
  {
    id: "create-extension",
    env: {},
    args: [...NODE, "scripts/tests/lib/create-extension-golden-regen.ts"],
  },
  {
    id: "setup-golden",
    env: { SETUP_GOLDEN_REGEN: "1" },
    args: [...NODE, "--test", ...SETUP_SUITES],
  },
  {
    id: "resolve",
    env: { MODEL_RESOLVE_GOLDEN_REGEN: "1" },
    args: [
      ...NODE,
      "scripts/tests/lib/model-resolve-golden-regen.ts",
      "scripts/tests/fixtures/model-resolve-oracle",
    ],
  },
  { id: "install", env: {}, args: [...NODE, "scripts/tests/lib/install-golden-regen.ts"] },
  { id: "extension", env: {}, args: [...NODE, "scripts/tests/lib/extension-golden-regen.ts"] },
  {
    id: "harness-curator",
    env: { HC_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/harness-curator-golden-regen.ts"],
  },
  {
    id: "skill-scripts",
    env: { SKILL_GOLDEN_OVERLAYS: "1" },
    args: [...NODE, "scripts/tests/lib/skill-scripts-golden-regen.ts"],
  },
  {
    id: "skill-scripts-base",
    env: { SKILL_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/skill-scripts-golden-regen.ts"],
  },
  {
    id: "packaging-release",
    env: { PACKAGING_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/packaging-release-golden-regen.ts"],
  },
];

/** Live TypeScript-recorded regenerations that are not enrolled, with the reason. */
export const EXCLUDED: readonly { readonly id: string; readonly reason: string }[] = [];

/** The CI shards, one job each (golden-regen-setup, -skills, -base); every family sits in exactly one. */
export const SHARDS: Readonly<Record<string, readonly string[]>> = {
  setup: ["setup-golden"],
  skills: [
    "skill-scripts",
    "create-extension",
    "harness-curator",
    "resolve",
    "install",
    "extension",
    "taskfile-tree",
  ],
  base: ["skill-scripts-base", "packaging-release"],
};

/** The problems of a shard table: a family in no shard or in several, an empty shard, an unknown family. */
export function shardProblems(
  families: readonly string[],
  shards: Readonly<Record<string, readonly string[]>>,
): string[] {
  const problems: string[] = [];
  const placed = Object.values(shards).flat();
  for (const id of families) {
    const count = placed.filter((placedId) => placedId === id).length;
    if (count === 0) {
      problems.push(`family ${id} is in no shard`);
    } else if (count > 1) {
      const holders = Object.keys(shards).filter((name) => shards[name]?.includes(id));
      problems.push(
        `family ${id} is listed ${count} times (in ${holders.join(", ")}); it must be listed once`,
      );
    }
  }
  for (const id of new Set(placed)) {
    if (!families.includes(id)) problems.push(`shard table names unknown family ${id}`);
  }
  for (const [name, ids] of Object.entries(shards)) {
    if (ids.length === 0) problems.push(`shard ${name} holds no family`);
  }
  return problems;
}

function say(message: string): void {
  process.stdout.write(`golden-regen-selftest: ${message}\n`);
}

function complain(message: string): void {
  process.stderr.write(`golden-regen-selftest: ${message}\n`);
}

/** The environment of every child process; a git hook's GIT_DIR must not leak into the copy. */
function childEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[key];
  return env;
}

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync("git", [...GIT_IDENTITY, ...args], {
    cwd,
    env: childEnv(),
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

/** Copies the tracked and untracked, not ignored, files of ROOT into `dir`, then commits them as the baseline. */
function makeCopy(dir: string): void {
  const files = git(ROOT, ["ls-files", "-co", "--exclude-standard", "-z"]).split("\0");
  for (const rel of files.filter((file) => file !== "")) {
    const src = path.join(ROOT, rel);
    const stat = fs.lstatSync(src, { throwIfNoEntry: false });
    if (stat === undefined || stat.isDirectory()) continue; // deleted in the worktree
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dst);
    else fs.copyFileSync(src, dst);
  }
  // A copy, not a symlink: loadDependency (scripts/lib/require-dependency.ts) accepts a package only when its
  // realpath lies under the checkout's own node_modules, so a symlinked tree reports every dependency missing.
  if (fs.existsSync(path.join(ROOT, "node_modules"))) {
    fs.cpSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "baseline"]);
}

/** The paths the working tree of `dir` differs from the baseline in, untracked files included. */
function changedFiles(dir: string): string[] {
  return git(dir, ["status", "--porcelain", "--untracked-files=all"])
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(3));
}

function restore(dir: string): void {
  git(dir, ["checkout", "-q", "--", "."]);
  git(dir, ["clean", "-fdq"]);
}

/** Runs one family's regeneration in `dir`; returns the failure ("dead (exit N)" or "would change ...") or undefined. */
function runFamily(family: Family, dir: string): string | undefined {
  const result = spawnSync(process.execPath, [...family.args], {
    cwd: dir,
    env: childEnv(family.env),
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    timeout: FAMILY_TIMEOUT_MS,
  });
  if (result.error !== undefined || result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trimEnd().split("\n").slice(-15);
    process.stderr.write(`${output.join("\n")}\n`);
    const why = result.error !== undefined ? result.error.message : `exit ${String(result.status)}`;
    return `dead (${why})`;
  }
  const changed = changedFiles(dir);
  if (changed.length === 0) return undefined;
  const shown = changed.slice(0, 10).join(", ");
  return `would change ${shown}${changed.length > 10 ? ` and ${changed.length - 10} more` : ""}`;
}

function main(argv: readonly string[]): number {
  const known = FAMILIES.map((family) => family.id);
  const table = shardProblems(known, SHARDS);
  if (table.length > 0) {
    complain(`SHARDS does not place every family in exactly one shard: ${table.join("; ")}`);
    return 2;
  }
  const shardNames = Object.keys(SHARDS).join(", ");
  let only: readonly string[] | undefined; // undefined: every family
  let shard: string | undefined;
  if (argv.includes("--shard")) {
    const name = argv[1];
    if (argv.length !== 2 || argv[0] !== "--shard" || name === undefined || name.startsWith("--")) {
      complain(`usage: --shard <name>, alone on the command line; shards: ${shardNames}`);
      return 2;
    }
    if (!Object.hasOwn(SHARDS, name)) {
      complain(`unknown shard ${name}; shards: ${shardNames}`);
      return 2;
    }
    shard = name;
    only = SHARDS[name];
  } else {
    const unknown = argv.filter((id) => !known.includes(id));
    if (unknown.length > 0) {
      complain(`unknown family ${unknown.join(", ")}; families: ${known.join(", ")}`);
      return 2;
    }
    only = argv.length === 0 ? undefined : argv;
  }
  if (process.platform !== "linux") {
    say("skipped: not Linux, so no regeneration was run");
    return 0;
  }
  const selected = FAMILIES.filter((family) => only === undefined || only.includes(family.id));
  if (shard !== undefined) say(`shard ${shard}: ${selected.map((family) => family.id).join(", ")}`);
  for (const excluded of EXCLUDED) say(`excluded ${excluded.id}: ${excluded.reason}`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-regen-selftest-"));
  let failed = 0;
  try {
    makeCopy(dir);
    for (const family of selected) {
      const started = Date.now();
      const failure = runFamily(family, dir);
      restore(dir);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (failure === undefined) {
        say(`${family.id} ok (${seconds}s)`);
      } else {
        failed += 1;
        complain(`FAIL ${family.id}: ${failure} (${seconds}s)`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  say(
    failed === 0
      ? `all ${selected.length} families ok`
      : `${failed} of ${selected.length} families failed`,
  );
  return failed === 0 ? 0 : 1;
}

// Guarded, so that a test can import SHARDS and shardProblems without running the selftest.
const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
