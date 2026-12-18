// Spec 0325 R2: the import graph and the closure of an entry, over in-memory files; the entries of a
// capability (Taskfile closure, glob expansion, `windows-*` tasks) over a mkdtemp repository.

import assert from "node:assert/strict";
import { test } from "node:test";

import { entriesOf } from "../lib/test-select/entries.ts";
import { buildGraph, closureOf, type Graph } from "../lib/test-select/graph.ts";
import { loadTaskfileTree } from "../lib/taskfile-tree.ts";
import { baseFiles, makeRepo } from "./lib/test-select-fixtures.ts";

/** A graph over in-memory files. */
const graphOf = (files: Record<string, string>): Graph =>
  buildGraph(Object.keys(files), (f) => files[f]);
const closure = (g: Graph, entry: string): string[] => [...g.closure(entry)].sort();

test("the closure is transitive, includes the entry and survives a cycle", () => {
  const g = graphOf({
    "scripts/e.ts": 'import "./a.ts";',
    "scripts/a.ts": 'import "./lib/b.ts";',
    "scripts/lib/b.ts": 'import "../a.ts"; export * from "./c.ts";',
    "scripts/lib/c.ts": "export const c = 1;",
    "scripts/other.ts": "",
  });

  assert.deepEqual(closure(g, "scripts/e.ts"), [
    "scripts/a.ts",
    "scripts/e.ts",
    "scripts/lib/b.ts",
    "scripts/lib/c.ts",
  ]);
});

test("closureOf unions the closures of several entries", () => {
  const g = graphOf({ "scripts/x.ts": 'import "./y.ts";', "scripts/y.ts": "", "scripts/z.ts": "" });

  assert.deepEqual([...closureOf(g, ["scripts/x.ts", "scripts/z.ts"])].sort(), [
    "scripts/x.ts",
    "scripts/y.ts",
    "scripts/z.ts",
  ]);
});

test("an ESM specifier names the file exactly, a require probes path, .js, /index.js", () => {
  const g = graphOf({
    "scripts/m.js": [
      'require("./exact.js");',
      'require("./noext");',
      'require("./dir");',
      'import("./noext2");',
    ].join("\n"),
    "scripts/exact.js": "",
    "scripts/noext": "",
    "scripts/dir/index.js": "",
    "scripts/noext2.js": "",
  });

  const f = g.facts("scripts/m.js");

  assert.deepEqual([...f.edges].sort(), [
    "scripts/dir/index.js",
    "scripts/exact.js",
    "scripts/noext",
  ]);
  assert.deepEqual(f.unresolved, [{ spec: "./noext2", line: 4 }], "ESM does not probe .js");
});

test("require probing finds a bare .js and an index.js", () => {
  const g = graphOf({
    "scripts/m.js": 'require("./a"); require("./b");',
    "scripts/a.js": "",
    "scripts/b/index.js": "",
  });

  assert.deepEqual([...g.facts("scripts/m.js").edges].sort(), [
    "scripts/a.js",
    "scripts/b/index.js",
  ]);
});

test("R2(b): a literal resolves as a repository path first, then relative, then by basename", () => {
  const g = graphOf({
    "scripts/main.ts": [
      'run("scripts/repo.ts");',
      'run("./sibling.ts");',
      'run("only-base.ts");',
      'run("x/missing-everywhere.ts");',
    ].join("\n"),
    "scripts/repo.ts": "",
    "scripts/sibling.ts": "",
    "scripts/deep/only-base.ts": "",
    "hooks/only-base.ts": "",
    "scripts/other/repo.ts": "",
    "docs/outside.ts": "",
  });

  const edges = [...g.facts("scripts/main.ts").edges].sort();

  assert.deepEqual(edges, [
    "hooks/only-base.ts",
    "scripts/deep/only-base.ts",
    "scripts/repo.ts",
    "scripts/sibling.ts",
  ]);
});

test("R2(b): the basename is not used when a repository path resolves", () => {
  const g = graphOf({
    "scripts/main.ts": 'run("scripts/lib/dup.ts");',
    "scripts/lib/dup.ts": "",
    "scripts/other/dup.ts": "",
  });

  assert.deepEqual([...g.facts("scripts/main.ts").edges], ["scripts/lib/dup.ts"]);
});

