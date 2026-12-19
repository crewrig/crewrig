// graph.ts — the import graph of the repository and the closure of an entry (spec 0325 R2, R3, R4).
//
// buildGraph(files, read) indexes the tracked files and scans a file the first time something asks for
// it: a JS or TS file for its specifiers, literals, opaque sites and declarations; a shell or Python file
// for its path-like tokens. A file is `facts`: its edges (the files it reaches), its undeclared opaque
// sites, its relative specifiers that name no tracked file (unresolved, R2), and its `reads` globs (R4).
// closureOf(graph, entry) is the transitive set of files an entry reaches, the entry included. An
// unreadable file has no facts: it reaches nothing, and the caller decides what that means.
//
// The `loads` declarations of a file are edges of that file, and the globs of `reads` and `loads` are
// validated by glob-engine: an unsupported glob throws, which the caller reports as a builder failure.

import { globToRegExp } from "../glob-engine.ts";
import { scanRaw, scanSource, type OpaqueSite } from "./scan.ts";
import { indexFiles, resolveCjs, resolveEsm, resolveLiteral, type FileIndex } from "./resolve.ts";

export interface FileFacts {
  /** The files this file reaches: resolved specifiers, literal edges, `loads` declarations. */
  edges: Set<string>;
  /** Opaque sites with no `loads` declaration (R3): the guard fails on them, the shadow selects on them. */
  undeclared: OpaqueSite[];
  /** Relative specifiers that name no tracked file, with their line (R2); not the specifiers inside a literal's text. */
  unresolved: { spec: string; line: number }[];
  /** The globs of the `reads` and `scans` declarations of this file (R4, R15 (a)): both are data reads. */
  reads: string[];
}

export interface Graph {
  /** The indexed file list. */
  index: FileIndex;
  /** Every tracked file, sorted. */
  files: readonly string[];
  /** The facts of one file, computed on first use. */
  facts(file: string): FileFacts;
  /** The transitive closure of one file: the file and every file it reaches. */
  closure(entry: string): ReadonlySet<string>;
}

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SHELL_PY = /\.(?:sh|py)$/;

/** The tracked files a repository-relative glob matches. Throws UnsupportedGlobError on a bad glob. */
function expandGlob(files: readonly string[], glob: string): string[] {
  const re = globToRegExp(glob);
  return files.filter((f) => re.test(f));
}

/** Builds the graph over `files` (repository-relative, POSIX); `read` returns a file's text or undefined. */
export function buildGraph(
  files: readonly string[],
  read: (file: string) => string | undefined,
): Graph {
  const sorted = [...new Set(files)].sort();
  const index = indexFiles(sorted);
  const factsOf = new Map<string, FileFacts>();
  const closures = new Map<string, ReadonlySet<string>>();

  const compute = (file: string): FileFacts => {
    const facts: FileFacts = { edges: new Set(), undeclared: [], unresolved: [], reads: [] };
    const text = index.files.has(file) ? read(file) : undefined;
    if (text === undefined) return facts;
    if (JS_TS.test(file)) {
      const s = scanSource(text);
      for (const e of s.specs) {
        const target =
          e.kind === "require" ? resolveCjs(index, file, e.spec) : resolveEsm(index, file, e.spec);
        // A specifier in the text of a literal that names no file is prose or a child's own error, not unresolved.
        if (target !== undefined) facts.edges.add(target);
        else if (e.inner !== true) facts.unresolved.push({ spec: e.spec, line: e.line });
      }
      for (const l of s.literals)
        for (const f of resolveLiteral(index, file, l.value)) facts.edges.add(f);
      for (const g of s.loads) for (const f of expandGlob(sorted, g)) facts.edges.add(f);
      facts.undeclared = s.opaque.filter((o) => !o.declared);
      facts.reads = [...s.reads, ...s.scans];
    } else if (SHELL_PY.test(file)) {
      for (const l of scanRaw(text))
        for (const f of resolveLiteral(index, file, l.value)) facts.edges.add(f);
    }
    return facts;
  };

  const facts = (file: string): FileFacts => {
    let hit = factsOf.get(file);
    if (hit === undefined) {
      hit = compute(file);
      factsOf.set(file, hit);
    }
    return hit;
  };

  const closure = (entry: string): ReadonlySet<string> => {
    const hit = closures.get(entry);
    if (hit !== undefined) return hit;
    const seen = new Set<string>([entry]);
    const queue = [entry];
    while (queue.length > 0) {
      const f = queue.pop() as string;
      for (const g of facts(f).edges) {
        if (!seen.has(g)) {
          seen.add(g);
          queue.push(g);
        }
      }
    }
    closures.set(entry, seen);
    return seen;
  };

  return { index, files: sorted, facts, closure };
}

/** The union of the closures of `entries`. */
export function closureOf(graph: Graph, entries: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const e of entries) for (const f of graph.closure(e)) out.add(f);
  return out;
}
