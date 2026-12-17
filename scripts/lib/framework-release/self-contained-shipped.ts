// self-contained-shipped.ts — the shipped set of the self-contained check (spec 0318 R3 and R5): the component
// roots of an archive list, the membership of a file in the shipped set, and the bounded read of a shipped file
// by its abs path: lstat first, no link followed, a regular file of at most MAX_BYTES, read bounded.

import fs from "node:fs";
import path from "node:path";

import {
  EXCLUDED_DIRS,
  EXTENSION_TREE,
  INIT_COMMAND,
  INIT_SKILL,
  MAX_BYTES,
  SHIPPED_DIRS,
  TEXT_EXTENSIONS,
} from "./self-contained-patterns.ts";
import type { Bundle } from "./self-contained-types.ts";

/** The class `bundled-entry` (spec 0318 R5): the archive paths of exactly the bundles that the staging reports. */
export function bundledEntries(bundles: readonly Bundle[]): ReadonlySet<string> {
  return new Set(bundles.map((entry) => entry.bundle));
}

/** The tree `dist/extensions/<tier>/<name>` of an archive path beneath `dist/extensions/`, or undefined. */
export function extensionTreeOf(file: string): string | undefined {
  return EXTENSION_TREE.exec(file)?.[1];
}

/** The directories that hold a component: an archive directory with SKILL.md or AGENT.md among the list. */
export function componentRoots(archive: readonly string[]): Set<string> {
  const roots = new Set<string>();
  for (const file of archive) {
    const base = path.posix.basename(file);
    if (base !== "SKILL.md" && base !== "AGENT.md") continue;
    const dir = path.posix.dirname(file);
    if (dir !== ".") roots.add(dir);
  }
  return roots;
}

/** The nearest ancestor component directory of an archive path, or undefined outside every component. */
export function rootOf(file: string, roots: ReadonlySet<string>): string | undefined {
  for (
    let dir = path.posix.dirname(file);
    dir !== "." && dir !== "";
    dir = path.posix.dirname(dir)
  ) {
    if (roots.has(dir)) return dir;
  }
  return undefined;
}

export function isShipped(file: string, root: string | undefined): boolean {
  if (!TEXT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) return false;
  const inSet =
    SHIPPED_DIRS.some((dir) => file.startsWith(dir)) ||
    INIT_SKILL.test(file) ||
    INIT_COMMAND.test(file);
  if (!inSet) return false;
  if (root !== undefined) {
    const inside = file
      .slice(root.length + 1)
      .split("/")
      .slice(0, -1);
    if (inside.some((segment) => EXCLUDED_DIRS.has(segment))) return false;
  }
  return true;
}

type Read =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

/** Reads a shipped file: lstat first, no link followed, a regular file of at most MAX_BYTES, read bounded. */
export function readShipped(abs: string): Read {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return { ok: false, reason: "cannot be stat'ed" };
  }
  if (stat.isSymbolicLink()) return { ok: false, reason: "a symbolic link" };
  if (!stat.isFile()) return { ok: false, reason: "not a regular file" };
  if (stat.size > MAX_BYTES) return { ok: false, reason: `larger than ${MAX_BYTES} bytes` };
  let fd: number;
  try {
    fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch {
    return { ok: false, reason: "cannot be opened" };
  }
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) return { ok: false, reason: "not a regular file" };
    const cap = Math.min(opened.size, MAX_BYTES);
    const buffer = Buffer.alloc(cap + 1);
    let total = 0;
    while (total <= cap) {
      const count = fs.readSync(fd, buffer, total, cap + 1 - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > cap) return { ok: false, reason: `larger than ${cap} bytes` };
    return { ok: true, text: buffer.subarray(0, total).toString("utf8") };
  } catch {
    return { ok: false, reason: "cannot be read" };
  } finally {
    fs.closeSync(fd);
  }
}
