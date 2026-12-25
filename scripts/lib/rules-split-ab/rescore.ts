// rescore.ts — offline re-score of existing run directories (spec 0308 ADDED 5). Reads
// `runs/s<N>-<arm><idx>-try<k>.transcript.jsonl` and its `.calls.jsonl`, scores the last valid try of each
// cell with the current criteria and compares with the status recorded in `ledger.json`. No model call.
// A try answered from outside the Sonnet family is refused, not scored (#2614), unless the ledger shows an
// explicit `--model` run.

import fs from "node:fs";
import path from "node:path";

import type { RunRecord } from "./compare.ts";
import { scoreRun } from "./criteria.ts";
import type { RunScore, Status } from "./criteria.ts";
import { familyRefusal, joinModels, sonnetFamily } from "../skill-evals/model.ts";
import { MODEL_ALIAS } from "../skill-evals/settings.ts";
import { parseTranscript } from "./transcript.ts";

export interface Counts {
  pass: number;
  fail: number;
  invalid: number;
}
export interface Flip {
  tag: string;
  before: Status;
  after: Status;
}
export interface TryResult {
  tag: string;
  attempt: number;
  status: Status;
  note: string;
  /** #2614: answered from outside the Sonnet family, so not scored (status invalid). */
  refused?: boolean;
}
export interface SourceResult {
  dir: string;
  arms: Record<"A" | "B", Counts>;
  /** Every attempt (try1, try2) of every run, re-scored; `firstAttempts` counts only try1. */
  tries: TryResult[];
  firstAttempts: Record<"A" | "B", Counts>;
  flips: Flip[];
  /** Runs without a recorded status in the ledger. */
  unrecorded: number;
  /** #2614: whether the Sonnet family check applied; off for a run made with an explicit `--model`. */
  familyChecked: boolean;
}
export interface RescoreResult {
  scenario: number;
  sources: SourceResult[];
  total: number;
}

const FILE = /^s(\d+)-([AB])(\d+)-try(\d+)\.transcript\.jsonl$/;

function scoreFile(runsDir: string, file: string, scenario: number): RunScore {
  const calls = path.join(runsDir, file.replace(".transcript.", ".calls."));
  return scoreRun(scenario, {
    transcript: fs.readFileSync(path.join(runsDir, file), "utf8"),
    callLog: fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : null,
  });
}

/** The distinct ids that answered a transcript, and the alias family refusal of them when there is one (#2614). */
function answeredBy(
  runsDir: string,
  file: string,
): { models: string[]; refusal: string | undefined } {
  const models = parseTranscript(fs.readFileSync(path.join(runsDir, file), "utf8")).models;
  return { models, refusal: familyRefusal(MODEL_ALIAS, models) };
}

interface LedgerRecord {
  scenario: number;
  arm: string;
  runIndex: number;
  status: Status;
  refused?: boolean;
  attempts?: Array<{ model?: string | null; refused?: boolean }>;
}

function readLedger(dir: string): LedgerRecord[] {
  const file = path.join(dir, "ledger.json");
  if (!fs.existsSync(file)) return [];
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { records: LedgerRecord[] }).records;
}

/**
 * #2614: a run made with an explicit `--model` is not family-checked by the executor, so its re-score is
 * not either. The ledger tells such a run apart: under the alias a completed attempt never names an id
 * outside the Sonnet family (that call is refused: its attempt is marked `refused`, and a rerun that completed
 * the cell keeps it). Refused attempts are therefore left out. A ledger without such ids, or none, is checked
 * as an alias run.
 */
function explicitModelRun(records: LedgerRecord[]): boolean {
  return records.some(
    (r) =>
      r.refused !== true &&
      (r.attempts ?? []).some(
        (a) =>
          a.refused !== true &&
          (a.model ?? "").split(", ").some((id) => id !== "" && !sonnetFamily(id)),
      ),
  );
}

/**
 * Arm A records seeded from the FIRST attempt of each arm A run of an earlier directory, re-scored
 * with the current criteria (spec 0308, as amended). They keep their run index, carry `seeded` so their
 * paid cost is not charged again, and an `invalid` first attempt is dropped by the runner (rerun).
 */
export function seedArmA(dir: string, scenario: number): RunRecord[] {
  const runsDir = path.join(dir, "runs");
  if (!fs.existsSync(runsDir)) throw new Error(`no runs directory in ${dir}`);
  const out: RunRecord[] = [];
  for (const f of fs.readdirSync(runsDir)) {
    const m = FILE.exec(f);
    if (!m || Number(m[1]) !== scenario || m[2] !== "A" || Number(m[4]) !== 1) continue;
    // #2614: an answer from outside the Sonnet family is a refused paid call, never a seed
    const answered = answeredBy(runsDir, f);
    if (answered.refusal !== undefined) continue;
    const sc = scoreFile(runsDir, f, scenario);
    out.push({
      scenario,
      arm: "A",
      runIndex: Number(m[3]),
      attempts: [
        {
          status: sc.status,
          note: sc.note,
          subtype: sc.subtype,
          costUsd: sc.costUsd,
          charged: 0,
          firstCallTokens: sc.firstCallTokens,
          model: answered.models.length > 0 ? joinModels(answered.models) : null,
        },
      ],
      status: sc.status,
      truncatedTwice: false,
      seeded: true,
    });
  }
  return out.sort((x, y) => x.runIndex - y.runIndex);
}

