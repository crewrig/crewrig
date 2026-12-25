// tests/e2e/lib/llm_judge_drivers/claude-cli.ts — evidence-mode judge driver that makes its model
// call through headless `claude -p` (spec 0290 R15, R33; #2614 stream-json).
//
// It provides `complete()` only (no verdict-only `call`), so `driverFor` and `llmJudge` never
// resolve it. The call uses the same binary and authentication as the skill-evals executor. The
// one credential the runner grants this call (judgeEnv puts it in the driver's environment) goes to
// the `claude` child through its environment and is never put on argv, in a file or in a log: the
// subscription token (`CLAUDE_CODE_OAUTH_TOKEN`) or, under --use-api-key, `ANTHROPIC_API_KEY`. The
// driver never reads a credential that was not granted to it. Without a granted credential the
// preflight is the login probe (`claude auth status --json`, memoised, no model call).
//
// The answer is read from a stream-json output (#2614): the text is the `result` of the top-level
// `type: "result"` event of a stdout line, the model ids are the `message.model` of the top-level
// `assistant` events, the cost is the result's `total_cost_usd`. Nothing else in the stream is read,
// so a VERDICT line in an assistant message is never a verdict. A failed attempt (non-zero exit, no
// result event, `is_error`, an empty result) is retried once; each attempt is counted in judge.count.
//
// The judge prompt goes to the child on stdin. The child runs with no tools, no slash commands,
// the isolation flags of scripts/lib/skill-evals/claude-child.ts (`--setting-sources project`,
// `--strict-mcp-config`, `--no-session-persistence`), the contributor's real HOME and an empty
// temporary working directory under os.tmpdir(); its environment is the R42 allowlist plus at most
// that one credential. The binary is `claude`, or the path in SKILL_EVALS_CLAUDE_BIN (a test seam).
// `--max-turns` is deliberately not passed: with no tools a single turn is inherent.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  childEnv,
  ISOLATION_FLAGS,
  probeLogin,
} from "../../../../scripts/lib/skill-evals/claude-child.ts";
import {
  distinctModels,
  eventModel,
  mockAnswerModel,
} from "../../../../scripts/lib/skill-evals/model.ts";
import { API_KEY_VAR, TOKEN_VAR } from "../../../../scripts/lib/skill-evals/settings.ts";
import type { Ctx, Driver, JudgeReply, Preflight } from "../llm_judge.ts";

export const TOKEN_ENV = TOKEN_VAR;
const TIMEOUT_MS = 120_000;

/**
 * The one credential the runner granted this call: the token; else the API key, but only when the
 * effective configuration names ANTHROPIC_API_KEY (the runner writes that name and the variable together,
 * under --use-api-key only); else none (session). The driver reads no other variable.
 */
function grantedCredential(ctx: Ctx): { name: string; value: string } | undefined {
  const env = ctx.deps.env;
  const token = env[TOKEN_ENV] ?? "";
  if (token !== "") return { name: TOKEN_ENV, value: token };
  const key = env[API_KEY_VAR] ?? "";
  return ctx.cfg.apiKeyEnv === API_KEY_VAR && key !== ""
    ? { name: API_KEY_VAR, value: key }
    : undefined;
}

async function preflight(ctx: Ctx): Promise<Preflight> {
  if (ctx.mock) return { rc: 0, token: "mock" };
  const granted = grantedCredential(ctx);
  if (granted !== undefined) return { rc: 0, token: granted.value };
  const state = await probeLogin(ctx.deps.env, { tempRoot: os.tmpdir() });
  return state === "logged-in" ? { rc: 0, token: "" } : { rc: 2 };
}

/** The argv of one judge call: no tools, no slash commands, a stream-json answer, plus the isolation flags. */
export function buildJudgeArgs(model: string, effort = ""): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    model,
    "--tools",
    "",
    "--disable-slash-commands",
    ...(effort === "" ? [] : ["--effort", effort]),
    ...ISOLATION_FLAGS,
  ];
}

/** What one attempt's stream says: its text (undefined when it did not answer), its ids and its cost. */
export interface JudgeStream {
  readonly text?: string;
  readonly models: readonly string[];
  readonly costUsd: number | null;
}

/** Read one attempt's stream-json output: top-level events only; the last result event decides. */
export function parseJudgeStream(stdout: string): JudgeStream {
  const ids: string[] = [];
  let result: { is_error?: unknown; result?: unknown; total_cost_usd?: unknown } | undefined;
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof ev !== "object" || ev === null) continue;
    const id = eventModel(ev);
    if (id !== undefined) ids.push(id);
    if ((ev as { type?: unknown }).type === "result") result = ev as typeof result;
  }
  const text =
    result !== undefined &&
    result.is_error !== true &&
    typeof result.result === "string" &&
    result.result.trim() !== ""
      ? result.result
      : undefined;
  const costUsd = typeof result?.total_cost_usd === "number" ? result.total_cost_usd : null;
  return { text, models: distinctModels(ids), costUsd };
}

function runClaude(
  binary: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  input: string,
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout });
    };
    const child = spawn(binary, args, { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(null);
    }, TIMEOUT_MS);
    child.on("error", () => done(null));
    child.on("close", (code) => done(code));
    child.stdout.on("data", (d: Buffer) => void (stdout += d.toString("utf8")));
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

/** The granted secret replaced in the judge's text, as the executor does for its transcript. */
const scrub = (text: string, secret: string | undefined): string =>
  secret === undefined || secret === "" ? text : text.replaceAll(secret, "[redacted]");

/** A sum of attempt costs, unknown (null) as soon as one attempt reports none. */
const addCost = (total: number | null, c: number | null): number | null =>
  total === null || c === null ? null : Math.round((total + c) * 1e6) / 1e6;

async function complete(
  ctx: Ctx,
  _token: string,
  message: string,
  _maxTokens: number,
): Promise<JudgeReply> {
  if (ctx.mock)
    return {
      text: ctx.deps.env["E2E_JUDGE_MOCK_RESPONSE"] ?? "",
      models: [mockAnswerModel(ctx.cfg.model)],
      costUsd: 0,
    };
  const binary = ctx.deps.env["SKILL_EVALS_CLAUDE_BIN"] || "claude";
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-evals-judge-"));
  try {
    const cwd = path.join(root, "cwd");
    fs.mkdirSync(cwd, { recursive: true });
    const granted = grantedCredential(ctx);
    const env = childEnv(ctx.deps.env, granted);
    const args = buildJudgeArgs(ctx.cfg.model, ctx.cfg.effort);
    let total: number | null = 0;
    // One retry on a non-zero exit, a timeout, an error or an empty answer (spec 0290 R15). It is a
    // call of its own: refused when the cap is reached, counted in `judge.count` otherwise.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        if (ctx.count() >= ctx.cfg.maxCalls) break;
        ctx.bump();
      }
      const res = await runClaude(binary, args, env, cwd, message);
      const stream = parseJudgeStream(res.stdout);
      total = addCost(total, stream.costUsd);
      if (res.code === 0 && stream.text !== undefined)
        return {
          text: scrub(stream.text, granted?.value),
          models: stream.models,
          costUsd: total,
        };
    }
    return { text: "", models: [], costUsd: total };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export const claudeCliDriver: Driver = {
  preflight,
  // Never reached: `claude-cli` is resolved by `evidenceDriverFor` only, which calls `complete`.
  call: async () => undefined,
  complete,
};
