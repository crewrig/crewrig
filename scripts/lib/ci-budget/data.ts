// data.ts — the two budget files of spec 0147 (R39, R40, R47): ci/ci-durations.json and ci/ci-budget.yml.
//
// Usage: imported by scripts/ci-budget-check.ts and scripts/lib/ci-budget/refresh.ts (never run directly).
// parseDurations() and parseBudget() validate by hand and throw SchemaError, naming the offending key.
// serializeDurations() writes the canonical form (sorted job ids, two-space indent, final newline), so a
// refresh diff carries only measured values.
// Shapes:
//   durations: {method, jobs: {<id>: {p50_s, p90_s, n, runs, measured_at}}}, where n is 1 to 20 and runs
//     holds one run id per sample. A provisional entry is {p50_s, p90_s, provisional: true, reason}.
//   budget: per_merged_pr_runner_minutes, and tiers.{draft,ready,queue}.{critical_path_s, runner_minutes,
//     slo_p90_s, slo_target_s}. Each value is {value, reason, issue}; reason is one line, issue a number.
//     per_class_jobs is a list (may be empty) of {class, reference, draft, ready, reason, issue}: class unique
//     and non-empty, reference a repository-relative path with no leading slash and no "..", draft and ready
//     integers of 1 or more, reason one line, issue a number (spec 0147 R47).
// Finding format: none; errors are thrown as SchemaError.

import { load } from "js-yaml";

export class SchemaError extends Error {}

/** The duration of one job id: a measured entry, or a provisional one that carries its own estimate. */
export interface DurationEntry {
  readonly p50_s: number;
  readonly p90_s: number;
  readonly n?: number;
  readonly runs?: readonly number[];
  readonly measured_at?: string;
  readonly provisional?: boolean;
  readonly reason?: string;
}

export interface DurationsFile {
  readonly method: string;
  readonly jobs: Readonly<Record<string, DurationEntry>>;
}

export interface BudgetValue {
  readonly value: number;
  readonly reason: string;
  readonly issue: number;
}

export type TierName = "draft" | "ready" | "queue";

export const TIER_NAMES: readonly TierName[] = ["draft", "ready", "queue"];

export interface TierBudget {
  readonly critical_path_s: BudgetValue;
  readonly runner_minutes: BudgetValue;
  readonly slo_p90_s: BudgetValue;
  readonly slo_target_s: BudgetValue;
}

/** One per_class_jobs entry (spec 0147 R47): the job maxima of the file class that `reference` stands for. */
export interface ClassBudget {
  readonly class: string;
  readonly reference: string;
  readonly draft: number;
  readonly ready: number;
  readonly reason: string;
  readonly issue: number;
}

export interface BudgetFile {
  readonly per_merged_pr_runner_minutes: BudgetValue;
  readonly tiers: Readonly<Record<TierName, TierBudget>>;
  readonly per_class_jobs: readonly ClassBudget[];
}

/** The most runs one job sample may draw from (spec 0147 R39). */
export const SAMPLE_SIZE = 20;

type Obj = Record<string, unknown>;

function fail(path: string, what: string): never {
  throw new SchemaError(`${path}: ${what}`);
}

function asObj(value: unknown, path: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(path, "must be a mapping");
  return value as Obj;
}

function asText(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") fail(path, "must be a non-empty string");
  if (/[\r\n]/.test(value)) fail(path, "must be one line");
  return value;
}

function asNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    fail(path, "must be a number of zero or more");
  return value;
}

function asInteger(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    fail(path, `must be an integer from ${min} to ${max}`);
  return value;
}

function asIso(value: unknown, path: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value)))
    fail(path, "must be an ISO-8601 instant");
  return value;
}

function parseEntry(value: unknown, path: string): DurationEntry {
  const o = asObj(value, path);
  const p50_s = asInteger(o.p50_s, `${path}.p50_s`, 0, Number.MAX_SAFE_INTEGER);
  const p90_s = asInteger(o.p90_s, `${path}.p90_s`, 0, Number.MAX_SAFE_INTEGER);
  if (p90_s < p50_s) fail(path, "p90_s is below p50_s");
  if (o.provisional === true) {
    return { p50_s, p90_s, provisional: true, reason: asText(o.reason, `${path}.reason`) };
  }
  if (o.provisional !== undefined && o.provisional !== false)
    fail(`${path}.provisional`, "must be true or false");
  const n = asInteger(o.n, `${path}.n`, 1, SAMPLE_SIZE);
  const listed: unknown = o.runs;
  if (!Array.isArray(listed) || listed.length !== n)
    fail(`${path}.runs`, `must list the ${n} run ids of the sample`);
  const runs = (listed as readonly unknown[]).map((id, i) =>
    asInteger(id, `${path}.runs[${i}]`, 1, Number.MAX_SAFE_INTEGER),
  );
  const measured_at = asIso(o.measured_at, `${path}.measured_at`);
  const entry: DurationEntry = { p50_s, p90_s, n, runs, measured_at };
  return o.reason === undefined ? entry : { ...entry, reason: asText(o.reason, `${path}.reason`) };
}

