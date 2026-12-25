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
import { FamilyRefusal, runExperiment } from "../lib/rules-split-ab/orchestrate.ts";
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
    await assert.rejects(ex(req), (e: unknown) => {
      assert.ok(
        e instanceof FamilyRefusal,
        "the refusal is typed, so the experiment keeps its spend",
      );
      assert.match(e.message, /claude-opus-5/);
      assert.match(e.message, /sonnet/);
      assert.match(e.message, /s\d+-A1-try1/);
      assert.equal(e.costUsd, 0.01, "the refused call's cost, from its result event");
      assert.deepEqual(e.models, ["claude-opus-5"]);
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

describe("a family refusal stops the experiment with its spend kept; the refused cell reruns on resume", () => {
  // the refused call of arm B: its answer named claude-opus-5 and its result event cost 0.2 USD
  const refusal = (arm: "A" | "B", idx: number) =>
    new FamilyRefusal(
      `s${scenario.id}-${arm}${idx}-try1: the model that answered (claude-opus-5) is outside the Sonnet family`,
      0.2,
      ["claude-opus-5"],
    );
  // a null transcript scores invalid and is charged the per-run cap: arm A's two attempts cost 1.2
  const answering: ExecuteFn = async () => ({
    transcript: null,
    callLog: null,
    models: ["claude-sonnet-5-5"],
  });
  const options = { scenarios: [scenario], runs: 1, extendTo: 1 };

  test("the completed records and the refused attempt's cost are kept; the refused attempt is not a pass", async () => {
    const r = await runExperiment({
      ...options,
      execute: async (req) => {
        if (req.arm === "B") throw refusal("B", req.runIndex);
        return answering(req);
      },
    });
    assert.match(r.stopped?.reason ?? "", /s\d+-B1-try1.*claude-opus-5/);
    const refused = r.records.find((x) => x.arm === "B");
    assert.equal(refused?.refused, true);
    assert.equal(refused?.status, "invalid");
    assert.equal(refused?.attempts[0]?.charged, 0.2);
    assert.equal(refused?.attempts[0]?.model, "claude-opus-5");
    assert.equal(
      r.records.filter((x) => x.arm === "A").length,
      1,
      "arm A's completed record is kept",
    );
    assert.ok(Math.abs(r.ledger.spent - 1.4) < 1e-9, `spent ${r.ledger.spent}`);
    assert.equal(
      r.records.some((x) => x.status === "pass"),
      false,
    );
    assert.deepEqual(r.verdicts, {}, "no verdict is drawn from a refused cell");
  });

  test("a resume runs the refused cell again, and its earlier charge is carried into the new ledger", async () => {
    const first = await runExperiment({
      ...options,
      execute: async (req) => {
        if (req.arm === "B") throw refusal("B", req.runIndex);
        return answering(req);
      },
    });
    const calls: string[] = [];
    const second = await runExperiment({
      ...options,
      prior: first.records,
      execute: async (req) => {
        calls.push(`${req.arm}${req.runIndex}`);
        return answering(req);
      },
    });
    assert.deepEqual(calls, ["B1", "B1"], "arm A's completed cell is not run again");
    assert.ok(Math.abs(second.ledger.spent - 2.6) < 1e-9, `spent ${second.ledger.spent}`);
    assert.equal(second.stopped, null);
  });

  test("a refusal on the rerun of an invalid first attempt is still refused on resume, not complete", async () => {
    const first = await runExperiment({
      ...options,
      execute: async (req) => {
        if (req.arm === "A") return answering(req);
        if (req.attempt === 1) return answering(req);
        throw refusal("B", req.runIndex);
      },
    });
    const b = first.records.find((x) => x.arm === "B");
    assert.equal(b?.attempts.length, 2);
    assert.equal(b?.refused, true);
    const calls: string[] = [];
    await runExperiment({
      ...options,
      prior: first.records,
      execute: async (req) => {
        calls.push(`${req.arm}${req.runIndex}`);
        return answering(req);
      },
    });
    assert.equal(calls[0], "B1", "the two-attempt refused cell is run again");
  });
});
