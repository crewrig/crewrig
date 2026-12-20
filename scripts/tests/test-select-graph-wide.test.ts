// Spec 0325 R2(b), R3, R11(b): the literal rule of graph.ts (a typed `*` adds no edge, a template expands under 50 files,
// a wide template is declared or undeclared), and the replay graphs of the historical tree, over in-memory files.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { buildGraph, type Graph } from "../lib/test-select/graph.ts";
import { familyDecisions } from "../lib/test-select/replay-decide.ts";
import { currentDecls, overlayGraph } from "../lib/test-select/replay-decl.ts";
import { replayGraphs } from "../lib/test-select/replay-graph.ts";
import { baseFiles, commitChange, makeRepo } from "./lib/test-select-fixtures.ts";

/** A graph over in-memory files. */
const graphOf = (files: Record<string, string>): Graph =>
  buildGraph(Object.keys(files), (f) => files[f]);
const closure = (g: Graph, entry: string): string[] => [...g.closure(entry)].sort();
/** `count` tracked files named `<dir>/f<i>.ts`: a template over them, `<dir>/${n}.ts`, expands to `count` files. */
const tracked = (dir: string, count: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [dir + "/f" + i + ".ts", ""]));

test("R2(b): a typed * in a plain string or in a literal's text adds no edge; a file name without one does", () => {
  const g = graphOf({
    "scripts/main.ts": [
      'run("scripts/lib/*.ts");',
      'spawn("node", ["-e", "require(\'./lib/*.ts\')"]);',
      'run("scripts/lib/one.ts");',
    ].join("\n"),
    "scripts/lib/one.ts": "",
    "scripts/lib/two.ts": "",
  });

  assert.deepEqual([...g.facts("scripts/main.ts").edges], ["scripts/lib/one.ts"]);
  assert.deepEqual(g.facts("scripts/main.ts").unresolved, []);
});

test("R3: a template over 49 files is an edge; over 50 it is a wide site with no edge (the limit is 50)", () => {
  const under = graphOf({
    "scripts/main.ts": "const p = `scripts/gen/${n}.ts`;",
    ...tracked("scripts/gen", 49),
  });
  assert.equal(under.facts("scripts/main.ts").edges.size, 49);
  assert.deepEqual(under.facts("scripts/main.ts").undeclared, []);

  const wide = graphOf({
    "scripts/main.ts": "const p = `scripts/gen/${n}.ts`;",
    ...tracked("scripts/gen", 50),
  });
  assert.equal(wide.facts("scripts/main.ts").edges.size, 0);
  assert.deepEqual(
    wide.facts("scripts/main.ts").undeclared.map((u) => [u.line, u.kind]),
    [[1, "wide"]],
  );
});

test("R3: a declared wide site takes its declared glob in place of the expansion", () => {
  const g = graphOf({
    "scripts/main.ts": "// test-select: loads scripts/gen/f1*.ts\nconst p = `scripts/gen/${n}.ts`;",
    ...tracked("scripts/gen", 50),
  });

  const f = g.facts("scripts/main.ts");
  const expected = [
    "scripts/gen/f1.ts",
    ...Array.from({ length: 10 }, (_, i) => "scripts/gen/f1" + i + ".ts"),
  ];
  assert.deepEqual([...f.edges].sort(), expected.sort());
  assert.deepEqual(f.undeclared, []);
  assert.deepEqual(f.misplaced, []);
});

test("R3: a wide declaration (a glob of 50 files or more) is an undeclared wide-declaration with no edge", () => {
  const g = graphOf({
    "scripts/main.ts": "// test-select: loads scripts/gen/*.ts\nconst p = `scripts/gen/${n}.ts`;",
    ...tracked("scripts/gen", 50),
  });

  const f = g.facts("scripts/main.ts");
  assert.deepEqual(
    f.undeclared.map((u) => [u.line, u.kind]),
    [[2, "wide-declaration"]],
  );
  assert.equal(f.edges.size, 0);
  assert.deepEqual(f.misplaced, []);
});

test("R3: an opaque call and a wide template on one line are one undeclared site, of kind opaque", () => {
  const g = graphOf({
    "scripts/main.ts": "await import(`scripts/gen/${n}.ts`);",
    ...tracked("scripts/gen", 50),
  });

  assert.deepEqual(
    g.facts("scripts/main.ts").undeclared.map((u) => [u.line, u.kind]),
    [[1, "opaque"]],
  );
});

test("R3: one marker declares an opaque call and its wide template together; an under-limit glob replaces the expansion", () => {
  const g = graphOf({
    "scripts/main.ts":
      "// test-select: loads scripts/gen/f2*.ts\nawait import(`scripts/gen/${n}.ts`);",
    ...tracked("scripts/gen", 50),
  });

  const f = g.facts("scripts/main.ts");
  assert.deepEqual(f.undeclared, []);
  assert.equal(f.edges.size, 11);
  assert.deepEqual(f.misplaced, []);
});

