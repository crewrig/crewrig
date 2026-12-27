// packaging-release-differential-b.test.ts — the package and sync half of the entry-level proof against
// goldens (spec 0257 R24, R25). The docs and release cases run in packaging-release-differential.test.ts;
// the two files are split only so that CI runs them in parallel. Each case runs through the TypeScript
// ENTRIES as black boxes, a fresh sandbox per case, and what it observed is compared to the stored goldens
// (`fixtures/packaging-release/`). When a case fails, review the diff, then regenerate with
// `scripts/tests/lib/packaging-release-golden-regen.ts`.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, test } from "node:test";

import { CASES_A, CASES_B } from "./lib/packaging-release-differential.ts";
import {
  compareGolden,
  GOLDEN_ROOT,
  goldenFiles,
  readGolden,
} from "./lib/packaging-release-golden.ts";
import { observe } from "./lib/packaging-release-observe.ts";

describe("packaging and release entries against the stored goldens", () => {
  test("the two halves hold every stored golden", () => {
    const cases = [...CASES_A, ...CASES_B].map((testCase) => testCase.name).sort();
    assert.deepEqual(
      cases,
      readdirSync(GOLDEN_ROOT).sort(),
      "the halves are not the stored goldens",
    );
  });
  for (const testCase of CASES_B) {
    test(testCase.name, () => {
      const stored = readGolden(testCase.name);
      assert.notEqual(stored.size, 0, `${testCase.name}: no golden stored`);
      assert.deepEqual(
        compareGolden(goldenFiles(observe("ts", testCase)), stored),
        [],
        `${testCase.name}: TypeScript entry against the golden; regenerate with packaging-release-golden-regen.ts after reviewing the diff`,
      );
    });
  }
});
