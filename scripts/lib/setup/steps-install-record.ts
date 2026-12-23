// steps-install-record.ts — the `install-record` step of a two-root run (spec 0315 delta-04 R25): the last step
// before the summary, so every install of the run has happened. It names the leftovers of an earlier removal
// (`.crewrig-removing-<12 hex>` entries beside a path placement) that the record does not list, and settles the
// recorded ones (install-record-leftovers.ts). It digests what the run placed, removes each placement of the previous
// record whose source the organization directory no longer holds (one line each), and writes the record of the CLI to
// what it now holds. A checkout run takes no such step (flow.ts).
//
// A recorded placement the run did not make again stays in the record as long as its source is held (a tier the
// operator declined this time, rules kept as they were). One that cannot be removed safely is named in one line and
// left as it is: changed since it was written, or reached through a link, it stays in the record; already gone, it
// leaves the record, since nothing is left to remove. A removal that leaves something set aside names it with its
// path, and the placement stays in the record under that name, which is recorded before the rename (security pass of
// PR #2280, S3). A recorded aside is never renamed again (S4). A path the `library` tier or an `init-*` skill placed in
// this run leaves the record untouched: it is no longer the organization's.
//
// The copy and the wiring entry of an organization hook (spec 0324 R17) follow the same rules, with two more reasons to go
// while their source is held: the run withdrew the consent (`withdrawn`), or it settled the hook and did not note the
// placement again (`settled`). The entries go first, in one write of the CLI's hook file (install-record-hooks.ts), and
// every run ends by naming the entries that run the organization-hook runner and that no recorded placement covers.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { StepFn, StepRegistry } from "./descriptor.ts";
import type { Io } from "./context.ts";
import { isAbsentOverlayFile } from "./org-roots.ts";
import { foldKey, placementKey } from "./install-record.ts";
import type { Noted, Placement, PlacementLog } from "./install-record.ts";
import { readRecord, writeRecord } from "./install-record-file.ts";
import {
  activeNote,
  currentHookDigest,
  removeHookEntries,
  uncoveredEntryLines,
} from "./install-record-hooks.ts";
import type { HookPlacement } from "./install-record-hooks.ts";
import { removeRecordedAside, unrecordedLeftovers } from "./install-record-leftovers.ts";
import { currentDigest, parentDir, removePlacement } from "./install-record-remove.ts";
import type { Removal, RemovalResult, RemoveCtx } from "./install-record-remove.ts";
import { isAsidePath } from "./install-record-shapes.ts";
import { failClosed } from "./steps.ts";

/**
 * Whether the organization directory still holds the source of `p`. Doubt keeps it held: a manifest that cannot be
 * parsed (the run has already refused a malformed one) never causes a removal.
 */
export function sourceHeld(orgDir: string, p: Noted): boolean {
  const file = path.join(orgDir, ...p.source.split("/"));
  if (p.source === "AGENTS.org.md" || p.source === "mcp-servers.org.json") {
    if (isAbsentOverlayFile(file)) return false;
    if (p.kind !== "entry" || p.sourceEntry === undefined) return true;
    try {
      const doc: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof doc !== "object" || doc === null) return true;
      const servers: unknown = (doc as { mcpServers?: unknown }).mcpServers;
      if (servers === undefined) return false;
      return (
        typeof servers !== "object" || servers === null || Object.hasOwn(servers, p.sourceEntry)
      );
    } catch {
      return true;
    }
  }
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** How a placement is named in a line: `~/<path>`, or `~/<file> .<key>.<name>` for an entry. */
export function shownPlacement(p: Noted): string {
  if (p.kind === "hook")
    return escapeControl(`~/${p.file}, the ${p.event} entry of the organization hook ${p.name}`);
  return escapeControl(p.kind === "path" ? `~/${p.path}` : `~/${p.file} .${p.key}.${p.name}`);
}

const LINES: Readonly<Record<Removal, string>> = {
  removed: "Removed: {p} ({r})",
  changed: "Left in place: {p} — it changed since setup wrote it, so setup does not remove it",
  gone: "Already gone: {p} — dropped from the install record",
  unsafe:
    "Left in place: {p} — a symlinked directory or another link on its path, or a framework entry, which setup never removes",
  failed: "Left in place: {p} — it could not be removed",
  aside:
    "Left aside: {p} — it changed while it was being removed and setup could not put it back without replacing what may stand there; it is at {a}",
};

