// fixed-context-probe-model.test.ts — the probe's model (#2614, ADR-0025 appendix): the `sonnet` alias
// by default, the id that answered printed as `model`, and a family refusal unless --model was given.
// A `claude` stub on PATH writes the session transcript and answers its JSON; no model call.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { firstCallModel } from "../lib/fixed-context-probe.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fcp-model-test-"));
const binDir = path.join(root, "bin");
const config = path.join(root, "config");
const log = path.join(root, "argv.log");
fs.mkdirSync(binDir);

/** A stub `claude`: logs its argv, writes a session transcript whose assistant names MODEL, prints the JSON. */
fs.writeFileSync(
  path.join(binDir, "claude"),
  `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
const dir = path.join(${JSON.stringify(config)}, "projects", "proj");
fs.mkdirSync(dir, { recursive: true });
const model = process.env.FCP_STUB_MODEL ?? "";
fs.writeFileSync(path.join(dir, "sess-1.jsonl"), JSON.stringify({ type: "assistant", message: { model, usage: { input_tokens: 5 }, content: [] } }) + "\\n");
process.stdout.write(JSON.stringify({ session_id: "sess-1", total_cost_usd: 0.2 }) + "\\n");
`,
  { mode: 0o755 },
);

/** Run the probe's paid mode with the stub answering `model`, extra arguments after. */
function paid(model: string, extra: string[] = []) {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`,
    CLAUDE_CONFIG_DIR: config,
    FCP_STUB_MODEL: model,
  };
  delete env["CI"];
  return spawnSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      path.join(repo, "scripts/fixed-context-probe.ts"),
      ...extra,
    ],
    { env, encoding: "utf8" },
  );
}

const lastArgv = (): string[] => {
  const lines = fs.readFileSync(log, "utf8").trim().split("\n");
  return JSON.parse(lines[lines.length - 1] ?? "[]") as string[];
};

describe("the probe's model", () => {
  test("firstCallModel: the model of the first assistant line; other lines, <synthetic> and missing ids give none", () => {
    const jsonl = [
      '{"type":"user","message":{"model":"claude-opus-5"}}',
      '{"type":"assistant","message":{"model":"<synthetic>"}}',
      '{"type":"assistant","message":{"usage":{"input_tokens":1}}}',
      '{"type":"assistant","message":{"model":"claude-sonnet-5-5"}}',
      '{"type":"assistant","message":{"model":"claude-opus-5"}}',
    ].join("\n");
    assert.equal(firstCallModel(jsonl), "claude-sonnet-5-5");
    assert.equal(firstCallModel('{"type":"user"}'), null);
  });

  test("the paid probe asks for the sonnet alias and prints the id that answered as model", () => {
    fs.rmSync(log, { force: true });
    const r = paid("claude-sonnet-5-5");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lastArgv()[lastArgv().indexOf("--model") + 1], "sonnet");
    assert.equal((JSON.parse(r.stdout) as { model: unknown }).model, "claude-sonnet-5-5");
  });

  test("an id outside the Sonnet family fails the paid probe (exit 3), names the id and the alias, and keeps the transcript", () => {
    const r = paid("claude-opus-5");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /claude-opus-5/);
    assert.match(r.stderr, /sonnet/);
    assert.equal(fs.existsSync(path.join(config, "projects", "proj", "sess-1.jsonl")), true);
  });

  test("a paid probe whose transcript names no model fails (exit 3): no family can be checked", () => {
    const r = paid("");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /no model id answered/);
  });

  test("--model given skips the family check: the id is printed", () => {
    const r = paid("claude-opus-5", ["--model", "claude-opus-5"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(lastArgv()[lastArgv().indexOf("--model") + 1], "claude-opus-5");
    assert.equal((JSON.parse(r.stdout) as { model: unknown }).model, "claude-opus-5");
  });

  test("free mode prints the model of the existing transcript and makes no family check", () => {
    const transcript = path.join(root, "free.jsonl");
    fs.writeFileSync(
      transcript,
      '{"type":"assistant","message":{"model":"claude-opus-5","usage":{"input_tokens":5},"content":[]}}\n',
    );
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(repo, "scripts/fixed-context-probe.ts"),
        "--transcript",
        transcript,
      ],
      { env: { ...process.env, CI: "true" }, encoding: "utf8" },
    );
    assert.equal((JSON.parse(r.stdout) as { model: unknown }).model, "claude-opus-5", r.stderr);
  });
});
