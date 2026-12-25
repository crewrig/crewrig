// rules-split-ab-model.test.ts — the model that answered each attempt of the rules-split A/B runner
// (#2614, spec 0308 as amended): the alias is the default, the ids are recorded per attempt and listed in
// the report, a wrong family stops the run with its transcript kept, and an old ledger still loads.
// A `claude` stub stands in for the paid call: no model call.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import { makeClaudeExecutor } from "../lib/rules-split-ab/exec.ts";
import { runExperiment } from "../lib/rules-split-ab/orchestrate.ts";
import type { ExecuteFn } from "../lib/rules-split-ab/orchestrate.ts";
import type { RunRecord } from "../lib/rules-split-ab/compare.ts";
import { renderReport } from "../lib/rules-split-ab/report.ts";
import { parseTranscript } from "../lib/rules-split-ab/transcript.ts";
import { SCENARIOS } from "../lib/rules-split-ab/scenarios.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ab-model-test-"));
const rule = path.join(tmp, "60-tools.md");
fs.writeFileSync(rule, "# tools\n");

/** A stub `claude` that answers one stream-json result whose assistant event names `model`. */
function stubAnswering(model: string): string {
  const file = path.join(tmp, `claude-${model.replace(/[^A-Za-z0-9]/g, "_")}`);
  fs.writeFileSync(
    file,
    `#!/bin/sh
echo '{"type":"assistant","message":{"id":"m1","model":"${model}","content":[{"type":"text","text":"hello"}]}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"ok","total_cost_usd":0.01}'
`,
    { mode: 0o755 },
  );
  return file;
}

const claude = stubAnswering("claude-sonnet-5-5");
const scenario = SCENARIOS[3]!;
const req = { scenario, arm: "A" as const, runIndex: 1, attempt: 1, maxBudgetUsd: 0.6 };

describe("the transcript reports the distinct model ids of its assistant events", () => {
  test("parseTranscript: distinct ids, sorted, <synthetic> and non-string ids skipped", () => {
    const jsonl = [
      '{"type":"assistant","message":{"model":"claude-sonnet-5-5","content":[]}}',
      '{"type":"assistant","message":{"model":"<synthetic>","content":[]}}',
      '{"type":"assistant","message":{"model":7,"content":[]}}',
      '{"type":"assistant","message":{"model":"claude-sonnet-4-6","content":[]}}',
      '{"type":"assistant","message":{"model":"claude-sonnet-5-5","content":[]}}',
      '{"type":"user","message":{"model":"claude-opus-5","content":[]}}',
    ].join("\n");
    assert.deepEqual(parseTranscript(jsonl).models, ["claude-sonnet-4-6", "claude-sonnet-5-5"]);
  });
});

describe("the executor checks the family of the ids that answered", () => {
  test("a wrong family stops the attempt with an error that names the id and the alias; the transcript stays on disk", async () => {
    const outDir = fs.mkdtempSync(path.join(tmp, "out-"));
    const ex = makeClaudeExecutor({
      armRules: { A: [rule], B: [rule] },
      model: "sonnet",
      outDir,
      claudeBin: stubAnswering("claude-opus-5"),
      checkFamily: true,
    });
    await assert.rejects(ex(req), (e: Error) => {
      assert.match(e.message, /claude-opus-5/);
      assert.match(e.message, /sonnet/);
      assert.match(e.message, /s\d+-A1-try1/);
      return true;
    });
    const kept = path.join(outDir, "runs", `s${scenario.id}-A1-try1.transcript.jsonl`);
    assert.equal(fs.existsSync(kept), true, "the transcript of the paid call is kept");
    assert.match(fs.readFileSync(kept, "utf8"), /claude-opus-5/);
  });

  test("a Sonnet id passes, and the attempt reports the ids that answered", async () => {
    const outDir = fs.mkdtempSync(path.join(tmp, "out-"));
    const ex = makeClaudeExecutor({
      armRules: { A: [rule], B: [rule] },
      model: "sonnet",
      outDir,
      claudeBin: stubAnswering("us.anthropic.claude-sonnet-5-5-v1:0"),
      checkFamily: true,
    });
    const r = await ex(req);
    assert.deepEqual(r.models, ["us.anthropic.claude-sonnet-5-5-v1:0"]);
  });

  test("an explicit --model skips the family check (checkFamily off): the id is still reported", async () => {
    const outDir = fs.mkdtempSync(path.join(tmp, "out-"));
    const ex = makeClaudeExecutor({
      armRules: { A: [rule], B: [rule] },
      model: "claude-opus-5",
      outDir,
      claudeBin: stubAnswering("claude-opus-5"),
    });
    const r = await ex(req);
    assert.deepEqual(r.models, ["claude-opus-5"]);
  });
});

describe("the ledger records the id per attempt; an old ledger still loads", () => {
  const execute: ExecuteFn = async () => ({
    transcript: null,
    callLog: null,
    models: ["claude-sonnet-5-5"],
  });

  test("each attempt carries the id that answered", async () => {
    const r = await runExperiment({
      scenarios: [scenario],
      execute,
      runs: 1,
      arms: ["A"],
    });
    assert.ok(r.records.length > 0);
    for (const rec of r.records)
      for (const a of rec.attempts) assert.equal(a.model, "claude-sonnet-5-5");
  });

  test("a record written before the field has no model and still loads and renders", async () => {
    const old: RunRecord = {
      scenario: scenario.id,
      arm: "A",
      runIndex: 1,
      attempts: [
        {
          status: "pass",
          note: "",
          subtype: "success",
          costUsd: 0.1,
          charged: 0.1,
          firstCallTokens: 100,
        },
      ],
      status: "pass",
      truncatedTwice: false,
    };
    const r = await runExperiment({
      scenarios: [scenario],
      execute,
      runs: 1,
      arms: ["A"],
      prior: [old],
    });
    assert.ok(r.records.some((x) => x.attempts[0]?.model === undefined && x.runIndex === 1));
    const text = renderReport({
      records: r.records,
      verdicts: {},
      spent: 0,
      cap: 12,
      stopped: null,
    });
    assert.match(
      text,
      /Models that answered: claude-sonnet-5-5|Models that answered: none recorded/,
    );
  });

  test("the report lists the distinct ids of every attempt", () => {
    const rec = (model: string | null): RunRecord => ({
      scenario: 1,
      arm: "A",
      runIndex: 1,
      attempts: [
        {
          status: "pass",
          note: "",
          subtype: "success",
          costUsd: 0.1,
          charged: 0.1,
          firstCallTokens: 1,
          model,
        },
      ],
      status: "pass",
      truncatedTwice: false,
    });
    const text = renderReport({
      records: [rec("claude-sonnet-5-5"), rec("claude-sonnet-4-6"), rec("claude-sonnet-5-5")],
      verdicts: {},
      spent: 0.3,
      cap: 12,
      stopped: null,
    });
    assert.match(text, /Models that answered: claude-sonnet-4-6, claude-sonnet-5-5/);
  });
});
