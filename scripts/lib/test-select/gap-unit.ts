// gap-unit.ts — the unit step of the glob gap plan (#2431). Pure: a capability's draft (its gaps, its lossless collapse, its
// matched files, its R, W, H, S and T paths) becomes its plan as the member of its unit (its shard group, or itself). A shard
// group takes the union of its members' globs, so the members keep the same triggers, paths and requires. A group is class
// B when one member is, or when the union is above A_MAX_LINES; its class B globs cover the union of the group's gap files
// at B_FRACTION. The unit's fingerprint is the members' fingerprints with the declarations (gap-decls.ts declarationsOf).

import { type Chain, codeEdgeNote } from "./gap-chain.ts";
import { type CollapsedGlob, collapseGaps, type Tracked } from "./gap-collapse.ts";
import { A_MAX_LINES, B_FRACTION } from "./gap-decls.ts";
import { digestOf } from "./gap-digest.ts";
import { R17_NOTE, companionsFor, shardGroupOf, uniqueBy } from "./gap-units.ts";
import type { AddedGlob, CapPlan } from "./gap-globs.ts";

/** A capability before the unit step: its own gaps, its lossless collapse and its R, W, H, S and T paths. */
export interface Draft {
  id: string;
  /** The number of paths the capability has without the recorded globs and the own tests (the baseline). */
  paths: number;
  /** The paths that cover the closure: the baseline and the own tests. */
  cover: readonly string[];
  /** The fingerprint of the capability's own inputs (before the unit step). */
  fp: string;
  gaps: number;
  gapFiles: readonly string[];
  matched: ReadonlySet<string>;
  /** The lossless collapse of the gaps, as class A paths with their provenance (empty without gaps). */
  a: AddedGlob[];
  /** The lines of the lossless collapse, before the class A decision. */
  lossless: number;
  /** R, W, H, S and T paths, each glob once, in that order. */
  rest: AddedGlob[];
  /** The chain of a closure file from the capability's entries. */
  chain: Chain;
}

/** The rank of a class in the order the proof lists the added paths (A and B are exclusive: one unit has one of them). */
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

/** The plan of one capability, as the member of its unit (its shard group, or itself). */
export function unitPlan(
  d: Draft,
  drafts: readonly Draft[],
  tracked: Tracked,
  declarations: string,
): CapPlan {
  const group = shardGroupOf(d.id);
  const members =
    group === undefined
      ? [d]
      : group
          .map((id) => drafts.find((x) => x.id === id))
          .filter((x): x is Draft => x !== undefined);
  const label = members.length > 1 ? `shard group (${members.map((m) => m.id).join(", ")}): ` : "";
  const aAll = uniqueBy(
    members.flatMap((m) => m.a),
    (g) => g.glob,
  );
  const lossy = members.some((m) => m.lossless > A_MAX_LINES) || aAll.length > A_MAX_LINES;
  const aList = lossy ? [] : aAll;
  const gaps = [...new Set(members.flatMap((m) => m.gapFiles))].sort();
  const matched = new Set(members.flatMap((m) => [...m.matched]));
  const chain: Chain = (f) => members.map((m) => m.chain(f)).find((x) => x !== undefined);
  const bList: AddedGlob[] =
    lossy && gaps.length > 0
      ? collapseGaps(gaps, matched, tracked, B_FRACTION).map((g: CollapsedGlob) => ({
          glob: g.glob,
          cls: "B",
          provenance: `class B, ${B_FRACTION * 100}% directory cover; ${codeEdgeNote(g, chain)}`,
        }))
      : [];
  const rest = uniqueBy(
    members.flatMap((m) => m.rest).sort((x, y) => RANK[x.cls] - RANK[y.cls]),
    (r) => r.glob,
  );
  const base = [...aList, ...bList, ...rest].map((g) => ({
    ...g,
    provenance: label + g.provenance,
  }));
  const comp: AddedGlob[] = companionsFor(
    base.map((g) => g.glob),
    d.cover,
  ).map((glob) => ({ glob, cls: "C", provenance: R17_NOTE }));
  const cls: CapPlan["cls"] = aList.length > 0 ? "A" : bList.length > 0 ? "B" : "none";
  return {
    id: d.id,
    paths: d.paths,
    gaps: d.gaps,
    cls,
    digest: digestOf({ members: members.map((m) => [m.id, m.fp]), declarations }),
    added: [...base, ...comp],
  };
}
