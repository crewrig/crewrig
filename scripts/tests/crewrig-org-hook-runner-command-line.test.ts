// crewrig-org-hook-runner-command-line.test.ts — the command line of hooks/org-hook-runner.cjs (spec 0324 R9, R12): a
// malformed line runs nothing and is answered from its own words.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import { digestOf, makeCopy, probeEnv, runShim, shellPayload, tmp } from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("the command line: a malformed line runs nothing and is answered from its own words", () => {
  test("a line with four arguments is allowed by the CLI's form", () => {
    const copy = makeCopy(path.join(tmp, "malformed"), "claude");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy)], {
      payload: shellPayload("claude", tmp, "x"),
      env: probeEnv(path.join(tmp, "malformed.log")),
    });
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "crewrig: org hook probe: malformed command line: the command line has the wrong number of arguments; the call proceeds (on-error allow)\n",
    );
  });

  test("a bad digest with on-error deny is refused in the CLI's form", () => {
    const copy = makeCopy(path.join(tmp, "bad-digest"), "antigravity");
    const run = runShim(["antigravity", "pre-tool", copy, "not-a-digest", "deny"], {
      payload: shellPayload("antigravity", tmp, "x"),
      env: probeEnv(path.join(tmp, "bad-digest.log")),
    });
    assert.equal(
      run.stdout,
      VERDICTS.antigravity.deny(
        "crewrig: org hook probe: malformed command line: the digest is not a SHA-256 hex digest",
      ),
    );
  });

  test("an unknown CLI has no answer form and gets no standard output", () => {
    const copy = makeCopy(path.join(tmp, "unknown-cli"), "claude");
    const run = runShim(["cursor", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: shellPayload("claude", tmp, "x"),
    });
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /the CLI is not one of the four CLIs/);
  });
});
