// node-floor-guard.test.ts — tests for scripts/lib/node-floor-guard.js (spec 0240 R1-R3, as amended by #2494).
//
// No continuous-integration job runs a Node.js release below 24, so the refusal is proven here without one:
//   (a) a child process runs the guard under a simulated `process.version` below 24 (a preload overrides it), and
//       the diagnostic is asserted: exit 1, empty stdout, one stderr line naming the version found, the floor and the
//       download page, and no module-loading or syntax error instead;
//   (b) an ES5-only scanner reads the guard source and reports every construct an old release cannot parse. The
//       guard is plain ES5 so that it can print its diagnostic on such a release; the scanner keeps it that way.
// `evaluate` is exercised directly for the version matrix, and the opt-in `--deps` mode is covered two ways:
// `evaluateDeps` as a pure function, and the file itself, copied into a scratch repository root with no node_modules.
//
// Built-in modules only (`node:*`): the `node-floor-guard` job runs this file without an install.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUARD = path.join(REPO, "scripts", "lib", "node-floor-guard.js");

interface Verdict {
  ok: boolean;
  message: string;
}

interface Guard {
  FLOOR: number;
  evaluate: (versionString: string) => Verdict;
  evaluateDeps: (existsFn: (relativePath: string) => boolean) => Verdict;
}

const guard = createRequire(import.meta.url)(GUARD) as Guard;

describe("evaluate", () => {
  test("the floor is 24", () => {
    assert.equal(guard.FLOOR, 24);
  });

  for (const version of ["v24.0.0", "v26.1.0"]) {
    test(`accepts ${version}`, () => {
      assert.deepEqual(guard.evaluate(version), { ok: true, message: "" });
    });
  }

  for (const version of ["v20.19.5", "v20.19.24", "v22.12.0", "v0.12.18"]) {
    test(`rejects ${version} with the stable diagnostic`, () => {
      const verdict = guard.evaluate(version);
      assert.equal(verdict.ok, false);
      assert.ok(verdict.message.includes("requires Node.js >= 24"), verdict.message);
      assert.ok(verdict.message.includes(`${version} detected`), verdict.message);
      assert.ok(verdict.message.includes("https://nodejs.org/en/download"), verdict.message);
    });
  }

  test("rejects an unparseable version string", () => {
    assert.equal(guard.evaluate("garbage").ok, false);
  });
});

describe("direct execution on the running Node.js", () => {
  test("exits 0 with empty stdout and stderr", () => {
    const res = spawnSync(process.execPath, [GUARD], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "");
    assert.equal(res.stderr, "");
  });
});

/** Runs the guard in a child process whose `process.version` a preload overrides with `version`. */
function runWithVersion(version: string) {
  const preload = `Object.defineProperty(process,"version",{value:${JSON.stringify(version)}});`;
  return spawnSync(process.execPath, ["-e", `${preload}require(${JSON.stringify(GUARD)})`], {
    encoding: "utf8",
  });
}

describe("refusal under a simulated version, in a child process (part a)", () => {
  for (const version of ["v20.19.5", "v22.12.0", "v23.9.9", "v18.0.0"]) {
    test(`${version} exits 1 with one stderr line and no module-loading or syntax error`, () => {
      const res = runWithVersion(version);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr.trimEnd().split("\n").length, 1, res.stderr);
      assert.ok(res.stderr.includes(`${version} detected`), res.stderr);
      assert.ok(res.stderr.includes("requires Node.js >= 24"), res.stderr);
      assert.ok(res.stderr.includes("https://nodejs.org/en/download"), res.stderr);
      assert.doesNotMatch(res.stderr, /SyntaxError|ERR_|Cannot find module/);
    });
  }

  test("the same preload with v24.0.0 exits 0 with empty stdout and stderr (the preload is the only variable)", () => {
    const res = runWithVersion("v24.0.0");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "");
    assert.equal(res.stderr, "");
  });
});

describe("evaluateDeps (--deps, opt-in)", () => {
  test("accepts when node_modules/js-yaml/package.json exists", () => {
    const asked: string[] = [];
    const verdict = guard.evaluateDeps((relativePath) => {
      asked.push(relativePath);
      return true;
    });
    assert.deepEqual(verdict, { ok: true, message: "" });
    assert.deepEqual(asked, ["node_modules/js-yaml/package.json"]);
  });

  test("rejects a missing js-yaml with one line naming the remedy", () => {
    const verdict = guard.evaluateDeps(() => false);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.message.includes("run: task lint-bootstrap"), verdict.message);
    assert.ok(verdict.message.includes("node_modules/js-yaml"), verdict.message);
    assert.equal(verdict.message.includes("\n"), false);
  });
});

