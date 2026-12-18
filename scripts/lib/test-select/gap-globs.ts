// gap-globs.ts — the glob gap plan of the capabilities (#2431, PR 1). Pure: the tracked files, the edge context and the
// capability facts go in, the plan comes out; gap-run.ts reads the repository and writes or checks the result.
//
// For each capability with a pull-request `paths:`, the plan holds the paths it adds, each with its class and provenance:
//   A  code edge: the closure gap files (gap-classes.ts) collapsed losslessly (gap-collapse.ts, fraction 1), when the
//      collapse has at most A_MAX_LINES lines. Provenance: the entry and the shortest chain to a gap file.
//   B  the same collapse at B_FRACTION, pending (PR 2): listed, never added here.
//   R  declared read: a select.reads glob that matches a tracked file the paths do not match (file coverage, not glob
//      text), minus OVER_DECLARED. Provenance: the audit row of the capability in docs/test-selection.md.
//   W  pattern read: a rooted wildcard literal of a closure file (gap-wild.ts), added as the glob itself, when it matches a
//      tracked file the paths do not match. Provenance: the source file and line of the literal.
//   H  input of a check: CHECK_INPUTS, the paths the check reads and must cover.
//   T  own test: OWN_TEST_WIRING, the tests of the gap listing that the PR wires into a job.
//   C  R17 companion: the companions of the root Taskfile, when the list names it (gap-units.ts).
// A shard group (gap-units.ts) is one unit: each member gets the union of the members' A, R, W, H and T paths, and class B
// holds for every member when one of them is class B or the union is above A_MAX_LINES. Each capability carries the
// fingerprint of its unit (`digest`, gap-digest.ts): the closure, the declarations, the wildcard literals and the paths
// without the recorded globs. gap-record.ts keeps a recorded decision while its fingerprint holds.

import { globToRegExp } from "../glob-engine.ts";
import { closureOfEntries, type EdgeContext } from "./gap-classes.ts";
import { collapseGaps, matchedBy, trackedIndex, type CollapsedGlob } from "./gap-collapse.ts";
import {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  DECLARATIONS,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  T_NOTE,
} from "./gap-decls.ts";
import { digestOf } from "./gap-digest.ts";
import { classifyWildcard, ROOT_RE } from "./gap-wild.ts";
import { R17_NOTE, companionsFor, shardGroupOf, uniqueBy } from "./gap-units.ts";

export {
  A_MAX_LINES,
  B_FRACTION,
  CHECK_INPUTS,
  classifyWildcard,
  OVER_DECLARED,
  OWN_TEST_WIRING,
  ROOT_RE,
  T_NOTE,
};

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
  cls: "A" | "R" | "W" | "H" | "T" | "C";
  provenance: string;
}

/** A class B glob of the pending section: the glob and the number of gap files it covers. */
export interface PendingGlob {
  glob: string;
  gapFiles: number;
}

/** The plan of one capability that has `paths:`. */
export interface CapPlan {
  id: string;
  /** The number of `paths:` the capability has now, without the recorded globs and the own tests. */
  paths: number;
  /** The closure files its `paths:` miss. */
  gaps: number;
  /** A, B (pending PR 2) or none (no gap file). */
  cls: "A" | "B" | "none";
  /** The lines of the capability's own lossless collapse (class A's lines, or class B's lossless size). */
  lossless: number;
  /** The fingerprint of the capability's unit (gap-digest.ts): the closure, the declarations and the paths. */
  digest: string;
  /** Class B only: the globs of the collapse at B_FRACTION, with the gap files each covers. */
  pending: PendingGlob[];
  /** The paths to add: class A, then R, W, H, T and C, each glob once. */
  added: AddedGlob[];
}

/** A wildcard value the plan does not keep: where it sits and why. */
export interface Dropped {
  source: string;
  line: number;
  value: string;
  reason: string;
}

export interface GapPlan {
  /** The capabilities with `paths:`, in the order given. */
  caps: CapPlan[];
  /** The dropped wildcard values of the closures of those capabilities, sorted by source and line. */
  dropped: Dropped[];
}

export interface PlanInput {
  /** The tracked files (git ls-files). */
  files: readonly string[];
  ctx: EdgeContext;
  caps: readonly CapInput[];
}

/** The provenance of a class A glob: its representative gap file, the entry and the shortest chain to it. */
function codeEdgeNote(
  g: CollapsedGlob,
  chain: (file: string) => { entry: string; chain: string[] } | undefined,
): string {
  const rep = g.gapFiles[0] as string;
  const via = chain(rep);
  if (via === undefined) throw new Error(`gap file ${rep} has no chain from its entries`);
  return `code edge: entry ${via.entry}, chain ${via.chain.join(" -> ")}; ${g.gapFiles.length} gap file(s)`;
}

