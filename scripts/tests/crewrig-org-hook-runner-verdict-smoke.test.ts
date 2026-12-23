// crewrig-org-hook-runner-verdict-smoke.test.ts — regression tests of the reason a script returns (spec 0324 R5, R12;
// findings S1 and S7): control characters are replaced, a reason longer than 1000 characters is cut and is never an
// error, and the output bound holds a reason that quotes the largest accepted input.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { INPUT_LIMIT } from "../lib/org-hooks/payload.ts";
import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import { digestOf, makeCopy, probeEnv, runShim, tmp } from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function claudeCall(command: string): string {
  return JSON.stringify({
    session_id: "smoke",
    cwd: tmp,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
}

/** The reason the runner rendered in the Claude Code deny form. */
function claudeReason(stdout: string): string {
  const value = JSON.parse(stdout) as {
    hookSpecificOutput: { permissionDecisionReason: string };
  };
  return value.hookSpecificOutput.permissionDecisionReason;
}

describe("the reason a script returns is shown with control characters replaced and cut (spec 0324 R5)", () => {
  test("C0, C1, DEL and bidirectional control characters are each replaced by one replacement character (S7)", () => {
    const copy = makeCopy(path.join(tmp, "control"), "claude");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: claudeCall("x"),
      env: probeEnv(path.join(tmp, "control.log"), "deny-control"),
    });
    assert.equal(run.stderr, "");
    assert.equal(claudeReason(run.stdout), "a\uFFFDb\uFFFDc\uFFFDd\uFFFDe\uFFFDf\uFFFDg\uFFFDh");
  });

  test("a reason of 1200 characters is cut to its first 1000, and is a refusal rather than an error (S1)", () => {
    const copy = makeCopy(path.join(tmp, "long"), "claude");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: claudeCall("x"),
      env: probeEnv(path.join(tmp, "long.log"), "deny-long"),
    });
    assert.equal(run.stderr, "");
    assert.equal(run.stdout, VERDICTS.claude.deny("\u{1F600}".repeat(1000)));
  });

  test("a reason quoting the largest accepted input, JSON-escaped, parses and is a refusal (S1)", () => {
    const copy = makeCopy(path.join(tmp, "quote"), "claude");
    // Each quote doubles when the script JSON-escapes the neutral input, which carries the command twice: the worst
    // case that OUTPUT_LIMIT is sized for.
    const command = '"'.repeat(Math.floor((INPUT_LIMIT - 4096) / 2));
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: claudeCall(command),
      env: probeEnv(path.join(tmp, "quote.log"), "deny-quote"),
    });
    assert.equal(run.stderr, "");
    const reason = claudeReason(run.stdout);
    assert.equal([...reason].length, 1000);
    assert.ok(reason.startsWith('{"event":"pre-tool"'), "the reason is the neutral input");
  });
});
