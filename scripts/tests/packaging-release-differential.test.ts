// packaging-release-differential.test.ts — the entry-level proof against goldens (spec 0257 R24,
// R25). Each case runs through the TypeScript ENTRIES as black boxes, a fresh sandbox per case, and
// what it observed is compared to the stored goldens (`fixtures/packaging-release/`).
//
// The goldens were first generated from the original shell scripts, which were compared leg against
// leg here. The shell leg was retired with the shell libraries (#1715) and this comparison went with
// it, so nothing compared the stored goldens with the entries any more: the goldens drifted
// unnoticed from the provenance work (#2084, #2133) and the `bash` → `node` hints (issue #2202).
// This suite is that comparison alone. When it fails, the entries changed on purpose or by accident:
// review the diff, then regenerate with `scripts/tests/lib/packaging-release-golden-regen.ts`.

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

// The docs and release cases run here; the package and sync cases run in packaging-release-differential-b.test.ts.

describe("packaging and release entries against the stored goldens", () => {
  test("the two halves hold every stored golden", () => {
    const cases = [...CASES_A, ...CASES_B].map((testCase) => testCase.name).sort();
    assert.deepEqual(
      cases,
      readdirSync(GOLDEN_ROOT).sort(),
      "the halves are not the stored goldens",
    );
  });
  for (const testCase of CASES_A) {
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
