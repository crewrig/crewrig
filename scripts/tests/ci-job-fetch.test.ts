// The deepening fetch of the ci-job action (#2455): git has no connect timeout, so a stalled
// github.com used to hold the step for 300 s and fail with exit 128, and cancel-on-failure then ended
// the whole run. The step now bounds each attempt, retries with a back-off and ends in a clear error.
// The shape tests read the tracked action; the behaviour tests run its real `run:` block against a
// fake `git` first on PATH (a stall is simulated, never a network call).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import yaml from "js-yaml";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const actionText = fs.readFileSync(path.join(REPO, ".github/actions/ci-job/action.yml"), "utf8");

interface Step {
  if?: string;
  run?: string;
}
const steps = (yaml.load(actionText) as { runs: { steps: Step[] } }).runs.steps;
const deepen = steps.find((s) => s.run?.includes("--is-shallow-repository"));
assert.ok(deepen?.run, "ci-job has a deepening step");
const script: string = deepen.run;

test("the deepening step is bounded, retried and ends in a clear error", () => {
  assert.equal(deepen.if, "inputs.mode != 'run'");
  assert.match(
    script,
    /http\.lowSpeedLimit=\d+ -c http\.lowSpeedTime=\d+ fetch --no-tags --depth=2 origin/,
  );
  assert.match(
    script,
    /sleep "\$\{limit\}"[^\n]*kill "\$\{fetch_pid\}"/,
    "a watchdog ends a stalled attempt",
  );
  assert.match(script, /::warning title=ci-job::deepening fetch attempt/);
  assert.match(script, /::error title=ci-job::deepening fetch of .* failed after/);
  assert.match(script, /CI_FETCH_ATTEMPTS:-3/);
  const limit = Number(/CI_FETCH_TIMEOUT:-(\d+)/.exec(script)?.[1]);
  const attempts = Number(/CI_FETCH_ATTEMPTS:-(\d+)/.exec(script)?.[1]);
  const pause = Number(/CI_FETCH_BACKOFF:-(\d+)/.exec(script)?.[1]);
  // limit per attempt + back-off 1x, 2x, ... between attempts: the documented "under about 3 minutes".
  const worst = attempts * limit + pause * ((attempts * (attempts - 1)) / 2);
  assert.ok(limit <= 60, `one attempt ends within a minute (${limit} s)`);
  assert.ok(worst <= 180, `worst case ${worst} s stays under 3 minutes`);
});

test("no other step of the action runs a bare git fetch", () => {
  for (const s of steps) {
    if (s === deepen) continue;
    assert.ok(
      !/\bgit\b[^\n]*\bfetch\b/.test(s.run ?? ""),
      `unexpected fetch in step ${s.if ?? s.run?.slice(0, 40)}`,
    );
  }
});

/** A temp dir whose `git` stub answers the rev-parse probes and runs `fetchBody` for a fetch (`$n` is its call number). */
function sandbox(shallow: boolean, fetchBody: string): { dir: string; calls: () => number } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-job-fetch-"));
  const counter = path.join(dir, "calls");
  fs.writeFileSync(counter, "");
  const q = JSON.stringify(counter);
  fs.writeFileSync(
    path.join(dir, "git"),
    [
      "#!/bin/bash",
      'for a in "$@"; do case "$a" in',
      `  --is-shallow-repository) echo ${shallow}; exit 0 ;;`,
      "  HEAD) echo 0123456789abcdef0123456789abcdef01234567; exit 0 ;;",
      `  fetch) echo x >> ${q}; n=$(wc -l < ${q}); ${fetchBody} ;;`,
      "esac; done",
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return { dir, calls: () => fs.readFileSync(counter, "utf8").split("\n").filter(Boolean).length };
}

function run(
  dir: string,
  watchdogSeconds = "5",
): { status: number | null; out: string; ms: number } {
  const t0 = Date.now();
  const r = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
    encoding: "utf8",
    env: {
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}`,
      CI_FETCH_TIMEOUT: watchdogSeconds,
      CI_FETCH_ATTEMPTS: "3",
      CI_FETCH_BACKOFF: "0",
    },
    timeout: 30_000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, ms: Date.now() - t0 };
}

const posix = { skip: process.platform === "win32" ? "bash stub, POSIX only" : false };

test("a stalled fetch is killed, retried three times, then fails with a clear error", posix, () => {
  const sb = sandbox(true, "exec sleep 30");
  const r = run(sb.dir, "1");
  assert.equal(r.status, 1);
  assert.equal(sb.calls(), 3);
  assert.equal(r.out.match(/::warning title=ci-job::/g)?.length, 2);
  assert.match(
    r.out,
    /::error title=ci-job::deepening fetch of 0123456789abcdef\S+ failed after 3 attempts \(last exit 143\)/,
  );
  assert.ok(r.ms < 15_000, `ended in ${r.ms} ms, not the stalled 30 s of one attempt`);
});

test("a transient failure is retried and the step then succeeds", posix, () => {
  const sb = sandbox(true, '[ "$n" -ge 3 ] && exit 0; exit 128');
  const r = run(sb.dir);
  assert.equal(r.status, 0, r.out);
  assert.equal(sb.calls(), 3);
  assert.equal(r.out.match(/::warning title=ci-job::/g)?.length, 2);
  assert.ok(!r.out.includes("::error"));
});

test("a full clone is left alone: no fetch at all", posix, () => {
  const sb = sandbox(false, "exit 1");
  const r = run(sb.dir);
  assert.equal(r.status, 0, r.out);
  assert.equal(sb.calls(), 0);
});
