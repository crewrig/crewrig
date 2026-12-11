// install-record.ts — the install record of a two-root `setup` (spec 0315 delta-04 R25, R27).
//
// For each CLI, a two-root run keeps `~/.crewrig/install-records/<cli>.json`: every placement of the tiers `org` and
// `community` it made for that CLI (a file or directory under the CLI's home, or an entry it wrote into a settings or
// MCP file), each with the organization source it came from and a SHA-256 of what was written. The run notes its
// placements in a `PlacementLog` as it makes them (tier-install.ts, antigravity-tier.ts, tier-authored.ts,
// steps-rules.ts, org-mcp-fold.ts, mcp-claude-step.ts, mcp-gemini-step.ts) and the `install-record` step
// (steps-install-record.ts) digests them, removes what the organization no longer holds and writes the record.
//
// The record holds paths relative to HOME, entry names, digests and organization-relative sources: no configuration
// value in clear. A record that is not of the shape below is read as empty, so a damaged record never removes
// anything. The paths the `library` tier and the `init-*` skills place are protected: never recorded, never removed.

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { Cli, Io } from "./context.ts";
import { isLegacyEntry, isWrittenEntry, isWrittenPath } from "./install-record-shapes.ts";

/** A placement as the run notes it, before its digest is taken. */
export type Noted =
  | { readonly kind: "path"; readonly path: string; readonly source: string }
  | {
      readonly kind: "entry";
      readonly file: string;
      readonly key: string;
      readonly name: string;
      readonly source: string;
      readonly sourceEntry?: string;
    };

/** A recorded placement: a noted one with the type and digest of what was written. */
export type Placement = Noted & {
  readonly type: "file" | "dir" | "entry";
  readonly sha256: string;
};

/** What one run placed (keyed by `placementKey`) and the paths the `library` tier and the `init-*` skills placed. */
export interface PlacementLog {
  readonly noted: Map<string, Noted>;
  readonly protectedPaths: Set<string>;
}

export function newPlacementLog(): PlacementLog {
  return { noted: new Map(), protectedPaths: new Set() };
}

/** What noting a placement reads of the run; `placements` is set in a two-root run only. */
export interface NoteCtx {
  readonly home: string;
  /** `sources`: each compiled organization component's source, keyed by `sourceKey` (tier-components.ts). */
  readonly org?: { readonly dir: string; readonly sources?: ReadonlyMap<string, string> };
  readonly placements?: PlacementLog;
}

/** One key per placed path or per entry of a file: two placements with the same key are the same placement. */
export function placementKey(p: Noted): string {
  return p.kind === "path" ? `path\0${p.path}` : `entry\0${p.file}\0${p.key}\0${p.name}`;
}

/** `abs` relative to HOME with `/` separators, or `undefined` when it is not strictly under HOME. */
export function homeRelative(home: string, abs: string): string | undefined {
  const rel = path.relative(home, abs);
  if (rel === "" || path.isAbsolute(rel) || rel.split(path.sep)[0] === "..") return undefined;
  return rel.split(path.sep).join("/");
}

/** Note a file or directory the run placed at `abs` from the organization's `source`. */
export function notePath(ctx: NoteCtx, abs: string, source: string): void {
  const rel = homeRelative(ctx.home, abs);
  if (ctx.placements === undefined || rel === undefined) return;
  const noted: Noted = { kind: "path", path: rel, source };
  ctx.placements.noted.set(placementKey(noted), noted);
}

/** Protect a path the `library` tier or an `init-*` skill placed: it is never recorded and never removed. */
export function protectPath(ctx: NoteCtx, abs: string): void {
  const rel = homeRelative(ctx.home, abs);
  if (ctx.placements !== undefined && rel !== undefined) ctx.placements.protectedPaths.add(rel);
}

/** Note the entry `name` under `key` that the run wrote into the JSON file `file` (absolute). */
export function noteEntry(
  ctx: NoteCtx,
  file: string,
  key: string,
  name: string,
  source: string,
  sourceEntry?: string,
): void {
  const rel = homeRelative(ctx.home, file);
  if (ctx.placements === undefined || rel === undefined) return;
  const noted: Noted = {
    kind: "entry",
    file: rel,
    key,
    name,
    source,
    ...(sourceEntry === undefined ? {} : { sourceEntry }),
  };
  ctx.placements.noted.set(placementKey(noted), noted);
}

