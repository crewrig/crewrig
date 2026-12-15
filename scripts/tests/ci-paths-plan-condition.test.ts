// Spec 0287 R28-R30 (issue #2321, step 7): the job-run predicate of the later-stage callees, as committed.
// The predicate text is read from the callee workflow YAMLs (not a copy of it) and evaluated by the one closed
// evaluator of the push check (scripts/lib/ci-push/gha-if.ts), in the style of ci-windows-condition.test.ts.
// The lane-successor form is the one `laneCondition` builds: `!cancelled() && (S)`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { laneCondition, selectionPredicate } from "../lib/ci-paths-gate/plan.ts";
import { evalJobIf, pushContext, type IfContext } from "../lib/ci-push/gha-if.ts";
import { parse } from "../lib/yq-accessors/index.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");

interface Step {
  uses?: string;
  with?: { id?: string; mode?: string };
}
interface Job {
  if?: string;
  needs?: unknown;
  steps?: Step[];
  with?: Record<string, string>;
  "continue-on-error"?: boolean;
}
interface Workflow {
  on: { workflow_call?: { inputs?: Record<string, { type?: string; default?: string }> } };
  jobs: Record<string, Job>;
}
const load = (file: string): Workflow =>
  yaml.load(fs.readFileSync(path.join(REPO, ".github", "workflows", file), "utf8")) as Workflow;

const CALLEES = ["modules", "governance", "extensions", "integration"] as const;
const calleeFile = (g: string): string => `_ci-${g}.yml`;

/** The capability ids a job stands for: its `mode: run` ci-job step ids, else its own key (a classic job). */
function membersOf(key: string, job: Job): string[] {
  const ids = (job.steps ?? [])
    .filter((s) => (s.uses ?? "").includes("ci-job") && s.with?.mode !== "setup")
    .map((s) => s.with?.id ?? "");
  return ids.length > 0 ? ids : [key];
}
/** The `if:` text of a job without its `${{ }}` wrapper; the wrapper is asserted where it matters. */
const bare = (job: Job): string => {
  const m = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(job.if ?? "");
  assert.ok(m !== null, `an if: written as \${{ ... }}, got ${JSON.stringify(job.if)}`);
  return m[1] ?? "";
};

const ctx = (event: string, selected: string | undefined, extra: Partial<IfContext> = {}) => ({
  ...pushContext("main"),
  event_name: event,
  ...(selected === undefined ? {} : { inputs: { selected } }),
  ...extra,
});
const PR = "pull_request";

/** The truth table of S, written out independently of selectionPredicate: the oracle of every row. */
const oracle = (event: string, selected: string, members: string[]): boolean =>
  event !== PR ||
  selected === "" ||
  selected === "all" ||
  members.some((m) => selected.includes(`,${m},`));

// Real jobs: a one-member classic job, a 6-member and a 3-member grouped job.
const modulesJobs = load(calleeFile("modules")).jobs;
const governanceJobs = load(calleeFile("governance")).jobs;
const SAMPLES: [string, string, Job][] = [
  [
    "modules/build-components-ts (one member)",
    "build-components-ts",
    must(modulesJobs, "build-components-ts"),
  ],
  ["governance/repo-checks (six members)", "repo-checks", must(governanceJobs, "repo-checks")],
  ["governance/usage-checks (three members)", "usage-checks", must(governanceJobs, "usage-checks")],
];
function must(jobs: Record<string, Job>, key: string): Job {
  const j = jobs[key];
  assert.ok(j !== undefined, `job ${key} exists`);
  return j;
}

describe("the real predicate: truth table over event x selected", () => {
  it("the grouped samples really have 6 and 3 members, and the classic one has 1", () => {
    assert.equal(membersOf("repo-checks", must(governanceJobs, "repo-checks")).length, 6);
    assert.equal(membersOf("usage-checks", must(governanceJobs, "usage-checks")).length, 3);
    assert.deepEqual(membersOf("build-components-ts", must(modulesJobs, "build-components-ts")), [
      "build-components-ts",
    ]);
  });
  for (const [label, key, job] of SAMPLES) {
    const members = membersOf(key, job);
    const first = members[0] ?? "";
    const last = members.at(-1) ?? "";
    const rows: [string, string][] = [
      ["empty (fail open, v1-F2)", ""],
      ["all", "all"],
      ["first member listed", `,${first},other,`],
      ["last member listed", `,other,${last},`],
      ["member not listed", ",not-a-member,another,"],
      ["a lone comma", ","],
      ["a member as a substring of a listed id", `,${first}-selftest,`],
    ];
    for (const event of ["push", PR])
      for (const [name, selected] of rows)
        it(`${label}: ${event} / ${name}`, () => {
          const expected = oracle(event, selected, members);
          assert.equal(evalJobIf(job.if, ctx(event, selected)), expected);
        });
    it(`${label}: every member alone, listed and unlisted, on a pull request`, () => {
      for (const m of members) {
        assert.equal(evalJobIf(job.if, ctx(PR, `,${m},`)), true, `${m} listed`);
        assert.equal(evalJobIf(job.if, ctx(PR, `,x-${m},`)), false, `x-${m} is not ${m}`);
      }
    });
    it(`${label}: a push runs without reading inputs (the context carries none)`, () => {
      assert.equal(evalJobIf(job.if, ctx("push", undefined)), true);
    });
  }
  it("the empty selected row runs and the lone comma row does not (the pair differs by the '' clause)", () => {
    for (const [, , job] of SAMPLES) {
      assert.equal(evalJobIf(job.if, ctx(PR, "")), true);
      assert.equal(evalJobIf(job.if, ctx(PR, ",")), false);
    }
  });
});

