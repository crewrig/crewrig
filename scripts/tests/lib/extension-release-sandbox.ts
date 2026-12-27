// extension-release-sandbox.ts — the sandbox of the release proofs: a copy of the tracked tree in which
// hello-world is released, and the nested node runs that build and test it. Both halves of
// extension-release-bump (issue #2638, spec 0254 R22, R23) use it: extension-release-bump.test.ts runs
// the render suites, extension-release-bump-b.test.ts runs the Windows proof and the packaging cases.
//
// The nested runs get a minimal environment, never a copy of the caller's: a GIT_* variable (a hook
// exports them) would point git at the real repository, NODE_TEST_CONTEXT would change the reporter
// of `node --test`, and NODE_OPTIONS or CI would change the build.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const EXT = "extensions/core/hello-world";
const RELEASE = "999.0.0";
/** Not copied: nothing the four sites read, and the bulk of the tree. */
const LEFT_OUT: readonly string[] = ["docs/", "specs/", ".github/"];
/** The packages the build loads from the root's `node_modules` (a real copy, never a link). */
const STAGED_PACKAGES: readonly string[] = ["js-yaml", "argparse"];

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
  const next = text.replace(
    "# Changelog\n",
    `# Changelog\n\n## hello-world-extension-v${RELEASE}\n\n- A release-shaped entry.\n`,
  );
  assert.notEqual(next, text, "CHANGELOG.md has no heading to add the release entry under");
  fs.writeFileSync(changelog, next);
}

/**
 * A sandbox of the tracked tree with hello-world released in it, in a fresh directory. The directory
 * is removed again when the copy or the release fails, so the caller holds no directory to clean.
 */
export function createReleasedSandbox(): string {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "extension-release-bump-")),
  );
  try {
    buildSandbox(root);
    release(root);
  } catch (err) {
    removeSandbox(root);
    throw err;
  }
  return root;
}

/** Remove a sandbox made by createReleasedSandbox; the empty string (no sandbox) is a no-op. */
export function removeSandbox(root: string): void {
  if (root !== "") fs.rmSync(root, { recursive: true, force: true });
}

export function nestedNode(
  root: string,
  args: string[],
): { status: number | null; output: string } {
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
 * that defines no test as one entry named after the file itself, so that entry does not count. With
 * `pattern`, only the cases whose full name matches it run; a pattern that matches none runs zero
 * cases and fails here.
 */
export function runSuite(root: string, file: string, pattern?: string): void {
  const filter = pattern === undefined ? [] : [`--test-name-pattern=${pattern}`];
  const run = nestedNode(root, ["--test", "--test-reporter=tap", ...filter, path.join(root, file)]);
  assert.equal(run.status, 0, `${file} failed after the release:\n${notOk(run.output)}`);
  const cases = run.output
    .split("\n")
    .filter((line) => /^\s*ok \d+ - /.test(line) && !line.trimEnd().endsWith(file));
  assert.ok(
    cases.length > 0,
    `${file} ran zero tests${pattern === undefined ? "" : ` for ${pattern}`}`,
  );
}