/**
 * A path key that two spellings of one directory entry share on a case-insensitive, normalization-insensitive volume
 * (APFS, NTFS): `Init-team` and `init-team`, or a precomposed and a decomposed accent, fold to one key.
 */
export function foldKey(rel: string): string {
  return rel.normalize("NFC").toLowerCase().normalize("NFC");
}

/** The key of a compiled component in `NoteCtx.org.sources` (filled by `tierSources` of tier-components.ts). */
export function sourceKey(tier: string, kind: "skill" | "agent", name: string): string {
  return `${tier}\0${kind}\0${name}`;
}

/** Note a skill or agent of `tier` placed at `abs`; the `library` tier's placements are protected instead. */
export function noteTierPlacement(
  ctx: NoteCtx,
  tier: string,
  kind: "skill" | "agent",
  name: string,
  abs: string,
): void {
  if (ctx.org === undefined) return;
  if (tier === "library") return protectPath(ctx, abs);
  // The source the compile read, never one rebuilt from the installed name (security pass S3): a component whose
  // source is unknown is not recorded, so it is never removed.
  const source = ctx.org.sources?.get(sourceKey(tier, kind, name));
  if (source !== undefined) notePath(ctx, abs, source);
}

/** The organization source of the authored entry `name` of `type` (spec 0315 R19). */
export function authoredSource(tier: string, type: string, name: string): string {
  return `artifacts/${tier}/${type}/${name}`;
}

/**
 * Note an authored entry placed at `<dest>/<name>`. A Gemini command (`staged` set) is placed from its compiled
 * `<name>.toml`, whose source is the command the compile read under that name.
 */
export function noteAuthoredPath(
  ctx: NoteCtx,
  tier: string,
  type: string,
  dest: string,
  name: string,
  staged?: string,
): void {
  if (staged === undefined)
    return notePath(ctx, path.join(dest, name), authoredSource(tier, type, name));
  const source = ctx.org?.sources?.get(sourceKey(tier, "skill", name.replace(/\.toml$/, "")));
  if (source !== undefined) notePath(ctx, path.join(dest, name), source);
}

/** Note a Claude Code user-scope server the run registered with `claude mcp add` (read back from `~/.claude.json`). */
export function noteClaudeServer(
  ctx: NoteCtx,
  name: string,
  source: string,
  sourceEntry?: string,
): void {
  noteEntry(ctx, path.join(ctx.home, CLAUDE_JSON), "mcpServers", name, source, sourceEntry);
}

// ------------------------------------------------------------------------------------- the record file

/** The CLI home directories a record's paths may name, by CLI (the first segment of every path). */
const CLI_ROOTS: Readonly<Record<Cli, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".copilot",
  antigravity: ".gemini",
};

/** The file Claude Code keeps its user-scope MCP servers in; its entries are removed with `claude mcp remove`. */
export const CLAUDE_JSON = ".claude.json";

/** The server-name rule of `claude mcp add` arguments (org-mcp-claude-argv.ts), for a name that is spawned. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** `~/.crewrig/install-records/<cli>.json`. */
export function recordFile(home: string, cli: Cli): string {
  return path.join(home, ".crewrig", "install-records", `${cli}.json`);
}

