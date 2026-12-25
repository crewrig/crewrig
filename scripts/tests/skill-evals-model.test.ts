// skill-evals-model.test.ts — the model that answered a run: the id reader, the Sonnet family check
// and the executor's recorded ids (#2614, spec 0290 R31 as amended). No model call: a stub `claude`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ClaudeCodeExecutor } from "../lib/skill-evals/executor/claude-code.ts";
import type { ExecRequest } from "../lib/skill-evals/executor/types.ts";
import {
  eventModel,
  executorRefusal,
  familyRefusal,
  joinModels,
  sonnetFamily,
} from "../lib/skill-evals/model.ts";
import { attestSelection } from "../lib/skill-evals/attest.ts";
import { resultsPath, writeResults } from "../lib/skill-evals/results.ts";
import type { ResultsRecord } from "../lib/skill-evals/results.ts";
import { writeModelStub } from "./lib/skill-evals-model-stub.ts";
import {
  cleanEnv,
  commitAll,
  makeRepo,
  markOrigin,
  selectionOf,
  tmpDir,
  writeSkill,
} from "./lib/skill-evals-fixtures.ts";

test("eventModel: the message.model of an assistant event; <synthetic>, a non-string and any other event give none", () => {
  assert.equal(
    eventModel({ type: "assistant", message: { model: "claude-sonnet-5-5" } }),
    "claude-sonnet-5-5",
  );
  assert.equal(eventModel({ type: "assistant", message: { model: "<synthetic>" } }), undefined);
  assert.equal(eventModel({ type: "assistant", message: { model: 7 } }), undefined);
  assert.equal(eventModel({ type: "assistant", message: {} }), undefined);
  assert.equal(eventModel({ type: "user", message: { model: "claude-sonnet-5-5" } }), undefined);
  assert.equal(eventModel({ type: "result", message: { model: "claude-sonnet-5-5" } }), undefined);
});

test("joinModels: the distinct ids, sorted and joined with ', '; no id gives the empty string", () => {
  assert.equal(
    joinModels(["claude-sonnet-5-5", "claude-sonnet-4-6", "claude-sonnet-5-5"]),
    "claude-sonnet-4-6, claude-sonnet-5-5",
  );
  assert.equal(joinModels([]), "");
});

test("sonnetFamily: claude-sonnet-<digit> anywhere in the id, provider prefixes allowed; other families and the bare alias are refused", () => {
  for (const id of [
    "claude-sonnet-5-5",
    "claude-sonnet-4-6",
    "us.anthropic.claude-sonnet-5-5-v1:0",
    "claude-sonnet-5-5[1m]",
  ])
    assert.equal(sonnetFamily(id), true, id);
  for (const id of [
    "sonnet",
    "claude-opus-5",
    "claude-haiku-5-5",
    "claude-sonnet-test-9",
    "claude-sonnet-",
    "",
  ])
    assert.equal(sonnetFamily(id), false, id);
});

test("familyRefusal: the check applies only when the requested model is the alias; the refusal names the id and the alias", () => {
  assert.equal(familyRefusal("sonnet", ["claude-sonnet-5-5"]), undefined);
  const refused = familyRefusal("sonnet", ["claude-sonnet-5-5", "claude-opus-5"]) ?? "";
  assert.match(refused, /claude-opus-5/);
  assert.match(refused, /sonnet/);
  assert.equal(familyRefusal("claude-sonnet-test-9", ["claude-opus-5"]), undefined);
});

test("executorRefusal: a completed run needs a model id; a run stopped before its first assistant message does not", () => {
  assert.match(executorRefusal("sonnet", [], true) ?? "", /no model id/);
  assert.equal(executorRefusal("sonnet", [], false), undefined);
  assert.equal(executorRefusal("sonnet", ["claude-sonnet-5-5"], true), undefined);
  assert.match(executorRefusal("sonnet", ["claude-opus-5"], false) ?? "", /claude-opus-5/);
});

test("the executor reports the distinct ids of its assistant events: <synthetic>, missing and non-string ids are not recorded", async () => {
  const dir = tmpDir("skill-evals-model-exec-");
  const bin = writeModelStub(dir, {
    executorModels: [
      "claude-sonnet-5-5",
      "<synthetic>",
      "",
      "claude-sonnet-4-6",
      "claude-sonnet-5-5",
    ],
  });
  const workspace = path.join(dir, "workspace");
  fs.mkdirSync(workspace);
  const req: ExecRequest = {
    prompt: "Do the task",
    workspaceDir: workspace,
    model: "sonnet",
    limits: { turns: 25, seconds: 30, usd: 1 },
    credential: undefined,
    signal: new AbortController().signal,
    baseEnv: { ...cleanEnv(), SKILL_EVALS_CLAUDE_BIN: bin },
    label: "t",
  };
  try {
    const out = await new ClaudeCodeExecutor().run(req);
    assert.deepEqual(out.models, ["claude-sonnet-4-6", "claude-sonnet-5-5"]);
    assert.equal(out.failure, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a results file that names claude-sonnet-5-5 as the executor model is still valid for the attestation (no model comparison)", () => {
  const repo = makeRepo();
  try {
    writeSkill(repo, "demo");
    commitAll(repo, "base");
    markOrigin(repo);
    fs.appendFileSync(path.join(repo.root, "artifacts/core/skills/demo", "SKILL.md"), "edit\n");
    commitAll(repo, "edit");
    const sel = selectionOf(repo, "demo");
    const record: ResultsRecord = {
      skill_name: "demo",
      content_hash: sel.headHash as string,
      runner_version: "3.1.0",
      executor_model: "claude-sonnet-5-5",
      judge_model: "claude-sonnet-5-5",
      effort: "medium",
      date: "2026-01-01T00:00:00.000Z",
      status: "pass",
      eval_pass_rate: 1,
      probe_pass_rate: null,
      base_eval_pass_rate: null,
      threshold: 0.8,
      tolerance: 0.5,
      evals_passed: 1,
      evals_total: 1,
      probes_passed: 0,
      probes_total: 0,
      executor_runs: 1,
      judge_calls: 1,
      cost_usd: 0.2,
    };
    writeResults(sel.skill.dirAbs, record);
    assert.equal(fs.existsSync(resultsPath(sel.skill.dirAbs)), true);
    const outcome = attestSelection(sel);
    assert.notEqual(outcome.status, "stale", outcome.reason);
    assert.equal(outcome.status, "pass", outcome.reason);
  } finally {
    repo.cleanup();
  }
});

test("the attestation module names no model id and no runner version (it compares neither)", () => {
  const src = fs.readFileSync(new URL("../lib/skill-evals/attest.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /executor_model|judge_model|runner_version/);
});
