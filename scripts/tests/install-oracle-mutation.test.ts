// install-oracle-mutation.test.ts — mutation proof for the install oracle (spec 0255,
// spec 0263 requirement 20), half a: each mutant is applied to a FULL COPY of the repository, the
// TypeScript suites that replaced the Bash tier-resolution and antigravity suites run there with
// `node --test`, and the named tests must go red. Half b (install-oracle-mutation-b.test.ts) holds the
// other mutants and the other Taskfile mutants of R19; the mutants and the halves are in
// lib/install-oracle-mutants.ts, and the guard below turns red when a mutant is in no half or in both.
// A mutation target that no longer exists fails loudly (nothing is silently mutated). The copy keeps its
// own `.git` and a REAL (dereferenced) closure of the production dependencies, like createFixtureTree.
// POSIX-only: the suites under test spawn bash.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { loadTaskfileTree } from "../lib/taskfile-tree.ts";
import {
  baselineFiles,
  baselineSuites,
  type Half,
  type Mutant,
  namedTests,
  ownMutants,
  ownTaskfile,
  partitionProblems,
} from "./lib/install-oracle-mutants.ts";
import {
  ENTRY,
  R19,
  rewriteEntry,
  type TaskfileMutant,
  tasklessPath,
} from "./lib/oracle-taskfile-mutants.ts";
import { cleanup, runFiles, stageCopy, stageTemplate, track } from "./lib/oracle-ts-runner.ts";

const HALF: Half = "a";
const hasBash = process.platform !== "win32" && spawnSync("bash", ["--version"]).status === 0;
after(cleanup);

/** The number of tests a TAP run reported as passed. */
const passed = (out: string): number => Number(/^# pass (\d+)/m.exec(out)?.[1] ?? 0);

/** The lowercase TAP lines of the tests that passed. */
const greenNames = (out: string): string[] =>
  out
    .split("\n")
    .filter((line) => /^\s*ok \d+ - /.test(line))
    .map((line) => line.toLowerCase());

describe("install oracle mutation halves", () => {
  test("the two halves hold every mutant once, the Taskfile mutants of R19 included", () => {
    assert.deepEqual(partitionProblems(), { missing: [], doubled: [], unknown: [] });
  });
});

describe("install oracle mutation", { skip: !hasBash }, () => {
  test("every mutant turns its named tests red, in the suite it concerns", async () => {
    const template = stageTemplate();
    const mine = ownMutants(HALF);
    // A baseline runs the files its mutants of this half use; a mutant runs only the files that hold its expected red tests.
    const jobs: { mutant: Mutant | null; suite: string; files: readonly string[] }[] = [];
    for (const suite of baselineSuites(mine)) {
      jobs.push({ mutant: null, suite, files: baselineFiles(mine, suite) });
    }
    for (const mutant of mine) {
      for (const [suite, expected] of Object.entries(mutant.red)) {
        jobs.push({ mutant, suite, files: expected.files });
      }
    }
    const results = await Promise.all(
      jobs.map(async ({ mutant, files }) => runFiles(stageCopy(template, mutant), files)),
    );
    const problems: string[] = [];
    // The baselines first: a mutant of a suite whose baseline is not green is not evaluated, so it cannot count as caught.
    const broken = new Set<string>();
    jobs.forEach((job, i) => {
      const run = results[i];
      if (job.mutant !== null || run === undefined) return;
      // Non-vacuity: each test that a mutant of this suite must turn red is green in the baseline.
      // A file named by its path is green when the file loads and runs with no failure (status and fails).
      const silent = namedTests(mine, job.suite).filter(
        (want) =>
          !want.endsWith(".test.ts") && !greenNames(run.out).some((name) => name.includes(want)),
      );
      if (run.status !== 0 || run.fails.length > 0 || silent.length > 0) {
        broken.add(job.suite);
        const reasons = [...run.fails, ...silent.map((s) => `"${s}" is not green`)];
        problems.push(`baseline of ${job.suite} is not green: ${reasons.join("; ") || run.status}`);
      }
    });
    jobs.forEach((job, i) => {
      const { mutant, suite } = job;
      const run = results[i];
      if (mutant === null || run === undefined) return;
      if (broken.has(suite)) {
        problems.push(`mutant ${mutant.id}: not evaluated, the ${suite} baseline is not green`);
        return;
      }
      for (const want of mutant.red[suite]?.tests ?? []) {
        if (!run.fails.some((f) => f.toLowerCase().includes(want))) {
          problems.push(`mutant ${mutant.id}: ${suite} stayed green on "${want}"`);
        }
      }
    });
    if (problems.length > 0) throw new Error(problems.join("\n"));
  });

  // Spec 0255: the R19 test reads a Taskfile entry written as `cmds:`. The entry
  // `install-workspace` of each copy is rewritten into the two-command form, then one mutant
  // is applied; go-task is hidden so the fallback runner (the CI condition) is what runs.
  test("the R19 test goes red for each Taskfile mutant of the cmds: form", async () => {
    const template = stageTemplate();
    const bin = track(tasklessPath());
    const taskfile = ["scripts/tests/tier-resolution-taskfile.test.ts"];
    const mine = ownTaskfile(HALF);
    const prepare = (mutant: TaskfileMutant | null) => {
      const dir = stageCopy(template, null);
      // The entry is rewritten in the file of the copy that DEFINES it (root or an included file).
      const defining = loadTaskfileTree(dir).byName.get(ENTRY)?.file;
      if (defining === undefined) throw new Error(`Taskfile entry ${ENTRY} not found`);
      const file = path.join(dir, defining);
      fs.writeFileSync(file, rewriteEntry(fs.readFileSync(file, "utf8"), mutant));
      return dir;
    };
    const runs = await Promise.all([null, ...mine].map((m) => runFiles(prepare(m), taskfile, bin)));
    const [base, ...mutated] = runs;
    if (base?.status !== 0 || passed(base.out) < 5) {
      throw new Error(`cmds: baseline is not green (${base?.fails.join("; ")})`);
    }
    const problems: string[] = [];
    mutated.forEach((run, i) => {
      const mutant = mine[i];
      if (mutant === undefined) return;
      if (!run.fails.some((f) => f.toLowerCase().includes(R19))) {
        problems.push(`mutant ${mutant.id}: the R19 test stayed green`);
      } else if (!run.out.toLowerCase().includes(mutant.detail)) {
        problems.push(`mutant ${mutant.id}: red, but not by "${mutant.detail}"`);
      }
      for (const f of run.fails) {
        if (!f.toLowerCase().includes(R19)) problems.push(`mutant ${mutant.id}: regressed ${f}`);
      }
    });
    if (problems.length > 0) throw new Error(problems.join("\n"));
  });
});
