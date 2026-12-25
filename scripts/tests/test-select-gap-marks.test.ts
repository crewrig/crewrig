// #2599, spec 0325 R21 (a) to (d): the generated paths are the items of a capability's pull-request `paths:` that carry the
// `# gap` mark. Pure: the reading and editing of a list (gap-paths.ts), the findings and the edits of a unit, each member
// of a shard group on its own list (gap-check.ts), the explanation (gap-explain.ts) and the arguments (gap-args.ts).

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
} from "../lib/test-select/gap-paths.ts";
import { type MemberList, writeEdit, replanEdit, unitCheck } from "../lib/test-select/gap-check.ts";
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

/** The hand paths of `TEXT`'s capability: its entry and x. */
const HAND = [ENTRY, "scripts/lib/x.ts"];

/** One member of a unit for the check: its plan's id and coverage, its hand paths, its generated paths and its skipped globs. */
function memberOf(
  cp: CapPlan,
  marked: string[],
  hand: string[] = HAND,
  skip: string[] = [],
): MemberList {
  return {
    id: cp.id,
    file: "ci/capabilities/cap.yml",
    hand,
    marked,
    covered: cp.coveredByHand,
    skip: new Set(skip),
  };
}

test("unitCheck: an uncovered glob is a finding with its class and provenance; a generated path that serves no need is unneeded", () => {
  const cp = planOf(["scripts/lib/q.ts"]);

  const check = unitCheck(cp, [memberOf(cp, ["scripts/lib/q.ts"])]);

  assert.deepEqual(
    check.members[0]?.findings.map((f) => [f.kind, f.glob, f.cls ?? ""]),
    [
      ["unneeded-path", "scripts/lib/q.ts", ""],
      ["uncovered-path", "scripts/lib/y.ts", "A"],
    ],
  );
  assert.equal(check.members[0]?.unneeded, 1);
  assert.equal(check.dirty, true);
  assert.equal(check.differs, true, "the generated set differs from the full plan");
  assert.equal(
    unitCheck(cp, [memberOf(cp, ["scripts/lib/q.ts"], HAND, ["scripts/lib/y.ts"])]).members[0]
      ?.findings.length,
    1,
    "a glob a scan finding already names is not repeated",
  );
});

test("unitCheck: a generated path listed twice is unneeded-path saying so, and a path that a hand path covers is no finding, however often it is listed", () => {
  const cp = planOf(["scripts/lib/y.ts", "scripts/lib/y.ts"]);
  const twice = unitCheck(cp, [memberOf(cp, ["scripts/lib/y.ts", "scripts/lib/y.ts"])]);
  assert.deepEqual(
    twice.members[0]?.findings.map((f) => [f.kind, f.glob, f.twice ?? false]),
    [["unneeded-path", "scripts/lib/y.ts", true]],
  );
  assert.deepEqual(twice.members[0]?.seq, ["scripts/lib/y.ts"], "the write keeps one");

  const hand = planOf(["scripts/lib/z.ts", "scripts/lib/z.ts"], ["scripts/lib/z.ts"]);
  const covered = unitCheck(hand, [
    memberOf(
      hand,
      ["scripts/lib/z.ts", "scripts/lib/z.ts", "scripts/lib/y.ts"],
      [...HAND, "scripts/lib/z.ts"],
    ),
  ]);
  assert.deepEqual(
    covered.members[0]?.findings.filter((f) => f.kind === "unneeded-path"),
    [],
    "equal to a hand path: no finding",
  );
});

test("unitCheck: a generated path that a hand path covers is no finding, even when no closure file needs it", () => {
  const cp = planOf(["scripts/lib/z.ts"], ["scripts/lib/z*.ts"]);

  const check = unitCheck(cp, [
    memberOf(cp, ["scripts/lib/z.ts", "scripts/lib/y.ts"], [...HAND, "scripts/lib/z*.ts"]),
  ]);

  assert.deepEqual(
    check.members[0]?.findings.filter((f) => f.kind === "unneeded-path"),
    [],
    "covered by the hand glob: no unneeded path",
  );
  assert.equal(check.members[0]?.unneeded, 0);
});