export function rescoreDirs(dirs: string[], scenario: number): RescoreResult {
  const sources: SourceResult[] = [];
  let total = 0;
  for (const dir of dirs) {
    const runsDir = path.join(dir, "runs");
    if (!fs.existsSync(runsDir)) throw new Error(`no runs directory in ${dir}`);
    const ledgerRecords = readLedger(dir);
    const recorded = new Map<string, Status>();
    for (const r of ledgerRecords)
      if (r.scenario === scenario) recorded.set(`${r.arm}${r.runIndex}`, r.status);
    const familyChecked = !explicitModelRun(ledgerRecords);
    // the last valid try of each cell: a refused try never outranks a valid one (#2614)
    const cells = new Map<string, { try: number; status: Status; refused: boolean }>();
    const tries: TryResult[] = [];
    const firstAttempts = {
      A: { pass: 0, fail: 0, invalid: 0 },
      B: { pass: 0, fail: 0, invalid: 0 },
    };
    for (const f of fs.readdirSync(runsDir)) {
      const m = FILE.exec(f);
      if (!m || Number(m[1]) !== scenario) continue;
      const key = `${m[2]}${m[3]}`;
      const n = Number(m[4]);
      const refusal = familyChecked ? answeredBy(runsDir, f).refusal : undefined;
      const scored = refusal === undefined ? scoreFile(runsDir, f, scenario) : undefined;
      const tr: TryResult = scored
        ? { tag: key, attempt: n, status: scored.status, note: scored.note }
        : { tag: key, attempt: n, status: "invalid", note: refusal ?? "", refused: true };
      tries.push(tr);
      if (n === 1) firstAttempts[m[2] as "A" | "B"][tr.status]++;
      const candidate = { try: n, status: tr.status, refused: tr.refused === true };
      const cur = cells.get(key);
      if (
        !cur ||
        (cur.refused && !candidate.refused) ||
        (cur.refused === candidate.refused && n > cur.try)
      )
        cells.set(key, candidate);
    }
    tries.sort(
      (x, y) => x.tag.localeCompare(y.tag, undefined, { numeric: true }) || x.attempt - y.attempt,
    );
    const arms = {
      A: { pass: 0, fail: 0, invalid: 0 },
      B: { pass: 0, fail: 0, invalid: 0 },
    };
    const flips: Flip[] = [];
    let unrecorded = 0;
    const ordered = [...cells].sort(([x], [y]) => x.localeCompare(y, undefined, { numeric: true }));
    for (const [key, cell] of ordered) {
      arms[key[0] as "A" | "B"][cell.status]++;
      total++;
      const before = recorded.get(key);
      if (before === undefined) unrecorded++;
      else if (before !== cell.status) flips.push({ tag: key, before, after: cell.status });
    }
    sources.push({ dir, arms, tries, firstAttempts, flips, unrecorded, familyChecked });
  }
  return { scenario, sources, total };
}

export function formatRescore(r: RescoreResult): string {
  const out: string[] = [`offline re-score of scenario ${r.scenario}: ${r.total} transcripts`];
  const sum = { A: { pass: 0, fail: 0, invalid: 0 }, B: { pass: 0, fail: 0, invalid: 0 } };
  for (const s of r.sources) {
    out.push(`source ${s.dir}`);
    out.push(
      s.familyChecked
        ? "  family check: on (the ledger names no id outside the Sonnet family)"
        : "  family check: off (an explicit --model run: the ledger names ids outside the Sonnet family)",
    );
    for (const arm of ["A", "B"] as const) {
      const c = s.arms[arm];
      out.push(`  arm ${arm}: pass ${c.pass}, fail ${c.fail}, invalid ${c.invalid}`);
      sum[arm].pass += c.pass;
      sum[arm].fail += c.fail;
      sum[arm].invalid += c.invalid;
    }
    for (const t of s.tries)
      out.push(
        `  s${r.scenario}-${t.tag} try${t.attempt}: ${t.status}${t.refused ? " (refused: outside the Sonnet family)" : ""}`,
      );
    for (const arm of ["A", "B"] as const) {
      const c = s.firstAttempts[arm];
      if (c.pass + c.fail + c.invalid > 0)
        out.push(
          `  arm ${arm} first attempts: pass ${c.pass}, fail ${c.fail}, invalid ${c.invalid}`,
        );
    }
    for (const f of s.flips) out.push(`  flip s${r.scenario}-${f.tag} ${f.before} -> ${f.after}`);
    if (s.flips.length === 0) out.push("  no flip against the recorded statuses");
    if (s.unrecorded > 0) out.push(`  ${s.unrecorded} runs have no recorded status`);
  }
  for (const arm of ["A", "B"] as const)
    out.push(
      `all sources, arm ${arm}: pass ${sum[arm].pass}, fail ${sum[arm].fail}, invalid ${sum[arm].invalid}`,
    );
  return out.join("\n") + "\n";
}
