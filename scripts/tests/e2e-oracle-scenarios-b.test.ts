// e2e-oracle-scenarios-b.test.ts — half b of the entry leg of the end-to-end oracle (spec 0261 R5, R7, R8): the
// registered cases at odd positions. e2e-oracle-scenarios.test.ts runs half a; the bodies and the guard that the
// halves add up are in lib/e2e-oracle-entry-suite.ts.

import { defineEntryLeg } from "./lib/e2e-oracle-entry-suite.ts";

defineEntryLeg("b");
