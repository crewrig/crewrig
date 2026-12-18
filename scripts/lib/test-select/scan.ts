// scan.ts — what one source file says about the graph (spec 0325 R2(a), R2(b), R3, R4). Pure: text in,
// facts out. graph.ts resolves the facts to files; this module only reads them off the lexed text.
//
// scanSource(text) for a JS or TS file: the relative specifiers of its static, side-effect, `import()`
// and `require()` statements (a single string literal argument), the candidate file literals, the opaque
// sites (an `import()` or `require()` whose argument is not a single string literal, in executable
// position), and the globs of its `test-select:` declarations. A declaration is a line comment that
// reads `test-select: loads <glob>[, <glob>]` (the globs are edges of the file; a loads line on the
// opaque site's own line or the line before declares the site) or `test-select: reads <glob>[, <glob>]`
// (file-level data reads). scanRaw(text) for a shell or Python file: the path-like tokens (R2(b) only).
// findOpaqueSites(text) is the list the step-6 guard reports.
//
// Over-approximation is the safe direction: a specifier in a comment is not seen (comments are blanked),
// a specifier in a string that looks like a file is a literal edge, and nothing here reads the file system.

import { lex, type StrLit } from "./lex.ts";

export type ImportKind = "static" | "dynamic" | "require";

export interface SpecEdge {
  /** The relative specifier as written, `./x` or `../x`. */
  spec: string;
  kind: ImportKind;
  /** 1-based line. */
  line: number;
}

export interface OpaqueSite {
  /** 1-based line of the `import(` or `require(` call. */
  line: number;
  /** The trimmed source line, for the message. */
  text: string;
  /** True when a `test-select: loads` declaration is on the site's line or the line before. */
  declared: boolean;
}

export interface Scan {
  /** Relative specifiers (R2(a)); bare specifiers are external and are not listed. */
  specs: SpecEdge[];
  /** String values that end in a candidate extension (R2(b)); a template substitution is `*`. */
  literals: { value: string; line: number }[];
  /** Every opaque site of the file, declared or not (R3). */
  opaque: OpaqueSite[];
  /** The globs of every `test-select: loads` declaration of the file (file-level edges). */
  loads: string[];
  /** The globs of every `test-select: reads` declaration of the file (R4). */
  reads: string[];
}

const DECL = /\/\/\s*test-select:\s*(loads|reads)\b(.*)$/;
const CANDIDATE = /\.(?:ts|js|mjs|cjs|sh|py)$/;
const CALL = /(?<![\w$.])(import|require)\s*\(/g;
const RAW_TOKEN = /(?:[\w.\-/]|\$\{[^}\n]*\})+\.(?:ts|js|mjs|cjs|sh|py)(?!\w)/g;
const WORD = /[\w$]/;

/** The globs of a declaration: comma-separated, trimmed, never empty. */
export function parseGlobList(s: string): string[] {
  return s
    .split(",")
    .map((g) => g.trim())
    .filter((g) => g !== "");
}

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

/** Declarations of one kind found on the raw lines, as their globs with the 1-based line. */
function declarations(
  lines: string[],
  kind: "loads" | "reads",
): { globs: string[]; line: number }[] {
  const out: { globs: string[]; line: number }[] = [];
  lines.forEach((text, k) => {
    const m = DECL.exec(text);
    if (m === null || m[1] !== kind) return;
    const globs = parseGlobList(m[2] ?? "");
    if (globs.length === 0) throw new Error(`test-select: ${kind} at line ${k + 1} names no glob`);
    out.push({ globs, line: k + 1 });
  });
  return out;
}

/** The facts of one JS or TS source file (R2(a), R2(b), R3, R4). Throws on an empty declaration. */
export function scanSource(text: string): Scan {
  const { code, strings } = lex(text);
  const lineOf = lineIndex(text);
  const lines = text.split("\n");
  const specs: SpecEdge[] = [];
  const literals: { value: string; line: number }[] = [];
  for (const s of strings.values()) {
    if (!s.value.includes("\n") && s.value.length <= 300 && CANDIDATE.test(s.value))
      literals.push({ value: s.value, line: lineOf(s.at) });
    const kind = importKind(code, s);
    if (kind !== undefined && !s.subst && /^\.\.?\//.test(s.value))
      specs.push({ spec: s.value, kind, line: lineOf(s.at) });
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
    const declared = [line - 1, line - 2].some((k) => {
      const d = k >= 0 ? DECL.exec(lines[k] ?? "") : null;
      return d !== null && d[1] === "loads";
    });
    opaque.push({ line, text: (lines[line - 1] ?? "").trim(), declared });
  }
  return {
    specs,
    literals,
    opaque,
    loads: declarations(lines, "loads").flatMap((d) => d.globs),
    reads: declarations(lines, "reads").flatMap((d) => d.globs),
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
