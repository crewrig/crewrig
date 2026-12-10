// install-record-remove.ts — digests and the guarded removal of a recorded placement (spec 0315 delta-04 R25).
//
// A digest never follows a link: a file is hashed by its bytes, a directory by the sorted list of what it holds
// (directories, files with their own SHA-256, links by their target text), an entry by its compact JSON. A recorded
// placement is removed only when its current digest equals the recorded one, and only through a path that passes
// through no link from HOME down: a path placement is first renamed to a fresh name in its own directory (one atomic
// step that takes it out of place), digested again there, then deleted, or renamed back when it changed meanwhile.
// An entry of a JSON file is removed by an atomic rewrite of that file; a Claude Code server by `claude mcp remove`.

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

/** What the removal of one recorded placement did. */
export type Removal = "removed" | "changed" | "gone" | "unsafe" | "failed";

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

function removePathPlacement(home: string, p: Placement & { kind: "path" }): Removal {
  const abs = guardedPath(home, p.path);
  if (abs === undefined) return "unsafe";
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return "gone";
  }
  if (stat.isSymbolicLink()) return "unsafe";
  if (!same(pathDigest(abs), p)) return "changed";
  // Out of place in one step, then judged again where nobody else expects it.
  const aside = path.join(path.dirname(abs), `.crewrig-removing-${randomBytes(6).toString("hex")}`);
  fs.renameSync(abs, aside);
  if (!same(pathDigest(aside), p)) {
    fs.renameSync(aside, abs);
    return "changed";
  }
  fs.rmSync(aside, { recursive: true, force: true });
  return "removed";
}

export interface RemoveCtx {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly io: Pick<Io, "out" | "err">;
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
export function removePlacement(ctx: RemoveCtx, spawn: Spawner, p: Placement): Removal {
  try {
    return p.kind === "path"
      ? removePathPlacement(ctx.home, p)
      : removeEntryPlacement(ctx, spawn, p);
  } catch {
    return "failed";
  }
}
