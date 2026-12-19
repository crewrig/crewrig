// gap-globs.ts — the glob gap plan of the capabilities (#2431). Pure: the tracked files, the edge context and the
// capability facts go in, the plan comes out; gap-run.ts reads the repository and writes or checks the result.
//
// For each capability with a pull-request `paths:`, the plan holds the paths it adds, each with its class and provenance:
//   A  code edge: the closure gap files (gap-classes.ts) collapsed losslessly (gap-collapse.ts, fraction 1), when the
//      collapse has at most A_MAX_LINES lines. Provenance: the entry and the shortest chain to a gap file.
//   B  directory cover: for a unit above A_MAX_LINES, the gap files collapsed at B_FRACTION (gap-collapse.ts). Provenance:
//      the cover and the entry and the shortest chain to a gap file of the glob.
//   R  declared read: a select.reads glob that matches a tracked file the paths do not match (file coverage, not glob
//      text), minus OVER_DECLARED. A wildcard glob (isWildcard) is added only when PENDING_WILDCARD_READS names it; a
//      wildcard glob that PATTERN_SCANS declares is class S instead; any other wildcard glob is not added and is listed
//      in `wildcardReads` (a finding: the capability must list the files it reads). Provenance: the audit row of the
//      capability in docs/test-selection.md.
//   W  pattern read: a rooted wildcard literal of a closure file (gap-wild.ts), added as the glob itself, when it matches a
//      tracked file the paths do not match. Provenance: the source file and the number of literals.
//   H  input of a check: CHECK_INPUTS, the paths the check reads and must cover.
//   S  pattern scan: PATTERN_SCANS, and the `scans` directives of the closure files (gap-scans.ts, spec 0325 R15): the
//      directories and patterns a suite scans through `git ls-files`, added by file coverage, minus the waived pairs.
//   T  own test: OWN_TEST_WIRING, the tests of the gap listing that the PR wires into a job.
//   C  R17 companion: the companions of the root Taskfile, when the list names it (gap-units.ts).
// The units (gap-unit.ts) decide the classes of a shard group and carry each capability's fingerprint (`digest`). The
// planning rules are versioned (PLANNER_VERSION, gap-decls.ts): a rule change bumps it.
//
// The record keeps no line number and no count of tracked files, so a comment inserted above a literal, or an unrelated
// tracked file, changes nothing in it. The closure does not depend on the lines of a file except through the call window of
// the edge rule (gap-classes.ts): an edit that moves a call across the window of a literal changes the closure.

import { globToRegExp } from "../glob-engine.ts";
import { closureOfEntries, type EdgeContext } from "./gap-classes.ts";
import { codeEdgeNote } from "./gap-chain.ts";
import { collapseGaps, matchedBy, trackedIndex } from "./gap-collapse.ts";
import {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  PATTERN_SCANS,
  PENDING_WILDCARD_READS,
  PLANNER_VERSION,
  S_RUN,
  T_NOTE,
  declarationsOf,
} from "./gap-decls.ts";
import { digestOf } from "./gap-digest.ts";
import { emptyScanAccount, type ScanAccount } from "./gap-scans.ts";
import { type Draft, unitPlan } from "./gap-unit.ts";
import { classifyWildcard, ROOT_RE, wildSitesOf } from "./gap-wild.ts";

export {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  classifyWildcard,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  PATTERN_SCANS,
  PENDING_WILDCARD_READS,
  PLANNER_VERSION,
  ROOT_RE,
  T_NOTE,
};

