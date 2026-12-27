// extension-release-bump.test.ts — a release of hello-world keeps the build proofs green (issue #2638,
// spec 0254 R22, R23). A release commit changes the version of the extension's manifest and of its
// package.json, and its CHANGELOG.md. The proofs that build the tracked extension must not depend on
// those values, so this test makes such a change in a sandbox copy of the tracked tree and runs, in
// that sandbox, the three suites that read the live extension through the build (the render suite, the
// golden and the provenance render) and the Windows proof script. Each must pass, and each suite must
// run a test. The second half, extension-release-bump-b.test.ts, runs the packaging cases that read the
// live extension, and the version-drift tests. The guard that fails when a committed test stores the
// live changelog is packaging-release-live-changelog.test.ts.
//
// The sandbox is in lib/extension-release-sandbox.ts. Linux and macOS only: the test is not wired on
// Windows.

import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import {
  createReleasedSandbox,
  nestedNode,
  removeSandbox,
  runSuite,
} from "./lib/extension-release-sandbox.ts";

const SUITES: readonly string[] = [
  "scripts/tests/build-extension-suite-render.test.ts",
  "scripts/tests/extension-golden.test.ts",
  "scripts/tests/extension-provenance-render.test.ts",
];
const PROOF = "scripts/tests/lib/windows-extension-proof.ts";

describe("a release of hello-world keeps the build proofs green (spec 0254 R22, R23)", () => {
  let root = "";
  before(() => {
    root = createReleasedSandbox();
  });
  after(() => {
    removeSandbox(root);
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
