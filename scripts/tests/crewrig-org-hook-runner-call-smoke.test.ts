// crewrig-org-hook-runner-call-smoke.test.ts — regression tests of the calls the runner cannot hand to a script, and of
// the working directory of a call (spec 0324 R5, R12; findings S3 and the cwd rule of R5). A call larger than 4 MiB, or
// nested too deeply to be written as JSON again, is refused whatever on-error says; a payload that is not JSON, and one
// missing its fields, still follows on-error. A working directory that no longer exists falls back to the runner's own.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { INPUT_LIMIT } from "../lib/org-hooks/payload.ts";
import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import {
  CLEAN_ENV,
  SHIM,
  digestOf,
  makeCopy,
  markerOf,
  probeEnv,
  runShim,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("a call the runner cannot hand to the script is refused whatever on-error says (spec 0324 R12, S3)", () => {
  for (const onError of ["allow", "deny"] as const) {
    test(`a call larger than 4 MiB is refused with on-error ${onError}, naming the hook and the cause`, () => {
      const copy = makeCopy(path.join(tmp, `oversize-${onError}`), "claude");
      const marker = path.join(tmp, `oversize-${onError}.log`);
      const payload = JSON.stringify({
        session_id: "smoke",
        cwd: tmp,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "x" },
        pad: "a".repeat(INPUT_LIMIT),
      });
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), onError], {
        payload,
        env: probeEnv(marker),
      });
      const cause = "crewrig: org hook probe: the standard input exceeds 4194304 bytes";
      assert.equal(run.stdout, VERDICTS.claude.deny(cause));
      assert.equal(run.stderr, `${cause}; the call is refused\n`);
      assert.deepEqual(markerOf(marker), []);
    });
  }

  test("a call nested too deeply to be written as JSON again is refused, naming the hook and the cause", () => {
    const copy = makeCopy(path.join(tmp, "deep"), "claude");
    const marker = path.join(tmp, "deep.log");
    const depth = 100_000;
    const payload = `{"session_id":"smoke","cwd":${JSON.stringify(tmp)},"tool_name":"Bash","tool_input":{"command":"x","z":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload,
      env: probeEnv(marker),
    });
    const cause =
      "crewrig: org hook probe: the call is nested too deeply to be handed to the script";
    assert.equal(run.stdout, VERDICTS.claude.deny(cause));
    assert.equal(run.stderr, `${cause}; the call is refused\n`);
    assert.deepEqual(markerOf(marker), []);
  });

  test("a call nested too deeply, whose tool the tools filter excludes, is allowed without a run", () => {
    const copy = makeCopy(path.join(tmp, "deep-excluded"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "deep-excluded.log");
    const depth = 100_000;
    const payload = `{"session_id":"smoke","cwd":${JSON.stringify(tmp)},"tool_name":"Write","tool_input":{"z":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "deny"], {
      payload,
      env: probeEnv(marker, "deny"),
    });
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "");
    assert.deepEqual(markerOf(marker), []);
  });

  test("an oversized session-end payload is one stderr line, and the session is unchanged", () => {
    const copy = makeCopy(path.join(tmp, "oversize-end"), "gemini");
    const marker = path.join(tmp, "oversize-end.log");
    const payload = JSON.stringify({
      session_id: "s9",
      cwd: tmp,
      hook_event_name: "SessionEnd",
      pad: "a".repeat(INPUT_LIMIT),
    });
    const run = runShim(["gemini", "session-end", copy, digestOf(copy), "deny"], {
      payload,
      env: probeEnv(marker),
    });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "crewrig: org hook probe: the standard input exceeds 4194304 bytes; the session is unchanged\n",
    );
    assert.deepEqual(markerOf(marker), []);
  });
});

describe("the working directory of a call is the CLI's, or the runner's when that is gone (spec 0324 R5)", () => {
  test("a CLI working directory that no longer exists runs the script in the runner's own, and says so to the script", () => {
    const copy = makeCopy(path.join(tmp, "cwd-gone"), "gemini");
    const marker = path.join(tmp, "cwd-gone.log");
    const run = runShim(["gemini", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: JSON.stringify({
        session_id: "smoke",
        cwd: path.join(tmp, "no-such-directory"),
        tool_name: "run_shell_command",
        tool_input: { command: "x" },
      }),
      env: probeEnv(marker),
    });
    assert.equal(run.stdout, VERDICTS.gemini.allow);
    assert.equal(run.stderr, "");
    assert.equal(markerOf(marker)[0]?.["cwd"], fs.realpathSync(tmp));
  });

  test(
    "with the runner's own working directory gone too, on-error applies",
    { skip: process.platform === "win32" },
    () => {
      const copy = makeCopy(path.join(tmp, "cwd-both"), "gemini");
      const marker = path.join(tmp, "cwd-both.log");
      const gone = path.join(tmp, "gone-runner-directory");
      fs.mkdirSync(gone);
      const run = spawnSync(
        "/bin/sh",
        [
          "-c",
          'cd "$0" && rmdir "$0" && exec "$@"',
          gone,
          process.execPath,
          SHIM,
          "gemini",
          "pre-tool",
          copy,
          digestOf(copy),
          "allow",
        ],
        {
          input: JSON.stringify({
            session_id: "smoke",
            cwd: path.join(tmp, "no-such-directory"),
            tool_name: "run_shell_command",
            tool_input: { command: "x" },
          }),
          env: { ...CLEAN_ENV, ...probeEnv(marker) },
          encoding: "utf8",
        },
      );
      assert.equal(run.status, 0);
      assert.equal(run.stdout, VERDICTS.gemini.allow);
      assert.equal(
        run.stderr,
        "crewrig: org hook probe: the working directory is not available; the call proceeds (on-error allow)\n",
      );
      assert.deepEqual(markerOf(marker), []);
    },
  );
});
