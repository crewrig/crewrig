// #2431: classes R (declared reads by file coverage, minus the over-declared ones) and W (rooted wildcard
// literals), the dropped wildcard values with their ledger reasons, and the provenance line of every added path.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import {
  classifyWildcard,
  isWildcard,
  planGapGlobs,
  type CapInput,
} from "../lib/test-select/gap-globs.ts";
import {
  accountScans,
  emptyScanAccount,
  scanFacts,
  type ScanAccount,
} from "../lib/test-select/gap-scans.ts";

const ENTRY = "scripts/tests/e.test.ts";

function plan(
  text: Record<string, string>,
  cap: Partial<CapInput>,
  scans: ScanAccount = emptyScanAccount(),
) {
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const input: CapInput = {
    id: "cap",
    paths: [ENTRY],
    marked: [],
    reads: [],
    entries: [ENTRY],
    ...cap,
  };
  return planGapGlobs({ files, ctx, caps: [input], scans });
}

const TREE = {
  "config/a.json": "{}",
  "config/b.json": "{}",
  "ci/task-pin.json": "{}",
  "docs/x.md": "x",
  "hooks/h.ts": "x",
};

test("class R is by file coverage: a read that paths already fully match adds nothing, even spelled differently", () => {
  const text = { [ENTRY]: "", ...TREE };

  const covered = plan(text, {
    paths: [ENTRY, "config/**"],
    reads: ["config/*.json", "config/**"],
  });
  const open = plan(text, { reads: ["config/a.json"] });

  assert.deepEqual(covered.caps[0]?.added, []);
  assert.deepEqual(covered.wildcardReads, [], "every wildcard read is matched: no finding either");
  const added = open.caps[0]?.added ?? [];
  assert.deepEqual(
    added.map((a) => [a.cls, a.glob]),
    [["R", "config/a.json"]],
  );
  assert.match(
    added[0]?.provenance ?? "",
    /^declared read, audit row cap \(docs\/test-selection\.md, Per-capability audit\)$/,
  );
});

test("the over-declared reads of golden-regen-base and golden-regen-skills are left out; another capability keeps them", () => {
  const text = { [ENTRY]: "", ...TREE };
  const reads = ["ci/task-pin.json", "docs/x.md"];
  const ids = ["golden-regen-base", "golden-regen-skills", "golden-regen-setup"];

  const added = ids.map((id) =>
    (plan(text, { id, reads }).caps[0]?.added ?? []).map((a) => a.glob),
  );

  assert.deepEqual(added, [["docs/x.md"], ["docs/x.md"], ["ci/task-pin.json", "docs/x.md"]]);
});

test("class R refuses a wildcard read that lists no file and declares no class S scan: no path widens the trigger, and the read is listed", () => {
  // The glob is joined here, so this file holds no wildcard literal of its own (the closure scan would read it).
  const docs = ["docs", "**"].join("/");
  const text = { [ENTRY]: "", ...TREE };

  const p = plan(text, { reads: [docs] });

  assert.deepEqual(p.caps[0]?.added, [], "docs/** matches unmatched files, yet adds no path");
  assert.deepEqual(p.wildcardReads, [{ id: "cap", glob: docs }]);
});

test("class R adds no wildcard read even for a capability the drained pending list held (spec 0325 R16 (c)): it is a finding", () => {
  // The glob is joined here, so this file holds no wildcard literal of its own (the closure scan would read it).
  const glob = ["artifacts", "**"].join("/");
  const text = { [ENTRY]: "", "artifacts/a.md": "", ...TREE };

  const p = plan(text, { id: "install-ts", reads: [glob] });

  assert.deepEqual(
    (p.caps[0]?.added ?? []).filter((a) => a.cls === "R"),
    [],
  );
  assert.deepEqual(p.wildcardReads, [{ id: "install-ts", glob }]);
});

test("class S: a wildcard read that a closure file declares in a scans directive gives no finding, and the scan adds it with its declaring file", () => {
  const docs = ["docs", "**"].join("/");
  const text: Record<string, string> = { [ENTRY]: `// test-select: scans ${docs}\n`, ...TREE };
  const account = accountScans({
    files: Object.keys(text),
    caps: [{ id: "skill-scripts-ts", paths: [ENTRY], closure: [ENTRY] }],
    facts: (f) => scanFacts(f, text[f] ?? ""),
    tables: { patternScanExemptions: {}, scanCoverWaivers: [] },
  });

  const p = plan(text, { id: "skill-scripts-ts", reads: [docs] }, account);

  assert.deepEqual(p.wildcardReads, [], "declared by a closure file: no finding");
  const scans = (p.caps[0]?.added ?? []).filter((a) => a.cls === "S");
  assert.deepEqual(
    scans.map((a) => [a.glob, a.provenance]),
    [[docs, `class S, scan declared by ${ENTRY} (spec 0325 R15)`]],
  );
});

test("the pending list is drained: the declarations file holds no pendingWildcardReads key (spec 0325 R16 (c))", async () => {
  const { default: data } = await import("../../docs/test-selection/gap-declarations.json", {
    with: { type: "json" },
  });

  assert.equal("pendingWildcardReads" in data, false);
});

test("a rooted wildcard literal of a closure file becomes a class W glob, with its source file and literal count", () => {
  const text = {
    [ENTRY]: "export {};\n",
    "scripts/tests/w.ts": 'const a = 1;\nconst g = "hooks/*.ts";\n',
    ...TREE,
  };

  const p = plan(text, {
    paths: [ENTRY, "scripts/tests/w.ts"],
    entries: [ENTRY, "scripts/tests/w.ts"],
  });

  const added = p.caps[0]?.added ?? [];
  assert.deepEqual(
    added.map((a) => [a.cls, a.glob]),
    [["W", "hooks/*.ts"]],
  );
  assert.match(added[0]?.provenance ?? "", /^pattern read, scripts\/tests\/w\.ts; 1 literal\(s\)$/);
  assert.deepEqual(p.dropped, []);
});

