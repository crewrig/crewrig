// crewrig-author-extension-specifiers.test.ts — the module specifier check of an organization extension (spec 0332 R10,
// R11). One organization holds one extension per row; a single `author check --json` judges them all, and each row asserts
// the severities of the findings about its own extension.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { disposeSandboxes, makeSandbox } from "./lib/author-rig.ts";
import { checkJson, extension, organization, type Found } from "./lib/author-extension-rig.ts";

interface Row {
  readonly title: string;
  /** The text of the launched entry point. */
  readonly source: string;
  /** The launched file (default `dist/index.js`). */
  readonly entry?: string;
  readonly files?: Record<string, string>;
  /** The severities expected, in any order; empty means that the extension has no finding. */
  readonly expect: readonly ("error" | "warning")[];
}

const OK: Row["expect"] = [];
const ERROR: Row["expect"] = ["error"];
const WARNING: Row["expect"] = ["warning"];
const CREATE = 'import { createRequire } from "node:module";\n';

/** What esbuild 0.25 writes for a `require` it leaves external in ESM output (platform=node), then the use of it. */
const ESBUILD_REQUIRE = `var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a2, b) => (typeof require !== "undefined" ? require : a2)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var a = () => __require("left-pad");
export { a };
`;

const cjs = (title: string, source: string, expect: Row["expect"], files = {}): Row => ({
  title,
  source,
  entry: "dist/index.cjs",
  files,
  expect,
});
const esm = (title: string, source: string, expect: Row["expect"], files = {}): Row => ({
  title,
  source,
  files,
  expect,
});

