// gap-chain.ts — the provenance of a code-edge glob (#2431): the entry and the shortest import chain from it to a gap file
// of the glob. Class A and class B share it, so the two are read the same way. Pure.

import type { CollapsedGlob } from "./gap-collapse.ts";

/** The entry and the shortest import chain from it to a closure file (gap-classes.ts closureOfEntries), or undefined. */
export type Chain = (file: string) => { entry: string; chain: string[] } | undefined;

/** The provenance of a code-edge glob: its representative gap file, the entry and the shortest chain to it. */
export function codeEdgeNote(g: CollapsedGlob, chain: Chain): string {
  const rep = g.gapFiles[0] as string;
  const via = chain(rep);
  if (via === undefined) throw new Error(`gap file ${rep} has no chain from its entries`);
  return `code edge: entry ${via.entry}, chain ${via.chain.join(" -> ")}`;
}
