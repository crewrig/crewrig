// graph.ts — the import graph of the repository and the closure of an entry (spec 0325 R2, R3, R4).
//
// buildGraph(files, read) indexes the tracked files and scans a file the first time something asks for
// it: a JS or TS file for its specifiers, literals, opaque sites and declarations; a shell or Python file
// for its path-like tokens. A file is `facts`: its edges (the files it reaches), its undeclared sites (opaque
// calls and wide templates, each with its kind), its relative specifiers that name no tracked file
// (unresolved, R2), its `reads` globs (R4), and the `loads` markers that declare no site (misplaced, R3).
// closureOf(graph, entry) is the transitive set of files an entry reaches, the entry included. An
// unreadable file has no facts: it reaches nothing, and the caller decides what that means.
//
// literalEdges is the one implementation of the literal rule (R2(b), R3): a plain or inner literal with a `*` is
// glob text and adds no edge; a template with a substitution adds its expansion under WIDE_SITE_LIMIT files, and at
// or above it is a wide site. A wide site is declared by a `loads` marker on its line or the line before, whose
// globs replace the expansion (each under the limit), or it is undeclared and fails safe like an opaque site.
// The `loads` declarations of a file are edges of that file, and the globs of `reads` and `loads` are
// validated by glob-engine: an unsupported glob throws, which the caller reports as a builder failure.

import { globToRegExp } from "../glob-engine.ts";
import {
  scanRaw,
  scanSource,
  type LiteralFact,
  type LiteralOrigin,
  type Mark,
  type OpaqueSite,
  type SiteKind,
} from "./scan.ts";
import {
  indexFiles,
  resolveCjs,
  resolveEsm,
  resolveLiteral,
  WIDE_SITE_LIMIT,
  type FileIndex,
} from "./resolve.ts";

export interface FileFacts {
  /** The files this file reaches: resolved specifiers, literal edges, declared globs of sites. */
  edges: Set<string>;
  /**
   * Undeclared sites (R3): an opaque call with no `loads` marker (kind `opaque`), a wide template with none (`wide`),
   * or a wide template whose declared glob is itself 50 files or more (`wide-declaration`). The guard fails on each;
   * the shadow selects on each (decide.ts).
   */
  undeclared: OpaqueSite[];
  /** Relative specifiers that name no tracked file, with their line (R2); not the specifiers inside a literal's text. */
  unresolved: { spec: string; line: number }[];
  /** The globs of the `reads` and `scans` declarations of this file (R4, R15 (a)): both are data reads. */
  reads: string[];
  /** The lines of `loads` markers that declare no opaque or wide site (R3): the guard fails on each. */
  misplaced: number[];
}

/** A subst literal at or above WIDE_SITE_LIMIT files: no edge of its own (R3). */
export interface WideSite {
  literal: LiteralFact;
  /** The files the literal's expansion names. */
  expansion: number;
}

export interface LiteralEdges {
  /** The files the literals name (R2(b)): plain and inner literals, and each subst literal under the limit. */
  edges: string[];
  /** The subst literals at or above the limit, in input order. */
  wide: WideSite[];
}

/**
 * The literal rule, implemented once (spec 0325 R2(b), R3). A plain or inner literal holding `*` is glob text and
 * adds no edge; without one it names its file (resolveLiteral). A subst literal (a template with `${...}`, which
 * lexes as `*`) adds its expansion when it names fewer than WIDE_SITE_LIMIT files, else it is a wide site. With
 * `wildcards` false (the strict diagnostic of replay-graph.ts) a subst literal adds nothing and is not reported.
 */
