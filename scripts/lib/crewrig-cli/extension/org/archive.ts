// archive.ts — the strict reader of an organization artifact (spec 0334 R7). `author pack` writes a gzip of a ustar archive, whose entries
// are `./<rel>` and `./<rel>/`, and writes a PAX `path` record before an entry whose name does not fit (tar-header.ts). The reader accepts
// exactly that: regular files and directories, and a PAX header that carries a path. A link, a special file, an absolute path, a `..`
// segment, a backslash or a drive letter, two names equal but for case, an unknown PAX key that could change a path, a link or a size, a
// bad header checksum, a truncated entry, or output above the caps refuses the whole archive before anything is written.

import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";

const BLOCK = 512;
/** The caps of an artifact: its expanded size, its entries and one file (spec 0334 R7). Generous for an extension, bounded for a hostile one. */
const MAX_EXPANDED = 256 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const MAX_FILE = 64 * 1024 * 1024;
/** The PAX keys that do not change a path, a link, a size or the text of a name, and so may be ignored. */
const HARMLESS_PAX = new Set([
  "mtime",
  "atime",
  "ctime",
  "comment",
  "uid",
  "gid",
  "uname",
  "gname",
]);

export interface ArchiveEntry {
  readonly kind: "dir" | "file";
  /** The path relative to the archive root, `/`-separated, with no `./` prefix. */
  readonly rel: string;
  readonly mode: number;
  readonly data: Buffer;
}

export type ArchiveResult =
  | { readonly ok: true; readonly entries: readonly ArchiveEntry[] }
  | { readonly ok: false; readonly message: string };

class Refusal extends Error {}

function refuse(message: string): never {
  throw new Refusal(message);
}

/** A NUL- or space-terminated text field of a header block. */
function textField(block: Buffer, offset: number, length: number): string {
  const slice = block.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

/** An octal number field; a base-256 size (high bit set) and any other text are refused. */
function octalField(block: Buffer, offset: number, length: number): number {
  if ((block[offset] ?? 0) & 0x80) refuse("a base-256 size or id is not read");
  const text = textField(block, offset, length)
    .replace(/[ \0]+$/, "")
    .trim();
  if (!/^[0-7]*$/.test(text)) refuse("a header holds a field that is not octal");
  return text === "" ? 0 : Number.parseInt(text, 8);
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
  }
  return sum === octalField(block, 148, 8);
}

/** The records of a PAX header: `<length> <key>=<value>\n`, the value a UTF-8 text; the path it names, when it names one. */
function paxPath(body: Buffer): string | undefined {
  let pathText: string | undefined;
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space === -1) refuse("a PAX record has no length");
    const length = Number(body.subarray(at, space).toString("latin1"));
    if (!Number.isSafeInteger(length) || length <= 0 || at + length > body.length) {
      refuse("a PAX record has a bad length");
    }
    const record = body.subarray(space + 1, at + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals === -1) refuse("a PAX record has no key");
    const key = record.slice(0, equals);
    if (key === "path") pathText = record.slice(equals + 1);
    else if (!HARMLESS_PAX.has(key)) refuse(`a PAX header holds ${key}, which is not read`);
    at += length;
  }
  return pathText;
}

/** The entry name of a path, checked as spec 0334 R7 requires; the relative path it names. */
function relativeOf(name: string): string {
  if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name)) {
    refuse(`entry ${JSON.stringify(name)} is an absolute path or holds a backslash`);
  }
  const trimmed = name.replace(/^\.\/?/, "").replace(/\/$/, "");
  if (trimmed === "") return "";
  const parts = trimmed.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    refuse(`entry ${JSON.stringify(name)} has an empty, dot or parent segment`);
  }
  return parts.join("/");
}

/** Parse a gzip of a tar archive, refusing every entry the spec does not allow; the entries in archive order. */
export function readArchive(gzipped: Buffer): ArchiveResult {
  try {
    return { ok: true, entries: parseEntries(unzip(gzipped)) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, message: error.message };
    throw error;
  }
}

function unzip(gzipped: Buffer): Buffer {
  try {
    return zlib.gunzipSync(gzipped, { maxOutputLength: MAX_EXPANDED });
  } catch {
    return refuse("the artifact is not a gzip archive, or it expands above the size cap");
  }
}

function parseEntries(tar: Buffer): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  const seen = new Map<string, { readonly rel: string; readonly kind: "dir" | "file" }>();
  let offset = 0;
  let paxName: string | undefined;
  while (offset + BLOCK <= tar.length) {
    const block = tar.subarray(offset, offset + BLOCK);
    if (block.every((byte) => byte === 0)) break;
    if (!checksumOk(block)) refuse("an entry header has a bad checksum");
    const magic = textField(block, 257, 6);
    const prefix = magic === "ustar" ? textField(block, 345, 155) : "";
    const name = prefix === "" ? textField(block, 0, 100) : `${prefix}/${textField(block, 0, 100)}`;
    const mode = octalField(block, 100, 8);
    const size = octalField(block, 124, 12);
    const type = String.fromCharCode(block[156] ?? 0);
    offset += BLOCK;
    const padded = Math.ceil(size / BLOCK) * BLOCK;
    if (offset + padded > tar.length) refuse("an entry is truncated");
    const data = tar.subarray(offset, offset + size);
    offset += padded;
    if (type === "x") {
      paxName = paxPath(data);
      continue;
    }
    const rel = relativeOf(paxName ?? name);
    paxName = undefined;
    if (type !== "0" && type !== "\0" && type !== "5") {
      refuse(`entry ${JSON.stringify(rel || name)} is a link or a special file, which is refused`);
    }
    if (rel === "") continue;
    if (entries.length >= MAX_ENTRIES) refuse("the artifact holds more entries than the cap");
    if (type !== "5" && size > MAX_FILE)
      refuse(`entry ${JSON.stringify(rel)} is above the file cap`);
    const kind = type === "5" ? "dir" : "file";
    const key = rel.toLowerCase();
    const known = seen.get(key);
    if (known !== undefined && (known.rel !== rel || kind === "file" || known.kind === "file")) {
      refuse(
        `entry ${JSON.stringify(rel)} repeats an entry, or differs from ${JSON.stringify(known.rel)} only by case`,
      );
    }
    seen.set(key, { rel, kind });
    entries.push({ kind, rel, mode, data: Buffer.from(data) });
  }
  return entries;
}

/**
 * Write the entries of an artifact under `dest`, a new empty directory. Returns the refusal message, or undefined when every entry was
 * written. Files are 0644, or 0755 when the archive marks them executable; no link is created.
 */
export function extractArchive(gzipped: Buffer, dest: string): string | undefined {
  const parsed = readArchive(gzipped);
  if (!parsed.ok) return parsed.message;
  for (const entry of parsed.entries) {
    const target = path.join(dest, ...entry.rel.split("/"));
    if (entry.kind === "dir") {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const mode = (entry.mode & 0o111) !== 0 ? 0o755 : 0o644;
    fs.writeFileSync(target, entry.data, { mode, flag: "wx" });
  }
  return undefined;
}
