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
// value in clear. Its file is read and written by install-record-file.ts. The paths the `library` tier and the `init-*`
// skills place are protected: never recorded, never removed.

import path from "node:path";

/** The file Claude Code keeps its user-scope MCP servers in; its entries are removed with `claude mcp remove`. */
export const CLAUDE_JSON = ".claude.json";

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
    }
  | {
      /** The wiring entry of an organization hook (spec 0324 R17): a hook entry lies in an array, under no key of its own. */
      readonly kind: "hook";
      readonly file: string;
      /** The native event the entry is wired on. */
      readonly event: string;
      /** The key of the organization (org-hooks/key.ts) and the name of the hook that the entry runs. */
      readonly key: string;
      readonly name: string;
      readonly source: string;
    };

/** The wiring entry of an organization hook, as the run notes it. */
export type NotedHook = Extract<Noted, { kind: "hook" }>;

/** A recorded placement: a noted one with the type and digest of what was written. */
export type Placement = Noted & {
  readonly type: "file" | "dir" | "entry";
  readonly sha256: string;
};

/** A recorded path or keyed entry: every placement but the wiring entry of an organization hook. */
export type KeyedPlacement = Exclude<Placement, { kind: "hook" }>;

/** What one run placed (keyed by `placementKey`) and the paths the `library` tier and the `init-*` skills placed. */
export interface PlacementLog {
  readonly noted: Map<string, Noted>;
  readonly protectedPaths: Set<string>;
  /** Whether `overlay.<tier>` was answered `yes`, for each tier the run offered: only its hooks are installed then. */
  readonly tierAnswers: Map<string, boolean>;
  /**
   * The hook sources whose consent this run withdrew, each with the reason a line gives (spec 0324 R16, R17): their
   * recorded placements are removed although the organization directory still holds the source.
   */
  readonly withdrawn: Map<string, string>;
  /**
   * The hook sources this run settled: it wired them, or found them to be a gap on the CLI. A recorded placement of a
   * settled source that the run did not note is superseded (an old key, an old event, a new gap) and removed; the value
   * is the reason its line gives.
   */
  readonly settled: Map<string, string>;
}

export function newPlacementLog(): PlacementLog {
  return {
    noted: new Map(),
    protectedPaths: new Set(),
    tierAnswers: new Map(),
    withdrawn: new Map(),
    settled: new Map(),
  };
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
  if (p.kind === "path") return `path\0${p.path}`;
  if (p.kind === "hook") return `hook\0${p.file}\0${p.event}\0${p.key}\0${p.name}`;
  return `entry\0${p.file}\0${p.key}\0${p.name}`;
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

/** Note the wiring entry of an organization hook that the run wrote into the hook file `file` (absolute). */
export function noteHook(ctx: NoteCtx, file: string, hook: Omit<NotedHook, "kind" | "file">): void {
  const rel = homeRelative(ctx.home, file);
  if (ctx.placements === undefined || rel === undefined) return;
  const { event, key, name, source } = hook;
  const noted: NotedHook = { kind: "hook", file: rel, event, key, name, source };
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
