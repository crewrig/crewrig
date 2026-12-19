// scan-decl.ts — the `test-select:` declaration markers of a JS or TS source file (spec 0325 R3, R4, R15 (a)), read by
// scan.ts from the line comments of the code only (lex.ts lineComments), so a marker in a string, a template, a block
// comment or a doc line that quotes the syntax is not one. `loads` is an edge of its file on an opaque site's line (R3).
// `reads` and `scans` are file-level data reads (R4, R15 (a)): a changed file that matches one puts the capability in the
// shadow selection, and the gap listing derives class S paths from a `scans` glob (gap-globs.ts). A glob list with a
// placeholder (`<`, `>`) or a space is documentation, not a declaration.

export type DeclKind = "loads" | "reads" | "scans";

/** A declaration of any kind: its globs and the 1-based line of its marker. */
export interface Decl {
  kind: DeclKind;
  globs: string[];
  line: number;
}

/** A declaration marker, tested on the text of one line comment (the slashes included). */
const DECL = /^\/\/\s*test-select:\s*(loads|reads|scans)\b(.*)$/;

/** The globs of a declaration: comma-separated, trimmed, never empty. */
export function parseGlobList(s: string): string[] {
  return s
    .split(",")
    .map((g) => g.trim())
    .filter((g) => g !== "");
}

/**
 * The declarations of the line comments of the code. A marker with nothing after the keyword is a malformed
 * declaration and throws. A glob list with a placeholder (`<glob>`) or a space is documentation that quotes
 * the syntax, and is not a declaration: it has no edge and no site.
 */
export function declarationsOf(
  comments: readonly { at: number; text: string }[],
  lineOf: (offset: number) => number,
): Decl[] {
  const out: Decl[] = [];
  for (const c of comments) {
    const m = DECL.exec(c.text);
    if (m === null) continue;
    const kind = m[1] as DeclKind;
    const rest = (m[2] ?? "").trim();
    const line = lineOf(c.at);
    if (rest === "") throw new Error(`test-select: ${kind} at line ${line} names no glob`);
    const globs = parseGlobList(rest);
    if (globs.some((g) => /[<>\s]/.test(g))) continue;
    out.push({ kind, globs, line });
  }
  return out;
}
