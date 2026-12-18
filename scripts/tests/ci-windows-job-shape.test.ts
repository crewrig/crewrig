// ci-windows-job-shape.test.ts — the shape of the real .github/workflows/_ci-windows.yml after the consolidation
// (issue #2321, step 8a; specs 0264 R15, R18 and 0049 R33): at most eleven jobs (the six that hold the capabilities, and the five
// queue-only lane successors windows-crewrig-launcher, -b and -c, windows-crewrig-author and windows-crewrig-extension, spec
// 0321 step 9 and ticket #2156), every `windows`
// capability run exactly once, a calibrated `timeout-minutes` with its stated reason on each grouped job, `windows-service-task` kept under
// its own name, and the CLI matrix row 39 citing only jobs that exist. The per-member parity rules (R3, R4, install,
// gate, env, cache) are checked by scripts/check-ci-parity.ts and its suites; this file reuses the grouped-job readers
// of scripts/lib/ci-parity/grouped.ts for the rules it states on the whole job. Portable: it reads the tree only.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { groupOf, validateGroup } from "../lib/ci-parity/grouped.ts";
import { jobNode, loadJobs, readJob, type JobRecord } from "../lib/ci-parity/job-records.ts";
import { docOf, readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { newState } from "../lib/ci-parity/state.ts";
import type { CapRecord } from "../lib/ci-parity/state.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const FILE = ".github/workflows/_ci-windows.yml";
const SOURCE = fs.readFileSync(path.join(REPO, FILE), "utf8");
const LINES = SOURCE.split(/\r?\n/);

const MAX_JOBS = 11;
const FLOOR_MINUTES = 10;
const ABSORBED_SECONDS = 30;
const STALL_SECONDS = 300;
const QUEUE_TIMEOUT_MINUTES = 30;
const LAUNCHER_SHARDS = [
  "windows-crewrig-launcher",
  "windows-crewrig-launcher-b",
  "windows-crewrig-launcher-c",
];
const LANE_SUCCESSORS = [...LAUNCHER_SHARDS, "windows-crewrig-author", "windows-crewrig-extension"];
const RESIDUE = "windows-task-residue";
const CANCEL = "./.github/actions/cancel-on-failure";

const WINDOWS: CapRecord[] = readCapabilities(docOf(readReference(REPO))).filter(
  (c) => c.group === "windows",
);
const WINDOWS_IDS = WINDOWS.map((c) => c.id).sort();

const jobsNode = loadJobs(path.join(REPO, FILE));
/** The job keys of the workflow, in file order, read from the two-space-indented keys under `jobs:`. */
const JOB_KEYS: string[] = (() => {
  const start = LINES.findIndex((l) => l === "jobs:");
  assert.ok(start >= 0, "the workflow has a jobs: block");
  const keys: string[] = [];
  for (const line of LINES.slice(start + 1)) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m !== null) keys.push(m[1] as string);
  }
  return keys;
})();

interface Job {
  key: string;
  rec: JobRecord;
  /** The comment lines directly above the job key, without the leading `#`. */
  comment: string[];
  /** The `timeout-minutes` value of the job, NaN when absent or not a number. */
  timeout: number;
  /** The capability ids this job runs: the named members of a group, or the `with.id` of a classic job. */
  ids: string[];
  grouped: boolean;
  /** The ids of `plain` steps outside a group: a step named after a capability (`task ci:<id>`). */
  extraSteps: string[];
}

