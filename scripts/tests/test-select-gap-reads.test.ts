// #2431 PR 1: classes R (declared reads by file coverage, minus the over-declared ones) and W (rooted wildcard
// literals), the dropped wildcard values with their ledger reasons, and the provenance line of every added path.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import { classifyWildcard, planGapGlobs, type CapInput } from "../lib/test-select/gap-globs.ts";
import { freezeDecisions, parseProof } from "../lib/test-select/gap-record.ts";
import { renderProof } from "../lib/test-select/gap-render.ts";

const ENTRY = "scripts/tests/e.test.ts";

function plan(text: Record<string, string>, cap: Partial<CapInput>) {
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const input: CapInput = { id: "cap", paths: [ENTRY], reads: [], entries: [ENTRY], ...cap };
  return planGapGlobs({ files, ctx, caps: [input] });
}

const TREE = {
  "config/a.json": "{}",
  "config/b.json": "{}",
  "ci/task-pin.json": "{}",
  "docs/x.md": "x",
  "hooks/h.ts": "x",
};

test("class R is by file coverage: a read glob that paths already fully match adds nothing, even spelled differently", () => {
  const text = { [ENTRY]: "", ...TREE };

  const covered = plan(text, {
    paths: [ENTRY, "config/**"],
    reads: ["config/*.json", "config/**"],
  });
  const open = plan(text, { reads: ["config/*.json"] });

  assert.deepEqual(covered.caps[0]?.added, []);
  const added = open.caps[0]?.added ?? [];
  assert.deepEqual(
    added.map((a) => [a.cls, a.glob]),
    [["R", "config/*.json"]],
  );
  assert.match(
    added[0]?.provenance ?? "",
    /^declared read, audit row cap \(docs\/test-selection\.md, Per-capability audit\)$/,
  );
});

test("the over-declared reads of golden-regen-base and golden-regen-skills are left out; another capability keeps them", () => {
  const text = { [ENTRY]: "", ...TREE };
  const reads = ["ci/task-pin.json", "docs/**"];
  const ids = ["golden-regen-base", "golden-regen-skills", "golden-regen-setup"];

  const added = ids.map((id) =>
    (plan(text, { id, reads }).caps[0]?.added ?? []).map((a) => a.glob),
  );

  assert.deepEqual(added, [["docs/**"], ["docs/**"], ["ci/task-pin.json", "docs/**"]]);
});

test("a rooted wildcard literal of a closure file becomes a class W glob, with its source file and line", () => {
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
  assert.match(added[0]?.provenance ?? "", /^pattern read, scripts\/tests\/w\.ts:2$/);
  assert.deepEqual(p.dropped, []);
});

test("a recorded decision stands while its fingerprint holds: a tracked file no closure reaches changes no R line", () => {
  const text = { [ENTRY]: "", "config/a.json": "{}" };
  const input = { paths: [ENTRY, "config/a.json"], reads: ["config/*.json"] };
  const before = plan(text, input);
  assert.deepEqual(before.caps[0]?.added, [], "config/a.json is matched: no R line");

  // config/b.json is unrelated (no closure reaches it), yet it turns the fresh R line on.
  const after = plan({ ...text, "config/b.json": "{}" }, input);
  assert.deepEqual(
    after.caps[0]?.added.map((a) => a.glob),
    ["config/*.json"],
    "fresh planning sees the new file",
  );
  const record = parseProof(renderProof(before));
  assert.equal(
    renderProof(freezeDecisions(after, record)),
    renderProof(before),
    "the recorded decisions stand, so the proof text is unchanged",
  );
});

test("a closure change re-plans its unit: the fingerprint moves and the recorded decisions do not stand", () => {
  const text = { [ENTRY]: "", "config/a.json": "{}", "scripts/lib/x.ts": "export {};\n" };
  const input = { paths: [ENTRY, "config/a.json"], reads: ["config/*.json"] };
  const before = plan(text, input);
  const after = plan({ ...text, [ENTRY]: 'import "../lib/x.ts";\n' }, input);
  assert.deepEqual(
    after.caps[0]?.added.map((a) => a.glob),
    ["scripts/**"],
    "the new import is a gap, collapsed to the shallowest directory it fills",
  );
  const frozen = renderProof(freezeDecisions(after, parseProof(renderProof(before))));
  assert.equal(frozen, renderProof(after), "the unit is re-planned");
  assert.notEqual(frozen, renderProof(before));
});