test("writeEdit keeps the generated paths that serve a need, removes the unneeded ones and adds the uncovered at their place", () => {
  const cp = planOf(["scripts/lib/q.ts"]);
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/x.ts"', '"scripts/lib/q.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const check = unitCheck(cp, [memberOf(cp, ["scripts/lib/q.ts"])]);
  const out = editList(text, "cap", writeEdit(list, check.members[0]?.seq ?? []));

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
  const check = unitCheck(cp, [memberOf(cp, ["scripts/lib/**"])]);
  assert.deepEqual(check.members[0]?.findings, [], "the wide glob serves the need of y.ts");

  const kept = editList(text, "cap", writeEdit(list, check.members[0]?.seq ?? []));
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

test("writeEdit writes the sequence before the first generated path, and at the end of a list with none; it never writes a hand path", () => {
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/b.ts" # gap', '"scripts/lib/d.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const out = editList(
    text,
    "cap",
    writeEdit(list, [
      "scripts/lib/a.ts",
      "scripts/lib/b.ts",
      "scripts/lib/c.ts",
      "scripts/lib/d.ts",
      ENTRY,
    ]),
  );
  assert.deepEqual(
    pathListOf(out ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["scripts/lib/a.ts", true],
      ["scripts/lib/b.ts", true],
      ["scripts/lib/c.ts", true],
      ["scripts/lib/d.ts", true],
    ],
  );

  const plain = pathListOf(capYaml([`"${ENTRY}"`]), "cap");
  assert.ok(plain !== undefined);
  const added = editList(capYaml([`"${ENTRY}"`]), "cap", writeEdit(plain, ["zz/new.ts"]));
  assert.deepEqual(
    pathListOf(added ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["zz/new.ts", true],
    ],
    "no generated path: the end of the list",
  );
});

/** The plans of a shard group: its members share the paths of `TEXT`'s capability, each with its own generated paths. */
function groupPlans(marked: Record<string, string[]>): CapPlan[] {
  const files = Object.keys(TEXT);
  const ctx = createEdgeContext(files, (f) => TEXT[f as keyof typeof TEXT], []);
  const caps: CapInput[] = [FIRST, SECOND].map((id) => ({
    id,
    paths: HAND,
    marked: marked[id] ?? [],
    reads: [],
    entries: [ENTRY],
  }));
  return planGapGlobs({ files, ctx, caps }).caps;
}

// The members of a shard group of SHARD_GROUPS (gap-units.ts). Their lists are built from the group's full plan, so the only
// difference between two members is the path a test names (the group's own pattern scans are in the plan of both).
const [FIRST, SECOND] = ["crewrig-launcher-ts", "crewrig-launcher-ts-b"] as const;
const Y = "scripts/lib/y.ts";

test("unitCheck, a shard group: each member is checked on its own list; a member that misses a path fails, the other does not, and both share one sequence", () => {
  const plans = groupPlans({});
  const [cp, other] = plans;
  assert.ok(cp !== undefined && other !== undefined);
  const full = cp.added.map((a) => a.glob);
  assert.ok(full.includes(Y), "the full plan adds y");
  const check = unitCheck(cp, [
    memberOf(cp, full),
    memberOf(
      other,
      full.filter((g) => g !== Y),
    ),
  ]);

  assert.deepEqual(check.members[0]?.findings, [], "the first member holds every path");
  assert.deepEqual(
    check.members[1]?.findings.map((f) => [f.kind, f.label, f.glob, f.cls]),
    [["uncovered-path", SECOND, Y, "A"]],
  );
  assert.equal(check.dirty, true);
  assert.deepEqual(check.members[1]?.seq, check.members[0]?.seq, "one sequence for the group");
  assert.ok(check.members[0]?.seq.includes(Y));
});

test("unitCheck, a shard group: a generated path that serves a need and that the first member alone holds is missing from the second", () => {
  const plans = groupPlans({});
  const [cp, other] = plans;
  assert.ok(cp !== undefined && other !== undefined);
  const full = cp.added.map((a) => a.glob);
  const wide = [...full, "scripts/lib/**"];
  const check = unitCheck(cp, [memberOf(cp, wide), memberOf(other, full)]);

  assert.deepEqual(check.members[0]?.findings, []);
  assert.deepEqual(
    check.members[1]?.findings.map((f) => [f.kind, f.label, f.glob]),
    [["uncovered-path", SECOND, "scripts/lib/**"]],
  );
  assert.match(check.members[1]?.findings[0]?.provenance ?? "", new RegExp(`held by ${FIRST}`));
  assert.deepEqual(check.members[1]?.seq, check.members[0]?.seq);
});

test("unitCheck, a shard group: a member listing a path twice is unneeded-path for that member alone", () => {
  const plans = groupPlans({});
  const [cp, other] = plans;
  assert.ok(cp !== undefined && other !== undefined);
  const full = cp.added.map((a) => a.glob);
  const check = unitCheck(cp, [memberOf(cp, full), memberOf(other, [...full, Y])]);

  assert.deepEqual(check.members[0]?.findings, []);
  assert.deepEqual(
    check.members[1]?.findings.map((f) => [f.kind, f.label, f.glob, f.twice]),
    [["unneeded-path", SECOND, Y, true]],
  );
  assert.deepEqual(check.members[1]?.seq, check.members[0]?.seq);
});

test("writeEdit keeps the generated lines that follow the sequence where they are: a repeat goes, a missing path lands before the next kept one", () => {
  const text = capYaml([
    `"${ENTRY}"`,
    '"scripts/lib/b.ts" # gap',
    '"scripts/lib/x.ts"',
    '"scripts/lib/d.ts" # gap',
    '"scripts/lib/d.ts" # gap',
  ]);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);
  const seq = ["scripts/lib/a.ts", "scripts/lib/b.ts", "scripts/lib/c.ts", "scripts/lib/d.ts"];

  const out = editList(text, "cap", writeEdit(list, seq));

  assert.equal(
    out,
    capYaml([
      `"${ENTRY}"`,
      '"scripts/lib/a.ts" # gap',
      '"scripts/lib/b.ts" # gap',
      '"scripts/lib/x.ts"',
      '"scripts/lib/c.ts" # gap',
      '"scripts/lib/d.ts" # gap',
    ]),
    "the hand path x keeps its place; the kept b and d lines are not rewritten",
  );
});

test("writeEdit rewrites every generated line when the kept ones do not follow the sequence, so the result is the sequence", () => {
  const text = capYaml([`"${ENTRY}"`, '"scripts/lib/d.ts" # gap', '"scripts/lib/b.ts" # gap']);
  const list = pathListOf(text, "cap");
  assert.ok(list !== undefined);

  const out = editList(text, "cap", writeEdit(list, ["scripts/lib/b.ts", "scripts/lib/d.ts"]));

  assert.deepEqual(
    pathListOf(out ?? "", "cap")?.items.map((i) => [i.glob, i.marked]),
    [
      [ENTRY, false],
      ["scripts/lib/b.ts", true],
      ["scripts/lib/d.ts", true],
    ],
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
