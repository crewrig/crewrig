// install-record-remove.ts — digests and the guarded removal of a recorded placement (spec 0315 delta-04 R25).
//
// A digest never follows a link: a file is hashed by its bytes, a directory by the sorted list of what it holds
// (directories, files with their own SHA-256, links by their target text), an entry by its compact JSON. A recorded
// placement is removed only when its current digest equals the recorded one, and only through a path that passes
// through no link from HOME down: a path placement is first renamed to a fresh name in its own directory (one atomic
// step that takes it out of place), digested again there, then deleted. A placement that changed meanwhile is restored
// without replacing whatever stands at its path (`restore`); when that is refused it stays set aside, and it is named.
// An entry of a JSON file is removed by an atomic rewrite of that file; a Claude Code server by `claude mcp remove`.
// `sweepLeftovers` removes what an earlier removal left set aside, under the same digest rule, and names the rest.

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { writeJsonCompact } from "../extension/json-write.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import { parseJson } from "../extension/json-ordered.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";
import type { Io, Spawner } from "./context.ts";
import { CLAUDE_JSON } from "./install-record.ts";
import type { Noted, Placement } from "./install-record.ts";
import { writeJsonConfigSecure } from "./json-secure.ts";

/** The type and digest of what stands at a placement now, or `undefined` when nothing (or a link) stands there. */
export type Digest = {
  readonly type: Placement["type"];
  readonly sha256: string;
};

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

function treeLines(dir: string, rel: string, out: string[]): void {
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const shown = JSON.stringify(rel === "" ? name : `${rel}/${name}`);
    const stat = fs.lstatSync(abs);
    if (stat.isDirectory()) {
      out.push(`d ${shown}`);
      treeLines(abs, rel === "" ? name : `${rel}/${name}`, out);
    } else if (stat.isFile()) out.push(`f ${shown} ${sha256(fs.readFileSync(abs))}`);
    else if (stat.isSymbolicLink()) out.push(`l ${shown} ${JSON.stringify(fs.readlinkSync(abs))}`);
    else out.push(`o ${shown}`);
  }
}

/** The digest of the file or directory at `abs`, never following a link; `undefined` for a link or nothing. */
export function pathDigest(abs: string): Digest | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return undefined;
  }
  if (stat.isFile()) return { type: "file", sha256: sha256(fs.readFileSync(abs)) };
  if (!stat.isDirectory()) return undefined;
  const lines: string[] = [];
  treeLines(abs, "", lines);
  return { type: "dir", sha256: sha256(lines.join("\n")) };
}

/** The entry `name` under `key` of the JSON file `file`, or `undefined` when the file, the key or the entry is absent. */
export function readEntry(file: string, key: string, name: string): JsonValue | undefined {
  try {
    const doc = parseJson(fs.readFileSync(file, "utf8"), file);
    const members = doc instanceof Map ? doc.get(key) : undefined;
    return members instanceof Map ? members.get(name) : undefined;
  } catch {
    return undefined;
  }
}

export function entryDigest(value: JsonValue): Digest {
  return { type: "entry", sha256: sha256(writeJsonCompact(value)) };
}

/**
 * `home` joined with the record path `rel`, when no segment from HOME down to `rel`'s parent is a link or anything
 * but a directory; `undefined` otherwise. HOME itself may be a link (a profile on another volume).
 */
export function guardedPath(home: string, rel: string): string | undefined {
  const segments = rel.split("/");
  let current = home;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    try {
      if (!fs.lstatSync(current).isDirectory()) return undefined;
    } catch {
      return undefined;
    }
  }
  return path.join(current, segments.at(-1) ?? "");
}

/** What the removal of one recorded placement did; `aside` is a placement left set aside (see `removePathPlacement`). */
export type Removal = "removed" | "changed" | "gone" | "unsafe" | "failed" | "aside";

