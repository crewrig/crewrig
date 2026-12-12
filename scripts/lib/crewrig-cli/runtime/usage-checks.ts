// usage-checks.ts — the value checks of the `usage` family's options and positional arguments (spec 0319 R2). Each returns
// the problem with a value, or undefined when the value is accepted, and args.ts calls it before any module runs. They
// import nothing, so the table that uses them (usage-table.ts) has no cycle with the family table (families.ts).

/** `<YYYY-MM>` as the usage text states it (scripts/usage-prune.ts). */
export function checkPeriod(value: string): string | undefined {
  return /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)
    ? undefined
    : "<YYYY-MM> must be a month, as 2026-12.";
}

/** `--asset <kind>:<ref>`: a kind and a reference separated by a colon (the usage text of the usage family). */
export function checkAsset(value: string): string | undefined {
  const colon = value.indexOf(":");
  return colon > 0 && colon < value.length - 1 ? undefined : "--asset must be <kind>:<ref>.";
}

/** `--out <path>` and the like: a non-empty path. */
export function checkNonEmptyPath(value: string): string | undefined {
  return value === "" ? "--out needs a path, and the path is empty." : undefined;
}

/**
 * `--sha <commit>`: a 40-hex lower-case commit SHA, the one rule of scripts/lib/usage-price/pricelist.js (blobPathFor).
 * The value is joined into a URL path and a file name there, so a value that is not one is refused here, before any
 * module runs. The message does not echo the value.
 */
export function checkCommitSha(value: string): string | undefined {
  return /^[0-9a-f]{40}$/.test(value) ? undefined : "--sha must be a 40-hex commit SHA.";
}
