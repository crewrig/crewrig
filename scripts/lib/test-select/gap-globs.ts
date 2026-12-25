// gap-globs.ts — the glob gap plan of the capabilities (#2431, spec 0325 R21). Pure: the tracked files, the edge context,
// and each capability's hand-declared paths and generated paths go in; the plan comes out. gap-run.ts reads the repository
// and writes, checks or explains the result. For each capability with `paths:`, the plan holds:
//   added      the full plan: the globs the hand paths alone would need, each with its class and provenance, in plan
//              order. `--write --replan` makes the generated paths equal to it.
//   uncovered  what the paths as they are, hand and generated, still miss (uncovered-path, gap-check.ts).
//   needs      what the paths must cover, and what a generated path must serve (gap-needs.ts).
// Classes: A code edge (the closure gap files, collapsed losslessly); B directory cover (a unit above A_MAX_LINES lines);
// R declared read; W pattern read; H input of a check; S pattern scan; T own test; C R17 companion of the root Taskfile.
// The plan reads no record: a generated path is marked in place (gap-paths.ts), and its need is recomputed from the tree.

import type { EdgeContext } from "./gap-classes.ts";
import { trackedIndex } from "./gap-collapse.ts";
import {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  PATTERN_SCANS,
  T_NOTE,
} from "./gap-decls.ts";
import { draftFor, hitsOf, isWildcard, prepOf, type DraftEnv, type Prep } from "./gap-draft.ts";
import { emptyScanAccount, type ScanAccount } from "./gap-scans.ts";
import { type Needs, unionNeeds } from "./gap-needs.ts";
import { unitBase, unitCompanions } from "./gap-unit.ts";
import { R17_COMPANIONS, ROOT_TASKFILE, shardGroupOf } from "./gap-units.ts";
import { classifyWildcard, ROOT_RE } from "./gap-wild.ts";

export {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  classifyWildcard,
  isWildcard,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  PATTERN_SCANS,
  ROOT_RE,
  T_NOTE,
};

/** What the plan reads of one capability: its id, its hand paths, its generated paths, its declared reads and its entries. */
export interface CapInput {
  id: string;
  /** The hand-declared pull-request paths: the items without the `# gap` mark, in file order. */
  paths: readonly string[];
  /** The generated pull-request paths: the items with the `# gap` mark, in file order. */
  marked: readonly string[];
  /** The `select.reads` globs, in the order declared; empty when none. */
  reads: readonly string[];
  /** The entries of `task ci:<id>` (entries.ts). */
  entries: readonly string[];
}

/** One glob the plan adds, with its class and the provenance text. */
export interface AddedGlob {
  glob: string;
  cls: "A" | "B" | "R" | "W" | "H" | "S" | "T" | "C";
  provenance: string;
}

/** A wildcard value of a closure that the plan does not keep: where it sits, why, and how many such literals it is. */
export interface Dropped {
  source: string;
  value: string;
  reason: string;
  count: number;
}

/** A wildcard select.reads glob that class R does not add: a finding until the capability lists the files it reads. */
export interface WildcardRead {
  id: string;
  glob: string;
}

/** The plan of one capability with paths (the members of a shard group carry the same plan). */
export interface CapPlan {
  id: string;
  /** The closure gap files that the hand paths miss. */
  gaps: number;
  /** A (lossless), B (directory cover) or none (no gap file). */
  cls: "A" | "B" | "none";
  /** The full plan (see the header): what the hand paths alone need, in plan order. */
  added: AddedGlob[];
  /** What the paths as they are miss: the additions of the planner with the generated paths counted. */
  uncovered: AddedGlob[];
  /** What the paths must cover, and what a generated path serves. */
  needs: Needs;
  /**
   * The generated paths of this capability that its own hand paths cover (literally, or by file): no finding (spec 0325
   * R21 (b)). Read against this capability's list, not its shard group's.
   */
  coveredByHand: ReadonlySet<string>;
  /** The wildcard values of the closure the plan does not keep, sorted. */
  dropped: Dropped[];
}

export interface GapPlan {
  /** The capabilities with paths, in the order given. */
  caps: CapPlan[];
  /** The dropped wildcard values of the closures of those capabilities, sorted by source and value. */
  dropped: Dropped[];
  /** The wildcard reads that are not class S, sorted by capability and glob. */
  wildcardReads: WildcardRead[];
}

