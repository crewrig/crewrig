// check-timing-budget.ts — reusable timing-assertion harness (spec 0240 R13-R14,
// spec 0264 delta-03 R22-R25).
//
// Usage:
//   node scripts/check-timing-budget.ts --runs <N> --budget-ms <M> [--expect-exit <code>]
//        [--stdin-file <path>] [--cwd <path>] [--env-tmpdir <NAME>] [--case <label>]
//        -- <node argv…>
//
// Runs `node <node argv…>` N times with the current Node.js binary, timing each
// run from spawn to exit with `performance.now()`, so Node.js start-up is
// included. Each run is measured once. The step fails (exit 1) when the median
// of the N run times is over the budget or, below 5 runs, when any run is over
// it. The median is the middle run for an odd N and the mean of the two middle
// runs for an even N: a few runner spikes in a step of 5 runs or more do not fail
// it, a slowdown that shifts most runs does, and a short step stays strict. The
// step also fails when any run's exit code differs from --expect-exit (default
// 0), whatever the timings. Every run over the budget is printed
//   timing-budget: <script> exceeded <M> ms: measured <t> ms (run <i>/<N>)
// with the trailing label `tolerated` when the step passes. When N >= 5 and the
// step fails on the median, one more line follows:
//   timing-budget: <script> median <m> ms over <N> runs exceeds the <M> ms budget
// Every spawn is killed after max(10 s, 5 x the budget): a killed run has no exit
// status and fails like any wrong exit status. On success it prints min / median /
// max / second-worst. Budgets change only by recalibration (spec 0264 R6): from at
// least 5 green `windows-latest` runs as max(3 x S, 300 ms), rounded up to the next
// 50 ms, S being the largest second-worst run.
//
// --stdin-file <path> feeds that file's bytes to every run's standard input
// (default: no stdin), read once before the first run so file I/O is never timed.
// --cwd <path> runs every child with that directory as its working directory
// (spec 0248 R33: the guard's slow path reads the claim from the hook process's
// current directory, which the harness never set). A relative script path in
// the node argv then resolves against that directory, so pass an absolute one.
// --env-tmpdir <NAME> gives every run a fresh, empty temporary directory
// exported to the child as $NAME and removed afterwards (spec 0243 R15: a hook
// that writes a record must start from an empty usage root each time).
// --case <label> names the measured case (spec 0247 R19, delta-01): every
// report line then reads `timing-budget: <script> [case <label>] …`, so a
// failure names the script, the case, the budget and the measured time.
// Without it, every line is exactly as above.
//
// The budget lives in each CI job's own command line, not in a manifest, so a
// later sub-spec copies the job and states its own budget next to its script.
// Standard library only (spec 0240 R16). Exit codes: 0 pass, 1 budget or exit
// code violated, 2 usage error (`--tolerate` is one, spec 0264 delta-03 R24).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

export interface Options {
  runs: number;
  budgetMs: number;
  expectExit: number;
  argv: string[];
  stdinFile?: string;
  cwd?: string;
  envTmpdir?: string;
  caseLabel?: string;
}

/** What a run receives beyond its argv: stdin bytes, working directory and extra environment. */
export interface RunExtras {
  stdin?: Buffer;
  cwd?: string;
  env?: Record<string, string>;
  /** Wall-clock bound in milliseconds; a run still alive then is killed (status null). */
  timeoutMs?: number;
}

export interface RunResult {
  ms: number;
  status: number | null;
}

/** Wall-clock bound of one spawn: max(10 s, 5 x the budget). */
export function spawnTimeoutMs(budgetMs: number): number {
  return Math.max(10_000, 5 * budgetMs);
}

/** Spawns one run and returns its exit status; injectable for tests. */
export type Runner = (argv: readonly string[], extras?: RunExtras) => number | null;
/** Returns a monotonic timestamp in milliseconds; injectable for tests. */
export type Clock = () => number;

export class UsageError extends Error {}

function positiveInt(flag: string, raw: string | undefined): number {
  const value = Number(raw);
  if (raw === undefined || !Number.isInteger(value) || value < 0) {
    throw new UsageError(`${flag} needs a non-negative integer, got '${raw ?? ""}'`);
  }
  return value;
}

function nonEmpty(flag: string, raw: string | undefined): string {
  if (raw === undefined || raw === "") throw new UsageError(`${flag} needs a value`);
  return raw;
}

/** Parse the command line (without `node` and the script path). */
export function parseArgs(args: readonly string[]): Options {
  const sep = args.indexOf("--");
  if (sep === -1 || sep === args.length - 1) {
    throw new UsageError("missing '-- <node argv…>' naming the script to time");
  }
  const flags = args.slice(0, sep);
  let runs: number | undefined;
  let budgetMs: number | undefined;
  let expectExit = 0;
  let stdinFile: string | undefined;
  let cwd: string | undefined;
  let envTmpdir: string | undefined;
  let caseLabel: string | undefined;
  for (let i = 0; i < flags.length; i += 2) {
    const flag = flags[i];
    const value = flags[i + 1];
    if (flag === "--runs") runs = positiveInt(flag, value);
    else if (flag === "--budget-ms") budgetMs = positiveInt(flag, value);
    else if (flag === "--expect-exit") expectExit = positiveInt(flag, value);
    else if (flag === "--stdin-file") stdinFile = nonEmpty(flag, value);
    else if (flag === "--cwd") cwd = nonEmpty(flag, value);
    else if (flag === "--case") caseLabel = nonEmpty(flag, value);
    else if (flag === "--env-tmpdir") {
      envTmpdir = nonEmpty(flag, value);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envTmpdir)) {
        throw new UsageError(`--env-tmpdir needs an environment variable name, got '${envTmpdir}'`);
      }
    } else throw new UsageError(`unknown option '${flag ?? ""}'`);
  }
  if (runs === undefined || runs < 1) throw new UsageError("--runs <N> (N >= 1) is required");
  if (budgetMs === undefined) throw new UsageError("--budget-ms <M> is required");
  return {
    runs,
    budgetMs,
    expectExit,
    argv: args.slice(sep + 1),
    ...(stdinFile === undefined ? {} : { stdinFile }),
    ...(cwd === undefined ? {} : { cwd }),
    ...(envTmpdir === undefined ? {} : { envTmpdir }),
    ...(caseLabel === undefined ? {} : { caseLabel }),
  };
}

