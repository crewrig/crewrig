// gap-digest.ts — the fingerprint of the glob gap inputs (#2431, PR 1). Pure: a JSON-serialisable value goes in, a short
// hash comes out. gap-globs.ts fingerprints each capability's closure, declarations and paths with it; the proof records
// the fingerprint, and a record whose fingerprint still holds stands (gap-record.ts).

import { createHash } from "node:crypto";

/** The first 16 hex digits of the SHA-256 of the value's JSON text. Object keys keep their insertion order. */
export function digestOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}
