// #2599, spec 0325 R21 (a) to (d): the generated paths are the items of a capability's pull-request `paths:` that carry the
// `# gap` mark. Pure: the reading and editing of a list (gap-paths.ts), the findings and the edits of a unit (gap-check.ts),
// the placement of a new generated path (placeMarked, including the fallback of v2-F3), the explanation (gap-explain.ts)
// and the arguments (gap-args.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseGapArgs } from "../lib/test-select/gap-args.ts";
import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import { explainText } from "../lib/test-select/gap-explain.ts";
import {
  editList,
  globOf,
  isMarkedLine,
  addMarked,
  pathListOf,
  placeMarked,
} from "../lib/test-select/gap-paths.ts";
import { replanEdit, unitCheck, writeEdit } from "../lib/test-select/gap-check.ts";
import { type CapInput, type CapPlan, planGapGlobs } from "../lib/test-select/gap-globs.ts";

const ENTRY = "scripts/tests/e.test.ts";

/** A capability `cap` with the pull-request paths `items` (each a line of its list, as written in the capability file). */
function capYaml(items: string[]): string {
  return (
    "capabilities:\n  - id: cap\n    trigger:\n      - on: pull-request\n        branches: [main]\n" +
    `    paths:\n${items.map((i) => `      - ${i}\n`).join("")}    command:\n      - task ci:cap\n`
  );
}

const globsOf = (text: string, id = "cap"): string[] =>
  (pathListOf(text, id)?.items ?? []).map((i) => i.glob);

test("a generated path is an item of the pull-request list that ends with the # gap mark; globOf reads a quoted, single-quoted or bare value", () => {
  const text = capYaml([
    `"${ENTRY}"`,
    `"scripts/a.ts" # gap`,
    "'docs/**'",
    "scripts/b.ts # a hand comment",
  ]);

  const list = pathListOf(text, "cap");

  assert.deepEqual(
    list?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["scripts/a.ts", true],
      ["docs/**", false],
      ["scripts/b.ts", false],
    ],
  );
  assert.equal(globOf('      - "x/y.ts" # gap'), "x/y.ts");
  assert.equal(globOf("      - 'x/y.ts'"), "x/y.ts");
  assert.equal(globOf("      - x/y.ts # note"), "x/y.ts");
  assert.ok(isMarkedLine('      - "x" # gap'));
  assert.ok(isMarkedLine('      - "x" #gap'));
  assert.ok(!isMarkedLine('      - "x" # not gap'));
  assert.equal(pathListOf(text, "absent"), undefined);
});

test("the effective list is the last pull-request trigger's own paths when it has items, else the capability's paths", () => {
  const own = [
    "capabilities:",
    "  - id: cap",
    "    trigger:",
    "      - on: pull-request",
    "        paths:",
    '          - "own.ts" # gap',
    "    paths:",
    '      - "cap.ts"',
    "",
  ].join("\n");
  const none = own.replace('        paths:\n          - "own.ts" # gap\n', "");

  assert.deepEqual(globsOf(own), ["own.ts"]);
  assert.deepEqual(globsOf(none), ["cap.ts"]);
});

