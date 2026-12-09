// skill-scripts-golden-reconcile.ts — the decision of the base-mode regeneration for one skill-script
// case (spec 0258 R29; issue #2203). Pure: it reads no file and writes none. The regen tool
// (skill-scripts-golden-regen.ts) observes the entry leg, reads the stored set, asks reconcileCase what
// to do and performs the write itself.
//
// The suite's own comparison decides: the entry's output against the stored set as the suite reads it
// (`expectedFor(stored, "entry")`, each overlay in place of its base file). Then:
//   keep     no difference: nothing is written and the case stays byte-identical;
//   new      a difference and nothing stored: the case is recorded from the entry;
//   rewrite  a difference in an untagged case without overlays: its base set becomes the entry's;
//   refuse   a difference in a case that carries a deviation tag or overlay goldens: nothing is written.
//            Its base goldens are the retired shell's recorded output, which the entry cannot produce;
//            the entry difference is expressed by an overlay (SKILL_GOLDEN_OVERLAYS=1) or by a hand edit.

import type { GoldenFiles } from "./skill-scripts-golden.ts";
import { compareGolden, expectedFor, overlayKeys } from "./skill-scripts-golden.ts";
import type { SkillCase } from "./skill-scripts-observe.ts";

export type Action = "keep" | "rewrite" | "new" | "refuse";

export interface Reconciliation {
  readonly action: Action;
  /** One report line for a rewritten, new or refused case; none for a kept case. */
  readonly lines: readonly string[];
}

export function reconcileCase(
  testCase: SkillCase,
  stored: GoldenFiles,
  entry: GoldenFiles,
): Reconciliation {
  const failures = compareGolden(entry, expectedFor(stored, "entry"));
  if (failures.length === 0) return { action: "keep", lines: [] };
  const where = `${testCase.script}/${testCase.name}`;
  const keys = failures.map((line) => line.split(":")[0] ?? "").join(", ");
  if (testCase.deviation !== undefined || overlayKeys(stored).length > 0) {
    const why =
      testCase.deviation !== undefined ? `deviation tag ${testCase.deviation}` : "overlay goldens";
    return {
      action: "refuse",
      lines: [
        `REFUSED ${where}: differs from the entry (${keys}) and carries ${why}; ` +
          "set SKILL_GOLDEN_OVERLAYS=1 for an overlay, or edit the goldens by hand",
      ],
    };
  }
  if (stored.size === 0) return { action: "new", lines: [`NEW ${where}`] };
  return { action: "rewrite", lines: [`REWRITTEN ${where}: ${keys}`] };
}
