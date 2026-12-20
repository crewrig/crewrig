// queue-only-report.ts — the console lines of `ci:queue-only` (spec 0279 R24f, R24i, R24g).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly).
// Exit: none. Every function returns text; snapshotTree is the only one that reads the working tree (git status).
// Finding format: every line starts with `ci-queue-only: ` (the prefix of R24f), tail lines included.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Mode } from "./queue-only-judge.ts";

export const PREFIX = "ci-queue-only: ";

/** One line with the prefix. */
export const line = (text: string): string => `${PREFIX}${text}`;

export interface Counts {
  members: number;
  selected: number;
  queueOnly: number;
  toRun: number;
  skipped: number;
}

export interface SkipLine {
  id: string;
  reason: string;
  detail: string;
}

export interface PlanFacts {
  mergeBase12: string;
  target: string;
  /** The `mode:` text: `host` or `linux-container <image tag>`. */
  mode: string;
  /** The `tree:` text, from treeLine. */
  tree: string;
  /** The prefixed `yq:` lines, from yqLines (host) or imageYqLine (container). */
  yq: string[];
  counts: Counts;
  pool: number;
  timeoutS: number;
  skipped: SkipLine[];
  /** The prefixed hint line of R24(i) (hintLine), or null. */
  hint: string | null;
}

/** The plan block (R24f(i), R24g): base, mode, tree, yq, counts, pool and timeout, one line per skip, the hint. */
export function planBlock(f: PlanFacts): string[] {
  const c = f.counts;
  return [
    line(`base: ${f.mergeBase12}, merge-base of HEAD and ${f.target}`),
    line(`mode: ${f.mode}`),
    line(`tree: ${f.tree}`),
    ...f.yq,
    line(
      `queue members ${c.members}, selected by the pull request run ${c.selected}, queue-only ${c.queueOnly}, to run ${c.toRun}, skipped ${c.skipped}`,
    ),
    line(`pool ${f.pool} jobs, timeout ${f.timeoutS}s per capability`),
    ...f.skipped.map((s) => skipLine(s.id, s.reason, s.detail)),
    ...(f.hint === null ? [] : [f.hint]),
  ];
}

export function skipLine(id: string, reason: string, detail: string): string {
  return line(`skipped ${id} ${reason}: ${detail}`);
}

/** The hint of R24(i): one line on a host that is not Linux with docker on the PATH, for the N capabilities to run. */
export function hintLine(toRun: number): string {
  return line(
    `hint: --linux runs the ${toRun} capabilities to run in a Linux container, where those that skip themselves off Linux are checked`,
  );
}

/** The yq lines of host mode: the host version against the default pin, and a notice when they differ (R24d3a). */
export function yqLines(hostVersion: string, pin: string): string[] {
  const host = hostVersion === "" ? "none (no mikefarah yq on the PATH)" : hostVersion;
  const out = [line(`yq: host ${host}, default pin ${pin}`)];
  if (hostVersion !== pin)
    out.push(
      line(
        "yq: the host yq differs from the default pin: a capability that declares no requires.yq runs with the host yq",
      ),
    );
  return out;
}

/** The yq line of container mode: the versions the image carries (R24i2). */
export function imageYqLine(versions: readonly string[], pin: string): string {
  return line(`yq: image carries ${versions.join(", ")}, default pin ${pin}`);
}

/** The node line of container mode (#2502): the platform and the Node release the image carries, the queue's to compare. */
export function imageNodeLine(platform: string, nodeVersion: string): string {
  return line(`node: image ${platform}, Node ${nodeVersion}`);
}

/** The `tree:` text (R24i4): the working tree in host mode; the merge result, or HEAD alone, in container mode. */
export function treeLine(
  mode: Mode,
  headSha12: string,
  targetSha12: string,
  ancestor: boolean,
): string {
  if (mode === "host") return `working tree at ${headSha12}`;
  if (ancestor) return `${headSha12} (target is an ancestor)`;
  return `merge of ${headSha12} into ${targetSha12}`;
}

/** The notice of uncommitted changes in container mode (R24c, R24i4): they are not in the tree that runs. */
export function linuxDirtyLine(): string {
  return line(
    "notice: the working tree is dirty: uncommitted changes are not included in --linux, which runs the commits of HEAD and the target",
  );
}

/** The progress line of one finished capability (R24f(ii)). */
export function progressLine(
  done: number,
  total: number,
  id: string,
  ok: boolean,
  seconds: number,
): string {
  return line(`[${done}/${total}] ${ok ? "ok" : "FAILED"} ${id} ${seconds.toFixed(1)}s`);
}

/** The last `n` lines of a log, each with the prefix (R24f(iii)). */
export function failureTail(log: string, n: number): string[] {
  const lines = log.replace(/\n$/, "").split("\n");
  return lines.slice(Math.max(0, lines.length - n)).map((l) => `${PREFIX}${l}`);
}

/** The block of one failed capability: its reason, the last `n` lines of its log, and the log path (R24f(iii)). */
export function failureBlock(
  id: string,
  reason: string,
  logPath: string,
  log: string,
  n: number,
): string[] {
  return [
    line(`---- ${id} failed (${reason}): last ${n} lines of its log ----`),
    ...failureTail(log, n),
    line(`log: ${logPath}`),
  ];
}

