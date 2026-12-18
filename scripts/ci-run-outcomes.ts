// ci-run-outcomes.ts — rates and runner-minutes per outcome class of a workflow's runs (ticket #2414, Part A).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-run-outcomes.ts \
//          [--workflow <file|id>] [--event <name>] [--since <date>] [--until <date>] [--limit <n>] \
//          [--repo <owner/name>] [--concurrency <n>] [--json] [--strict]
//   --workflow build.yml, --event pull_request and --limit 300 (the newest runs) by default; --repo defaults
//   to the GitHub repository of `git remote get-url origin`; --since and --until take YYYY-MM-DD or a UTC
//   timestamp (YYYY-MM-DDTHH:MM:SSZ). Reads through `gh api` JSON endpoints only; writes nothing.
// Classes and their rules: docs/ci-run-outcomes.md. pending and unknown runs enter no rate; a run whose
//   job listing stayed unreadable is a GAP, listed by run id and never classified.
// Exit: 0 read and printed; 1 internal error (gh failed on a 4xx or on the run listing); 2 usage error;
//   3 with --strict when a gap remains (the report is printed first).
// Finding format: every output line starts with `ci-run-outcomes: `; --json prints one JSON document.

import { execFileSync } from "node:child_process";
import { classifyRun, summarize } from "./lib/ci-run-outcomes/classify.ts";
import type { Summary } from "./lib/ci-run-outcomes/classify.ts";
import { readRuns, repoFromRemote } from "./lib/ci-run-outcomes/fetch.ts";
import type { Gap, Observed } from "./lib/ci-run-outcomes/fetch.ts";

const DEFAULT_WORKFLOW = "build.yml";
const DEFAULT_EVENT = "pull_request";
const DEFAULT_LIMIT = 300;
const DEFAULT_CONCURRENCY = 6;
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z)?$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const COLUMNS = [18, 6, 8, 14, 9];
const CONTROL = /[\u0000-\u001f\u007f]/g;

const USAGE = [
  "usage: ci-run-outcomes [--workflow <file|id>] [--event <name>] [--since <date>] [--until <date>]",
  "                       [--limit <n>] [--repo <owner/name>] [--concurrency <n>] [--json] [--strict]",
  "  --workflow     workflow file or id (default build.yml)",
  "  --event        event filter (default pull_request)",
  "  --since/--until  YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ, inclusive",
  "  --limit        newest runs read (default 300)",
  "  --repo         owner/name (default: origin)",
  "  --concurrency  parallel job listings (default 6)",
  "  --json         one JSON document instead of the table",
  "  --strict       exit 3 when a run's job listing stayed unreadable",
];

class UsageError extends Error {}

interface Args {
  readonly workflow: string;
  readonly event: string;
  readonly since: string | undefined;
  readonly until: string | undefined;
  readonly limit: number;
  readonly repo: string | undefined;
  readonly concurrency: number;
  readonly json: boolean;
  readonly strict: boolean;
}

const say = (line: string): void => void process.stdout.write(`ci-run-outcomes: ${line}\n`);
const sayErr = (line: string): void => void process.stderr.write(`ci-run-outcomes: ${line}\n`);

function positiveInt(name: string, text: string): number {
  if (!/^[1-9]\d*$/.test(text))
    throw new UsageError(`${name} takes a positive integer, got '${text}'`);
  return Number(text);
}

function parseDate(name: string, text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (!DATE.test(text) || Number.isNaN(Date.parse(text))) {
    throw new UsageError(`${name} takes YYYY-MM-DD or a UTC timestamp, got '${text}'`);
  }
  return text;
}

