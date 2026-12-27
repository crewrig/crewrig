// extension-release-bump.test.ts — a release of hello-world keeps the build proofs green (issue #2638,
// spec 0254 R22, R23). A release commit changes the version of the extension's manifest and of its
// package.json, and its CHANGELOG.md. The proofs that build the tracked extension must not depend on
// those values, so this test makes such a change in a sandbox copy of the tracked tree and runs, in
// that sandbox, the four sites that read the live extension: the render suite, the golden, the
// provenance render and the Windows proof script; and the release and package cases of the packaging
// differential suite, which read it too. Each must pass, and each suite must run a test. A last test
// fails when a committed test stores the live changelog, which the next release would rewrite.
//
// The nested runs get a minimal environment, never a copy of this run's: a GIT_* variable (a hook
// exports them) would point git at the real repository, NODE_TEST_CONTEXT would change the reporter
// of `node --test`, and NODE_OPTIONS or CI would change the build. Linux and macOS only: the test is
// not wired on Windows.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { runTs } from "./lib/extension-run-ts.ts";
import {
  collectFiles,
  diffFiles,
  expectedGolden,
  extensionRoot,
  outputDirs,
} from "./lib/extension-run.ts";
import {
  type FileMap,
  HELLO_WORLD_CHANGELOG,
  HELLO_WORLD_VERSION,
  pinHelloWorld,
  realHelloWorld,
} from "./lib/extension-trees.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const GOLDEN = path.resolve(import.meta.dirname, "fixtures", "extension-golden");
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
/** The packaging suite, and the cases of it that read the live extension (`release-*`, `package-*`). */
const PACKAGING = "scripts/tests/packaging-release-differential.test.ts";
const PACKAGING_CASES = "(release|package)-";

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
 * that defines no test as one entry named after the file itself, so that entry does not count. With
 * `pattern`, only the cases whose full name matches it run; a pattern that matches none runs zero
 * cases and fails here.
 */
function runSuite(root: string, file: string, pattern?: string): void {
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

  it(`${PACKAGING} passes on the released tree for the cases that read the live extension`, () => {
    runSuite(root, PACKAGING, PACKAGING_CASES);
  });
});

/** A manifest of the subject that declares `version`, in the shape of the tracked ones. */
const manifest = (version: string): string =>
  `${JSON.stringify({ name: "hello-world", version, description: "A fixture." }, null, 2)}\n`;

