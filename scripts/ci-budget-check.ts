// ci-budget-check.ts — the CI time budget check of spec 0147 R42 to R45 and the per-class job-count guard of R47
// (ADR-0030 decision 11).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-budget-check.ts [--json] [--now <ISO-8601>]
//   --json   one JSON document on stdout instead of the lines (shape: tiers, base, classes, failures, warnings)
//   --now    the clock of the 30-day warning (default: the current time)
// Method (R43): the committed needs graph of build.yml and its reusable workflows (lib/ci-budget/graph.ts), for
//   each tier of lib/ci-budget/tiers.ts (draft, ready, queue: spec 0287 R36): the critical path by the p50 chain
//   plus the root sum of squares of the p90-p50 spreads of ci/ci-durations.json, with a 19 s start per job, and the
//   runner-minutes on the p50 durations. A tier over its
//   ci/ci-budget.yml value fails. draft and ready are the worst case of pr-scope's `tier` output (all Linux selected).
// Delta (R44): the same projection at the merge-base (resolveBase, showAt). When no base resolves, or its
//   projection is not possible, the delta reads `not available (<reason>)`, and the exit code does not change.
// Warning (R44): a job whose measured_at is over 30 days old warns and never fails.
// Classes (R47, lib/ci-budget/classes.ts): for each ci/ci-budget.yml per_class_jobs entry, the jobs that a pull request
//   changing only the entry's reference file starts under draft and ready (the real selection, planAll, with the
//   graph and no durations). A count over its maximum fails, an untracked reference fails, a count under its maximum
//   warns. Skipped when the list is empty.
// Waivers (R15 (d), lib/ci-budget/waivers.ts): a scanCoverWaivers entry whose class stays within its maximum with its glob
//   added to its capability's paths is stale, a FAIL line.
// Output: a table on stdout (the tiers, then the classes), also appended to $GITHUB_STEP_SUMMARY when set, then one
//   FAIL or WARN line per finding. Every line starts with `ci-budget-check: `.
// Exit: 0 every checked tier within budget and every class within its maximum; 1 a tier over budget, a job with no
//   duration, an invalid budget or durations file, an unreadable capability reference, a class over its maximum or
//   untracked, or a tier guard finding; 2 a usage error, a repository outside a work tree, or a graph the projection
//   cannot read (named by job).

import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkClasses, type ClassRow } from "./lib/ci-budget/classes.ts";
import { parseBudget, parseDurations, SchemaError, type TierName } from "./lib/ci-budget/data.ts";
import {
  type Projection,
  GraphError,
  BUILD_WORKFLOW,
  loadGraph,
  project,
} from "./lib/ci-budget/graph.ts";
import { staleWaivers, parseWaivers } from "./lib/ci-budget/waivers.ts";
import { stale, WARN_AGE_DAYS } from "./lib/ci-budget/stats.ts";
import { TIER_PLANS, tierGuard } from "./lib/ci-budget/tiers.ts";
import {
  ReferenceNotFoundError,
  ReferenceReadError,
  readReference,
} from "./lib/ci-parity/reference-read.ts";
import { repoRoot, resolveBase, showAt, trackedFiles, WiringError } from "./lib/ts-scope.ts";

const BUDGET_FILE = "ci/ci-budget.yml";
const DURATIONS_FILE = "ci/ci-durations.json";
const DECLARATIONS_FILE = "docs/test-selection/gap-declarations.json";
const PREFIX = "ci-budget-check:";

const USAGE = [
  "usage: ci-budget-check.ts [--json] [--now <ISO-8601>] [--help]",
  "  --json   one JSON document on stdout (tiers, base, classes, failures, warnings)",
  "  --now    the clock of the 30-day warning (default: now)",
].join("\n");

class UsageError extends Error {}

interface Args {
  readonly json: boolean;
  readonly nowMs: number;
}

function parseArgs(argv: readonly string[]): Args | "help" {
  let json = false;
  let now: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help") return "help";
    if (arg === "--json") json = true;
    else if (arg === "--now") {
      now = argv[i + 1];
      if (now === undefined) throw new UsageError("--now needs an ISO-8601 instant");
      i += 1;
    } else throw new UsageError(`unknown argument '${arg}'`);
  }
  const nowMs = now === undefined ? Date.now() : Date.parse(now);
  if (Number.isNaN(nowMs)) throw new UsageError(`--now takes an ISO-8601 instant, got '${now}'`);
  return { json, nowMs };
}

/** A projected figure against its budget, with the figure at the merge-base when it is available. */
interface Measure {
  readonly projected: number;
  readonly budget: number;
  readonly base: number | null;
  readonly delta: number | null;
  readonly over: boolean;
}

interface TierResult {
  readonly tier: TierName;
  readonly reason?: string;
  readonly criticalPath?: Measure;
  readonly runnerMinutes?: Measure;
}

type BaseState =
  | {
      readonly available: true;
      readonly ref: string;
      readonly mergeBase: string;
      readonly projections: ReadonlyMap<TierName, Projection>;
    }
  | { readonly available: false; readonly reason: string };

const round2 = (value: number): number => Math.round(value * 100) / 100;

