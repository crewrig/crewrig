// self-contained-report.ts — the report of the self-contained check (spec 0318 R5; spec 0310 delta-03 R20): one
// line per finding, per stale exemption and per count mismatch, every value printed escaped. The release build
// (build-main.ts) prints it and refuses the archive when it is not empty.

import { escapeControl } from "../escape-control.ts";

import { INVISIBLE } from "./self-contained-patterns.ts";
import { byteCompare, compareFindings } from "./self-contained-text.ts";
import type { CheckResult } from "./self-contained-types.ts";

/**
 * Printable form of a value read from the archive: escapeControl (C0, DEL, C1 as `\xNN`), then every
 * format character and the line and paragraph separators as `\uNNNN` (spec 0315 delta-09 R44). escapeControl
 * itself is unchanged, since its other callers keep their output.
 */
function show(text: string): string {
  return escapeControl(text).replace(INVISIBLE, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });
}

/**
 * One line per finding, `<path>:<line>: <token> (<rule>)`, sorted by path then line in byte order, then
 * one line per stale exemption, `stale exemption: <file> <token> (owner <ticket>): remove the entry`, then
 * one line per count mismatch, `count mismatch: <file> <token> (owner <ticket>): expected <n>, found <m>`.
 */
export function formatReport(result: CheckResult): string[] {
  const findings = [...result.findings]
    .sort(compareFindings)
    .map(
      (finding) =>
        `${show(finding.path)}:${finding.line}: ${show(finding.token)} (${show(finding.rule)})`,
    );
  const stale = [...result.staleExemptions]
    .sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token))
    .map(
      (entry) =>
        `stale exemption: ${show(entry.file)} ${show(entry.token)} (owner ${show(entry.ticket)}): remove the entry`,
    );
  const counts = [...result.countMismatches].map(
    (entry) =>
      `count mismatch: ${show(entry.file)} ${show(entry.token)} (owner ${show(entry.ticket)}): expected ${entry.expected}, found ${entry.actual}: review the new occurrences, then fix the count`,
  );
  return [...findings, ...stale, ...counts];
}
