// inertness-ci-cost.ts — the "CI cost" section of the R39 report on #1822 (spec 0288 R39,
// issue #2426): each checked tier's critical path and runner-minutes before the integration,
// after it and as a delta, with the tier budget and a mark when "after" is over budget.
//
// The figures are not computed here. They come from the `--json` output of
// scripts/ci-budget-check.ts (the program behind `task ci:ci-budget`), run as a black box with
// BASE_REF set to the full SHA of the base, so a later change of the model (spec 0147 R43,
// issue #2444) reaches the report without a change of this module. The section is
// informative: no caller derives a verdict or an exit code from it.
//
// Usage: readCiCost({ repoDir, base, head, budgetScript }) -> CiCost;
//        renderCiCostSection(cost, { baseShort, headShort }) -> Markdown.
//        resolveBudgetScript(checkerDir, env) names the budget program; the environment
//        variable CREWRIG_CI_BUDGET_SCRIPT overrides it (a test seam).
// Exit codes: not applicable (library); scripts/check-integration-inertness.ts prints the section.
// Finding-line format: not applicable.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { runGit } from "./git-run.ts";

export const BUDGET_TIMEOUT_MS = 120_000;
export const BUDGET_SCRIPT = "ci-budget-check.ts";
const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export type Runner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
) => RunResult;

/** Runs a command to completion; a timeout or a spawn failure is reported in `error`. */
export const defaultRunner: Runner = (cmd, args, opts) => {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env,
    encoding: "utf8",
    timeout: opts.timeoutMs,
  });
  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  if (res.error === undefined) return { status: res.status, stdout, stderr };
  const timedOut = (res.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  const error = timedOut ? `timed out after ${opts.timeoutMs / 1000} s` : res.error.message;
  return { status: res.status, stdout, stderr, error };
};

export interface TierCost {
  tier: string;
  skipped?: string;
  criticalPath?: { before: number | null; after: number; delta: number | null; budget: number };
  runnerMinutes?: { before: number | null; after: number; delta: number | null; budget: number };
  withinBudget?: boolean;
}

export type CiCost =
  | { available: true; tiers: TierCost[]; baseRef: string }
  | { available: false; reason: string };

type Figures = NonNullable<TierCost["criticalPath"]>;

/** The budget program: `<checkerDir>/ci-budget-check.ts`, or CREWRIG_CI_BUDGET_SCRIPT when set. */
export function resolveBudgetScript(checkerDir: string, env: NodeJS.ProcessEnv): string {
  const override = env.CREWRIG_CI_BUDGET_SCRIPT;
  return override !== undefined && override !== ""
    ? override
    : path.join(checkerDir, BUDGET_SCRIPT);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const unavailable = (reason: string): CiCost => ({ available: false, reason });

function resolveCommit(repoDir: string, rev: string): string | null {
  const r = runGit(["rev-parse", "--verify", `${rev}^{commit}`], { cwd: repoDir });
  return r.status === 0 ? r.stdout.toString("utf8").trim() : null;
}

function statusLabel(res: RunResult): string {
  return res.status === null ? "terminated" : `exit ${res.status}`;
}

/**
 * `exit <status>: <stderr line>`, the reason when stdout gives no figures: the first line that names an error or
 * a failure (a Node.js loader prints a location line first), else the first non-empty line.
 */
function exitReason(res: RunResult): string {
  const lines = res.stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const line = lines.find((l) => /error|fail|cannot/i.test(l)) ?? lines[0];
  return `${statusLabel(res)}: ${line ?? "no JSON on stdout"}`;
}

function parseDocument(stdout: string): { tiers: unknown[]; base: unknown } | null {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isRecord(doc) || !Array.isArray(doc.tiers)) return null;
  return { tiers: doc.tiers, base: doc.base };
}

function figuresOf(v: unknown): Figures | undefined {
  if (!isRecord(v)) return undefined;
  const { projected, budget, base, delta } = v;
  const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
  const numOrNull = (x: unknown): x is number | null => x === null || num(x);
  if (!num(projected) || !num(budget) || !numOrNull(base) || !numOrNull(delta)) return undefined;
  return { before: base, after: projected, delta, budget };
}

/** One `tiers[]` entry of the budget document, or undefined when it is malformed. */
function tierOf(entry: unknown): TierCost | undefined {
  if (!isRecord(entry) || typeof entry.tier !== "string") return undefined;
  if (entry.checked === false) {
    const skipped = typeof entry.reason === "string" ? entry.reason : "not checked";
    return { tier: entry.tier, skipped };
  }
  const criticalPath = figuresOf(entry.critical_path_s);
  const runnerMinutes = figuresOf(entry.runner_minutes);
  if (criticalPath === undefined || runnerMinutes === undefined) return undefined;
  if (typeof entry.within_budget !== "boolean") return undefined;
  return { tier: entry.tier, criticalPath, runnerMinutes, withinBudget: entry.within_budget };
}