const ROWS: readonly Row[] = [
  // Built-in modules.
  esm("a node: import", 'import "node:fs";\n', OK),
  esm("a bare built-in and a built-in subpath", 'import "path";\nimport "fs/promises";\n', OK),
  cjs("require of a built-in", 'require("os");\n', OK),
  // Dependencies left outside.
  esm("an imported package", 'import "left-pad";\n', ERROR),
  esm("a scoped package subpath", 'import x from "@acme/lib/sub.js";\n', ERROR),
  esm("export * from a package", 'export * from "left-pad";\n', ERROR),
  esm("export { x } from a package", 'export { x } from "left-pad";\n', ERROR),
  esm("import() of a literal package", 'await import("left-pad");\n', ERROR),
  esm("import() of a template without expression", "await import(`left-pad`);\n", ERROR),
  cjs("require of a package", 'require("left-pad");\n', ERROR),
  cjs("require.resolve of a package", 'require.resolve("left-pad");\n', ERROR),
  esm(
    "a createRequire loader",
    `${CREATE}const load = createRequire(import.meta.url);\nload("left-pad");\n`,
    ERROR,
  ),
  esm(
    "createRequire called directly",
    `${CREATE}createRequire(import.meta.url)("left-pad");\n`,
    ERROR,
  ),
  cjs(
    "a createRequire taken by require",
    'const { createRequire } = require("node:module");\nconst load = createRequire(__filename);\nload("left-pad");\n',
    ERROR,
  ),
  esm("the require that esbuild writes in ESM output", ESBUILD_REQUIRE, ERROR),
  esm("a # subpath import", 'import "#lib";\n', ERROR, { "dist/lib.js": "" }),
  esm("an absolute path", 'import "/opt/lib.js";\n', ERROR),
  // Relative loads.
  esm("a relative file", 'import "./a.js";\n', OK, { "dist/a.js": "" }),
  esm("a missing relative file", 'import "./a.js";\n', ERROR),
  esm("an ES import without its extension", 'import "./a";\n', ERROR, { "dist/a.js": "" }),
  esm("an ES import of a directory", 'import "./d";\n', ERROR, { "dist/d/index.js": "" }),
  esm("a query and percent-encoding", 'import "./a%20b.js?v=1";\n', OK, { "dist/a b.js": "" }),
  esm("a wrong letter case", 'import "./A.js";\n', ERROR, { "dist/a.js": "" }),
  esm("a target outside the extension", 'import "../../other.js";\n', ERROR),
  esm("a target under node_modules", 'import "../node_modules/x/i.js";\n', ERROR, {
    "node_modules/x/i.js": "",
  }),
  esm("a JSON target, not parsed", 'import "./d.json" with { type: "json" };\n', OK, {
    "dist/d.json": "not code",
  }),
  cjs("require without extension", 'require("./a");\n', OK, { "dist/a.js": "" }),
  cjs("require of a directory index", 'require("./d");\n', OK, { "dist/d/index.js": "" }),
  cjs("require of a directory main", 'require("./d");\n', OK, {
    "dist/d/package.json": '{"main":"m.js"}',
    "dist/d/m.js": "",
  }),
  cjs("require of the current directory", 'require(".");\n', OK, {
    "dist/index.js": "",
  }),
  cjs("require of the parent directory, without index", 'require("..");\n', ERROR),
  // Review i1-F2: a trailing slash names a directory only, and a directory main is followed as Node.js follows it.
  cjs("require with a trailing slash names a directory", 'require("./lib/");\n', OK, {
    "dist/lib/index.js": "",
  }),
  cjs("a trailing slash does not load a file of the same name", 'require("./lib/");\n', OK, {
    "dist/lib.js": "",
    "dist/lib/index.js": "",
  }),
  // Review i2-F3: a path through a file is not a path: it is reported as a missing file, never as a system error.
  esm("an import through a file", 'import "./a.js/b";\n', ERROR, { "dist/a.js": "" }),
  cjs("a guarded require through a file", 'try { require("./a.js/b"); } catch {}\n', WARNING, {
    "dist/a.js": "",
  }),
  cjs("an ordinary require of a file with a dot in its name", 'require("./a.b");\n', OK, {
    "dist/a.b": "",
  }),
  cjs("require of the parent with a trailing slash", 'require("../");\n', OK, {
    "index.js": "",
  }),
  cjs("a directory main that names a directory", 'require("./d");\n', OK, {
    "dist/d/package.json": '{"main":"lib"}',
    "dist/d/lib/index.js": "",
  }),
  cjs("a directory main with a trailing slash", 'require("./d");\n', OK, {
    "dist/d/package.json": '{"main":"lib/"}',
    "dist/d/lib/index.js": "",
  }),
  cjs("a directory main is loaded, not the directory index", 'require("./d");\n', OK, {
    "dist/d/package.json": '{"main":"lib"}',
    "dist/d/lib/index.js": "",
    "dist/d/index.js": 'import "left-pad";\n',
  }),
  // Review i1-F5: forms that load a module by a literal name, and a require bound through createRequire.
  // Review i2-F1: only module and process.mainModule load by name; any other object's require method is ordinary code.
  cjs(
    "a require method of an ordinary object, called with a name",
    'const cli = { require() { return cli; } };\ncli.require("input", "input is required");\n',
    OK,
  ),
  cjs(
    "a require method of an ordinary object, called with a computed name",
    "const cli = { require() { return cli; } };\ncli.require(process.argv[2]);\n",
    OK,
  ),
  cjs(
    "a require method of a module that is a local binding",
    'const module = { require() { return 1; } };\nmodule.require("left-pad");\n',
    OK,
  ),
  cjs(
    "a module parameter whose require method is called with a name",
    'function f(module) {\n  return module.require("left-pad");\n}\nf({ require() { return 1; } });\n',
    OK,
  ),
  esm("import.meta.resolve of a built-in module", 'import.meta.resolve("node:fs");\n', OK),
  cjs(
    "require of a file whose name is also a directory's, with no slash",
    'require("./lib");\n',
    OK,
    {
      "dist/lib.js": "",
      "dist/lib/index.js": "",
    },
  ),
  cjs(
    "process.mainModule.require of a package",
    'process.mainModule.require("left-pad");\n',
    ERROR,
  ),
  // Review i2-F1: import.meta.resolve of a directory of the extension resolves in Node.js, so it is not a missing file.
  esm("import.meta.resolve of the directory of the module", 'import.meta.resolve("./");\n', OK, {
    "dist/a.js": "",
  }),
  esm("import.meta.resolve of a directory", 'import.meta.resolve("./d");\n', OK, {
    "dist/d/index.js": "",
  }),
  esm(
    "import.meta.resolve of a directory with a trailing slash",
    'import.meta.resolve("./d/");\n',
    OK,
    { "dist/d/index.js": "" },
  ),
  esm("import.meta.resolve of a missing file", 'import.meta.resolve("./missing.js");\n', ERROR),
  // Review i3-F2: a package name is not a relative path, whatever directory of its name the extension holds.
  esm(
    "import.meta.resolve of a package beside a directory of its name",
    'import.meta.resolve("left-pad");\n',
    ERROR,
    { "dist/left-pad/index.js": "" },
  ),
  // Review i3-F3: require.main is the main module's require, so its load is checked as process.mainModule's is.
  cjs("require.main.require of a package", 'require.main.require("left-pad");\n', ERROR),
  cjs(
    "require.main of an ordinary object",
    'const require = { main: { require() { return 1; } } };\nrequire.main.require("left-pad");\n',
    OK,
  ),
  // Review i3-F1: an imported __require is esbuild's external require, wherever a chunk exports it; a name that is not one is not.
  esm(
    "an imported __require from a shared chunk",
    'import { __require } from "./chunk.js";\n__require("left-pad");\n',
    ERROR,
    { "dist/chunk.js": "export var __require = () => {};\n" },
  ),
  esm(
    "an imported __require under another local name",
    'import { __require as load } from "./chunk.js";\nload("left-pad");\n',
    ERROR,
    { "dist/chunk.js": "export var __require = () => {};\n" },
  ),
  esm(
    "an imported function that is not a require",
    'import { helper } from "./chunk.js";\nhelper("left-pad");\n',
    OK,
    { "dist/chunk.js": "export function helper() {}\n" },
  ),
  esm("import.meta.resolve of a package", 'import.meta.resolve("left-pad");\n', ERROR),
  esm("import.meta.resolve of a file of the extension", 'import.meta.resolve("./a.js");\n', OK, {
    "dist/a.js": "",
  }),
  cjs("module.require of a package", 'module.require("left-pad");\n', ERROR),
  cjs(
    "a require bound by a createRequire of node:module",
    'const require = require("node:module").createRequire(__filename);\nrequire("left-pad");\n',
    ERROR,
  ),
  esm(
    "a require bound by a createRequire of a dynamic import",
    'const require = (await import("node:module")).createRequire(import.meta.url);\nrequire("left-pad");\n',
    ERROR,
  ),
  esm(
    "a destructured createRequire of a dynamic import",
    'const { createRequire } = await import("node:module");\nconst load = createRequire(import.meta.url);\nload("left-pad");\n',
    ERROR,
  ),
  // The files that a launched file loads are checked too.
  esm("a loaded file that imports a package", 'import "./a.js";\n', ERROR, {
    "dist/a.js": 'import "left-pad";\n',
  }),
  esm("a cycle", 'import "./a.js";\n', OK, { "dist/a.js": 'import "./index.js";\n' }),
  {
    title: "a launched file of an unknown extension",
    source: 'import "left-pad";\n',
    entry: "dist/s.bundle",
    expect: ERROR,
  },
  {
    title: "a launched file without extension",
    source: 'import "left-pad";\n',
    entry: "dist/server",
    expect: ERROR,
  },
  {
    title: "a TypeScript launched file",
    source: 'import type { X } from "types-only";\nimport "left-pad";\nconst a: number = 1;\n',
    entry: "dist/s.ts",
    expect: ERROR,
  },
  cjs(
    "a hash-bang script that returns at the top level",
    "#!/usr/bin/env node\nif (process.pid) return;\n",
    OK,
  ),
  esm("a file that does not parse", "const = ;\n", ERROR),
  // Computed and guarded specifiers are warnings.
  esm("a computed import()", "const n = process.argv[2];\nawait import(n);\n", WARNING),
  cjs("a computed require", "require(process.argv[2]);\n", WARNING),
  esm("a package imported in a try block", 'try { await import("left-pad"); } catch {}\n', WARNING),
  cjs(
    "a missing relative file required in a try block",
    'try { require("./nope"); } catch {}\n',
    WARNING,
  ),
  esm("import().catch", 'import("left-pad").catch(() => null);\n', WARNING),
  esm(
    "import().then with a rejection handler",
    'import("left-pad").then((m) => m, () => null);\n',
    WARNING,
  ),
  esm("import().then().catch", 'import("left-pad").then((m) => m).catch(() => null);\n', WARNING),
  esm("import().then without a rejection handler", 'import("left-pad").then((m) => m);\n', ERROR),
  cjs("require in a catch block", 'try {} catch { require("left-pad"); }\n', ERROR),
  // What is not a module specifier.
  esm(
    "a specifier in a comment and in a string",
    '// import "left-pad";\nconst s = \'require("left-pad")\';\nexport { s };\n',
    OK,
  ),
  cjs(
    "a require that is a parameter",
    'function f(require) { require("left-pad"); }\nf(String);\n',
    OK,
  ),
];

const nameOf = (index: number): string => `row-${String(index).padStart(2, "0")}`;

describe("spec 0332 R11: module specifiers of the launched files", () => {
  let findings: readonly Found[] = [];

  before(() => {
    const sb = makeSandbox();
    const maps = ROWS.map((row, index) => {
      const entry = row.entry ?? "dist/index.js";
      return extension(nameOf(index), {
        manifest: {
          mcpServers: { main: { command: "node", args: [`\${extensionRoot}/${entry}`] } },
        },
        files: { "dist/index.js": null, [entry]: row.source, ...row.files },
      });
    });
    findings = checkJson(sb, organization(sb, ...maps)).findings;
  });
  after(() => disposeSandboxes());

  ROWS.forEach((row, index) => {
    test(`${row.title}: ${row.expect.length === 0 ? "accepted" : row.expect.join(", ")}`, () => {
      const prefix = `extensions/org/${nameOf(index)}/`;
      const own = findings.filter((finding) => finding.file.startsWith(prefix));

      assert.deepEqual(
        own.map((finding) => finding.severity).sort(),
        [...row.expect].sort(),
        own.map((finding) => `${finding.file}: ${finding.message}`).join("\n"),
      );
    });
  });
});
