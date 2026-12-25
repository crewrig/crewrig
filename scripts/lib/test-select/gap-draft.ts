// gap-draft.ts — one capability's draft of the glob gap plan, for one set of paths (spec 0325 R21, #2431). Pure. The
// closure, the wildcard literals, the scans and the needs of a capability do not depend on its paths, so they are read
// once (prepOf); the draft of a set of paths (draftFor) is what the paths miss: the lossless collapse of the closure gap
// files (A), the declared reads (R), the pattern reads (W), the check inputs (H), the scans (S) and the own tests (T).
// A check input, a pattern scan and an own test are held when the paths name them; a read, a pattern read and a derived
// scan are held by file coverage (spec 0325 R15 (b)). A class C companion is literal (spec 0278 R17 reads the strings).

import { globToRegExp } from "../glob-engine.ts";
import { type Chain, codeEdgeNote } from "./gap-chain.ts";
import { type CollapsedGlob, collapseGaps, type Tracked } from "./gap-collapse.ts";
import {
  CHECK_INPUTS,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  PATTERN_SCANS,
  S_RUN,
  T_NOTE,
} from "./gap-decls.ts";
import { type EdgeContext, closureOfEntries } from "./gap-classes.ts";
import type { AddedGlob, CapInput, Dropped } from "./gap-globs.ts";
import { type Needs } from "./gap-needs.ts";
import type { DerivedScan, ScanAccount } from "./gap-scans.ts";
import { classifyWildcard, type WildSite, wildSitesOf } from "./gap-wild.ts";

