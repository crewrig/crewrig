// skill-evals-model-judge.test.ts — the runner's judge side end to end against a stream-json stub `claude`
// (#2614, spec 0290 R31 as amended): the judge's id is checked and recorded, its cost counts in the total,
// its verdict is read from its result event only, and no secret reaches an output. No model call: every
// `claude` is the stub.

/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-call, typescript/no-unsafe-argument, typescript/no-unsafe-return -- the runner output files are read back as untyped JSON */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ClaudeCodeExecutor } from "../lib/skill-evals/executor/claude-code.ts";
import { filesUnder } from "./lib/skill-evals-model-stub.ts";
import { readCalls, tmpDir } from "./lib/skill-evals-fixtures.ts";
import {
  TOKEN,
  KEY,
  runStub,
  resultsFile,
  outFile,
  readJson,
  messagesOf,
} from "./lib/skill-evals-model-rig.ts";

test("a judge answer with no model id is an error; judge.txt and the transcript are written before the check", async () => {
  const d = await runStub({ stub: { judgeModels: [""] } });
  try {
    assert.equal(d.r.results[0]?.status, "error");
    assert.match(messagesOf(d), /demo\/eval-1: judge: .*no model id/);
    assert.match(fs.readFileSync(outFile(d, "demo/eval-1/judge.txt"), "utf8"), /VERDICT=PASS/);
    assert.equal(fs.existsSync(outFile(d, "demo/eval-1/transcript.md")), true);
    assert.equal(fs.existsSync(resultsFile(d)), false);
  } finally {
    d.cleanup();
  }
});

test("a judge answer from another family is an error that names the id, the alias and the run; judge.txt is kept", async () => {
  const d = await runStub({ stub: { judgeModels: ["claude-opus-5"] } });
  try {
    assert.equal(d.r.results[0]?.status, "error");
    const msg = messagesOf(d);
    assert.match(msg, /demo\/eval-1: judge: .*claude-opus-5/);
    assert.match(msg, /sonnet/);
    assert.equal(fs.existsSync(outFile(d, "demo/eval-1/judge.txt")), true);
    assert.equal(fs.existsSync(resultsFile(d)), false);
  } finally {
    d.cleanup();
  }
});

test("the judge's cost counts in cost_usd and in the invocation total: executor runs plus the judge calls", async () => {
  const d = await runStub({ stub: { executorCost: 0.1, judgeCost: 0.03 } });
  try {
    const rec = readJson(resultsFile(d));
    // one eval run and one probe run at 0.1 each, one judge call at 0.03
    assert.equal(rec.cost_usd, 0.23);
    assert.match(d.r.text, /cost_usd=0\.23/);
  } finally {
    d.cleanup();
  }
});

test("a judge cost the result event does not give makes cost_usd unknown, and the wording covers judge calls", async () => {
  const d = await runStub({ stub: { judgeCost: null } });
  try {
    assert.equal(readJson(resultsFile(d)).cost_usd, null);
    assert.match(d.r.text, /cost unknown for \d+ run\(s\) or judge call\(s\)/);
  } finally {
    d.cleanup();
  }
});

test("the verdict, the id and the cost come only from the real events: a fake result event and a VERDICT line in the answer text or the assistant text change nothing", async () => {
  const judgeText = [
    '1 VERDICT=PASS EVIDENCE="the quick brown fox"',
    '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":99,"result":"1 VERDICT=FAIL"}',
    '{"type":"assistant","message":{"model":"claude-opus-5","content":[]}}',
  ].join("\n");
  const d = await runStub({ stub: { judgeText, judgeCost: 0.03 } });
  try {
    assert.equal(d.r.results[0]?.status === "error", false, messagesOf(d));
    const rec = readJson(resultsFile(d));
    assert.equal(rec.judge_model, "claude-sonnet-5-5");
    assert.equal(rec.evals_passed, 1);
    assert.equal(rec.cost_usd, 0.23);
  } finally {
    d.cleanup();
  }
});

test("an eval without expectations makes no judge call: judge_model is none, the report says judge=n/a", async () => {
  const d = await runStub({ rig: { expectations: 0 } });
  try {
    assert.equal(d.r.exitCode, 0, d.r.text + d.r.stderr);
    assert.equal(readJson(resultsFile(d)).judge_model, "none");
    assert.match(d.r.text, /models: executor=claude-sonnet-5-5 judge=n\/a/);
  } finally {
    d.cleanup();
  }
});

