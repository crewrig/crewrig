// create-extension-differential-suite.ts — the manifest leg of the scaffolder differential, one test per mask of a
// half (the halves are in create-extension-mask-halves.ts). create-extension-differential.test.ts and its -b twin
// call `defineManifestMasks` with their half: the entry of each mask against the committed manifest of that mask.

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";

import type { createCases } from "./create-extension-cases.ts";
import { maskSpec } from "./create-extension-cases.ts";
import { diffManifests, goldenFile, manifestOf, readGolden } from "./create-extension-golden.ts";

export function defineManifestMasks(
  cases: ReturnType<typeof createCases>,
  masks: readonly number[],
): void {
  describe("the entry against the committed manifests (the masks of this half)", () => {
    test("a manifest exists for every mask", () => {
      for (const mask of masks) assert.ok(fs.existsSync(goldenFile(mask)), `mask ${mask}`);
    });
    for (const mask of masks) {
      test(`mask ${mask}`, () => {
        const observed = cases.observe("entry", maskSpec(mask));
        assert.equal(observed.status, 0, observed.stderr);
        assert.deepEqual(diffManifests(manifestOf(observed), readGolden(mask)), []);
      });
    }
  });
}