/** A select.reads glob with a pattern character (`*`, `?`, `[` or `{`): the glob engine reads it as a pattern. */
export const isWildcard = (glob: string): boolean => /[*?[{]/.test(glob);

/** The tracked files a glob matches, memoised: a glob is matched once however many capabilities name it. */
export type Hits = (glob: string) => readonly string[];

export function hitsOf(listed: readonly string[]): Hits {
  const memo = new Map<string, readonly string[]>();
  return (glob) => {
    let hit = memo.get(glob);
    if (hit === undefined) {
      const re = globToRegExp(glob);
      hit = listed.filter((f) => re.test(f));
      memo.set(glob, hit);
    }
    return hit;
  };
}

/** What the planner reads of the tracked tree, once for every draft. */
export interface DraftEnv {
  tracked: Tracked;
  listed: readonly string[];
  hits: Hits;
}

/** The pattern scan of the hand table that a unit's draft reads (spec 0325 R15 (b)). */
export interface PatternEntry {
  glob: string;
  suite: string;
  source?: string;
}

/** What a capability's paths do not change: its closure, its wildcard literals, its scans and its needs. */
export interface Prep {
  id: string;
  reads: readonly string[];
  closure: readonly string[];
  chain: Chain;
  /** The rooted wildcard literals of the closure: each glob with its source file and its literal count (class W). */
  wild: ReadonlyMap<string, { source: string; n: number }>;
  dropped: Dropped[];
  /** The `scans` globs of the closure files that the waived pairs do not exclude (class S). */
  derived: readonly DerivedScan[];
  /** The hand pattern scans that the waived pairs do not exclude (class S). */
  pattern: readonly PatternEntry[];
  /** The needs of the capability (spec 0325 R21 (b)), without the R17 companions (gap-unit.ts adds them). */
  needs: Needs;
}

/** The planner's view of one draft: the globs a set of paths misses, and the wildcard reads it refuses. */
export interface Draft {
  id: string;
  /** The tracked files the paths and the own tests match: the cover of the closure. */
  matched: ReadonlySet<string>;
  /** The closure gap files: not matched by the paths or the own tests. */
  gaps: readonly string[];
  /** The lossless collapse of the gaps, as class A (empty without gaps), and its line count. */
  a: AddedGlob[];
  lossless: number;
  /** R, W, H, S and T, each glob once, in that order. */
  rest: AddedGlob[];
  /** The wildcard reads that are not class S (a finding: the capability must list the files it reads, spec 0325 R16). */
  refused: string[];
  chain: Chain;
}

/** The cover-independent facts of one capability. `waived` tells whether a (capability, glob) pair is waived. */
export function prepOf(
  c: CapInput,
  ctx: EdgeContext,
  env: DraftEnv,
  scans: ScanAccount,
  pattern: readonly PatternEntry[],
): Prep {
  const cl = closureOfEntries(ctx, c.entries);
  const derived = (scans.derived.get(c.id) ?? []).filter((s) => !scans.waived(c.id, s.glob));
  const live = pattern.filter((p) => !scans.waived(c.id, p.glob));
  const sites: WildSite[] = wildSitesOf(cl.files, (f) => ctx.edgesOf(f).wild);
  const dropped = new Map<string, Dropped>();
  const wild = new Map<string, { source: string; n: number }>();
  for (const s of sites) {
    const r = classifyWildcard(s.value);
    if (!("glob" in r) || s.kind === "shell") {
      const reason = "glob" in r ? "shell token: not a literal of a source file" : r.reason;
      dropped.set(`${s.file}\u0000${s.value}`, {
        source: s.file,
        value: s.value,
        reason,
        count: s.count,
      });
      continue;
    }
    const hit = wild.get(r.glob);
    if (hit === undefined) wild.set(r.glob, { source: s.file, n: s.count });
    else hit.n += s.count;
  }
  const files = new Set<string>(cl.files);
  const globs = new Set<string>();
  const addFiles = (glob: string): void => {
    for (const f of env.hits(glob)) files.add(f);
  };
  for (const g of c.reads) if (!(OVER_DECLARED[c.id] ?? []).includes(g)) addFiles(g);
  for (const w of wild.keys()) addFiles(w);
  for (const s of derived) {
    globs.add(s.glob);
    addFiles(s.glob);
  }
  for (const p of live) {
    globs.add(p.glob);
    addFiles(p.glob);
  }
  for (const h of CHECK_INPUTS[c.id] ?? []) {
    globs.add(h.glob);
    addFiles(h.glob);
  }
  for (const g of OWN_TEST_WIRING[c.id] ?? []) {
    globs.add(g);
    addFiles(g);
  }
  return {
    id: c.id,
    reads: c.reads,
    closure: cl.files,
    chain: cl.chain,
    wild,
    dropped: [...dropped.values()],
    derived,
    pattern: live,
    needs: { files, globs },
  };
}

/**
 * The draft of `paths`. The own tests cover the closure (they are added whatever the paths, so they are not gaps); a
 * check input, a pattern scan or an own test is added when the paths do not name it. A wildcard read that is not class S
 * is refused, not added (spec 0325 R16).
 */
export function draftFor(p: Prep, paths: readonly string[], env: DraftEnv): Draft {
  const own = OWN_TEST_WIRING[p.id] ?? [];
  const matched = new Set([...paths, ...own].flatMap((g) => [...env.hits(g)]));
  const pathMatched = new Set(paths.flatMap((g) => [...env.hits(g)]));
  // A check input, a pattern scan and an own test are held when the paths name them literally (the list of the gap listing
  // is literal; a derived scan below is held by file, as the scan check of spec 0325 R15 (b) is).
  const held = (glob: string): boolean => paths.includes(glob);
  const gaps = p.closure.filter((f) => !matched.has(f));
  const ll: CollapsedGlob[] = gaps.length > 0 ? collapseGaps(gaps, matched, env.tracked, 1) : [];
  const a: AddedGlob[] = ll.map((g) => ({
    glob: g.glob,
    cls: "A",
    provenance: codeEdgeNote(g, (f) => p.chain(f)),
  }));
  const rest: AddedGlob[] = [];
  const refused: string[] = [];
  const seen = new Set<string>();
  const add = (glob: string, cls: "R" | "W" | "H" | "S" | "T", provenance: string): void => {
    if (seen.has(glob)) return;
    seen.add(glob);
    rest.push({ glob, cls, provenance });
  };
  const outside = (glob: string): boolean => env.hits(glob).some((f) => !matched.has(f));
  const scanned = new Set(p.derived.map((s) => s.glob));
  const pattern = new Set(p.pattern.map((s) => s.glob));
  for (const g of p.reads) {
    if ((OVER_DECLARED[p.id] ?? []).includes(g) || !outside(g)) continue;
    const provenance = `declared read, audit row ${p.id} (docs/test-selection.md, Per-capability audit)`;
    if (!isWildcard(g)) add(g, "R", provenance);
    else if (pattern.has(g) || scanned.has(g)) continue;
    else refused.push(g);
  }
  for (const [glob, info] of p.wild)
    if (outside(glob)) add(glob, "W", `pattern read, ${info.source}; ${info.n} literal(s)`);
  for (const h of CHECK_INPUTS[p.id] ?? [])
    if (!held(h.glob)) add(h.glob, "H", `input of ${p.id}: ${h.why}`);
  for (const e of p.pattern)
    if (!held(e.glob))
      add(
        e.glob,
        "S",
        `class S, suite scan: ${e.suite} scans tracked files by pattern (${e.source ?? S_RUN})`,
      );
  for (const s of p.derived)
    if (env.hits(s.glob).some((f) => !pathMatched.has(f)))
      add(s.glob, "S", `class S, scan declared by ${s.file} (spec 0325 R15)`);
  for (const g of own) if (!held(g)) add(g, "T", T_NOTE);
  return { id: p.id, matched, gaps, a, lossless: ll.length, rest, refused, chain: p.chain };
}
