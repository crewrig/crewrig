// gap-record.ts — the record of the glob gap plan (#2431, PR 1): the committed proof read back, and the decisions it holds.
// A capability's recorded decisions (its A, R, W, H, T and C paths, its class and its pending globs) stand while its
// fingerprint holds (gap-globs.ts `digest`): a tracked file that the closure does not reach changes no fingerprint, so it
// changes no decision. A closure, declaration or path change re-plans that capability (its unit) only.

import type { AddedGlob, CapPlan, GapPlan, PendingGlob } from "./gap-globs.ts";

/** One capability section of the proof, as written by renderProof (gap-render.ts). */
export interface RecordedCap {
  id: string;
  digest: string;
  /** The paths the capability had without the recorded globs (N), and with them (M). */
  paths: number;
  total: number;
  gaps: number;
  lossless: number;
  cls: CapPlan["cls"];
  pending: PendingGlob[];
  added: AddedGlob[];
}

const SECTION_RE = /^## (\S+)$/;
const HEAD_RE =
  /^closure (\S+); paths (\d+) -> (\d+); gap files (\d+); lossless (\d+); class (A|B|none)$/;
const ADD_RE = /^([ARWHSTC]) (.+?) \| (.*)$/;
const PENDING_SECTION_RE = /^### (\S+)$/;
const PENDING_COUNT_RE = /^pending (\d+) lines$/;
const PENDING_RE = /^(.+) \| gap files (\d+)$/;

/**
 * The capability sections of a proof text, by id. Throws on a line the proof does not hold, or on a pending count that
 * does not match its lines: a record that cannot be read is an error, not an empty record.
 */
export function parseProof(text: string): Map<string, RecordedCap> {
  const out = new Map<string, RecordedCap>();
  const counts = new Map<string, number>();
  let pendingId: string | undefined;
  let inPending = false;
  let cur: RecordedCap | undefined;
  let pendingCap: RecordedCap | undefined;
  for (const [i, line] of text.split("\n").entries()) {
    const at = `line ${i + 1}`;
    if (line === "" || line.startsWith("# ")) continue;
    if (line.startsWith("## Pending class B")) {
      inPending = true;
      cur = undefined;
      continue;
    }
    if (line.startsWith("## Dropped")) break;
    if (!inPending) {
      const sec = SECTION_RE.exec(line);
      if (sec !== null) {
        pendingId = sec[1];
        cur = undefined;
        continue;
      }
      const head = HEAD_RE.exec(line);
      if (head !== null) {
        if (pendingId === undefined || out.has(pendingId))
          throw new Error(`proof ${at}: a closure line outside a capability section`);
        cur = {
          id: pendingId,
          digest: head[1] as string,
          paths: Number(head[2]),
          total: Number(head[3]),
          gaps: Number(head[4]),
          lossless: Number(head[5]),
          cls: head[6] as CapPlan["cls"],
          pending: [],
          added: [],
        };
        out.set(pendingId, cur);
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
    const sec = PENDING_SECTION_RE.exec(line);
    if (sec !== null) {
      pendingCap = out.get(sec[1] as string);
      if (pendingCap === undefined)
        throw new Error(`proof ${at}: pending section of ${sec[1]} has no capability`);
      continue;
    }
    const count = PENDING_COUNT_RE.exec(line);
    if (count !== null && pendingCap !== undefined) {
      counts.set(pendingCap.id, Number(count[1]));
      continue;
    }
    const pend = PENDING_RE.exec(line);
    if (pend !== null && pendingCap !== undefined) {
      pendingCap.pending.push({ glob: pend[1] as string, gapFiles: Number(pend[2]) });
      continue;
    }
    throw new Error(`proof ${at}: not a pending record line: ${line.slice(0, 80)}`);
  }
  for (const [id, n] of counts) {
    const got = out.get(id)?.pending.length;
    if (got !== n)
      throw new Error(`proof: ${id} lists ${got} pending globs, its section says ${n}`);
  }
  return out;
}

/**
 * The plan with the recorded decisions of every capability whose fingerprint still holds: the class, the lossless size,
 * the pending globs and the added paths come from the record; the gaps and the fingerprint come from the plan.
 */
export function freezeDecisions(plan: GapPlan, record: ReadonlyMap<string, RecordedCap>): GapPlan {
  return {
    dropped: plan.dropped,
    caps: plan.caps.map((c): CapPlan => {
      const r = record.get(c.id);
      if (r === undefined || r.digest !== c.digest || r.paths !== c.paths) return c;
      return { ...c, cls: r.cls, lossless: r.lossless, pending: r.pending, added: r.added };
    }),
  };
}