/** Reads the figures of `ci-budget-check.ts --json` for the integration `head` against `base`. */
export function readCiCost(o: {
  repoDir: string;
  base: string;
  head: string;
  budgetScript: string;
  run?: Runner;
}): CiCost {
  const baseSha = resolveCommit(o.repoDir, o.base);
  if (baseSha === null) return unavailable(`base ${o.base} is not a commit`);
  const headSha = resolveCommit(o.repoDir, o.head);
  if (headSha === null) return unavailable(`head ${o.head} is not a commit`);
  // The "after" figures come from the working tree, so only the checked-out HEAD is honest.
  const checkedOut = resolveCommit(o.repoDir, "HEAD");
  if (headSha !== checkedOut) {
    return unavailable(`head ${headSha.slice(0, 7)} is not the checked-out HEAD`);
  }
  const run = o.run ?? defaultRunner;
  const res = run(process.execPath, [...NODE_FLAGS, o.budgetScript, "--json"], {
    cwd: o.repoDir,
    env: { ...process.env, BASE_REF: baseSha, CREWRIG_REPO_DIR: o.repoDir },
    timeoutMs: BUDGET_TIMEOUT_MS,
  });
  if (res.error !== undefined) return unavailable(res.error);
  // The program exits 1 when a tier is over budget and still prints the document: read it.
  const doc = parseDocument(res.stdout);
  if (doc === null) return unavailable(exitReason(res));
  if (isRecord(doc.base) && doc.base.available === false) {
    const reason = typeof doc.base.reason === "string" ? doc.base.reason : "base not available";
    return unavailable(reason);
  }
  const tiers: TierCost[] = [];
  for (const entry of doc.tiers) {
    const tier = tierOf(entry);
    if (tier === undefined) return unavailable(`${statusLabel(res)}: malformed tier in JSON`);
    tiers.push(tier);
  }
  const baseRef = isRecord(doc.base) && typeof doc.base.ref === "string" ? doc.base.ref : baseSha;
  return { available: true, tiers, baseRef };
}

/** A program-supplied text on one Markdown line or table cell: newlines become spaces, pipes are escaped. */
const inline = (s: string): string => s.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");

const seconds = (n: number): string => String(n);
const minutes = (n: number): string => String(Math.round(n * 100) / 100);

/** A signed delta: `+12`, `-3`, `0`. */
function signed(n: number, fmt: (x: number) => string): string {
  const s = fmt(n);
  return s === "0" || s.startsWith("-") ? s : `+${s}`;
}

/** `before → after (delta)`, with n/a for a missing before or delta. */
function pair(f: Figures, fmt: (x: number) => string): string {
  const before = f.before === null ? "n/a" : fmt(f.before);
  const delta = f.delta === null ? "n/a" : signed(f.delta, fmt);
  return `${before} → ${fmt(f.after)} (${delta})`;
}

function tierRow(t: TierCost): string {
  const { criticalPath: cp, runnerMinutes: rm } = t;
  if (cp === undefined || rm === undefined) {
    const skipped = `skipped (${inline(t.skipped ?? "no figures")})`;
    return `| ${t.tier} | ${skipped} | ${skipped} | n/a |`;
  }
  const mark = t.withinBudget === false ? " **over budget**" : "";
  const budget = `${seconds(cp.budget)} / ${minutes(rm.budget)}`;
  return `| ${t.tier}${mark} | ${pair(cp, seconds)} | ${pair(rm, minutes)} | ${budget} |`;
}

/** The `### CI cost` Markdown section of the R39 report. Pure: the same input gives the same text. */
export function renderCiCostSection(
  cost: CiCost,
  o: { baseShort: string; headShort: string },
): string {
  if (!cost.available) return `### CI cost\n\nnot available (${inline(cost.reason)})`;
  return [
    "### CI cost",
    "",
    `Before \`${o.baseShort}\` (base), after \`${o.headShort}\`; figures from \`ci:ci-budget\` (the model's projection, not measured run times).`,
    "",
    "| tier | critical path (s): before → after (delta) | runner-minutes: before → after (delta) | budget (critical path s / runner-min) |",
    "| --- | --- | --- | --- |",
    ...cost.tiers.map(tierRow),
  ].join("\n");
}
