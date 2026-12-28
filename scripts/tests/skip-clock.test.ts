// skip-clock.test.ts — unit tests of the skip-clock preload (scripts/tests/lib/skip-clock.ts): a named
// delay fires early and moves Date.now by the part it skipped, overlapping skipped timers share one due
// time, every other timer is real, the callback keeps its arguments, clearTimeout cancels without moving
// the clock, and a URL that names no delay is refused. Each case runs in a child process, because the
// preload patches the globals of the process that loads it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const PRELOAD = path.join(import.meta.dirname, "lib", "skip-clock.ts");
const preloadUrl = (query: string): string => `${pathToFileURL(PRELOAD).href}${query}`;

/** Runs `code` in a node child that loads the preload for `query`. */
function child(
  query: string,
  code: string,
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", preloadUrl(query), "-e", code],
    { encoding: "utf8", timeout: 30_000 },
  );
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

/** The one JSON line a child printed, parsed. */
function printed<T>(r: { status: number | null; stdout: string; stderr: string }): T {
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim()) as T;
}

test("a skipped delay fires after a fraction of itself and moves Date.now by the rest", () => {
  const got = printed<{ moved: number; real: number }>(
    child(
      "?ms=300",
      `const t0 = Date.now(), r0 = performance.now();
       setTimeout(() => console.log(JSON.stringify({ moved: Date.now() - t0, real: performance.now() - r0 })), 300);`,
    ),
  );
  assert.ok(got.moved >= 300, JSON.stringify(got));
  assert.ok(got.real < 150, JSON.stringify(got));
});

test("a delay that is not named is real: it waits, and Date.now moves with it", () => {
  const got = printed<{ moved: number; real: number }>(
    child(
      "?ms=300",
      `const t0 = Date.now(), r0 = performance.now();
       setTimeout(() => console.log(JSON.stringify({ moved: Date.now() - t0, real: performance.now() - r0 })), 200);`,
    ),
  );
  assert.ok(got.real >= 190, JSON.stringify(got));
  assert.ok(Math.abs(got.moved - got.real) < 20, JSON.stringify(got));
});

test("the callback of a skipped timer gets the arguments its timer was given", () => {
  const got = printed<unknown[]>(
    child("?ms=300", `setTimeout((a, b) => console.log(JSON.stringify([a, b])), 300, "x", 7);`),
  );
  assert.deepEqual(got, ["x", 7]);
});

test("clearTimeout cancels a skipped timer, and a cancelled timer does not move the clock", () => {
  const r = child(
    "?ms=300",
    `const t0 = Date.now();
     const t = setTimeout(() => console.log("FIRED"), 300);
     clearTimeout(t);
     setTimeout(() => console.log(JSON.stringify({ moved: Date.now() - t0 })), 50);`,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("FIRED"), r.stdout);
  const got = JSON.parse(r.stdout.trim()) as { moved: number };
  assert.ok(got.moved < 150, JSON.stringify(got));
});

test("two overlapping skipped timers share one due time, so the clock moves once", () => {
  const got = printed<{ moved: number }>(
    child(
      "?ms=300",
      `const t0 = Date.now();
       let n = 0;
       const done = () => { n += 1; if (n === 2) console.log(JSON.stringify({ moved: Date.now() - t0 })); };
       setTimeout(done, 300);
       setTimeout(done, 300);`,
    ),
  );
  assert.ok(got.moved >= 300 && got.moved < 400, JSON.stringify(got));
});

test("a list of delays skips each of them", () => {
  const got = printed<{ moved: number; real: number }>(
    child(
      "?ms=300,10000",
      `const t0 = Date.now(), r0 = performance.now();
       setTimeout(() => console.log(JSON.stringify({ moved: Date.now() - t0, real: performance.now() - r0 })), 10000);`,
    ),
  );
  assert.ok(got.moved >= 10000, JSON.stringify(got));
  assert.ok(got.real < 1000, JSON.stringify(got));
});

test("a readiness loop of the install shape sees its whole budget pass in a fraction of it", () => {
  const got = printed<{ polls: number; moved: number; real: number }>(
    child(
      "?ms=300",
      `(async () => {
         const t0 = Date.now(), r0 = performance.now();
         let polls = 0;
         while (Date.now() < t0 + 15000) {
           polls += 1;
           await new Promise((resolve) => setTimeout(resolve, 300));
         }
         console.log(JSON.stringify({ polls, moved: Date.now() - t0, real: performance.now() - r0 }));
       })();`,
    ),
  );
  assert.equal(got.polls, 50, JSON.stringify(got));
  assert.ok(got.moved >= 15000, JSON.stringify(got));
  assert.ok(got.real < 3000, JSON.stringify(got));
});

test("a URL that names no delay is refused when it is loaded", () => {
  const r = child("", `console.log("loaded");`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /skip-clock/);
  assert.ok(!r.stdout.includes("loaded"), r.stdout);
});
