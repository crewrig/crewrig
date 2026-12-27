// create-extension-combinations-b.test.ts — the second half of the component subsets of
// create-extension-combinations.test.ts: the masks that select an odd number of components (the
// halves are in lib/create-extension-mask-halves.ts). The cases, names and bodies are the same
// (lib/create-extension-combinations-suite.ts), and the guard below fails when the halves stop
// adding up to the 64 masks. On win32 this file runs masks 21 and 42.

import assert from "node:assert/strict";
import { test } from "node:test";

import { defineCombinations } from "./lib/create-extension-combinations-suite.ts";
import { ALL_MASKS, halvesUnion, masksOf, win32Union } from "./lib/create-extension-mask-halves.ts";

test("the two halves add up to the 64 masks, and on win32 they run 0, 21, 42 and 63", () => {
  assert.deepEqual(halvesUnion(), [...ALL_MASKS]);
  assert.deepEqual(win32Union(), [0, 21, 42, 63]);
});

defineCombinations(masksOf("b"));
