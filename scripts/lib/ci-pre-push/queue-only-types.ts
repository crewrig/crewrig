// queue-only-types.ts — the types and the error shared by the modules of `ci:queue-only` (spec 0279 R24).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only*.ts (never run directly).
// Exit: none; QueueOnlyError carries a message that names the cause and the fix, and the entry maps it to exit 1.

/** An error whose message names the cause and the fix; `queueOnlyMain` prints it and exits 1 (R24g). */
export class QueueOnlyError extends Error {}

/** The closed set of skip reasons of R24(d), in the order they are judged; `not-linux` is a `failed` reason, not a skip. */
export type SkipReason =
  | "windows-only"
  | "no-task"
  | "missing-tool"
  | "tool-version"
  | "runtime-version"
  | "network"
  | "shallow-history"
  | "linux-only-suites";

/** How one capability ended (R24d, R24e): the statuses are exactly `passed`, `failed` and `skipped`. */
export type Status = "passed" | "failed" | "skipped";

/** What one runner call returns: the exit code and whether the per-capability timeout killed it. */
export interface RunOutcome {
  code: number;
  timedOut: boolean;
}

/**
 * Runs `task ci:<id>` for one capability and appends its whole output to `logPath` (R24f: the console never
 * sees it). Host mode and container mode (R24i) differ only in the Runner they hand to the pool.
 */
export type Runner = (id: string, logPath: string) => Promise<RunOutcome>;
