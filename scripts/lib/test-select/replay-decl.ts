// replay-decl.ts — the declarations of the current branch (spec 0325 R3, R4) and their overlay on a replay graph. A stage
// of the replay adds the `loads` edges and the file-level `reads` globs of the current branch; the opaque sites are
// ignored in every stage, since the delivered tree declares them all (R3): an undeclared site of a historical tree is
// the artifact of a missing declaration, not a reason to select.

import fs from "node:fs";
import path from "node:path";

import { globToRegExp } from "../glob-engine.ts";
import type { FileFacts, Graph } from "./graph.ts";
import { closureFrom } from "./replay-graph.ts";
import { scanSource } from "./scan.ts";

const SOURCE = /\.(?:ts|mts|cts|js|mjs|cjs)$/;

/** What the current branch declares: its file-level `reads` and `scans` (both data reads), its `loads`, and the `select.reads` of each capability. */
export interface CurrentDecls {
  files: readonly string[];
  reads: ReadonlyMap<string, readonly string[]>;
  loads: ReadonlyMap<string, readonly string[]>;
  /** The `select.reads` of each capability of the current branch; undefined when it carries no `select`. */
  select: ReadonlyMap<string, readonly string[] | undefined>;
}

/** A file of a tree, read from its extracted directory; undefined when the tree does not hold it. */
export function readTextIn(dir: string, file: string): string | undefined {
  try {
    return fs.readFileSync(path.join(dir, file), "utf8");
  } catch {
    return undefined;
  }
}

/** The declarations of the current branch, read from its tree through the scanner of the shadow decision. */
export function currentDecls(
  files: readonly string[],
  read: (file: string) => string | undefined,
  select: ReadonlyMap<string, { reads: string[] } | undefined>,
): CurrentDecls {
  const reads = new Map<string, string[]>();
  const loads = new Map<string, string[]>();
  for (const f of files) {
    if (!SOURCE.test(f)) continue;
    const text = read(f);
    if (text === undefined) continue;
    try {
      const s = scanSource(text);
      // A scan is a data read like a reads glob (R15 (a)): the replay decides as decide.ts does.
      const data = [...s.reads, ...s.scans];
      if (data.length > 0) reads.set(f, data);
      if (s.loads.length > 0) loads.set(f, s.loads);
    } catch {
      // A malformed declaration is the guard's finding (check-test-select), not an overlay.
    }
  }
  const sel = new Map<string, readonly string[] | undefined>();
  for (const [id, rec] of select) sel.set(id, rec?.reads);
  return { files, reads, loads, select: sel };
}

/** The graph with the current branch's declarations of one stage: `reads` when `withReads`, `loads` when `withLoads`. */
export function overlayGraph(
  raw: Graph,
  decl: CurrentDecls,
  opts: { withReads: boolean; withLoads: boolean },
): Graph {
  const memo = new Map<string, FileFacts>();
  const closures = new Map<string, ReadonlySet<string>>();
  const expand = (glob: string): string[] => {
    const re = globToRegExp(glob);
    return raw.files.filter((f) => re.test(f));
  };
  const facts = (file: string): FileFacts => {
    const hit = memo.get(file);
    if (hit !== undefined) return hit;
    const base = raw.facts(file);
    const edges = new Set(base.edges);
    if (opts.withLoads)
      for (const g of decl.loads.get(file) ?? []) for (const t of expand(g)) edges.add(t);
    const out: FileFacts = {
      edges,
      undeclared: [],
      unresolved: base.unresolved,
      reads: opts.withReads ? [...(decl.reads.get(file) ?? [])] : [],
      misplaced: [],
    };
    memo.set(file, out);
    return out;
  };
  const closure = (entry: string): ReadonlySet<string> => {
    const hit = closures.get(entry);
    if (hit !== undefined) return hit;
    const seen = closureFrom(facts, entry);
    closures.set(entry, seen);
    return seen;
  };
  return { index: raw.index, files: raw.files, facts, closure };
}
