// scan.ts — what one source file says about the graph (spec 0325 R2(a), R2(b), R3, R4). Pure: text in,
// facts out. graph.ts resolves the facts to files; this module only reads them off the lexed text.
//
// scanSource(text) for a JS or TS file: the relative specifiers of its static, side-effect, `import()`
// and `require()` statements (a single string literal argument), the candidate file literals with their origin
// (a template with a `${...}` is `subst`, any other top-level string is `plain`, the text inside a literal is
// `inner`), the opaque sites (an `import()` or `require()` whose argument is not a single string literal, in
// executable position), and the declarations of its `test-select:` markers. A marker is read only from a line
// comment of the code (lex.ts lineComments), so a marker in a string, a template, a block comment or a doc line
// that quotes the syntax is not one. A `loads` marker attaches to the opaque site or the subst literal on its
// own line or on the line after it (R3); the globs of every attached marker are `loads`, flat, for the consumers
// that read declarations, and each site carries its own marks. `test-select: reads <glob>[, <glob>]` and
// `test-select: scans <glob>[, <glob>]` are file-level data reads (R4, R15 (a)), read by scan-decl.ts. A glob list
// with a placeholder (`<`, `>`) or a space is documentation, not a declaration.
// The text inside a string or template literal (the source of a child process, for one) is scanned for relative
// specifiers and candidate literals, never for opaque
// sites: that is an over-approximation of the edges, not a site. scanRaw(text) for a shell or Python file:
// the path-like tokens (R2(b) only). findOpaqueSites(text) is the list the step-6 guard reports.
// The literal rule (which literal adds an edge, which is a wide site) is graph.ts literalEdges, not here.
//
// Over-approximation is the safe direction: a relative specifier in a comment, line or block, is an edge (its
// quoted paths are not read, and a comment is never an opaque site); a specifier in a string that looks like a
// file is a literal edge; and nothing here reads the file system.

import { lex, type StrLit } from "./lex.ts";
import { type Decl, declarationsOf } from "./scan-decl.ts";

export type ImportKind = "static" | "dynamic" | "require";

export interface SpecEdge {
  /** The relative specifier as written, `./x` or `../x`. */
  spec: string;
  kind: ImportKind;
  /** 1-based line. */
  line: number;
  /** True when the specifier is in the text of a string or template literal: an edge when it resolves, never unresolved. */
  inner?: boolean;
}

/** A `test-select: loads` marker: its 1-based line and its globs (R3). */
export interface Mark {
  line: number;
  globs: string[];
}

/** The kind of an undeclared site: an opaque call, a wide template (R3), or a wide template whose declaration is itself wide. */
export type SiteKind = "opaque" | "wide" | "wide-declaration";

export interface OpaqueSite {
  /** 1-based line of the `import(` or `require(` call. */
  line: number;
  /** The trimmed source line, for the message. */
  text: string;
  /** True when a `test-select: loads` declaration is on the site's line or the line before. */
  declared: boolean;
  /** The `loads` markers attached to the site: on its line or on the line before it. */
  marks: Mark[];
  /** From the scanner always `opaque`; graph.ts reports its wide sites in the same list with their own kind. */
  kind: SiteKind;
}

/** Where a candidate literal stands: a template with a substitution, another top-level string, or the text of a literal. */
export type LiteralOrigin = "subst" | "plain" | "inner";

export interface LiteralFact {
  /** The unescaped value; a template substitution is `*`. */
  value: string;
  /** 1-based line of the literal's opening quote. */
  line: number;
  origin: LiteralOrigin;
  /** The `loads` markers attached to a `subst` literal (its line or the line before); empty for the other origins. */
  marks: Mark[];
}

export interface Scan {
  /** Relative specifiers (R2(a)); bare specifiers are external and are not listed. */
  specs: SpecEdge[];
  /** String values that end in a candidate extension (R2(b)), with their origin and attached markers. */
  literals: LiteralFact[];
  /** Every opaque site of the file, declared or not (R3). */
  opaque: OpaqueSite[];
  /**
   * The globs of every `test-select: loads` marker attached to an opaque site or to a subst literal (a wide candidate):
   * the flat list the consumers of declarations read (replay-decl.ts, gap-classes.ts, the guard's glob check).
   */
  loads: string[];
  /** The 1-based line of every `test-select: loads` marker of the file, attached or not (the misplaced check, R3). */
  loadLines: number[];
  /** The globs of every `test-select: reads` declaration of the file (R4). */
  reads: string[];
  /** The globs of every `test-select: scans` declaration of the file (R15 (a)): a data read, like `reads`. */
  scans: string[];
}

