// create-extension-combinations.test.ts — for EVERY combination of the six components the
// scaffolder offers (the 64 subsets, the empty one included), the produced tree renders for every
// target and passes the single check capability with no edit, and no placeholder literal survives
// in it. Replaces scripts/tests/test-create-extension-combinations.sh (spec 0265, row J2; spec
// 0183 R2). The `fzf` stub is gone: the selection is `--components <csv>` (the shim test keeps the
// env channel and proves a stub `fzf` on PATH is ignored). The gap-derivation groups (G3-G5) are
// in create-extension-gap-derivation.test.ts.
//
// The masks are in two halves, so the two files take about the same time: this file runs half a
// (an even number of components), create-extension-combinations-b.test.ts the other. The guard
// below fails when the halves stop adding up to the 64 masks. The budget is per file: the Bash
// suite warned above 300 s. On win32 only masks 0, 21, 42 and 63 run, split between the halves:
// 64 clones of the tree are not affordable on windows-latest, and windows-create-extension.test.ts
// proves the scaffolder there.

import assert from "node:assert/strict";
import { test } from "node:test";

import { defineCombinations } from "./lib/create-extension-combinations-suite.ts";
import { ALL_MASKS, halvesUnion, masksOf, win32Union } from "./lib/create-extension-mask-halves.ts";

test("the two halves add up to the 64 masks, and on win32 they run 0, 21, 42 and 63", () => {
  assert.deepEqual(halvesUnion(), [...ALL_MASKS]);
  assert.deepEqual(win32Union(), [0, 21, 42, 63]);
});

defineCombinations(masksOf("a"));
