// waivers.ts — the budget side of the scan-cover waivers (spec 0325 R15 (d), #2453). A waiver keeps a `scans` cover out of
// the paths while its budget class is at its maximum. A waiver is stale once the class has headroom: then the cover can be
// added, and the waiver must go. For each waiver the glob is added to the pull-request paths of its capability in a copy of
// the reference text (editPaths, gap-paths.ts), and checkClasses (classes.ts, spec 0147 R47) counts the jobs of the waived
// class on that copy. Stale when the count stays within its maximum at both tiers. A waiver whose class is not in
// per_class_jobs, or whose capability is not in the reference, is stale as well: it applies to nothing.
// Usage: imported by scripts/ci-budget-check.ts (never run directly). Finding format: one line, returned to the caller,
// which prints it as FAIL, the same as the other budget findings.

import { editPaths } from "../test-select/gap-paths.ts";
import { parseScanTables, type ScanWaiver } from "../test-select/gap-tables.ts";
import { type ClassDeps, checkClasses } from "./classes.ts";
import type { ClassBudget } from "./data.ts";

const TABLES_FILE = "docs/test-selection/gap-declarations.json";

/** The scan-cover waivers of a declarations file (its JSON text), read by the gap listing's own table reader. */
export function parseWaivers(text: string): ScanWaiver[] {
  return parseScanTables(JSON.parse(text)).scanCoverWaivers;
}

const stale = (w: ScanWaiver, why: string): string =>
  `stale-waiver: ${w.capability} ${w.glob} (class ${w.class}) is not needed: ${why}; remove it from scanCoverWaivers in ${TABLES_FILE} and run scripts/test-select-replay.ts --gap-globs --write`;

/** The findings of the waivers the budget does not need: one line each, in the order of `waivers`. */
export async function staleWaivers(
  waivers: readonly ScanWaiver[],
  entries: readonly ClassBudget[],
  deps: ClassDeps,
): Promise<string[]> {
  const out: string[] = [];
  for (const w of waivers) {
    const entry = entries.find((e) => e.class === w.class);
    if (entry === undefined) {
      out.push(stale(w, `class '${w.class}' is not in per_class_jobs`));
      continue;
    }
    let refText: string | undefined;
    try {
      refText = editPaths(deps.refText, w.capability, { add: [w.glob], remove: [] });
    } catch (e) {
      out.push(stale(w, `the glob cannot be added to its paths (${(e as Error).message})`));
      continue;
    }
    if (refText === undefined) {
      out.push(stale(w, `capability '${w.capability}' is not in the reference`));
      continue;
    }
    const row = (await checkClasses([entry], { ...deps, refText })).rows[0];
    // A reference that is not tracked fails in checkClasses, with no row; that finding is not this one.
    if (row !== undefined && row.draft <= row.maxDraft && row.ready <= row.maxReady)
      out.push(
        stale(
          w,
          `class '${w.class}' stays within its maximum with it (draft ${row.draft} of ${row.maxDraft}, ready ${row.ready} of ${row.maxReady})`,
        ),
      );
  }
  return out;
}
