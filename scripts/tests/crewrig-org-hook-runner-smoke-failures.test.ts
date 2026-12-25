// crewrig-org-hook-runner-smoke-failures.test.ts — the failure classes of the organization hook runner, one case each
// (spec 0324 R9, R12): an edited copy, the tools filter, the timeout and its child, the output bound, an exit status
// or a verdict that is not one, a payload that is not JSON, and a failing session-end script.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { runScript } from "../lib/org-hooks/run-script.ts";
import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import {
  digestOf,
  endProcess,
  endRecordedPid,
  HANG_TIMEOUT,
  makeCopy,
  markerOf,
  otherPayload,
  probeEnv,
  removeTmp,
  runShim,
  shellPayload,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => removeTmp(tmp));

describe("pre-tool: failures follow on-error and name the hook and the cause", () => {
  test("an edited copy is not run; on-error deny refuses the call and names the digest mismatch", () => {
    const copy = makeCopy(path.join(tmp, "edited-deny"), "claude");
    const marker = path.join(tmp, "edited-deny.log");
    const digest = digestOf(copy);
    fs.appendFileSync(path.join(copy, "probe.mjs"), "\n// edited\n");
    const run = runShim(["claude", "pre-tool", copy, digest, "deny"], {
      payload: shellPayload("claude", tmp, "echo x"),
      env: probeEnv(marker),
    });
    const cause = "crewrig: org hook probe: the installed copy does not match its digest";
    assert.equal(run.code, 0);
    assert.equal(run.stdout, VERDICTS.claude.deny(cause));
    assert.match(run.stderr, /the call is refused \(on-error deny\)\n$/);
    assert.deepEqual(markerOf(marker), []);
  });

  test("an edited copy under the default on-error lets the call proceed, with one line on stderr", () => {
    const copy = makeCopy(path.join(tmp, "edited-allow"), "gemini");
    const digest = digestOf(copy);
    fs.appendFileSync(path.join(copy, "probe.mjs"), "\n// edited\n");
    const run = runShim(["gemini", "pre-tool", copy, digest, "allow"], {
      payload: shellPayload("gemini", tmp, "echo x"),
      env: probeEnv(path.join(tmp, "edited-allow.log")),
    });
    assert.equal(run.stdout, VERDICTS.gemini.allow);
    assert.equal(
      run.stderr,
      "crewrig: org hook probe: the installed copy does not match its digest; the call proceeds (on-error allow)\n",
    );
  });

  test("a call outside the tools filter does not run the script", () => {
    const copy = makeCopy(path.join(tmp, "tools"), "claude", { tools: "shell" });
    const marker = path.join(tmp, "tools.log");
    const other = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: otherPayload("claude", tmp),
      env: probeEnv(marker),
    });
    assert.equal(other.stdout, "");
    assert.equal(other.stderr, "");
    assert.deepEqual(markerOf(marker), []);
    const shell = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("claude", tmp, "echo x"),
      env: probeEnv(marker),
    });
    assert.equal(shell.stdout, "");
    assert.equal(markerOf(marker).length, 1);
  });

  test("a script that does not end is killed at its timeout, and on-error applies", () => {
    const copy = makeCopy(path.join(tmp, "hang"), "copilot", { timeout: 1 });
    const run = runShim(["copilot", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("copilot", tmp, "sleep 99"),
      env: probeEnv(path.join(tmp, "hang.log"), "hang"),
    });
    assert.equal(run.stdout, VERDICTS.copilot.allow);
    assert.match(run.stderr, /timed out after 1 s; the call proceeds/);
    assert.ok(run.ms < 30_000, `the run took ${run.ms} ms`);
  });

  test(
    "at the timeout a child the script spawned is killed with it",
    { skip: process.platform === "win32" },
    async () => {
      const copy = makeCopy(path.join(tmp, "orphan"), "claude", { timeout: HANG_TIMEOUT });
      const marker = path.join(tmp, "orphan.log");
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("claude", tmp, "x"),
        env: probeEnv(marker, "orphan"),
      });
      assert.equal(run.stdout, VERDICTS.claude.allow);
      const pid = markerOf(marker).find((record) => typeof record["childPid"] === "number")?.[
        "childPid"
      ];
      assert.equal(typeof pid, "number", "the probe recorded the pid of its child");
      try {
        for (let attempt = 0; attempt < 50; attempt++) {
          try {
            process.kill(pid as number, 0);
          } catch {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.fail(`the child ${String(pid)} is still running`);
      } finally {
        // The runner should have ended it; a child it left is ended here, so that no test leaves a process behind.
        if (typeof pid === "number") await endProcess(pid);
      }
    },
  );

  test("output past the bound kills the script, and the run is an error", () => {
    const copy = makeCopy(path.join(tmp, "flood"), "gemini");
    const run = runShim(["gemini", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("gemini", tmp, "yes"),
      env: probeEnv(path.join(tmp, "flood.log"), "flood"),
    });
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /its output exceeds \d+ bytes/);
  });

  test("a script that exits with a status, or writes what is no verdict, is an error", () => {
    const copy = makeCopy(path.join(tmp, "status"), "antigravity");
    const thrown = runShim(["antigravity", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: shellPayload("antigravity", tmp, "x"),
      env: probeEnv(path.join(tmp, "status.log"), "throw"),
    });
    assert.match(thrown.stderr, /it exited with status 3; the call is refused/);
    assert.equal(
      thrown.stdout,
      VERDICTS.antigravity.deny("crewrig: org hook probe: it exited with status 3"),
    );
    const garbage = runShim(["antigravity", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("antigravity", tmp, "x"),
      env: probeEnv(path.join(tmp, "status.log"), "garbage"),
    });
    assert.match(garbage.stderr, /its output is not a verdict; the call proceeds/);
    assert.equal(garbage.stdout, VERDICTS.antigravity.allow);
  });

  test("a payload that is not JSON is an error, and the script does not run", () => {
    const copy = makeCopy(path.join(tmp, "not-json"), "claude");
    const marker = path.join(tmp, "not-json.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: "this is not json",
      env: probeEnv(marker),
    });
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /the standard input is not JSON; the call proceeds/);
    assert.deepEqual(markerOf(marker), []);
  });
});

