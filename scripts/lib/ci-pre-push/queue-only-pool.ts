// queue-only-pool.ts — the bounded pool, the host runner and the interruption of `ci:queue-only` (spec 0279 R24e, R24f).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly).
// Exit: none. runPool resolves one PoolResult per started capability, in finish order. An interruption (SIGINT,
//   SIGTERM, SIGHUP: a closed terminal) kills every running process group, stops the pool from starting more, and
//   runs the cleanup, then the caller exits 1.
// Finding format: none. The output of a capability goes to its log file only (R24f); the console lines are
//   printed by queue-only.ts through queue-only-report.ts.
//
// Tasks run as `task ci:<id>` through an argument array, never a shell. POSIX: each task is a process group
// (detached) killed as a whole with SIGKILL; win32: taskkill /T /F.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { taskEnv } from "./run.ts";
import { classifyOutput, type Mode } from "./queue-only-judge.ts";
import type { Runner, RunOutcome, Status } from "./queue-only-types.ts";

/** What one finished capability left behind: its exit code, whether the timeout killed it, its time and log. */
export interface PoolResult {
  id: string;
  code: number;
  timedOut: boolean;
  seconds: number;
  logPath: string;
}

/** One capability's final status after its run: the raw result, reclassified by classifyOutput (R24d7). */
export interface Outcome {
  id: string;
  status: Status;
  /** The failure or skip reason: timeout, not-linux, exit <code>, linux-only-suites; "" when passed. */
  reason: string;
  detail: string;
  seconds: number;
  logPath: string;
}

/** Classifies one finished run (exit code, timeout, log text) into passed, failed or skipped (R24d7, R24g). */
export function settle(r: PoolResult, log: string, mode: Mode): Outcome {
  const base = { id: r.id, seconds: r.seconds, logPath: r.logPath };
  if (r.timedOut)
    return {
      ...base,
      status: "failed",
      reason: "timeout",
      detail: "the capability exceeded --timeout",
    };
  const cls = classifyOutput(log, mode, r.code);
  if (cls === "not-linux")
    return {
      ...base,
      status: "failed",
      reason: "not-linux",
      detail: "the output has the NOTICE of a non-Linux run",
    };
  if (cls === "linux-only-suites")
    return {
      ...base,
      status: "skipped",
      reason: "linux-only-suites",
      detail:
        "the golden suites skip themselves off Linux, so the green exit checked nothing: re-run with --linux",
    };
  if (r.code !== 0) return { ...base, status: "failed", reason: `exit ${r.code}`, detail: "" };
  return { ...base, status: "passed", reason: "", detail: "" };
}

export interface HostRunnerOptions {
  cwd: string;
  /** Exported as BASE_REF: the merge-base SHA computed on the host (R8e). */
  baseRef: string;
  /** Seconds before the whole process group is killed (R24e). */
  timeoutS: number;
  env?: NodeJS.ProcessEnv;
}

const running = new Set<ChildProcess>();
let stopping = false;

/** True once an interruption has been received: no further capability starts. */
export function isStopping(): boolean {
  return stopping;
}

function killGroup(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "ESRCH")) throw err;
  }
}

/** Kills the process group of every running host capability (R24e). Sets the stop flag first. */
export function killAll(): void {
  stopping = true;
  for (const child of running) if (child.pid !== undefined) killGroup(child.pid);
}

/**
 * Runs `ids` with at most `size` at once, in the given order. `onDone` is called as each capability finishes; a
 * stop request (installSignalHandlers) starts no further capability.
 */
export async function runPool(
  ids: readonly string[],
  size: number,
  runner: Runner,
  onDone: (r: PoolResult) => void,
  logDir: string,
): Promise<PoolResult[]> {
  const queue = [...ids];
  const results: PoolResult[] = [];
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined && !stopping; id = queue.shift()) {
      const logPath = path.join(logDir, `${id}.log`);
      const started = Date.now();
      const out: RunOutcome = await runner(id, logPath);
      const r: PoolResult = {
        id,
        code: out.code,
        timedOut: out.timedOut,
        seconds: (Date.now() - started) / 1000,
        logPath,
      };
      results.push(r);
      onDone(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, size), queue.length) }, worker));
  return results;
}

/**
 * The runner of host mode: `task ci:<id>` in `cwd` with the environment of taskEnv (draftRelax false, BASE_REF the
 * merge-base SHA, no GIT_* variable), output to `logPath`, killed as a group at the timeout.
 */
export function hostRunner(o: HostRunnerOptions): Runner {
  return (id, logPath) =>
    new Promise<RunOutcome>((resolve) => {
      const log = fs.openSync(logPath, "w");
      const posix = process.platform !== "win32";
      let timedOut = false;
      let settled = false;
      const child = spawn("task", [`ci:${id}`], {
        cwd: o.cwd,
        env: taskEnv(id, { cwd: o.cwd, baseRef: o.baseRef, draftRelax: false, env: o.env }),
        stdio: ["ignore", log, log],
        detached: posix,
        windowsHide: true,
      });
      running.add(child);
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid !== undefined) killGroup(child.pid);
      }, o.timeoutS * 1000);
      const finish = (code: number): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        running.delete(child);
        fs.closeSync(log);
        resolve({ code, timedOut });
      };
      child.on("error", (err) => {
        fs.appendFileSync(logPath, `could not start 'task ci:${id}': ${err.message}\n`);
        finish(127);
      });
      child.on("close", (code) => finish(code ?? 1));
    });
}

/** The signals that stop `ci:queue-only`; SIGHUP is a closed terminal, which leaves detached groups running otherwise. */
const STOP_SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * Installs the handlers of STOP_SIGNALS: kills every running group, runs `cleanup` (the container removal of
 * --linux), then exits 1. Returns the function that removes the handlers.
 */
export function installSignalHandlers(
  cleanup: () => Promise<void>,
  log: (line: string) => void,
): () => void {
  const onSignal = (sig: NodeJS.Signals): void => {
    log(`ci-queue-only: interrupted by ${sig}: killing the running capabilities`);
    killAll();
    cleanup()
      .catch(() => undefined)
      .then(() => process.exit(1));
  };
  const listeners = STOP_SIGNALS.map((sig) => {
    const listener = (): void => onSignal(sig);
    process.on(sig, listener);
    return { sig, listener };
  });
  return () => {
    for (const { sig, listener } of listeners) process.off(sig, listener);
  };
}
