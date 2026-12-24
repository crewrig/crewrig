// rule-digests.ts — the digest record of the rule files a setup placed (spec 0256 R46 a, b, d). One file per CLI,
// `~/.crewrig/rule-digests/<cli>.json`, maps each placed path (relative to HOME) to its type, `file` or `link`, and the
// SHA-256 of what was written: the bytes of a file, the text of a link. A file that still has its recorded digest is one
// CrewRig wrote and nothing else. `policy` marks an organization policy the tier step placed in the rules directory.
// The record is advisory: an absent, unreadable or invalid one reads as empty, which only ever leads to a backup
// (home-backup.ts), never to a deletion without one. Layer 1: node built-ins and repository modules only.

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { Cli, Io } from "./context.ts";
import { homeRelative } from "./install-record.ts";
import { globRegExp, isPlainRelative } from "./rule-names.ts";

/** What the record reads and writes: the HOME of the run, the CLI, and standard error for a warning. */
export interface DigestCtx {
  readonly home: string;
  readonly cli: Cli;
  readonly io: Pick<Io, "err">;
}

/** One recorded file: its type and the digest of what was written; `policy` marks an organization policy. */
export interface DigestEntry {
  readonly type: "file" | "link";
  readonly sha256: string;
  readonly policy?: true;
}

const SHA256 = /^[0-9a-f]{64}$/;
const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

/** `~/.crewrig/rule-digests/<cli>.json`. */
function recordFile(home: string, cli: Cli): string {
  return path.join(home, ".crewrig", "rule-digests", `${cli}.json`);
}

function validEntry(value: unknown): value is DigestEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    (entry["type"] === "file" || entry["type"] === "link") &&
    typeof entry["sha256"] === "string" &&
    SHA256.test(entry["sha256"]) &&
    (entry["policy"] === undefined || entry["policy"] === true)
  );
}

interface Read {
  readonly files: Map<string, DigestEntry>;
  /** The file exists but is not a record of the expected shape; its valid entries are still kept. */
  readonly damaged: boolean;
}

/** The record as a map. An entry whose path is not plain, or whose shape is wrong, is dropped and marks the record damaged. */
function readDigests(ctx: DigestCtx): Read {
  const files = new Map<string, DigestEntry>();
  let text: string;
  try {
    text = fs.readFileSync(recordFile(ctx.home, ctx.cli), "utf8");
  } catch (error) {
    return { files, damaged: (error as NodeJS.ErrnoException).code !== "ENOENT" };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { files, damaged: true };
  }
  const root = typeof doc === "object" && doc !== null ? (doc as Record<string, unknown>) : {};
  const list = root["files"];
  if (root["version"] !== 1 || typeof list !== "object" || list === null) {
    return { files, damaged: true };
  }
  let damaged = false;
  for (const [rel, value] of Object.entries(list as Record<string, unknown>)) {
    if (isPlainRelative(rel) && validEntry(value)) files.set(rel, value);
    else damaged = true;
  }
  return { files, damaged };
}

/** Write the record atomically (a temporary file beside it, renamed onto it), owner-only, as `writeRecord` does. */
function writeDigests(ctx: DigestCtx, files: ReadonlyMap<string, DigestEntry>): void {
  const file = recordFile(ctx.home, ctx.cli);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const text = `${JSON.stringify({ version: 1, files: Object.fromEntries(sorted) }, null, 2)}\n`;
  const temp = path.join(
    path.dirname(file),
    `.${ctx.cli}.json.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** The digest of what `abs` is now: a file's bytes, a link's text; `undefined` when it is neither or cannot be read. */
function digestOf(abs: string): DigestEntry | undefined {
  try {
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink()) return { type: "link", sha256: sha256(fs.readlinkSync(abs)) };
    if (stat.isFile()) return { type: "file", sha256: sha256(fs.readFileSync(abs)) };
  } catch {
    // absent or unreadable: there is nothing to record and nothing to compare
  }
  return undefined;
}

/** The key of `abs` in the record: its path relative to HOME, or `undefined` when it lies outside HOME. */
const keyOf = (ctx: DigestCtx, abs: string): string | undefined => homeRelative(ctx.home, abs);

/** The entry recorded for `abs`, or `undefined`. */
export function recordedEntry(ctx: DigestCtx, abs: string): DigestEntry | undefined {
  const key = keyOf(ctx, abs);
  return key === undefined ? undefined : readDigests(ctx).files.get(key);
}

/** Whether `abs` still holds what the record says was written there: the same type and the same digest. */
export function isUnchanged(ctx: DigestCtx, abs: string): boolean {
  const recorded = recordedEntry(ctx, abs);
  const now = digestOf(abs);
  return (
    recorded !== undefined &&
    now !== undefined &&
    now.type === recorded.type &&
    now.sha256 === recorded.sha256
  );
}

/**
 * Record what `abs` holds now, after the setup wrote it; `policy` marks an organization policy the tier step placed. A
 * failed write warns and goes on: the file then has no record, and the next refresh backs it up.
 */
export function noteWritten(
  ctx: DigestCtx,
  abs: string,
  flags: { readonly policy?: true } = {},
): void {
  const key = keyOf(ctx, abs);
  const now = digestOf(abs);
  if (key === undefined || now === undefined) return;
  const files = new Map(readDigests(ctx).files);
  files.set(key, flags.policy === true ? { ...now, policy: true } : now);
  writeOrWarn(ctx, files, abs);
}

/** Drop the record of `abs`: the file is gone, or the refresh has removed it. Nothing is written when nothing was recorded. */
export function forget(ctx: DigestCtx, abs: string): void {
  const key = keyOf(ctx, abs);
  if (key === undefined) return;
  const { files } = readDigests(ctx);
  if (!files.delete(key)) return;
  writeOrWarn(ctx, files, abs);
}

function writeOrWarn(ctx: DigestCtx, files: ReadonlyMap<string, DigestEntry>, abs: string): void {
  try {
    writeDigests(ctx, files);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.io.err(
      `  WARNING: could not record the digest of ${escapeControl(abs)}: ${escapeControl(reason)}`,
    );
  }
}

/**
 * The names of the recorded files that lie directly in `dir` and match `glob`, in record order. A damaged record is named
 * on standard error: its valid entries still count, and a file it no longer names is backed up before a refresh.
 */
export function recordedNames(ctx: DigestCtx, dir: string, glob: string): string[] {
  const { files, damaged } = readDigests(ctx);
  if (damaged) {
    ctx.io.err(
      `  WARNING: the rule digests ${escapeControl(recordFile(ctx.home, ctx.cli))} are unreadable or not of the expected shape; the rule files they miss are backed up before they are removed.`,
    );
  }
  const rel = homeRelative(ctx.home, dir);
  if (rel === undefined) return [];
  const pattern = globRegExp(glob);
  const names: string[] = [];
  for (const key of files.keys()) {
    const slash = key.lastIndexOf("/");
    const base = key.slice(slash + 1);
    if (slash >= 0 && key.slice(0, slash) === rel && pattern.test(base)) names.push(base);
  }
  return names;
}
