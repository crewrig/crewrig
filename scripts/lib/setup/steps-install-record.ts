// steps-install-record.ts — the `install-record` step of a two-root run (spec 0315 delta-04 R25): the last step
// before the summary, so every install of the run has happened. It digests what the run placed, removes each
// placement of the previous record whose source the organization directory no longer holds (one line each), and
// writes the record of the CLI to what it now holds. A checkout run takes no such step (flow.ts).
//
// A recorded placement the run did not make again stays in the record as long as its source is held (a tier the
// operator declined this time, rules kept as they were). One that cannot be removed safely is named in one line and
// left as it is: changed since it was written, or reached through a link, it stays in the record; already gone, it
// leaves the record, since nothing is left to remove. A path the `library` tier or an `init-*` skill placed in this
// run leaves the record untouched: it is no longer the organization's.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { StepFn, StepRegistry } from "./descriptor.ts";
import { isAbsentOverlayFile } from "./org-roots.ts";
import { foldKey, placementKey, readRecord, writeRecord } from "./install-record.ts";
import type { Noted, Placement } from "./install-record.ts";
import { currentDigest, removePlacement } from "./install-record-remove.ts";
import type { Removal } from "./install-record-remove.ts";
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
  return escapeControl(p.kind === "path" ? `~/${p.path}` : `~/${p.file} .${p.key}.${p.name}`);
}

const LINES: Readonly<Record<Removal, string>> = {
  removed: "Removed: {p} (its source {s} is no longer in the organization directory)",
  changed: "Left in place: {p} — it changed since setup wrote it, so setup does not remove it",
  gone: "Already gone: {p} — dropped from the install record",
  unsafe: "Left in place: {p} — a link on its path or a framework entry, which setup never removes",
  failed: "Left in place: {p} — it could not be removed",
};

/** Whether a removal outcome keeps the placement in the record. */
const KEPT: ReadonlySet<Removal> = new Set(["changed", "unsafe", "failed"]);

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

const installRecord: StepFn = async ({ ctx, spawn }) => {
  const log = ctx.placements;
  if (ctx.org === undefined || log === undefined) return;
  const previous = readRecord(ctx.home, ctx.cli, ctx.io);
  const isProtected = protection(ctx.home, log.protectedPaths);
  const next = new Map<string, Placement>();
  for (const [key, noted] of log.noted) {
    if (noted.kind === "path" && isProtected(noted.path)) continue;
    const digest = currentDigest(ctx.home, noted);
    if (digest !== undefined) next.set(key, { ...noted, ...digest });
  }
  for (const old of previous) {
    const key = placementKey(old);
    if (next.has(key)) continue;
    if (old.kind === "path" && isProtected(old.path)) continue;
    if (sourceHeld(ctx.org.dir, old)) {
      next.set(key, old);
      continue;
    }
    const outcome = removePlacement(ctx, spawn, old);
    // Replacer functions: a `$` in an organization-supplied name is text, never a replacement pattern.
    const line = LINES[outcome].replace("{p}", () => shownPlacement(old));
    ctx.io.out(`  ${line.replace("{s}", () => escapeControl(old.source))}`);
    if (KEPT.has(outcome)) next.set(key, old);
  }
  failClosed(ctx.io, "cannot write the install record", () =>
    writeRecord(ctx.home, ctx.cli, [...next.values()]),
  );
};

export const installRecordSteps: StepRegistry = {
  "install-record": installRecord,
};
