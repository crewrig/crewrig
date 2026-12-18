// replay-gaps.ts — the R14 acceptance proof (spec 0325 R14), committed as docs/test-selection/r14-proof.txt by
// scripts/test-select-replay.ts --write. For each capability the branch repairs, each path the branch added to the
// pull-request paths of origin/main is matched by a file of the closure of one of the capability's entries, and the proof
// gives that entry and the shortest import chain to the file: over the strict graph (no wildcard literal edge) when a
// chain exists there, else over the full graph, labelled. The remaining gaps are #2431's, not this proof's. Pure: the
// graphs and the capability facts go in, the text comes out.

import { globToRegExp } from "../glob-engine.ts";
import type { Graph } from "./graph.ts";
import { chainTo } from "./replay-graph.ts";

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
  /** The pull-request `paths:` of origin/main. */
  former: readonly string[];
}

/** The proof text for the given capabilities; both graphs carry the current branch's `loads` edges. */
export function r14Proof(
  graphs: { strict: Graph; all: Graph },
  caps: readonly CapFacts[],
  head: string,
  formerRev: string,
): string {
  const body: string[] = [];
  let added = 0;
  let missing = 0;
  for (const c of caps) {
    const addedPaths = c.paths.filter((p) => !c.former.includes(p));
    added += addedPaths.length;
    body.push(
      `## ${c.id}`,
      `entries: ${c.entries.length}, paths: ${c.paths.length} (origin/main: ${c.former.length}), added: ${addedPaths.length}`,
    );
    if (addedPaths.length === 0) body.push("added paths: none");
    for (const p of addedPaths) {
      const proof = proofOf(c, p, graphs);
      if (proof === undefined) missing += 1;
      body.push(`- ${p}: ${proof ?? "MISSING: no file of any entry's closure matches it"}`);
    }
    body.push("");
  }
  return [
    "# R14 acceptance proof (spec 0325 R14), written by scripts/test-select-replay.ts --write.",
    `# Current branch: ${head}. Former paths: the pull-request paths of origin/main (${formerRev}).`,
    `# Added paths: ${added}; proved: ${added - missing}; missing: ${missing}.`,
    "# A path is proved when a file it matches is in the closure of one of its capability's entries. The chain is the",
    "# shortest import chain from that entry, over the strict graph (no wildcard literal edge) when it exists there.",
    "",
    ...body,
  ].join("\n");
}

/** The first entry whose closure holds a file the path matches, with the chain to it; undefined when none does. */
function proofOf(
  c: CapFacts,
  glob: string,
  graphs: { strict: Graph; all: Graph },
): string | undefined {
  const re = globToRegExp(glob);
  const passes = [
    ["strict", graphs.strict],
    ["through a wildcard literal edge", graphs.all],
  ] as const;
  for (const [label, graph] of passes) {
    for (const entry of c.entries) {
      const hit = [...graph.closure(entry)].filter((f) => re.test(f)).sort()[0];
      if (hit === undefined) continue;
      const chain = chainTo((f) => graph.facts(f), entry, hit);
      if (chain === undefined) continue;
      return `${hit} in the closure of ${entry} (${label}): ${chain.join(" -> ")}`;
    }
  }
  return undefined;
}