/** The default runner: the current Node.js binary, output discarded. */
export const spawnNode: Runner = (argv, extras = {}) =>
  spawnSync(process.execPath, argv, {
    stdio: [extras.stdin === undefined ? "ignore" : "pipe", "ignore", "ignore"],
    ...(extras.stdin === undefined ? {} : { input: extras.stdin }),
    ...(extras.cwd === undefined ? {} : { cwd: extras.cwd }),
    ...(extras.env === undefined ? {} : { env: { ...process.env, ...extras.env } }),
    ...(extras.timeoutMs === undefined ? {} : { timeout: extras.timeoutMs }),
  }).status;

/** Time `opts.runs` runs of `opts.argv`. */
export function measure(
  opts: Options,
  run: Runner = spawnNode,
  clock: Clock = performance.now.bind(performance),
): RunResult[] {
  const results: RunResult[] = [];
  const stdin = opts.stdinFile === undefined ? undefined : fs.readFileSync(opts.stdinFile);
  const timeoutMs = spawnTimeoutMs(opts.budgetMs);
  // Set-up and clean-up of the per-run directory stay outside the timed span.
  const once = (): RunResult => {
    const dir =
      opts.envTmpdir === undefined
        ? undefined
        : fs.mkdtempSync(path.join(os.tmpdir(), "timing-budget-"));
    const extras: RunExtras = {
      ...(stdin === undefined ? {} : { stdin }),
      ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
      ...(dir === undefined || opts.envTmpdir === undefined
        ? {}
        : { env: { [opts.envTmpdir]: dir } }),
      timeoutMs,
    };
    try {
      const start = clock();
      const status = run(opts.argv, extras);
      return { ms: clock() - start, status };
    } finally {
      if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  for (let i = 0; i < opts.runs; i++) results.push(once());
  return results;
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Turn measured runs into report lines and a verdict (spec 0264 delta-03 R22-R25). */
export function evaluate(
  opts: Options,
  results: readonly RunResult[],
): { ok: boolean; lines: string[] } {
  const name = opts.argv.find((a) => !a.startsWith("-")) ?? opts.argv.join(" ");
  const script = opts.caseLabel === undefined ? name : `${name} [case ${opts.caseLabel}]`;
  const lines: string[] = [];
  const total = results.length;
  const sorted = results.map((r) => r.ms).sort((a, b) => a - b);
  const medianMs = median(sorted);
  const slow = total >= 5 ? medianMs > opts.budgetMs : results.some((r) => r.ms > opts.budgetMs);
  const failed = slow || results.some((r) => r.status !== opts.expectExit);
  const tag = failed ? "" : " tolerated";
  results.forEach((r, i) => {
    const run = `(run ${i + 1}/${total})`;
    if (r.status !== opts.expectExit) {
      lines.push(
        `timing-budget: ${script} exited ${String(r.status)}, expected ${opts.expectExit} ${run}`,
      );
    }
    if (r.ms > opts.budgetMs) {
      lines.push(
        `timing-budget: ${script} exceeded ${opts.budgetMs} ms: measured ${r.ms.toFixed(1)} ms ${run}${tag}`,
      );
    }
  });
  if (failed) {
    if (slow && total >= 5) {
      lines.push(
        `timing-budget: ${script} median ${medianMs.toFixed(1)} ms over ${total} runs exceeds the ${opts.budgetMs} ms budget`,
      );
    }
    return { ok: false, lines };
  }
  const fmt = (n: number): string => n.toFixed(1);
  lines.push(
    `timing-budget: ${script} within ${opts.budgetMs} ms over ${total} runs: ` +
      `min ${fmt(sorted[0] ?? 0)} ms, median ${fmt(medianMs)} ms, max ${fmt(sorted.at(-1) ?? 0)} ms, ` +
      `second-worst ${fmt(sorted.at(-2) ?? sorted[0] ?? 0)} ms`,
  );
  return { ok: true, lines };
}

/** Entry point: returns the process exit code. */
export function main(args: readonly string[], run?: Runner, clock?: Clock): number {
  let opts: Options;
  try {
    opts = parseArgs(args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(
      `timing-budget: ${error.message}\nusage: check-timing-budget.ts --runs <N> --budget-ms <M> [--expect-exit <code>] [--stdin-file <path>] [--cwd <path>] [--env-tmpdir <NAME>] [--case <label>] -- <node argv…>\n`,
    );
    return 2;
  }
  const verdict = evaluate(opts, measure(opts, run, clock));
  const out = verdict.ok ? process.stdout : process.stderr;
  for (const line of verdict.lines) out.write(`${line}\n`);
  return verdict.ok ? 0 : 1;
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  process.exitCode = main(process.argv.slice(2));
}