/** Why a placement whose source the organization directory no longer holds goes. */
const SOURCE_GONE = "its source {s} is no longer in the organization directory";

/**
 * Why the recorded placement `p`, which the run did not note, has to go; `undefined` keeps it. Only a hook step fills
 * `withdrawn` and `settled`, and only with sources of organization hooks.
 */
function reasonToGo(orgDir: string, log: PlacementLog, p: Placement): string | undefined {
  if (!sourceHeld(orgDir, p)) return fill(SOURCE_GONE, { s: escapeControl(p.source) });
  return log.withdrawn.get(p.source) ?? log.settled.get(p.source);
}

/** The line for a removal that failed partway, with what remains of it set aside at `{a}`. */
const PARTIAL = "Not fully removed: {p} — what remains of it is at {a}";

/** The lines for a leftover of an earlier removal: removed, named as not recorded, held by its source, or still there. */
const SWEPT = "Removed: {p} — left over by an earlier removal that did not finish";
const UNRECORDED =
  "Left in place: {p} — left over by an earlier removal and not in the install record, so setup does not remove it";
const HELD =
  "Left in place: {p} — left over by an earlier removal; its source is in the organization directory, so setup does not remove it";
const STILL =
  "Still not removed: {p} — left over by an earlier removal; it could not be removed this time either";

/** Whether a removal outcome keeps the placement in the record. */
const KEPT: ReadonlySet<Removal> = new Set(["changed", "unsafe", "failed", "aside"]);

/**
 * Fills the `{p}`, `{s}`, `{r}` and `{a}` holes of a line in one pass, so each value is text: a path that spells a hole is
 * not filled again, and a `$` in an organization-supplied name is not a replacement pattern.
 */
function fill(template: string, values: Partial<Record<"p" | "s" | "r" | "a", string>>): string {
  return template.replace(
    /\{([psra])\}/g,
    (hole, key: "p" | "s" | "r" | "a") => values[key] ?? hole,
  );
}

/** The device and inode of what stands at `rel` under HOME, never following a link there; `undefined` when nothing does. */
function identity(home: string, rel: string): string | undefined {
  try {
    const stat = fs.lstatSync(path.join(home, ...rel.split("/")), { bigint: true });
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return undefined;
  }
}

/**
 * Whether `rel` is a path the `library` tier or an `init-*` skill placed in this run (security pass S1): the same
 * spelling once case and Unicode normalization are folded (APFS, NTFS), or the same entry on disk (device and inode).
 */
export function protection(
  home: string,
  protectedPaths: ReadonlySet<string>,
): (rel: string) => boolean {
  const keys = new Set([...protectedPaths].map(foldKey));
  const ids = new Set([...protectedPaths].map((rel) => identity(home, rel)));
  ids.delete(undefined);
  return (rel) => keys.has(foldKey(rel)) || ids.has(identity(home, rel) ?? "");
}

/**
 * A recorded aside of an earlier removal (security pass of PR #2280, S3, S4): kept while nothing says it has to go (its
 * source is held, and no hook step withdrew or settled it); otherwise removed when it still holds what was set aside, and
 * named when not. Returns whether the record keeps it.
 */
function settleAside(
  home: string,
  io: Pick<Io, "out">,
  old: Placement & { kind: "path" },
  reason: string | undefined,
): boolean {
  const shown = shownPlacement(old);
  if (reason === undefined) {
    io.out(`  ${fill(HELD, { p: shown })}`);
    return true;
  }
  let outcome: Removal;
  try {
    outcome = removeRecordedAside(home, old);
  } catch {
    outcome = "failed";
  }
  const template = outcome === "removed" ? SWEPT : outcome === "failed" ? STILL : LINES[outcome];
  io.out(`  ${fill(template, { p: shown })}`);
  return KEPT.has(outcome);
}

