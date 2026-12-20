// Spec 0325 R2(a), R2(b), R3, R4: what one source file says about the graph (scanSource, scanRaw).

import assert from "node:assert/strict";
import { test } from "node:test";

import { findOpaqueSites, scanRaw, scanSource } from "../lib/test-select/scan.ts";

const specs = (src: string) => scanSource(src).specs.map((s) => [s.spec, s.kind]);

test("R2(a): every relative import kind is an edge with its kind and line", () => {
  const src = [
    'import a from "./static.ts";',
    'export * from "./reexport.ts";',
    'export { b } from "../up/named.ts";',
    'import "./side-effect.ts";',
    'const c = await import("./dyn.ts");',
    'const d = require("./cjs");',
  ].join("\n");

  const s = scanSource(src);

  assert.deepEqual(
    s.specs.map((e) => [e.spec, e.kind, e.line]),
    [
      ["./static.ts", "static", 1],
      ["./reexport.ts", "static", 2],
      ["../up/named.ts", "static", 3],
      ["./side-effect.ts", "static", 4],
      ["./dyn.ts", "dynamic", 5],
      ["./cjs", "require", 6],
    ],
  );
  assert.deepEqual(s.opaque, []);
});

test("R2(a): a bare specifier is external and not listed", () => {
  const src = 'import fs from "node:fs";\nimport y from "js-yaml";\nrequire("left-pad");\n';

  assert.deepEqual(specs(src), []);
});

test("R2(a): an import type statement is still an edge (the file is read by the build)", () => {
  assert.deepEqual(specs('import type { T } from "./types.ts";'), [["./types.ts", "static"]]);
});

test("R2(a): a relative specifier in a comment body is an edge, with its line (over-approximation)", () => {
  const s = scanSource('// import x from "./gone.ts";\n/* require("./gone2") */\n');

  // Deduplicated: a comment specifier may be reported more than once, which is harmless for the graph.
  const seen = [...new Set(s.specs.map((e) => `${e.spec}@${e.line}`))];
  assert.deepEqual(seen, ["./gone.ts@1", "./gone2@2"]);
  assert.deepEqual(s.opaque, []);
});

test("a quoted path-like literal in a comment is not an edge, and a comment never yields an opaque site", () => {
  const src = [
    "// see \"scripts/foo.ts\" and './bar.sh'",
    '/* run "scripts/baz.py" */',
    "// import(name)",
    "/* require(name) */",
    "// await import(`./x/${n}.ts`)",
  ].join("\n");

  const s = scanSource(src);

  assert.deepEqual(s.literals, []);
  assert.deepEqual(s.opaque, []);
  assert.deepEqual(findOpaqueSites(src), []);
});

test("R2(b): literals ending in a source extension are candidates, others are not", () => {
  const src = [
    'spawn("node", ["scripts/run.ts", "./x.sh", "y.py", "z.mjs", "w.cjs", "v.js"]);',
    'const no = ["a.txt", "b.json", "c.tsx", "d.ts.bak"];',
    "const t = `scripts/${name}/go.ts`;",
  ].join("\n");

  const lits = scanSource(src).literals.map((l) => l.value);

  assert.deepEqual(lits, [
    "scripts/run.ts",
    "./x.sh",
    "y.py",
    "z.mjs",
    "w.cjs",
    "v.js",
    "scripts/*/go.ts",
  ]);
});

test("R2(b): the code of a child script inside a literal yields inner specifiers and literals", () => {
  const src =
    'spawnSync("node", ["-e", "import(\'./inner.ts\'); require(\\"./inner2.js\\")"]);\n' +
    "const s = `node -e \"import './tpl.ts'\" && sh 'scripts/quoted.sh'`;\n";

  const s = scanSource(src);

  const inner = s.specs.filter((e) => e.inner === true).map((e) => e.spec);
  assert.ok(inner.includes("./inner.ts"), inner.join());
  assert.ok(inner.includes("./inner2.js"), inner.join());
  assert.ok(inner.includes("./tpl.ts"), inner.join());
  assert.ok(s.literals.some((l) => l.value === "scripts/quoted.sh"));
  assert.deepEqual(s.opaque, [], "an import(name) inside a literal is text, not a site");
});