/** Validates the text of ci/ci-durations.json. */
export function parseDurations(text: string): DurationsFile {
  const root = asObj(parseJson(text), "ci/ci-durations.json");
  const method = asText(root.method, "ci/ci-durations.json: method");
  const jobsRaw = asObj(root.jobs, "ci/ci-durations.json: jobs");
  const jobs: Record<string, DurationEntry> = {};
  for (const id of Object.keys(jobsRaw))
    jobs[id] = parseEntry(jobsRaw[id], `jobs[${JSON.stringify(id)}]`);
  return { method, jobs };
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    throw new SchemaError(
      `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseBudgetValue(value: unknown, path: string): BudgetValue {
  const o = asObj(value, path);
  return {
    value: asNumber(o.value, `${path}.value`),
    reason: asText(o.reason, `${path}.reason`),
    issue: asInteger(o.issue, `${path}.issue`, 1, Number.MAX_SAFE_INTEGER),
  };
}

function parseTier(value: unknown, path: string): TierBudget {
  const o = asObj(value, path);
  return {
    critical_path_s: parseBudgetValue(o.critical_path_s, `${path}.critical_path_s`),
    runner_minutes: parseBudgetValue(o.runner_minutes, `${path}.runner_minutes`),
    slo_p90_s: parseBudgetValue(o.slo_p90_s, `${path}.slo_p90_s`),
    slo_target_s: parseBudgetValue(o.slo_target_s, `${path}.slo_target_s`),
  };
}

function parseClassBudget(value: unknown, index: number): ClassBudget {
  const o = asObj(value, `per_class_jobs[${index}]`);
  const cls = asText(o.class, `per_class_jobs[${index}].class`);
  const path = `per_class_jobs[${JSON.stringify(cls)}]`;
  const reference = asText(o.reference, `${path}.reference`);
  if (reference.startsWith("/") || reference.split("/").includes(".."))
    fail(
      `${path}.reference`,
      "must be a repository-relative path with no leading slash and no '..'",
    );
  return {
    class: cls,
    reference,
    draft: asInteger(o.draft, `${path}.draft`, 1, Number.MAX_SAFE_INTEGER),
    ready: asInteger(o.ready, `${path}.ready`, 1, Number.MAX_SAFE_INTEGER),
    reason: asText(o.reason, `${path}.reason`),
    issue: asInteger(o.issue, `${path}.issue`, 1, Number.MAX_SAFE_INTEGER),
  };
}

/** Validates the per_class_jobs list: required, possibly empty, one entry per class. */
function parseClassBudgets(value: unknown): ClassBudget[] {
  if (!Array.isArray(value)) fail("ci/ci-budget.yml: per_class_jobs", "must be a list");
  const list = value as readonly unknown[];
  const seen = new Set<string>();
  const entries: ClassBudget[] = [];
  list.forEach((item, index) => {
    const entry = parseClassBudget(item, index);
    if (seen.has(entry.class))
      fail(
        `per_class_jobs[${JSON.stringify(entry.class)}].class`,
        "is listed twice, one entry per class",
      );
    seen.add(entry.class);
    entries.push(entry);
  });
  return entries;
}

/** Validates the text of ci/ci-budget.yml. */
export function parseBudget(text: string): BudgetFile {
  let loaded: unknown;
  try {
    loaded = load(text);
  } catch (error) {
    throw new SchemaError(`ci/ci-budget.yml is not valid YAML: ${(error as Error).message}`);
  }
  const root = asObj(loaded, "ci/ci-budget.yml");
  const tiers = asObj(root.tiers, "ci/ci-budget.yml: tiers");
  return {
    per_merged_pr_runner_minutes: parseBudgetValue(
      root.per_merged_pr_runner_minutes,
      "per_merged_pr_runner_minutes",
    ),
    tiers: {
      draft: parseTier(tiers.draft, "tiers.draft"),
      ready: parseTier(tiers.ready, "tiers.ready"),
      queue: parseTier(tiers.queue, "tiers.queue"),
    },
    per_class_jobs: parseClassBudgets(root.per_class_jobs),
  };
}

/** The canonical text of ci/ci-durations.json: sorted ids, two-space indent, final newline. */
export function serializeDurations(file: DurationsFile): string {
  const jobs: Record<string, DurationEntry> = {};
  for (const id of Object.keys(file.jobs).sort()) jobs[id] = file.jobs[id];
  return `${JSON.stringify({ method: file.method, jobs }, null, 2)}\n`;
}