const installRecord: StepFn = async ({ ctx, spawn }) => {
  const log = ctx.placements;
  if (ctx.org === undefined || log === undefined) return;
  const previous = readRecord(ctx.home, ctx.cli, ctx.io);
  // A leftover can only sit in the directory of a path placement, recorded or noted.
  const dirs = [...previous, ...log.noted.values()].flatMap((p) =>
    p.kind === "path" ? [parentDir(p.path)] : [],
  );
  const recordedPaths = new Set(previous.flatMap((p) => (p.kind === "path" ? [p.path] : [])));
  for (const rel of unrecordedLeftovers(ctx.home, dirs, recordedPaths)) {
    ctx.io.out(`  ${fill(UNRECORDED, { p: escapeControl(`~/${rel}`) })}`);
  }
  const isProtected = protection(ctx.home, log.protectedPaths);
  const next = new Map<string, Placement>();
  for (const [key, noted] of log.noted) {
    if (noted.kind === "path" && isProtected(noted.path)) continue;
    const digest =
      noted.kind === "hook"
        ? currentHookDigest(ctx.home, ctx.cli, noted)
        : currentDigest(ctx.home, noted);
    if (digest !== undefined) next.set(key, { ...noted, ...digest });
  }
  // Each aside is listed in the record before its rename, so a leftover of an interrupted removal is a recorded
  // placement (security pass of PR #2280, S3). A throw here renames nothing.
  const asides: Placement[] = [];
  const removeCtx: RemoveCtx = {
    ...ctx,
    noteAside: (aside) => {
      asides.push(aside);
      writeRecord(ctx.home, ctx.cli, [...previous, ...asides], previous);
    },
  };
  const { dir: orgDir } = ctx.org;
  const toGo = (old: Placement): string | undefined => reasonToGo(orgDir, log, old);
  // The entries of the hooks go before the copies they run, all in one write.
  const isDue = (p: Placement): p is HookPlacement =>
    p.kind === "hook" && !next.has(placementKey(p)) && toGo(p) !== undefined;
  const entries = removeHookEntries(ctx, previous.filter(isDue));
  const recorded = [...previous].sort(
    (a, b) => Number(b.kind === "hook") - Number(a.kind === "hook"),
  );
  for (const old of recorded) {
    const key = placementKey(old);
    if (next.has(key)) continue;
    if (old.kind === "path" && isProtected(old.path)) continue;
    if (old.kind === "path" && isAsidePath(old.path)) {
      if (settleAside(ctx.home, ctx.io, old, toGo(old))) next.set(key, old);
      continue;
    }
    const reason = toGo(old);
    if (reason === undefined) {
      next.set(key, old);
      continue;
    }
    const entry = old.kind === "hook" ? (entries.get(key) ?? "failed") : undefined;
    // The hook step has already replaced the entry of a hook it settled.
    if ((entry === "gone" || entry === "unattributed") && log.settled.has(old.source)) continue;
    // The entry that may be this one is named below, once, by `uncoveredEntryLines`.
    if (entry === "unattributed") {
      next.set(key, old);
      continue;
    }
    const result: RemovalResult =
      old.kind === "hook" ? { outcome: entry ?? "failed" } : removePlacement(removeCtx, spawn, old);
    const aside = result.aside === undefined ? undefined : escapeControl(`~/${result.aside}`);
    const failedAside = result.outcome === "failed" && aside !== undefined;
    const line = fill(failedAside ? PARTIAL : LINES[result.outcome], {
      p: shownPlacement(old),
      r: reason,
      a: aside ?? "",
    });
    // The copy of the hook goes all the same, so that its script cannot run: the entry then only fails.
    const stays = old.kind === "hook" && KEPT.has(result.outcome);
    const note = stays ? `; ${activeNote(ctx.cli, old.event)}, until you delete it by hand` : "";
    ctx.io.out(`  ${line}${note}`);
    // The record follows the placement to its aside, never the original path.
    if (result.aside !== undefined && old.kind === "path") {
      const asideP: Placement = { ...old, path: result.aside };
      next.set(placementKey(asideP), asideP);
    } else if (KEPT.has(result.outcome)) next.set(key, old);
  }
  failClosed(ctx.io, "cannot write the install record", () =>
    writeRecord(ctx.home, ctx.cli, [...next.values()], previous),
  );
  for (const line of uncoveredEntryLines(ctx.home, ctx.cli, orgDir, next.values()))
    ctx.io.out(`  ${line}`);
};

export const installRecordSteps: StepRegistry = {
  "install-record": installRecord,
};
