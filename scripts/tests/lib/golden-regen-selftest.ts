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

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const NODE = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const SETUP_SUITES = ["claude", "gemini", "copilot", "antigravity"].flatMap((cli) => [
  `scripts/tests/setup-golden-${cli}.test.ts`,
  `scripts/tests/setup-golden-${cli}-b.test.ts`,
]);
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

/** The failure of a regeneration that did not exit 0, did not start or ran past its limit. */
export function deadVerdict(why: string): string {
  return `dead (${why})`;
}

/** The failure of a regeneration that changed files of its copy (the first ten named), or undefined when none changed. */
export function changedVerdict(changed: readonly string[]): string | undefined {
  if (changed.length === 0) return undefined;
  const shown = changed.slice(0, 10).join(", ");
  return `would change ${shown}${changed.length > 10 ? ` and ${changed.length - 10} more` : ""}`;
}

/** What one family's run produced: its failure, when it has one, and the last lines of its output. */
export interface FamilyOutcome {
  readonly failure: string | undefined;
  readonly tail: string;
}

/** Runs one family's regeneration in `dir`, as a child process of its own: resolves to its outcome, never rejects. */
function runFamily(family: Family, dir: string): Promise<FamilyOutcome> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...family.args],
      {
        cwd: dir,
        env: childEnv(family.env),
        encoding: "utf8",
        maxBuffer: MAX_BUFFER,
        timeout: FAMILY_TIMEOUT_MS,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          const tail = `${stdout}${stderr}`.trimEnd().split("\n").slice(-15).join("\n");
          const why = typeof error.code === "number" ? `exit ${error.code}` : error.message;
          resolve({ failure: deadVerdict(why), tail });
          return;
        }
        resolve({ failure: changedVerdict(changedFiles(dir)), tail: "" });
      },
    );
  });
}

/** The copies a run uses at once: the families of a shard run one family at a time on each copy. */
export const COPIES = 2;

/** What the scheduler needs of the copies: how one is made, how a family runs in it, how it is restored and removed. */
export interface CopyOps {
  readonly make: () => string;
  readonly run: (family: Family, dir: string) => Promise<FamilyOutcome>;
  readonly restore: (dir: string) => void;
  readonly remove: (dir: string) => void;
}

/** The report of one family: its failure (undefined when it passed), its run time in seconds and the tail of its output. */
export interface FamilyReport {
  readonly family: Family;
  readonly failure: string | undefined;
  readonly seconds: number;
  readonly tail: string;
}

/**
 * Runs `families` on `copies` copies at once. Each copy takes the next family of the table when it is free, runs it and is
 * restored to its baseline, so a copy runs one family at a time. A family that fails (or throws) does not stop the others.
 * The reports come back in the order of the table. A copy that cannot be made or restored is an error of the run: the
 * families are still run on the other copies, then the error is thrown. Every copy is removed once all of them are done.
 */
export async function runFamiliesInCopies(
  families: readonly Family[],
  copies: number,
  ops: CopyOps,
): Promise<FamilyReport[]> {
  const reports = new Array<FamilyReport>(families.length);
  const dirs: string[] = [];
  const problems: unknown[] = [];
  let next = 0;
  const lane = async (): Promise<void> => {
    let dir: string;
    try {
      dir = ops.make();
    } catch (error) {
      problems.push(error);
      return;
    }
    dirs.push(dir);
    while (next < families.length) {
      const index = next;
      next += 1;
      const family = families[index] as Family;
      const started = Date.now();
      let outcome: FamilyOutcome;
      try {
        outcome = await ops.run(family, dir);
      } catch (error) {
        outcome = {
          failure: deadVerdict(error instanceof Error ? error.message : String(error)),
          tail: "",
        };
      }
      try {
        ops.restore(dir);
      } catch (error) {
        problems.push(error);
        return;
      }
      reports[index] = {
        family,
        failure: outcome.failure,
        seconds: (Date.now() - started) / 1000,
        tail: outcome.tail,
      };
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(copies, families.length) }, lane));
  } finally {
    for (const dir of dirs) ops.remove(dir);
  }
  if (problems.length > 0) throw problems[0];
  return reports;
}

async function main(argv: readonly string[]): Promise<number> {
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

  const reports = await runFamiliesInCopies(selected, COPIES, {
    make: () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-regen-selftest-"));
      try {
        makeCopy(dir);
      } catch (error) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      return dir;
    },
    run: runFamily,
    restore,
    remove: (dir) => fs.rmSync(dir, { recursive: true, force: true }),
  });
  let failed = 0;
  for (const report of reports) {
    const seconds = report.seconds.toFixed(1);
    if (report.failure === undefined) {
      say(`${report.family.id} ok (${seconds}s)`);
      continue;
    }
    failed += 1;
    if (report.tail !== "") process.stderr.write(`${report.tail}\n`);
    complain(`FAIL ${report.family.id}: ${report.failure} (${seconds}s)`);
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
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      complain(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
