// Spec 0325 R3 (and the R4 warnings): the test-selection governance check, against mkdtemp fixtures. The planted
// cases are the ones the guard exists for: an undeclared opaque site in scripts/ and in artifacts/, a relative
// import that names no file, a declared glob that names nothing, a loads marker on no site. The valid cases keep
// the guard honest: a declared site, a typeof import, a comment, a file outside the scanned trees, and a warning
// that never fails the check.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { checkTestSelect, type GuardOutcome } from "../lib/test-select/guard.ts";

const CLI = path.resolve(import.meta.dirname, "..", "check-test-select.ts");

function fixture(files: Record<string, string>): { root: string; tracked: string[] } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-test-select-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return { root, tracked: Object.keys(files) };
}

function guard(files: Record<string, string>): GuardOutcome {
  const fx = fixture(files);
  try {
    return checkTestSelect(fx.root, fx.tracked);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
}

const TARGET = "export const target = 1;\n";

test("an undeclared opaque site is a finding that names the file and the line", () => {
  const out = guard({
    "scripts/planted/undeclared.ts": "// a comment\nexport const mod = await import(name);\n",
  });
  assert.equal(out.code, 1);
  assert.deepEqual(out.findings, [
    "scripts/planted/undeclared.ts:2: undeclared-opaque-site: export const mod = await import(name);",
  ]);
});

test("an undeclared opaque site under artifacts/ is a finding too", () => {
  const out = guard({
    "artifacts/core/hook/run.ts": "export const m = require(name);\n",
  });
  assert.equal(out.code, 1);
  assert.match(
    out.findings[0] ?? "",
    /^artifacts\/core\/hook\/run\.ts:1: undeclared-opaque-site: /,
  );
});

test("a relative import that names no tracked file is a finding", () => {
  const out = guard({
    "scripts/planted/unresolved.ts": 'import "./gone.ts";\nexport const x = 1;\n',
  });
  assert.equal(out.code, 1);
  assert.deepEqual(out.findings, [
    "scripts/planted/unresolved.ts:1: unresolvable-import: ./gone.ts",
  ]);
});

test("a site declared on the line before passes and its loads glob is an edge", () => {
  const out = guard({
    "scripts/planted/declared.ts":
      "// test-select: loads scripts/planted/target.ts\nexport const mod = await import(name);\n",
    "scripts/planted/target.ts": TARGET,
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
  assert.equal(out.findings.length, 0);
  assert.equal(out.declarations, 1);
});

test("a typeof import and a site named in a line comment are not opaque sites", () => {
  const out = guard({
    "scripts/planted/types.ts":
      'export type Fs = typeof import("node:fs");\n// const m = await import(name);\nexport const x = 1;\n',
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
});

test("a file outside the scanned trees is not checked", () => {
  const out = guard({
    "tests/e2e/outside.ts": "export const mod = await import(name);\n",
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
  assert.equal(out.sources, 0);
});

test("a declared glob that matches no tracked file is a finding", () => {
  const out = guard({
    "scripts/planted/glob.ts":
      "// test-select: loads scripts/nowhere/**\nexport const mod = await import(name);\n",
  });
  assert.equal(out.code, 1);
  assert.deepEqual(out.findings, [
    "scripts/planted/glob.ts:1: declared-glob: loads matches-nothing: scripts/nowhere/**",
  ]);
});

test("a loads marker that sits on no opaque site is a finding, not a silent no-op", () => {
  const out = guard({
    "scripts/planted/stray.ts":
      "// test-select: loads scripts/planted/target.ts\nexport const x = 1;\n",
    "scripts/planted/target.ts": TARGET,
  });
  assert.equal(out.code, 1);
  assert.match(out.findings[0] ?? "", /^scripts\/planted\/stray\.ts:1: misplaced-loads: /);
});

test("R15 (a): a scans glob that matches no tracked file is a declared-glob finding", () => {
  const out = guard({
    "scripts/planted/scan.ts": "// test-select: scans scripts/nowhere/**\nexport const x = 1;\n",
  });
  assert.equal(out.code, 1);
  assert.deepEqual(out.findings, [
    "scripts/planted/scan.ts:1: declared-glob: scans matches-nothing: scripts/nowhere/**",
  ]);
});

test("R15 (a): a scans glob the glob engine does not support is a declared-glob finding", () => {
  const out = guard({
    "scripts/planted/scan.ts": "// test-select: scans scripts/[\nexport const x = 1;\n",
    "scripts/planted/target.ts": TARGET,
  });
  assert.equal(out.code, 1);
  assert.match(
    out.findings[0] ?? "",
    /^scripts\/planted\/scan\.ts:1: declared-glob: scans .*: scripts\/\[$/,
  );
});

test("R15 (a): a scans glob that matches a tracked file passes, and quiets the uncovered-read warning", () => {
  const out = guard({
    "scripts/tests/reader.test.ts":
      '// test-select: scans docs/**\nimport fs from "node:fs";\nexport const t = fs.readFileSync("docs/present.md", "utf8");\n',
    "docs/present.md": "# present\n",
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.warnings, []);
});

test("an uncovered data read is a warning and never fails the check", () => {
  const out = guard({
    "scripts/tests/reader.test.ts":
      'import fs from "node:fs";\nexport const t = fs.readFileSync("docs/present.md", "utf8");\n',
    "docs/present.md": "# present\n",
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
  assert.equal(out.warnings.length, 1);
  assert.match(
    out.warnings[0] ?? "",
    /^scripts\/tests\/reader\.test\.ts:2: uncovered-read: docs\/present\.md/,
  );
});

/** `count` tracked files named scripts/gen/f<i>.ts: a template over them, scripts/gen/${n}.ts, names `count` files. */
const gen = (count: number): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => ["scripts/gen/f" + i + ".ts", TARGET]),
  );

test("R3: an undeclared wide site (an expansion of 50 files or more) is a finding named undeclared-wide-site", () => {
  const out = guard({
    ...gen(50),
    "scripts/planted/wide.ts": "export const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.equal(out.code, 1);
  assert.deepEqual(out.findings, [
    "scripts/planted/wide.ts:1: undeclared-wide-site: export const p = `scripts/gen/${n}.ts`;",
  ]);
});

test("R3: a template over 49 files is an edge and not a finding", () => {
  const out = guard({
    ...gen(49),
    "scripts/planted/under.ts": "export const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
});

test("R3: a wide site declared by a glob under the limit passes; a glob that names nothing fails", () => {
  const ok = guard({
    ...gen(50),
    "scripts/planted/decl.ts":
      "// test-select: loads scripts/gen/f1*.ts\nexport const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.equal(ok.code, 0, ok.findings.join("\n"));
  assert.equal(ok.declarations, 1);

  const none = guard({
    ...gen(50),
    "scripts/planted/decl.ts":
      "// test-select: loads scripts/gen/zz*.ts\nexport const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.deepEqual(none.findings, [
    "scripts/planted/decl.ts:1: declared-glob: loads matches-nothing: scripts/gen/zz*.ts",
  ]);
});

test("R3: a wide declaration (a glob of 50 files or more) is a finding named wide-declaration", () => {
  const out = guard({
    ...gen(50),
    "scripts/planted/big.ts":
      "// test-select: loads scripts/gen/*.ts\nexport const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.deepEqual(out.findings, [
    "scripts/planted/big.ts:2: wide-declaration: export const p = `scripts/gen/${n}.ts`;",
  ]);
});

test("R3: a loads marker beside an under-limit template is a misplaced-loads finding", () => {
  const out = guard({
    ...gen(3),
    "scripts/planted/beside.ts":
      "// test-select: loads scripts/gen/*.ts\nexport const p = `scripts/gen/${n}.ts`;\n",
  });
  assert.deepEqual(out.findings, [
    "scripts/planted/beside.ts:1: misplaced-loads: no opaque or wide site on this line or the next",
  ]);
});

test("R2(b): a wide ${...} token of a shell file is wide-site-unsupported, it has no declaration syntax", () => {
  const out = guard({
    ...gen(50),
    "scripts/planted/run.sh": 'bash "scripts/gen/${NAME}.ts"\n',
  });
  assert.deepEqual(out.findings, [
    'scripts/planted/run.sh:1: wide-site-unsupported: bash "scripts/gen/${NAME}.ts"',
  ]);
});

test("R2(b): a typed * in a plain string is glob text: no edge and no finding, even over 50 files", () => {
  const out = guard({
    ...gen(50),
    "scripts/planted/glob.ts": 'export const g = "scripts/gen/*.ts";\n',
  });
  assert.equal(out.code, 0, out.findings.join("\n"));
});

/**
 * A repository whose one capability (hub-a) runs scripts/tests/hub.test.ts, which imports `reach` modules through
 * scripts/lib/hub.ts, next to `unused` modules nothing imports. The code files are the test, the hub and the modules.
 */
function hubRepo(reach: number, unused: number): Record<string, string> {
  const m = (prefix: string, n: number): Record<string, string> =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => ["scripts/lib/" + prefix + i + ".ts", "export {};\n"]),
    );
  return {
    "Taskfile.yml": "version: '3'\nincludes:\n  ci: ./taskfiles/ci.yml\n",
    "taskfiles/ci.yml":
      "version: '3'\nincludes:\n  gate: { taskfile: ./ci/gate.yml, flatten: true }\n",
    "taskfiles/ci/gate.yml":
      "version: '3'\ntasks:\n  hub-a:\n    cmds:\n      - node scripts/tests/hub.test.ts\n",
    "ci/capabilities/standalone.yml":
      'capabilities:\n  - id: hub-a\n    name: "hub-a"\n    trigger:\n      - on: pull-request\n        branches: [main]\n' +
      '    portability: portable\n    paths:\n      - "scripts/tests/hub.test.ts"\n    command:\n      - task ci:hub-a\n',
    "scripts/tests/hub.test.ts": 'import "../lib/hub.ts";\n',
    "scripts/lib/hub.ts":
      Array.from({ length: reach }, (_, i) => `import "./m${i}.ts";`).join("\n") + "\n",
    ...m("m", reach),
    ...m("u", unused),
  };
}

test("R20: a capability whose entry closure holds more than half the code files is a saturated-closure finding", () => {
  const out = guard(hubRepo(40, 10));
  assert.equal(out.code, 1);
  // 42 of 52 code files (80.8 %); the first file past the half in breadth-first order is index 26: scripts/lib/m24.ts.
  assert.deepEqual(out.findings, [
    "ci/capabilities/standalone.yml:1: saturated-closure: hub-a scripts/tests/hub.test.ts reaches 42 of 52 (80.8 %), first past the half: scripts/lib/m24.ts",
  ]);
});

test("R20: a closure at or below half the code files passes", () => {
  const out = guard(hubRepo(3, 40));
  assert.equal(out.code, 0, out.findings.join("\n"));
});

test("R20: without a Taskfile.yml the bound is skipped, as it is without a capability reference", () => {
  const files = hubRepo(40, 10);
  delete files["Taskfile.yml"];
  const out = guard(files);
  assert.equal(out.code, 0, out.findings.join("\n"));
});

test("the CLI exits 1 on a planted site in a repository listed by git ls-files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-test-select-cli-"));
  try {
    fs.mkdirSync(path.join(root, "scripts", "planted"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "scripts", "planted", "x.ts"),
      "export const m = import(name);\n",
    );
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    const res = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", CLI],
      {
        env: { ...process.env, REPO_DIR: root },
        encoding: "utf8",
      },
    );
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /scripts\/planted\/x\.ts:1: undeclared-opaque-site/);
    assert.match(res.stdout, /findings=1 warnings=0/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
