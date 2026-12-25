// skill-size-budgets.test.ts — spec 0269 R1/R12: the byte budget of four skills, counting the
// references a skill reads unconditionally (before its first decision). References read at a
// later named step or under a condition are not counted (R12).
//
// `harness-report` follows spec 0269 (requirement 13a): SKILL.md alone is held to 5,120 B and
// SKILL.md plus the always-read references/identify-and-route.md to 7,168 B.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { REPO } from "./lib/build-fixture-tree.ts";

interface Budget {
  readonly dir: string;
  readonly max: number;
  /** References read unconditionally, relative to the skill directory. */
  readonly unconditional: readonly string[];
  /** Spec 0269 R13a: ceiling for SKILL.md plus its unconditional references. */
  readonly combinedMax?: number;
}

const BUDGETS: readonly Budget[] = [
  { dir: "artifacts/library/skills/user-validate", max: 8192, unconditional: [] },
  {
    dir: "artifacts/core/skills/spec-author",
    max: 12288,
    // interview-script, pre-write-grounding and output-contract are read at later named steps.
    unconditional: [],
  },
  {
    dir: "artifacts/core/skills/pr-reviewer",
    max: 10240,
    unconditional: [],
  },
  {
    dir: "artifacts/library/skills/harness-report",
    max: 5120,
    unconditional: ["references/identify-and-route.md"],
    combinedMax: 7168,
  },
];

const bytes = (dir: string, rel: string): number => fs.statSync(path.join(REPO, dir, rel)).size;

/** Bytes of SKILL.md plus its unconditionally read references. */
export function loadedBytes(b: Budget): number {
  return bytes(b.dir, "SKILL.md") + b.unconditional.reduce((n, rel) => n + bytes(b.dir, rel), 0);
}

/** The checks of one budget: [label, measured, ceiling]. */
export function checksOf(b: Budget, grow = 0): [string, number, number][] {
  if (b.combinedMax === undefined) return [["loads unconditionally", loadedBytes(b) + grow, b.max]];
  return [
    ["SKILL.md body", bytes(b.dir, "SKILL.md") + grow, b.max],
    ["SKILL.md plus always-read references", loadedBytes(b) + grow, b.combinedMax],
  ];
}

/** True when the real checks flag a SKILL.md grown by `grow` bytes (optionally only the named check). */
function flagged(b: Budget, grow: number, label?: string): boolean {
  return checksOf(b, grow).some(
    ([l, measured, ceiling]) => (label === undefined || l === label) && measured > ceiling,
  );
}

describe("skill byte budgets (spec 0269 R12, R13a)", () => {
  for (const b of BUDGETS) {
    for (const [label, measured, ceiling] of checksOf(b)) {
      test(`${path.basename(b.dir)}: ${label} is at most ${ceiling} B`, () => {
        assert.ok(measured <= ceiling, `${b.dir}: ${measured} B > ${ceiling} B`);
      });
    }
  }

  test("mutation: counting an always-read 11 KB reference breaks the pr-reviewer budget", () => {
    const pr = BUDGETS.find((b) => b.dir.endsWith("pr-reviewer"));
    assert.ok(pr);
    assert.ok(flagged(pr, Math.max(11641, pr.max + 1 - loadedBytes(pr))));
  });

  test("mutation: growing harness-report past the combined ceiling is flagged", () => {
    const hr = BUDGETS.find((b) => b.dir.endsWith("harness-report"));
    assert.ok(hr?.combinedMax !== undefined);
    const grow = Math.max(500, hr.combinedMax + 1 - loadedBytes(hr));
    assert.ok(flagged(hr, grow, "SKILL.md plus always-read references"));
  });

  test("mutation: growing the harness-report body past its ceiling is flagged", () => {
    const hr = BUDGETS.find((b) => b.dir.endsWith("harness-report"));
    assert.ok(hr);
    const grow = Math.max(500, hr.max + 1 - bytes(hr.dir, "SKILL.md"));
    assert.ok(flagged(hr, grow, "SKILL.md body"));
  });
});
