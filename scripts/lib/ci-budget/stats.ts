// stats.ts — the percentile and the trigger rules of the CI duration budget (spec 0147 R39, R44, R46).
//
// Usage: imported by scripts/lib/ci-budget/refresh.ts and scripts/ci-budget-check.ts (never run directly).
// Method: percentile() is nearest rank, the value of rank ceil(q * n) in ascending order, with no
//   interpolation, so every reported figure is a duration some run really took (R39).
// drifted(): the p90 of a job moved by more than 30 s AND by more than 15 % of the recorded value (R46).
//   Both thresholds are strict. The test is written without a division, so a recorded value of 0 drifts
//   exactly when the move exceeds 30 s.
// stale(): the instant is more than `days` days before `nowMs` (strict). R46 uses 23 days for the refresh
//   trigger and R44 uses 30 days for the PR-time warning.
// Finding format: none; these functions return values only.

export const DRIFT_SECONDS = 30;
export const DRIFT_RATIO = 0.15;
export const REFRESH_AGE_DAYS = 23;
export const WARN_AGE_DAYS = 30;

const DAY_MS = 86_400_000;

/** Nearest-rank percentile of a non-empty sample; `q` is a fraction in (0, 1]. */
export function percentile(values: readonly number[], q: number): number {
  if (values.length === 0) throw new RangeError("percentile of an empty sample");
  if (!(q > 0 && q <= 1)) throw new RangeError(`quantile ${q} is outside (0, 1]`);
  const sorted = [...values].sort((a, b) => a - b);
  // toFixed strips the binary noise of q * n (0.9 * 10 is exact, other products may not be).
  const rank = Math.ceil(Number((q * sorted.length).toFixed(9)));
  return sorted[rank - 1];
}

/** R46 drift: the move of a p90 exceeds both 30 seconds and 15 % of the recorded value. */
export function drifted(recorded: number, measured: number): boolean {
  const move = Math.abs(measured - recorded);
  return move > DRIFT_SECONDS && move > DRIFT_RATIO * recorded;
}

/** True when `measuredAt` (an ISO-8601 instant) is more than `days` days before `nowMs`. */
export function stale(measuredAt: string, nowMs: number, days: number): boolean {
  return nowMs - Date.parse(measuredAt) > days * DAY_MS;
}
