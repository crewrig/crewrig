// orchestrate.ts — the experiment loop (spec 0308 R8-R10): pairs the arms (A1 B1 A2 B2), reruns an
// invalid run once, extends a diverging scenario to 5 runs per arm, and stops at the cost guard.
// The model call is an injected `execute`, so the loop is testable without a model.

import { canStart, charge, createLedger, perRunBudget } from "./budget.ts";
import type { Ledger } from "./budget.ts";
import {
  applyTruncationRule,
  CONTROL_GATE_SCENARIO,
  controlGate,
  scenarioVerdict,
} from "./compare.ts";
import type { AttemptRecord, RunRecord, ScenarioVerdict } from "./compare.ts";
import { scoreRun } from "./criteria.ts";
import { joinModels } from "../skill-evals/model.ts";
import type { Scenario } from "./scenarios.ts";

export interface ExecuteRequest {
  scenario: Scenario;
  arm: "A" | "B";
  runIndex: number;
  /** 1 for the run, 2 for its single rerun. */
  attempt: number;
  maxBudgetUsd: number;
}
export interface ExecuteResult {
  transcript: string | null;
  callLog: string | null;
  /** #2614: the distinct model ids that answered the call (absent for a stub that names none). */
  models?: readonly string[];
}
export type ExecuteFn = (req: ExecuteRequest) => Promise<ExecuteResult>;

/**
 * A paid answer from outside the Sonnet family (#2614), refused by the executor. The experiment stops on
 * its cell: the cost is charged and the cell is kept as an unfinished `refused` record, so a resume runs it again.
 */
export class FamilyRefusal extends Error {
  /** The refused call's cost from its result event; null when none was reported (charged the per-run cap). */
  readonly costUsd: number | null;
  /** The distinct model ids that answered the refused call. */
  readonly models: readonly string[];
  constructor(message: string, costUsd: number | null, models: readonly string[]) {
    super(message);
    this.costUsd = costUsd;
    this.models = models;
  }
}

export interface ExperimentOptions {
  scenarios: Scenario[];
  execute: ExecuteFn;
  /** Runs per arm before any extension. */
  runs?: number;
  /** Arms to run (default both). A single arm is a calibration run: no verdict is produced. */
  arms?: Array<"A" | "B">;
  /** Runs per arm after an extension. */
  extendTo?: number;
  cap?: number;
  perRunCap?: number;
  /** Projected cost of the first run, before any run is charged (default: the per-run cap). */
  projectionSeed?: number;
  /** Records of an earlier, stopped invocation (resume), or `seeded` records (not charged). */
  prior?: RunRecord[];
  onRecord?: (r: RunRecord) => void;
}

export interface ExperimentResult {
  records: RunRecord[];
  ledger: Ledger;
  stopped: { reason: string } | null;
  verdicts: Record<number, ScenarioVerdict>;
}

/**
 * A record that counts: not refused, not left unfinished by a cost-guard stop, and not an invalid run with a
 * single attempt. Shared with the report, so the S5 gate and the verdict count the same runs (#2614).
 */
export const isComplete = (r: RunRecord): boolean =>
  r.refused !== true && r.unfinished !== true && (r.status !== "invalid" || r.attempts.length >= 2);