test("R2(b): a literal that names a file outside scripts, hooks and artifacts is no edge", () => {
  const g = graphOf({ "scripts/main.ts": 'run("tools/t.ts");', "tools/t.ts": "" });

  assert.deepEqual([...g.facts("scripts/main.ts").edges], []);
});

test("R2(b): artifacts/** counts as a source tree", () => {
  const g = graphOf({
    "scripts/main.ts": 'run("artifacts/core/skills/x/run.sh");',
    "artifacts/core/skills/x/run.sh": "",
  });

  assert.deepEqual([...g.facts("scripts/main.ts").edges], ["artifacts/core/skills/x/run.sh"]);
});

test("R2(b): ${...} in a template literal is * and stops at a slash", () => {
  const g = graphOf({
    "scripts/main.ts": "const p = `scripts/lib/${name}.ts`; const q = `scripts/${d}/z.ts`;",
    "scripts/lib/one.ts": "",
    "scripts/lib/two.ts": "",
    "scripts/lib/deep/three.ts": "",
    "scripts/k/z.ts": "",
    "scripts/k/l/z.ts": "",
  });

  assert.deepEqual([...g.facts("scripts/main.ts").edges].sort(), [
    "scripts/k/z.ts",
    "scripts/lib/one.ts",
    "scripts/lib/two.ts",
  ]);
});

test("R2(b): a wildcard literal that matches no path falls back to its basename pattern", () => {
  const g = graphOf({
    "scripts/main.ts": "const p = `nowhere/${n}.sh`;",
    "scripts/x/run-a.sh": "",
    "scripts/x/readme.txt": "",
  });

  assert.deepEqual([...g.facts("scripts/main.ts").edges].sort(), ["scripts/x/run-a.sh"]);
});

test("R2(b): shell and Python files contribute their path-like tokens", () => {
  const g = graphOf({
    "scripts/tests/run.sh": "node scripts/tool.ts && python3 scripts/py/helper.py\n",
    "scripts/tool.ts": "",
    "scripts/py/helper.py": "",
  });

  assert.deepEqual(closure(g, "scripts/tests/run.sh"), [
    "scripts/py/helper.py",
    "scripts/tests/run.sh",
    "scripts/tool.ts",
  ]);
});

// Spec 0325 R2 acceptance: "a comment-only specifier adding an edge" (over-approximation, the safe direction).
test("R2: a relative specifier that appears only in a comment adds an edge", () => {
  const g = graphOf({
    "scripts/a.ts": '// import x from "./commented.ts";\n/* require("./commented2.js") */\n',
    "scripts/commented.ts": "",
    "scripts/commented2.js": "",
  });

  assert.deepEqual([...g.facts("scripts/a.ts").edges].sort(), [
    "scripts/commented.ts",
    "scripts/commented2.js",
  ]);
});

test("R2(b): a string literal naming a script adds the edge", () => {
  const g = graphOf({
    "scripts/a.ts": 'const doc = ["see scripts/b.ts"];\n',
    "scripts/b.ts": "",
  });

  assert.ok(g.facts("scripts/a.ts").edges.has("scripts/b.ts"));
});

test("R2: an unresolvable relative import is listed with its line; a specifier in a literal's text is not", () => {
  const g = graphOf({
    "scripts/a.ts": 'import "./gone.ts";\nspawn("node", ["-e", "import \'./also-gone.ts\'"]);\n',
  });

  assert.deepEqual(g.facts("scripts/a.ts").unresolved, [{ spec: "./gone.ts", line: 1 }]);
});

