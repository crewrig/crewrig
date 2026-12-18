// output.ts — the finding lines and the summary of `author check` (spec 0320 R11). A finding holds the raw strings;
// `formatFinding` and `jsonFinding` escape them once, at render: a file name, a front matter value or a message that
// carries one is written with C0 (LF included, since it would start a line), DEL, C1 and the bidirectional controls
// escaped (spec 0315 delta-09 R44, `escapeBidi`), plus the three bidi marks that R44 leaves out.

import { escapeBidi } from "../../setup/org-mcp-members.ts";

export type Severity = "error" | "warning";

export interface Finding {
  readonly severity: Severity;
  /** A path of the organization directory, `/` separators, or a fixed label such as `artifacts`. */
  readonly file: string;
  readonly line?: number;
  readonly rule: string;
  readonly message: string;
}

/** U+061C, U+200E and U+200F: bidirectional marks that spec 0315 delta-09 R44 does not list. */
const BIDI_MARKS: ReadonlySet<number> = new Set([0x061c, 0x200e, 0x200f]);

/** `text` with each control and bidirectional character written as an escape; the result holds no such character. */
export function escapeOutput(text: string): string {
  let out = "";
  for (const char of escapeBidi(text)) {
    const code = char.codePointAt(0) ?? 0;
    out += BIDI_MARKS.has(code) ? `\\u${code.toString(16).padStart(4, "0")}` : char;
  }
  return out;
}

/** `ERROR|WARN <file>[:<line>] [<rule>] <message>` (the form of spec 0320 R11). */
export function formatFinding(finding: Finding): string {
  const where =
    finding.line === undefined
      ? escapeOutput(finding.file)
      : `${escapeOutput(finding.file)}:${finding.line}`;
  const label = finding.severity === "error" ? "ERROR" : "WARN ";
  return `${label} ${where} [${escapeOutput(finding.rule)}] ${escapeOutput(finding.message)}`;
}

/** The finding as one object of the `--json` output, its strings escaped as `formatFinding` escapes them. */
export function jsonFinding(finding: Finding): Record<string, unknown> {
  return {
    rule: escapeOutput(finding.rule),
    message: escapeOutput(finding.message),
    file: escapeOutput(finding.file),
    ...(finding.line === undefined ? {} : { line: finding.line }),
    severity: finding.severity,
  };
}
