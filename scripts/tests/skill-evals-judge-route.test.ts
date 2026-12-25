// skill-evals-judge-route.test.ts — the judge's route per credential source and what the runner grants
// the judge library (#2614, spec 0290 R33 as amended). Library level: no child, no model call.

import assert from "node:assert/strict";
import { test } from "node:test";

import { planCredentials, judgeEnv } from "../lib/skill-evals/credentials.ts";
import type { JudgeSection } from "../lib/skill-evals/credentials.ts";
import { MODEL_ALIAS } from "../lib/skill-evals/settings.ts";

const plan = (
  env: Record<string, string>,
  over: { override?: Record<string, unknown>; useApiKey?: boolean; mock?: boolean } = {},
) =>
  planCredentials({
    env,
    override: over.override ?? {},
    mock: over.mock ?? false,
    useApiKey: over.useApiKey ?? false,
  });

test("the judge is claude-cli with the alias for every credential source: token, session and the API key", () => {
  assert.equal(MODEL_ALIAS, "sonnet");
  for (const [env, useApiKey, source] of [
    [{ CLAUDE_CODE_OAUTH_TOKEN: "t" }, false, "token"],
    [{}, false, "session"],
    [{ ANTHROPIC_API_KEY: "k" }, true, "api-key"],
  ] as const) {
    const p = plan(env, { useApiKey });
    assert.ok(p.ok, JSON.stringify(p));
    assert.equal(p.source, source);
    assert.equal(p.judge.backend, "claude-cli", source);
    assert.equal(p.judge.model, "sonnet", source);
  }
});

test("an override to the anthropic backend whose model is still the alias is refused with exit 3's message: the Messages API does not know the alias", () => {
  const p = plan(
    { ANTHROPIC_API_KEY: "k" },
    {
      override: { backend: "anthropic", api_key_env: "ANTHROPIC_API_KEY" },
      useApiKey: true,
    },
  );
  assert.equal(p.ok, false);
  if (p.ok) return;
  assert.match(p.message, /judge\.model/);
  assert.match(p.message, /Messages API/);
  assert.match(p.message, /sonnet/);
  assert.match(p.message, /No model call was made/);
});

test("the alias refusal also holds in mock mode, and an explicit model on the anthropic backend is accepted", () => {
  const alias = plan(
    {},
    { override: { backend: "anthropic", model: "sonnet" }, mock: true, useApiKey: true },
  );
  assert.equal(alias.ok, false, "refused in mock mode too");
  const explicit = plan(
    { ANTHROPIC_API_KEY: "k" },
    {
      override: {
        backend: "anthropic",
        api_key_env: "ANTHROPIC_API_KEY",
        model: "claude-sonnet-5-5",
      },
      useApiKey: true,
    },
  );
  assert.equal(explicit.ok, true);
  if (explicit.ok) assert.equal(explicit.judge.model, "claude-sonnet-5-5");
});

const judgeOf = (env: Record<string, string>, useApiKey: boolean): JudgeSection => {
  const p = plan(env, { useApiKey });
  if (!p.ok) throw new Error(p.message);
  return p.judge;
};

test("judgeEnv grants the API key to the claude-cli judge only under --use-api-key, as its single credential", () => {
  const base = {
    PATH: "/bin",
    HOME: "/h",
    ANTHROPIC_API_KEY: "sk-granted",
    CLAUDE_CODE_OAUTH_TOKEN: "tok",
  };
  const key = judgeEnv({
    base,
    judge: judgeOf({ ANTHROPIC_API_KEY: "sk-granted", CLAUDE_CODE_OAUTH_TOKEN: "tok" }, true),
    credential: { name: "ANTHROPIC_API_KEY", value: "sk-granted" },
    reportDir: "/r",
    mock: false,
  });
  assert.equal(key["ANTHROPIC_API_KEY"], "sk-granted");
  assert.equal(key["CLAUDE_CODE_OAUTH_TOKEN"], undefined, "one credential only");
});

test("judgeEnv without a granted credential holds no key, whatever the runner's environment holds", () => {
  const base = { PATH: "/bin", HOME: "/h", ANTHROPIC_API_KEY: "sk-unrequested" };
  const session = judgeEnv({
    base,
    judge: judgeOf({ ANTHROPIC_API_KEY: "sk-unrequested" }, false),
    credential: undefined,
    reportDir: "/r",
    mock: false,
  });
  assert.equal(session["ANTHROPIC_API_KEY"], undefined);
  assert.equal(
    Object.values(session).includes("sk-unrequested"),
    false,
    "the key is in no value of the judge environment",
  );
});

test("judgeEnv grants the subscription token to the claude-cli judge only as the token source's credential", () => {
  const base = { PATH: "/bin", HOME: "/h", CLAUDE_CODE_OAUTH_TOKEN: "tok", ANTHROPIC_API_KEY: "k" };
  const token = judgeEnv({
    base,
    judge: judgeOf({ CLAUDE_CODE_OAUTH_TOKEN: "tok" }, false),
    credential: { name: "CLAUDE_CODE_OAUTH_TOKEN", value: "tok" },
    reportDir: "/r",
    mock: false,
  });
  assert.equal(token["CLAUDE_CODE_OAUTH_TOKEN"], "tok");
  assert.equal(token["ANTHROPIC_API_KEY"], undefined);
});