export interface PlanInput {
  /** The tracked files (git ls-files). */
  files: readonly string[];
  ctx: EdgeContext;
  caps: readonly CapInput[];
  /** The pattern-scan account of the closures (gap-scans.ts accountScans); none when omitted. */
  scans?: ScanAccount;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The needs of a unit whose list names the root Taskfile: its R17 companions are needed, literally and by file. */
function withCompanions(
  needs: Needs,
  rootNamed: boolean,
  hits: (glob: string) => readonly string[],
): Needs {
  if (!rootNamed) return needs;
  const files = new Set(needs.files);
  const globs = new Set(needs.globs);
  for (const g of R17_COMPANIONS) {
    globs.add(g);
    for (const f of hits(g)) files.add(f);
  }
  return { files, globs };
}

/**
 * The generated paths of one capability that its own hand paths cover: literally, or by file (every tracked file the
 * generated glob matches is matched by a hand path). Each member of a shard group is read against its own hand paths.
 */
function coveredByOwnHand(
  c: CapInput,
  hits: (glob: string) => readonly string[],
): ReadonlySet<string> {
  const own = new Set(c.paths);
  const matched = new Set(c.paths.flatMap((g) => [...hits(g)]));
  const covered = new Set<string>();
  for (const g of c.marked) {
    if (own.has(g)) covered.add(g);
    else {
      const files = hits(g);
      if (files.length > 0 && files.every((f) => matched.has(f))) covered.add(g);
    }
  }
  return covered;
}

/** The glob plan of every capability with paths, and the dropped wildcard values of the closures. */
export function planGapGlobs(input: PlanInput): GapPlan {
  const tracked = trackedIndex(input.files);
  const env: DraftEnv = { tracked, listed: tracked.files, hits: hitsOf(tracked.files) };
  const scans = input.scans ?? emptyScanAccount();
  // Every closure is read, so the overrides of the edge rule are seen by every capability (EdgeContext).
  const preps = new Map<string, Prep>();
  for (const c of input.caps)
    preps.set(c.id, prepOf(c, input.ctx, env, scans, PATTERN_SCANS[c.id] ?? []));
  const withPaths = input.caps.filter((c) => c.paths.length + c.marked.length > 0);
  const hands = new Map<string, ReturnType<typeof draftFor>>();
  const fulls = new Map<string, ReturnType<typeof draftFor>>();
  const wildcardReads: WildcardRead[] = [];
  for (const c of withPaths) {
    const prep = preps.get(c.id) as Prep;
    const hand = draftFor(prep, c.paths, env);
    hands.set(c.id, hand);
    fulls.set(c.id, draftFor(prep, [...c.paths, ...c.marked], env));
    for (const glob of hand.refused) wildcardReads.push({ id: c.id, glob });
  }
  const byId = new Map(withPaths.map((c) => [c.id, c]));
  const out = new Map<string, CapPlan>();
  for (const c of withPaths) {
    if (out.has(c.id)) continue;
    // A shard group is one unit: its members share the plan, so each member's entry is the group's.
    const group = shardGroupOf(c.id);
    const memberIds = group === undefined ? [c.id] : group.filter((id) => byId.has(id));
    const members = memberIds.map((id) => byId.get(id) as CapInput);
    const handDrafts = members.map((m) => hands.get(m.id) as ReturnType<typeof draftFor>);
    const fullDrafts = members.map((m) => fulls.get(m.id) as ReturnType<typeof draftFor>);
    const handPaths = new Set(members.flatMap((m) => m.paths));
    const fullPaths = [...new Set(members.flatMap((m) => [...m.paths, ...m.marked]))];
    const planBase = unitBase(handDrafts, tracked);
    // The list names the root when the plan adds it: a root the hand paths hold needs no companion (spec 0278 R17).
    const rootNamed = planBase.base.some((g) => g.glob === ROOT_TASKFILE);
    const added = [...planBase.base, ...unitCompanions(planBase.base, rootNamed, [...handPaths])];
    const uncoveredBase = unitBase(fullDrafts, tracked);
    const uncovered = [
      ...uncoveredBase.base,
      ...unitCompanions(uncoveredBase.base, rootNamed, fullPaths),
    ];
    const needs = withCompanions(
      unionNeeds(members.map((m) => (preps.get(m.id) as Prep).needs)),
      rootNamed,
      env.hits,
    );
    for (const m of members) {
      out.set(m.id, {
        id: m.id,
        gaps: (hands.get(m.id) as ReturnType<typeof draftFor>).gaps.length,
        cls: planBase.cls,
        added,
        uncovered,
        needs,
        coveredByHand: coveredByOwnHand(m, env.hits),
        dropped: (preps.get(m.id) as Prep).dropped,
      });
    }
  }
  const caps = withPaths.map((c) => out.get(c.id) as CapPlan);
  const dropped = new Map<string, Dropped>();
  for (const c of caps) for (const d of c.dropped) dropped.set(`${d.source}\u0000${d.value}`, d);
  return {
    caps,
    dropped: [...dropped.values()].sort((a, b) => cmp(a.source, b.source) || cmp(a.value, b.value)),
    wildcardReads: wildcardReads.sort((a, b) => cmp(a.id, b.id) || cmp(a.glob, b.glob)),
  };
}
