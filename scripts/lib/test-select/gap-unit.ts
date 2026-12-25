// gap-unit.ts — the unit step of the glob gap plan (#2431). Pure: the drafts of a capability's members, for one set of
// paths, become the additions of the unit. A shard group takes the union of its members' globs, so the members keep the
// same triggers, paths and requires. A group is class B when one member is, or when the union is above A_MAX_LINES; its
// class B globs cover the union of the group's gap files at B_FRACTION.

import { type Chain, codeEdgeNote } from "./gap-chain.ts";
import { type CollapsedGlob, collapseGaps, type Tracked } from "./gap-collapse.ts";
import { A_MAX_LINES, B_FRACTION } from "./gap-decls.ts";
import type { Draft } from "./gap-draft.ts";
import type { AddedGlob, CapPlan } from "./gap-globs.ts";
import { companionsFor, R17_NOTE, uniqueBy } from "./gap-units.ts";

/** The rank of a class in the order the plan lists the added paths (A and B are exclusive: one unit has one of them). */
export const RANK: Readonly<Record<AddedGlob["cls"], number>> = {
  A: 0,
  B: 0,
  R: 1,
  W: 2,
  H: 3,
  S: 4,
  T: 5,
  C: 6,
};

/** The base of a unit: its class A or B globs, then its R, W, H, S and T globs, each with its provenance. */
export interface UnitBase {
  cls: CapPlan["cls"];
  base: AddedGlob[];
}

/** The base of the unit of `members` (one draft for a capability, the members of its shard group otherwise). */
export function unitBase(members: readonly Draft[], tracked: Tracked): UnitBase {
  const label = members.length > 1 ? `shard group (${members.map((m) => m.id).join(", ")}): ` : "";
  const chain: Chain = (f) => members.map((m) => m.chain(f)).find((x) => x !== undefined);
  const aAll = uniqueBy(
    members.flatMap((m) => m.a),
    (g) => g.glob,
  );
  const lossy = members.some((m) => m.lossless > A_MAX_LINES) || aAll.length > A_MAX_LINES;
  const aList = lossy ? [] : aAll;
  const gaps = [...new Set(members.flatMap((m) => m.gaps))].sort();
  const matched = new Set(members.flatMap((m) => [...m.matched]));
  const bList: AddedGlob[] =
    lossy && gaps.length > 0
      ? collapseGaps(gaps, matched, tracked, B_FRACTION).map((g: CollapsedGlob) => ({
          glob: g.glob,
          cls: "B",
          provenance: `class B, ${B_FRACTION * 100}% directory cover; ${codeEdgeNote(g, chain)}`,
        }))
      : [];
  const lossyGlobs = new Set([...aList, ...bList].map((g) => g.glob));
  // A glob the class A or B cover already adds is not repeated by a scan or a read (the first class wins).
  const rest = uniqueBy(
    members.flatMap((m) => m.rest).sort((x, y) => RANK[x.cls] - RANK[y.cls]),
    (r) => r.glob,
  ).filter((r) => !lossyGlobs.has(r.glob));
  const base = [...aList, ...bList, ...rest].map((g) => ({
    ...g,
    provenance: label + g.provenance,
  }));
  const cls: CapPlan["cls"] = aList.length > 0 ? "A" : bList.length > 0 ? "B" : "none";
  return { cls, base };
}

/**
 * The companions of the root Taskfile (class C) that the unit adds after its base: the companions the paths do not name
 * literally, when the list names the root. A companion the base already adds is not repeated.
 */
export function unitCompanions(
  base: readonly AddedGlob[],
  rootNamed: boolean,
  paths: readonly string[],
): AddedGlob[] {
  return companionsFor(rootNamed, paths)
    .filter((glob) => !base.some((b) => b.glob === glob))
    .map((glob) => ({ glob, cls: "C", provenance: R17_NOTE }));
}
