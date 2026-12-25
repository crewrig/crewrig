// #2431: the collapse of closure gaps into `paths:` globs (gap-collapse.ts) and the plan of every capability
// (gap-globs.ts): losslessness at fraction 1, the `dir/**` and `dir/*` conditions, the class A / B split at 50 lines.
// Pure: the tracked files and their text are in memory.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import { collapseGaps, matchedBy, trackedIndex } from "../lib/test-select/gap-collapse.ts";
import { A_MAX_LINES, planGapGlobs, type CapInput } from "../lib/test-select/gap-globs.ts";
import { accountScans, scanFacts, type ScanAccount } from "../lib/test-select/gap-scans.ts";
import type { ScanWaiver } from "../lib/test-select/gap-tables.ts";
import { R17_COMPANIONS, ROOT_TASKFILE } from "../lib/test-select/gap-units.ts";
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
    cap: { id: "cap", paths: [entry], marked: [], reads: [], entries: [entry] },
  };
}

test("class A holds up to 50 lossless lines; one more makes the capability class B: its directory cover is added", () => {
  assert.equal(A_MAX_LINES, 50);
  const plans = [A_MAX_LINES, A_MAX_LINES + 1].map((n) => {
    const m = manyDirs(n);
    const ctx = createEdgeContext(m.files, (f) => m.text[f], []);
    return planGapGlobs({ files: m.files, ctx, caps: [m.cap] }).caps[0];
  });

  const [a, b] = plans;

  assert.deepEqual([a?.cls, a?.added.length], ["A", 50]);
  assert.equal(b?.cls, "B");
  assert.deepEqual(
    b?.added.map((g) => g.cls),
    Array(51).fill("B"),
    "one `dir/**` per directory: the 75% collapse, added to the paths",
  );
  assert.ok(
    b?.added.every((g) =>
      g.provenance.startsWith("class B, 75% directory cover; code edge: entry "),
    ),
    "each class B glob names its cover and its code edge",
  );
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

/** Two-entry fixture: each entry imports its own file, so the members of a shard group gain different gaps. */
function twoEntries(): { files: string[]; text: Record<string, string>; members: CapInput[] } {
  const text: Record<string, string> = {
    "x/a.ts": "export const a = 1;\n",
    "y/c.ts": "export const c = 1;\n",
    "scripts/tests/base.test.ts": "export {};\n",
    "scripts/tests/e1.test.ts": 'import "../../x/a.ts";\n',
    "scripts/tests/e2.test.ts": 'import "../../y/c.ts";\n',
  };
  const member = (id: string, entry: string): CapInput => ({
    id,
    paths: ["scripts/tests/base.test.ts"],
    marked: [],
    reads: [],
    entries: [entry],
  });
  return {
    files: Object.keys(text),
    text,
    members: [
      member("crewrig-launcher-ts", "scripts/tests/e1.test.ts"),
      member("crewrig-launcher-ts-b", "scripts/tests/e2.test.ts"),
    ],
  };
}

test("a shard group gets identical additions: each member the union of the members' globs, in the same order", () => {
  const m = twoEntries();
  const ctx = createEdgeContext(m.files, (f) => m.text[f], []);

  const [first, second] = planGapGlobs({ files: m.files, ctx, caps: m.members }).caps;
  const list = (c: typeof first): string[] => (c?.added ?? []).map((a) => `${a.cls} ${a.glob}`);

  assert.deepEqual(list(first), list(second), "the members share one list");
  assert.ok(
    list(first).includes("A x/**") && list(first).includes("A y/**"),
    list(first).join("\n"),
  );
  assert.equal(first?.cls, "A");
  assert.equal(second?.cls, "A");
  const note = first?.added.find((a) => a.glob === "y/**")?.provenance ?? "";
  assert.match(
    note,
    /^shard group \(crewrig-launcher-ts, crewrig-launcher-ts-b\): code edge: entry scripts\/tests\/e2\.test\.ts/,
  );
});

test("a shard group with one class B member is class B for every member, and adds no class A path", () => {
  // Each member has its own entry and its own directories (manyDirs fixes its entry, so the two are built apart).
  const dirsOf = (
    entry: string,
    prefix: string,
    n: number,
  ): { files: string[]; text: Record<string, string>; cap: CapInput } => {
    const text: Record<string, string> = {};
    let imports = "";
    for (let i = 0; i < n; i++) {
      text[`${prefix}${i}/f.ts`] = "export const f = 1;\n";
      imports += `import "../../${prefix}${i}/f.ts";\n`;
    }
    text[entry] = imports;
    return {
      files: Object.keys(text),
      text,
      cap: { id: "", paths: [entry], marked: [], reads: [], entries: [entry] },
    };
  };
  const big = dirsOf("scripts/tests/big.test.ts", "b", A_MAX_LINES + 1);
  const small = dirsOf("scripts/tests/small.test.ts", "s", 2);
  const members: CapInput[] = [
    { ...big.cap, id: "crewrig-launcher-ts" },
    { ...small.cap, id: "crewrig-launcher-ts-b" },
  ];
  const files = [...big.files, ...small.files];
  const text = { ...big.text, ...small.text };
  const ctx = createEdgeContext(files, (f) => text[f], []);

  const plan = planGapGlobs({ files, ctx, caps: members }).caps;

  assert.deepEqual(
    plan.map((c) => c.cls),
    ["B", "B"],
  );
  assert.deepEqual(
    plan.map((c) => c.added.filter((a) => a.cls === "A").length),
    [0, 0],
  );
  assert.ok((plan[1]?.added.length ?? 0) > 0, "the small member carries the union's class B globs");
  assert.deepEqual(
    plan[0]?.added.map((g) => g.glob),
    plan[1]?.added.map((g) => g.glob),
    "both members get the same globs, in the same order",
  );
});

test("R17 companions: a list that names the root Taskfile gets the companions it does not name literally, as class C", () => {
  const files = [
    ROOT_TASKFILE,
    "taskfiles/ci.yml",
    "scripts/lib/taskfile-tree.ts",
    "scripts/tests/base.test.ts",
  ];
  const text: Record<string, string> = {};
  for (const f of files) text[f] = "";
  const cap: CapInput = {
    id: "reader",
    // taskfiles/** is named literally; scripts/lib/** covers taskfile-tree.ts by glob only (the R17 test reads literals).
    paths: ["scripts/tests/base.test.ts", "taskfiles/**", "scripts/lib/**"],
    marked: [],
    reads: [ROOT_TASKFILE],
    entries: [],
  };
  const ctx = createEdgeContext(files, (f) => text[f], []);

  const [plan] = planGapGlobs({ files, ctx, caps: [cap] }).caps;
  const added = plan?.added ?? [];

  assert.deepEqual(
    added.filter((a) => a.cls === "R").map((a) => a.glob),
    [ROOT_TASKFILE],
  );
  const companions = added.filter((a) => a.cls === "C");
  assert.deepEqual(
    companions.map((a) => a.glob),
    R17_COMPANIONS.filter((c) => c !== "taskfiles/**"),
  );
  assert.ok(
    companions.every((a) => a.provenance.startsWith("R17 companions of the root Taskfile")),
  );
  assert.equal(
    added.length,
    1 + companions.length,
    "no companion is added twice or without the root",
  );
});

test("class S: a scans directive of a closure file is added unless the paths cover the glob by file, with the declaring file as provenance", () => {
  // The globs are built from parts: a rooted wildcard literal in this file would be a pattern read of the ci-parity job
  // (gap-wild.ts). The suite declares three scans; the paths already match the files of one, by another glob text.
  const lib = ["scripts", "lib", "framework-release", "**"].join("/");
  const driver = ["scripts", "framework-release-*.ts"].join("/");
  const named = ["scripts", "lib", "monorepo-release", "**"].join("/");
  const suite = "scripts/tests/e.test.ts";
  const text: Record<string, string> = {
    [suite]: `// test-select: scans ${lib}, ${driver}, ${named}\nexport {};\n`,
    "scripts/lib/framework-release/x.ts": "export {};\n",
    "scripts/framework-release-driver.ts": "export {};\n",
    "scripts/lib/monorepo-release/y.ts": "export {};\n",
  };
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const cap: CapInput = {
    id: "scan-cap",
    paths: [suite, "scripts/lib/monorepo-release/y.ts"],
    marked: [],
    reads: [],
    entries: [suite],
  };
  const scans = accountScans({
    files,
    caps: [{ id: cap.id, paths: cap.paths, closure: [suite] }],
    facts: (f) => scanFacts(f, text[f] ?? ""),
    tables: { patternScanExemptions: {}, scanCoverWaivers: [] },
  });

  const [plan] = planGapGlobs({ files, ctx, caps: [cap], scans }).caps;
  const added = (plan?.added ?? []).filter((a) => a.cls === "S");

  assert.deepEqual(
    added.map((a) => a.glob),
    [lib, driver],
    "the monorepo glob matches only a file the paths already name, so it adds nothing",
  );
  assert.equal(
    added[0]?.provenance,
    `class S, scan declared by ${suite} (spec 0325 R15)`,
    "no line number and no file count",
  );
  assert.equal((plan?.added ?? []).filter((a) => a.glob === named).length, 0);
});

test("class S: a waived (capability, glob) pair adds no path, and a plan without the account adds no scan", () => {
  const glob = ["docs", "**"].join("/");
  const suite = "scripts/tests/e.test.ts";
  const text: Record<string, string> = {
    [suite]: `// test-select: scans ${glob}\nexport {};\n`,
    "docs/a.md": "a\n",
  };
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const cap: CapInput = { id: "c", paths: [suite], marked: [], reads: [], entries: [suite] };
  const account = (waivers: ScanWaiver[]) =>
    accountScans({
      files,
      caps: [{ id: "c", paths: cap.paths, closure: [suite] }],
      facts: (f) => scanFacts(f, text[f] ?? ""),
      tables: { patternScanExemptions: {}, scanCoverWaivers: waivers },
    });
  const globsOf = (scans?: ScanAccount): string[] =>
    (planGapGlobs({ files, ctx, caps: [cap], scans }).caps[0]?.added ?? []).map((a) => a.glob);
  const waiver: ScanWaiver = { capability: "c", glob, class: "k", reason: "r" };

  assert.deepEqual(globsOf(account([])), [glob]);
  assert.deepEqual(globsOf(account([waiver])), []);
  assert.deepEqual(globsOf(undefined), []);
});

test("class B: a directory whose cover reaches 75% becomes `dir/**`; one below it lists its gap file exactly", () => {
  // Fifty-one one-file directories make the unit class B. `t` has three paths matched and its gap file: cover 4 of 4.
  // `w` has one gap file and three unmatched, unrelated files: cover 1 of 4, below 75%.
  const entry = "scripts/tests/cls-b.test.ts";
  const text: Record<string, string> = {};
  const imports: string[] = [];
  for (let i = 0; i <= A_MAX_LINES; i++) {
    text[`d${i}/x.ts`] = "export {};\n";
    imports.push(`import "../../d${i}/x.ts";`);
  }
  text["t/a.ts"] = "export {};\n";
  text["t/m1.ts"] = "export {};\n";
  text["t/m2.ts"] = "export {};\n";
  text["t/m3.ts"] = "export {};\n";
  text["w/a.ts"] = "export {};\n";
  text["w/b.ts"] = "export {};\n";
  text["w/c.ts"] = "export {};\n";
  text["w/d.ts"] = "export {};\n";
  imports.push('import "../../t/a.ts";', 'import "../../w/a.ts";');
  text[entry] = `${imports.join("\n")}\n`;
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const cap: CapInput = {
    id: "cls-b",
    paths: [entry, "t/m1.ts", "t/m2.ts", "t/m3.ts"],
    marked: [],
    reads: [],
    entries: [entry],
  };

  const plan = planGapGlobs({ files, ctx, caps: [cap] }).caps[0];
  const added = plan?.added ?? [];

  // The directory glob is built here, so this file holds no wildcard literal of its own.
  const cover = (dir: string): string => `${dir}/${"*".repeat(2)}`;
  assert.equal(plan?.cls, "B");
  assert.ok(
    added.some((a) => a.cls === "B" && a.glob === cover("t")),
    "the covered directory is a directory glob",
  );
  assert.ok(
    added.some((a) => a.cls === "B" && a.glob === "w/a.ts"),
    "the directory below 75% is its gap file",
  );
  assert.ok(
    !added.some((a) => a.glob === cover("w") || a.glob === `w/${"*"}`),
    "no directory glob over `w`",
  );
  assert.ok(
    added.every((a) => a.cls !== "A"),
    "a class B unit adds no class A path",
  );
});

test("the planner's declarations are data: gap-decls.ts holds no quoted wildcard, so the closure scan reads none of them", () => {
  const src = readFileSync(new URL("../lib/test-select/gap-decls.ts", import.meta.url), "utf8");
  const quoted = src.match(/"[^"\n]*"/g) ?? [];
  assert.deepEqual(
    quoted.filter((q) => q.includes("*")),
    [],
    "wildcard values are in docs/test-selection/gap-declarations.json",
  );
});

test("gap-decls.ts loads its declarations file: the JSON is an edge of the module, and an entry importing the module reaches it", () => {
  const declared = "scripts/lib/test-select/gap-decls.ts";
  const json = "docs/test-selection/gap-declarations.json";
  const entry = "scripts/tests/decl-entry.test.ts";
  const text: Record<string, string> = {
    [declared]: readFileSync(new URL("../lib/test-select/gap-decls.ts", import.meta.url), "utf8"),
    [json]: readFileSync(
      new URL("../../docs/test-selection/gap-declarations.json", import.meta.url),
      "utf8",
    ),
    [entry]: 'import "../lib/test-select/gap-decls.ts";\n',
  };
  const ctx = createEdgeContext(Object.keys(text), (f) => text[f], []);

  assert.ok(
    ctx.edgesOf(declared).expand.has(json),
    "the declarations file is an edge of gap-decls.ts",
  );
  assert.ok(
    ctx.expandedFrom(entry).has(json),
    "an entry that imports gap-decls.ts reaches the declarations file",
  );
});
