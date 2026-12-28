// setup-golden-suite.ts — one `node:test` test per (case x available leg) of a setup entry point
// (spec 0256 requirement 7, plan v2 step A6). Linux only (the fixtures are generated and
// compared there), needs a real `jq`. The real home is fingerprinted once and re-checked after
// EVERY case. Both legs run the TypeScript entry (`shell` through the forwarding shim, `ts`
// directly) and are compared against the same fixtures, recorded from the original shell.
// Each CLI's cases are in two halves, one per test file (setup-golden-<cli>.test.ts and
// setup-golden-<cli>-b.test.ts), so the two files take about the same time. In compare mode a case
// also has to pass assertRegenWritesNothing, so the eight suites check the regeneration of every case
// (setup-oracle). The regeneration family runs setup-golden-claude.test.ts in regen mode only.

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { realHomeGuard } from "./real-home-guard.ts";
import { casesFor } from "./setup-golden-all.ts";
import { assertRegenWritesNothing, checkGolden, isRegen } from "./setup-golden-regen.ts";
import { runSetupCase } from "./setup-golden-run.ts";
import type { GoldenCase, Cli } from "./setup-golden-types.ts";
import { IMPL } from "./setup-sandbox.ts";
import type { Leg } from "./setup-sandbox.ts";
import { hasJq } from "./setup-stubs.ts";

/** The two halves of a CLI's cases: `a` takes every other case, `b` the rest. */
export type GoldenHalf = "a" | "b";

function skipReason(): string | undefined {
  if (process.platform !== "linux")
    return "golden fixtures are generated and compared on Linux only";
  if (!hasJq()) return "a real jq is required";
  return undefined;
}

/** The cases of one half of a CLI, in the order of `casesFor`. */
export function halfOf(cli: Cli, half: GoldenHalf): readonly GoldenCase[] {
  return casesFor(cli).filter((_, index) => (index % 2 === 0) === (half === "a"));
}

/** The three steps of one case on one leg. The suite runs the real ones (REAL_STEPS); a test may pass stubs. */
export interface CaseSteps {
  readonly run: typeof runSetupCase;
  readonly golden: typeof checkGolden;
  readonly regenWritesNothing: typeof assertRegenWritesNothing;
}

export const REAL_STEPS: CaseSteps = {
  run: runSetupCase,
  golden: checkGolden,
  regenWritesNothing: assertRegenWritesNothing,
};

/**
 * One case on one leg: the golden check, then, in compare mode only (`regen` false), the check that a
 * regeneration of the case writes nothing. Exported so setup-golden-suite-check.test.ts can run it on any
 * platform, where the suites above skip.
 */
export async function checkCase(
  c: GoldenCase,
  leg: Leg,
  regen: boolean,
  steps: CaseSteps = REAL_STEPS,
): Promise<void> {
  const result = await steps.run(c, leg);
  steps.golden(c, result, leg);
  if (!regen) steps.regenWritesNothing(c, result, leg);
}

export function defineGoldenSuite(cli: Cli, half: GoldenHalf): void {
  const skip = skipReason();
  describe(`setup golden: ${cli}`, skip === undefined ? {} : { skip }, () => {
    let guard: ReturnType<typeof realHomeGuard> | undefined;
    before(() => {
      guard = realHomeGuard();
    });
    // The guard: the two halves add up to every case of the CLI, each once.
    test("the two halves add up to every case of the CLI", () => {
      const ids = (h: GoldenHalf): string[] => halfOf(cli, h).map((c) => c.id);
      assert.deepEqual(
        [...ids("a"), ...ids("b")].sort(),
        casesFor(cli)
          .map((c) => c.id)
          .sort(),
      );
    });
    for (const c of skip === undefined ? halfOf(cli, half) : []) {
      const legs = IMPL.filter((leg: Leg) => (c.legs ?? IMPL).includes(leg));
      for (const leg of legs) {
        test(`${c.id} [${leg}]`, async () => {
          try {
            await checkCase(c, leg, isRegen());
          } finally {
            guard?.assertUnchanged();
          }
        });
      }
    }
  });
}
