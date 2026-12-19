// #2431: classes R (declared reads by file coverage, minus the over-declared ones) and W (rooted wildcard
// literals), the dropped wildcard values with their ledger reasons, and the provenance line of every added path.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import {
  classifyWildcard,
  isWildcard,
  PENDING_WILDCARD_READS,
  PLANNER_VERSION,
  planGapGlobs,
  type CapInput,
} from "../lib/test-select/gap-globs.ts";
import {
  accountScans,
  emptyScanAccount,
  scanFacts,
  type ScanAccount,
} from "../lib/test-select/gap-scans.ts";
import { freezeDecisions, parseProof } from "../lib/test-select/gap-record.ts";
import { renderProof } from "../lib/test-select/gap-render.ts";

const ENTRY = "scripts/tests/e.test.ts";

function plan(
  text: Record<string, string>,
  cap: Partial<CapInput>,
  scans: ScanAccount = emptyScanAccount(),
) {
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const input: CapInput = { id: "cap", paths: [ENTRY], reads: [], entries: [ENTRY], ...cap };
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

test("class R adds a pending wildcard read as before, from the pending list of its capability", () => {
  // The pair is read from the pending list, so this test follows the data and holds no wildcard literal of its own.
  const glob = PENDING_WILDCARD_READS["skill-scripts-ts"]?.[0] ?? "";
  assert.notEqual(glob, "", "skill-scripts-ts has a pending wildcard read");
  const text = { [ENTRY]: "", ...TREE };

  const p = plan(text, { id: "skill-scripts-ts", reads: [glob] });

  // The capability's own class S scan of docs/** is added too; only the R lines are compared here.
  assert.deepEqual(
    (p.caps[0]?.added ?? []).filter((a) => a.cls === "R").map((a) => [a.cls, a.glob]),
    [["R", glob]],
  );
  assert.deepEqual(p.wildcardReads, []);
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

test("the pending list only shrinks: at most the 69 pairs the proof recorded before version 4, each a wildcard and none of them docs/**", () => {
  const docs = ["docs", "**"].join("/");
  const pairs = Object.entries(PENDING_WILDCARD_READS).flatMap(([id, globs]) =>
    globs.map((g): [string, string] => [id, g]),
  );

  assert.ok(pairs.length <= 69, `${pairs.length} pending pairs`);
  for (const [id, g] of pairs) {
    assert.ok(isWildcard(g), `${id} ${g} is a wildcard`);
    assert.notEqual(g, docs, `${id}: docs/** is class S, not pending`);
  }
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

test("a recorded decision stands while its fingerprint holds: a tracked file no closure reaches changes no R line", () => {
  const text = { [ENTRY]: "", "config/a.json": "{}" };
  const input = { paths: [ENTRY, "config/a.json"], reads: ["config/b.json"] };
  const before = plan(text, input);
  assert.deepEqual(before.caps[0]?.added, [], "config/b.json is not tracked yet: no R line");

  // config/b.json is read by declaration, no closure reaches it, and it turns the fresh R line on.
  const after = plan({ ...text, "config/b.json": "{}" }, input);
  assert.deepEqual(
    after.caps[0]?.added.map((a) => a.glob),
    ["config/b.json"],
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
  const p = plan(text, { paths: [ENTRY], reads: ["config/a.json"] });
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

test("a class B record stands too: an unrelated file that moves a directory across the cover changes the fresh B glob, not the record", () => {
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
  const record = parseProof(renderProof(before));
  assert.equal(renderProof(freezeDecisions(after, record)), renderProof(before));
});

test("the record keeps no line number: a comment inserted above the literals changes neither the fingerprint, the dropped section nor the W provenance", () => {
  const body = 'const g = "hooks/*.ts";\nconst d = "lib/*.ts";\nconst e = "hooks/*.ts";\n';
  const text = {
    [ENTRY]: `import "../lib/x.ts";\n${body}`,
    "scripts/lib/x.ts": "export {};\n",
    ...TREE,
  };
  const input = { paths: [ENTRY], reads: [] };

  const before = renderProof(plan(text, input));
  const shifted = renderProof(
    plan({ ...text, [ENTRY]: `// a comment above the literals\n${text[ENTRY]}` }, input),
  );

  assert.equal(shifted, before, "moving the literals down a line changes no record line");
  assert.match(
    before,
    /^W hooks\/\*\.ts \| pattern read, scripts\/tests\/e\.test\.ts; 2 literal\(s\)$/m,
  );
  assert.match(
    before,
    /^scripts\/tests\/e\.test\.ts \| lib\/\*\.ts \| unrooted: no repository directory at the root \| sites 1$/m,
  );
  assert.doesNotMatch(before, /e\.test\.ts:\d/, "no line number in the record");
});

test("changing a wildcard literal of a closure file turns the fingerprint, and so the record, stale", () => {
  const text = { [ENTRY]: 'const g = "hooks/*.ts";\n', ...TREE };
  const input = { paths: [ENTRY], reads: [] };
  const before = renderProof(plan(text, input));

  const changed = renderProof(plan({ ...text, [ENTRY]: 'const g = "hooks/*.js";\n' }, input));

  assert.notEqual(changed, before);
});

test("a different planner version turns the record stale: the fingerprints include the planning rules", () => {
  const text: Record<string, string> = { [ENTRY]: "", ...TREE };
  const files = Object.keys(text);
  const ctx = createEdgeContext(files, (f) => text[f], []);
  const caps: CapInput[] = [{ id: "cap", paths: [ENTRY], reads: [], entries: [ENTRY] }];
  const now = renderProof(planGapGlobs({ files, ctx, caps }));
  const record = parseProof(now);

  const same = renderProof(freezeDecisions(planGapGlobs({ files, ctx, caps }), record));
  const bumped = planGapGlobs({ files, ctx, caps, plannerVersion: PLANNER_VERSION + 1 });

  assert.equal(same, now, "the same version keeps the record");
  assert.notEqual(
    renderProof(freezeDecisions(bumped, record)),
    now,
    "a bumped version re-plans the unit",
  );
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
    reads: ["config/a.json"],
  });

  const proof = renderProof(p);

  const lines = proof.split("\n");
  assert.ok(lines.includes("## cap"));
  assert.ok(
    lines.some((l) =>
      /^A scripts\/lib\/dep\.ts \| code edge: entry scripts\/tests\/e\.test\.ts, chain scripts\/tests\/e\.test\.ts -> scripts\/lib\/dep\.ts$/.test(
        l,
      ),
    ),
  );
  assert.ok(lines.some((l) => l.startsWith("R config/a.json | declared read, audit row cap")));
  assert.ok(lines.includes("W hooks/*.ts | pattern read, scripts/tests/w.ts; 1 literal(s)"));
  assert.ok(
    lines.includes(
      "scripts/tests/e.test.ts | lib/*.ts | unrooted: no repository directory at the root | sites 1",
    ),
  );
});
