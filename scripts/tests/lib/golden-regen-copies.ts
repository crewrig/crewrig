// The copies of the golden-regen selftest (scripts/tests/lib/golden-regen-selftest.ts): how a copy of the tracked tree
// is made, how one family's regeneration runs in it, how a copy is restored to its baseline, and how the families of a
// run are scheduled over the copies (COPIES at once, one family at a time on each copy).

import { type ExecFileException, execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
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
export function makeCopy(dir: string): void {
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

export function restore(dir: string): void {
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

/**
 * Why a child that did not exit 0 is dead, in one short phrase: its exit code, the limit it ran past, the signal that ended it,
 * or the first line of the error that kept it from starting. Its standard error is never part of the phrase.
 */
function endReason(error: ExecFileException, timeoutMs: number): string {
  if (typeof error.code === "number") return `exit ${error.code}`;
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return `wrote more than ${MAX_BUFFER / (1024 * 1024)} MB`;
  }
  if (error.killed) return `timed out after ${timeoutMs} ms`;
  if (error.signal) return `killed by ${error.signal}`;
  return `did not start: ${error.message.split("\n")[0] ?? ""}`;
}

/**
 * Runs one family's regeneration in `dir`, as a child process of its own, for at most `timeoutMs`: resolves to its outcome,
 * never rejects.
 */
export function runFamily(
  family: Family,
  dir: string,
  timeoutMs = FAMILY_TIMEOUT_MS,
): Promise<FamilyOutcome> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...family.args],
      {
        cwd: dir,
        env: childEnv(family.env),
        encoding: "utf8",
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          const tail = `${stdout}${stderr}`.trimEnd().split("\n").slice(-15).join("\n");
          resolve({ failure: deadVerdict(endReason(error, timeoutMs)), tail });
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