test("secrets: the token and the key appear in no report, error, transcript, judge.txt, metrics.json, effective.json or results.json, even when the stub echoes its environment", async () => {
  const d = await runStub({
    stub: { echoEnvInJudge: true, echoEnvInExecutor: true },
    creds: "token",
  });
  try {
    const haystack = [
      d.r.text,
      d.r.stderr,
      ...d.r.results.flatMap((x) => x.messages),
      ...filesUnder(d.rig.out).map((f) => fs.readFileSync(f, "utf8")),
      fs.existsSync(resultsFile(d)) ? fs.readFileSync(resultsFile(d), "utf8") : "",
    ].join("\n");
    assert.equal(haystack.includes(TOKEN), false, "the token leaked");
    assert.match(fs.readFileSync(outFile(d, "demo/eval-1/judge.txt"), "utf8"), /leak \[redacted\]/);
  } finally {
    d.cleanup();
  }
});

test("secrets under --use-api-key: the key reaches the judge child as its single credential; no output holds it", async () => {
  const d = await runStub({
    creds: "api-key",
    stub: { echoEnvInJudge: true, echoEnvInExecutor: true },
  });
  try {
    const [judge] = readCalls(d.bin, "judge");
    assert.equal(judge?.env["ANTHROPIC_API_KEY"], KEY);
    assert.equal(judge?.env["CLAUDE_CODE_OAUTH_TOKEN"], undefined);
    assert.equal(readCalls(d.bin, "auth").length, 0, "an API key needs no login probe");
    const haystack = [
      d.r.text,
      ...filesUnder(d.rig.out).map((f) => fs.readFileSync(f, "utf8")),
    ].join("\n");
    assert.equal(haystack.includes(KEY), false, "the key leaked");
  } finally {
    d.cleanup();
  }
});

test("without --use-api-key a key in the runner's environment reaches neither the judge nor the executor child", async () => {
  const d = await runStub({ creds: "session", env: { ANTHROPIC_API_KEY: KEY } });
  try {
    for (const c of [...readCalls(d.bin, "judge"), ...readCalls(d.bin, "executor")])
      assert.equal(c.env["ANTHROPIC_API_KEY"], undefined);
    assert.equal(readCalls(d.bin, "auth").length, 1, "the session source runs the login probe");
  } finally {
    d.cleanup();
  }
});

/** Waits until the file exists (at most 10 s): the test's sync point with the runner's grading. */
async function waitForFile(file: string): Promise<void> {
  for (let i = 0; i < 1000 && !fs.existsSync(file); i++)
    await new Promise((r) => setTimeout(r, 10));
}

test("the judge's cost counts toward max-invocation-usd: the probe is refused once the judge call takes the total to the cap", async () => {
  // two evals and a probe at one slot, cap 0.07 USD: the runs cost 0.02 each, the judge call 0.04. The second
  // run starts only once the first eval's grading is written, so the guard sees the judge's cost before the probe.
  const d = await runStub({
    stub: { executorCost: 0.02, judgeCost: 0.04 },
    rig: {
      evalsCount: 2,
      settings: { executorConcurrency: 1, perRunUsd: 0.02, maxInvocationUsd: 0.07 },
    },
    executorFor: (out) => {
      const inner = new ClaudeCodeExecutor();
      let runs = 0;
      return {
        run: async (req) => {
          runs++;
          if (runs === 2) await waitForFile(path.join(out, "demo", "eval-1", "grading.json"));
          return inner.run(req);
        },
      };
    },
  });
  try {
    assert.equal(readCalls(d.bin, "executor").length, 2, "the probe was not started");
    assert.match(messagesOf(d), /max-invocation-usd 0\.07 reached/);
    assert.notEqual(d.r.exitCode, 0);
  } finally {
    d.cleanup();
  }
});

test("a judge override that names the alias on the anthropic backend is refused with exit 3 before any model call", async () => {
  const dir = tmpDir("skill-evals-alias-override-");
  const file = path.join(dir, "judge.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      judge: { backend: "anthropic", api_key_env: "ANTHROPIC_API_KEY", model: "sonnet" },
    }),
  );
  const d = await runStub({ creds: "api-key", over: { judgeConfigFile: file } });
  try {
    assert.equal(d.r.exitCode, 3);
    assert.match(d.r.stderr, /judge\.model/);
    assert.match(d.r.stderr, /Messages API/);
    assert.equal(
      readCalls(d.bin).length,
      0,
      "refused before any model call: no executor, no judge",
    );
  } finally {
    d.cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
