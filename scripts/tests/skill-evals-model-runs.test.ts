// skill-evals-model-runs.test.ts — the runner's executor side end to end against a stream-json stub `claude`
// (#2614, spec 0290 R31 as amended): the alias is requested, the ids that answered are checked and recorded,
// a wrong family or a missing id ends the skill in error with the paid output kept, two ids give a warning,
// and a base file that recorded other models gets one line. No model call: every `claude` is the stub.

/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-call, typescript/no-unsafe-argument, typescript/no-unsafe-return -- the runner output files are read back as untyped JSON */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { argvOf, optionOf } from "./lib/skill-evals-model-stub.ts";
import {
  runStub,
  resultsFile,
  outFile,
  readJson,
  messagesOf,
  baseRecord,
} from "./lib/skill-evals-model-rig.ts";
import { makeRig } from "./lib/skill-evals-run-rig.ts";

test("the runner requests the alias on the executor and the judge, records the ids that answered, and reports them", async () => {
  const d = await runStub();
  try {
    const exec = argvOf(d.bin, "executor");
    const judge = argvOf(d.bin, "judge");
    assert.ok(exec.length > 0 && judge.length > 0);
    for (const a of [...exec, ...judge]) assert.equal(optionOf(a, "--model"), "sonnet");
    assert.equal(d.r.exitCode, 0, d.r.text + d.r.stderr);
    const rec = readJson(resultsFile(d));
    assert.equal(rec.runner_version, "3.1.1");
    assert.equal(rec.executor_model, "claude-sonnet-5-5");
    assert.equal(rec.judge_model, "claude-sonnet-5-5");
    assert.equal(readJson(outFile(d, `demo/eval-1/metrics.json`)).model, "claude-sonnet-5-5");
    assert.match(d.r.text, /models: executor=claude-sonnet-5-5 judge=claude-sonnet-5-5/);
  } finally {
    d.cleanup();
  }
});

test("an executor id outside the Sonnet family ends the skill in error: the transcript and metrics.json of the paid run are kept, the message names the id, the alias and the run; no results file", async () => {
  const d = await runStub({ stub: { executorModels: ["claude-opus-5"] } });
  try {
    const s = d.r.results[0]!;
    assert.equal(s.status, "error");
    assert.equal(s.blocking, true);
    const msg = messagesOf(d);
    assert.match(msg, /claude-opus-5/);
    assert.match(msg, /sonnet/);
    assert.match(msg, /demo\/(eval|probe)-\d+/);
    // the paid output of the run that answered is on disk, whichever run of the skill came first
    const runs = [...["eval-1", "probe-1"].map((r) => `demo/${r}`)].map((r) => outFile(d, r));
    const kept = runs.filter((r) => fs.existsSync(path.join(r, "transcript.md")));
    assert.ok(kept.length > 0, "a transcript is kept");
    for (const r of kept)
      assert.equal(readJson(path.join(r, "metrics.json")).model, "claude-opus-5");
    assert.equal(fs.existsSync(resultsFile(d)), false, "no results file for an error");
  } finally {
    d.cleanup();
  }
});

test("a completed executor run that names no model id is an error", async () => {
  const d = await runStub({ stub: { executorModels: [""] } });
  try {
    assert.equal(d.r.results[0]?.status, "error");
    assert.match(messagesOf(d), /no model id/);
    assert.equal(fs.existsSync(resultsFile(d)), false);
  } finally {
    d.cleanup();
  }
});

test("a run stopped by a limit before any assistant message is no error by itself; a skill with no id at all for any run is in error", async () => {
  const d = await runStub({
    stub: { executorSilent: true, executorSubtype: "error_max_budget_usd", executorCost: null },
  });
  try {
    assert.equal(d.r.results[0]?.status, "error");
    assert.match(messagesOf(d), /no model id/);
  } finally {
    d.cleanup();
  }
});

test("two Sonnet ids answering one invocation: both recorded, sorted and joined, with a warning that the score covers both", async () => {
  const d = await runStub({ stub: { executorModels: ["claude-sonnet-5-5", "claude-sonnet-4-6"] } });
  try {
    const rec = readJson(resultsFile(d));
    assert.equal(rec.executor_model, "claude-sonnet-4-6, claude-sonnet-5-5");
    const msg = messagesOf(d);
    assert.match(msg, /warning/);
    assert.match(msg, /claude-sonnet-4-6/);
    assert.match(d.r.text, /models: executor=claude-sonnet-4-6, claude-sonnet-5-5/);
  } finally {
    d.cleanup();
  }
});

test("a base file that recorded another executor or judge model gets one line: part of the difference may come from the model; no line without a valid base", async () => {
  const base = await runStub({
    rig: { baseResults: baseRecord("claude-sonnet-4-6", "claude-sonnet-4-6") },
  });
  const none = await runStub();
  try {
    assert.match(base.r.text, /part of the difference may come from the model/);
    assert.equal(
      base.r.text.match(/part of the difference may come from the model/g)?.length,
      1,
      "one line",
    );
    assert.doesNotMatch(none.r.text, /part of the difference may come from the model/);
  } finally {
    base.cleanup();
    none.cleanup();
  }
});

test("#2614: a mock run prints no 'model: the base records' line, whatever the base file recorded: mock ids are not measurements", async () => {
  const rig = makeRig({
    mock: true,
    baseResults: baseRecord("claude-sonnet-4-6", "claude-sonnet-4-6"),
  });
  try {
    const r = await rig.run();
    assert.equal(r.results[0]?.status, "mock", r.text);
    const messages = r.results.flatMap((x) => x.messages).join("\n");
    assert.doesNotMatch(messages, /model: the base records/);
    assert.doesNotMatch(r.text, /model: the base records/);
  } finally {
    rig.cleanup();
  }
});
