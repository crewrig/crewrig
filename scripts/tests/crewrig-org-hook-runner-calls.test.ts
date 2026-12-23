// crewrig-org-hook-runner-calls.test.ts — regression tests of the calls the runner cannot hand to a script, and of
// the working directory of a call (spec 0324 R5, R12; findings S3 and the cwd rule of R5). The tools filter comes first: a
// call of a tool it excludes is allowed without a run. A call the filter keeps that is larger than 4 MiB, or nested too
// deeply to be written as JSON again, is refused whatever on-error says, and a pre-tool payload larger than 16 MiB is
// refused too, its tool being unknown. A payload that is not JSON, and one missing its fields, still follows on-error.
// A working directory that no longer exists falls back to the runner's own.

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

describe("the tools filter comes before the size limits, and the size limits before the nesting limit (spec 0324 R12)", () => {
  // The byte count of the standard input above which a pre-tool call's tool is unknown (spec 0324 R12). Written out here
  // so that a changed constant fails this file.
  const TOOL_LIMIT_BYTES = 16 * 1024 * 1024;
  const writeOf = (bytes: number): string =>
    JSON.stringify({
      session_id: "smoke",
      cwd: tmp,
      tool_name: "Write",
      tool_input: { file_path: "out.txt", content: "a".repeat(bytes) },
    });
  const bashOf = (bytes: number): string =>
    JSON.stringify({
      session_id: "smoke",
      cwd: tmp,
      tool_name: "Bash",
      tool_input: { command: "a".repeat(bytes) },
    });

  for (const onError of ["allow", "deny"] as const) {
    test(`a Write larger than 4 MiB is allowed without a run under tools shell, with on-error ${onError}`, () => {
      const copy = makeCopy(path.join(tmp, `write-shell-${onError}`), "claude", { tools: "shell" });
      const marker = path.join(tmp, `write-shell-${onError}.log`);
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), onError], {
        payload: writeOf(INPUT_LIMIT),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.code, 0);
      assert.equal(run.stdout, "");
      assert.equal(run.stderr, "");
      assert.deepEqual(markerOf(marker), []);
    });

    test(`the same Write under tools any is refused, with on-error ${onError}`, () => {
      const copy = makeCopy(path.join(tmp, `write-any-${onError}`), "claude");
      const marker = path.join(tmp, `write-any-${onError}.log`);
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), onError], {
        payload: writeOf(INPUT_LIMIT),
        env: probeEnv(marker),
      });
      const cause = "crewrig: org hook probe: the standard input exceeds 4194304 bytes";
      assert.equal(run.stdout, VERDICTS.claude.deny(cause));
      assert.equal(run.stderr, `${cause}; the call is refused\n`);
      assert.deepEqual(markerOf(marker), []);
    });

    for (const tools of ["shell", "any"] as const) {
      test(`a Bash call larger than 4 MiB is refused under tools ${tools}, with on-error ${onError}`, () => {
        const copy = makeCopy(path.join(tmp, `bash-${tools}-${onError}`), "claude", { tools });
        const marker = path.join(tmp, `bash-${tools}-${onError}.log`);
        const run = runShim(["claude", "pre-tool", copy, digestOf(copy), onError], {
          payload: bashOf(INPUT_LIMIT),
          env: probeEnv(marker),
        });
        const cause = "crewrig: org hook probe: the standard input exceeds 4194304 bytes";
        assert.equal(run.stdout, VERDICTS.claude.deny(cause));
        assert.equal(run.stderr, `${cause}; the call is refused\n`);
        assert.deepEqual(markerOf(marker), []);
      });
    }

    test(`a call larger than 16 MiB is refused under tools shell, whatever on-error says (${onError})`, () => {
      const copy = makeCopy(path.join(tmp, `huge-shell-${onError}`), "claude", { tools: "shell" });
      const marker = path.join(tmp, `huge-shell-${onError}.log`);
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), onError], {
        payload: writeOf(TOOL_LIMIT_BYTES),
        env: probeEnv(marker),
      });
      const cause = "crewrig: org hook probe: the standard input exceeds 16777216 bytes";
      assert.equal(run.stdout, VERDICTS.claude.deny(cause));
      assert.equal(run.stderr, `${cause}; the call is refused\n`);
      assert.deepEqual(markerOf(marker), []);
    });
  }

  test("a call larger than 4 MiB is refused for its size before its nesting is measured", () => {
    const copy = makeCopy(path.join(tmp, "sized-and-deep"), "claude");
    const marker = path.join(tmp, "sized-and-deep.log");
    const depth = 100_000;
    const payload = `{"session_id":"smoke","cwd":${JSON.stringify(tmp)},"tool_name":"Bash","tool_input":{"command":"${"a".repeat(INPUT_LIMIT)}","z":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload,
      env: probeEnv(marker),
    });
    const cause = "crewrig: org hook probe: the standard input exceeds 4194304 bytes";
    assert.equal(run.stdout, VERDICTS.claude.deny(cause));
    assert.equal(run.stderr, `${cause}; the call is refused\n`);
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
