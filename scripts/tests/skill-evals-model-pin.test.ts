// skill-evals-model-pin.test.ts — no Sonnet version is written in the runner (#2614, spec 0290 R31 as
// amended). The runner asks for the `sonnet` alias; a pinned version in its sources would go stale and
// could be taken for a measurement. The scan covers the non-test sources of scripts/lib/skill-evals and
// the two script entries and two e2e judge drivers that import it. No model call.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { planCredentials } from "../lib/skill-evals/credentials.ts";
import { MOCK_MODEL_ID, familyRefusal } from "../lib/skill-evals/model.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const PINNED = /claude-sonnet-[1-9]|Sonnet [1-9]/;

function scannedSources(): string[] {
  const dir = path.join(REPO, "scripts", "lib", "skill-evals");
  const runner = fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => path.join(dir, f));
  return [
    ...runner,
    path.join(REPO, "scripts", "fixed-context-probe.ts"),
    path.join(REPO, "scripts", "rules-split-ab.ts"),
    path.join(REPO, "tests", "e2e", "lib", "llm_judge_drivers", "claude-cli.ts"),
    path.join(REPO, "tests", "e2e", "lib", "llm_judge_drivers", "anthropic-complete.ts"),
  ];
}

test("#2614: no non-test source of the runner, nor the entries and drivers that import it, names a Sonnet version", () => {
  const files = scannedSources();
  assert.ok(files.length > 10, "the scan found the runner's sources");
  for (const f of files) {
    const hits = fs
      .readFileSync(f, "utf8")
      .split("\n")
      .filter((l) => PINNED.test(l));
    assert.deepEqual(hits, [], path.relative(REPO, f));
  }
});

test("#2614: the mock id is a placeholder Sonnet id (version 0) that passes the family check", () => {
  assert.equal(MOCK_MODEL_ID, "claude-sonnet-0-mock");
  assert.equal(familyRefusal("sonnet", [MOCK_MODEL_ID]), undefined);
});

test("#2614: the alias refusal says to set judge.model to a full model id, and names no example id", () => {
  const plan = planCredentials({
    env: {},
    override: { backend: "anthropic", model: "sonnet" },
    mock: false,
    useApiKey: false,
  });
  const message = plan.ok ? "" : plan.message;
  assert.equal(plan.ok, false, "the alias on the anthropic backend is refused");
  assert.match(message, /set judge\.model to a full model id in the judge override/);
  assert.doesNotMatch(message, /claude-|Sonnet|for example/);
});
