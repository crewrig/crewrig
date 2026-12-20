// replay-graph.ts — the import graphs of the R11(b) replay (spec 0325). Two graphs of one tree, built with the shadow's
// resolvers (resolve.ts, scan.ts) and the literal rule of graph.ts (literalEdges), minus the declarations. A historical
// tree carries no `loads` marker: the replay builds the raw graph with none, so a wide template (R3) adds no edge here,
// and the replay adds each stage's declarations of the current branch itself (replay-decl.ts overlayGraph). In the strict
// graph a subst literal (a template substitution under the limit, its basename fallback included) makes no edge; a
// plain or inner literal with a `*` makes none in either graph. The strict graph is the diagnostic input of the
// wildcard policy (#2432); the spec outcome is decided on the full graph.

import { literalEdges, shellLiteral, type FileFacts, type Graph } from "./graph.ts";
import { indexFiles, resolveCjs, resolveEsm, type FileIndex } from "./resolve.ts";
import { scanRaw, scanSource, type LiteralFact } from "./scan.ts";

type Spec = ReturnType<typeof scanSource>["specs"][number];
interface Parsed {
  specs: readonly Spec[];
  literals: readonly LiteralFact[];
}

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SHELL_PY = /\.(?:sh|py)$/;

export interface ReplayGraphs {
  /** Every literal edge of the shadow's rule, without the `loads` declarations. */
  all: Graph;
  /** The same, without the subst literal edges (the wildcard diagnostic). */
  strict: Graph;
}

/** The two graphs of a tree. Each file is read and scanned once, and the scan is shared by both graphs. */
export function replayGraphs(
  files: readonly string[],
  read: (file: string) => string | undefined,
): ReplayGraphs {
  const sorted = [...new Set(files)].sort();
  const index = indexFiles(sorted);
  const parsed = new Map<string, Parsed | undefined>();
  const parse = (file: string): Parsed | undefined => {
    if (!parsed.has(file)) {
      const text = index.files.has(file) ? read(file) : undefined;
      let out: Parsed | undefined;
      if (text !== undefined && JS_TS.test(file)) {
        const s = scanSource(text);
        out = { specs: s.specs, literals: s.literals };
      } else if (text !== undefined && SHELL_PY.test(file)) {
        out = { specs: [], literals: scanRaw(text).map(shellLiteral) };
      }
      parsed.set(file, out);
    }
    return parsed.get(file);
  };
  return {
    all: graphOver(sorted, index, parse, true),
    strict: graphOver(sorted, index, parse, false),
  };
}

function graphOver(
  files: readonly string[],
  index: FileIndex,
  parse: (file: string) => Parsed | undefined,
  wildcards: boolean,
): Graph {
  const memo = new Map<string, FileFacts>();
  const facts = (file: string): FileFacts => {
    const hit = memo.get(file);
    if (hit !== undefined) return hit;
    const out: FileFacts = {
      edges: new Set(),
      undeclared: [],
      unresolved: [],
      reads: [],
      misplaced: [],
    };
    const p = parse(file);
    if (p !== undefined) {
      for (const e of p.specs) {
        const target =
          e.kind === "require" ? resolveCjs(index, file, e.spec) : resolveEsm(index, file, e.spec);
        if (target !== undefined) out.edges.add(target);
        else if (e.inner !== true) out.unresolved.push({ spec: e.spec, line: e.line });
      }
      // The literal rule of graph.ts, with no marker: a wide site adds nothing here (replay-decl.ts overlays them).
      for (const f of literalEdges(index, file, p.literals, wildcards).edges) out.edges.add(f);
    }
    memo.set(file, out);
    return out;
  };
  return { index, files, facts, closure: (entry) => closureFrom(facts, entry) };
}

/** The transitive closure of an entry over a facts function: the entry and every file it reaches. */
export function closureFrom(facts: (file: string) => FileFacts, entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
    for (const g of facts(f).edges) {
      if (!seen.has(g)) {
        seen.add(g);
        queue.push(g);
      }
    }
  }
  return seen;
}

/** The shortest import chain from an entry to a file of its closure, both included; undefined when there is none. */
export function chainTo(
  facts: (file: string) => FileFacts,
  entry: string,
  target: string,
): string[] | undefined {
  const prev = new Map<string, string>();
  const seen = new Set<string>([entry]);
  const queue = [entry];
  for (let i = 0; i < queue.length && !seen.has(target); i++) {
    const f = queue[i] as string;
    for (const g of facts(f).edges) {
      if (!seen.has(g)) {
        seen.add(g);
        prev.set(g, f);
        queue.push(g);
      }
    }
  }
  if (!seen.has(target)) return undefined;
  const chain = [target];
  for (let at = prev.get(target); at !== undefined; at = prev.get(at)) chain.unshift(at);
  return chain;
}
