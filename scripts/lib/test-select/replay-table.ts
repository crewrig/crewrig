// replay-table.ts — the Markdown table of the R11(b) replay (spec 0325): one row per failing step, with its spec outcome,
// its evidence, and the strict diagnostic last; and the counts of both columns.

import {
  OUTCOMES,
  short,
  type Base,
  type ReplayRow,
  type StrictVerdict,
  type Verdict,
} from "./replay.ts";

/** One failing row of the table, after its base and its verdicts. */
export interface RowResult {
  row: ReplayRow;
  base: Base;
  capability: string;
  verdict: Verdict;
  strict: StrictVerdict;
}

const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** The Markdown table of the failing rows: run, event, head, base, main tip, capability, outcome, evidence, strict. */
export function renderTable(results: readonly RowResult[]): string {
  const head =
    "| Run | Event | Head | Base | Main tip | Capability | Outcome | Reason and evidence | Strict |";
  const rule = "| --- | --- | --- | --- | --- | --- | --- | --- | --- |";
  const body = results.map((r) => {
    const event =
      r.row.pr === undefined ? "push" : `pull_request #${r.row.pr} into ${r.row.baseRef}`;
    const main = r.base.mainTip === undefined ? "-" : short(r.base.mainTip);
    const strict =
      r.strict.evidence === "" ? r.strict.outcome : `${r.strict.outcome}: ${r.strict.evidence}`;
    return `| ${r.row.run} | ${event} | ${short(r.row.head)} | ${short(r.base.base)} | ${main} | ${cell(r.capability)} | ${r.verdict.outcome} | ${cell(r.verdict.evidence)} | ${cell(strict)} |`;
  });
  return [head, rule, ...body].join("\n");
}

/** The count of each spec outcome, the unclassified rows last. */
export function countOutcomes(results: readonly RowResult[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of [...OUTCOMES, "unclassified"]) out.set(o, 0);
  for (const r of results) out.set(r.verdict.outcome, (out.get(r.verdict.outcome) ?? 0) + 1);
  return out;
}

/** The count of each strict outcome: selected, fixed by declaration, miss. */
export function countStrict(results: readonly RowResult[]): Map<string, number> {
  const out = new Map<string, number>([
    ["selected", 0],
    ["fixed by declaration", 0],
    ["miss", 0],
  ]);
  for (const r of results) out.set(r.strict.outcome, (out.get(r.strict.outcome) ?? 0) + 1);
  return out;
}

/** A count map as `outcome n, outcome n`, in its key order. */
export function tally(counts: ReadonlyMap<string, number>): string {
  return [...counts].map(([k, n]) => `${k} ${n}`).join(", ");
}