/**
 * Creates a scratch repository root under os.tmpdir() holding a copy of the
 * guard at scripts/lib/, runs `body` with it, and removes the root afterwards.
 * The guard resolves its repository root from its own location, so the copy
 * makes the root the scratch directory and leaves the real node_modules out.
 */
function withScratchRoot(body: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), "node-floor-guard-"));
  try {
    mkdirSync(path.join(root, "scripts", "lib"), { recursive: true });
    copyFileSync(GUARD, path.join(root, "scripts", "lib", "node-floor-guard.js"));
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runCopy(root: string, args: string[]) {
  return spawnSync(
    process.execPath,
    [path.join(root, "scripts", "lib", "node-floor-guard.js"), ...args],
    { encoding: "utf8", cwd: root },
  );
}

describe("--deps on a scratch root with no node_modules", () => {
  test("exits 1 with one stderr line naming the remedy", () => {
    withScratchRoot((root) => {
      const res = runCopy(root, ["--deps"]);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr.trimEnd().split("\n").length, 1, res.stderr);
      assert.ok(res.stderr.includes("run: task lint-bootstrap"), res.stderr);
    });
  });

  test("exits 0 with empty stdout and stderr once js-yaml is installed", () => {
    withScratchRoot((root) => {
      const pkgDir = path.join(root, "node_modules", "js-yaml");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(path.join(pkgDir, "package.json"), "{}\n");
      const res = runCopy(root, ["--deps"]);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr, "");
    });
  });
});

describe("default mode on a scratch root with no node_modules", () => {
  test("exits 0 with empty stdout and stderr (no dependency check)", () => {
    withScratchRoot((root) => {
      const res = runCopy(root, []);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr, "");
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// ES5-only scanner (part b). A tokenizer, not a parser. It skips comments, quoted strings and regex literals, and
// flags each construct of FLAGGED_WORDS and the punctuators below wherever it occurs as code. A template literal is
// flagged at its opening backtick, and its body is skipped up to the next unescaped backtick (a backtick nested in
// `${}` is not followed). A `/` starts a regex literal unless the previous code token can end an expression; a
// closing `)`, `]` or `}` is taken to end one, so a regex literal directly after a block is not recognised.

interface Es5Finding {
  line: number;
  construct: string;
}

const FLAGGED_WORDS = new Set(["const", "let", "class", "async", "await", "import", "yield"]);
const WORDS_BEFORE_EXPRESSION = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);

type Previous =
  | { kind: "none" }
  | { kind: "value" }
  | { kind: "word"; text: string }
  | { kind: "punct"; text: string };

/** The index just past a quoted string starting at `start`; stops before a raw line feed (unterminated). */
function skipQuoted(source: string, start: number): number {
  const quote = source.charAt(start);
  let i = start + 1;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === quote) return i + 1;
    if (ch === "\n") return i;
    i += ch === "\\" ? 2 : 1;
  }
  return source.length;
}

/** The index just past the template literal whose opening backtick is at `start`. */
function skipTemplate(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === "`") return i + 1;
    i += ch === "\\" ? 2 : 1;
  }
  return source.length;
}

/** The index just past the regex literal (with its flags) whose opening slash is at `start`. */
function skipRegex(source: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === "\n") return i;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
    } else if (ch === "[") {
      inClass = true;
    } else if (ch === "/") {
      i++;
      while (i < source.length && /[A-Za-z]/.test(source.charAt(i))) i++;
      return i;
    }
    i++;
  }
  return source.length;
}

function regexMayStart(previous: Previous): boolean {
  if (previous.kind === "none") return true;
  if (previous.kind === "value") return false;
  if (previous.kind === "word") return WORDS_BEFORE_EXPRESSION.has(previous.text);
  return ![")", "]", "}"].includes(previous.text);
}

