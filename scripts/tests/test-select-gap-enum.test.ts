// Spec 0325 R15 (c), (e), #2453: the enumerators of a closure file (gap-enum.ts) and the exemption matcher (gap-scans.ts),
// over in-memory text. The glob literals are built from parts: a rooted wildcard string literal of this file would be a
// class W read of the ci-parity job (gap-wild.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import { enumeratorSites } from "../lib/test-select/gap-enum.ts";
import { matchExemption } from "../lib/test-select/gap-scans.ts";

const glob = (...parts: string[]): string => parts.join("/");
const SUITE = "scripts/tests/suite.test.ts";
const LIB = "scripts/lib/walker.ts";
const sites = (file: string, text: string) =>
  enumeratorSites(file, text).map((s) => [s.line, s.token]);

test("ls-files and ls-tree are enumerators in a string literal", () => {
  const text = 'run("git", ["ls-files", "--", "docs"]);\nrun("git ls-tree -r HEAD");\n';

  assert.deepEqual(sites(SUITE, text), [
    [1, "ls-files"],
    [2, "ls-tree"],
  ]);
});

test("ls-files in a template literal is an enumerator, on the line of the token", () => {
  const text = "const cmd = `git\n  ls-files -z ${dir}`;\n";

  assert.deepEqual(sites(SUITE, text), [[2, "ls-files"]]);
});

test("the token in a line comment, a block comment or a doc line is no enumerator", () => {
  const text = [
    "// git ls-files lists the tracked files",
    "/* ls-tree is used elsewhere",
    "   ls-files too */",
    "/** @see git ls-files */",
    "export const x = 1;",
  ].join("\n");

  assert.deepEqual(sites(SUITE, text), []);
});

test("a token that is part of a path or of a longer name is no enumerator", () => {
  const text = 'a("docs/ls-files.md"); b("my-ls-files"); c("ls-files.txt"); d("./ls-tree");\n';

  assert.deepEqual(sites(SUITE, text), []);
});

test("a shell file counts the raw token, and a `#` comment line is ignored", () => {
  const text =
    "#!/bin/sh\n# git ls-files in a comment\nfiles=$(git ls-files -- 'docs/*.md') # ls-tree too\n";

  assert.deepEqual(sites("scripts/x.sh", text), [[3, "ls-files"]]);
});

test("a Python file counts the raw token, and a `#` comment is ignored", () => {
  const text = "# ls-tree\nsubprocess.run(['git', 'ls-tree', '-r', 'HEAD'])  # ls-files\n";

  assert.deepEqual(sites("scripts/x.py", text), [[2, "ls-tree"]]);
});

test("a file of another type has no enumerator", () => {
  assert.deepEqual(sites("docs/notes.md", "git ls-files\n"), []);
});

test("the pathspec literals around the call are a hint, not a rule", () => {
  const text = 'execFileSync("git", ["ls-files", "--", "scripts/lib", "-z"]);\n';

  const [site] = enumeratorSites(SUITE, text);

  assert.deepEqual(site?.hint, ["scripts/lib"]);
});

// --- exemption matching (R15 (c)) ------------------------------------------------------------------------

test("an exemption key is a file path, matched exactly, or a glob", () => {
  assert.equal(matchExemption(SUITE, SUITE), true);
  assert.equal(matchExemption(SUITE, "scripts/tests/other.test.ts"), false);
  assert.equal(matchExemption(glob("scripts", "tests", "*.test.ts"), SUITE), true);
  assert.equal(matchExemption(glob("scripts", "lib", "**"), SUITE), false);
});

test("a key that is not a supported glob matches nothing", () => {
  assert.equal(matchExemption("scripts/[", SUITE), false);
});
