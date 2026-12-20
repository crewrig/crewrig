// gap-whole.ts — the whole-tree reads of spec 0325 R16 (b)(iii) and the drained pending list of R16 (c) (#2477). Pure: the
// parsed declarations, the pull-request paths of the capabilities and the tracked files go in, the findings come out.
//
// A `wholeTreeReads` entry of docs/test-selection/gap-declarations.json is keyed by capability, then by glob, and holds a
// `kind`, a non-empty `reason` and, for the kind `covered-by`, the capability `coveredBy` that runs the same production code
// on the real tree. Its glob leaves the capability's `paths:`, and the merge queue decides the read (`merge_group` selects
// everything, ADR-0030). `--check` fails with `stale-whole-tree-read` on an entry whose glob is still in the capability's
// `paths:`, whose kind is unknown or whose reason is empty, or whose `coveredBy` capability does not select every tracked
// file the glob matches; and with `pending-wildcard-read` while the retired `pendingWildcardReads` key holds a pair.

import { globToRegExp } from "../glob-engine.ts";
import type { ScanFinding } from "./gap-scans.ts";
import { SCAN_TABLES_FILE } from "./gap-tables.ts";

/** The kinds of a whole-tree read (R16 (b)(iii)). */
export const WHOLE_TREE_KINDS = ["fixture-copy", "covered-by"] as const;

/** A `wholeTreeReads` entry as read: its kind, reason and named capability are checked by checkWholeTreeReads. */
export interface WholeTreeRead {
  capability: string;
  glob: string;
  kind: string;
  reason: string;
  coveredBy?: string;
}

/** A finding of R16 (c), in the shape of the scan findings so that it prints the same way (formatFinding). */
export interface WholeFinding extends Omit<ScanFinding, "kind"> {
  kind: "stale-whole-tree-read" | "pending-wildcard-read";
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The `wholeTreeReads` table of a parsed declarations file; a missing table is empty. Throws on a malformed shape. */
export function parseWholeTreeReads(data: unknown): WholeTreeRead[] {
  const table = (isObject(data) ? data.wholeTreeReads : undefined) ?? {};
  if (!isObject(table))
    throw new Error(`${SCAN_TABLES_FILE}: wholeTreeReads must be an object keyed by capability`);
  const out: WholeTreeRead[] = [];
  for (const [capability, globs] of Object.entries(table)) {
    if (!isObject(globs))
      throw new Error(
        `${SCAN_TABLES_FILE}: wholeTreeReads.${capability} must be an object keyed by glob`,
      );
    for (const [glob, e] of Object.entries(globs)) {
      if (!isObject(e) || typeof e.kind !== "string" || typeof e.reason !== "string")
        throw new Error(
          `${SCAN_TABLES_FILE}: wholeTreeReads.${capability}.${glob}: kind and reason must be strings`,
        );
      const entry: WholeTreeRead = { capability, glob, kind: e.kind, reason: e.reason };
      if (typeof e.coveredBy === "string") entry.coveredBy = e.coveredBy;
      out.push(entry);
    }
  }
  return out;
}

/** The pairs of the retired `pendingWildcardReads` key of a parsed declarations file; an absent key holds none. */
export function pendingPairsOf(data: unknown): [string, string][] {
  const table = isObject(data) ? data.pendingWildcardReads : undefined;
  if (table === undefined) return [];
  if (!isObject(table))
    throw new Error(
      `${SCAN_TABLES_FILE}: pendingWildcardReads must be an object keyed by capability`,
    );
  return Object.entries(table).flatMap(([id, globs]) =>
    (Array.isArray(globs) ? globs : []).map((g): [string, string] => [id, String(g)]),
  );
}

export interface WholeInput {
  reads: readonly WholeTreeRead[];
  pending: readonly (readonly [string, string])[];
  /** The pull-request `paths:` of every capability, by id. */
  paths: ReadonlyMap<string, readonly string[]>;
  files: readonly string[];
}

/** The findings of R16 (c): every pending pair, and every stale whole-tree read. */
export function checkWholeTreeReads(input: WholeInput): WholeFinding[] {
  const out: WholeFinding[] = [];
  const at = (kind: WholeFinding["kind"], detail: string): void => {
    out.push({ kind, file: SCAN_TABLES_FILE, line: 0, detail });
  };
  for (const [id, glob] of input.pending)
    at(
      "pending-wildcard-read",
      `capability ${id}: glob ${glob}: pendingWildcardReads is drained (spec 0325 R16 (c)): list the files read, declare a scan, or record a wholeTreeReads entry`,
    );
  for (const r of input.reads) {
    const stale = (why: string): void =>
      at("stale-whole-tree-read", `capability ${r.capability}: glob ${r.glob}: ${why}`);
    const own = input.paths.get(r.capability);
    if (own === undefined) {
      stale("no capability with paths has this id");
      continue;
    }
    if (own.includes(r.glob)) stale("the glob is still in the capability's paths");
    if (!(WHOLE_TREE_KINDS as readonly string[]).includes(r.kind))
      stale(`unknown kind ${r.kind} (one of ${WHOLE_TREE_KINDS.join(", ")})`);
    if (r.reason.trim() === "") stale("the reason is empty");
    if (r.kind !== "covered-by") continue;
    const cover = r.coveredBy === undefined ? undefined : input.paths.get(r.coveredBy);
    if (cover === undefined) {
      stale(`covered-by names no capability with paths (${r.coveredBy ?? "none"})`);
      continue;
    }
    const re = globToRegExp(r.glob);
    const res = cover.map((g) => globToRegExp(g));
    const missed = input.files.filter((f) => re.test(f) && !res.some((x) => x.test(f)));
    if (missed.length > 0)
      stale(
        `${r.coveredBy} does not select every tracked file of the glob (${missed.length} missed, e.g. ${missed[0]})`,
      );
  }
  return out;
}

/** The prose of the Whole-tree reads section of the ledger (gap-render.ts), the table head and its rows, sorted. */
export const WHOLE_TREE_PROSE =
  "A capability whose suite reads a whole data tree that needs no trigger records it in `wholeTreeReads` of gap-declarations.json (spec 0325 R16 (b)(iii)), and the glob leaves its `paths:`. The kind is `fixture-copy` when the suite copies, archives or counts the tree and asserts nothing about the content of any one file, or `covered-by` when the suite reruns production code that the named capability, selected for every file of the tree, already runs on the real tree. The merge queue decides the read (`merge_group` selects everything, ADR-0030); an ejection traced to an entry removes it in the fix that re-enqueues the pull request (docs/merge-queue.md). `--check` fails with `stale-whole-tree-read` on an entry whose glob is still in the paths, whose kind is unknown or whose reason is empty, or whose named capability does not select every tracked file of the glob. The pending list of wildcard reads is drained (#2477): a `pendingWildcardReads` pair fails `--check`.";
export const WHOLE_TREE_HEAD = ["Capability", "Glob", "Kind", "Reason", "Covered by"];
export function wholeTreeRows(whole: readonly WholeTreeRead[]): string[][] {
  const code = (s: string): string => `\`${s}\``;
  return [...whole]
    .sort((a, b) => a.capability.localeCompare(b.capability) || a.glob.localeCompare(b.glob))
    .map((r) => [
      code(r.capability),
      code(r.glob),
      r.kind,
      r.reason,
      r.coveredBy === undefined ? "" : code(r.coveredBy),
    ]);
}
