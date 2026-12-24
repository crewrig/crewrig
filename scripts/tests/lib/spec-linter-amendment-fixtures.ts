// spec-linter-amendment-fixtures.ts — fixtures shared by the amendment suites of the spec linter
// (spec 0009 R11-R15): spec-linter-amendment.test.ts and spec-linter-stale-merge-ref.test.ts.
// Kept apart from those files so that each of them stays within the Oxlint max-lines limit.
//
// API:
//   G1..G4                      assumed message markers of the four amendment checks
//   T                           node:test options of a case (60 s timeout)
//   BRANCH, SPEC, DELTA         the amended branch, its spec and that spec's legacy delta file
//   amendedSpec(o?)             the amended spec text; `reqs` replaces the default three ordinal
//                               requirements
//   delta(fname, status?)       a legacy delta file (lifecycle text)
//   fails(r, marker, file?)     exit 1, the path named and the marker printed
//   passes(r)                   exit 0 and none of G1, G3, G4 printed

import assert from "node:assert/strict";
import { renderSpec, type LintResult } from "./spec-linter-fixtures.ts";
import { lifecycleSpecText } from "./spec-linter-lifecycle.ts";

// Assumed message markers (the developer matches them, or edits these constants).
export const G1 = "new delta-spec";
export const G2 = "version";
export const G3 = "requirement";
export const G4 = "fold";

export const T = { timeout: 60_000 };
export const BRANCH = "amend/test";
export const SPEC = "specs/0500-amended.md";
export const DELTA = "specs/0500-amended.delta-01.md";

export interface SpecShape {
  readonly version?: string;
  readonly status?: string;
  readonly mode?: string;
  readonly supersededBy?: string;
  /** Requirement lines (already formatted), joined by newlines or blank lines. */
  readonly reqs?: string;
  readonly title?: string;
}

const DEFAULT_REQS = "1. Requirement 1 text.\n2. Requirement 2 text.\n3. Requirement 3 text.";

export function amendedSpec(o: SpecShape = {}): string {
  const extra = [
    `interaction-mode: ${o.mode ?? "AUTO"}`,
    o.supersededBy ? `superseded-by: "${o.supersededBy}"` : "",
  ]
    .filter((l) => l !== "")
    .join("\n");
  return renderSpec({
    id: "0500",
    slug: "amended",
    status: o.status ?? "implemented",
    version: o.version ?? "1.0.0",
    extraFm: extra,
    title: o.title,
    headings: `## Intent\n\n## Requirements\n\n${o.reqs ?? DEFAULT_REQS}\n\n## Scenarios\n\n## Out of scope\n\n## Open questions`,
  });
}

export const delta = (fname: string, status = "implemented"): string =>
  lifecycleSpecText(fname.replace("specs/", ""), status, 123);

export function fails(r: LintResult, marker: string, file = SPEC): void {
  assert.equal(r.status, 1, r.output);
  assert.ok(r.output.includes(file), `path ${file} not named\n${r.output}`);
  assert.ok(r.output.toLowerCase().includes(marker.toLowerCase()), `no "${marker}"\n${r.output}`);
}

export function passes(r: LintResult): void {
  assert.equal(r.status, 0, r.output);
  for (const m of [G1, G3, G4]) {
    assert.ok(!r.output.toLowerCase().includes(m.toLowerCase()), `unexpected "${m}"\n${r.output}`);
  }
}
