// setup-golden-antigravity-b.test.ts — half b of the golden matrix of setup-antigravity-interactive (spec 0256
// requirement 7); setup-golden-antigravity.test.ts runs half a (lib/setup-golden-suite.ts).
import { defineGoldenSuite } from "./lib/setup-golden-suite.ts";

defineGoldenSuite("antigravity", "b");
