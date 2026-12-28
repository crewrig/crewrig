// create-extension-differential-b.test.ts — the second half of the manifest leg of
// create-extension-differential.test.ts: the entry of each mask that selects an odd number of
// components, against the committed manifest of that mask (the halves are in
// lib/create-extension-mask-halves.ts). The cases are the ones of lib/create-extension-differential-suite.ts,
// and the guard below fails when the halves stop adding up to the 64 masks. The shell leg and the
// behaviours only the entry has stay in create-extension-differential.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createCases } from "./lib/create-extension-cases.ts";
import { defineManifestMasks } from "./lib/create-extension-differential-suite.ts";
import { ALL_MASKS, HALVES, halvesUnion } from "./lib/create-extension-mask-halves.ts";

test("the two halves add up to the 64 masks", () => {
  assert.deepEqual(halvesUnion(), [...ALL_MASKS]);
});

defineManifestMasks(createCases(), HALVES.b);
