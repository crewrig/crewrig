// e2e-oracle-entry-suite.ts — the entry leg of the end-to-end oracle, one test per registered case of a half (the
// halves are every other case of the registry, so each half of e2e-oracle-scenarios*.test.ts has a share of every
// scenario). The bodies are those of e2e-oracle-scenarios.test.ts; the guard that the halves add up is there too.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import { cases } from "./e2e-oracle-cases.ts";
import { goldenPath, observe, REPO_ROOT, RUN_ENTRY, serialise } from "./e2e-oracle-observe.ts";
import type { OracleCase } from "./e2e-oracle-types.ts";

export type EntryHalf = "a" | "b";

export const GOLDENS = path.join(import.meta.dirname, "..", "fixtures", "e2e-oracle", "scenarios");
const SCENARIOS = path.join(REPO_ROOT, "tests", "e2e", "scenarios");

/** The registered cases of one half: the even positions for `a`, the odd ones for `b`. */
export function halfOfCases(half: EntryHalf): OracleCase[] {
  return cases.filter((_, index) => (index % 2 === 0) === (half === "a"));
}

/** Why the entry leg cannot run for a case, else null. */
const entryBlocker = (c: OracleCase): string | null => {
  if (!fs.existsSync(RUN_ENTRY)) return "tests/e2e/run.ts does not exist yet";
  if (!fs.existsSync(path.join(SCENARIOS, c.scenario, "run.ts"))) {
    return `tests/e2e/scenarios/${c.scenario}/run.ts does not exist yet`;
  }
  return null;
};

function replay(c: OracleCase, leg: "entry", t: TestContext): void {
  const tuple = observe(c, leg);
  assert.equal(tuple.exit, c.expectedExit, `${leg} runner exit of ${c.id}`);
  const golden = goldenPath(GOLDENS, c);
  if (!fs.existsSync(golden)) {
    t.todo("golden not recorded yet");
    return;
  }
  assert.equal(serialise(tuple), fs.readFileSync(golden, "utf8"));
}

export function defineEntryLeg(half: EntryHalf): void {
  describe("e2e oracle scenarios: entry leg", () => {
    it("the two halves add up to every registered case", () => {
      const ids = (h: EntryHalf): string[] => halfOfCases(h).map((c) => c.id);
      assert.deepEqual([...ids("a"), ...ids("b")].sort(), cases.map((c) => c.id).sort());
    });
    for (const c of halfOfCases(half)) {
      it(c.id, (t) => {
        const blocker = entryBlocker(c);
        if (blocker !== null) {
          t.todo(blocker);
          return;
        }
        replay(c, "entry", t);
      });
    }
  });
}
