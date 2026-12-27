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
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: { id?: string; mode?: string };
  "continue-on-error"?: boolean;
}
interface Job {
  if?: string;
  needs?: unknown;
  steps?: Step[];
  with?: Record<string, string>;
  outputs?: Record<string, string>;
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
/** The sibling job keys a job names in `needs` (a string or a list, as YAML allows). */
const needsOf = (job: Job): string[] =>
  typeof job.needs === "string"
    ? [job.needs]
    : Array.isArray(job.needs)
      ? job.needs.map(String)
      : [];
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
/** The `with.selected` of a later-stage caller: the gate output, or the delta on a reused ready run (spec 0329 R39). */
const passedSelected = (group: string): string =>
  group === "governance" || group === "integration"
    ? "${{ github.event_name == 'pull_request' && needs.pr-scope.result == 'success' && needs.pr-scope.outputs.tier == 'ready' && needs.pr-scope.outputs.reuse == 'true' && ',lint-specs,check-spec-id-reserved,skill-evals-attestation,' || needs.gate.outputs.selected }}"
    : "${{ needs.gate.outputs.selected }}";

/** The truth table of S, written out independently of selectionPredicate: the oracle of every row. */
const oracle = (event: string, selected: string, members: string[]): boolean =>
  event !== PR ||
  selected === "" ||
  selected === "all" ||
  members.some((m) => selected.includes(`,${m},`));

// Real jobs (spec 0287 R43). The heads: skill-scripts-ts (one member, modules; a head in every layout of step 8c),
// ci-parity (one member) and taskfile-tree (four members) of governance. Their `if:` is the selection predicate itself.
// The two former heads of governance, usage-checks (three members) and repo-checks (six members), are successors now,
// of ci-parity and taskfile-tree: their `if:` is the lane form. They stay in the truth table with that form.
const modulesJobs = load(calleeFile("modules")).jobs;
const governanceJobs = load(calleeFile("governance")).jobs;
type Role = "head" | "successor";
const SAMPLES: [string, string, Job, Role][] = [
  [
    "modules/skill-scripts-ts (one member)",
    "skill-scripts-ts",
    must(modulesJobs, "skill-scripts-ts"),
    "head",
  ],
  ["governance/ci-parity (one member)", "ci-parity", must(governanceJobs, "ci-parity"), "head"],
  [
    "governance/taskfile-tree (four members)",
    "taskfile-tree",
    must(governanceJobs, "taskfile-tree"),
    "head",
  ],
  [
    "governance/usage-checks (three members)",
    "usage-checks",
    must(governanceJobs, "usage-checks"),
    "successor",
  ],
  [
    "governance/repo-checks (six members)",
    "repo-checks",
    must(governanceJobs, "repo-checks"),
    "successor",
  ],
];
function must(jobs: Record<string, Job>, key: string): Job {
  const j = jobs[key];
  assert.ok(j !== undefined, `job ${key} exists`);
  return j;
}

describe("the real predicate: truth table over event x selected", () => {
  it("the samples have the member counts the rows assume: taskfile-tree 4, repo-checks 6, usage-checks 3; ci-parity and skill-scripts-ts 1", () => {
    assert.equal(membersOf("taskfile-tree", must(governanceJobs, "taskfile-tree")).length, 4);
    assert.equal(membersOf("repo-checks", must(governanceJobs, "repo-checks")).length, 6);
    assert.equal(membersOf("usage-checks", must(governanceJobs, "usage-checks")).length, 3);
    assert.deepEqual(membersOf("ci-parity", must(governanceJobs, "ci-parity")), ["ci-parity"]);
    assert.deepEqual(membersOf("skill-scripts-ts", must(modulesJobs, "skill-scripts-ts")), [
      "skill-scripts-ts",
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
    for (const event of ["push", "merge_group", PR])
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
    it(`${label}: a push or a merge_group runs without reading inputs (the context carries none)`, () => {
      assert.equal(evalJobIf(job.if, ctx("merge_group", undefined)), true);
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
  for (const [label, key, job, role] of SAMPLES) {
    const members = membersOf(key, job);
    const first = members[0] ?? "";
    const lane = `\${{ ${laneCondition(members)} }}`;
    if (role === "head")
      it(`${label}: the lane form wraps the committed predicate unchanged`, () => {
        assert.equal(laneCondition(members), `!cancelled() && (${bare(job)})`);
      });
    else
      it(`${label}: a successor's committed if: is the lane form of its members (spec 0287 R43)`, () => {
        assert.equal(job.if, lane);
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
  // A capability whose triggers are all pull-request (spec 0287 R28: such a job ends its lane).
  const prOnlyCap = new Map(
    reference.map((c) => [
      c.id,
      c.triggers.length > 0 && c.triggers.every((t) => t.kind === "pull-request"),
    ]),
  );
  const PR_ONLY_GUARD = "!cancelled() && github.event_name == 'pull_request'";

  it("every callee declares inputs.selected, a string defaulting to 'all'", () => {
    for (const g of CALLEES) {
      const input = load(calleeFile(g)).on.workflow_call?.inputs?.["selected"];
      assert.deepEqual([input?.type, input?.default], ["string", "all"], g);
    }
  });

  it("each job's if follows its place in its lane: head, successor or pull-request tail (spec 0287 R28, R29)", () => {
    const shape = { heads: 0, always: 0, successors: 0, prTails: 0 };
    for (const g of CALLEES) {
      const jobs = load(calleeFile(g)).jobs;
      const prOnlyKeys = new Set(
        Object.keys(jobs).filter((k) =>
          membersOf(k, jobs[k] as Job).every((m) => prOnlyCap.get(m) === true),
        ),
      );
      for (const [key, job] of Object.entries(jobs)) {
        const members = membersOf(key, job);
        for (const m of members) assert.ok(prFiltered.has(m), `${g}/${key}: ${m} is a capability`);
        const siblings = needsOf(job).filter((n) => n in jobs);
        assert.ok(siblings.length <= 1, `${g}/${key} needs at most one sibling (R29)`);
        for (const n of siblings)
          assert.ok(
            !prOnlyKeys.has(n),
            `${g}/${key} needs ${n}, a pull-request-only job, which must be a tail`,
          );
        if (prOnlyKeys.has(key)) {
          shape.prTails++;
          // Spec 0287 R28 (issue #2475): a pull-request-only job whose members are path-selected also carries their
          // selection predicate, after the pull-request guard.
          const guard =
            siblings.length === 0 ? "github.event_name == 'pull_request'" : PR_ONLY_GUARD;
          const filtered = members.some((m) => prFiltered.get(m) === true);
          const want = filtered
            ? `\${{ ${guard} && (${selectionPredicate(members)}) }}`
            : `\${{ ${guard} }}`;
          assert.equal(job.if, want, `${g}/${key} is pull-request only`);
        } else if (siblings.length === 1) {
          shape.successors++;
          assert.equal(
            job.if,
            `\${{ ${laneCondition(members)} }}`,
            `${g}/${key} is a lane successor`,
          );
        } else if (members.some((m) => prFiltered.get(m) === false)) {
          shape.always++;
          // Spec 0287 R28, R37 (SPECS-gate v1-F3 of issue #2476): a lane head with an always-selected member has one
          // form, no `if:` at all.
          assert.equal(job.if, undefined, `${g}/${key} has an always-selected member`);
        } else {
          shape.heads++;
          assert.equal(
            job.if,
            `\${{ ${selectionPredicate(members)} }}`,
            `${g}/${key} is a lane head`,
          );
        }
      }
    }
    for (const [name, n] of Object.entries(shape))
      assert.ok(
        n > 0,
        `the tree has at least one job of kind ${name}, so that branch is not vacuous`,
      );
  });

  // Spec 0287 R37 (issue #2476): governance / checks is the lane head whose members have no `paths:`; it carries no
  // `if:` (SPECS-gate v1-F3), so it runs whenever the governance caller runs.
  it("an always-selected member of a lane head leaves the job with no predicate and it always runs", () => {
    const head = must(governanceJobs, "checks");
    const members = membersOf("checks", head);
    assert.ok(members.some((m) => prFiltered.get(m) === false));
    assert.equal(head.if, undefined);
    assert.equal(evalJobIf(head.if, ctx(PR, ",not-a-member,")), true);
  });

  it("ratchet and lint-typescript read pr-scope only, and windows and the gate jobs do not read the gate output", () => {
    const build = load("build.yml").jobs;
    // Spec 0287 R28 (issue #2475): the required contexts are selected from pr-scope, never from the gate output.
    for (const k of ["ratchet", "lint-typescript"]) {
      assert.deepEqual(must(build, k).needs, ["pr-scope"], k);
      assert.match(
        must(build, k).if ?? "",
        new RegExp(`contains\\(needs\\.pr-scope\\.outputs\\.selected, ',${k},'\\)`),
      );
      assert.ok(!/needs\.gate/.test(must(build, k).if ?? ""), k);
    }
    assert.ok(!/selected|paths-plan/.test(must(build, "windows").if ?? ""));
    for (const [k, job] of Object.entries(load("_ci-gate.yml").jobs))
      assert.ok(!/inputs\.selected|paths-plan/.test(job.if ?? ""), `gate/${k}`);
    assert.equal(must(load("_ci-gate.yml").jobs, "paths-plan").if, undefined);
  });

  it("the four later-stage callers pass selected from the gate output, the delta callers except on a reused ready run; windows passes it from pr-scope (spec 0287 R28, spec 0329 R39)", () => {
    const build = load("build.yml").jobs;
    const passing = Object.entries(build)
      .filter(([, j]) => j.with !== undefined && "selected" in j.with)
      .map(([k]) => k)
      .sort();
    assert.deepEqual(passing, [...CALLEES, "windows"].sort());
    for (const g of CALLEES) assert.equal(must(build, g).with?.["selected"], passedSelected(g), g);
    assert.equal(
      must(build, "windows").with?.["selected"],
      "${{ needs.pr-scope.outputs.selected }}",
      "windows",
    );
    assert.deepEqual(Object.keys(must(build, "windows").with ?? {}).sort(), ["selected", "tier"]);
  });

  it("paths-plan is continue-on-error, so a failed plan does not skip the later-stage callers", () => {
    assert.equal(must(load("_ci-gate.yml").jobs, "paths-plan")["continue-on-error"], true);
  });

  // Spec 0287 R28 (issue #2475): pr-scope publishes `selected` from its plan step; a failed plan leaves it empty, which
  // every consumer reads as all (fail open), so the step is continue-on-error and runs on a pull request only.
  it("pr-scope publishes selected from a plan step that is continue-on-error and runs on a pull request only", () => {
    const scope = must(load("build.yml").jobs, "pr-scope");
    assert.equal(scope.outputs?.["selected"], "${{ steps.plan.outputs.selected }}");
    const plan = (scope.steps ?? []).find((s) => s.id === "plan");
    assert.ok(plan, "a plan step");
    assert.equal(plan.if, "github.event_name == 'pull_request'");
    assert.equal(plan["continue-on-error"], true);
    assert.match(String(plan.run), /scripts\/ci-paths-gate\.ts --all --json$/);
  });
});