/** A select.reads glob with a pattern character (`*`, `?`, `[` or `{`): the glob engine reads it as a pattern. */
export const isWildcard = (glob: string): boolean => /[*?[{]/.test(glob);

/** What the plan reads of one capability: its id, its `paths:`, its declared reads and its entries. */
export interface CapInput {
  id: string;
  /** The pull-request `paths:` now (the last pull-request trigger that has paths), without the recorded globs. */
  paths: readonly string[];
  /** The `select.reads` globs, in the order declared; empty when none. */
  reads: readonly string[];
  /** The entries of `task ci:<id>` (entries.ts). */
  entries: readonly string[];
}

/** One path the plan adds, with its class and the provenance text the proof file prints. */
export interface AddedGlob {
  glob: string;
  cls: "A" | "B" | "R" | "W" | "H" | "S" | "T" | "C";
  provenance: string;
}

/** The plan of one capability that has `paths:`. */
export interface CapPlan {
  id: string;
  /** The number of `paths:` the capability has now, without the recorded globs and the own tests. */
  paths: number;
  /** The closure files its `paths:` miss. */
  gaps: number;
  /** A (lossless), B (directory cover) or none (no gap file). */
  cls: "A" | "B" | "none";
  /** The fingerprint of the capability's unit (gap-digest.ts): the closure, the declarations and the paths. */
  digest: string;
  /** The paths to add: class A or B, then R, W, H, S, T and C, each glob once. */
  added: AddedGlob[];
}

/** A wildcard value the plan does not keep: where it sits, why, and how many such literals the file holds. */
export interface Dropped {
  source: string;
  value: string;
  reason: string;
  count: number;
}

/** A wildcard select.reads glob of a capability that class R does not add: a finding until the capability lists its reads. */
export interface WildcardRead {
  id: string;
  glob: string;
}

export interface GapPlan {
  /** The capabilities with `paths:`, in the order given. */
  caps: CapPlan[];
  /** The dropped wildcard values of the closures of those capabilities, sorted by source and value. */
  dropped: Dropped[];
  /** The wildcard reads that are neither pending nor class S, sorted by capability and glob. */
  wildcardReads: WildcardRead[];
}

export interface PlanInput {
  /** The tracked files (git ls-files). */
  files: readonly string[];
  ctx: EdgeContext;
  caps: readonly CapInput[];
  /** The planning rules' version (PLANNER_VERSION when omitted); a test plans with another to see the record go stale. */
  plannerVersion?: number;
  /** The pattern-scan account of the closures (gap-scans.ts accountScans); none when omitted. */
  scans?: ScanAccount;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The glob plan of every capability with `paths:`, and the dropped wildcard values of their closures. */
export function planGapGlobs(input: PlanInput): GapPlan {
  const tracked = trackedIndex(input.files);
  const listed = tracked.files;
  const decl = declarationsOf(input.plannerVersion ?? PLANNER_VERSION);
  const scans = input.scans ?? emptyScanAccount();
  const dropped = new Map<string, Dropped>();
  const wildcardReads: WildcardRead[] = [];
  const drafts: Draft[] = [];
  for (const c of input.caps) {
    // Every closure is computed, so the overrides of the rule are seen by every capability (EdgeContext).
    const cl = closureOfEntries(input.ctx, c.entries);
    if (c.paths.length === 0) continue;
    const cover = [...c.paths, ...(OWN_TEST_WIRING[c.id] ?? [])];
    const matched = matchedBy(cover, listed, globToRegExp);
    const gaps = cl.files.filter((f) => !matched.has(f));
    const ll = gaps.length > 0 ? collapseGaps(gaps, matched, tracked, 1) : [];
    const rest: AddedGlob[] = [];
    const seen = new Set<string>();
    const add = (glob: string, cls: "R" | "W" | "H" | "S" | "T", provenance: string): void => {
      if (seen.has(glob)) return;
      seen.add(glob);
      rest.push({ glob, cls, provenance });
    };
    const derived = scans.derived.get(c.id) ?? [];
    const scanned = new Set(derived.map((s) => s.glob));
    for (const g of c.reads) {
      if ((OVER_DECLARED[c.id] ?? []).includes(g)) continue;
      const re = globToRegExp(g);
      const outside = listed.filter((f) => re.test(f) && !matched.has(f));
      if (outside.length === 0) continue;
      const provenance = `declared read, audit row ${c.id} (docs/test-selection.md, Per-capability audit)`;
      if (!isWildcard(g)) add(g, "R", provenance);
      // A wildcard the capability declares as a class S scan, by PATTERN_SCANS or by a closure file's `scans`, is added
      // by that scan, below (spec 0325 R15 (f): narrowing select.reads never removes a scan cover).
      else if ((PATTERN_SCANS[c.id] ?? []).some((p) => p.glob === g) || scanned.has(g)) continue;
      else if ((PENDING_WILDCARD_READS[c.id] ?? []).includes(g)) add(g, "R", provenance);
      else wildcardReads.push({ id: c.id, glob: g });
    }
    const sites = wildSitesOf(cl.files, (f) => input.ctx.edgesOf(f).wild);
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
    for (const [glob, info] of wild) {
      const re = globToRegExp(glob);
      const outside = listed.filter((f) => re.test(f) && !matched.has(f));
      if (outside.length > 0) add(glob, "W", `pattern read, ${info.source}; ${info.n} literal(s)`);
    }
    for (const h of CHECK_INPUTS[c.id] ?? []) add(h.glob, "H", `input of ${c.id}: ${h.why}`);
    for (const p of PATTERN_SCANS[c.id] ?? [])
      if (!c.paths.includes(p.glob) && !scans.waived(c.id, p.glob))
        add(
          p.glob,
          "S",
          `class S, suite scan: ${p.suite} scans tracked files by pattern (${p.source ?? S_RUN})`,
        );
    // A `scans` glob of a closure file: by file coverage, so a glob the paths already match adds nothing (R15 (b)).
    for (const s of derived) {
      if (scans.waived(c.id, s.glob)) continue;
      const re = globToRegExp(s.glob);
      if (listed.some((f) => re.test(f) && !matched.has(f)))
        add(s.glob, "S", `class S, scan declared by ${s.file} (spec 0325 R15)`);
    }
    for (const g of OWN_TEST_WIRING[c.id] ?? []) add(g, "T", T_NOTE);
    drafts.push({
      id: c.id,
      paths: c.paths.length,
      cover,
      fp: digestOf({
        id: c.id,
        paths: c.paths,
        reads: c.reads,
        entries: c.entries,
        closure: cl.files,
        sites,
        // The scans of the closure files and the waived pairs: a change to either re-plans the capability (spec 0325 R15).
        scans: derived.map((s) => [s.glob, s.file, scans.waived(c.id, s.glob)]),
      }),
      gaps: gaps.length,
      gapFiles: gaps,
      matched,
      a: ll.map((g) => ({
        glob: g.glob,
        cls: "A",
        provenance: codeEdgeNote(g, (f) => cl.chain(f)),
      })),
      lossless: ll.length,
      rest,
      chain: (f) => cl.chain(f),
    });
  }
  const caps = drafts.map((d) => unitPlan(d, drafts, tracked, decl));
  const list = [...dropped.values()].sort(
    (a, b) => cmp(a.source, b.source) || cmp(a.value, b.value),
  );
  const refused = wildcardReads.sort((a, b) => cmp(a.id, b.id) || cmp(a.glob, b.glob));
  return { caps, dropped: list, wildcardReads: refused };
}
