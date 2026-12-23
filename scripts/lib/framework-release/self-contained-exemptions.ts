// self-contained-exemptions.ts — the interim exemptions of the self-contained check (spec 0318 R3 and R5; spec 0310
// R20). The list is concatenated from two modules, in this order: self-contained-exemptions-sources.ts and
// self-contained-exemptions-dist.ts. Every entry that remains is owned by #2581 (the harness-curator schedule-curator
// script and its compiled copies); the entries owned by #2236 were removed by its dead-instructions package (spec 0319 R11, row
// `dead-instructions`). The list is checked when this module loads (assertWellFormed): a malformed entry stops the
// import.

import type { CheckResult, CountMismatch, Exemption, Finding } from "./self-contained-types.ts";
import { byteCompare, compareFindings } from "./self-contained-text.ts";
import { SOURCE_EXEMPTIONS } from "./self-contained-exemptions-sources.ts";
import { DIST_EXEMPTIONS } from "./self-contained-exemptions-dist.ts";

/**
 * Exemptions of the build, each for one exact (archive path, token) pair. Every entry names the owner
 * ticket whose diff removes it, in the same diff that gives the instruction its launcher form; the check
 * fails on a stale entry, so a removal cannot be forgotten. No glob is allowed.
 */
export const INTERIM_EXEMPTIONS: readonly Exemption[] = [...SOURCE_EXEMPTIONS, ...DIST_EXEMPTIONS];

const TICKET = /^#\d+$/;

/**
 * Throws on a malformed list: an entry with an empty field, a non-ticket owner, a count that is not a
 * positive integer, a glob or a duplicate.
 */
export function assertWellFormed(list: readonly Exemption[], label: string): void {
  const seen = new Set<string>();
  for (const entry of list) {
    const fields = [entry.file, entry.token, entry.ticket, entry.note];
    if (fields.some((field) => typeof field !== "string" || field.trim() === "")) {
      throw new Error(`${label}: an entry has an empty field (${entry.file || "no file"})`);
    }
    if (!TICKET.test(entry.ticket)) {
      throw new Error(`${label}: '${entry.ticket}' is not a ticket (#<digits>) for ${entry.file}`);
    }
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      throw new Error(
        `${label}: count ${String(entry.count)} is not a positive integer for ${entry.file} ${entry.token}`,
      );
    }
    if (entry.file.includes("*") || entry.token.includes("*")) {
      throw new Error(`${label}: a glob is not allowed in ${entry.file} ${entry.token}`);
    }
    const key = keyOf(entry.file, entry.token);
    if (seen.has(key)) throw new Error(`${label}: ${entry.file} ${entry.token} is listed twice`);
    seen.add(key);
  }
}

assertWellFormed(INTERIM_EXEMPTIONS, "INTERIM_EXEMPTIONS");

export function keyOf(file: string, token: string): string {
  return JSON.stringify([file, token]);
}

/**
 * The result of the scan's raw hits against the exemptions (spec 0318 R3 and R5): the findings that no exemption hides,
 * the exemptions that match no token, and the exemptions whose token occurs a count of times other than `count`.
 */
export function resolveFindings(
  raw: readonly (Finding & { readonly column: number })[],
  exemptions: readonly Exemption[],
): CheckResult {
  // One occurrence is one (line, column, token): a token matched by two rules at one place is one hit,
  // the first rule of the scan (the path rule before the import rule) is kept.
  const unique = new Map<string, Finding & { readonly column: number }>();
  for (const finding of raw) {
    const key = JSON.stringify([finding.path, finding.line, finding.column, finding.token]);
    if (!unique.has(key)) unique.set(key, finding);
  }
  const hits = [...unique.values()];
  const occurrences = new Map<string, number>();
  for (const hit of hits) {
    if (hit.rule === "unreadable") continue;
    const key = keyOf(hit.path, hit.token);
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  const exempt = new Set(exemptions.map((entry) => keyOf(entry.file, entry.token)));
  const findings = hits
    .filter((hit) => hit.rule === "unreadable" || !exempt.has(keyOf(hit.path, hit.token)))
    .sort((a, b) => compareFindings(a, b) || a.column - b.column || byteCompare(a.token, b.token))
    .map(({ column: _column, ...finding }) => finding);
  const staleExemptions = exemptions
    .filter((entry) => !occurrences.has(keyOf(entry.file, entry.token)))
    .sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  const countMismatches: CountMismatch[] = [];
  for (const entry of exemptions) {
    const actual = occurrences.get(keyOf(entry.file, entry.token));
    if (actual === undefined || actual === entry.count) continue;
    countMismatches.push({
      file: entry.file,
      token: entry.token,
      ticket: entry.ticket,
      expected: entry.count,
      actual,
    });
  }
  countMismatches.sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  return { findings, staleExemptions: [...staleExemptions], countMismatches };
}
