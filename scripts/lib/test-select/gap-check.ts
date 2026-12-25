// gap-check.ts — the findings and the edits of the generated paths (spec 0325 R21 (b), (c)). Pure: the plan of a unit and the
// lists of its members go in; the findings, the edit of each member and the explicit `--replan` edit come out. A unit is a
// capability or a shard group, and a shard group's members are judged one by one, each on its own list: the members must
// hold the same generated paths in the same order, so a member that misses a path the unit needs, or holds one it does not
// need, fails.
//   uncovered-path  a member misses a glob the unit needs: a glob the plan adds to the member's paths, or a generated path
//                   that serves a need and that another member holds (the capability, the class, the glob, the provenance).
//   unneeded-path  a generated path of a member serves no need of the unit and no hand path of that member covers it, or
//                   the member lists it twice (the capability, the glob). A generated path that a hand path covers is no
//                   finding, even when listed twice (spec 0325 R21 (b)).
// A unit with no finding is left as it is by `--write`. `--write` gives every member of a unit with a finding the unit's
// sequence (sequenceOf): the generated paths of the first member that the unit wants keep their lines and their order, and
// each path the unit wants and that member lacks is inserted at its place by plan rank. The hand paths are not touched.

import type { AddedGlob, CapPlan } from "./gap-globs.ts";
import { servesNeed } from "./gap-needs.ts";
import { type ListEdit, type PathList } from "./gap-paths.ts";

/** One finding on the generated paths of a member; `label` names its capability. */
export interface PathFinding {
  kind: "uncovered-path" | "unneeded-path";
  label: string;
  glob: string;
  cls?: AddedGlob["cls"];
  provenance?: string;
  /** For an unneeded-path: the glob serves no need of the unit. */
  noNeed?: boolean;
  /** For an unneeded-path: the member lists the glob more than once. */
  twice?: boolean;
}

/** One member of a unit, as the check reads it: its hand paths, its generated paths in file order (a glob may repeat), what its hand paths cover, and the globs a scan finding already names for it. */
export interface MemberList {
  id: string;
  /** The capability file of the member, by repository path. */
  file: string;
  hand: readonly string[];
  marked: readonly string[];
  covered: ReadonlySet<string>;
  skip: ReadonlySet<string>;
}

/** What the check says of one member of a unit, and the generated paths `--write` leaves it with. */
export interface MemberCheck {
  id: string;
  file: string;
  findings: PathFinding[];
  /** The generated globs of the member after `--write`: the unit's sequence, without the member's hand paths. */
  seq: readonly string[];
  /** The globs the unit needs that the member does not hold (a scan finding's glob included). */
  missing: number;
  /** The findings that name a generated path the member must lose: the unneeded ones and the repeats. */
  unneeded: number;
  /** True when the generated paths differ from the full plan: a notice, not a finding. */
  differs: boolean;
}

/** What the check says of one unit: its members, whether `--write` edits it, and whether it differs from the full plan. */
export interface UnitCheck {
  members: MemberCheck[];
  dirty: boolean;
  differs: boolean;
}

/** A glob every member of the unit must hold: a glob the plan adds, or a generated path that serves a need. */
interface Wanted {
  glob: string;
  cls?: AddedGlob["cls"];
  provenance?: string;
}

/** The plan rank of a generated glob: its place in the full plan, then in the globs the unit still misses; undefined for neither. */
type Rank = (glob: string) => number | undefined;

function markRank(plan: CapPlan): Rank {
  const rank = new Map<string, number>();
  for (const a of [...plan.added, ...plan.uncovered])
    if (!rank.has(a.glob)) rank.set(a.glob, rank.size);
  return (glob) => rank.get(glob);
}

/** The globs every member must hold: the plan's uncovered paths, and each generated path of a member that serves a need. */
function wantedOf(plan: CapPlan, members: readonly MemberList[]): Map<string, Wanted> {
  const wanted = new Map<string, Wanted>();
  for (const u of plan.uncovered) if (!wanted.has(u.glob)) wanted.set(u.glob, u);
  for (const m of members)
    for (const glob of m.marked) {
      if (wanted.has(glob) || !servesNeed(glob, plan.needs)) continue;
      const holders = members.filter((o) => o.marked.includes(glob)).map((o) => o.id);
      wanted.set(glob, {
        glob,
        provenance: `held by ${holders.join(", ")} and serves a need of the unit`,
      });
    }
  return wanted;
}