test("unrooted, prose, `${` and repository-dir-template wildcard values are dropped with their ledger reason and add no path", () => {
  const src = [
    'const a = "lib/*.ts";',
    'const b = "scripts/a b/*.ts";',
    'const c = "scripts/${x}/*.ts";',
    'const d = "*/scripts/x.ts";',
  ].join("\n");
  const text = { [ENTRY]: src, ...TREE };

  const p = plan(text, {});

  assert.deepEqual(p.caps[0]?.added, []);
  assert.deepEqual(
    p.dropped.map((d) => [d.value, d.reason, d.count]),
    [
      ["*/scripts/x.ts", "repository-dir template, target in closure / not read", 1],
      ["lib/*.ts", "unrooted: no repository directory at the root", 1],
      ["scripts/${x}/*.ts", "unsupported glob syntax (glob-engine.ts)", 1],
      ["scripts/a b/*.ts", "prose: the value holds a space", 1],
    ],
  );
});

test("classifyWildcard: template prefixes are resolved before the root test; relative and absolute values are fixtures", () => {
  assert.deepEqual(classifyWildcard("{{.NODE_SCRIPTS}}/lib/*.ts"), { glob: "scripts/lib/*.ts" });
  assert.deepEqual(classifyWildcard("{{.REPO_DIR}}/hooks/*.ts"), { glob: "hooks/*.ts" });
  assert.ok("reason" in classifyWildcard("./x/*.ts"));
  assert.ok("reason" in classifyWildcard("/tmp/*.ts"));
  assert.ok("reason" in classifyWildcard("~/x/*.ts"));
});

// The planner keeps no record: the added paths follow the tree, and the provenance names the source file, never a line.
test("a class B glob follows the tree: an unrelated file that moves a directory across the cover changes the fresh B glob", () => {
  // 51 gap files in 51 directories give 51 lossless lines (class B). In g0 three of four files are covered, so the cover
  // at B_FRACTION keeps the directory as one glob; one more unrelated file in g0 drops the cover to 3 of 5.
  const text: Record<string, string> = {};
  const imports: string[] = [];
  for (let i = 0; i < 51; i++) {
    text[`scripts/lib/g${i}/x.ts`] = "export {};\n";
    text[`scripts/lib/g${i}/y.ts`] = "export {};\n";
    imports.push(`import "../lib/g${i}/x.ts";`);
  }
  text["scripts/lib/g0/m1.ts"] = "export {};\n";
  text["scripts/lib/g0/m2.ts"] = "export {};\n";
  text[ENTRY] = `${imports.join("\n")}\n`;
  const paths = [ENTRY, "scripts/lib/g0/m1.ts", "scripts/lib/g0/m2.ts"];

  const before = plan(text, { paths });
  assert.equal(before.caps[0]?.cls, "B");
  assert.ok(
    before.caps[0]?.added.some((g) => g.cls === "B" && g.glob === "scripts/lib/g0/**"),
    "the cover of g0 is 3 of 4",
  );

  const after = plan({ ...text, "scripts/lib/g0/z.ts": "export {};\n" }, { paths });
  assert.equal(after.caps[0]?.cls, "B");
  assert.ok(
    after.caps[0]?.added.some((g) => g.cls === "B" && g.glob === "scripts/lib/g0/x.ts"),
    "fresh planning: the cover of g0 is 3 of 5, so the file is listed exactly",
  );
});

test("the plan keeps no line number: a comment inserted above the literals changes no added path, provenance or dropped value", () => {
  const body = 'const g = "hooks/*.ts";\nconst d = "lib/*.ts";\nconst e = "hooks/*.ts";\n';
  const text = {
    [ENTRY]: `import "../lib/x.ts";\n${body}`,
    "scripts/lib/x.ts": "export {};\n",
    ...TREE,
  };
  const input = { paths: [ENTRY], reads: [] };

  const before = plan(text, input);
  const shifted = plan(
    { ...text, [ENTRY]: `// a comment above the literals\n${text[ENTRY]}` },
    input,
  );

  assert.deepEqual(shifted, before, "moving the literals down a line changes nothing");
  const w = before.caps[0]?.added.find((g) => g.glob === "hooks/*.ts");
  assert.equal(w?.cls, "W");
  assert.equal(w?.provenance, "pattern read, scripts/tests/e.test.ts; 2 literal(s)");
  assert.deepEqual(
    before.dropped.map((d) => [d.source, d.value, d.reason]),
    [[ENTRY, "lib/*.ts", "unrooted: no repository directory at the root"]],
  );
  assert.doesNotMatch(JSON.stringify(before), /e\.test\.ts:\d/, "no line number in the plan");
});

test("changing a wildcard literal of a closure file changes the W glob the plan adds", () => {
  const text = { [ENTRY]: 'const g = "hooks/*.ts";\n', ...TREE };
  const input = { paths: [ENTRY], reads: [] };
  const before = plan(text, input).caps[0]?.added.map((g) => g.glob);
  const changed = plan({ ...text, [ENTRY]: 'const g = "hooks/*.js";\n' }, input).caps[0]?.added.map(
    (g) => g.glob,
  );

  assert.deepEqual(before, ["hooks/*.ts"]);
  assert.ok(!changed?.includes("hooks/*.ts"), "the literal no longer names the glob the plan adds");
});