/** A removal outcome and, when something was left set aside, its HOME-relative path (forward slashes). */
export interface RemovalResult {
  readonly outcome: Removal;
  readonly aside?: string;
}

/** The digest of what a noted placement holds now, under HOME; `undefined` when nothing digestible stands there. */
export function currentDigest(home: string, p: Noted): Digest | undefined {
  const rel = p.kind === "path" ? p.path : p.file;
  const abs = guardedPath(home, rel);
  if (abs === undefined) return undefined;
  if (p.kind === "path") return pathDigest(abs);
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) return undefined;
  } catch {
    return undefined;
  }
  const value = readEntry(abs, p.key, p.name);
  return value === undefined ? undefined : entryDigest(value);
}

function same(a: Digest | undefined, p: Placement): boolean {
  return a !== undefined && a.type === p.type && a.sha256 === p.sha256;
}

/** The HOME-relative directory a record path lies in: all its segments but the last, `""` for HOME itself. */
export function parentDir(rel: string): string {
  return rel.split("/").slice(0, -1).join("/");
}

const inDir = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);

/**
 * Put `aside` back at `abs` without replacing what stands there. A file goes back by a hard link, which fails on any
 * entry, then the aside is unlinked. A directory goes back by `renameSync` on POSIX only: rename(2) never replaces a
 * file or a non-empty directory with a directory, and the empty directory it may replace holds nothing. Windows has
 * no such rename (it replaced a file with a directory in CI), so there a directory stays aside. `false`: name the aside.
 */
function restore(aside: string, abs: string): boolean {
  try {
    const stat = fs.lstatSync(aside);
    if (stat.isDirectory() && process.platform !== "win32") fs.renameSync(aside, abs);
    else if (stat.isFile()) {
      fs.linkSync(aside, abs);
      fs.unlinkSync(aside);
    } else return false;
    return true;
  } catch {
    return false;
  }
}

// Node 24's `fs` has no `openat`, `renameat`, `unlinkat` or `linkat` and no call relative to a directory handle (only
// `fstat`-style calls take a descriptor), so each call resolves its path from the root again. A parent directory swapped
// for a link between `guardedPath` and the rename is narrowed, not closed: every segment is lstat'ed and the placement is
// digested again once aside. Closing it needs a native addon, out of proportion for a same-user race on identical content.
function removePathPlacement(
  home: string,
  p: Placement & { kind: "path" },
  afterAside?: (abs: string, aside: string) => void,
): RemovalResult {
  const abs = guardedPath(home, p.path);
  if (abs === undefined) return { outcome: "unsafe" };
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return { outcome: "gone" };
  }
  if (stat.isSymbolicLink()) return { outcome: "unsafe" };
  if (!same(pathDigest(abs), p)) return { outcome: "changed" };
  // Out of place in one step, then judged again where nobody else expects it.
  const name = `.crewrig-removing-${randomBytes(6).toString("hex")}`;
  const aside = path.join(path.dirname(abs), name);
  const asideRel = inDir(parentDir(p.path), name);
  fs.renameSync(abs, aside);
  let intact = false;
  try {
    afterAside?.(abs, aside);
    intact = same(pathDigest(aside), p);
  } catch {
    // A digest that cannot be taken proves nothing: the placement goes back, or stays set aside and is named.
  }
  if (!intact) {
    return restore(aside, abs) ? { outcome: "changed" } : { outcome: "aside", aside: asideRel };
  }
  try {
    fs.rmSync(aside, { recursive: true, force: true });
    return { outcome: "removed" };
  } catch {
    // Named only when something is left: a deletion that failed partway, not one that finished.
    const left = fs.lstatSync(aside, { throwIfNoEntry: false }) !== undefined;
    return left ? { outcome: "failed", aside: asideRel } : { outcome: "removed" };
  }
}

