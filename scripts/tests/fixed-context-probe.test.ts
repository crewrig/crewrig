// Unit tests of the fixed-context probe (issues #1994, #2614, ADR-0025 appendix). Fixture transcripts
// and a `claude` stub on PATH only: no model call. The stub writes the session transcript and answers
// its JSON. The probe's model: the `sonnet` alias by default, the id that answered printed as `model`,
// and a family refusal unless --model was given.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  compare,
  findTranscript,
  firstCallModel,
  firstCallTokens,
  measureSession,
  parseThreshold,
  refuseInCi,
} from "../lib/fixed-context-probe.ts";
import { readReferenceText } from "./lib/ci-reference-fixtures.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const projects = path.join(here, "fixtures", "fixed-context-probe");
const sess1 = path.join(projects, "proj", "sess1.jsonl");
/** A bare quoted `scripts/` list item (`paths:`/`changes:`), with an optional trailing YAML comment. */
const BARE_ITEM = /^\s*-\s*"scripts\/[^"\s]*"(?:\s+#.*)?\s*$/;

describe("firstCallTokens", () => {
  test("sums input + cache read + cache creation of the first assistant call only", () => {
    assert.equal(firstCallTokens(fs.readFileSync(sess1, "utf8")), 73003);
  });
  test("skips attachments, user turns and malformed lines", () => {
    const text =
      'oops\n{"type":"attachment"}\n{"type":"assistant","message":{"usage":{"input_tokens":5}}}';
    assert.equal(firstCallTokens(text), 5);
  });
  test("is null without any assistant usage", () => {
    assert.equal(firstCallTokens('{"type":"user"}\n'), null);
  });
});

describe("measureSession", () => {
  test("returns the worker and each subagent, typed by the meta sidecar", () => {
    const m = measureSession(sess1).map((x) => [x.kind, x.agent, x.tokens]);
    assert.deepEqual(m, [
      ["worker", "main", 73003],
      ["subagent", "developer", 30000],
      ["subagent", "agent-a2", 15002],
    ]);
  });
  test("findTranscript resolves a session id without the project slug and rejects odd ids", () => {
    assert.equal(findTranscript(projects, "sess1"), sess1);
    assert.equal(findTranscript(projects, "../sess1"), null);
    assert.equal(findTranscript(projects, "missing"), null);
  });
});

describe("threshold", () => {
  const t = parseThreshold(
    fs.readFileSync(path.join(repo, "scripts/fixed-context-threshold.json"), "utf8"),
  );
  test("the committed thresholds are the ADR-0025 targets", () => {
    assert.deepEqual(t, { worker: 40000, subagent: 30000 });
  });
  test("a value equal to the limit passes, one above breaches", () => {
    const b = compare(measureSession(sess1), t);
    assert.deepEqual(
      b.map((x) => [x.kind, x.agent, x.excess]),
      [["worker", "main", 33003]],
    );
    assert.equal(
      compare([{ kind: "subagent", agent: "d", tokens: 30001, transcript: "" }], t).length,
      1,
    );
  });
  test("rejects a non-positive limit", () => {
    assert.throws(() => parseThreshold('{"worker":0,"subagent":1}'));
  });
});

describe("never runs in CI", () => {
  test("refuseInCi refuses on CI=true and on CI=1, allows unset, empty, 0 and false", () => {
    assert.match(refuseInCi({ CI: "true" }) ?? "", /never runs in CI/);
    assert.notEqual(refuseInCi({ CI: "1" }), null);
    for (const v of [undefined, "", "0", "false"]) assert.equal(refuseInCi({ CI: v }), null);
  });
  test("the script refuses with exit 3 before any model call when CI is set", () => {
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(repo, "scripts/fixed-context-probe.ts"),
      ],
      {
        env: { ...process.env, CI: "true" },
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /never runs in CI/);
  });
  test("free mode exits 1 on a breach and 0 with --warn-only", () => {
    const run = (extra: string[]) =>
      spawnSync(
        process.execPath,
        [
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          path.join(repo, "scripts/fixed-context-probe.ts"),
          "--transcript",
          sess1,
          ...extra,
        ],
        { env: { ...process.env, CI: "true" }, encoding: "utf8" },
      );
    assert.equal(run([]).status, 1);
    const warn = run(["--warn-only"]);
    assert.equal(warn.status, 0);
    assert.match(warn.stderr, /WARN: worker main/);
  });
  test("no workflow, CI capability, pre-push tier or CI taskfile runs the paid probe", () => {
    const files = [
      "ci/pre-push-tier.json",
      ".gitlab-ci.yml",
      ...fs.readdirSync(path.join(repo, ".github/workflows")).map((f) => `.github/workflows/${f}`),
      ...fs.readdirSync(path.join(repo, "taskfiles/ci")).map((f) => `taskfiles/ci/${f}`),
      "taskfiles/ci.yml",
    ];
    // Only the unit suite (fixed-context-probe.test.ts, id fixed-context-probe-tests) and
    // bare quoted `paths:`/`changes:` list items (BARE_ITEM, with an optional trailing comment)
    // may name the probe; comments are prose. Every other line, quoted or not, must not invoke
    // the script or the task.
    const forbidden =
      /task\s+(?:ci:)?fixed-context-probe\b|fixed-context-probe\.ts|ci:fixed-context-probe\b/;
    const sources = [
      ...files.map((f): [string, string] => [f, fs.readFileSync(path.join(repo, f), "utf8")]),
      ["capability reference", readReferenceText(repo)] as [string, string],
    ];
    for (const [f, text] of sources) {
      const code = text.split("\n").filter((l) => !/^\s*#/.test(l) && !BARE_ITEM.test(l));
      assert.doesNotMatch(code.join("\n"), forbidden, f);
    }
  });
  test("the guard catches a quoted invocation (self-check)", () => {
    const forbidden = /fixed-context-probe\.ts/;
    // A bare item may carry a trailing YAML comment (the `# gap` marks of the capability source).
    assert.equal(BARE_ITEM.test('      - "scripts/fixed-context-probe.ts"'), true);
    assert.equal(BARE_ITEM.test('      - "scripts/fixed-context-probe.ts" # gap'), true);
    // A quoted invocation is no bare item, with or without the comment; an unquoted one is no
    // bare item either, and the forbidden pattern catches all three.
    for (const line of [
      '    - "node scripts/fixed-context-probe.ts"',
      '    - "node scripts/fixed-context-probe.ts" # gap',
      "    - node scripts/fixed-context-probe.ts # gap",
    ]) {
      assert.equal(BARE_ITEM.test(line), false, line);
      assert.match(line, forbidden);
    }
  });
  test("the unit suite runs inside the runtime-foundations capability, without the paid script", () => {
    const cap = readReferenceText(repo);
    const block = cap.slice(cap.indexOf("  - id: runtime-foundations"));
    const line = block.split("\n").find((l) => l.includes("scripts/tests/paths.test.ts"));
    assert.match(line ?? "", /--test .* scripts\/tests\/fixed-context-probe\.test\.ts/);
  });
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fcp-model-test-"));
const binDir = path.join(root, "bin");
const config = path.join(root, "config");
const log = path.join(root, "argv.log");
fs.mkdirSync(binDir);

/** A stub `claude`: logs its argv, writes a session transcript whose assistant names FCP_STUB_MODEL, prints the JSON. */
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