test("R3: a call whose argument is not a single string literal is an opaque site", () => {
  const src = [
    "await import(name);",
    "const m = require(base + 'x');",
    "await import(`./gen/${n}.ts`);",
    'await import("./a.ts" + suffix);',
  ].join("\n");

  const sites = findOpaqueSites(src);

  assert.deepEqual(
    sites.map((x) => [x.line, x.declared]),
    [
      [1, false],
      [2, false],
      [3, false],
      [4, false],
    ],
  );
  assert.equal(sites[0]?.text, "await import(name);");
});

test("R3: a literal call, typeof import, an import type and a member call are not opaque", () => {
  const src = [
    'const a = await import("./x.ts");',
    'const b = require("node:fs");',
    'type T = typeof import("node:fs");',
    'let u: import("./types.ts").U;',
    'import type { V } from "./v.ts";',
    "obj.import(name); obj.require(name);",
    "myimport(name); required(name);",
  ].join("\n");

  assert.deepEqual(findOpaqueSites(src), []);
});

test("R3: typeof import with a non-literal argument is ignored too", () => {
  assert.deepEqual(findOpaqueSites("type T = typeof import(x);"), []);
});

test("R3: an import( in a comment, a string or a regex is not a site", () => {
  const src = [
    "// import(name)",
    "/* require(name) */",
    'const s = "import(name)";',
    "const t = `require(name)`;",
    "const r = /import\\(name\\)/;",
  ].join("\n");

  assert.deepEqual(findOpaqueSites(src), []);
});

test("R3: a loads marker on the site line or the line before declares it and adds its globs", () => {
  const src = [
    "// test-select: loads scripts/lib/a/*.ts, scripts/lib/b.ts",
    "await import(x);",
    "await import(y); // test-select: loads hooks/**",
  ].join("\n");

  const s = scanSource(src);

  assert.deepEqual(
    s.opaque.map((o) => o.declared),
    [true, true],
  );
  assert.deepEqual(s.loads, ["scripts/lib/a/*.ts", "scripts/lib/b.ts", "hooks/**"]);
});

test("R3: a marker two lines above does not declare the site and adds no edge", () => {
  const src = ["// test-select: loads scripts/a.ts", "", "await import(x);"].join("\n");

  const s = scanSource(src);

  assert.equal(s.opaque[0]?.declared, false);
  assert.deepEqual(s.loads, []);
});

test("R3: a placeholder or spaced glob list is documentation, not a declaration", () => {
  for (const marker of [
    "// test-select: loads <glob>[, <glob>]",
    "// test-select: loads a glob or two",
  ]) {
    const s = scanSource(`${marker}\nawait import(x);\n`);

    assert.equal(s.opaque[0]?.declared, false, marker);
    assert.deepEqual(s.loads, [], marker);
  }
});

test("R3: a marker in a block comment, a template or a string is ignored", () => {
  const cases = [
    "/*\n// test-select: loads a/**\n*/\nawait import(x);",
    "const doc = `\n// test-select: loads a/**\n`;\nawait import(x);",
    'const doc = "// test-select: loads a/**";\nawait import(x);',
  ];
  for (const src of cases) {
    const s = scanSource(src);

    assert.equal(s.opaque[0]?.declared, false, src);
    assert.deepEqual(s.loads, [], src);
  }
});

test("R4: reads markers are file-level, from line comments only, whatever the line", () => {
  const src = [
    "// test-select: reads artifacts/core/skills/**, config/x.yml",
    "const x = 1;",
    "/* // test-select: reads ignored/** */",
    "const t = `// test-select: reads ignored2/**`;",
  ].join("\n");

  assert.deepEqual(scanSource(src).reads, ["artifacts/core/skills/**", "config/x.yml"]);
});

test("R15 (a): a scans marker is parsed like reads: file-level, comma-separated, line comments of the code only", () => {
  const src = [
    "// test-select: scans docs/**, scripts/lib/*.ts",
    "const x = 1;",
    "/* // test-select: scans ignored/** */",
    "const t = `// test-select: scans ignored2/**`;",
    'const s = "// test-select: scans ignored3/**";',
  ].join("\n");

  const s = scanSource(src);

  assert.deepEqual(s.scans, ["docs/**", "scripts/lib/*.ts"]);
  assert.deepEqual(
    s.reads,
    [],
    "a scans glob is not a reads glob of the scanner: the graph merges them",
  );
});

