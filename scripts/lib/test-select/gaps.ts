// gaps.ts — the closure files a capability's `paths:` does not match (spec 0325 R14, the evidence of R11).
// gapsOf is pure: the closure and the globs go in. A capability with no pull-request `paths:` has no glob
// decision to compare, so it has no gaps. The shadow block carries only the count of each capability's gaps
// (worker.ts); gapListing is the full listing, for the replay script of step 10.

import { globToRegExp } from "../glob-engine.ts";
import { closureOf, type Graph } from "./graph.ts";

/** The files of `closure` that none of the `paths` globs matches, sorted. */
export function gapsOf(closure: Iterable<string>, paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const res = paths.map((g) => globToRegExp(g));
  return [...closure].filter((f) => !res.some((re) => re.test(f))).sort();
}

/** What the gap listing reads of a capability: its id, its entries and its pull-request `paths:` globs. */
export interface GapCap {
  id: string;
  entries: readonly string[];
  paths: readonly string[];
}

/** The full gap listing of every capability, keyed by id: the closure files its `paths:` miss, sorted. */
export function gapListing(graph: Graph, caps: readonly GapCap[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of caps) out[c.id] = gapsOf(closureOf(graph, c.entries), c.paths);
  return out;
}