export interface Totals {
  passed: number;
  failed: number;
  skipped: number;
  wallS: number;
  sumS: number;
}

/** The summary line (R24f(iv)). */
export function summaryLine(t: Totals): string {
  return line(
    `${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped, wall-clock ${t.wallS.toFixed(1)}s (sum ${t.sumS.toFixed(1)}s)`,
  );
}

/** The tree of the working copy: each path of `git status` with its size and mtime; a clean file is absent. */
export function snapshotTree(top: string): Map<string, string> {
  const out = execFileSync(
    "git",
    ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
    {
      cwd: top,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  const snap = new Map<string, string>();
  for (const entry of out.split("\0")) {
    const file = entry.slice(3);
    if (file === "") continue;
    try {
      const st = fs.statSync(path.join(top, file));
      snap.set(file, `${st.size}:${st.mtimeMs}`);
    } catch {
      snap.set(file, "removed");
    }
  }
  return snap;
}

/**
 * The gitignored paths of the working copy (`git status --ignored=traditional`: a wholly ignored directory is one
 * entry, with its trailing slash). Host runs of the capabilities leave some behind (`build/`, `dist-*`), and
 * `lint-markdown` reads them (#2502).
 */
export function snapshotIgnored(top: string): Set<string> {
  const out = execFileSync(
    "git",
    ["status", "--porcelain=v1", "-z", "--ignored=traditional", "--no-renames"],
    {
      cwd: top,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  const found = new Set<string>();
  for (const entry of out.split("\0")) if (entry.startsWith("!! ")) found.add(entry.slice(3));
  return found;
}

/** Ignored paths a run must keep: the installed dependencies, which the next task needs. */
const KEPT_IGNORED = /(^|\/)(node_modules|\.git)(\/|$)/;

/**
 * Remove `target` and what it holds, except a `node_modules` or `.git` directory at any depth, which stays.
 * Returns whether anything was removed.
 */
function removeKeeping(target: string): boolean {
  const st = fs.lstatSync(target);
  if (!st.isDirectory()) {
    fs.rmSync(target, { force: true });
    return true;
  }
  let any = false;
  for (const name of fs.readdirSync(target)) {
    if (name === "node_modules" || name === ".git") continue;
    if (removeKeeping(path.join(target, name))) any = true;
  }
  if (fs.readdirSync(target).length === 0) {
    fs.rmdirSync(target);
    any = true;
  }
  return any;
}

/**
 * Remove the ignored paths that appeared during the run (present in `after`, absent from `before`), and return
 * those removed. Only a relative path that stays inside `top` is touched, and `node_modules` is kept: nothing the
 * run did not create is ever removed (#2502; scripts/check-host-safety.ts).
 */
export function removeNewIgnored(
  top: string,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): string[] {
  const removed: string[] = [];
  const root = path.resolve(top);
  for (const rel of [...after].sort()) {
    if (before.has(rel) || KEPT_IGNORED.test(rel) || path.isAbsolute(rel)) continue;
    // A directory entry is a whole ignored directory: when anything ignored in it existed before the run (the
    // status listed it file by file because an untracked file was beside it), the directory is not the run's.
    if (rel.endsWith("/") && [...before].some((b) => b.startsWith(rel))) continue;
    // The reverse: `before` held the whole directory as one entry and the run added an untracked file beside the
    // ignored one, so the status now lists the ignored file by name. A path under a directory entry of `before`
    // existed before the run.
    if ([...before].some((b) => b.endsWith("/") && rel.startsWith(b))) continue;
    const target = path.resolve(root, rel);
    if (target === root || !target.startsWith(`${root}${path.sep}`)) continue;
    try {
      if (removeKeeping(target)) removed.push(rel);
    } catch {
      // A path that cannot be removed stays and is not reported as cleaned.
    }
  }
  return removed;
}

/** The notice for the ignored paths the run created and this task removed. */
export function ignoredNotice(removed: readonly string[]): string[] {
  if (removed.length === 0) return [];
  const shown = removed.slice(0, 10).join(", ");
  const more = removed.length > 10 ? ` and ${removed.length - 10} more` : "";
  return [
    line(
      `notice: removed ${removed.length} ignored path(s) the capability runs created in the shared working tree: ${shown}${more}`,
    ),
  ];
}

/** The paths whose state differs between two snapshots, sorted. */
export function treeChanges(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((p) => before.get(p) !== after.get(p)).sort();
}

/** The notice (never a failure) for files a capability run changed in the shared working tree (R24f). */
export function treeNotice(changes: readonly string[]): string[] {
  if (changes.length === 0) return [];
  const shown = changes.slice(0, 10).join(", ");
  const more = changes.length > 10 ? ` and ${changes.length - 10} more` : "";
  return [
    line(
      `notice: the capability runs changed ${changes.length} file(s) of the shared working tree: ${shown}${more} (CI runs each job in its own checkout)`,
    ),
  ];
}
