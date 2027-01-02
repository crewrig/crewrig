// shapes.ts — the shapes of the lock's values that reach a path or a tool argument (spec 0334 R6, R7). A version is a strict semantic version
// (the repository's SEMVER); a tag and an asset are one path segment that does not begin with a dash; a digest is 64 lower-case hexadecimal
// characters. The lock's own rule (spec 0332 R5) makes the tag and the asset follow the name and the version; these shapes hold whatever the
// lock says, so that an unchecked value never becomes a path or an argument of a forge tool.

import type { JsonValue } from "../../../extension/types.ts";
import { SEMVER } from "../../author/metadata.ts";
import { LOCK_FILE } from "../../author/extensions/model.ts";

/** One path segment: a letter or a digit first, then letters, digits, dots, dashes and underscores (so no slash, no `..`, no leading dash). */
export const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A SHA-256 digest: 64 lower-case hexadecimal characters. */
export const DIGEST = /^[0-9a-f]{64}$/;

function textOf(entry: JsonValue, key: string): string | undefined {
  if (!(entry instanceof Map)) return undefined;
  const value = entry.get(key);
  return typeof value === "string" ? value : undefined;
}

/**
 * The faults of the version, tag and asset of one locked entry, in their shapes. An entry that lacks a member is reported by the lock's own
 * reader, so only a present value is judged here.
 */
export function lockedShapeFaults(name: string, entry: JsonValue): string[] {
  const faults: string[] = [];
  const version = textOf(entry, "version");
  if (version !== undefined && !SEMVER.test(version)) {
    faults.push(
      `${LOCK_FILE}: ${name}: version ${JSON.stringify(version)} is not a semantic version MAJOR.MINOR.PATCH`,
    );
  }
  for (const member of ["tag", "asset"] as const) {
    const value = textOf(entry, member);
    if (value !== undefined && !SAFE_SEGMENT.test(value)) {
      faults.push(
        `${LOCK_FILE}: ${name}: ${member} ${JSON.stringify(value)} is not one path segment of letters, digits, dots, dashes and underscores that begins with a letter or a digit`,
      );
    }
  }
  return faults;
}