/**
 * The generated paths of the reference member that the sequence keeps: its marked lines whose glob the unit wants, each
 * once, in file order. A generated path that serves no need is not wanted, even when a hand path covers it: the other
 * members would not cover it, so it would be unneeded in them, and `--write` drops it (spec 0325 R21 (c)). A hand path of
 * the reference is not one of them (a hand path is never written as a generated one).
 */
function keptOf(ref: MemberList, wanted: ReadonlyMap<string, Wanted>): string[] {
  const hand = new Set(ref.hand);
  const kept = new Set<string>();
  for (const glob of ref.marked) if (wanted.has(glob) && !hand.has(glob)) kept.add(glob);
  return [...kept];
}

/**
 * The place of a glob the reference misses among its kept globs, as the index of the kept glob it precedes (the number of
 * kept globs for the end): before the first kept glob of a greater plan rank, else after the last kept glob of a smaller
 * rank, else after the last kept glob. Only the kept globs that have a rank are neighbours.
 */
function placeOf(kept: readonly string[], glob: string, rank: Rank): number {
  const r = rank(glob);
  if (r === undefined) return kept.length;
  let lastSmaller: number | undefined;
  for (const [i, k] of kept.entries()) {
    const kr = rank(k);
    if (kr === undefined) continue;
    if (kr > r) return i;
    lastSmaller = i;
  }
  return lastSmaller === undefined ? kept.length : lastSmaller + 1;
}

