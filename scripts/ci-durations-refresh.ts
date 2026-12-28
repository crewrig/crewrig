// ci-durations-refresh.ts — measures the CI job durations and refreshes ci/ci-durations.json (spec 0147 R39, R46), and
// reports the measured CI SLOs of build.yml (spec 0147 R48, issue #2642).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-durations-refresh.ts <mode> [--help]
//   --seed        measure and write ci/ci-durations.json in the working tree; opens no pull request
//   --check-only  measure, then print the drift and age triggers; writes nothing
//   --pr          when a trigger holds, reset ci/durations-refresh to main, commit the file, open or update the
//                 one refresh pull request and dispatch build.yml on its branch; otherwise open nothing
//   --slo-report  print the SLO table of the build.yml runs of the window (lib/ci-budget/slo-report.ts) and append
//                 it to GITHUB_STEP_SUMMARY; [--since <date|ts>] [--until <date|ts>], default: the 7 days up to now.
//                 It reads through `gh` (GH_TOKEN) and loads no CI graph. Writes nothing else.
// Method: lib/ci-budget/refresh.ts (the window of the newest 60 kept build.yml runs, nearest-rank p50 and p90
//   per job over its newest 20 green samples, the two triggers of R46). The re-measurable ids are the jobs of
//   the checked tiers (lib/ci-budget/tiers.ts) that have a sample.
// Environment: GH_TOKEN or GITHUB_TOKEN (required; sent to the API only, never printed); GITHUB_REPOSITORY
//   (default: the origin remote); GITHUB_API_URL (default https://api.github.com); GITHUB_SERVER_URL;
//   GITHUB_STEP_SUMMARY (optional; receives the block of a refused refresh PR and the SLO table).
// Output: lines starting with `ci-durations-refresh: `: the window, the unreadable runs, the unsampled ids,
//   the ids under 20 samples, the triggers and the action taken. A refused refresh PR (R46) also prints
//   `PR-MANUAL <compare-url>`, a `::warning` annotation and a block in GITHUB_STEP_SUMMARY. --slo-report prints
//   the SLO table; a p90 above its SLO or a mean above the runner-minute budget prints a `::warning::` (R48).
// Exit: 0 done (a seed, a check, a refresh pull request, no trigger, or an SLO report with or without a warning);
//   1 a refresh that cannot measure (no kept run, nothing in the checked tiers has a sample, a schema error, an API
//   failure) or a refresh pull request that could not be opened or updated (the branch is pushed and build.yml
//   dispatched before the exit); an SLO report whose read stayed failing, or whose figures are incomplete (a gap,
//   a search that failed): what it prints is then marked `Incomplete`; 2 a usage error, a jobs listing that is not
//   complete, or a graph the projection cannot read (named by job).

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ghRunner, repoFromRemote } from "./lib/ci-run-outcomes/fetch.ts";
import { GraphError, loadGraph, runningIds } from "./lib/ci-budget/graph.ts";
import {
  parseBudget,
  parseDurations,
  SchemaError,
  serializeDurations,
  type DurationsFile,
} from "./lib/ci-budget/data.ts";
import {
  failureText,
  measureSlos,
  renderSlos,
  warningsOf,
  WORKFLOW,
  type SloReport,
} from "./lib/ci-budget/slo-report.ts";
import {
  planRefresh,
  publishRefresh,
  ReadLimitError,
  RefreshError,
  REFRESH_BRANCH,
  REFRESH_PATH,
  sampleWindow,
  type Io,
  type Refusal,
  type RefreshPlan,
  type Window,
} from "./lib/ci-budget/refresh.ts";
import { checkedContexts } from "./lib/ci-budget/tiers.ts";
import { fetchApi } from "./lib/release-pr.ts";
import { repoRoot } from "./lib/ts-scope.ts";

const PREFIX = "ci-durations-refresh:";
const MODES = ["--seed", "--check-only", "--pr", "--slo-report"] as const;
type Mode = (typeof MODES)[number];
const WINDOW_FLAGS: readonly string[] = ["--since", "--until"];
const WEEK_MS = 7 * 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z)?$/;

const USAGE = [
  "usage: ci-durations-refresh.ts (--seed | --check-only | --pr | --slo-report) [--since <date|ts>] [--until <date|ts>] [--help]",
  "  --seed        measure and write ci/ci-durations.json in the working tree; no pull request",
  "  --check-only  measure and print the drift and age triggers; write nothing",
  "  --pr          when a trigger holds, open or update the refresh PR and dispatch build.yml on it",
  "  --slo-report  print the measured CI SLOs of build.yml and append them to GITHUB_STEP_SUMMARY",
  "  --since/--until  the window of --slo-report: YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ (default: 7 days up to now)",
  "environment: GH_TOKEN or GITHUB_TOKEN; GITHUB_REPOSITORY (default: origin); GITHUB_API_URL, GITHUB_SERVER_URL",
].join("\n");

