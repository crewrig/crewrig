// gap-globs.ts — the glob gap plan of the capabilities (#2431, PR 1). Pure: the tracked files, the edge context and the
// capability facts go in, the plan comes out; gap-run.ts reads the repository and writes or checks the result.
//
// For each capability with a pull-request `paths:`, the plan holds the paths it adds, each with its class and provenance:
//   A  code edge: the closure gap files (gap-classes.ts) collapsed losslessly (gap-collapse.ts, fraction 1), when the
//      collapse has at most A_MAX_LINES lines. Provenance: the entry and the shortest chain to a gap file.
//   B  the same collapse at B_FRACTION, pending (PR 2): listed, never added here.
//   R  declared read: a select.reads glob that matches a tracked file the paths do not match (file coverage, not glob
//      text), minus OVER_DECLARED. Provenance: the audit row of the capability in docs/test-selection.md.
//   W  pattern read: a rooted wildcard literal of a closure file, added as the glob itself, when it matches a tracked
//      file the paths do not match. Provenance: the source file and line of the literal.
//   H  input of a check: CHECK_INPUTS, the paths the check reads and must cover.
//   C  R17 companion: the companions of the root Taskfile, when the list names it (gap-units.ts).
// A shard group (gap-units.ts) is one unit: each member gets the union of the members' A, R, W and H paths, and class B
// holds for every member when one of them is class B or the union is above A_MAX_LINES. A wildcard value that is not
// rooted is dropped and returned with its source and reason for the ledger.

import { globToRegExp } from "../glob-engine.ts";
import { closureOfEntries, type EdgeContext } from "./gap-classes.ts";
import { collapseGaps, matchedBy, trackedIndex, type CollapsedGlob } from "./gap-collapse.ts";
import { R17_NOTE, ROOT_TASKFILE, companionsFor, shardGroupOf, uniqueBy } from "./gap-units.ts";

/** A capability whose lossless collapse has more lines than this is class B (D2). */
export const A_MAX_LINES = 50;
/** The cover of class B: the fraction of a directory's tracked files that must be covered (D1, O2). */
export const B_FRACTION = 0.75;

/** The reads the audit marks over-declared: class R leaves them out (docs/test-selection.md, Over-declared reads). */
export const OVER_DECLARED: Readonly<Record<string, readonly string[]>> = {
  "golden-regen-base": ["ci/task-pin.json", "ci/yq-pin.json", "ci/capabilities/**"],
  "golden-regen-skills": ["ci/task-pin.json", "ci/yq-pin.json", "ci/capabilities/**"],
};

/**
 * The inputs a governance check reads that its own `paths:` must cover (class H): the glob and why the check reads it.
 * The plan adds each one, and the proof records it; a glob the paths already name is recorded once.
 */
export const CHECK_INPUTS: Readonly<Record<string, readonly { glob: string; why: string }[]>> = {
  "check-test-select": [
    { glob: ROOT_TASKFILE, why: "the entries of each closure come from the Taskfile tree" },
    { glob: "taskfiles/**", why: "the entries of each closure come from the Taskfile tree" },
    { glob: "docs/test-selection.md", why: "the glob gap ledger it checks is on this page" },
    {
      glob: "docs/test-selection/**",
      why: "the glob gap proof and the override list it checks are in this directory",
    },
  ],
};

/** The repository directories a rooted wildcard value starts with (class W). */
export const ROOT_RE =
  /^(?:scripts|hooks|artifacts|tests|ci|docs|config|templates|taskfiles|schemas|model-mappings)\//;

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
  cls: "A" | "R" | "W" | "H" | "C";
  provenance: string;
}

/** The plan of one capability that has `paths:`. */
export interface CapPlan {
  id: string;
  /** The number of `paths:` the capability has now, without the recorded globs. */
  paths: number;
  /** The closure files its `paths:` miss. */
  gaps: number;
  /** A, B (pending PR 2) or none (no gap file). */
  cls: "A" | "B" | "none";
  /** The lines of the capability's own lossless collapse (class A's lines, or class B's lossless size). */
  lossless: number;
  /** Class B only: the collapse at B_FRACTION, with the files each glob adds beyond the closure. */
  pending: CollapsedGlob[];
  /** The paths to add: class A, then R, W, H and C, each glob once. */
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

/** The reason a wildcard value of a JS or TS literal is not a rooted pattern read, or its glob when it is one. */
export function classifyWildcard(value: string): { glob: string } | { reason: string } {
  if (/\s/.test(value)) return { reason: "prose: the value holds a space" };
  const v = value
    .replace(/^\{\{\.NODE_SCRIPTS\}\}\//, "scripts/")
    .replace(/^\{\{\.REPO_DIR\}\}\//, "");
  if (/^\*\//.test(v) && ROOT_RE.test(v.slice(2)))
    return { reason: "repository-dir template, target in closure / not read" };
  if (v.startsWith("./") || v.startsWith("../"))
    return { reason: "relative to the source file, not rooted at a repository directory" };
  if (v.startsWith("/") || v.startsWith("~"))
    return { reason: "fixture: an absolute or home path" };
  if (!ROOT_RE.test(v)) return { reason: "unrooted: no repository directory at the root" };
  try {
    globToRegExp(v);
  } catch {
    return { reason: "unsupported glob syntax (glob-engine.ts)" };
  }
  return { glob: v };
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

/** A capability before the unit step: its own gaps, its lossless collapse and its R, W and H paths. */
interface Draft {
  id: string;
  /** The paths the capability has without the recorded globs (the baseline). */
  own: readonly string[];
  gaps: number;
  gapFiles: readonly string[];
  matched: ReadonlySet<string>;
  /** The lossless collapse of the gaps, as class A paths with their provenance (empty without gaps). */
  a: AddedGlob[];
  /** The lines of the lossless collapse, before the class A decision. */
  lossless: number;
  /** R, W and H paths, each glob once, in that order. */
  rest: AddedGlob[];
}

/** The rank of a class in the order the proof lists the added paths. */
const RANK: Readonly<Record<AddedGlob["cls"], number>> = { A: 0, R: 1, W: 2, H: 3, C: 4 };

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
    const matched = matchedBy(c.paths, listed, globToRegExp);
    const gaps = cl.files.filter((f) => !matched.has(f));
    const ll = gaps.length > 0 ? collapseGaps(gaps, matched, tracked, 1) : [];
    const rest: AddedGlob[] = [];
    const seen = new Set<string>();
    const add = (glob: string, cls: "R" | "W" | "H", provenance: string): void => {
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
          `declared read, audit row ${c.id} (docs/test-selection.md, Per-capability audit); ${outside.length} tracked file(s) outside paths, e.g. ${outside[0]}`,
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
          `pattern read, ${info.source}:${info.line}${info.n > 1 ? ` (+${info.n - 1} more)` : ""}; ${outside.length} tracked file(s) outside paths, e.g. ${outside[0]}`,
        );
    }
    for (const h of CHECK_INPUTS[c.id] ?? []) add(h.glob, "H", `input of ${c.id}: ${h.why}`);
    drafts.push({
      id: c.id,
      own: c.paths,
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
    d.own,
  ).map((glob) => ({ glob, cls: "C", provenance: R17_NOTE }));
  const cls: CapPlan["cls"] = aList.length > 0 ? "A" : lossy && d.gaps > 0 ? "B" : "none";
  return {
    id: d.id,
    paths: d.own.length,
    gaps: d.gaps,
    cls,
    lossless: d.lossless,
    pending: cls === "B" ? collapseGaps(d.gapFiles, d.matched, tracked, B_FRACTION) : [],
    added: [...base, ...comp],
  };
}
