// saturation.ts — the saturation bound of the test-selection graph (spec 0325 R20, the standing form of R18 (a)).
//
// The code files are the tracked JS, TS, shell and Python files under scripts/, hooks/ and artifacts/** (codeFiles).
// The entry closure of a capability entry is the code files a graph reaches from it, in breadth-first order (codeReach).
// A closure above half of the code files is saturated: a change to any file it reaches selects most of the repository in
// the shadow, so it cannot carry authority (R18). saturationFindings names the capability, its largest entry, the count
// and the first file of the breadth-first order whose addition crosses the half. It is skipped when the tree has no
// Taskfile.yml or no capability reference (the self-test fixtures have neither), and it grants nothing (R17 holds).
// A Taskfile that cannot be loaded is a finding: an unmeasured bound must not pass.

import fs from "node:fs";
import path from "node:path";

import { loadTaskfileTree } from "../taskfile-tree.ts";
import { entriesOf } from "./entries.ts";
import type { Graph } from "./graph.ts";
import { inSourceTree } from "./resolve.ts";

const CODE_FILE = /\.(?:ts|mts|cts|js|mjs|cjs|sh|py)$/;

/** The first line of an error message. */
const firstLine = (e: unknown): string => String((e as Error).message ?? e).split("\n")[0] ?? "";

/** The code files of a tracked list: the JS, TS, shell and Python files under scripts/, hooks/ and artifacts/** (R20). */
export function codeFiles(tracked: readonly string[]): string[] {
  return tracked.filter((f) => inSourceTree(f) && CODE_FILE.test(f));
}

/** The code files one entry reaches, in breadth-first order from the entry (the entry first when it is code). */
export function codeReach(graph: Graph, entry: string, code: ReadonlySet<string>): string[] {
  const seen = new Set<string>([entry]);
  const order: string[] = [entry];
  for (let i = 0; i < order.length; i++) {
    for (const g of graph.facts(order[i] as string).edges) {
      if (!seen.has(g)) {
        seen.add(g);
        order.push(g);
      }
    }
  }
  return order.filter((f) => code.has(f));
}

/**
 * The R20 findings of a tree. `caps` are the capabilities of the reference, each with the repository file that holds it;
 * undefined when the tree has no reference. Each capability whose largest entry closure is above half of the code files
 * gives one finding, at its reference file.
 */
export function saturationFindings(input: {
  repo: string;
  tracked: readonly string[];
  graph: Graph;
  caps: readonly { id: string; file: string }[] | undefined;
}): string[] {
  const { repo, tracked, graph, caps } = input;
  if (caps === undefined || !fs.existsSync(path.join(repo, "Taskfile.yml"))) return [];
  let tree: ReturnType<typeof loadTaskfileTree>;
  try {
    tree = loadTaskfileTree(repo);
  } catch (e) {
    return [`Taskfile.yml:1: saturation-unmeasured: ${firstLine(e)}`];
  }
  const code = new Set(codeFiles(tracked));
  const of = code.size;
  const out: string[] = [];
  for (const cap of caps) {
    let best: { entry: string; reach: string[] } | undefined;
    for (const entry of entriesOf(tree, cap.id, tracked)) {
      const reach = codeReach(graph, entry, code);
      if (best === undefined || reach.length > best.reach.length) best = { entry, reach };
    }
    if (best === undefined || 2 * best.reach.length <= of) continue;
    const pct = ((100 * best.reach.length) / of).toFixed(1);
    // The first file whose addition makes the count exceed half: the one at index floor(of / 2).
    const first = best.reach[Math.floor(of / 2)];
    out.push(
      `${cap.file}:1: saturated-closure: ${cap.id} ${best.entry} reaches ${best.reach.length} of ${of} (${pct} %), first past the half: ${first}`,
    );
  }
  return out;
}
