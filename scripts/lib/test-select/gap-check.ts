// gap-check.ts — the findings and the edits of the generated paths (spec 0325 R21 (b), (c)). Pure: a unit's plan and its
// marked paths go in; the findings, the finding-only edit of `--write` and the explicit `--replan` edit come out.
//   uncovered-path  the paths as they are miss a glob the plan adds (the capability, the class, the glob, the provenance).
//   unneeded-path  a generated path serves no need of its unit and no hand path covers it (the capability, the glob).
// A unit with no finding is left as it is by `--write`. `--write` removes the unneeded paths, keeps the others, and adds the
// uncovered ones, each at its place in the full plan among the generated paths (gap-paths.ts placeMarked).

import type { AddedGlob, CapPlan } from "./gap-globs.ts";
import { servesNeed } from "./gap-needs.ts";
import { type ListEdit, type PathList, placeMarked } from "./gap-paths.ts";

/** One finding on the generated paths of a unit; `label` names the capability, or the shard group. */
export interface PathFinding {
  kind: "uncovered-path" | "unneeded-path";
  label: string;
  glob: string;
  cls?: AddedGlob["cls"];
  provenance?: string;
}

/** What the check says of one unit, and what `--write` would change in it. */
export interface UnitCheck {
  findings: PathFinding[];
  /** The uncovered globs `--write` adds, in plan order (including those the scan finding names). */
  uncovered: AddedGlob[];
  /** The generated globs `--write` removes: the unneeded ones. */
  unneeded: ReadonlySet<string>;
  /** True when the set of generated globs differs from the full plan: a notice, not a finding. */
  differs: boolean;
}

/**
 * The check of one unit. `marked` are its generated globs (the members' lists are identical, so one list stands for the
 * unit); `skip` holds the globs a scan finding already names for this unit, which the uncovered-path finding does not repeat.
 */
export function unitCheck(
  label: string,
  plan: CapPlan,
  marked: readonly string[],
  skip: ReadonlySet<string>,
): UnitCheck {
  const uncovered = plan.uncovered;
  const unneeded = new Set<string>();
  for (const glob of marked)
    if (!servesNeed(glob, plan.needs) && !plan.coveredByHand.has(glob)) unneeded.add(glob);
  const findings: PathFinding[] = [];
  for (const u of uncovered)
    if (!skip.has(u.glob))
      findings.push({
        kind: "uncovered-path",
        label,
        glob: u.glob,
        cls: u.cls,
        provenance: u.provenance,
      });
  for (const glob of unneeded) findings.push({ kind: "unneeded-path", label, glob });
  const full = new Set(plan.added.map((a) => a.glob));
  const own = new Set(marked);
  const differs = full.size !== own.size || [...full].some((g) => !own.has(g));
  return { findings, uncovered, unneeded, differs };
}

/** The finding as one line, naming the file of its capability (`ci/capabilities/<file>`). */
export function formatPathFinding(f: PathFinding, file: string): string {
  if (f.kind === "uncovered-path")
    return `${file}: uncovered-path: ${f.label}: class ${f.cls ?? "?"} ${f.glob} is missing from the paths (${f.provenance ?? ""}); run --write to add it with its # gap mark`;
  return `${file}: unneeded-path: ${f.label}: ${f.glob} is marked # gap but serves no need of the unit; run --write to remove it`;
}

/**
 * The edit of one list for `--write`: the unneeded generated paths go, the uncovered ones are added at their place in the
 * full plan (`order` is the index of a glob in it).
 */
export function writeEdit(
  list: PathList,
  check: UnitCheck,
  order: (glob: string) => number | undefined,
): ListEdit {
  const drop = list.items
    .filter((it) => it.marked && check.unneeded.has(it.glob))
    .map((it) => it.line);
  const dropped = new Set(drop);
  const news = check.uncovered.map((u) => u.glob);
  const insert = placeMarked(list, dropped, news, order);
  return { drop, insert };
}

/**
 * The edit of one list for `--replan`: every generated path goes, and the full plan is written in its place, before the
 * first generated path (or at the end of the list when there is none).
 */
export function replanEdit(list: PathList, plan: CapPlan): ListEdit {
  const marked = list.items.filter((it) => it.marked);
  const drop = marked.map((it) => it.line);
  const at = marked[0]?.line ?? list.last + 1;
  return { drop, insert: plan.added.map((a) => ({ before: at, glob: a.glob })) };
}