function commentAbove(key: string): string[] {
  const at = LINES.findIndex((l) => l === `  ${key}:`);
  const out: string[] = [];
  for (let i = at - 1; i >= 0 && /^ {2}#/.test(LINES[i] as string); i -= 1)
    out.unshift((LINES[i] as string).replace(/^ {2}#\s?/, ""));
  return out;
}

function timeoutOf(key: string): number {
  const at = LINES.findIndex((l) => l === `  ${key}:`);
  for (let i = at + 1; i < LINES.length; i += 1) {
    const line = LINES[i] as string;
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line)) break;
    const m = /^ {4}timeout-minutes:\s*(\S+)\s*$/.exec(line);
    if (m !== null) return Number(m[1]);
  }
  return Number.NaN;
}

const JOBS: Job[] = JOB_KEYS.map((key) => {
  const rec = readJob(jobNode(jobsNode, key));
  const g = groupOf(rec);
  assert.ok(typeof g !== "string", `${key}: ${String(g)}`);
  const grouped = g !== null;
  const named = rec.steps.filter((s) => s.name !== "" && s.withMode !== "run");
  return {
    key,
    rec,
    comment: commentAbove(key),
    timeout: timeoutOf(key),
    grouped,
    ids: grouped
      ? (g as NonNullable<typeof g> & { members: { name: string }[] }).members.map((m) => m.name)
      : rec.steps.filter((s) => s.withId !== "").map((s) => s.withId),
    extraSteps: named.map((s) => s.name),
  };
});

const groupedJobs = JOBS.filter((j) => j.grouped);

describe("_ci-windows.yml job shape (issue #2321)", () => {
  it("holds at most eleven jobs", () => {
    assert.ok(JOB_KEYS.length >= 1);
    assert.ok(JOB_KEYS.length <= MAX_JOBS, `${JOB_KEYS.length} jobs: ${JOB_KEYS.join(", ")}`);
  });

  it("covers every capability of the windows group, which holds 30 (the 24 suites, the residue check and the five lane successors)", () => {
    assert.equal(WINDOWS_IDS.length, 30);
    assert.ok(WINDOWS_IDS.includes(RESIDUE));
  });

  it("runs every windows capability but the residue check exactly once across the jobs", () => {
    const runs = JOBS.flatMap((j) => [...j.ids, ...j.extraSteps.filter((n) => n === RESIDUE)]);
    const counts = new Map<string, number>();
    for (const id of runs) counts.set(id, (counts.get(id) ?? 0) + 1);
    const wrong = WINDOWS_IDS.filter((id) => id !== RESIDUE && counts.get(id) !== 1).map(
      (id) => `${id} x${counts.get(id) ?? 0}`,
    );
    assert.deepEqual(wrong, [], "capabilities not run exactly once");
    const unknown = [...counts.keys()].filter((id) => !WINDOWS_IDS.includes(id));
    assert.deepEqual(unknown, [], "steps that name no windows capability");
  });

  // The residue check is deliberately in two jobs (the two that run Task Scheduler suites): acceptance criterion
  // "no task left under \\CrewRig\\ at the end of any Windows job". It is a plain step in windows-service-task
  // (the staged-layout test counts one capability per classic job) and a grouped member in windows-services.
  it("runs the residue check once in each job that runs a Task Scheduler suite, and nowhere else", () => {
    const holding = JOBS.filter((j) => [...j.ids, ...j.extraSteps].some((n) => n === RESIDUE)).map(
      (j) => j.key,
    );
    assert.deepEqual(holding.sort(), ["windows-service-task", "windows-services"]);
    for (const j of JOBS)
      assert.ok(
        [...j.ids, ...j.extraSteps].filter((n) => n === RESIDUE).length <= 1,
        `${j.key} runs ${RESIDUE} more than once`,
      );
  });

  it("keeps windows-service-task under its own name, running its own capability", () => {
    const job = JOBS.find((j) => j.key === "windows-service-task");
    assert.ok(job !== undefined, "job windows-service-task exists");
    assert.ok(!job.grouped);
    assert.deepEqual(job.ids, ["windows-service-task"]);
  });

  // Issue #2321, finding i1-F3: a failure of the last step of a Windows job must cancel the run, so that a plain step
  // after the last suite (the residue check) cannot fail silently. A grouped job and windows-service-task end with the
  // closing cancel-on-failure step gated on failure(), as windows-services does. A single-capability job whose last step
  // is its full-mode ci-job step cancels inside that step (the composite action runs cancel-on-failure on failure), so it
  // needs no second cancel: a closing step there would only repeat the cancel and warn that it could not cancel again.
  it("makes the last step of every Windows job cancel the run on failure (issue #2321, finding i1-F3)", () => {
    for (const j of JOBS) {
      const last = j.rec.steps[j.rec.steps.length - 1];
      const closing = last?.uses === CANCEL && last.ifExpr === "failure()";
      const ownCancel = last?.uses === "./.github/actions/ci-job" && last.withMode === "";
      assert.ok(closing || ownCancel, `${j.key}: its last step does not cancel the run on failure`);
    }
  });

  it("runs the Task Scheduler residue check last among the suites of windows-service-task and after every suite in a group", () => {
    const single = JOBS.find((j) => j.key === "windows-service-task");
    const steps = single?.rec.steps ?? [];
    assert.equal(
      steps[steps.length - 2]?.name,
      RESIDUE,
      "the residue check precedes the closing step",
    );
    for (const j of groupedJobs.filter((x) => x.ids.includes(RESIDUE)))
      assert.equal(j.ids[j.ids.length - 1], RESIDUE, `${j.key}: the residue member is last`);
  });

  it("makes every grouped member a named mode: run step whose name equals its with.id", () => {
    for (const j of groupedJobs) {
      const g = groupOf(j.rec);
      assert.ok(g !== null && typeof g !== "string");
      for (const m of g.members) assert.equal(m.withId, m.name, `${j.key}: step '${m.name}'`);
    }
  });

  it("holds the members of a grouped job at ascending installs, with one node and python", () => {
    for (const j of groupedJobs) {
      const g = groupOf(j.rec);
      assert.ok(g !== null && typeof g !== "string");
      const state = newState(REPO);
      state.caps = WINDOWS;
      validateGroup(state, FILE, j.key, j.rec, g);
      for (const m of g.members) {
        const cap = WINDOWS.find((c) => c.id === m.name);
        assert.ok(cap !== undefined, `${j.key}: '${m.name}' is a windows capability`);
      }
      assert.deepEqual(state.failures, [], j.key);
      const runtimes = new Set(
        g.members.map((m) =>
          (WINDOWS.find((c) => c.id === m.name)?.runtime ?? []).slice().sort().join("+"),
        ),
      );
      assert.equal(runtimes.size, 1, `${j.key}: members differ in node/python: ${[...runtimes]}`);
    }
  });

  it("gives every job a numeric timeout-minutes of at least the 10-minute floor", () => {
    for (const j of JOBS) {
      assert.ok(Number.isInteger(j.timeout), `${j.key}: timeout-minutes is not an integer`);
      assert.ok(j.timeout >= FLOOR_MINUTES, `${j.key}: ${j.timeout} is below ${FLOOR_MINUTES}`);
    }
  });

  it("states the reason of each job's timeout-minutes in a comment above it", () => {
    for (const j of JOBS) assert.ok(j.comment.length > 0, `${j.key} has no comment above it`);
    for (const j of groupedJobs) {
      const line = j.comment.find((l) => /^timeout-minutes:\s*\d+\s+\S/.test(l));
      assert.ok(line !== undefined, `${j.key}: no 'timeout-minutes: N <reason>' comment line`);
      assert.equal(
        Number(/^timeout-minutes:\s*(\d+)/.exec(line)?.[1]),
        j.timeout,
        `${j.key}: the comment states another value than the key`,
      );
    }
  });

  it("sets each grouped timeout-minutes to max(10, ceil(3*W/60)) for the W its comment records (spec 0264 R15)", () => {
    for (const j of groupedJobs) {
      const text = j.comment.join(" ").replace(/\s+/g, " ");
      const w = /\bW = (\d+) s\b/.exec(text)?.[1];
      assert.ok(w !== undefined, `${j.key}: the comment records no 'W = <n> s'`);
      assert.equal(j.timeout, Math.max(FLOOR_MINUTES, Math.ceil((3 * Number(w)) / 60)), j.key);
    }
  });

  // Spec 0264 R26: a queue-only lane successor is limited to its longest green run plus one 300 s stall, and stays under the
  // 30-minute merge-queue status-check timeout (ADR-0030 decision 4); the three launcher shards share one limit and one W.
  it("sets each queue-only lane successor to max(10, ceil((W + 300) / 60)) for the W its comment records, under the queue timeout (spec 0264 R26)", () => {
    const lanes = JOBS.filter((j) => LANE_SUCCESSORS.includes(j.key));
    assert.equal(
      lanes.length,
      LANE_SUCCESSORS.length,
      "the five lane successors are jobs of the workflow",
    );
    const ws = new Map<string, number>();
    for (const j of lanes) {
      const text = j.comment.join(" ").replace(/\s+/g, " ");
      const w = Number(/\bW = (\d+) s\b/.exec(text)?.[1]);
      assert.ok(Number.isFinite(w), `${j.key}: the comment records no 'W = <n> s'`);
      const line = j.comment.find((l) => /^timeout-minutes:\s*\d+\s+\S/.test(l));
      assert.ok(line !== undefined, `${j.key}: no 'timeout-minutes: N <reason>' comment line`);
      assert.equal(
        Number(/^timeout-minutes:\s*(\d+)/.exec(line)?.[1]),
        j.timeout,
        `${j.key}: the comment states another value than the key`,
      );
      assert.equal(j.timeout, Math.max(FLOOR_MINUTES, Math.ceil((w + STALL_SECONDS) / 60)), j.key);
      assert.ok(
        j.timeout < QUEUE_TIMEOUT_MINUTES,
        `${j.key}: ${j.timeout} is not under the ${QUEUE_TIMEOUT_MINUTES}-minute queue timeout`,
      );
      ws.set(j.key, w);
    }
    const shards = lanes.filter((j) => LAUNCHER_SHARDS.includes(j.key));
    assert.equal(
      new Set(shards.map((j) => j.timeout)).size,
      1,
      "the launcher shards differ in timeout-minutes",
    );
    assert.equal(
      new Set(LAUNCHER_SHARDS.map((k) => ws.get(k))).size,
      1,
      "the launcher shards record different W",
    );
  });

  it("records W as the sum of the member maxima minus 30 s per absorbed job (spec 0264 R18)", () => {
    for (const j of groupedJobs) {
      const text = j.comment.join(" ").replace(/\s+/g, " ");
      const w = Number(/\bW = (\d+) s\b/.exec(text)?.[1]);
      const maxima = Number(/member maxima \((\d+) s/.exec(text)?.[1]);
      const absorbed = Number(/for each of the (\d+) absorbed/.exec(text)?.[1]);
      assert.ok(Number.isFinite(maxima), `${j.key}: the comment records no 'member maxima (<n> s'`);
      assert.ok(Number.isFinite(absorbed), `${j.key}: the comment records no absorbed count`);
      assert.equal(absorbed, j.ids.length - 1, `${j.key}: absorbed jobs are the members but one`);
      assert.equal(w, maxima - ABSORBED_SECONDS * absorbed, j.key);
    }
  });
});

describe("CLI matrix row 39 and the Windows jobs", () => {
  const row = fs.readFileSync(path.join(REPO, "docs", "cli-matrix", "rows", "39.md"), "utf8");
  const cited = [...new Set(row.match(/`windows-[a-z0-9-]+`/g) ?? [])].map((s) => s.slice(1, -1));

  it("cites at least one Windows job", () => {
    assert.ok(cited.length > 0);
  });

  it("names only job ids or step names that exist in _ci-windows.yml", () => {
    const stepOrJob = new Set<string>([
      ...JOB_KEYS,
      ...JOBS.flatMap((j) => [...j.ids, ...j.extraSteps]),
    ]);
    // `windows-latest` is the runner label, not a job.
    const missing = cited.filter((n) => n !== "windows-latest" && !stepOrJob.has(n));
    assert.deepEqual(missing, [], "windows-* names that are neither a job nor a step");
  });

  it("does not cite a Windows job id removed by the consolidation", () => {
    const removed = WINDOWS_IDS.filter((id) => !JOB_KEYS.includes(id));
    const stale = cited.filter(
      (n) =>
        removed.includes(n) && !JOBS.some((j) => j.ids.includes(n) || j.extraSteps.includes(n)),
    );
    assert.deepEqual(stale, []);
    // A removed job id may stay cited as the step of the job that now holds it, and then it must say so.
    for (const n of cited.filter((c) => removed.includes(c))) {
      const owner = JOBS.find((j) => j.ids.includes(n) || j.extraSteps.includes(n));
      assert.ok(owner !== undefined);
      const mentionsOwner = row
        .split(/\r?\n/)
        .some((l) => l.includes(`\`${n}\``) && l.includes(`\`${owner.key}\``));
      const sentence = new RegExp(
        `\`${n}\`[^.]*\`${owner.key}\`|\`${owner.key}\`[^.]*\`${n}\``,
        "s",
      );
      assert.ok(
        mentionsOwner || sentence.test(row.replace(/\s+/g, " ")),
        `row 39 cites '${n}' without naming its job '${owner.key}'`,
      );
    }
  });
});
