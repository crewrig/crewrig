// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type CheckResult } from "../lib/framework-release/self-contained.ts";
import {
  MAX_BYTES,
  listOf,
  DEMO,
  demoSkill,
  check,
  tokensOf,
} from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: a near-limit line of many matches is scanned in the budget", () => {
  const NEAR_MAX = MAX_BYTES - 16;
  const BUDGET_MS = 10_000;

  function timed(entries: Record<string, string>): { result: CheckResult; elapsed: number } {
    const files = listOf(entries);
    const started = performance.now();
    const result = check(files);
    return { result, elapsed: performance.now() - started };
  }
  const repeated = (unit: string): string => unit.repeat(Math.floor(NEAR_MAX / unit.length));

  it("finishes a markdown line of repeated path and AGENTS.md tokens", () => {
    const { result, elapsed } = timed({
      [`${DEMO}/references/long.md`]: repeated("docs/x.md AGENTS.md "),
    });

    assert.ok(result.findings.length > 0);
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  it("finishes a line of repeated vault phrases", () => {
    const unit = "`AGENTS.md` file exists at the root of the Obsidian vault ";
    const { result, elapsed } = timed({ [`${DEMO}/references/vault.md`]: repeated(unit) });

    assert.deepEqual(tokensOf(result, `${DEMO}/references/vault.md`), []);
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  it("reports every occurrence of a repeated AGENTS.md without a RangeError", () => {
    const unit = "AGENTS.md ";
    const text = repeated(unit);

    const { result, elapsed } = timed({ [`${DEMO}/references/agents.md`]: text });

    assert.equal(
      tokensOf(result, `${DEMO}/references/agents.md`).length,
      text.length / unit.length,
    );
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  for (const [name, unit] of [
    ["repeated literal segments", '"scripts", "lib"; '],
    ["repeated template literals", "`${a}/docs/x`"],
  ] as const) {
    it(`finishes a script line of ${name}`, () => {
      const { result, elapsed } = timed({ [`${DEMO}/scripts/long.ts`]: repeated(unit) });

      assert.ok(Array.isArray(result.findings));
      assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
    });
  }
});

// -------------------------------------------------------------------------- exemption occurrence count

describe("self-contained check: the import scan is bounded", () => {
  const NEAR_MAX = MAX_BYTES - 16;
  // Generous fixed budget: the scan takes well under a second on a development machine.
  const BUDGET_MS = 10_000;

  for (const [name, unit] of [
    ["import and a space", "import "],
    ["import and a newline", "import\n"],
  ] as const) {
    it(`finishes in the budget on a near-limit file of repeated ${name}`, () => {
      const files = listOf({
        [`${DEMO}/scripts/bomb.ts`]: unit.repeat(Math.floor(NEAR_MAX / unit.length)),
      });

      const started = performance.now();
      const result = check(files);
      const elapsed = performance.now() - started;

      assert.ok(Array.isArray(result.findings));
      assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
    });
  }

  it("still checks the specifier of a long legitimate import list", () => {
    const names = Array.from({ length: 40 }, (_, i) => `name${i}`).join(", ");
    assert.ok(names.length < 512);
    const files = demoSkill({
      [`${DEMO}/scripts/long.ts`]: `import { ${names} } from "../../../../scripts/x.ts";\n`,
    });

    const result = check(files);

    assert.deepEqual(tokensOf(result, `${DEMO}/scripts/long.ts`), ["../../../../scripts/x.ts"]);
  });
});

// ------------------------------------------------------------------------ the Obsidian vault AGENTS.md
