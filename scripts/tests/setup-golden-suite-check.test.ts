// setup-golden-suite-check.test.ts — the per-case check of lib/setup-golden-suite.ts (spec 0256 requirement 7). In compare
// mode a case also has to pass the check that a regeneration of it writes nothing (assertRegenWritesNothing, called by
// checkCase). The golden suites skip off Linux, so this test runs checkCase with stub steps on every platform: it fails
// when that call is removed. It also pins the suite's default steps to the real functions.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { casesFor } from "./lib/setup-golden-all.ts";
import { assertRegenWritesNothing, checkGolden } from "./lib/setup-golden-regen.ts";
import { runSetupCase, type CaseResult } from "./lib/setup-golden-run.ts";
import { checkCase, type CaseSteps, REAL_STEPS } from "./lib/setup-golden-suite.ts";
import type { GoldenCase } from "./lib/setup-golden-types.ts";
import type { Leg } from "./lib/setup-sandbox.ts";

const LEG: Leg = "ts";
const RESULT = {} as CaseResult;

function firstCase(): GoldenCase {
  const c = casesFor("claude")[0];
  assert.ok(c !== undefined, "claude has at least one golden case");
  return c;
}

/** Stub steps that record their calls in order; the golden check throws when `failGolden` is set. */
function stubs(failGolden = false) {
  const seen: string[] = [];
  const regen: { c: GoldenCase; result: CaseResult; leg: string }[] = [];
  const steps: CaseSteps = {
    run: async (c, leg) => {
      seen.push(`run ${c.id} ${leg}`);
      return RESULT;
    },
    golden: () => {
      seen.push("golden");
      if (failGolden) throw new Error("golden mismatch");
    },
    regenWritesNothing: (c, result, leg) => {
      seen.push("regen");
      regen.push({ c, result, leg });
    },
  };
  return { steps, seen, regen };
}

describe("checkCase: the regeneration check of a case in compare mode", () => {
  it("runs the golden check, then the regeneration check, on the same case, leg and result", async () => {
    const c = firstCase();
    const { steps, seen, regen } = stubs();

    await checkCase(c, LEG, false, steps);

    assert.deepEqual(seen, [`run ${c.id} ${LEG}`, "golden", "regen"]);
    assert.equal(regen.length, 1, "the regeneration check runs once");
    assert.equal(regen[0]?.c, c);
    assert.equal(regen[0]?.leg, LEG);
    assert.equal(regen[0]?.result, RESULT);
  });

  it("in regeneration mode the golden check runs and the regeneration check does not", async () => {
    const c = firstCase();
    const { steps, seen, regen } = stubs();

    await checkCase(c, LEG, true, steps);

    assert.deepEqual(seen, [`run ${c.id} ${LEG}`, "golden"]);
    assert.equal(regen.length, 0);
  });

  it("a golden mismatch stops the case before the regeneration check", async () => {
    const { steps, regen } = stubs(true);

    await assert.rejects(checkCase(firstCase(), LEG, false, steps), /golden mismatch/);
    assert.equal(regen.length, 0);
  });
});

describe("REAL_STEPS: the suite runs the real checks", () => {
  it("the default steps are the real run, golden check and regeneration check", () => {
    assert.equal(REAL_STEPS.run, runSetupCase);
    assert.equal(REAL_STEPS.golden, checkGolden);
    assert.equal(REAL_STEPS.regenWritesNothing, assertRegenWritesNothing);
  });
});