test("R3: a declared loads glob adds the matching files, an undeclared site is listed", () => {
  const g = graphOf({
    "scripts/a.ts": "// test-select: loads scripts/plugins/*.ts\nawait import(name);\n",
    "scripts/b.ts": "await import(name);\n",
    "scripts/plugins/p1.ts": "",
    "scripts/plugins/p2.ts": "",
    "scripts/plugins/sub/p3.ts": "",
  });

  assert.deepEqual([...g.facts("scripts/a.ts").edges].sort(), [
    "scripts/plugins/p1.ts",
    "scripts/plugins/p2.ts",
  ]);
  assert.deepEqual(g.facts("scripts/a.ts").undeclared, []);
  assert.equal(g.facts("scripts/b.ts").undeclared.length, 1);
});

test("an unsupported glob in a declaration is a builder failure (throws)", () => {
  const g = graphOf({
    "scripts/a.ts": "// test-select: loads scripts/{a,b}.ts\nawait import(x);\n",
  });

  assert.throws(() => g.facts("scripts/a.ts"));
});

test("an unreadable file has no facts and reaches nothing", () => {
  const g = buildGraph(["scripts/a.ts"], () => undefined);

  assert.deepEqual(closure(g, "scripts/a.ts"), ["scripts/a.ts"]);
});

const tree = (files: Record<string, string>) => loadTaskfileTree(makeRepo(files));

test("entries: the scripts a Linux task reaches, over the Taskfile include tree", () => {
  const files = baseFiles();
  const t = tree(files);

  assert.deepEqual(entriesOf(t, "lin-a", Object.keys(files)), ["scripts/tests/a.test.ts"]);
  assert.deepEqual(entriesOf(t, "bare", Object.keys(files)), []);
  assert.deepEqual(entriesOf(t, "no-such-task", Object.keys(files)), []);
});

test("entries: a windows-* capability resolves through taskfiles/ci/windows*.yml", () => {
  const files = {
    ...baseFiles(),
    "taskfiles/ci.yml":
      "version: '3'\nincludes:\n  gate: { taskfile: ./ci/gate.yml, flatten: true }\n" +
      "  windows: { taskfile: ./ci/windows.yml, flatten: true }\n" +
      "  windows-b: { taskfile: ./ci/windows-b.yml, flatten: true }\n",
    "taskfiles/ci/windows-b.yml":
      "version: '3'\ntasks:\n  windows-b-shard:\n    cmds:\n      - node scripts/tests/w2.test.ts\n",
    "scripts/tests/w2.test.ts": "",
  };
  const t = tree(files);

  assert.deepEqual(entriesOf(t, "windows-a", Object.keys(files)), ["scripts/tests/w.test.ts"]);
  assert.deepEqual(entriesOf(t, "windows-b-shard", Object.keys(files)), [
    "scripts/tests/w2.test.ts",
  ]);
});

test("entries: a glob argument expands to the tracked files and nothing untracked", () => {
  const files = {
    ...baseFiles(),
    "taskfiles/ci/gate.yml":
      "version: '3'\ntasks:\n  wide:\n    cmds:\n      - node --test scripts/tests/*.test.ts {{.NODE_SCRIPTS}}/check-x.ts\n",
    "scripts/check-x.ts": "",
  };
  const t = tree(files);

  const got = entriesOf(t, "wide", Object.keys(files));

  assert.deepEqual(got, [
    "scripts/check-x.ts",
    "scripts/tests/a.test.ts",
    "scripts/tests/b.test.ts",
    "scripts/tests/c.test.ts",
    "scripts/tests/w.test.ts",
  ]);
  assert.deepEqual(entriesOf(t, "wide", ["scripts/tests/a.test.ts"]), ["scripts/tests/a.test.ts"]);
});

test("entries: a task reached through another task contributes its scripts", () => {
  const files = {
    ...baseFiles(),
    "taskfiles/ci/gate.yml":
      "version: '3'\ntasks:\n  outer:\n    cmds:\n      - task: inner\n      - task inner2\n" +
      "  inner:\n    cmds:\n      - node scripts/tests/a.test.ts\n" +
      "  inner2:\n    cmds:\n      - node scripts/tests/b.test.ts\n",
  };
  const t = tree(files);

  assert.deepEqual(entriesOf(t, "outer", Object.keys(files)), [
    "scripts/tests/a.test.ts",
    "scripts/tests/b.test.ts",
  ]);
});