class UsageError extends Error {}

interface Args {
  readonly mode: Mode | "help";
  readonly since: string | undefined;
  readonly until: string | undefined;
}

function parseArgs(argv: readonly string[]): Args {
  if (argv.includes("--help")) return { mode: "help", since: undefined, until: undefined };
  const modes: Mode[] = [];
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if ((MODES as readonly string[]).includes(arg)) {
      modes.push(arg as Mode);
    } else if (WINDOW_FLAGS.includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError(`${arg} needs a value`);
      values.set(arg, value);
      index += 1;
    } else {
      throw new UsageError(`unknown argument '${arg}'`);
    }
  }
  if (modes.length !== 1) {
    throw new UsageError("choose exactly one of --seed, --check-only, --pr, --slo-report");
  }
  if (modes[0] !== "--slo-report" && values.size > 0) {
    throw new UsageError("--since and --until belong to --slo-report");
  }
  return { mode: modes[0], since: values.get("--since"), until: values.get("--until") };
}

/** A window edge as given, checked: YYYY-MM-DD or a UTC timestamp. Undefined when absent. */
function windowEdge(name: string, text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (!DATE.test(text) || Number.isNaN(Date.parse(text))) {
    throw new UsageError(`${name} takes YYYY-MM-DD or a UTC timestamp, got '${text}'`);
  }
  return text;
}

/** A UTC timestamp without milliseconds, the form the search qualifiers take. */
const stamp = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function originRepo(): string | undefined {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return repoFromRemote(url);
  } catch {
    return undefined;
  }
}

const say = (line: string): void => void process.stdout.write(`${PREFIX} ${line}\n`);

function report(
  window: Window,
  plan: RefreshPlan,
  ids: readonly string[],
  current: DurationsFile | null,
): void {
  const readable = window.runs.filter((r) => !window.unreadable.includes(r.id));
  const ranges = readable.map((r) => r.id);
  const listed = window.listings
    .map((l) => `${l.event} ${l.runs.length} in ${l.pages} page(s)`)
    .join(", ");
  const list = (items: readonly string[]): string =>
    items.length === 0 ? "none" : items.join(", ");
  say(`listed runs: ${listed}`);
  say(
    ranges.length === 0
      ? "window: no readable run"
      : `window: ${window.runs.length} kept runs, ${readable.length} readable, ids ${Math.min(...ranges)}..${Math.max(...ranges)}, created ${window.runs[window.runs.length - 1].created_at}..${window.runs[0].created_at}`,
  );
  say(`unreadable runs (not sampled): ${list(window.unreadable.map(String))}`);
  say(`measured ${Object.keys(plan.measured).length} of ${new Set(ids).size} checked-tier jobs`);
  const sizes = new Map<number, number>();
  for (const m of Object.values(plan.measured)) sizes.set(m.n, (sizes.get(m.n) ?? 0) + 1);
  const dist = [...sizes.keys()].sort((a, b) => b - a).map((n) => `${n}:${sizes.get(n)}`);
  say(`n distribution (n:jobs): ${dist.join(" ") || "none"}`);
  say(`under 20 samples: ${list(plan.thin.map((t) => `${t.id} (n ${t.n})`))}`);
  say(`unsampled (entry kept): ${list(plan.unsampled)}`);
  const without = [...new Set(ids)].filter((id) => plan.next.jobs[id] === undefined);
  say(`no entry in the file (add a provisional one): ${list(without)}`);
  say(`pruned (in no checked tier): ${list(plan.pruned)}`);
  say(`drift: ${list(plan.drift)}`);
  say(`age trigger: ${plan.aged === null ? "no" : `oldest measured_at ${plan.aged}`}`);
}

