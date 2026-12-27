// extension-release-bump-b.test.ts — the second half of extension-release-bump.test.ts (issue #2638,
// spec 0254 R22, R23). In a sandbox copy of the tracked tree with hello-world released in it, it runs
// the release and package cases of the packaging differential suite, which read the live extension too.
// It also holds the version-drift tests: a manifest that declares another version fails the golden, and
// the unit tests of pinHelloWorld are in lib/extension-trees.ts.
//
// The sandbox is in lib/extension-release-sandbox.ts. Linux and macOS only: the test is not wired on
// Windows.

import assert from "node:assert/strict";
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
import { createReleasedSandbox, removeSandbox, runSuite } from "./lib/extension-release-sandbox.ts";
import { type FileMap, pinHelloWorld, realHelloWorld } from "./lib/extension-trees.ts";

const GOLDEN = path.resolve(import.meta.dirname, "fixtures", "extension-golden");
/** The packaging suite, and the cases of it that read the live extension (`release-*`, `package-*`). */
const PACKAGING = "scripts/tests/packaging-release-differential.test.ts";
const PACKAGING_CASES = "(release|package)-";

describe("a release of hello-world keeps the build proofs green (spec 0254 R22, R23)", () => {
  let root = "";
  before(() => {
    root = createReleasedSandbox();
  });
  after(() => {
    removeSandbox(root);
  });

  it(`${PACKAGING} passes on the released tree for the cases that read the live extension`, () => {
    runSuite(root, PACKAGING, PACKAGING_CASES);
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
