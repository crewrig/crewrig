// gaps.ts — the closure files a capability's `paths:` does not match (spec 0325 R14, the evidence of R11).
// Pure: the closure and the globs go in. A capability with no pull-request `paths:` has no glob decision to
// compare, so it has no gaps.

import { globToRegExp } from "../glob-engine.ts";

/** The files of `closure` that none of the `paths` globs matches, sorted. */
export function gapsOf(closure: Iterable<string>, paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const res = paths.map((g) => globToRegExp(g));
  return [...closure].filter((f) => !res.some((re) => re.test(f))).sort();
}