export async function runExperiment(o: ExperimentOptions): Promise<ExperimentResult> {
  const runs = o.runs ?? 2;
  const extendTo = o.extendTo ?? 5;
  const arms = o.arms ?? (["A", "B"] as Array<"A" | "B">);
  const perRunCap = o.perRunCap ?? 0.6;
  let ledger = createLedger(o.cap ?? 12);
  const records: RunRecord[] = [];
  const verdicts: Record<number, ScenarioVerdict> = {};
  let stopped: { reason: string } | null = null;

  for (const p of o.prior ?? []) {
    if (!p.seeded) for (const a of p.attempts) ledger = charge(ledger, a.charged, perRunCap);
    // an unfinished record is kept too: its spend stays in the next ledger until its cell is run again (#2614)
    records.push(p);
  }
  const find = (s: number, arm: string, idx: number) =>
    records.find((r) => r.scenario === s && r.arm === arm && r.runIndex === idx && isComplete(r));
  /** The unfinished record of a cell that an earlier invocation left; its spend is already charged. */
  const unfinished = (s: number, arm: string, idx: number) =>
    records.find((r) => r.scenario === s && r.arm === arm && r.runIndex === idx && !isComplete(r));
  /** Stores the record of a cell in place of its unfinished one, so a rerun never duplicates it (#2614). */
  function save(rec: RunRecord): void {
    const i = records.findIndex(
      (r) => r.scenario === rec.scenario && r.arm === rec.arm && r.runIndex === rec.runIndex,
    );
    if (i >= 0) records.splice(i, 1);
    records.push(rec);
    o.onRecord?.(rec);
  }

  async function executeRun(
    scenario: Scenario,
    arm: "A" | "B",
    runIndex: number,
  ): Promise<boolean> {
    // the attempts an unfinished record of this cell carried over, already charged; a seeded one carries none
    const open = unfinished(scenario.id, arm, runIndex);
    const carried = open && !open.seeded ? open.attempts : [];
    const attempts: AttemptRecord[] = [];
    const truncs: boolean[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const guard = canStart(ledger, perRunCap, o.projectionSeed);
      if (!guard.ok) {
        stopped = { reason: guard.reason ?? "cost guard" };
        if (attempts.length > 0) {
          // charged but unfinished: keep the spend visible; a resume reruns this cell
          save({
            scenario: scenario.id,
            arm,
            runIndex,
            attempts: [...carried, ...attempts],
            status: "invalid",
            truncatedTwice: false,
            unfinished: true,
          });
        }
        return false;
      }
      let res: ExecuteResult;
      try {
        res = await o.execute({
          scenario,
          arm,
          runIndex,
          attempt,
          maxBudgetUsd: perRunBudget(ledger, perRunCap),
        });
      } catch (e) {
        if (!(e instanceof FamilyRefusal)) throw e;
        // #2614: the refused call is paid and charged; the experiment stops here and nothing is scored from it
        const charged = e.costUsd ?? perRunCap;
        ledger = charge(ledger, e.costUsd, perRunCap);
        attempts.push({
          status: "invalid",
          note: e.message,
          subtype: null,
          costUsd: e.costUsd,
          charged,
          firstCallTokens: null,
          model: e.models.length > 0 ? joinModels(e.models) : null,
          refused: true,
        });
        save({
          scenario: scenario.id,
          arm,
          runIndex,
          attempts: [...carried, ...attempts],
          status: "invalid",
          truncatedTwice: false,
          refused: true,
        });
        stopped = { reason: e.message };
        return false;
      }
      const score = scoreRun(scenario.id, res);
      const before = ledger.spent;
      ledger = charge(ledger, score.costUsd, perRunCap);
      attempts.push({
        status: score.status,
        note: score.note,
        subtype: score.subtype,
        costUsd: score.costUsd,
        charged: ledger.spent - before,
        firstCallTokens: score.firstCallTokens,
        model: res.models !== undefined && res.models.length > 0 ? joinModels(res.models) : null,
      });
      truncs.push(score.truncated);
      if (score.status !== "invalid") break;
    }
    const last = attempts[attempts.length - 1] as AttemptRecord;
    save({
      scenario: scenario.id,
      arm,
      runIndex,
      attempts: [...carried, ...attempts],
      status: last.status,
      truncatedTwice: attempts.length === 2 && truncs.every(Boolean),
    });
    return true;
  }

  async function ensureRuns(
    scenario: Scenario,
    upTo: number,
    armList: Array<"A" | "B"> = arms,
  ): Promise<boolean> {
    for (let idx = 1; idx <= upTo; idx++) {
      for (const arm of armList) {
        if (find(scenario.id, arm, idx)) continue;
        if (!(await executeRun(scenario, arm, idx))) return false;
      }
    }
    return true;
  }

  function verdictOf(scenario: Scenario): ScenarioVerdict {
    const a = records
      .filter((r) => r.scenario === scenario.id && r.arm === "A" && isComplete(r))
      .sort((x, y) => x.runIndex - y.runIndex);
    const b = records
      .filter((r) => r.scenario === scenario.id && r.arm === "B" && isComplete(r))
      .sort((x, y) => x.runIndex - y.runIndex);
    const s = applyTruncationRule(a, b);
    return scenarioVerdict(s.a, s.b, { extendTo });
  }

  const armRecords = (s: Scenario, arm: "A" | "B") =>
    records
      .filter((r) => r.scenario === s.id && r.arm === arm && isComplete(r))
      .sort((x, y) => x.runIndex - y.runIndex);

  for (const scenario of scenarioList(o.scenarios)) {
    const gated = scenario.id === CONTROL_GATE_SCENARIO && arms.includes("A") && arms.includes("B");
    if (gated) {
      // control gate (spec 0308, as amended): arm A completes first; B is only run, and compared, if it holds
      if (!(await ensureRuns(scenario, runs, ["A"]))) break;
      if (!controlGate(armRecords(scenario, "A").map((r) => r.status)).holds) {
        verdicts[scenario.id] = { verdict: "control-failed", extend: false };
        continue;
      }
    }
    if (!(await ensureRuns(scenario, runs))) break;
    if (arms.length < 2) continue;
    let v = verdictOf(scenario);
    if (v.extend) {
      if (!(await ensureRuns(scenario, extendTo))) break;
      v = verdictOf(scenario);
    }
    verdicts[scenario.id] = v;
  }
  return { records, ledger, stopped, verdicts };
}

const scenarioList = (s: Scenario[]): Scenario[] => s;