function measure(projected: number, budget: number, base: number | null): Measure {
  return {
    projected,
    budget,
    base,
    delta: base === null ? null : round2(projected - base),
    over: projected > budget,
  };
}

/** The projections of the checked tiers at the merge-base; throws when they cannot be made there. */
function projectAt(mergeBase: string): Map<TierName, Projection> {
  const graph = loadGraph((rel) => showAt(mergeBase, rel));
  const text = showAt(mergeBase, DURATIONS_FILE);
  if (text === null) throw new SchemaError(`${DURATIONS_FILE} is absent at the merge-base`);
  const jobs = parseDurations(text).jobs;
  const projections = new Map<TierName, Projection>();
  for (const plan of TIER_PLANS) {
    if (!plan.checked) continue;
    const proj = project(graph, plan.context, jobs);
    if (proj.missing.length > 0)
      throw new SchemaError(`job '${proj.missing[0]}' has no duration at the merge-base`);
    projections.set(plan.tier, proj);
  }
  return projections;
}

function baseState(): BaseState {
  let resolved: ReturnType<typeof resolveBase>;
  try {
    resolved = resolveBase();
  } catch (error) {
    if (error instanceof WiringError) return { available: false, reason: error.message };
    throw error;
  }
  if (resolved === null) return { available: false, reason: "no base ref resolves" };
  try {
    return {
      available: true,
      ref: resolved.ref,
      mergeBase: resolved.mergeBase,
      projections: projectAt(resolved.mergeBase),
    };
  } catch (error) {
    if (error instanceof GraphError || error instanceof SchemaError)
      return { available: false, reason: error.message };
    throw error;
  }
}

function baseLine(base: BaseState): string {
  return base.available
    ? `base ${base.ref} (merge-base ${base.mergeBase.slice(0, 12)})`
    : `base not available (${base.reason})`;
}

function deltaText(m: Measure, unit: string, base: BaseState): string {
  if (m.delta === null || !base.available)
    return `not available (${base.available ? "no base figure" : base.reason})`;
  return `${m.delta >= 0 ? "+" : ""}${m.delta} ${unit}`;
}

function tierRows(results: readonly TierResult[], base: BaseState): string[][] {
  const rows: string[][] = [["tier", "measure", "projected", "budget", "delta vs merge-base"]];
  for (const r of results) {
    if (r.criticalPath === undefined || r.runnerMinutes === undefined) {
      rows.push([r.tier, "skipped", "-", "-", r.reason ?? ""]);
      continue;
    }
    rows.push([
      r.tier,
      "critical path (s)",
      String(r.criticalPath.projected),
      String(r.criticalPath.budget),
      deltaText(r.criticalPath, "s", base),
    ]);
    rows.push([
      r.tier,
      "runner-minutes",
      String(r.runnerMinutes.projected),
      String(r.runnerMinutes.budget),
      deltaText(r.runnerMinutes, "min", base),
    ]);
  }
  return rows;
}

function printTable(rows: readonly string[][]): string[] {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((row) => (row[c] ?? "").length)));
  return rows.map((row) =>
    row
      .map((cell, c) => (c === rows[0].length - 1 ? cell : cell.padEnd(widths[c])))
      .join("  ")
      .trimEnd(),
  );
}