describe("session-end: the session is never changed", () => {
  test("a failing audit script is one line on stderr, and exit 0 with no output", () => {
    const copy = makeCopy(path.join(tmp, "audit"), "gemini");
    const marker = path.join(tmp, "audit.log");
    const run = runShim(["gemini", "session-end", copy, digestOf(copy), "deny"], {
      payload: JSON.stringify({ session_id: "s9", cwd: tmp, hook_event_name: "SessionEnd" }),
      env: probeEnv(marker, "throw"),
    });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "crewrig: org hook probe: it exited with status 3; the session is unchanged\n",
    );
    const [record] = markerOf(marker);
    assert.equal(record?.["event"], "session-end");
  });
});

describe("a child that keeps stdout open does not hold the answer (spec 0324 R5, R12)", () => {
  /** The pid of the child the probe recorded in its marker; undefined when the probe recorded none. */
  const childPidOf = (marker: string): number | undefined => {
    const pid = markerOf(marker).find((record) => typeof record["childPid"] === "number")?.[
      "childPid"
    ];
    return typeof pid === "number" ? pid : undefined;
  };

  /** Ends the child the probe recorded in its marker, and returns once it is gone: no case leaves a process behind. */
  const endInheritor = async (marker: string): Promise<void> => {
    const pid = childPidOf(marker);
    if (pid !== undefined) await endProcess(pid);
  };

  test("at the timeout the answer is written and the runner ends, though a child it left holds stdout", async () => {
    const copy = makeCopy(path.join(tmp, "inherit-timeout"), "claude", { timeout: HANG_TIMEOUT });
    const marker = path.join(tmp, "inherit-timeout.log");
    try {
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("claude", tmp, "x"),
        env: probeEnv(marker, "escape"),
        limitMs: 13_000,
      });
      assert.equal(typeof childPidOf(marker), "number", "the probe recorded the pid of its child");
      assert.equal(run.signal, null, "the runner ended by itself, not at the test's limit");
      assert.ok(run.ms < 10_000, `the runner ended after ${run.ms} ms`);
      assert.equal(run.stdout, VERDICTS.claude.allow);
      assert.match(run.stderr, new RegExp(`timed out after ${HANG_TIMEOUT} s; the call proceeds`));
    } finally {
      await endInheritor(marker);
    }
  });

  test("past the output bound the answer is written and the runner ends, though a child it left holds stdout", async () => {
    const copy = makeCopy(path.join(tmp, "inherit-flood"), "gemini");
    const marker = path.join(tmp, "inherit-flood.log");
    try {
      const run = runShim(["gemini", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("gemini", tmp, "x"),
        env: probeEnv(marker, "escape-flood"),
        limitMs: 8_000,
      });
      assert.equal(run.signal, null, "the runner ended by itself, not at the test's limit");
      assert.ok(run.ms < 5_000, `the runner ended after ${run.ms} ms`);
      assert.equal(run.stdout, VERDICTS.gemini.allow);
      assert.match(run.stderr, /its output exceeds \d+ bytes; the call proceeds/);
    } finally {
      await endInheritor(marker);
    }
  });

  test("a script that exits 0 is answered from what it wrote, though a child it left holds stdout", async () => {
    const copy = makeCopy(path.join(tmp, "inherit-background"), "copilot");
    const marker = path.join(tmp, "inherit-background.log");
    try {
      const run = runShim(["copilot", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("copilot", tmp, "x"),
        env: probeEnv(marker, "background"),
        limitMs: 8_000,
      });
      assert.equal(run.signal, null, "the runner ended by itself, not at the test's limit");
      assert.ok(run.ms < 5_000, `the runner ended after ${run.ms} ms`);
      assert.equal(run.stdout, VERDICTS.copilot.deny("org-hook probe: denied by mode background"));
      assert.equal(run.stderr, "");
    } finally {
      await endInheritor(marker);
    }
  });
});

