// self-contained-exemptions.ts — the interim exemptions of the self-contained check (spec 0318 R3 and R5; spec 0310
// delta-03 R20). The list is concatenated from three modules, in this order, so its entries keep the order of the
// single list they came from: self-contained-exemptions-sources.ts, self-contained-exemptions-dist.ts and
// self-contained-exemptions-user-validate.ts. The first entries name artifacts/core/rules/60-memory.md and
// 60-tools.md, whose stubs spec 0318 R10 governs. The list is checked when this module loads (assertWellFormed):
// a malformed entry stops the import.

import type { Exemption } from "./self-contained-types.ts";
import { SOURCE_EXEMPTIONS } from "./self-contained-exemptions-sources.ts";
import { DIST_EXEMPTIONS } from "./self-contained-exemptions-dist.ts";
import { USER_VALIDATE_EXEMPTIONS } from "./self-contained-exemptions-user-validate.ts";

/**
 * Exemptions of the build, each for one exact (archive path, token) pair. Every entry names the owner
 * ticket whose diff removes it, in the same diff that gives the instruction its launcher form; the check
 * fails on a stale entry, so a removal cannot be forgotten. No glob is allowed.
 */
export const INTERIM_EXEMPTIONS: readonly Exemption[] = [
  ...SOURCE_EXEMPTIONS,
  ...DIST_EXEMPTIONS,
  ...USER_VALIDATE_EXEMPTIONS,
];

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