export interface RemoveCtx {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly io: Pick<Io, "out" | "err">;
  /** A test seam: called with the absolute paths of a placement and its aside, after the rename and before the digest. */
  readonly afterAside?: (abs: string, aside: string) => void;
}

function removeEntryPlacement(
  ctx: RemoveCtx,
  spawn: Spawner,
  p: Placement & { kind: "entry" },
): Removal {
  // Checked again here, whatever the reader accepted: never a framework server, never another key of ~/.claude.json.
  if (p.key === "mcpServers" && MCP_RESERVED_NAMES.includes(p.name)) return "unsafe";
  if (p.file === CLAUDE_JSON && p.key !== "mcpServers") return "unsafe";
  const abs = guardedPath(ctx.home, p.file);
  if (abs === undefined) return "unsafe";
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) return "unsafe";
  } catch {
    return "gone";
  }
  const value = readEntry(abs, p.key, p.name);
  if (value === undefined) return "gone";
  if (!same(entryDigest(value), p)) return "changed";
  if (p.file === CLAUDE_JSON)
    return spawn(["claude", "mcp", "remove", "--scope", "user", p.name]).status === 0
      ? "removed"
      : "failed";
  try {
    writeJsonConfigSecure({
      ctx,
      file: abs,
      patch: (doc) => {
        const members = doc instanceof Map ? doc.get(p.key) : undefined;
        const held = members instanceof Map ? members.get(p.name) : undefined;
        // The file is read again for the write: an entry that changed since the check stays.
        if (!(members instanceof Map) || held === undefined || !same(entryDigest(held), p))
          throw new ExtError(`.${p.key}.${p.name} changed while it was being removed`);
        const kept = new Map(members);
        kept.delete(p.name);
        return new Map(doc as Map<string, JsonValue>).set(p.key, kept);
      },
    });
  } catch {
    return "failed";
  }
  return "removed";
}

/** Remove one recorded placement when, and only when, what stands there is what the record says was written. */
export function removePlacement(ctx: RemoveCtx, spawn: Spawner, p: Placement): RemovalResult {
  try {
    return p.kind === "path"
      ? removePathPlacement(ctx.home, p, ctx.afterAside)
      : { outcome: removeEntryPlacement(ctx, spawn, p) };
  } catch {
    return { outcome: "failed" };
  }
}

/** A leftover of an earlier removal, by its HOME-relative path, and whether the sweep removed it. */
export interface Leftover {
  readonly rel: string;
  readonly removed: boolean;
}

/**
 * The leftovers (`.crewrig-removing-<12 hex>`) in the HOME-relative directories `dirs`, skipping a directory reached
 * through a link or a non-directory segment. One whose digest is that of a recorded path placement of the same directory
 * is what setup wrote: it goes through the same guarded removal. Any other is never followed, deleted or left unnamed.
 */
export function sweepLeftovers(
  home: string,
  dirs: Iterable<string>,
  recorded: readonly Placement[],
): Leftover[] {
  const out: Leftover[] = [];
  for (const dir of new Set(dirs)) {
    const probe = guardedPath(home, inDir(dir, "x"));
    if (probe === undefined) continue;
    const abs = path.dirname(probe);
    let names: string[];
    try {
      names = fs.readdirSync(abs).sort();
    } catch {
      continue;
    }
    for (const name of names.filter((n) => /^\.crewrig-removing-[0-9a-f]{12}$/.test(n))) {
      const rel = inDir(dir, name);
      const digest = pathDigest(path.join(abs, name));
      const owner = recorded.find(
        (p): p is Placement & { kind: "path" } =>
          p.kind === "path" && parentDir(p.path) === dir && same(digest, p),
      );
      // Named where it is left: a leftover that changed meanwhile and could not go back sits under a new aside.
      const result =
        owner === undefined ? undefined : removePathPlacement(home, { ...owner, path: rel });
      out.push({ rel: result?.aside ?? rel, removed: result?.outcome === "removed" });
    }
  }
  return out;
}
