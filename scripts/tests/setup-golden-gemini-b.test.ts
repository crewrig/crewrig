// setup-golden-gemini-b.test.ts — half b of the golden matrix of setup-gemini-interactive (spec 0256 requirement 7);
// setup-golden-gemini.test.ts runs half a (lib/setup-golden-suite.ts).
import { defineGoldenSuite } from "./lib/setup-golden-suite.ts";

defineGoldenSuite("gemini", "b");
