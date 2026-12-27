// setup-golden-copilot-b.test.ts — half b of the golden matrix of setup-copilot-interactive (spec 0256 requirement 7);
// setup-golden-copilot.test.ts runs half a (lib/setup-golden-suite.ts).
import { defineGoldenSuite } from "./lib/setup-golden-suite.ts";

defineGoldenSuite("copilot", "b");