/** A relative path with `/` separators, no empty, `.`, `..` or drive segment, no backslash and no control character. */
export function isPlainRelative(rel: unknown): rel is string {
  if (typeof rel !== "string" || rel === "" || /[\\:\u0000-\u001f]/.test(rel)) return false;
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** Whether `rel` lies at least `depth` segments deep under the CLI's own home directory. */
function underCliRoot(cli: Cli, rel: unknown, depth: number): rel is string {
  if (!isPlainRelative(rel)) return false;
  const segments = rel.split("/");
  return segments[0] === CLI_ROOTS[cli] && segments.length >= depth;
}

/** An organization-relative source: an overlay file of R16, or an entry of either tier. */
function isSource(source: unknown): boolean {
  if (source === "AGENTS.org.md" || source === "mcp-servers.org.json") return true;
  if (!isPlainRelative(source)) return false;
  const segments = source.split("/");
  return (
    segments[0] === "artifacts" &&
    ["community", "org"].includes(segments[1] ?? "") &&
    segments.length >= 4
  );
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && !/[\u0000-\u001f]/.test(value);

/**
 * Whether one element of `placements` has a shape for `cli`. The reader (`read`) also takes the legacy entry shapes of
 * spec 0315 delta-10 R47; the writer (`write`) takes only the shapes the run writes.
 */
function isPlacement(cli: Cli, value: unknown, mode: "read" | "write"): value is Placement {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  if (typeof p["sha256"] !== "string" || !SHA256.test(p["sha256"]) || !isSource(p["source"]))
    return false;
  // Beyond the syntax, only the shapes the run writes (install-record-shapes.ts, security pass S2).
  if (p["kind"] === "path")
    return (
      (p["type"] === "file" || p["type"] === "dir") &&
      underCliRoot(cli, p["path"], 2) &&
      isWrittenPath(cli, p["path"])
    );
  if (p["kind"] !== "entry" || p["type"] !== "entry") return false;
  const { file, key, name } = p;
  if (!isText(key) || !isText(name) || typeof file !== "string") return false;
  if (p["sourceEntry"] !== undefined && !isText(p["sourceEntry"])) return false;
  const known =
    isWrittenEntry(cli, file, key, name) ||
    (mode === "read" && isLegacyEntry(cli, file, key, name));
  if (!known) return false;
  if (cli === "claude" && file === CLAUDE_JSON)
    return key === "mcpServers" && SERVER_NAME.test(name);
  return underCliRoot(cli, file, 2) && file.endsWith(".json");
}

/**
 * The placements of the record of `cli`. An absent record is the empty list (a first run). A record that is not
 * JSON or not of the expected shape is the empty list too, with one line naming the file: it never removes anything.
 */
export function readRecord(home: string, cli: Cli, io: Pick<Io, "err">): Placement[] {
  const file = recordFile(home, cli);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    text = "";
  }
  try {
    const doc = JSON.parse(text) as Record<string, unknown>;
    const list = doc["placements"];
    if (doc["version"] === 1 && doc["cli"] === cli && Array.isArray(list))
      if (list.every((p) => isPlacement(cli, p, "read"))) return list as Placement[];
  } catch {
    // reported below
  }
  io.err(
    `  WARNING: the install record ${escapeControl(file)} is unreadable or not of the expected shape; it is treated as empty and nothing is removed.`,
  );
  return [];
}

/**
 * Whether the JSON entry `name` under `key` of `file` (absolute) is one crewrig wrote: a placement this run has noted, or
 * a placement of the record an earlier run wrote. Any other entry is the operator's. A record that is not valid is read
 * as empty here, silently: the install-record step names it once, at the end of the run.
 */
export function isCrewrigEntry(
  ctx: Pick<NoteCtx, "home" | "placements">,
  cli: Cli,
  file: string,
  key: string,
  name: string,
): boolean {
  const rel = homeRelative(ctx.home, file);
  if (rel === undefined) return false;
  // The source is not part of the key, so a placeholder stands in for it.
  const k = placementKey({ kind: "entry", file: rel, key, name, source: "" });
  if (ctx.placements?.noted.has(k)) return true;
  return readRecord(ctx.home, cli, { err: () => undefined }).some((p) => placementKey(p) === k);
}

/**
 * Write the record of `cli` atomically: a fresh temporary file in the same directory, renamed onto the record. A
 * placement `readRecord` would refuse is left out, so the record this run writes is always one the next run reads.
 * A legacy entry (R47) is written only when `previous`, the placements the earlier record held, holds it under the same
 * key: it is carried over, never created.
 */
export function writeRecord(
  home: string,
  cli: Cli,
  placements: readonly Placement[],
  previous: readonly Placement[] = [],
): void {
  const file = recordFile(home, cli);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const carried = new Set(previous.map(placementKey));
  const sorted = placements
    .filter(
      (p) =>
        isPlacement(cli, p, "write") ||
        (carried.has(placementKey(p)) && isPlacement(cli, p, "read")),
    )
    .sort((a, b) => (placementKey(a) < placementKey(b) ? -1 : 1));
  const text = `${JSON.stringify({ version: 1, cli, placements: sorted }, null, 2)}\n`;
  const temp = path.join(path.dirname(file), `.${cli}.json.${randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
