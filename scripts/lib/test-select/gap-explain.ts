// gap-explain.ts — the text of `test-select-replay.ts --gap-globs --explain [<capability>]` (spec 0325 R21 (d)). Pure: the
// plan and the pull-request paths of each capability, in file order, go in; the text comes out. Each path prints its class
// and its provenance, read from the full plan, and each wildcard value the closure drops prints with its reason. The figures
// are computed on demand; no tracked file holds them.

import type { GapPlan } from "./gap-globs.ts";
import type { PathItem } from "./gap-paths.ts";

/** The explanation of the capabilities in `lists` (id to its pull-request items in file order), or of `only` alone. */
export function explainText(
  plan: GapPlan,
  lists: ReadonlyMap<string, readonly PathItem[]>,
  only?: string,
): string {
  const out: string[] = [];
  for (const [id, items] of lists) {
    if (only !== undefined && id !== only) continue;
    const cp = plan.caps.find((c) => c.id === id);
    const generated = items.filter((i) => i.marked).length;
    out.push(
      `## ${id}: ${items.length} paths, ${generated} generated (# gap), ${items.length - generated} hand; class ${cp?.cls ?? "none"}`,
    );
    for (const it of items) {
      if (!it.marked) {
        out.push(`hand ${it.glob}`);
        continue;
      }
      const added = cp?.added.find((a) => a.glob === it.glob);
      out.push(
        added !== undefined
          ? `${added.cls} ${it.glob} | ${added.provenance}`
          : `generated ${it.glob} | not in the full plan: --write --replan removes it`,
      );
    }
    for (const d of cp?.dropped ?? [])
      out.push(`dropped ${d.source} | ${d.value} | ${d.reason} | sites ${d.count}`);
    out.push("");
  }
  return out.join("\n");
}
