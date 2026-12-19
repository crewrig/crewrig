// process-tree.ts — the parent table for the descendant test (spec 0252
// requirement 16; PLAN v3 D8 *Parent table*). Linux reads /proc/<pid>/stat;
// macOS and Windows parse what os-inspect.ts returns. This file spawns nothing.
//
// A table is a pid -> parent-pid map, or null when it could not be obtained
// (the owner verdict then says UNVERIFIABLE, never USURPED).
//
// Only Windows needs the cut of stale links (#2460). A Windows process keeps the pid
// of its parent after the parent exits, and pids are reused within seconds, so a
// recorded parent may now be an unrelated process that started later; `cutStaleLinks`
// drops such a link. POSIX needs no cut: it reparents an orphan to init or a
// subreaper, so a recorded PPID always names a live parent, and that parent's pid
// cannot be reused while it lives.

import { servicePlatform } from "./exec.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { processTable } from "./os-inspect.ts";
import { parseProcessRows, type ProcessRow } from "./task-snapshot.ts";

export type ParentTable = ReadonlyMap<number, number>;

export interface TreeOptions {
  platform?: NodeJS.Platform;
  /** Root of the proc file system; a test points it at a fixture tree. */
  procRoot?: string;
}

/** `pid (comm) S ppid ...`: `comm` may hold spaces and parentheses, so cut at the LAST `)`. */
export function parseProcStat(text: string): { pid: number; ppid: number } | null {
  const close = text.lastIndexOf(")");
  const open = text.indexOf("(");
  if (open < 1 || close < open) return null;
  const pid = Number(text.slice(0, open).trim());
  const rest = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const ppid = Number(rest[1]);
  return Number.isInteger(pid) && Number.isInteger(ppid) && rest[1] !== undefined
    ? { pid, ppid }
    : null;
}

/** macOS `ps -axo pid=,ppid=`: two integers per line; any other line makes the table undeterminable. */
export function parsePsTable(text: string): ParentTable | null {
  const table = new Map<number, number>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const m = /^\s*([0-9]+)\s+([0-9]+)\s*$/.exec(line);
    if (m?.[1] === undefined || m[2] === undefined) return null;
    table.set(Number(m[1]), Number(m[2]));
  }
  return table.size === 0 ? null : table;
}

/**
 * Windows: the table of `rows` with every stale link cut. A link is stale when the recorded
 * parent started strictly AFTER the child: the parent's pid was reused, so the child is not
 * its child. The cut link has PPID 0. An equal or a missing start keeps the link, and so does
 * a parent that is not among the rows.
 */
export function cutStaleLinks(rows: readonly ProcessRow[]): ParentTable {
  const starts = new Map<number, number>();
  for (const r of rows) if (r.start !== undefined) starts.set(r.pid, r.start);
  const table = new Map<number, number>();
  for (const r of rows) {
    const parentStart = starts.get(r.ppid);
    const stale = r.start !== undefined && parentStart !== undefined && parentStart > r.start;
    table.set(r.pid, stale ? 0 : r.ppid);
  }
  return table;
}

/** Windows: the `processes` array of the snapshot JSON, with its stale links cut. */
export function parseWindowsTable(stdout: string): ParentTable | null {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return null;
  }
  const raw =
    typeof data === "object" && data !== null ? (data as { processes?: unknown }).processes : null;
  const rows = parseProcessRows(raw);
  return rows === null || rows.length === 0 ? null : cutStaleLinks(rows);
}

function linuxTable(root: string): ParentTable | null {
  const table = new Map<number, number>();
  let names: string[];
  try {
    names = readdirSync(root).filter((n) => /^[0-9]+$/.test(n));
  } catch {
    return null;
  }
  for (const name of names) {
    try {
      const row = parseProcStat(readFileSync(join(root, name, "stat"), "utf8"));
      if (row !== null) table.set(row.pid, row.ppid);
    } catch {
      /* the process exited between the listing and the read */
    }
  }
  return table.size === 0 ? null : table;
}

/** The parent table of the running system, or null when it could not be obtained. */
export function parentTable(opts: TreeOptions = {}): ParentTable | null {
  const platform = opts.platform ?? servicePlatform();
  if (platform === "linux") return linuxTable(opts.procRoot ?? "/proc");
  if (platform !== "darwin" && platform !== "win32") return null;
  const r = processTable(platform, "all");
  if (!r.ok) return null;
  return platform === "darwin" ? parsePsTable(r.stdout) : parseWindowsTable(r.stdout);
}

/** True when `ancestor` is a strict ancestor of `pid` in `table` (cycle-safe). */
export function hasAncestor(table: ParentTable, pid: number, ancestor: number): boolean {
  const seen = new Set<number>();
  for (
    let cur = table.get(pid);
    cur !== undefined && cur > 0 && !seen.has(cur);
    cur = table.get(cur)
  ) {
    if (cur === ancestor) return true;
    seen.add(cur);
  }
  return false;
}

/**
 * The strict ancestors of `pid` in `table`, nearest first. Cycle-safe: stops at a root, a
 * missing parent or a repeated pid.
 */
export function ancestorsOf(table: ParentTable, pid: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>([pid]);
  for (
    let cur = table.get(pid);
    cur !== undefined && cur > 0 && !seen.has(cur);
    cur = table.get(cur)
  ) {
    out.push(cur);
    seen.add(cur);
  }
  return out;
}

/** Every strict descendant of `root`, ascending: the set `stop` snapshots before ending a task. */
export function descendants(table: ParentTable, root: number): number[] {
  return [...table.keys()]
    .filter((p) => p !== root && hasAncestor(table, p, root))
    .sort((a, b) => a - b);
}
