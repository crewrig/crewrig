// skip-clock.ts — an `--import` preload that waits out named `setTimeout` delays without waiting
// (a sibling of fast-clock.ts, which divides every delay of 1 s or more instead). The delays are the
// query of the preload's own URL: `skip-clock.ts?ms=300`, or `skip-clock.ts?ms=300,10000` for several.
//
// A `setTimeout` armed with one of those delays fires after KEEP_FRACTION of it (300 ms fires after
// 15 ms, 10 s after 500 ms, so an answer that arrives within half a second still wins its race). When
// it fires, `Date.now` is moved forward by the part of the delay that was skipped, so code that polls
// the clock sees the whole delay pass, and the callback runs with the arguments its caller gave. Every
// other timer, `setInterval`, `setImmediate` and `Date.now` call is untouched (`new Date()` is not moved).
// The object returned is the real timer: clearTimeout cancels it, and a cancelled timer never fires,
// so it never moves the clock.
//
// Usage: node --import <this file as a file: URL with ?ms=N> <script> ...
// A URL that names no delay is refused at load: a list that skips nothing must not pass silently.

const KEEP_FRACTION = 0.05;

function delaysOf(href: string): ReadonlySet<number> {
  const raw = new URL(href).searchParams.get("ms") ?? "";
  const delays = raw.split(",").map((part) => Number(part));
  if (!delays.every((ms) => Number.isInteger(ms) && ms > 0)) {
    throw new Error(
      `skip-clock: the URL must name the delays to skip, e.g. skip-clock.ts?ms=300 (got "${raw}")`,
    );
  }
  return new Set(delays);
}

const skipped = delaysOf(import.meta.url);
const realSetTimeout = globalThis.setTimeout;
const realDateNow = Date.now;
/** The milliseconds the skipped timers have moved the clock forward so far. */
let moved = 0;

const virtualNow = (): number => realDateNow() + moved;

function skippingSetTimeout(this: unknown, ...args: unknown[]): unknown {
  const [callback, delay, ...rest] = args;
  if (typeof callback !== "function" || typeof delay !== "number" || !skipped.has(delay)) {
    return Reflect.apply(realSetTimeout, this, args);
  }
  // Due on the moved clock. Overlapping skipped timers share one due time, so each moves it at most once.
  const due = virtualNow() + delay;
  const wait = Math.max(1, Math.round(delay * KEEP_FRACTION));
  return Reflect.apply(realSetTimeout, this, [
    function fired(this: unknown): void {
      const short = due - virtualNow();
      if (short > 0) moved += short;
      Reflect.apply(callback, this, rest);
    },
    wait,
  ]);
}

globalThis.setTimeout = Object.assign(
  skippingSetTimeout,
  realSetTimeout,
) as typeof globalThis.setTimeout;
Date.now = virtualNow;

export {};