async function run(mode: Mode, env: NodeJS.ProcessEnv): Promise<number> {
  const root = repoRoot();
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || "";
  if (token === "") throw new UsageError("GH_TOKEN or GITHUB_TOKEN is required");
  const repo = env.GITHUB_REPOSITORY || originRepo();
  if (repo === undefined)
    throw new UsageError("no GITHUB_REPOSITORY, and origin is not a GitHub remote");
  const read = (rel: string): string | null => {
    const file = path.join(root, rel);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const graph = loadGraph(read);
  const ids = checkedContexts().flatMap((ctx) => runningIds(graph, ctx));
  const currentText = read(REFRESH_PATH);
  const current = currentText === null ? null : parseDurations(currentText);
  const io: Io = {
    api: fetchApi(env.GITHUB_API_URL || "https://api.github.com", token),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  const window = await sampleWindow(io, repo);
  const plan = planRefresh({ window, ids, current, nowMs: Date.now() });
  report(window, plan, ids, current);
  if (mode === "--seed") {
    writeFileSync(path.join(root, REFRESH_PATH), serializeDurations(plan.next));
    say(`wrote ${REFRESH_PATH} with ${Object.keys(plan.next.jobs).length} entries`);
    return 0;
  }
  if (mode === "--check-only") {
    say(plan.triggered ? "would refresh: yes" : "would refresh: no");
    return 0;
  }
  if (!plan.triggered) {
    say("no refresh: no drift and no age trigger");
    return 0;
  }
  const serverUrl = env.GITHUB_SERVER_URL || "https://github.com";
  const published = await publishRefresh(io, repo, plan, window, serverUrl);
  for (const line of published.lines) say(line);
  if (published.refusal !== null) {
    notifyRefusal(published.refusal, env.GITHUB_STEP_SUMMARY);
    throw new RefreshError(
      `the refresh pull request could not be opened or updated (${published.refusal.reason}); ${REFRESH_BRANCH} is pushed and build.yml is dispatched on it: open ${published.refusal.url} to deliver it`,
    );
  }
  return 0;
}

/** The notices of a refused refresh PR (R46): a warning annotation and a step summary block, as scripts/lib/release-pr.ts. */
function notifyRefusal(refusal: Refusal, summaryFile: string | undefined): void {
  const encode = (text: string): string =>
    text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const message = `The refresh pull request could not be opened or updated (${refusal.reason}); open ${refusal.url} to deliver it`;
  process.stdout.write(`::warning title=CI durations refresh not delivered::${encode(message)}\n`);
  if (summaryFile) {
    appendFileSync(
      summaryFile,
      [
        "### CI durations refresh",
        "",
        `The refresh branch \`${REFRESH_BRANCH}\` is pushed and build.yml is dispatched on it, but the refresh pull request could not be opened or updated (${refusal.reason}). [Open the comparison](${refusal.url}) to deliver it by hand. This run fails until the refresh is delivered (spec 0147 R46).`,
        "",
      ].join("\n"),
    );
  }
}

/**
 * Prints the SLO lines on stdout (prefixed, the warnings as workflow commands) and appends them to the step summary.
 * A report that is incomplete is printed the same way, its `Incomplete:` line marking it.
 */
function emitSlo(
  lines: readonly string[],
  warnings: readonly string[],
  summaryFile: string | undefined,
): void {
  for (const line of lines)
    process.stdout.write(line === "" ? `${PREFIX}\n` : `${PREFIX} ${line}\n`);
  for (const warning of warnings) process.stdout.write(`${warning}\n`);
  if (summaryFile) {
    appendFileSync(
      summaryFile,
      `### CI SLOs of ${WORKFLOW} (spec 0147 R48)\n\n${lines.join("\n")}\n\n`,
    );
  }
}

/**
 * The SLO report (R48): reads the build.yml runs of the window and prints their table. A breach warns and exits 0.
 * A read that stays failing, or a gap, prints what was read marked incomplete and exits 1. Loads no CI graph.
 */
async function runSloReport(args: Args, env: NodeJS.ProcessEnv): Promise<number> {
  const repo = env.GITHUB_REPOSITORY || originRepo();
  if (repo === undefined) {
    throw new UsageError("no GITHUB_REPOSITORY, and origin is not a GitHub remote");
  }
  const until = windowEdge("--until", args.until) ?? stamp(Date.now());
  const since = windowEdge("--since", args.since) ?? stamp(Date.parse(until) - WEEK_MS);
  if (Date.parse(since) > Date.parse(until)) throw new UsageError("--since is after --until");
  const budget = parseBudget(readFileSync(path.join(repoRoot(), "ci/ci-budget.yml"), "utf8"));
  const summaryFile = env.GITHUB_STEP_SUMMARY || undefined;
  const io = {
    runner: ghRunner,
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    baseDelayMs: 1000,
  };
  let report: SloReport;
  try {
    report = await measureSlos({ repo, since, until, budget, io });
  } catch (error) {
    const lines = [
      `Incomplete: the runs of ${WORKFLOW} could not be read (${failureText(error)}), so no figure is printed.`,
    ];
    emitSlo(lines, [], summaryFile);
    return 1;
  }
  emitSlo(renderSlos(report), warningsOf(report), summaryFile);
  return report.incomplete.length > 0 ? 1 : 0;
}

async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${PREFIX} ${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (args.mode === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  try {
    if (args.mode === "--slo-report") return await runSloReport(args, env);
    return await run(args.mode, env);
  } catch (error) {
    if (
      error instanceof UsageError ||
      error instanceof ReadLimitError ||
      error instanceof GraphError
    ) {
      process.stderr.write(`${PREFIX} ${error.message}\n`);
      return 2;
    }
    if (error instanceof RefreshError || error instanceof SchemaError) {
      process.stderr.write(`${PREFIX} ${error.message}\n`);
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
  try {
    process.exitCode = await main(process.argv.slice(2), process.env);
  } catch (error) {
    process.stderr.write(
      `${PREFIX} internal error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
