// shadow.ts — the shadow block of `ci-paths-gate.ts --all --json` on a pull request (spec 0325 R1, R5).
//
// shadowBlock(opts) runs the shadow computation (lib/test-select/worker.ts) on a worker thread and returns its
// block: {decisions, files, reasons, gaps}. A builder that throws (R5) and a worker that dies or reports no
// result give the fail-safe block instead: every capability selected with reason `fail-safe`, read from the
// reference by this thread when the worker cannot say which capabilities it read, and `error` set. Only a
// timeout abandons the shadow: the empty block with `error: "timeout"`. `files` holds the selected capabilities
// only (its value is "all" when it is every entry), and `gaps` holds a count per capability; the full gap
// listing is not on stdout (gaps.ts gapListing). The main thread arms the timer, so a synchronous hang in the
// worker is bounded too. The caller writes `selected` before it calls this: nothing here can change it.
//
// The timeout is TEST_SELECT_TIMEOUT_MS (milliseconds, a positive integer; default 10000, about 3 times the
// slowest measured run of the scan). A value that is not a positive integer falls back to the default.

import { Worker } from "node:worker_threads";

import {
  capsOf,
  failSafeBlock,
  type CapRef,
  type ChangedInput,
  type ShadowInput,
  type ShadowResult,
} from "../test-select/worker.ts";
import { changedFiles } from "./gate.ts";

export const DEFAULT_TIMEOUT_MS = 10_000;

/** The shadow block as the JSON document carries it. */
export interface ShadowBlock extends ShadowResult {
  /** Set when the shadow did not give its decisions: `timeout`, or the first line of the error that stopped it. */
  error?: string;
}

const EMPTY: ShadowResult = { decisions: {}, files: {}, reasons: {}, gaps: {} };
const WORKER = new URL("../test-select/worker.ts", import.meta.url);

/** The timeout in milliseconds: TEST_SELECT_TIMEOUT_MS when it is a positive integer, else the default. */
export function shadowTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env["TEST_SELECT_TIMEOUT_MS"];
  if (raw === undefined || raw.trim() === "") return DEFAULT_TIMEOUT_MS;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
}

const firstLine = (s: string): string => s.split("\n")[0] ?? "unknown error";

/**
 * The block of a shadow that threw or died before it could report (R5): every capability of the reference
 * selected with reason `fail-safe`. This thread reads the reference, since the worker may have died first.
 * With no readable reference the block is empty, with the error.
 */
function failed(repo: string, error: string): ShadowBlock {
  let caps: CapRef[] = [];
  try {
    caps = capsOf(repo);
  } catch {
    caps = [];
  }
  return { ...failSafeBlock(caps), error };
}

/**
 * Runs the shadow of the repository at `repo` for an event and its base. `workerFile` replaces the worker
 * (a test injects a worker that blocks). Resolves once, never rejects.
 */
export async function shadowBlock(opts: {
  repo: string;
  event: string;
  before: string;
  timeoutMs: number;
  workerFile?: URL | string;
}): Promise<ShadowBlock> {
  const changed: ChangedInput = await changedFiles(opts.event, opts.before);
  return new Promise<ShadowBlock>((resolve) => {
    let worker: Worker;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (block: ShadowBlock): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(block);
    };
    const fail = (error: string): void => {
      if (!settled) finish(failed(opts.repo, error));
    };
    try {
      const input: ShadowInput = { repo: opts.repo, changed };
      worker = new Worker(opts.workerFile ?? WORKER, {
        workerData: { testSelectShadow: true, input },
      });
    } catch (e) {
      fail(firstLine((e as Error).message));
      return;
    }
    timer = setTimeout(() => {
      finish({ ...EMPTY, error: "timeout" });
      void worker.terminate();
    }, opts.timeoutMs);
    worker.once("message", (m: { ok: boolean; result?: ShadowResult; error?: string }) => {
      if (m.ok && m.result !== undefined) {
        finish({ ...m.result, ...(m.error === undefined ? {} : { error: m.error }) });
      } else {
        fail(m.error ?? "unknown error");
      }
      void worker.terminate();
    });
    worker.once("error", (e: Error) => fail(firstLine(e.message)));
    worker.once("exit", (code: number) => fail(`worker exited with code ${code}`));
  });
}