describe("an exit 0 keeps the answer that reaches the runner within a second of the exit (spec 0324 R5)", () => {
  const answer = `${JSON.stringify({ decision: "deny", reason: "written by the script's own child" })}\n`;

  /** Writes a script or a child under tmp and returns its path. */
  const writeFile = (name: string, body: string): string => {
    const file = path.join(tmp, `${name}.mjs`);
    fs.writeFileSync(file, body);
    return file;
  };

  // The children are detached: on Windows a child that is not detached is ended
  // with its parent (a per-child job object), so it could not write after the exit.
  test("an answer that a child left behind writes 300 ms after the exit is taken", async () => {
    const childFile = writeFile(
      "late-child",
      `setTimeout(() => process.stdout.write(${JSON.stringify(answer)}), 300);\n`,
    );
    const pidFile = path.join(tmp, "late-child.pid");
    const script = writeFile(
      "late-answer",
      [
        'import fs from "node:fs";',
        'import { spawn } from "node:child_process";',
        `const child = spawn(process.execPath, [${JSON.stringify(childFile)}], { detached: true, windowsHide: true, stdio: ["ignore", "inherit", "ignore"] });`,
        "child.unref();",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
        "",
      ].join("\n"),
    );
    try {
      const run = await runScript(script, tmp, "", 5);
      assert.deepEqual(run, { ok: true, stdout: answer });
    } finally {
      await endRecordedPid(pidFile);
    }
  });

  test("at the timeout an exit 0 keeps its answer, though a child it left behind still holds stdout", async () => {
    const holdFile = writeFile("hold-child", "setTimeout(() => {}, 3000);\n");
    const pidFile = path.join(tmp, "hold-child.pid");
    const script = writeFile(
      "answer-and-hold",
      [
        'import fs from "node:fs";',
        'import { spawn } from "node:child_process";',
        `process.stdout.write(${JSON.stringify(answer)});`,
        `const child = spawn(process.execPath, [${JSON.stringify(holdFile)}], { detached: true, windowsHide: true, stdio: ["ignore", "inherit", "ignore"] });`,
        "child.unref();",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
        "",
      ].join("\n"),
    );
    try {
      const run = await runScript(script, tmp, "", 1);
      assert.deepEqual(run, { ok: true, stdout: answer });
    } finally {
      await endRecordedPid(pidFile);
    }
  });
});
