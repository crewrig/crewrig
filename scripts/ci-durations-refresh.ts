// ci-durations-refresh.ts — measures the CI job durations and refreshes ci/ci-durations.json (spec 0147 R39, R46).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-durations-refresh.ts <mode> [--help]
//   --seed        measure and write ci/ci-durations.json in the working tree; opens no pull request
//   --check-only  measure, then print the drift and age triggers; writes nothing
//   --pr          when a trigger holds, reset ci/durations-refresh to main, commit the file, open or update the
//                 one refresh pull request and dispatch build.yml on its branch; otherwise open nothing
// Method: lib/ci-budget/refresh.ts (the window of the newest 60 kept build.yml runs, nearest-rank p50 and p90
//   per job over its newest 20 green samples, the two triggers of R46). The re-measurable ids are the jobs of
//   the checked tiers (lib/ci-budget/tiers.ts) that have a sample.
// Environment: GH_TOKEN or GITHUB_TOKEN (required; sent to the API only, never printed); GITHUB_REPOSITORY
//   (default: the origin remote); GITHUB_API_URL (default https://api.github.com); GITHUB_SERVER_URL;
//   GITHUB_STEP_SUMMARY (optional, unused by the seed).
// Output: lines starting with `ci-durations-refresh: `: the window, the unreadable runs, the unsampled ids,
//   the ids under 20 samples, the triggers and the action taken.
// Exit: 0 done (a seed, a check, a refresh pull request, or no trigger); 1 a refresh that cannot measure (no
//   kept run, nothing in the checked tiers has a sample, a schema error, an API failure); 2 a usage error, a
//   jobs listing that is not complete, or a graph the projection cannot read (named by job).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoFromRemote } from "./lib/ci-run-outcomes/fetch.ts";
import { GraphError, loadGraph, runningIds } from "./lib/ci-budget/graph.ts";
import {
  parseDurations,
  SchemaError,
  serializeDurations,
  type DurationsFile,
} from "./lib/ci-budget/data.ts";
import {
  planRefresh,
  publishRefresh,
  ReadLimitError,
  RefreshError,
  REFRESH_PATH,
  sampleWindow,
  type Io,
  type RefreshPlan,
  type Window,
} from "./lib/ci-budget/refresh.ts";
import { checkedContexts } from "./lib/ci-budget/tiers.ts";
import { fetchApi } from "./lib/release-pr.ts";
import { repoRoot } from "./lib/ts-scope.ts";

const PREFIX = "ci-durations-refresh:";
const MODES = ["--seed", "--check-only", "--pr"] as const;
type Mode = (typeof MODES)[number];

const USAGE = [
  "usage: ci-durations-refresh.ts (--seed | --check-only | --pr) [--help]",
  "  --seed        measure and write ci/ci-durations.json in the working tree; no pull request",
  "  --check-only  measure and print the drift and age triggers; write nothing",
  "  --pr          when a trigger holds, open or update the refresh PR and dispatch build.yml on it",
  "environment: GH_TOKEN or GITHUB_TOKEN; GITHUB_REPOSITORY (default: origin); GITHUB_API_URL, GITHUB_SERVER_URL",
].join("\n");

class UsageError extends Error {}

function parseMode(argv: readonly string[]): Mode | "help" {
  if (argv.includes("--help")) return "help";
  const modes = argv.filter((arg): arg is Mode => (MODES as readonly string[]).includes(arg));
  const unknown = argv.filter((arg) => !(MODES as readonly string[]).includes(arg));
  if (unknown.length > 0) throw new UsageError(`unknown argument '${unknown[0]}'`);
  if (modes.length !== 1) throw new UsageError("choose exactly one of --seed, --check-only, --pr");
  return modes[0];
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
  for (const line of await publishRefresh(io, repo, plan, window, serverUrl)) say(line);
  return 0;
}

async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  let mode: Mode | "help";
  try {
    mode = parseMode(argv);
  } catch (error) {
    process.stderr.write(`${PREFIX} ${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (mode === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  try {
    return await run(mode, env);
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2), process.env);
  } catch (error) {
    process.stderr.write(
      `${PREFIX} internal error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