function parseArgs(argv: readonly string[]): Args {
  const values = new Map<string, string>();
  const switches = new Set<string>();
  const valued = new Set([
    "--workflow",
    "--event",
    "--since",
    "--until",
    "--limit",
    "--repo",
    "--concurrency",
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json" || arg === "--strict") {
      switches.add(arg);
      continue;
    }
    if (!valued.has(arg)) throw new UsageError(`unknown argument '${arg}'`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value`);
    values.set(arg, value);
    index += 1;
  }
  const since = parseDate("--since", values.get("--since"));
  const until = parseDate("--until", values.get("--until"));
  if (since !== undefined && until !== undefined && Date.parse(since) > Date.parse(until)) {
    throw new UsageError("--since is after --until");
  }
  const repo = values.get("--repo");
  if (repo !== undefined && !REPO.test(repo))
    throw new UsageError(`--repo takes owner/name, got '${repo}'`);
  return {
    workflow: values.get("--workflow") ?? DEFAULT_WORKFLOW,
    event: values.get("--event") ?? DEFAULT_EVENT,
    since,
    until,
    limit: positiveInt("--limit", values.get("--limit") ?? String(DEFAULT_LIMIT)),
    repo,
    concurrency: positiveInt(
      "--concurrency",
      values.get("--concurrency") ?? String(DEFAULT_CONCURRENCY),
    ),
    json: switches.has("--json"),
    strict: switches.has("--strict"),
  };
}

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

const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;
const firstLine = (text: string): string => (text.split("\n")[0] ?? "").replace(CONTROL, "?");

function formatRow(cells: readonly string[]): string {
  return cells
    .map((cell, i) => (i === 0 ? cell.padEnd(COLUMNS[i]) : cell.padStart(COLUMNS[i])))
    .join("");
}

function windowLine(observed: readonly Observed[], limit: number): string {
  if (observed.length === 0) return "window: no run in the window";
  const created = observed.map((o) => o.run.created_at).sort();
  const listed = observed.length;
  const cut = listed >= limit ? ", stopped by --limit" : "";
  return `window: ${created[0]} .. ${created[created.length - 1]} (${listed} runs listed${cut})`;
}

function printTable(
  args: Args,
  repo: string,
  summary: Summary,
  gaps: readonly Gap[],
  observed: readonly Observed[],
): void {
  const range = `since ${args.since ?? "(none)"}, until ${args.until ?? "(none)"}`;
  say(`repo ${repo}, workflow ${args.workflow}, event ${args.event}, ${range}`);
  say(windowLine(observed, args.limit));
  say(formatRow(["class", "runs", "%", "runner-min", "% min"]));
  for (const row of summary.rows) {
    const cells = [
      row.class,
      String(row.runs),
      percent(row.share),
      row.runnerMinutes.toFixed(2),
      percent(row.minuteShare),
    ];
    say(formatRow(cells));
  }
  say(`classified ${summary.classified} runs, ${summary.runnerMinutes.toFixed(2)} runner-minutes`);
  say(`pending ${summary.pending} (in progress, in no rate)`);
  say(`unknown ${summary.unknown} (gap or unclassified conclusion, in no rate)`);
  if (gaps.length === 0) {
    say("GAPS: none");
  } else {
    say(`GAPS: ${gaps.length} run(s) with an unreadable job listing, not counted:`);
    for (const gap of gaps) {
      say(`  run ${gap.runId}  attempts ${gap.attempts}  last error: ${firstLine(gap.lastError)}`);
    }
  }
  say(`complete: ${gaps.length === 0 ? "yes" : "no"}`);
}

function jsonDocument(
  args: Args,
  repo: string,
  summary: Summary,
  gaps: readonly Gap[],
  observed: readonly Observed[],
): string {
  const created = observed.map((o) => o.run.created_at).sort();
  return `${JSON.stringify(
    {
      repo,
      workflow: args.workflow,
      event: args.event,
      since: args.since ?? null,
      until: args.until ?? null,
      limit: args.limit,
      window: {
        listed: observed.length,
        oldest: created[0] ?? null,
        newest: created[created.length - 1] ?? null,
        limitReached: observed.length >= args.limit,
      },
      classes: summary.rows.map((row) => ({
        class: row.class,
        runs: row.runs,
        share: row.share,
        runnerMinutes: row.runnerMinutes,
        minuteShare: row.minuteShare,
      })),
      classified: summary.classified,
      runnerMinutes: summary.runnerMinutes,
      pending: summary.pending,
      unknown: summary.unknown,
      gaps: gaps.map((gap) => ({
        runId: gap.runId,
        attempts: gap.attempts,
        lastError: firstLine(gap.lastError),
      })),
      complete: gaps.length === 0,
    },
    null,
    2,
  )}\n`;
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help")) {
    for (const line of USAGE) say(line);
    return 0;
  }
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    sayErr(`usage: ${error.message} (see --help)`);
    return 2;
  }
  const repo = args.repo ?? originRepo();
  if (repo === undefined) {
    sayErr("usage: origin is not a GitHub remote, pass --repo <owner/name> (see --help)");
    return 2;
  }
  const read = await readRuns({
    repo,
    workflow: args.workflow,
    event: args.event,
    since: args.since,
    until: args.until,
    limit: args.limit,
    concurrency: args.concurrency,
  });
  const runs = read.observed.map((o) => o.run);
  const summary = summarize(
    read.observed.map((o) => ({ class: classifyRun(o.run, o.jobs, runs), jobs: o.jobs })),
  );
  if (args.json) {
    process.stdout.write(jsonDocument(args, repo, summary, read.gaps, read.observed));
  } else {
    printTable(args, repo, summary, read.gaps, read.observed);
  }
  if (args.strict && read.gaps.length > 0) {
    sayErr(`--strict: ${read.gaps.length} run(s) with an unreadable job listing`);
    return 3;
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  sayErr(`internal error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
