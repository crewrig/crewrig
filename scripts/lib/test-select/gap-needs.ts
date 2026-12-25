// gap-needs.ts — what the paths of a capability must cover, and which generated path serves a need (spec 0325 R21 (b)).
// Pure. A need is a tracked file (a closure file, a file of a declared read, of a class W literal, of a scan, of an input
// of a check, of an own test or of an R17 companion) or a literal glob the unit names (a check input, a scan, an own test
// or a companion). The needs do not depend on the hand-declared paths, except the R17 companions, which follow the root
// Taskfile when the list names it. A generated path serves when it names a need literally or matches a needed file.

import { globToRegExp } from "../glob-engine.ts";

/** The needs of one unit: the tracked files it reads or runs, and the literal globs it names. */
export interface Needs {
  files: ReadonlySet<string>;
  globs: ReadonlySet<string>;
}

/** The needs of no unit. */
export const NO_NEEDS: Needs = { files: new Set(), globs: new Set() };

/** A glob with no pattern character: it names one path. */
export const isLiteral = (glob: string): boolean => !/[*?[{]/.test(glob);

/** The tracked files a glob matches. */
export function matchesOf(glob: string, listed: readonly string[]): string[] {
  const re = globToRegExp(glob);
  return listed.filter((f) => re.test(f));
}

/**
 * True when a generated path serves a need: it is a literal need of the unit, or it matches a needed file. A literal path
 * with no pattern is answered by the file set alone.
 */
export function servesNeed(glob: string, needs: Needs): boolean {
  if (needs.globs.has(glob)) return true;
  if (isLiteral(glob)) return needs.files.has(glob);
  const re = globToRegExp(glob);
  for (const f of needs.files) if (re.test(f)) return true;
  return false;
}

/**
 * True when `glob` is covered by `paths` by file: every tracked file it matches is matched by the paths, and it matches
 * at least one. A glob with no match is not covered by file.
 */
export function coveredByFiles(
  glob: string,
  listed: readonly string[],
  matched: ReadonlySet<string>,
): boolean {
  const hits = matchesOf(glob, listed);
  return hits.length > 0 && hits.every((f) => matched.has(f));
}

/** The needs of a unit (the union of its members'): the files, and the literal globs. */
export function unionNeeds(list: readonly Needs[]): Needs {
  const files = new Set<string>();
  const globs = new Set<string>();
  for (const n of list) {
    for (const f of n.files) files.add(f);
    for (const g of n.globs) globs.add(g);
  }
  return { files, globs };
}
