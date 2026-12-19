// gap-record.ts — the record of the glob gap plan (#2431): the committed proof read back, and the decisions it holds.
// A capability's recorded decisions (its class, and its added paths: A or B, R, W, H, S, T and C) stand while its fingerprint
// holds (gap-globs.ts `digest`): a tracked file that the closure does not reach changes no fingerprint, so it changes no
// decision. A closure, declaration or path change re-plans that capability (its unit) only. The record holds no count of
// tracked files and no line number, so a decision is read back as it was written.

import type { AddedGlob, CapPlan, GapPlan } from "./gap-globs.ts";

/** One capability section of the proof, as written by renderProof (gap-render.ts). */
export interface RecordedCap {
  id: string;
  digest: string;
  /** The paths the capability had without the recorded globs (N), and with them (M). */
  paths: number;
  total: number;
  cls: CapPlan["cls"];
  added: AddedGlob[];
}

const SECTION_RE = /^## (\S+)$/;
const HEAD_RE = /^closure (\S+); paths (\d+) -> (\d+); class (A|B|none)$/;
const ADD_RE = /^([ABRWHSTC]) (.+?) \| (.*)$/;

/**
 * The capability sections of a proof text, by id. Throws on a line the proof does not hold: a record that cannot be read
 * is an error, not an empty record.
 */
export function parseProof(text: string): Map<string, RecordedCap> {
  const out = new Map<string, RecordedCap>();
  let sectionId: string | undefined;
  let cur: RecordedCap | undefined;
  for (const [i, line] of text.split("\n").entries()) {
    const at = `line ${i + 1}`;
    if (line === "" || line.startsWith("# ")) continue;
    if (line.startsWith("## Dropped")) break;
    const sec = SECTION_RE.exec(line);
    if (sec !== null) {
      sectionId = sec[1];
      cur = undefined;
      continue;
    }
    const head = HEAD_RE.exec(line);
    if (head !== null) {
      if (sectionId === undefined || out.has(sectionId))
        throw new Error(`proof ${at}: a closure line outside a capability section`);
      cur = {
        id: sectionId,
        digest: head[1] as string,
        paths: Number(head[2]),
        total: Number(head[3]),
        cls: head[4] as CapPlan["cls"],
        added: [],
      };
      out.set(sectionId, cur);
      continue;
    }
    const add = ADD_RE.exec(line);
    if (add !== null && cur !== undefined) {
      cur.added.push({
        cls: add[1] as AddedGlob["cls"],
        glob: add[2] as string,
        provenance: add[3] as string,
      });
      continue;
    }
    throw new Error(`proof ${at}: not a record line: ${line.slice(0, 80)}`);
  }
  return out;
}

/**
 * The plan with the recorded decisions of every capability whose fingerprint still holds: the class and the added paths
 * come from the record; the gaps and the fingerprint come from the plan.
 */
export function freezeDecisions(plan: GapPlan, record: ReadonlyMap<string, RecordedCap>): GapPlan {
  // The wildcard reads are never frozen: they follow the reads, which are part of every fingerprint, and the tracked files.
  return {
    dropped: plan.dropped,
    wildcardReads: plan.wildcardReads,
    caps: plan.caps.map((c): CapPlan => {
      const r = record.get(c.id);
      if (r === undefined || r.digest !== c.digest || r.paths !== c.paths) return c;
      return { ...c, cls: r.cls, added: r.added };
    }),
  };
}