test("editList drops the marked items it is given, inserts marked items at the lines it is given, and refuses to drop a hand path", () => {
  const text = capYaml([`"${ENTRY}"`, '"scripts/a.ts" # gap', '"docs/**"']);
  const list = pathListOf(text, "cap");
  const a = list?.items[1]?.line ?? -1;

  const out = editList(text, "cap", {
    drop: [a],
    insert: [{ before: (list?.last ?? 0) + 1, glob: "new/x.ts" }],
  });

  assert.ok(out !== undefined);
  assert.deepEqual(
    pathListOf(out, "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["docs/**", false],
      ["new/x.ts", true],
    ],
  );
  assert.match(out, /^ {6}- "new\/x\.ts" # gap$/m);
  assert.throws(
    () => editList(text, "cap", { drop: [list?.items[0]?.line ?? -1], insert: [] }),
    /is not a marked path of the list/,
    "a hand path is never removed",
  );
  assert.throws(
    () => editList(text, "cap", { drop: [], insert: [{ before: 0, glob: 'bad"glob' }] }),
    /holds a quote/,
  );
});

test("addMarked appends a generated path at the end of the list; an absent capability is undefined", () => {
  const text = capYaml([`"${ENTRY}"`]);

  const out = addMarked(text, "cap", "z/**");

  assert.deepEqual(
    pathListOf(out ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["z/**", true],
    ],
  );
  assert.equal(addMarked(text, "absent", "z/**"), undefined);
});

// The plan of one capability: its entry imports x and y, the hand paths are the entry and x, z is unrelated, and the
// capability's generated path q serves nothing. The full plan adds y (class A, one gap file).
const TEXT = {
  [ENTRY]: 'import "../lib/x.ts";\nimport "../lib/y.ts";\n',
  "scripts/lib/x.ts": "export {};\n",
  "scripts/lib/y.ts": "export {};\n",
  "scripts/lib/z.ts": "export {};\n",
};

function planOf(marked: string[], hand: string[] = []): CapPlan {
  const files = Object.keys(TEXT);
  const ctx = createEdgeContext(files, (f) => TEXT[f as keyof typeof TEXT], []);
  const cap: CapInput = {
    id: "cap",
    paths: [ENTRY, "scripts/lib/x.ts", ...hand],
    marked,
    reads: [],
    entries: [ENTRY],
  };
  const cp = planGapGlobs({ files, ctx, caps: [cap] }).caps[0];
  assert.ok(cp !== undefined);
  return cp;
}

const orderOf =
  (cp: CapPlan) =>
  (glob: string): number | undefined => {
    const i = cp.added.findIndex((a) => a.glob === glob);
    return i < 0 ? undefined : i;
  };

test("unitCheck: an uncovered glob is a finding with its class and provenance; a generated path that serves no need is unneeded", () => {
  const cp = planOf(["scripts/lib/q.ts"]);

  const check = unitCheck("cap", cp, ["scripts/lib/q.ts"], new Set());

  assert.deepEqual(
    check.findings.map((f) => [f.kind, f.glob, f.cls ?? ""]),
    [
      ["uncovered-path", "scripts/lib/y.ts", "A"],
      ["unneeded-path", "scripts/lib/q.ts", ""],
    ],
  );
  assert.deepEqual([...check.unneeded], ["scripts/lib/q.ts"]);
  assert.equal(check.differs, true, "the generated set differs from the full plan");
  assert.equal(
    unitCheck("cap", cp, ["scripts/lib/q.ts"], new Set(["scripts/lib/y.ts"])).findings.length,
    1,
    "a glob a scan finding already names is not repeated",
  );
});

test("unitCheck: a generated path that a hand path covers is no finding, even when no closure file needs it", () => {
  const cp = planOf(["scripts/lib/z.ts"], ["scripts/lib/z*.ts"]);

  const check = unitCheck("cap", cp, ["scripts/lib/z.ts", "scripts/lib/y.ts"], new Set());

  assert.deepEqual(
    check.findings.filter((f) => f.kind === "unneeded-path"),
    [],
    "covered by the hand glob: no unneeded path",
  );
  assert.deepEqual([...check.unneeded], []);
});

test("writeEdit keeps the generated paths that serve a need, removes the unneeded ones and adds the uncovered at their place", () => {
  const cp = planOf(["scripts/lib/q.ts"]);
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/x.ts"', '"scripts/lib/q.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const check = unitCheck("cap", cp, ["scripts/lib/q.ts"], new Set());
  const out = editList(text, "cap", writeEdit(list, check, orderOf(cp)));

  assert.deepEqual(
    pathListOf(out ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["scripts/lib/x.ts", false],
      ["scripts/lib/y.ts", true],
    ],
  );
});

test("replanEdit narrows: a generated path that still serves a need goes, and the full plan is written in its place; a plain write keeps it", () => {
  const cp = planOf(["scripts/lib/**"]);
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/x.ts"', '"scripts/lib/**" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);
  const check = unitCheck("cap", cp, ["scripts/lib/**"], new Set());
  assert.deepEqual(check.findings, [], "the wide glob serves the need of y.ts");

  const kept = editList(text, "cap", writeEdit(list, check, orderOf(cp)));
  const replanned = editList(text, "cap", replanEdit(list, cp));

  assert.equal(
    kept,
    text,
    "a plain write changes nothing: the wide glob covers the gap, and serves a need",
  );
  assert.deepEqual(
    pathListOf(replanned ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["scripts/lib/x.ts", false],
      ["scripts/lib/y.ts", true],
    ],
  );
});

test("placeMarked puts each new generated path before the next marked path of the full plan, and after the previous one", () => {
  const order = (g: string): number | undefined =>
    ["a", "b", "c", "d"].indexOf(g.replace("scripts/lib/", "").replace(".ts", "")) >= 0
      ? ["a", "b", "c", "d"].indexOf(g.replace("scripts/lib/", "").replace(".ts", ""))
      : undefined;
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/b.ts" # gap', '"scripts/lib/d.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const placed = placeMarked(list, new Set(), ["scripts/lib/a.ts", "scripts/lib/c.ts"], order);
  const out = editList(text, "cap", { drop: [], insert: placed });

  assert.deepEqual(
    pathListOf(out ?? "", "cap")?.items.map((i) => i.glob),
    [ENTRY, "scripts/lib/a.ts", "scripts/lib/b.ts", "scripts/lib/c.ts", "scripts/lib/d.ts"],
  );
});

test("placeMarked fallback (v2-F3): a new generated path the full plan does not hold goes after the last kept marked path, else at the end", () => {
  const none = (): undefined => undefined;
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/q.ts" # gap', '"scripts/lib/y.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const kept = editList(text, "cap", {
    drop: [],
    insert: placeMarked(list, new Set(), ["zz/new.ts"], none),
  });
  assert.deepEqual(
    pathListOf(kept ?? "", "cap")?.items.map((i) => i.glob),
    [ENTRY, "scripts/lib/q.ts", "scripts/lib/y.ts", "zz/new.ts"],
  );

  const q = list.items[1]?.line ?? -1;
  const y = list.items[2]?.line ?? -1;
  const afterDropped = placeMarked(list, new Set([y]), ["zz/new.ts"], none);
  assert.deepEqual(
    afterDropped,
    [{ before: q + 1, glob: "zz/new.ts" }],
    "after the last kept marked path",
  );

  const plain = capYaml([`"${ENTRY}"`]);
  const plainList = pathListOf(plain, "cap");
  assert.ok(plainList !== undefined);
  assert.deepEqual(
    placeMarked(plainList, new Set(), ["zz/new.ts"], none),
    [{ before: plainList.last + 1, glob: "zz/new.ts" }],
    "no marked path: the end of the list",
  );
});

test("explainText prints each path's class and provenance, the hand paths, and a generated path the full plan does not hold", () => {
  const cp = planOf(["scripts/lib/q.ts", "scripts/lib/y.ts"]);
  const text = capYaml([
    `"${ENTRY}"`,
    '"scripts/lib/x.ts"',
    '"scripts/lib/y.ts" # gap',
    '"scripts/lib/q.ts" # gap',
  ]);
  const items = pathListOf(text, "cap")?.items ?? [];

  const out = explainText(
    { caps: [cp], dropped: [], wildcardReads: [] },
    new Map([["cap", items]]),
  );
  const lines = out.split("\n");

  assert.equal(lines[0], "## cap: 4 paths, 2 generated (# gap), 2 hand; class A");
  assert.equal(lines[1], `hand ${ENTRY}`);
  assert.equal(lines[2], "hand scripts/lib/x.ts");
  assert.match(
    lines[3] ?? "",
    /^A scripts\/lib\/y\.ts \| code edge: entry scripts\/tests\/e\.test\.ts, chain /,
  );
  assert.equal(
    lines[4],
    "generated scripts/lib/q.ts | not in the full plan: --write --replan removes it",
  );
});

test("parseGapArgs: each mode, and a usage error for every invalid combination", () => {
  assert.deepEqual(parseGapArgs(["--gap-globs"]), { mode: "print" });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--check"]), { mode: "check" });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--write"]), { mode: "write", replan: false });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--write", "--replan"]), {
    mode: "write",
    replan: true,
  });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--write", "--replan", "lin-a"]), {
    mode: "write",
    replan: true,
    capability: "lin-a",
  });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--explain"]), { mode: "explain" });
  assert.deepEqual(parseGapArgs(["--gap-globs", "--explain", "lin-a"]), {
    mode: "explain",
    capability: "lin-a",
  });

  const invalid: string[][] = [
    ["--replan"],
    ["--write", "--check"],
    ["--explain", "--write"],
    ["--check", "--explain"],
    ["--check", "lin-a"],
    ["--write", "lin-a"],
    ["--write", "a", "b"],
    ["--write", "--replan", "a", "b"],
    ["--frobnicate"],
  ];
  for (const args of invalid) assert.ok("error" in parseGapArgs(args), args.join(" "));
});
