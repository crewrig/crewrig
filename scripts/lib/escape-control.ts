// escape-control.ts: show a path or a name read from a source without acting on it
// (spec 0250 R35, as amended).
//
// A name or a path that comes from a contributor can hold a control character; written
// raw to a terminal or a CI log it can forge a line (a GitHub Actions workflow command
// such as `::error::` starts a line). `escapeControl` writes each control character as
// `\xNN` (two lower-case hex digits) so the printed line carries none. Standard library
// only, shared by the build modules and by `component-resolve.ts`, neither of which
// should depend on the other.

/** True for U+0000 to U+001F and U+007F (C0 and DEL; the C1 range is `isC1Code`). */
export function isControlCode(code: number): boolean {
  return code < 0x20 || code === 0x7f;
}

/**
 * True for U+0080 to U+009F, the C1 controls. Some terminals act on the 8-bit forms (U+009B
 * is a CSI), so a printed value must not carry them. Kept apart from `isControlCode`, which
 * also decides whether a component name is refused: a name with a C1 character stays valid
 * (spec 0250 R35) and is only escaped when printed.
 */
export function isC1Code(code: number): boolean {
  return code >= 0x80 && code <= 0x9f;
}

/** `text` with every control character (C0, DEL and C1) written as `\xNN` (lower-case hex). */
export function escapeControl(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out +=
      isControlCode(code) || isC1Code(code) ? `\\x${code.toString(16).padStart(2, "0")}` : char;
  }
  return out;
}

/**
 * Like `escapeControl`, but a TAB (U+0009) is kept: the diagnostic records of spec 0198 are
 * tab-separated by design, and a tab cannot start a workflow command. Used for the lines
 * that carry a value read from a source (diagnostic records, the `--resolve` lines).
 */
export function escapeControlKeepTab(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out +=
      (isControlCode(code) && code !== 0x09) || isC1Code(code)
        ? `\\x${code.toString(16).padStart(2, "0")}`
        : char;
  }
  return out;
}

// probe #2510 (throwaway, never merged)