/** A capability before the unit step: its own gaps, its lossless collapse and its R, W, H and T paths. */
interface Draft {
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
  /** R, W, H and T paths, each glob once, in that order. */
  rest: AddedGlob[];
}

/** The rank of a class in the order the proof lists the added paths. */
const RANK: Readonly<Record<AddedGlob["cls"], number>> = { A: 0, R: 1, W: 2, H: 3, T: 4, C: 5 };

/** The glob plan of every capability with `paths:`, and the dropped wildcard values of their closures. */
export function planGapGlobs(input: PlanInput): GapPlan {
  const tracked = trackedIndex(input.files);
  const listed = tracked.files;
  const dropped = new Map<string, Dropped>();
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
    const add = (glob: string, cls: "R" | "W" | "H" | "T", provenance: string): void => {
      if (seen.has(glob)) return;
      seen.add(glob);
      rest.push({ glob, cls, provenance });
    };
    for (const g of c.reads) {
      if ((OVER_DECLARED[c.id] ?? []).includes(g)) continue;
      const re = globToRegExp(g);
      const outside = listed.filter((f) => re.test(f) && !matched.has(f));
      if (outside.length > 0)
        add(
          g,
          "R",
          `declared read, audit row ${c.id} (docs/test-selection.md, Per-capability audit)`,
        );
    }
    const wild = new Map<string, { source: string; line: number; n: number }>();
    for (const f of cl.files)
      for (const w of input.ctx.edgesOf(f).wild) {
        const r = classifyWildcard(w.value);
        if (!("glob" in r) || w.kind === "shell") {
          const reason = "glob" in r ? "shell token: not a literal of a source file" : r.reason;
          dropped.set(`${f}\u0000${w.line}\u0000${w.value}`, {
            source: f,
            line: w.line,
            value: w.value,
            reason,
          });
          continue;
        }
        const hit = wild.get(r.glob);
        if (hit === undefined) wild.set(r.glob, { source: f, line: w.line, n: 1 });
        else hit.n += 1;
      }
    for (const [glob, info] of wild) {
      const re = globToRegExp(glob);
      const outside = listed.filter((f) => re.test(f) && !matched.has(f));
      if (outside.length > 0)
        add(
          glob,
          "W",
          `pattern read, ${info.source}:${info.line}${info.n > 1 ? ` (+${info.n - 1} more)` : ""}`,
        );
    }
    for (const h of CHECK_INPUTS[c.id] ?? []) add(h.glob, "H", `input of ${c.id}: ${h.why}`);
    for (const g of OWN_TEST_WIRING[c.id] ?? []) add(g, "T", T_NOTE);
    const sites = cl.files.flatMap((f) =>
      input.ctx.edgesOf(f).wild.map((w) => [f, w.line, w.kind, w.value]),
    );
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
    });
  }
  const caps = drafts.map((d) => unitPlan(d, drafts, tracked));
  const list = [...dropped.values()].sort(
    (a, b) => a.source.localeCompare(b.source) || a.line - b.line || a.value.localeCompare(b.value),
  );
  return { caps, dropped: list };
}

/** The plan of one capability, as the member of its unit (its shard group, or itself). */
function unitPlan(
  d: Draft,
  drafts: readonly Draft[],
  tracked: ReturnType<typeof trackedIndex>,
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
  const rest = uniqueBy(
    members.flatMap((m) => m.rest).sort((x, y) => RANK[x.cls] - RANK[y.cls]),
    (r) => r.glob,
  );
  const base = [...aList, ...rest].map((g) => ({ ...g, provenance: label + g.provenance }));
  const comp: AddedGlob[] = companionsFor(
    base.map((g) => g.glob),
    d.cover,
  ).map((glob) => ({ glob, cls: "C", provenance: R17_NOTE }));
  const cls: CapPlan["cls"] = aList.length > 0 ? "A" : lossy && d.gaps > 0 ? "B" : "none";
  return {
    id: d.id,
    paths: d.paths,
    gaps: d.gaps,
    cls,
    lossless: d.lossless,
    digest: digestOf({ members: members.map((m) => [m.id, m.fp]), declarations: DECLARATIONS }),
    pending:
      cls === "B"
        ? collapseGaps(d.gapFiles, d.matched, tracked, B_FRACTION).map((g) => ({
            glob: g.glob,
            gapFiles: g.gapFiles.length,
          }))
        : [],
    added: [...base, ...comp],
  };
}