test("the proof round-trips: the parsed decisions render the same text, and every added line is read back", () => {
  const text = {
    [ENTRY]: 'import "../lib/x.ts";\nconst g = "hooks/*.ts";\n',
    "scripts/lib/x.ts": "export {};\n",
    ...TREE,
  };
  const p = plan(text, { paths: [ENTRY], reads: ["config/*.json"] });
  const proof = renderProof(p);

  const record = parseProof(proof);
  const cap = record.get("cap");
  assert.deepEqual(
    cap?.added.map((a) => `${a.cls} ${a.glob}`),
    p.caps[0]?.added.map((a) => `${a.cls} ${a.glob}`),
  );
  assert.deepEqual(
    cap?.added.map((a) => a.cls).sort(),
    ["A", "R", "W"],
    "a code edge, a declared read and a pattern read",
  );
  assert.equal(renderProof(freezeDecisions(p, record)), proof);
});

test("a class B record stands too: an unrelated file that moves a directory across the cover changes the fresh pending glob, not the record", () => {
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
    before.caps[0]?.pending.some((g) => g.glob === "scripts/lib/g0/**"),
    "the cover of g0 is 3 of 4",
  );

  const after = plan({ ...text, "scripts/lib/g0/z.ts": "export {};\n" }, { paths });
  assert.equal(after.caps[0]?.cls, "B");
  assert.ok(
    after.caps[0]?.pending.some((g) => g.glob === "scripts/lib/g0/x.ts"),
    "fresh planning: the cover of g0 is 3 of 5, so the file is listed exactly",
  );
  const record = parseProof(renderProof(before));
  assert.equal(renderProof(freezeDecisions(after, record)), renderProof(before));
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
    p.dropped.map((d) => [d.line, d.value, d.reason]),
    [
      [1, "lib/*.ts", "unrooted: no repository directory at the root"],
      [2, "scripts/a b/*.ts", "prose: the value holds a space"],
      [3, "scripts/${x}/*.ts", "unsupported glob syntax (glob-engine.ts)"],
      [4, "*/scripts/x.ts", "repository-dir template, target in closure / not read"],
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

test("the proof gives every added path a provenance line of its class and lists the dropped values", () => {
  const text = {
    [ENTRY]: 'import "../lib/dep.ts";\nconst u = "lib/*.ts";\n',
    "scripts/lib/dep.ts": "export const d = 1;\n",
    "scripts/lib/other.ts": "export const o = 1;\n",
    "scripts/tests/w.ts": 'const g = "hooks/*.ts";\n',
    ...TREE,
  };
  const p = plan(text, {
    paths: [ENTRY, "scripts/tests/w.ts"],
    entries: [ENTRY, "scripts/tests/w.ts"],
    reads: ["config/**"],
  });

  const proof = renderProof(p);

  const lines = proof.split("\n");
  assert.ok(lines.includes("## cap"));
  assert.ok(
    lines.some((l) =>
      /^A scripts\/lib\/dep\.ts \| code edge: entry scripts\/tests\/e\.test\.ts, chain scripts\/tests\/e\.test\.ts -> scripts\/lib\/dep\.ts; 1 gap file\(s\)$/.test(
        l,
      ),
    ),
  );
  assert.ok(lines.some((l) => l.startsWith("R config/** | declared read, audit row cap")));
  assert.ok(lines.some((l) => l.startsWith("W hooks/*.ts | pattern read, scripts/tests/w.ts:1")));
  assert.ok(
    lines.includes(
      "scripts/tests/e.test.ts:2 | lib/*.ts | unrooted: no repository directory at the root",
    ),
  );
});