/** The order of the globs placed at one place: by plan rank, a glob with no rank last, then by byte order. */
function byRank(a: string, b: string, rank: Rank): number {
  const ra = rank(a) ?? Number.MAX_SAFE_INTEGER;
  const rb = rank(b) ?? Number.MAX_SAFE_INTEGER;
  return ra - rb || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The generated sequence of a unit: the kept generated globs of the reference member in their file order, and each glob
 * the unit wants that the reference does not keep, inserted at its place (placeOf). Globs placed at one place keep the
 * plan's order, then byte order. The reference's kept lines therefore follow the sequence, and `--write` moves none of them.
 */
function sequenceOf(kept: readonly string[], wanted: readonly string[], rank: Rank): string[] {
  const keptSet = new Set(kept);
  const places = new Map<number, string[]>();
  for (const glob of wanted) {
    if (keptSet.has(glob)) continue;
    const at = placeOf(kept, glob, rank);
    places.set(at, [...(places.get(at) ?? []), glob]);
  }
  const seq: string[] = [];
  for (let i = 0; i <= kept.length; i++) {
    seq.push(...(places.get(i) ?? []).sort((a, b) => byRank(a, b, rank)));
    if (i < kept.length) seq.push(kept[i]);
  }
  return seq;
}

/** The check of one member against the unit's wanted globs; `unitSeq` is the unit's sequence (sequenceOf). */
function memberCheck(
  plan: CapPlan,
  m: MemberList,
  wanted: ReadonlyMap<string, Wanted>,
  unitSeq: readonly string[],
): MemberCheck {
  const hand = new Set(m.hand);
  const counts = new Map<string, number>();
  for (const glob of m.marked) counts.set(glob, (counts.get(glob) ?? 0) + 1);
  const findings: PathFinding[] = [];
  let unneeded = 0;
  for (const [glob, count] of counts) {
    const covered = m.covered.has(glob);
    const noNeed = !servesNeed(glob, plan.needs);
    const twice = count > 1;
    if (!covered && (noNeed || twice)) {
      findings.push({ kind: "unneeded-path", label: m.id, glob, noNeed, twice });
      unneeded += 1;
    }
  }
  const held = new Set([...hand, ...counts.keys()]);
  let missing = 0;
  for (const w of wanted.values()) {
    if (held.has(w.glob)) continue;
    missing += 1;
    if (!m.skip.has(w.glob))
      findings.push({
        kind: "uncovered-path",
        label: m.id,
        glob: w.glob,
        cls: w.cls,
        provenance: w.provenance,
      });
  }
  const seq = unitSeq.filter((glob) => !hand.has(glob));
  const full = new Set(plan.added.map((a) => a.glob));
  const differs = m.marked.length !== full.size || [...full].some((g) => !counts.has(g));
  return { id: m.id, file: m.file, findings, seq, missing, unneeded, differs };
}

/**
 * The check of one unit: `plan` is its plan (shared by its members) and `members` are its capabilities, each with its own
 * generated paths. The first member is the reference of the sequence (sequenceOf). A member with no finding and no edit is
 * left as it is.
 */
export function unitCheck(plan: CapPlan, members: readonly MemberList[]): UnitCheck {
  const wanted = wantedOf(plan, members);
  const rank = markRank(plan);
  const ref = members[0];
  const seq = sequenceOf(ref ? keptOf(ref, wanted) : [], [...wanted.keys()], rank);
  const checks = members.map((m) => memberCheck(plan, m, wanted, seq));
  return {
    members: checks,
    dirty: checks.some((c) => c.missing > 0 || c.unneeded > 0),
    differs: checks.some((c) => c.differs),
  };
}

/** The finding as one line, naming the file of its capability (`ci/capabilities/<file>`). */
export function formatPathFinding(f: PathFinding, file: string): string {
  if (f.kind === "uncovered-path")
    return `${file}: uncovered-path: ${f.label}: class ${f.cls ?? "?"} ${f.glob} is missing from the paths (${f.provenance ?? ""}); run --write to add it with its # gap mark`;
  if (f.twice && f.noNeed)
    return `${file}: unneeded-path: ${f.label}: ${f.glob} is marked # gap, serves no need of the unit and is listed twice; run --write to remove it`;
  if (f.twice)
    return `${file}: unneeded-path: ${f.label}: ${f.glob} is listed twice in its paths; run --write to keep one`;
  return `${file}: unneeded-path: ${f.label}: ${f.glob} is marked # gap but serves no need of the unit; run --write to remove it`;
}

/** The finding lines of every member of a unit, in member order. */
export function findingLines(check: UnitCheck): string[] {
  return check.members.flatMap((m) => m.findings.map((f) => formatPathFinding(f, m.file)));
}

/** The globs of `seq` that a hand path of `list` does not hold: a hand path is never written as a generated one. */
function generatedOf(list: PathList, seq: readonly string[]): string[] {
  const hand = new Set(list.items.filter((it) => !it.marked).map((it) => it.glob));
  return seq.filter((glob) => !hand.has(glob));
}

/**
 * The edit that writes the generated paths of `list` as `seq`, each once, and drops every other generated line: all of
 * them go, and the sequence is written in their place, before the first generated line (or at the end of the list when
 * it has none). Hand lines keep their order.
 */
function rewriteEdit(list: PathList, seq: readonly string[]): ListEdit {
  const marked = list.items.filter((it) => it.marked).map((it) => it.line);
  const at = marked[0] ?? list.last + 1;
  return { drop: marked, insert: seq.map((glob) => ({ before: at, glob })) };
}

/**
 * The edit of `--write` for one list, which must come to the sequence `seq` (the check's `seq`). The generated lines that
 * stay keep their lines: a repeat or a path `seq` lacks goes, and each missing glob is written before the first kept
 * generated path that follows it in `seq` (else after the last kept one, or at the end of the list). When the kept lines
 * do not follow `seq`, every generated line is rewritten (rewriteEdit), so the result is `seq` in every case.
 */
export function writeEdit(list: PathList, seq: readonly string[]): ListEdit {
  const want = generatedOf(list, seq);
  const index = new Map(want.map((glob, i) => [glob, i]));
  const seen = new Set<string>();
  const drop: number[] = [];
  const kept: { line: number; at: number }[] = [];
  for (const it of list.items) {
    if (!it.marked) continue;
    const at = index.get(it.glob);
    if (at === undefined || seen.has(it.glob)) drop.push(it.line);
    else {
      seen.add(it.glob);
      kept.push({ line: it.line, at });
    }
  }
  let prev = -1;
  for (const k of kept) {
    if (k.at < prev) return rewriteEdit(list, want);
    prev = k.at;
  }
  const last = kept[kept.length - 1];
  const insert = want
    .filter((glob) => !seen.has(glob))
    .map((glob) => {
      const at = index.get(glob) as number;
      const successor = kept.find((k) => k.at > at);
      const before = successor?.line ?? (last !== undefined ? last.line + 1 : list.last + 1);
      return { before, glob };
    });
  return { drop, insert };
}

/**
 * The edit of `--write --replan` for one list: the generated paths become the full plan, in the plan's order, in the place
 * of the first generated path (every generated line is rewritten).
 */
export function replanEdit(list: PathList, plan: CapPlan): ListEdit {
  return rewriteEdit(
    list,
    generatedOf(
      list,
      plan.added.map((a) => a.glob),
    ),
  );
}