function findEs5Violations(source: string): Es5Finding[] {
  const findings: Es5Finding[] = [];
  const flag = (pos: number, construct: string): void => {
    findings.push({ line: source.slice(0, pos).split("\n").length, construct });
  };
  let previous: Previous = { kind: "none" };
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (/\s/.test(c)) {
      i++;
    } else if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (c === '"' || c === "'") {
      i = skipQuoted(source, i);
      previous = { kind: "value" };
    } else if (c === "`") {
      flag(i, "`");
      i = skipTemplate(source, i);
      previous = { kind: "value" };
    } else if (c === "/" && regexMayStart(previous)) {
      i = skipRegex(source, i);
      previous = { kind: "value" };
    } else if (/[A-Za-z_$]/.test(c)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source.charAt(end))) end++;
      const word = source.slice(i, end);
      if (FLAGGED_WORDS.has(word)) flag(i, word);
      previous = { kind: "word", text: word };
      i = end;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9A-Za-z_.]/.test(source.charAt(end))) end++;
      previous = { kind: "value" };
      i = end;
    } else if (c === "=" && next === ">") {
      flag(i, "=>");
      previous = { kind: "punct", text: "=>" };
      i += 2;
    } else if (c === "?" && next === "?") {
      flag(i, "??");
      previous = { kind: "punct", text: "??" };
      i += 2;
    } else if (c === "?" && next === "." && !/[0-9]/.test(source.charAt(i + 2))) {
      flag(i, "?.");
      previous = { kind: "punct", text: "?." };
      i += 2;
    } else if (c === "." && next === "." && source.charAt(i + 2) === ".") {
      flag(i, "...");
      previous = { kind: "punct", text: "..." };
      i += 3;
    } else {
      previous = { kind: "punct", text: c };
      i++;
    }
  }
  return findings;
}

describe("ES5-only scanner (part b): each construct is flagged", () => {
  const cases: [string, string][] = [
    ["const", "const a = 1;"],
    ["let", "let a = 1;"],
    ["class", "class A {}"],
    ["async", "async function f() {}"],
    ["await", "function f() { await g(); }"],
    ["import", "import x from 'y';"],
    ["yield", "function* g() { yield 1; }"],
    ["=>", "var f = (x) => x;"],
    ["`", "var s = `a`;"],
    ["?.", "var v = a?.b;"],
    ["??", "var v = a ?? b;"],
    ["...", "var f = function (...args) { return args; };"],
  ];
  for (const [construct, source] of cases) {
    test(`flags ${construct} in ${JSON.stringify(source)}`, () => {
      const found = findEs5Violations(source).map((f) => f.construct);
      assert.ok(found.includes(construct), `found ${JSON.stringify(found)}`);
    });
  }
});

describe("ES5-only scanner (part b): comments, strings and regex literals do not hide code", () => {
  test("https:// inside a string does not break the scan: the const after it is flagged on its line", () => {
    assert.deepEqual(findEs5Violations('var u = "https://x";\nconst z = 1;\n'), [
      { line: 2, construct: "const" },
    ]);
  });

  test("a // comment ends at the line feed: a construct in it is not flagged, the next line is scanned", () => {
    assert.deepEqual(findEs5Violations("// const x = () => 1;\nvar a = 1;\n"), []);
    assert.deepEqual(findEs5Violations("var a = 1; // trailing let\nlet b = 2;\n"), [
      { line: 2, construct: "let" },
    ]);
  });

  test("a block comment and a string holding a quote are skipped", () => {
    assert.deepEqual(findEs5Violations("/* class A {} */ var s = 'it\\'s async';\n"), []);
  });

  test("a regex literal holding // or a quote is skipped, a character class holding a slash too", () => {
    assert.deepEqual(findEs5Violations("var r = /a\\/\\/b['\"]/;\nvar q = /[/]x/;\n"), []);
  });

  test("a division is not taken for a regex literal", () => {
    assert.deepEqual(findEs5Violations("var d = a / b / c; var e = d / 2;\n"), []);
  });

  test("a ? followed by a digit is the conditional operator, not optional chaining", () => {
    assert.deepEqual(findEs5Violations("var v = a ? .5 : 1;\n"), []);
  });

  test("plain ES5 holding a comment with a URL and a backtick, a string and a regex is not flagged", () => {
    const sample = [
      '"use strict";',
      "// header, with https://x and a backtick ` in a comment",
      "var FLOOR = 24;",
      "function evaluate(v) {",
      "  var match = /^v?(\\d+)\\./.exec(String(v));",
      "  return match ? parseInt(match[1], 10) : NaN;",
      "}",
    ].join("\n");
    assert.deepEqual(findEs5Violations(sample), []);
  });
});

describe("ES5-only scanner (part b): the real guard source", () => {
  test("the guard source holds no construct an old release cannot parse", () => {
    assert.deepEqual(findEs5Violations(readFileSync(GUARD, "utf8")), []);
  });
});