function markdownTable(rows: readonly string[][]): string {
  const [head, ...body] = rows;
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

/** The per-class rows: each count beside its maximum (R47). Empty when no class is checked. */
function classTable(classRows: readonly ClassRow[]): string[][] {
  if (classRows.length === 0) return [];
  const rows: string[][] = [["class", "reference", "draft count/max", "ready count/max"]];
  for (const r of classRows)
    rows.push([r.class, r.reference, `${r.draft}/${r.maxDraft}`, `${r.ready}/${r.maxReady}`]);
  return rows;
}

function jsonDocument(
  results: readonly TierResult[],
  base: BaseState,
  classRows: readonly ClassRow[],
  failures: readonly string[],
  warnings: readonly string[],
): string {
  const tiers = results.map((r) =>
    r.criticalPath === undefined || r.runnerMinutes === undefined
      ? { tier: r.tier, checked: false, reason: r.reason ?? "" }
      : {
          tier: r.tier,
          checked: true,
          critical_path_s: {
            projected: r.criticalPath.projected,
            budget: r.criticalPath.budget,
            base: r.criticalPath.base,
            delta: r.criticalPath.delta,
          },
          runner_minutes: {
            projected: r.runnerMinutes.projected,
            budget: r.runnerMinutes.budget,
            base: r.runnerMinutes.base,
            delta: r.runnerMinutes.delta,
          },
          within_budget: !r.criticalPath.over && !r.runnerMinutes.over,
        },
  );
  const baseJson = base.available
    ? { available: true, ref: base.ref, merge_base: base.mergeBase }
    : { available: false, reason: base.reason };
  const classes = classRows.map((r) => ({
    class: r.class,
    reference: r.reference,
    draft: r.draft,
    ready: r.ready,
    max_draft: r.maxDraft,
    max_ready: r.maxReady,
  }));
  return `${JSON.stringify({ tiers, base: baseJson, classes, failures, warnings }, null, 2)}\n`;
}

async function run(args: Args): Promise<number> {
  const root = repoRoot();
  const read = (rel: string): string | null => {
    const file = path.join(root, rel);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const budgetText = read(BUDGET_FILE);
  if (budgetText === null) throw new SchemaError(`${BUDGET_FILE} is absent`);
  const budget = parseBudget(budgetText);
  const durationsText = read(DURATIONS_FILE);
  if (durationsText === null) throw new SchemaError(`${DURATIONS_FILE} is absent`);
  const durations = parseDurations(durationsText);
  const buildText = read(BUILD_WORKFLOW);
  if (buildText === null) throw new GraphError(`${BUILD_WORKFLOW} is absent`);
  const graph = loadGraph(read);
  const base = baseState();
  const failures: string[] = tierGuard(buildText);
  const warnings = new Set<string>();
  const results: TierResult[] = [];
  for (const plan of TIER_PLANS) {
    if (!plan.checked) {
      results.push({ tier: plan.tier, reason: plan.reason });
      continue;
    }
    const proj = project(graph, plan.context, durations.jobs);
    for (const id of proj.missing)
      failures.push(
        `no duration for job '${id}' run by the ${plan.tier} tier: add a measured or provisional entry to ${DURATIONS_FILE}`,
      );
    for (const id of proj.running) {
      const at = durations.jobs[id]?.measured_at;
      if (at !== undefined && stale(at, args.nowMs, WARN_AGE_DAYS))
        warnings.add(
          `job '${id}' measured_at ${at} is over ${WARN_AGE_DAYS} days old (warning only)`,
        );
    }
    const tier = budget.tiers[plan.tier];
    const baseProj = base.available ? base.projections.get(plan.tier) : undefined;
    const cp = measure(
      proj.criticalPathS,
      tier.critical_path_s.value,
      baseProj?.criticalPathS ?? null,
    );
    const rm = measure(
      round2(proj.runnerMinutes),
      tier.runner_minutes.value,
      baseProj === undefined ? null : round2(baseProj.runnerMinutes),
    );
    if (cp.over)
      failures.push(
        `${plan.tier} critical path ${cp.projected} s exceeds its budget of ${cp.budget} s (critical_path_s)`,
      );
    if (rm.over)
      failures.push(
        `${plan.tier} runner-minutes ${rm.projected} exceed its budget of ${rm.budget} (runner_minutes)`,
      );
    results.push({ tier: plan.tier, criticalPath: cp, runnerMinutes: rm });
  }
  let classRows: readonly ClassRow[] = [];
  if (budget.per_class_jobs.length > 0) {
    const tracked = new Set(trackedFiles());
    const deps = {
      refText: readReference(root).text,
      graph,
      isTracked: (rel: string) => tracked.has(rel),
    };
    const report = await checkClasses(budget.per_class_jobs, deps);
    classRows = report.rows;
    failures.push(...report.failures);
    for (const w of report.warnings) warnings.add(w);
    // A scan-cover waiver whose class has headroom is stale (spec 0325 R15 (d), waivers.ts).
    const declarations = read(DECLARATIONS_FILE);
    if (declarations !== null) {
      try {
        failures.push(
          ...(await staleWaivers(parseWaivers(declarations), budget.per_class_jobs, deps)),
        );
      } catch (error) {
        failures.push(`${DECLARATIONS_FILE}: ${(error as Error).message.split("\n")[0]}`);
      }
    }
  }
  const rows = tierRows(results, base);
  const classes = classTable(classRows);
  if (args.json) {
    process.stdout.write(jsonDocument(results, base, classRows, failures, [...warnings]));
  } else {
    const lines = [
      baseLine(base),
      ...printTable(rows),
      ...(classes.length > 0 ? ["", ...printTable(classes)] : []),
      ...failures.map((f) => `FAIL ${f}`),
      ...[...warnings].map((w) => `WARN ${w}`),
    ];
    for (const line of lines) process.stdout.write(`${PREFIX} ${line}\n`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary !== undefined && summary !== "") {
      const classSection =
        classes.length === 0
          ? ""
          : `\nJobs started per file class, count/max (per_class_jobs):\n\n${markdownTable(classes)}\n`;
      appendFileSync(
        summary,
        `### CI time budget\n\n${baseLine(base)}\n\n${markdownTable(rows)}\n${classSection}`,
      );
    }
  }
  return failures.length > 0 ? 1 : 0;
}

async function main(argv: readonly string[]): Promise<number> {
  let args: Args | "help";
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${PREFIX} ${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (args === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  try {
    return await run(args);
  } catch (error) {
    if (error instanceof GraphError || error instanceof WiringError) {
      process.stderr.write(`${PREFIX} ${error.message}\n`);
      return 2;
    }
    if (
      error instanceof SchemaError ||
      error instanceof ReferenceNotFoundError ||
      error instanceof ReferenceReadError
    ) {
      process.stderr.write(`${PREFIX} FAIL ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(invokedPath)).href
) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `${PREFIX} internal error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    });
}