describe("the lane-successor form: !cancelled() && (S)", () => {
  for (const [label, key, job] of SAMPLES) {
    const members = membersOf(key, job);
    const first = members[0] ?? "";
    const lane = `\${{ ${laneCondition(members)} }}`;
    it(`${label}: the lane form wraps the committed predicate unchanged`, () => {
      assert.equal(laneCondition(members), `!cancelled() && (${bare(job)})`);
    });
    it(`${label}: (a) predecessor skipped, successor selected -> runs`, () => {
      // success() is false for a skipped predecessor; the status function removes the implicit success().
      for (const selected of ["", "all", `,${first},`])
        assert.equal(
          evalJobIf(lane, ctx(PR, selected, { success: false, cancelled: false })),
          true,
          selected,
        );
    });
    it(`${label}: (a') predecessor skipped, successor not selected -> does not run on a pull request`, () => {
      assert.equal(evalJobIf(lane, ctx(PR, ",not-a-member,", { success: false })), false);
      assert.equal(evalJobIf(lane, ctx(PR, ",", { success: false })), false);
    });
    it(`${label}: (b) predecessor failed with no cancel -> runs`, () => {
      for (const selected of ["", "all", `,${first},`])
        assert.equal(
          evalJobIf(lane, ctx(PR, selected, { success: false, failure: true, cancelled: false })),
          true,
          selected,
        );
    });
    it(`${label}: (c) cancelled() true -> does not run, whatever selected holds`, () => {
      for (const selected of ["", "all", `,${first},`, ","])
        assert.equal(evalJobIf(lane, ctx(PR, selected, { cancelled: true })), false, selected);
    });
    it(`${label}: a push lane runs when not cancelled and the context carries no inputs`, () => {
      assert.equal(evalJobIf(lane, ctx("push", undefined)), true);
    });
  }
});

describe("workflow shape of the path decision (spec 0287 R28)", () => {
  const reference = readCapabilities(parse(readReference(REPO).text));
  const prFiltered = new Map(
    reference.map((c) => [
      c.id,
      (c.triggers.find((t) => t.kind === "pull-request")?.paths.length ?? 0) > 0,
    ]),
  );

  it("every callee declares inputs.selected, a string defaulting to 'all'", () => {
    for (const g of CALLEES) {
      const input = load(calleeFile(g)).on.workflow_call?.inputs?.["selected"];
      assert.deepEqual([input?.type, input?.default], ["string", "all"], g);
    }
  });

  it("each job carries the predicate of its members, or has an always-selected member and none", () => {
    let predicated = 0;
    let always = 0;
    for (const g of CALLEES)
      for (const [key, job] of Object.entries(load(calleeFile(g)).jobs)) {
        const members = membersOf(key, job);
        for (const m of members) assert.ok(prFiltered.has(m), `${g}/${key}: ${m} is a capability`);
        if (members.some((m) => prFiltered.get(m) === false)) {
          assert.ok(!(job.if ?? "").includes("inputs.selected"), `${g}/${key} is always selected`);
          always++;
        } else {
          assert.equal(job.if, `\${{ ${selectionPredicate(members)} }}`, `${g}/${key}`);
          predicated++;
        }
      }
    assert.ok(predicated > 30, `a real number of predicated jobs, got ${predicated}`);
    assert.ok(always > 0, "at least one always-selected job exists, so that branch is not vacuous");
  });

  it("an always-selected member of a grouped job leaves the job with no predicate and it always runs", () => {
    const floor = must(modulesJobs, "node-24-0-floor");
    const members = membersOf("node-24-0-floor", floor);
    assert.ok(members.some((m) => prFiltered.get(m) === false));
    assert.equal(floor.if, undefined);
    assert.equal(evalJobIf(floor.if, ctx(PR, ",not-a-member,")), true);
  });

  it("ratchet and lint-typescript carry no if:, and windows and the gate jobs do not read selected", () => {
    const build = load("build.yml").jobs;
    for (const k of ["ratchet", "lint-typescript"]) assert.equal(must(build, k).if, undefined, k);
    assert.ok(!/selected|paths-plan/.test(must(build, "windows").if ?? ""));
    assert.equal(must(build, "windows").with, undefined, "windows takes no with: selected");
    for (const [k, job] of Object.entries(load("_ci-gate.yml").jobs))
      assert.ok(!/inputs\.selected|paths-plan/.test(job.if ?? ""), `gate/${k}`);
    assert.equal(must(load("_ci-gate.yml").jobs, "paths-plan").if, undefined);
  });

  it("only the four later-stage callers pass selected, from the gate output, and windows does not", () => {
    const build = load("build.yml").jobs;
    const passing = Object.entries(build)
      .filter(([, j]) => j.with !== undefined && "selected" in j.with)
      .map(([k]) => k)
      .sort();
    assert.deepEqual(passing, [...CALLEES].sort());
    for (const g of CALLEES)
      assert.equal(must(build, g).with?.["selected"], "${{ needs.gate.outputs.selected }}", g);
    assert.ok(!(passing as string[]).includes("windows"));
  });

  it("paths-plan is continue-on-error, so a failed plan does not skip the later-stage callers", () => {
    assert.equal(must(load("_ci-gate.yml").jobs, "paths-plan")["continue-on-error"], true);
  });
});
