// Spec 0325 R1, R4, R5: the shadow decision. The fail-safe set runs through computeShadow on mkdtemp git
// repositories, for a Linux and a `windows-*` capability; the closure, reads and file-list rules run on
// in-memory graphs through decideShadow.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { decideShadow, type CapSpec } from "../lib/test-select/decide.ts";
import { buildGraph } from "../lib/test-select/graph.ts";
import { indexFiles, resolveCjs, resolveEsm } from "../lib/test-select/resolve.ts";
import { scanSource } from "../lib/test-select/scan.ts";
import {
  SELECTION_MACHINERY,
  isFailSafePath,
  isSelectionMachinery,
} from "../lib/test-select/machinery.ts";
import { computeShadow } from "../lib/test-select/worker.ts";
import { baseFiles, commitChange, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");

const repo = makeRepo(baseFiles());
commitChange(repo, { "docs/readme.md": "docs v2\n" });

/** The shadow of the fixture repository for a changeset. */
const shadow = (files: string[]) => computeShadow({ repo, changed: { files } });

function assertAll(files: string[], label: string): void {
  const s = shadow(files);

  for (const id of ["lin-a", "lin-b", "lin-c", "windows-a", "bare"])
    assert.equal(s.decisions[id], true, `${label}: ${id} selected`);
  for (const id of ["lin-a", "windows-a"]) {
    assert.equal(s.files[id], "all", `${label}: ${id} runs every entry`);
    assert.ok(s.reasons[id]?.includes("fail-safe"), `${label}: ${id} reason`);
  }
}

test("R5: a changed package.json or package-lock.json selects all, nested ones too", () => {
  for (const f of ["package.json", "package-lock.json", "artifacts/x/package.json"])
    assertAll([f], f);
});

test("R5: a changed file under .github/workflows or .github/actions selects all", () => {
  for (const f of [".github/workflows/ci.yml", ".github/actions/ci-job/action.yml"])
    assertAll([f], f);
});

test("R5: .github/skills and .github/agents are built components, not fail-safe", () => {
  for (const f of [".github/skills/x/SKILL.md", ".github/agents/y.md"]) {
    assert.equal(isFailSafePath(f), false, f);
    const s = shadow([f]);

    assert.equal(s.decisions["lin-a"], false, f);
    assert.equal(s.decisions["windows-a"], false, f);
    assert.ok(!s.reasons["lin-a"]?.includes("fail-safe"), f);
  }
});

test("R5: each path of the selection machinery selects all", () => {
  for (const p of SELECTION_MACHINERY) assertAll([p.endsWith("/") ? `${p}any.ts` : p], p);
});

test("R5: a diff that cannot be computed selects all", () => {
  const s = computeShadow({ repo, changed: { reason: "diff failed: boom" } });

  for (const id of ["lin-a", "windows-a"]) {
    assert.equal(s.decisions[id], true);
    assert.equal(s.files[id], "all");
    assert.ok(s.reasons[id]?.includes("fail-safe"));
  }
});

test("R5: a builder that throws is an error of the computation, not a decision", () => {
  const bad = makeRepo({
    ...baseFiles(),
    "scripts/lib/shared.ts": "// test-select: loads\nawait import(x);\n",
  });
  commitChange(bad, { "docs/readme.md": "v2\n" });

  assert.throws(
    () => computeShadow({ repo: bad, changed: { files: ["docs/readme.md"] } }),
    /names no glob/,
  );
});

test("R6/R5: an unreadable base selects all, for every capability", () => {
  const orphan = makeRepo(baseFiles()); // one commit: HEAD^1 does not exist
  const s = computeShadow({ repo: orphan, changed: { files: ["taskfiles/ci/gate.yml"] } });

  for (const id of ["lin-a", "windows-a"]) {
    assert.equal(s.decisions[id], true, id);
    assert.equal(s.files[id], "all", id);
  }
});

test("a change unrelated to every closure selects nothing but the no-entry glob decision", () => {
  const s = shadow(["docs/readme.md"]);

  assert.deepEqual(s.decisions, {
    "lin-a": false,
    "lin-b": false,
    "lin-c": false,
    "windows-a": false,
    bare: true,
  });
  assert.deepEqual(Object.keys(s.files), ["bare"], "files only for the selected capabilities");
  assert.deepEqual(s.reasons["bare"], ["no-entry"]);
});

// --- in-memory decisions -------------------------------------------------------------------------------

const FILES: Record<string, string> = {
  "scripts/tests/one.test.ts": 'import "../lib/x.ts";',
  "scripts/tests/two.test.ts": 'import "../lib/y.ts";',
  "scripts/lib/x.ts": "",
  "scripts/lib/y.ts": "",
};
const decide = (
  caps: CapSpec[],
  changed: string[],
  files: Record<string, string> = FILES,
  extra: Partial<Parameters<typeof decideShadow>[0]> = {},
) =>
  decideShadow({ graph: buildGraph(Object.keys(files), (f) => files[f]), caps, changed, ...extra });
const cap = (over: Partial<CapSpec> = {}): CapSpec => ({
  id: "c",
  entries: ["scripts/tests/one.test.ts", "scripts/tests/two.test.ts"],
  paths: [],
  reads: [],
  ...over,
});

test("a changed file in one entry's closure selects that entry only", () => {
  const d = decide([cap()], ["scripts/lib/x.ts"])["c"];

  assert.deepEqual(d, {
    selected: true,
    files: ["scripts/tests/one.test.ts"],
    reasons: ["closure"],
  });
});

test("the file-list invariant: selected with no selected entry lists every entry", () => {
  const d = decide([cap()], [], FILES, { definition: new Set(["c"]) })["c"];

  assert.equal(d?.selected, true);
  assert.deepEqual(d?.files, ["scripts/tests/one.test.ts", "scripts/tests/two.test.ts"]);
  assert.deepEqual(d?.reasons, ["definition"]);
  assert.deepEqual(decide([cap()], ["README.md"])["c"], {
    selected: false,
    files: [],
    reasons: [],
  });
});

test("R4: a changed file matching a capability reads glob selects every entry", () => {
  const d = decide([cap({ reads: ["data/**"] })], ["data/a.json"])["c"];

  assert.equal(d?.selected, true);
  assert.deepEqual(d?.reasons, ["reads"]);
  assert.equal(d?.files.length, 2);
});

test("R4: reads: [] selects nothing for a data file", () => {
  assert.equal(decide([cap({ reads: [] })], ["data/a.json"])["c"]?.selected, false);
});

test("R4: a file-level reads declaration selects only the suite whose closure holds the file", () => {
  const files = { ...FILES, "scripts/lib/x.ts": "// test-select: reads data/x/**\n" };

  const d = decide([cap()], ["data/x/f.json"], files)["c"];

  assert.deepEqual(d?.files, ["scripts/tests/one.test.ts"]);
  assert.deepEqual(d?.reasons, ["reads"]);
});

test("R15 (a): a changed file under a scans glob selects the suite whose closure declares it, as a data read", () => {
  const files = { ...FILES, "scripts/lib/x.ts": "// test-select: scans data/x/**\n" };

  const hit = decide([cap()], ["data/x/f.json"], files)["c"];
  const miss = decide([cap()], ["data/other/f.json"], files)["c"];

  assert.deepEqual(hit?.files, ["scripts/tests/one.test.ts"]);
  assert.deepEqual(hit?.reasons, ["reads"]);
  assert.equal(hit?.selected, true);
  assert.equal(miss?.selected, false);
});

test("R15 (a): facts.reads holds the reads and the scans of a file: a scan is a data read", () => {
  const files: Record<string, string> = {
    "scripts/a.ts":
      "// test-select: reads data/one/**\n// test-select: scans data/two/**, data/three/*.json\n",
    "scripts/b.ts": "// test-select: scans data/four/**\n",
    "scripts/c.ts": "export {};\n",
  };
  const g = buildGraph(Object.keys(files), (f) => files[f]);

  assert.deepEqual(g.facts("scripts/a.ts").reads, [
    "data/one/**",
    "data/two/**",
    "data/three/*.json",
  ]);
  assert.deepEqual(g.facts("scripts/b.ts").reads, ["data/four/**"]);
  assert.deepEqual(g.facts("scripts/c.ts").reads, []);
});

test("a capability without select is unaudited whether or not it is selected", () => {
  const out = decide([cap({ reads: undefined })], ["scripts/lib/x.ts"])["c"];
  const quiet = decide([cap({ reads: undefined })], ["README.md"])["c"];

  assert.deepEqual(out?.reasons, ["closure", "unaudited"]);
  assert.deepEqual(quiet, { selected: false, files: [], reasons: ["unaudited"] });
  assert.ok(
    decide([cap({ reads: undefined })], ["package.json"])["c"]?.reasons.includes("unaudited"),
  );
});

test("a capability with no entry keeps its glob decision as the shadow decision", () => {
  const caps = [cap({ entries: [], paths: ["docs/**"] })];

  assert.deepEqual(decide(caps, ["docs/a.md"])["c"], {
    selected: true,
    files: [],
    reasons: ["no-entry"],
  });
  assert.equal(decide(caps, ["src/a.ts"])["c"]?.selected, false);
  assert.equal(decide([cap({ entries: [], paths: [] })], ["src/a.ts"])["c"]?.selected, true);
});

test("R3: an undeclared opaque site in a closure selects that capability on any change", () => {
  const files = { ...FILES, "scripts/lib/y.ts": "await import(name);\n" };

  const d = decide([cap()], ["README.md"], files)["c"];

  assert.deepEqual(d?.files, ["scripts/tests/two.test.ts"]);
  assert.deepEqual(d?.reasons, ["opaque"]);
});

test("R3: a declared opaque site does not select", () => {
  const files = {
    ...FILES,
    "scripts/lib/y.ts": "// test-select: loads scripts/lib/x.ts\nawait import(name);\n",
  };

  assert.equal(decide([cap()], ["README.md"], files)["c"]?.selected, false);
});

const WIDE_GEN: Record<string, string> = Object.fromEntries(
  Array.from({ length: 50 }, (_, i) => ["scripts/gen/f" + i + ".ts", ""]),
);

test("R3: an undeclared wide site (50 files or more) in a closure selects that capability on any change", () => {
  const files = { ...FILES, ...WIDE_GEN, "scripts/lib/y.ts": "const p = `scripts/gen/${n}.ts`;\n" };

  const d = decide([cap()], ["README.md"], files)["c"];

  assert.deepEqual(d?.files, ["scripts/tests/two.test.ts"]);
  assert.deepEqual(d?.reasons, ["opaque"]);
});

test("R3: a wide site declared by a glob under the limit does not select", () => {
  const files = {
    ...FILES,
    ...WIDE_GEN,
    "scripts/lib/y.ts":
      "// test-select: loads scripts/gen/f1*.ts\nconst p = `scripts/gen/${n}.ts`;\n",
  };

  assert.equal(decide([cap()], ["README.md"], files)["c"]?.selected, false);
});

test("R2: an unresolvable import selects the capabilities whose closure holds the file, not the others", () => {
  const files = { ...FILES, "scripts/lib/y.ts": 'import "./gone.ts";\n' };
  const caps = [
    cap({ id: "has", entries: ["scripts/tests/two.test.ts"] }),
    cap({ id: "hasnot", entries: ["scripts/tests/one.test.ts"] }),
  ];

  const d = decide(caps, ["scripts/lib/y.ts"], files);

  assert.deepEqual(d["has"]?.reasons, ["closure", "unresolvable"]);
  assert.equal(d["hasnot"]?.selected, false);
});

test("machinery.ts covers the library's own static imports (closure of the entry files)", () => {
  // test-select: scans scripts/ci-paths-gate.ts, scripts/lib/ci-paths-gate/**, scripts/lib/test-select/**
  // test-select: scans scripts/lib/ci-push/closure.ts, scripts/lib/taskfile-tree.ts, scripts/lib/taskfile-tree-parse.ts
  // test-select: scans scripts/lib/glob-engine.ts, scripts/lib/ci-parity/reference-read.ts, scripts/lib/ci-parity/state.ts
  // test-select: scans scripts/lib/ci-parity/select-field.ts, scripts/lib/yq-accessors/**
  const ls = spawnSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8", env: plainEnv() });
  assert.equal(ls.status, 0, ls.stderr);
  const index = indexFiles(ls.stdout.split("\n").filter((f) => f !== ""));
  // Only the relative-import edges (R2(a)): the literal edges over-approximate to every `*.js`.
  const seen = new Set(["scripts/ci-paths-gate.ts", "scripts/lib/test-select/worker.ts"]);
  const queue = [...seen];
  while (queue.length > 0) {
    const f = queue.pop() as string;
    if (!/\.[cm]?[jt]s$/.test(f)) continue;
    for (const e of scanSource(fs.readFileSync(path.join(REPO, f), "utf8")).specs) {
      const t = e.kind === "require" ? resolveCjs(index, f, e.spec) : resolveEsm(index, f, e.spec);
      if (t !== undefined && !seen.has(t)) {
        seen.add(t);
        queue.push(t);
      }
    }
  }

  const missing = [...seen].filter((f) => !isSelectionMachinery(f));

  assert.deepEqual(missing, [], "files the selection imports that machinery.ts does not list");
  assert.ok(seen.size > 20, "the walk reached the library");
});