test("R15 (a): a doc line that quotes the syntax, with a placeholder or a space, is documentation, not a scans declaration", () => {
  const src = [
    "// test-select: scans <glob>[, <glob>]",
    "// test-select: scans the tracked files that the filter keeps",
    "export const x = 1;",
  ].join("\n");

  assert.deepEqual(scanSource(src).scans, []);
});

test("R15 (a): a scans marker that names no glob is malformed and throws", () => {
  assert.throws(
    () => scanSource("// test-select: scans\nexport {};"),
    /scans at line 1 names no glob/,
  );
  assert.throws(() => scanSource("// test-select: scans   \n"), /names no glob/);
});

test("a marker that names no glob is a malformed declaration and throws", () => {
  assert.throws(() => scanSource("// test-select: loads\nawait import(x);"), /names no glob/);
  assert.throws(() => scanSource("// test-select: reads   \n"), /names no glob/);
});

test("scanRaw: path-like tokens of a shell or Python file, ${...} as *", () => {
  const sh = 'node scripts/a.ts\nbash "scripts/${NAME}/b.sh" # not-a-file.txt\n';

  const toks = scanRaw(sh);

  assert.deepEqual(
    toks.map((t) => [t.value, t.line]),
    [
      ["scripts/a.ts", 1],
      ["scripts/*/b.sh", 2],
    ],
  );
});

test("R2(b): a template with a substitution is subst, a typed * in another string is plain, a literal's text is inner", () => {
  const src = [
    "const a = `scripts/${n}/x.ts`;",
    "const b = `scripts/x/*.ts`;",
    "const c = `scripts/${n}/*.ts`;",
    'const d = "scripts/*.ts";',
    `const e = "node -e \\"import './lib/*.ts'\\"";`,
  ].join("\n");

  assert.deepEqual(
    scanSource(src).literals.map((l) => [l.value, l.origin]),
    [
      ["scripts/*/x.ts", "subst"],
      ["scripts/x/*.ts", "plain"],
      ["scripts/*/*.ts", "subst"],
      ["scripts/*.ts", "plain"],
      ["./lib/*.ts", "inner"],
    ],
  );
});

test("R3: a loads marker on a subst literal's line or the line before attaches to it; a plain literal takes none", () => {
  const src = [
    "// test-select: loads scripts/plugins/*.ts",
    "const p = `scripts/${n}/x.ts`;",
    'const q = "scripts/q.ts";',
  ].join("\n");

  const s = scanSource(src);

  assert.deepEqual(
    s.literals.map((l) => [l.value, l.origin, l.marks]),
    [
      ["scripts/*/x.ts", "subst", [{ line: 1, globs: ["scripts/plugins/*.ts"] }]],
      ["scripts/q.ts", "plain", []],
    ],
  );
  assert.deepEqual(s.loads, ["scripts/plugins/*.ts"]);
  assert.deepEqual(s.loadLines, [1]);
});

test("R3: a loads marker beside a plain literal is attached to no site: the flat list is empty and its line is kept", () => {
  const s = scanSource(
    ["// test-select: loads scripts/a/*.ts", 'const q = "scripts/q.ts";'].join("\n"),
  );

  assert.deepEqual(s.loads, []);
  assert.deepEqual(s.loadLines, [1]);
});

test("R3: an opaque call and its template argument on one line share one marker", () => {
  const s = scanSource(
    ["// test-select: loads x/*.ts", "await import(`./gen/${n}.ts`);"].join("\n"),
  );

  assert.equal(s.opaque.length, 1);
  assert.equal(s.opaque[0]?.declared, true);
  assert.deepEqual(s.opaque[0]?.marks, [{ line: 1, globs: ["x/*.ts"] }]);
  assert.deepEqual(s.literals[0]?.marks, [{ line: 1, globs: ["x/*.ts"] }]);
  assert.deepEqual(s.loads, ["x/*.ts"]);
});
