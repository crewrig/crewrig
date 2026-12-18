// Spec 0325 R2, R3: the lexical pass blanks comments and literal bodies so a regex over `code` only sees
// executable text, keeps offsets, and returns the literal values and the code-position line comments.

import assert from "node:assert/strict";
import { test } from "node:test";

import { lex } from "../lib/test-select/lex.ts";

test("comments are blanked, offsets and newlines are preserved", () => {
  const src = "a(); // import(x)\n/* require(y)\n   more */ b();\n";

  const { code } = lex(src);

  assert.equal(code.length, src.length);
  assert.equal(code.indexOf("\n"), src.indexOf("\n"));
  assert.ok(!code.includes("import"));
  assert.ok(!code.includes("require"));
  assert.match(code, /a\(\);/);
  assert.match(code, /b\(\);/);
  assert.deepEqual(
    [...code].map((c) => c === "\n"),
    [...src].map((c) => c === "\n"),
  );
});

test("string bodies are blanked and their unescaped value is kept by opening-quote offset", () => {
  const src = "x('./a\\'b.ts', \"c/d.js\");";

  const { code, strings } = lex(src);

  assert.ok(!code.includes("a.ts"));
  assert.ok(!code.includes("d.js"));
  const values = [...strings.values()].map((s) => s.value);
  assert.deepEqual(values, ["./a'b.ts", "c/d.js"]);
  assert.equal(strings.get(src.indexOf("'"))?.template, false);
});

test("a template substitution counts as * in the value and its code stays code", () => {
  const src = "const p = `scripts/${name}/run.ts`; const q = `a${import(zz)}b`;";

  const { code, strings } = lex(src);

  const [p, q] = [...strings.values()];
  assert.equal(p?.value, "scripts/*/run.ts");
  assert.equal(p?.template, true);
  assert.equal(p?.subst, true);
  assert.equal(q?.value, "a*b");
  assert.ok(code.includes("import(zz)"), "code inside ${...} is executable text");
  assert.ok(!code.includes("scripts/"));
});

test("a template literal without substitution is not flagged subst, and can span lines", () => {
  const src = "const t = `line one\nrequire(x)\nline three`;\nafter();";

  const { code, strings } = lex(src);

  const t = [...strings.values()][0];
  assert.equal(t?.subst, false);
  assert.ok(!code.includes("require"));
  assert.match(code, /after\(\);/);
});

test("regex literals are blanked, a division is not", () => {
  const src = "const r = /import\\(x\\)/.test(s); const d = a / b / c;";

  const { code } = lex(src);

  assert.ok(!code.includes("import"), "regex body is blanked");
  assert.match(code, /a \/ b \/ c/);
});

test("a regex holding a quote or a slash in a class does not open a string", () => {
  const src = "const r = /[/'\"]+/g;\nimport('./real.ts');\n";

  const { strings } = lex(src);

  assert.deepEqual(
    [...strings.values()].map((s) => s.value),
    ["./real.ts"],
  );
});

test("line comments are returned only from code position", () => {
  const src = [
    "// one",
    'const s = "// not a comment";',
    "const t = `// nor this`;",
    "/* // nor this */",
    "const r = /\\/\\//;",
    "go(); // two",
  ].join("\n");

  const { lineComments } = lex(src);

  assert.deepEqual(
    lineComments.map((c) => c.text),
    ["// one", "// two"],
  );
  assert.equal(lineComments[0]?.at, 0);
  assert.equal(src.slice(lineComments[1]?.at), "// two");
});

test("an unterminated string ends at the line end and the next line is code again", () => {
  const src = "const a = 'oops\nimport(name);\n";

  const { code } = lex(src);

  assert.ok(code.includes("import(name)"));
});

test("a CRLF line comment loses its carriage return", () => {
  const { lineComments } = lex("// test-select: reads a/**\r\nx();\r\n");

  assert.equal(lineComments[0]?.text, "// test-select: reads a/**");
});