describe("pinHelloWorld pins the version only when the manifests agree (issue #2638)", () => {
  it("pins the version in both manifests when they declare the same one", () => {
    const files: FileMap = {
      "extension.json": manifest("4.5.6"),
      "package.json": manifest("4.5.6"),
      "CHANGELOG.md": "Release notes.\n",
    };
    const out = pinHelloWorld(files);
    assert.equal(out["extension.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["package.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
    assert.equal(files["extension.json"], manifest("4.5.6"), "the input is not changed");
  });

  it("pins neither manifest when they disagree, and pins the changelog", () => {
    const out = pinHelloWorld({
      "extension.json": manifest("5.0.0"),
      "package.json": manifest("2.1.1"),
      "CHANGELOG.md": "Release notes.\n",
    });
    assert.equal(out["extension.json"], manifest("5.0.0"));
    assert.equal(out["package.json"], manifest("2.1.1"));
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
  });

  it("pins extension.json alone when there is no package.json", () => {
    const out = pinHelloWorld({
      "extension.json": manifest("4.5.6"),
      "CHANGELOG.md": "Release notes.\n",
    });
    assert.equal(out["extension.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["package.json"], undefined);
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
  });
});

/** `files` with the version line of `name` set to `version`, the rest unchanged: one manifest drifts. */
function drift(files: FileMap, name: string, version: string): FileMap {
  const text = files[name];
  assert.ok(text !== undefined, `${name} is missing`);
  const next = text.replace(/^ {2}"version": "[^"]+"/m, `  "version": "${version}"`);
  assert.notEqual(next, text, `${name} has no top-level version to drift`);
  return { ...files, [name]: next };
}

/** Per golden output of hello-world, the files that differ from the golden when `files` is built. */
function buildDiffs(files: FileMap): Record<string, string[]> {
  const tree = extensionRoot({ "hello-world": files });
  try {
    const run = runTs(tree, "build-extension", ["--target", "all", "hello-world"]);
    assert.equal(run.status, 0, run.stderr);
    const diffs: Record<string, string[]> = {};
    for (const [label, dir] of Object.entries(outputDirs(tree, "hello-world"))) {
      const golden = expectedGolden(path.join(GOLDEN, "hello-world", label), process.platform);
      diffs[label] = diffFiles(golden, collectFiles(dir));
    }
    return diffs;
  } finally {
    tree.dispose();
  }
}

/** The golden outputs that differ when extension.json declares another version (package.json fixed). */
const EXTENSION_DRIFT: Readonly<Record<string, readonly string[]>> = {
  gemini: ["differs: extension.json", "differs: gemini-extension.json"],
  "claude-plugin": ["differs: .claude-plugin/plugin.json"],
  "copilot-plugin": ["differs: plugin.json"],
  "antigravity-plugin": ["differs: plugin.json"],
  gaps: [],
};

/** The golden outputs that differ when package.json declares another version (extension.json fixed). */
const PACKAGE_DRIFT: Readonly<Record<string, readonly string[]>> = {
  gemini: [
    "differs: GEMINI.md",
    "differs: agents/reference-guide/AGENT.md",
    "differs: commands/hello.toml",
    "differs: crewrig-provenance.json",
    "differs: package.json",
    "differs: skills/greeter/SKILL.md",
  ],
  "claude-plugin": [
    "differs: CLAUDE.md",
    "differs: agents/reference-guide.md",
    "differs: crewrig-provenance.json",
    "differs: package.json",
    "differs: skills/greeter/SKILL.md",
    "differs: skills/hello/SKILL.md",
  ],
  "copilot-plugin": [
    "differs: agents/reference-guide.agent.md",
    "differs: crewrig-provenance.json",
    "differs: package.json",
    "differs: skills/greeter/SKILL.md",
    "differs: skills/hello-world-context/SKILL.md",
    "differs: skills/hello/SKILL.md",
  ],
  "antigravity-plugin": [
    "differs: agents/reference-guide.md",
    "differs: crewrig-provenance.json",
    "differs: package.json",
    "differs: rules/AGENTS.md",
    "differs: skills/greeter/SKILL.md",
    "differs: skills/hello/SKILL.md",
  ],
  gaps: [],
};

describe("a version drift between the manifests fails the golden (issue #2638)", () => {
  const real = realHelloWorld();

  it("extension.json declaring another version: the golden names its outputs", () => {
    const subject = pinHelloWorld(drift(real, "extension.json", "5.0.0"));
    assert.deepEqual(buildDiffs(subject), EXTENSION_DRIFT);
  });

  it("package.json declaring another version: the golden names its outputs", () => {
    const subject = pinHelloWorld(drift(real, "package.json", "5.0.0"));
    assert.deepEqual(buildDiffs(subject), PACKAGE_DRIFT);
  });
});

/**
 * What a stored golden would hold for the live changelog of hello-world: its sha256 raw and with its
 * version written as `<VERSION>` (the packaging goldens), and its first release heading in both forms.
 */
function liveChangelogNeedles(): string[] {
  const dir = path.join(REPO, EXT);
  const raw = fs.readFileSync(path.join(dir, "CHANGELOG.md"));
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, "extension.json"), "utf8")) as {
    version: string;
  };
  const normal = raw.toString("latin1").replaceAll(version, "<VERSION>");
  const heading = /^## \[hello-world-extension-v[^\]\n]*\]/m.exec(raw.toString("utf8"))?.[0];
  assert.ok(heading !== undefined, "CHANGELOG.md of hello-world has no release heading");
  return [
    crypto.createHash("sha256").update(raw).digest("hex"),
    crypto.createHash("sha256").update(normal, "latin1").digest("hex"),
    heading,
    heading.replaceAll(version, "<VERSION>"),
  ];
}

describe("no committed test stores the live changelog of hello-world (issue #2638)", () => {
  it("no tracked file under scripts/tests holds its sha256 or its first release heading", () => {
    const needles = liveChangelogNeedles();
    const found = spawnSync(
      "git",
      ["grep", "-l", "-F", ...needles.flatMap((needle) => ["-e", needle]), "--", "scripts/tests"],
      { cwd: REPO, env: nestedEnv(), encoding: "utf8" },
    );
    assert.ok(found.status === 0 || found.status === 1, found.stderr);
    const holders = found.status === 0 ? found.stdout.trim().split("\n") : [];
    assert.equal(
      holders.length,
      0,
      `${holders.join(", ")} stores the live CHANGELOG.md of hello-world (or its first release heading), ` +
        "which the next release rewrites: pin the subject with pinHelloWorld (scripts/tests/lib/extension-trees.ts) " +
        "and regenerate the stored value from the pinned subject instead",
    );
  });
});