export function literalEdges(
  index: FileIndex,
  file: string,
  literals: readonly LiteralFact[],
  wildcards: boolean = true,
): LiteralEdges {
  const edges = new Set<string>();
  const wide: WideSite[] = [];
  for (const l of literals) {
    if (l.origin !== "subst") {
      if (l.value.includes("*")) continue;
      for (const f of resolveLiteral(index, file, l.value)) edges.add(f);
      continue;
    }
    if (!wildcards) continue;
    const files = resolveLiteral(index, file, l.value);
    if (files.length < WIDE_SITE_LIMIT) for (const f of files) edges.add(f);
    else wide.push({ literal: l, expansion: files.length });
  }
  return { edges: [...edges], wide };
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

/** An undeclared site of a file, from its 1-based line: the trimmed line is its text, as the guard prints it. */
function siteAt(lines: readonly string[], line: number, kind: SiteKind): OpaqueSite {
  return { line, text: (lines[line - 1] ?? "").trim(), declared: false, marks: [], kind };
}

/** A shell or Python token as a literal: a `${...}` in it is a substitution (`*`), so it is a subst literal. */
export function shellLiteral(t: { value: string; line: number }): LiteralFact {
  const origin: LiteralOrigin = t.value.includes("*") ? "subst" : "plain";
  return { value: t.value, line: t.line, origin, marks: [] };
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
  /** The files a declared glob names; undefined when a wide site's glob names 50 files or more (R3). */
  const declaredEdges = (marks: readonly Mark[], wideSite: boolean): string[] | undefined => {
    const out: string[] = [];
    for (const g of marks.flatMap((m) => m.globs)) {
      const found = expandGlob(sorted, g);
      if (wideSite && found.length >= WIDE_SITE_LIMIT) return undefined;
      out.push(...found);
    }
    return out;
  };

  const compute = (file: string): FileFacts => {
    const facts: FileFacts = {
      edges: new Set(),
      undeclared: [],
      unresolved: [],
      reads: [],
      misplaced: [],
    };
    const text = index.files.has(file) ? read(file) : undefined;
    if (text === undefined) return facts;
    const lines = text.split("\n");
    if (JS_TS.test(file)) {
      const s = scanSource(text);
      for (const e of s.specs) {
        const target =
          e.kind === "require" ? resolveCjs(index, file, e.spec) : resolveEsm(index, file, e.spec);
        // A specifier in the text of a literal that names no file is prose or a child's own error, not unresolved.
        if (target !== undefined) facts.edges.add(target);
        else if (e.inner !== true) facts.unresolved.push({ spec: e.spec, line: e.line });
      }
      const lit = literalEdges(index, file, s.literals);
      for (const f of lit.edges) facts.edges.add(f);
      // An opaque call and a wide template on one line are one site: the one marker covers both (R3).
      const wideLines = new Set(lit.wide.map((w) => w.literal.line));
      const handled = new Set<number>();
      const used = new Set<number>();
      for (const o of s.opaque) {
        const wideHere = wideLines.has(o.line);
        if (wideHere) handled.add(o.line);
        for (const m of o.marks) used.add(m.line);
        if (!o.declared) facts.undeclared.push(o);
        else {
          const edges = declaredEdges(o.marks, wideHere);
          if (edges === undefined) facts.undeclared.push(siteAt(lines, o.line, "wide-declaration"));
          else for (const f of edges) facts.edges.add(f);
        }
      }
      for (const w of lit.wide) {
        const line = w.literal.line;
        if (handled.has(line)) continue;
        handled.add(line);
        for (const m of w.literal.marks) used.add(m.line);
        if (w.literal.marks.length === 0) facts.undeclared.push(siteAt(lines, line, "wide"));
        else {
          const edges = declaredEdges(w.literal.marks, true);
          if (edges === undefined) facts.undeclared.push(siteAt(lines, line, "wide-declaration"));
          else for (const f of edges) facts.edges.add(f);
        }
      }
      facts.misplaced = s.loadLines.filter((l) => !used.has(l));
      facts.reads = [...s.reads, ...s.scans];
    } else if (SHELL_PY.test(file)) {
      // A shell or Python token has no declaration syntax: a wide one is fail-safe and the guard names it unsupported.
      const lit = literalEdges(index, file, scanRaw(text).map(shellLiteral));
      for (const f of lit.edges) facts.edges.add(f);
      const seen = new Set<number>();
      for (const w of lit.wide) {
        if (seen.has(w.literal.line)) continue;
        seen.add(w.literal.line);
        facts.undeclared.push(siteAt(lines, w.literal.line, "wide"));
      }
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
