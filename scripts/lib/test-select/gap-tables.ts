// gap-tables.ts — the two tables of spec 0325 R15 in docs/test-selection/gap-declarations.json (#2453): the pattern-scan
// exemptions (`patternScanExemptions`: keyed by a file path or a glob, a kind and a reason) and the scan-cover waivers
// (`scanCoverWaivers`: a capability, a glob, the budget class the waiver is for, and a reason). Pure: the parsed JSON goes
// in and the tables come out. parseScanTables throws on a malformed shape; validateScanTables throws on an unknown kind or
// an empty reason and is applied when the planner loads its own copy (gap-decls.ts). A repository's own copy is read
// without that rule, so the gap listing reports an unknown kind or an empty reason as stale-exemption (gap-scans.ts). A
// missing table is empty.

/** The kinds of an exemption: what no `scans` glob can express (R15 (c)). */
export const EXEMPTION_KINDS = [
  "whole-tree-assert",
  "whole-tree-copy",
  "tooling",
  "machinery",
] as const;
export type ExemptionKind = (typeof EXEMPTION_KINDS)[number];

/** An exemption as read: its kind and reason are checked by validateScanTables, or reported by accountScans. */
export interface ScanExemption {
  kind: string;
  reason: string;
}

export interface ScanWaiver {
  capability: string;
  glob: string;
  /** The budget class of spec 0147 R47 (ci/ci-budget.yml, per_class_jobs) that the cover would push over its maximum. */
  class: string;
  reason: string;
}

/** A hand `patternScans` entry (R15 (b)): the glob a suite scans, the suite, and the source line that reads the files. */
export interface HandScan {
  glob: string;
  suite: string;
  source?: string;
}

export interface ScanTables {
  patternScanExemptions: Record<string, ScanExemption>;
  scanCoverWaivers: ScanWaiver[];
  /** The hand table, by capability; absent in a table set that reads none. */
  patternScans?: Record<string, HandScan[]>;
}

/** The declarations file the tables live in (repository-relative). */
export const SCAN_TABLES_FILE = "docs/test-selection/gap-declarations.json";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** The two tables of a parsed declarations file. Throws on a malformed shape, with the key that holds it. */
export function parseScanTables(data: unknown): ScanTables {
  const root = isObject(data) ? data : {};
  const exemptions: Record<string, ScanExemption> = {};
  const table = root.patternScanExemptions ?? {};
  if (!isObject(table))
    throw new Error(
      `${SCAN_TABLES_FILE}: patternScanExemptions must be an object keyed by file or glob`,
    );
  for (const [key, value] of Object.entries(table)) {
    if (!isObject(value) || typeof value.kind !== "string" || typeof value.reason !== "string")
      throw new Error(
        `${SCAN_TABLES_FILE}: patternScanExemptions.${key}: kind and reason must be strings`,
      );
    exemptions[key] = { kind: value.kind, reason: value.reason };
  }
  const list = root.scanCoverWaivers ?? [];
  if (!Array.isArray(list))
    throw new Error(`${SCAN_TABLES_FILE}: scanCoverWaivers must be a list of waivers`);
  const waivers: ScanWaiver[] = list.map((w: unknown, i: number): ScanWaiver => {
    if (
      !isObject(w) ||
      !filled(w.capability) ||
      !filled(w.glob) ||
      !filled(w.class) ||
      !filled(w.reason)
    )
      throw new Error(
        `${SCAN_TABLES_FILE}: scanCoverWaivers[${i}]: capability, glob, class and reason must be non-empty strings`,
      );
    return { capability: w.capability, glob: w.glob, class: w.class, reason: w.reason };
  });
  const hand: Record<string, HandScan[]> = {};
  const scans = root.patternScans ?? {};
  if (!isObject(scans))
    throw new Error(`${SCAN_TABLES_FILE}: patternScans must be an object keyed by capability`);
  for (const [id, list] of Object.entries(scans)) {
    if (!Array.isArray(list))
      throw new Error(`${SCAN_TABLES_FILE}: patternScans.${id} must be a list of entries`);
    hand[id] = list.map((e: unknown, i: number): HandScan => {
      if (!isObject(e) || !filled(e.glob) || !filled(e.suite))
        throw new Error(
          `${SCAN_TABLES_FILE}: patternScans.${id}[${i}]: glob and suite must be non-empty strings`,
        );
      return typeof e.source === "string"
        ? { glob: e.glob, suite: e.suite, source: e.source }
        : { glob: e.glob, suite: e.suite };
    });
  }
  return { patternScanExemptions: exemptions, scanCoverWaivers: waivers, patternScans: hand };
}

/** The load-time rule of the planner's own copy: every exemption has a known kind and a non-empty reason. Throws. */
export function validateScanTables(tables: ScanTables): ScanTables {
  for (const [key, e] of Object.entries(tables.patternScanExemptions)) {
    if (!(EXEMPTION_KINDS as readonly string[]).includes(e.kind))
      throw new Error(
        `${SCAN_TABLES_FILE}: patternScanExemptions.${key}: kind must be one of ${EXEMPTION_KINDS.join(", ")}`,
      );
    if (e.reason.trim() === "")
      throw new Error(`${SCAN_TABLES_FILE}: patternScanExemptions.${key}: the reason is empty`);
  }
  return tables;
}
