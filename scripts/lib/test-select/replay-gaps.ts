// replay-gaps.ts — the committed gap listing of the four R14 capabilities (spec 0325 R14): for each capability, the
// `paths:` globs the branch added to the former ones, each with the closure files it matches (so the added path is in
// the closure of an entry and was absent from the former `paths:`), and the closure files that no current path matches
// (the gaps that remain, owned by #2431). Pure: the graph and the path facts go in, the text comes out.

import { globToRegExp } from "../glob-engine.ts";
import { gapListing } from "./gaps.ts";
import { closureOf, type Graph } from "./graph.ts";

/** The capabilities whose `paths:` R14 repairs. */
export const R14_CAPS: readonly string[] = [
  "mempalace",
  "e2e",
  "extension-builders-ts",
  "skill-scripts-ts",
];

export interface CapFacts {
  id: string;
  /** The entries of `task ci:<id>` (entries.ts). */
  entries: readonly string[];
  /** The pull-request `paths:` of the current branch. */
  paths: readonly string[];
  /** The pull-request `paths:` of the former tree (the merge base with main). */
  former: readonly string[];
}

/** The listing text for the given capabilities; `head` and `formerRev` label the two trees it compares. */
export function gapReport(
  graph: Graph,
  caps: readonly CapFacts[],
  head: string,
  formerRev: string,
): string {
  const lines = [
    "# R14 glob repairs and the closure gaps that remain (spec 0325 R14, the committed gap listing).",
    `# Current branch: ${head}. Former paths: the merge base with origin/main, ${formerRev}.`,
    "# A closure file is a file its entries reach (graph.ts); a gap is a closure file no pull-request path matches.",
    "",
  ];
  const remaining = gapListing(
    graph,
    caps.map((c) => ({ id: c.id, entries: c.entries, paths: c.paths })),
  );
  for (const c of caps) {
    const closure = closureOf(graph, c.entries);
    const addedPaths = c.paths.filter((p) => !c.former.includes(p));
    const removedPaths = c.former.filter((p) => !c.paths.includes(p));
    lines.push(`## ${c.id}`);
    lines.push(
      `entries: ${c.entries.length}, closure: ${closure.size} files, paths: ${c.paths.length} (former ${c.former.length})`,
    );
    if (addedPaths.length === 0) lines.push("added paths: none");
    for (const p of addedPaths) {
      const re = globToRegExp(p);
      const hits = [...closure].filter((f) => re.test(f)).sort();
      const e =
        hits.length === 0
          ? "matches no closure file"
          : `matches ${hits.length} closure files, e.g. ${hits[0]}`;
      lines.push(`added path ${p}: ${e}`);
    }
    if (removedPaths.length > 0) lines.push(`removed paths: ${removedPaths.join(", ")}`);
    const gaps = remaining[c.id] ?? [];
    lines.push(`remaining gaps: ${gaps.length}`);
    for (const g of gaps) lines.push(`  ${g}`);
    lines.push("");
  }
  return lines.join("\n");
}