const CANDIDATE = /\.(?:ts|js|mjs|cjs|sh|py)$/;
const CALL = /(?<![\w$.])(import|require)\s*\(/g;
/** A quoted candidate inside the text of a literal: the quote kind does not have to pair with the outer one. */
const QUOTED = /(["'`])([^"'`\n]*?\.(?:ts|js|mjs|cjs|sh|py))\1/g;
/** A relative specifier of an import, a require or a `from` clause inside the text of a literal. */
const TEXT_IMPORT = /(?<![\w$.])(import|require|from)(\s*\()?\s*(["'`])(\.\.?\/[^"'`\n$]*)\3/g;
/** How deep the code inside a literal is re-lexed (a template inside a template inside a child script). */
const INNER_DEPTH = 4;
const RAW_TOKEN = /(?:[\w.\-/]|\$\{[^}\n]*\})+\.(?:ts|js|mjs|cjs|sh|py)(?!\w)/g;
const WORD = /[\w$]/;

/** The 1-based line of a source offset, from the newline offsets of the text. */
function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (let k = 0; k < text.length; k++) if (text[k] === "\n") starts.push(k + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] as number) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** The index of the last non-blank character at or before `from`, or -1. */
function prevNonSpace(code: string, from: number): number {
  let k = from;
  while (k >= 0 && /\s/.test(code[k] as string)) k--;
  return k;
}

/** The index of the first non-blank character at or after `from`, or code.length. */
function nextNonSpace(code: string, from: number): number {
  let k = from;
  while (k < code.length && /\s/.test(code[k] as string)) k++;
  return k;
}

/** The identifier that ends at `end` (inclusive), with its start, or undefined. */
function wordEndingAt(code: string, end: number): { word: string; start: number } | undefined {
  let s = end;
  while (s >= 0 && WORD.test(code[s] as string)) s--;
  return s === end ? undefined : { word: code.slice(s + 1, end + 1), start: s + 1 };
}

/** True when the identifier at `start` is a member access (`x.import`), which is not an import. */
function memberAccess(code: string, start: number): boolean {
  return code[prevNonSpace(code, start - 1)] === ".";
}

/** The kind of the import statement a literal belongs to, or undefined when it is none. */
function importKind(code: string, s: StrLit): ImportKind | undefined {
  const p = prevNonSpace(code, s.at - 1);
  if (p < 0) return undefined;
  if (code[p] === "(") {
    const w = wordEndingAt(code, prevNonSpace(code, p - 1));
    if (w === undefined || memberAccess(code, w.start)) return undefined;
    const after = code[nextNonSpace(code, s.end)];
    if (after !== ")" && after !== ",") return undefined;
    if (w.word === "import") return "dynamic";
    if (w.word === "require") return "require";
    return undefined;
  }
  const w = wordEndingAt(code, p);
  if (w === undefined) return undefined;
  if (w.word === "from") return "static";
  if (w.word === "import" && !memberAccess(code, w.start)) return "static";
  return undefined;
}

/** A literal value that can name a file (R2(b)): one line, at most 300 characters, a candidate extension. */
const candidateValue = (v: string): boolean =>
  !v.includes("\n") && v.length <= 300 && CANDIDATE.test(v);

/** The candidate literals and the relative specifiers of the code inside a string or template literal. */
interface InnerFacts {
  literals: string[];
  specs: { spec: string; kind: ImportKind }[];
}

/**
 * The code inside one literal, found by a re-lex of its text and by two patterns that do not depend on the
 * quote parity (a stray apostrophe in prose cannot hide a specifier). Over-approximates: it reads no opaque
 * site, since an `import(name)` inside a literal is text of another program, not a call of this one.
 */
function innerFacts(value: string, depth: number, out: InnerFacts, literals: boolean): void {
  if (literals) for (const m of value.matchAll(QUOTED)) out.literals.push(m[2] ?? "");
  for (const m of value.matchAll(TEXT_IMPORT)) {
    const kind: ImportKind =
      m[1] === "require"
        ? "require"
        : m[1] === "import" && m[2] !== undefined
          ? "dynamic"
          : "static";
    out.specs.push({ spec: m[4] ?? "", kind });
  }
  if (depth >= INNER_DEPTH) return;
  const { code, strings } = lex(value);
  for (const s of strings.values()) {
    if (literals && candidateValue(s.value)) out.literals.push(s.value);
    const kind = importKind(code, s);
    if (kind !== undefined && !s.subst && /^\.\.?\//.test(s.value))
      out.specs.push({ spec: s.value, kind });
    innerFacts(s.value, depth + 1, out, literals);
  }
}

/** The first item of each key, in order: an edge is one fact, however many patterns or re-lexes found it. */
function once<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The facts of one JS or TS source file (R2(a), R2(b), R3, R4). Throws on an empty declaration. */
export function scanSource(text: string): Scan {
  const { code, strings, lineComments, blockComments } = lex(text);
  const lineOf = lineIndex(text);
  const lines = text.split("\n");
  const specs: SpecEdge[] = [];
  const literals: LiteralFact[] = [];
  const decls = declarationsOf(lineComments, lineOf);
  const loadDecls = decls.filter((d) => d.kind === "loads");
  /** The `loads` markers on `line` or on the line before it (R3): the markers of a site on that line. */
  const marksAt = (line: number): Mark[] =>
    loadDecls
      .filter((d) => d.line === line || d.line === line - 1)
      .map((d) => ({ line: d.line, globs: d.globs }));
  for (const s of strings.values()) {
    const line = lineOf(s.at);
    if (candidateValue(s.value)) {
      const origin: LiteralOrigin = s.subst ? "subst" : "plain";
      literals.push({
        value: s.value,
        line,
        origin,
        marks: origin === "subst" ? marksAt(line) : [],
      });
    }
    const kind = importKind(code, s);
    if (kind !== undefined && !s.subst && /^\.\.?\//.test(s.value))
      specs.push({ spec: s.value, kind, line });
    const inner: InnerFacts = { literals: [], specs: [] };
    innerFacts(s.value, 0, inner, true);
    for (const l of inner.literals)
      if (candidateValue(l)) literals.push({ value: l, line, origin: "inner", marks: [] });
    for (const sp of inner.specs) specs.push({ ...sp, line, inner: true });
  }
  // A comment adds the edges of its relative specifiers (R2(a), over-approximate). Its quoted paths are not read:
  // in prose they name no reference, and a glob written in a comment would match every file of its shape. It is
  // never an opaque site, and a marker in it is read by its own rule below.
  const bodies = [
    ...lineComments.map((c) => ({ at: c.at, body: c.text.slice(2) })),
    ...blockComments.map((c) => ({
      at: c.at,
      body: c.text.slice(2, c.text.endsWith("*/") ? -2 : undefined),
    })),
  ];
  for (const c of bodies) {
    const line = lineOf(c.at);
    const inner: InnerFacts = { literals: [], specs: [] };
    innerFacts(c.body, 0, inner, false);
    for (const l of inner.literals)
      if (candidateValue(l)) literals.push({ value: l, line, origin: "inner", marks: [] });
    for (const sp of inner.specs) specs.push({ ...sp, line, inner: true });
  }
  const opaque: OpaqueSite[] = [];
  for (const m of code.matchAll(CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const lit = strings.get(nextNonSpace(code, open + 1));
    if (lit !== undefined && !lit.subst) {
      const after = code[nextNonSpace(code, lit.end)];
      if (after === ")" || after === ",") continue;
    }
    const w = wordEndingAt(code, prevNonSpace(code, (m.index ?? 0) - 1));
    if (w?.word === "typeof") continue;
    const line = lineOf(m.index ?? 0);
    opaque.push({
      line,
      text: (lines[line - 1] ?? "").trim(),
      declared: false,
      marks: [],
      kind: "opaque",
    });
  }
  for (const site of opaque) {
    site.marks = marksAt(site.line);
    site.declared = site.marks.length > 0;
  }
  // A loads marker is an edge of the file only on a site's line or the line before it (R3). The flat list holds the
  // markers attached to an opaque site or to a subst literal (a wide candidate); graph.ts decides which are edges.
  const siteLines = new Set([
    ...opaque.map((o) => o.line),
    ...literals.filter((l) => l.origin === "subst").map((l) => l.line),
  ]);
  const attached = (d: Decl): boolean => siteLines.has(d.line) || siteLines.has(d.line + 1);
  // The text of a comment or literal is read by two patterns, and both can find the same specifier: each edge is
  // kept once, keyed by line, kind, inner flag and value (the kind picks the resolver, so it is part of the key).
  return {
    specs: once(specs, (s) => JSON.stringify([s.line, s.kind, s.inner === true, s.spec])),
    literals: once(literals, (l) => JSON.stringify([l.line, l.origin, l.value])),
    opaque,
    loads: loadDecls.filter(attached).flatMap((d) => d.globs),
    loadLines: loadDecls.map((d) => d.line),
    reads: decls.filter((d) => d.kind === "reads").flatMap((d) => d.globs),
    scans: decls.filter((d) => d.kind === "scans").flatMap((d) => d.globs),
  };
}

/** The opaque sites of a JS or TS source file (R3); the list the step-6 guard reports. */
export function findOpaqueSites(text: string): OpaqueSite[] {
  return scanSource(text).opaque;
}

/** The path-like tokens of a shell or Python file (R2(b)); `${...}` counts as `*`. */
export function scanRaw(text: string): { value: string; line: number }[] {
  const lineOf = lineIndex(text);
  const out: { value: string; line: number }[] = [];
  for (const m of text.matchAll(RAW_TOKEN)) {
    out.push({ value: (m[0] ?? "").replace(/\$\{[^}\n]*\}/g, "*"), line: lineOf(m.index ?? 0) });
  }
  return out;
}
