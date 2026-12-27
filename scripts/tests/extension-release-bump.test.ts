// extension-release-bump.test.ts — a release of hello-world keeps the build proofs green (issue #2638,
// spec 0254 R22, R23). A release commit changes the version of the extension's manifest and of its
// package.json, and its CHANGELOG.md. The proofs that build the tracked extension must not depend on
// those values, so this test makes such a change in a sandbox copy of the tracked tree and runs, in
// that sandbox, the four sites that read the live extension: the render suite, the golden, the
// provenance render and the Windows proof script. Each must pass, and each suite must run a test.
//
// The nested runs get a minimal environment, never a copy of this run's: a GIT_* variable (a hook
// exports them) would point git at the real repository, NODE_TEST_CONTEXT would change the reporter
// of `node --test`, and NODE_OPTIONS or CI would change the build. Linux and macOS only: the test is
// not wired on Windows.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const EXT = "extensions/core/hello-world";
const RELEASE = "999.0.0";
/** Not copied: nothing the four sites read, and the bulk of the tree. */
const LEFT_OUT: readonly string[] = ["docs/", "specs/", ".github/"];
/** The packages the build loads from the root's `node_modules` (a real copy, never a link). */
const STAGED_PACKAGES: readonly string[] = ["js-yaml", "argparse"];
const SUITES: readonly string[] = [
  "scripts/tests/build-extension-suite-render.test.ts",
  "scripts/tests/extension-golden.test.ts",
  "scripts/tests/extension-provenance-render.test.ts",
];
const PROOF = "scripts/tests/lib/windows-extension-proof.ts";

/** The environment of a nested run, built from nothing: no variable of this run reaches it. */
function nestedEnv(): NodeJS.ProcessEnv {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: os.homedir(),
    TMPDIR: os.tmpdir(),
    LC_ALL: "C",
  };
}

function git(cwd: string, args: string[], input?: string): string {
  const res = spawnSync("git", args, { cwd, env: nestedEnv(), input, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout;
}

/** Fill `root` with a copy of the tracked tree, a git index of it and the staged packages. */
function buildSandbox(root: string): void {
  const files = git(REPO, ["ls-files", "-z"])
    .split("\0")
    .filter((rel) => rel !== "" && !LEFT_OUT.some((prefix) => rel.startsWith(prefix)));
  for (const rel of files) {
    const to = path.join(root, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), to);
  }
  git(root, ["init", "--quiet"]);
  // --force: a tracked file that a copied .gitignore matches is still tracked in the sandbox.
  git(root, ["add", "--force", "--pathspec-from-file=-", "--pathspec-file-nul"], files.join("\0"));
  for (const name of STAGED_PACKAGES) {
    fs.cpSync(path.join(REPO, "node_modules", name), path.join(root, "node_modules", name), {
      recursive: true,
      dereference: true,
    });
  }
}

/**
 * The change a release commit makes to hello-world: both manifests move to RELEASE, and a changelog
 * entry is added. RELEASE is a version no release of the extension reaches, so the proof does not
 * depend on the live version; a manifest that does not change fails the test.
 */
function release(root: string): void {
  const dir = path.join(root, EXT);
  for (const name of ["extension.json", "package.json"]) {
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, "utf8");
    const next = text.replace(/^ {2}"version": "[^"]+"/m, `  "version": "${RELEASE}"`);
    assert.notEqual(next, text, `${name} has no top-level version to bump`);
    fs.writeFileSync(file, next);
  }
  const changelog = path.join(dir, "CHANGELOG.md");
  const text = fs.readFileSync(changelog, "utf8");
  fs.writeFileSync(
    changelog,
    text.replace(
      "# Changelog\n",
      `# Changelog\n\n## hello-world-extension-v${RELEASE}\n\n- A release-shaped entry.\n`,
    ),
  );
}

function nestedNode(root: string, args: string[]): { status: number | null; output: string } {
  const res = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ...args],
    { cwd: root, env: nestedEnv(), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  return { status: res.status, output: `${res.stdout}${res.stderr}` };
}

/** The failing lines of a TAP run, the names that say what broke. */
const notOk = (output: string): string =>
  output
    .split("\n")
    .filter((line) => /^\s*not ok /.test(line))
    .join("\n");

/**
 * Run one suite of the sandbox: it must exit 0 and run at least one test case. Node reports a file
 * that defines no test as one entry named after the file itself, so that entry does not count.
 */
function runSuite(root: string, file: string): void {
  const run = nestedNode(root, ["--test", "--test-reporter=tap", path.join(root, file)]);
  assert.equal(run.status, 0, `${file} failed after the release:\n${notOk(run.output)}`);
  const cases = run.output
    .split("\n")
    .filter((line) => /^\s*ok \d+ - /.test(line) && !line.trimEnd().endsWith(file));
  assert.ok(cases.length > 0, `${file} ran zero tests`);
}

describe("a release of hello-world keeps the build proofs green (spec 0254 R22, R23)", () => {
  let root = "";
  before(() => {
    // Set before the copy, so `after` removes the sandbox even when the copy fails.
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "extension-release-bump-")),
    );
    buildSandbox(root);
    release(root);
  });
  after(() => {
    if (root !== "") fs.rmSync(root, { recursive: true, force: true });
  });

  for (const file of SUITES) {
    it(`${file} passes on the released tree`, () => {
      runSuite(root, file);
    });
  }

  it(`${PROOF} passes on the released tree`, () => {
    const run = nestedNode(root, [path.join(root, PROOF)]);
    assert.equal(run.status, 0, run.output.slice(-4000));
    assert.match(run.output, /^windows-extension-proof: OK$/m);
  });
});