test("R3: a loads marker beside an under-limit template is misplaced, and its glob is no edge", () => {
  const g = graphOf({
    "scripts/main.ts": "// test-select: loads scripts/other/*.ts\nconst p = `scripts/few/${n}.ts`;",
    "scripts/few/a.ts": "",
    "scripts/few/b.ts": "",
    "scripts/other/x.ts": "",
  });

  const f = g.facts("scripts/main.ts");
  assert.deepEqual([...f.edges].sort(), ["scripts/few/a.ts", "scripts/few/b.ts"]);
  assert.deepEqual(f.misplaced, [1]);
  assert.deepEqual(f.undeclared, []);
});

test("R2(b) and R3: a wide ${...} token of a shell file is an undeclared wide site with no edge; under the limit it is an edge", () => {
  const wide = graphOf({
    "scripts/tests/run.sh": 'bash "scripts/gen/${NAME}.ts"\n',
    ...tracked("scripts/gen", 50),
  });
  assert.deepEqual(
    wide.facts("scripts/tests/run.sh").undeclared.map((u) => [u.line, u.kind]),
    [[1, "wide"]],
  );
  assert.equal(wide.facts("scripts/tests/run.sh").edges.size, 0);

  const under = graphOf({
    "scripts/tests/run.sh": 'bash "scripts/gen/${NAME}.ts"\n',
    ...tracked("scripts/gen", 3),
  });
  assert.equal(under.facts("scripts/tests/run.sh").edges.size, 3);
  assert.deepEqual(under.facts("scripts/tests/run.sh").undeclared, []);
});

test("R11(b) replay: a wide template adds no edge, and the strict graph also drops the subst edges under the limit", () => {
  const text: Record<string, string> = {
    "scripts/main.ts":
      'const a = `scripts/few/${n}.ts`;\nconst b = `scripts/gen/${n}.ts`;\nconst c = "scripts/few/*.ts";\n',
    "scripts/few/a.ts": "",
    "scripts/few/b.ts": "",
    ...tracked("scripts/gen", 50),
  };

  const r = replayGraphs(Object.keys(text), (f) => text[f]);

  assert.deepEqual([...r.all.facts("scripts/main.ts").edges].sort(), [
    "scripts/few/a.ts",
    "scripts/few/b.ts",
  ]);
  assert.deepEqual([...r.strict.facts("scripts/main.ts").edges], []);
});

test("R11(b) replay: the loads line of the current branch adds the wide site's declared files to the historical graph only", () => {
  const hist: Record<string, string> = {
    "scripts/main.ts": "const b = `scripts/gen/${n}.ts`;",
    ...tracked("scripts/gen", 50),
  };
  const cur: Record<string, string> = {
    ...hist,
    "scripts/main.ts": "// test-select: loads scripts/gen/f3*.ts\nconst b = `scripts/gen/${n}.ts`;",
  };
  const files = Object.keys(hist);
  const r = replayGraphs(files, (f) => hist[f]);
  const decl = currentDecls(files, (f) => cur[f], new Map());

  assert.deepEqual(closure(r.all, "scripts/main.ts"), ["scripts/main.ts"]);
  const overlaid = overlayGraph(r.all, decl, { withReads: false, withLoads: true });
  const declared = [
    "scripts/gen/f3.ts",
    ...Array.from({ length: 10 }, (_, i) => "scripts/gen/f3" + i + ".ts"),
  ];
  assert.deepEqual(
    [...overlaid.closure("scripts/main.ts")].sort(),
    [...declared, "scripts/main.ts"].sort(),
  );
});

test("R11(b) replay: a row whose wide site the current branch declares is fixed by declaration, and unclassified without it", () => {
  const historic = 'import "./shared.ts";\nconst p = `scripts/gen/${n}.ts`;\nexport const a = 1;\n';
  const files: Record<string, string> = {
    ...baseFiles(),
    "scripts/lib/a.ts": historic,
    ...tracked("scripts/gen", 50),
  };
  const repo = makeRepo(files);
  commitChange(repo, { "scripts/gen/f3.ts": "export const f3 = 2;\n" });
  const headFiles = execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8" })
    .split("\n")
    .filter((f) => f !== "");
  const base = execFileSync("git", ["rev-parse", "HEAD^1"], { cwd: repo, encoding: "utf8" }).trim();
  const verdict = (text: string) => {
    const decl = currentDecls(
      headFiles,
      (f) => (f === "scripts/lib/a.ts" ? text : files[f]),
      new Map(),
    );
    const d = familyDecisions({
      repo,
      base,
      changed: ["scripts/gen/f3.ts"],
      headDir: repo,
      headFiles,
      family: "lin-a",
      decl,
    });
    return d.verdicts.get("lin-a")?.outcome;
  };

  const declared =
    'import "./shared.ts";\n// test-select: loads scripts/gen/f3*.ts\n' +
    historic.split("\n").slice(1).join("\n");

  assert.equal(verdict(declared), "fixed by declaration");
  assert.equal(verdict(historic), "unclassified");
});
