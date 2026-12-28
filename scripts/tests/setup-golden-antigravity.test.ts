// setup-golden-antigravity.test.ts — the golden matrix of setup-antigravity-interactive (spec 0256 requirement 7),
// half a of its cases; setup-golden-antigravity-b.test.ts runs the other half (lib/setup-golden-suite.ts).
import { defineGoldenSuite } from "./lib/setup-golden-suite.ts";

defineGoldenSuite("antigravity", "a");
