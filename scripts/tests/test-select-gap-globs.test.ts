// #2431 PR 1: the collapse of closure gaps into `paths:` globs (gap-collapse.ts) and the plan of every capability
// (gap-globs.ts): losslessness at fraction 1, the `dir/**` and `dir/*` conditions, the class A / B split at 50 lines.
// Pure: the tracked files and their text are in memory.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import { collapseGaps, matchedBy, trackedIndex } from "../lib/test-select/gap-collapse.ts";
import { A_MAX_LINES, planGapGlobs, type CapInput } from "../lib/test-select/gap-globs.ts";
import { globToRegExp } from "../lib/glob-engine.ts";

const matches = (glob: string, files: readonly string[]): string[] =>
  files.filter((f) => globToRegExp(glob).test(f));

test("fraction 1 is lossless: every glob matches only gap files and already matched files, and all gaps are covered", () => {
  const files = [
    "a/x.ts",
    "a/y.ts",
    "a/z.ts",
    "a/sub/q.ts",
    "a/sub/r.ts",
    "b/x.ts",
    "b/y.ts",
    "b/other.ts",
    "c/only.ts",
    "c/skip.ts",
    "d/p/1.ts",
    "d/p/2.ts",
    "d/q/3.ts",
    "d/q/4.ts",
    "d/q/5.ts",
    "root.ts",
    "root2.ts",
    "root3.ts",
  ];
  const tracked = trackedIndex(files);
  const gaps = [
    "a/x.ts",
    "a/y.ts",
    "a/sub/q.ts",
    "b/x.ts",
    "b/y.ts",
    "c/only.ts",
    "d/p/1.ts",
    "d/p/2.ts",
    "d/q/3.ts",
    "root.ts",
    "root2.ts",
  ];
  const matched = new Set(["a/z.ts", "a/sub/r.ts", "d/q/4.ts", "d/q/5.ts", "root3.ts"]);

  const globs = collapseGaps(gaps, matched, tracked, 1);

  const allowed = new Set([...gaps, ...matched]);
  for (const g of globs) {
    for (const f of matches(g.glob, files)) assert.ok(allowed.has(f), `${g.glob} matches ${f}`);
    assert.deepEqual(g.extra, []);
  }
  const reached = new Set(globs.flatMap((g) => matches(g.glob, files)));
  for (const f of gaps) assert.ok(reached.has(f), `${f} is covered`);
  assert.ok(!reached.has("b/other.ts") && !reached.has("c/skip.ts"));
  assert.ok(globs.map((g) => g.glob).includes("a/**"), "a fully covered tree collapses");
  assert.ok(globs.map((g) => g.glob).includes("*"), "root gap files collapse to `*`");
});

test("a 75% directory gets `dir/**` at 0.75 (listing the extra file) and exact files at 1", () => {
  const files = ["d/a.ts", "d/b.ts", "d/c.ts", "d/e.ts"];
  const tracked = trackedIndex(files);
  const gaps = ["d/a.ts", "d/b.ts"];
  const matched = new Set(["d/c.ts"]);

  const lossy = collapseGaps(gaps, matched, tracked, 0.75);
  const exact = collapseGaps(gaps, matched, tracked, 1);

  assert.deepEqual(
    lossy.map((g) => [g.glob, g.extra, g.total]),
    [["d/**", ["d/e.ts"], 4]],
  );
  assert.deepEqual(
    exact.map((g) => g.glob),
    ["d/a.ts", "d/b.ts"],
  );
});

test("`dir/*` needs more than one gap file and a full cover of the direct files; the subtree may stay uncovered", () => {
  const files = ["d/a.ts", "d/b.ts", "d/sub/z.ts", "s/one.ts", "s/two.ts"];
  const tracked = trackedIndex(files);

  const two = collapseGaps(["d/a.ts", "d/b.ts"], new Set(), tracked, 1);
  const single = collapseGaps(["s/one.ts"], new Set(["s/two.ts"]), tracked, 1);

  assert.deepEqual(
    two.map((g) => g.glob),
    ["d/*"],
    "d/sub/z.ts keeps `d/**` out",
  );
  assert.deepEqual(
    single.map((g) => g.glob),
    ["s/**"],
    "a fully covered tree is `dir/**`",
  );
  const lone = collapseGaps(["d/a.ts"], new Set(), tracked, 1);
  assert.deepEqual(
    lone.map((g) => g.glob),
    ["d/a.ts"],
    "one gap file is an exact path",
  );
});

test("matchedBy returns the tracked files a paths list matches", () => {
  const got = matchedBy(["a/**", "b.ts"], ["a/x.ts", "a/y/z.ts", "b.ts", "c.ts"], globToRegExp);

  assert.deepEqual([...got].sort(), ["a/x.ts", "a/y/z.ts", "b.ts"]);
});

/** A capability whose entry imports `n` files, each alone in a directory next to an uncovered sibling. */
function manyDirs(n: number): { files: string[]; text: Record<string, string>; cap: CapInput } {
  const entry = "scripts/tests/e.test.ts";
  const text: Record<string, string> = {};
  let imports = "";
  for (let i = 0; i < n; i++) {
    text[`d${i}/f.ts`] = "export const f = 1;\n";
    text[`d${i}/other.ts`] = "export const o = 1;\n";
    imports += `import "../../d${i}/f.ts";\n`;
  }
  text[entry] = imports;
  return {
    files: Object.keys(text),
    text,
    cap: { id: "cap", paths: [entry], reads: [], entries: [entry] },
  };
}

test("class A holds up to 50 lossless lines; one more makes the capability class B with nothing added", () => {
  assert.equal(A_MAX_LINES, 50);
  const plans = [A_MAX_LINES, A_MAX_LINES + 1].map((n) => {
    const m = manyDirs(n);
    const ctx = createEdgeContext(m.files, (f) => m.text[f], []);
    return planGapGlobs({ files: m.files, ctx, caps: [m.cap] }).caps[0];
  });

  const [a, b] = plans;

  assert.deepEqual([a?.cls, a?.lossless, a?.added.length], ["A", 50, 50]);
  assert.deepEqual([b?.cls, b?.lossless, b?.added.length], ["B", 51, 0]);
  assert.equal(b?.pending.length, 51, "the 75% collapse is listed, never added");
});

test("a capability with no paths has no gap and no plan", () => {
  const m = manyDirs(3);
  const ctx = createEdgeContext(m.files, (f) => m.text[f], []);

  const plan = planGapGlobs({ files: m.files, ctx, caps: [{ ...m.cap, paths: [] }] });

  assert.deepEqual(plan.caps, []);
});

test("a plan's class A globs are lossless over the real closure: they match closure gaps only, never the siblings", () => {
  const m = manyDirs(4);
  const ctx = createEdgeContext(m.files, (f) => m.text[f], []);

  const cap = planGapGlobs({ files: m.files, ctx, caps: [m.cap] }).caps[0];

  const added = (cap?.added ?? []).map((a) => a.glob);
  assert.deepEqual(added, ["d0/f.ts", "d1/f.ts", "d2/f.ts", "d3/f.ts"]);
  for (const g of added) assert.ok(!matches(g, m.files).some((f) => f.endsWith("other.ts")));
});
