// ci-concurrency-lanes.test.ts: the lanes of the Linux and Windows callees and the slots they hold at each stage
// boundary (issue #2321, step 8c; spec 0287 R9, R28, R29, R30, R33). The test reads the committed workflow files with the
// YAML loader of the other suites; its fixtures are copies of those files in mkdtemp directories.
//
// Asserted here: in each callee a job names at most one sibling in `needs`, no job is named by two siblings and no chain
// loops (R29); the lanes of each callee (a lane is a chain, so it is a job with no sibling `needs`); the slots at the
// stage start and at the later boundary are at most CONCURRENCY_CAP (R30); every lane successor starts its condition with
// `!cancelled() &&` (R28); every grouped job of _ci-gate.yml holds a capability without pull-request paths (R3; since issue
// #2476 the file holds no grouped job, so the rule binds only a group that returns there); `governance / checks` heads a
// lane of _ci-governance.yml, its `mode: run` steps are exactly the ten members of R37, and only its docs-index step keeps
// the runtime path gate (R37); the
// caller graph R30 counts on (the later callers need gate and pr-scope, R39 and issue #2492; ratchet and lint-typescript need pr-scope only and still
// count at the stage start; pr-scope and push-dedupe have no `needs`; gate needs push-dedupe; windows needs pr-scope and
// push-dedupe, R34); every capability of the six groups runs in exactly one job (R2), so no
// capability sits in two Linux jobs; the job total of the workflow stays under JOB_CEILING (issue #2321: a future change
// cannot re-inflate the job count unnoticed); the Windows lane layout (R33, issue #2427): the five chains of
// `_ci-windows.yml`, every lane head in the ready set of ADR-0030 decision 1 (the five heads plus windows-service-task,
// which follows windows-history-import), and the queue-only successors neither a lane head nor before a ready-set job;
// the Linux modules lanes (R42, issue #2510): the four chains of `_ci-modules.yml`, and a p90 sum of each lane of at most
// 400 s in `ci/ci-durations.json`; the Linux governance lanes (R43, issue #2517): the four chains of `_ci-governance.yml`
// (the pull-request-only jobs check-skill-versions, grep-anti-patterns and check-spec-id-reserved end a lane), and a p90
// sum of each lane of at most 300 s in `ci/ci-durations.json`.
// Asserted elsewhere, so not repeated here: the head and successor predicates and the pull-request tails
// (ci-paths-plan-condition.test.ts, ci-paths-gate.test.ts), `default: 'all'` on the callee inputs (ci-paths-gate.test.ts),
// and the Windows condition and job shape (ci-windows-condition.test.ts, ci-windows-job-shape.test.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { parse } from "../lib/yq-accessors/index.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");

/** The concurrency cap of the account: the jobs that can run at once (spec 0287 R30). */
const CONCURRENCY_CAP = 20;
/** Standalone-workflow jobs at the stage start: at most 3 (PLAN v2 of issue #2321, comment 7748647650). */
const STANDALONE_T0 = 3;
/** Standalone-workflow jobs at the later boundary: 0, decision D4 of the step 8c lane allocation (issue #2321). */
const STANDALONE_LATER = 0;
/**
 * The lanes each callee holds on the final tree (the step 8c lane allocation). Changing one is an explicit edit. The
 * gate stage holds one lane, paths-plan, since issue #2476 (spec 0287 R1, R37).
 */
const EXPECTED_LANES: Record<string, number> = {
  gate: 1,
  windows: 5,
  modules: 4,
  governance: 4,
  extensions: 2,
  integration: 5,
};
/** The ready set of the Windows callee (ADR-0030 decision 1, spec 0287 R33): the five lane heads and windows-service-task. */
const WINDOWS_READY = [
  "windows-history-import",
  "windows-service-task",
  "windows-services",
  "windows-build",
  "windows-governance",
  "windows-tooling",
];
/** The Windows jobs that only run in the queue tier: successors of a ready-set job (spec 0287 R33). */
const WINDOWS_QUEUE_ONLY = [
  "windows-crewrig-launcher",
  "windows-crewrig-launcher-b",
  "windows-crewrig-launcher-c",
  "windows-crewrig-author",
  "windows-crewrig-extension",
];
/** The Windows lanes, head first (spec 0287 R33). Changing one is an amendment of R33 backed by a new measurement. */
const WINDOWS_CHAINS: string[][] = [
  ["windows-history-import", "windows-service-task", "windows-crewrig-launcher-b"],
  ["windows-services", "windows-crewrig-launcher-c"],
  ["windows-build", "windows-crewrig-extension"],
  ["windows-governance", "windows-crewrig-launcher"],
  ["windows-tooling", "windows-crewrig-author"],
];
/** The lanes of the layout before ticket #2427, kept as a fixture: R33 must report them as deviating. */
const WINDOWS_OLD_CHAINS: string[][] = [
  ["windows-history-import", "windows-service-task", "windows-crewrig-extension"],
  ["windows-services", "windows-crewrig-launcher-c"],
  ["windows-build", "windows-crewrig-author"],
  ["windows-governance", "windows-crewrig-launcher-b"],
  ["windows-tooling", "windows-crewrig-launcher"],
];
/** The Linux lanes of the `modules` callee, head first (spec 0287 R42). Changing one is an amendment of R42 with a new measurement. */
const MODULES_CHAINS: string[][] = [
  ["crewrig-launcher-ts", "model-ci-tooling-ts"],
  ["crewrig-launcher-ts-b", "node-24-0-floor"],
  ["skill-scripts-ts", "modules-units-a"],
  ["modules-units-b", "extension-builders-ts", "build-components-ts", "crewrig-extension-ts"],
];
/** The lanes of `modules` before issue #2510, kept as a fixture: R42 must report them as deviating. */
const MODULES_OLD_CHAINS: string[][] = [
  ["skill-scripts-ts", "crewrig-launcher-ts"],
  ["modules-units-a", "node-24-0-floor", "crewrig-launcher-ts-b"],
  ["modules-units-b", "model-ci-tooling-ts"],
  ["extension-builders-ts", "build-components-ts", "crewrig-extension-ts"],
];
/** The bound on the sum of the p90 durations of the jobs of one `modules` lane (spec 0287 R42, `ci/ci-durations.json`). */
const MODULES_LANE_P90_BOUND = 400;
/** The Linux lanes of the `governance` callee, head first (spec 0287 R43, issue #2517). Changing one is an amendment of R43 with a new measurement. */
const GOVERNANCE_CHAINS: string[][] = [
  [
    "governance-installs",
    "repo-and-specs",
    "governance-yq",
    "check-feedback-routing",
    "check-ci-parity",
    "gitlab-ci-check",
    "crewrig-launcher-floor",
  ],
  [
    "checks",
    "lint-specs-selftest",
    "governance-checks",
    "test-harness-curate",
    "node-floor-guard",
    "check-skill-versions",
  ],
  ["ci-parity", "usage-checks", "host-safety", "changeset-coverage-test", "grep-anti-patterns"],
  [
    "taskfile-tree",
    "repo-checks",
    "frontmatter",
    "taskfile-commands",
    "docs-and-provisioning",
    "check-spec-id-reserved",
  ],
];
/** The lanes of `governance` before issue #2517, kept as a fixture: R43 must report them as deviating. */
const GOVERNANCE_OLD_CHAINS: string[][] = [
  [
    "governance-installs",
    "ci-parity",
    "taskfile-tree",
    "taskfile-commands",
    "check-skill-versions",
  ],
  [
    "checks",
    "governance-checks",
    "lint-specs-selftest",
    "crewrig-launcher-floor",
    "grep-anti-patterns",
  ],
  [
    "usage-checks",
    "host-safety",
    "gitlab-ci-check",
    "check-ci-parity",
    "test-harness-curate",
    "docs-and-provisioning",
    "frontmatter",
  ],
  [
    "repo-checks",
    "governance-yq",
    "changeset-coverage-test",
    "node-floor-guard",
    "check-feedback-routing",
    "repo-and-specs",
    "check-spec-id-reserved",
  ],
];
/** The bound on the sum of the p90 durations of the jobs of one `governance` lane (spec 0287 R43, `ci/ci-durations.json`). */
const GOVERNANCE_LANE_P90_BOUND = 300;

/**
 * The jobs of a full run: 8 gate + 10 modules + 17 governance + 6 extensions + 11 integration + 11 windows + 4 top-level
 * until issue #2476 (its split is the last paragraph). Before `release/1822-distribution` was integrated into `main` (#2402), `main` ran 57; the release branch added four
 * lane successors to that (crewrig-launcher-ts, crewrig-launcher-floor, windows-crewrig-launcher,
 * windows-crewrig-author); none adds a lane, so the slot counts below are unchanged.
 * Spec 0321 step 9 adds two more lane successors, crewrig-extension-ts (modules) and windows-crewrig-extension (windows), so
 * the total is 63; again no lane is added. Ticket #2156 shards the launcher suites to shorten the run: crewrig-launcher-ts-b
 * is a lane member of modules (a lane head since spec 0287 R42), so the total is 64 and no lane is added. It shards the Windows launcher
 * suites in three too: windows-crewrig-launcher-b and windows-crewrig-launcher-c are two more lane successors, so the
 * total is 66; again no lane is added. Their lanes are fixed by spec 0287 R33 (issue #2427), not by this comment.
 * Spec 0287 R34 (issue #2424) adds the top-level job `push-dedupe`: the total is 67, and it takes the last stage-start slot (20).
 * Spec 0287 R37 (issue #2476) moves the seven jobs of the gate stage other than paths-plan to the governance lanes and
 * replaces the classic jobs lint-markdown and docs-index with the grouped job `checks`: 1 gate + 10 modules + 24
 * governance + 5 extensions + 11 integration + 11 windows + 4 top-level = 66. The stage start drops to 13 slots (one gate
 * lane instead of eight), and no later lane is added.
 */
const JOB_CEILING = 66;
/** The ten members of `governance / checks` (spec 0287 R37). */
const CHECKS_MEMBERS = [
  "callers-sweep",
  "repository-scan",
  "path-ownership",
  "lint-specs",
  "ci-budget",
  "lint-markdown",
  "check-agents-size",
  "check-rules-size",
  "check-comment-size",
  "docs-index",
];
/** The one member of `checks` that keeps its `paths:` and its runtime path gate (spec 0287 R37). */
const CHECKS_GATED = "docs-index";
/** The jobs of build.yml that have steps, so that `needs` on any of them would shrink the stage-start count. */
const TOP_LEVEL = ["lint-typescript", "pr-scope", "push-dedupe", "ratchet"];
/** Spec 0287 R32: the aggregate job of build.yml. It needs every other job, starts last and holds no job slot. */
const AGGREGATE = ["ci-result"];
/**
 * The `needs` of each later caller (spec 0287 R4, R21, issue #2475: the required contexts leave the Linux callers).
 * Since issue #2492 (R39) each also needs pr-scope, whose `reuse` output its `if:` reads; pr-scope starts at the stage
 * start, so the edge moves no slot (R30), and it is the only job of the stage start the callers wait for beside gate.
 */
const LATER_NEEDS = ["gate", "pr-scope"];
/** The groups of the capabilities that build.yml and its six callees run (the empty group is standalone workflows). */
const BUILD_GROUPS = new Set([
  "gate",
  "modules",
  "governance",
  "extensions",
  "integration",
  "windows",
]);
/** The callees of the later stage: build.yml starts them once gate has succeeded (spec 0287 R4). */
const LATER = ["modules", "governance", "extensions", "integration"];

interface Step {
  uses?: string;
  with?: { id?: string; mode?: string; gate?: unknown };
}
interface Job {
  needs?: unknown;
  if?: string;
  uses?: string;
  steps?: Step[];
}
type Jobs = Record<string, Job>;
interface Boundary {
  parts: [string, number][];
  total: number;
}
/** The R33 facts of the Windows callee, derived from the `needs` of its jobs. Empty lists on a conforming tree. */
interface WindowsLayout {
  /** Each lane as `head > successor > ...`, sorted. */
  chains: string[];
  /** Lane heads outside the ready set. */
  strayHeads: string[];
  /** Queue-only jobs that are a lane head. */
  queueHeads: string[];
  /** What windows-service-task needs (R33: windows-history-import); undefined when it needs no sibling. */
  serviceTaskAfter: string | undefined;
  /** Ready-set jobs that come after a queue-only job in their chain. */
  readyAfterQueue: string[];
}
interface Analysis {
  /** The lanes of each callee, by callee key (`gate`, `windows`, and the four later callees). */
  lanes: Record<string, number>;
  /** The Windows lane layout (R33). */
  windows: WindowsLayout;
  /** The lanes of _ci-modules.yml, head first and formatted (R42). */
  modulesChains: string[];
  /** The lanes of _ci-modules.yml whose p90 sum breaks MODULES_LANE_P90_BOUND, or has a job without a p90 (R42). */
  modulesOver: string[];
  /** The lanes of _ci-governance.yml, head first and formatted (R43). */
  governanceChains: string[];
  /** The lanes of _ci-governance.yml whose p90 sum breaks GOVERNANCE_LANE_P90_BOUND, or has a job without a p90 (R43). */
  governanceOver: string[];
  /** Every way a callee's `needs` breaks R29. Empty on a conforming tree. */
  defects: string[];
  /** Lane successors whose `if:` does not start with `!cancelled()` (R28). */
  successors: string[];
  /** Grouped jobs of _ci-gate.yml with no capability that lacks pull-request paths (R3). */
  gateGroups: string[];
  /** How many grouped jobs of _ci-gate.yml the R3 rule read, and how many lane successors the R28 rule read. */
  gateGroupCount: number;
  successorCount: number;
  /** Every way `governance / checks` deviates from R37 (lane head, ten members, the gate of each). Empty when it conforms. */
  checks: string[];
  /** Every capability of the six groups that runs in no job, in two jobs, or that the reference does not know (R2). */
  coverage: string[];
  /** Jobs of build.yml (the three top-level ones) and of the six callees: the count JOB_CEILING bounds. */
  jobTotal: number;
  /** The facts R30 counts on: the callers that need gate, and what windows needs. Empty on a conforming tree. */
  stage: string[];
  t0: Boundary;
  later: Boundary;
}

const needsOf = (job: Job): string[] =>
  typeof job.needs === "string"
    ? [job.needs]
    : Array.isArray(job.needs)
      ? job.needs.map(String)
      : [];

/** The callee file a caller job calls, by its key (`modules` for `_ci-modules.yml`); undefined for a non-caller. */
const calleeOf = (job: Job): string | undefined => /\/_ci-([a-z]+)\.yml$/.exec(job.uses ?? "")?.[1];

/** A grouped job (spec 0049 R33) runs `mode: setup` once and then one `mode: run` step per member. */
const isGrouped = (job: Job): boolean =>
  (job.steps ?? []).some((s) => (s.uses ?? "").includes("ci-job") && s.with?.mode === "setup");

/** The capability ids a job runs: the `mode: run` ci-job steps of a grouped job, else its own key (a classic job). */
function memberIds(key: string, job: Job): string[] {
  const ids = (job.steps ?? [])
    .filter((s) => (s.uses ?? "").includes("ci-job") && s.with?.mode !== "setup")
    .map((s) => s.with?.id ?? "");
  return ids.length > 0 ? ids : [key];
}

/** The R29 shape of one callee file: its lane count and every defect of its `needs` graph. */
function laneShape(
  file: string,
  jobs: Jobs,
): {
  lanes: number;
  defects: string[];
  siblings: Map<string, string[]>;
} {
  const defects: string[] = [];
  const siblings = new Map<string, string[]>();
  for (const [key, job] of Object.entries(jobs)) {
    const named = needsOf(job);
    for (const n of named)
      if (!(n in jobs)) defects.push(`${file}: ${key} needs ${n}, which is not a job of this file`);
    const local = named.filter((n) => n in jobs);
    siblings.set(key, local);
    if (local.length > 1)
      defects.push(`${file}: ${key} needs ${local.length} siblings (${local.join(", ")}) (R29)`);
  }
  const neededBy = new Map<string, string[]>();
  for (const [key, local] of siblings)
    for (const n of local) neededBy.set(n, [...(neededBy.get(n) ?? []), key]);
  for (const [n, users] of neededBy)
    if (users.length > 1)
      defects.push(`${file}: ${n} is needed by ${users.join(" and ")} (fan-out, R29)`);
  for (const key of Object.keys(jobs)) {
    const seen = new Set<string>();
    let at: string | undefined = key;
    while (at !== undefined) {
      if (seen.has(at)) {
        defects.push(`${file}: the needs of ${key} loop back to ${at} (R29)`);
        break;
      }
      seen.add(at);
      at = siblings.get(at)?.[0];
    }
  }
  const lanes = [...siblings.values()].filter((local) => local.length === 0).length;
  return { lanes, defects, siblings };
}

const formatChains = (chains: string[][]): string[] => chains.map((c) => c.join(" > ")).sort();

/** The lanes of a callee, head first: each job with no sibling `needs` heads a lane followed by the jobs that chain behind it. */
function laneChains(siblings: Map<string, string[]>): string[][] {
  const successor = new Map<string, string>();
  for (const [key, local] of siblings) if (local[0] !== undefined) successor.set(local[0], key);
  const heads = [...siblings].filter(([, local]) => local.length === 0).map(([key]) => key);
  return heads.map((head) => {
    const chain = [head];
    for (
      let at = successor.get(head);
      at !== undefined && !chain.includes(at);
      at = successor.get(at)
    )
      chain.push(at);
    return chain;
  });
}

/** The R33 layout of the Windows callee: its chains (head first, following the sole successor) and what they break. */
function windowsLayout(siblings: Map<string, string[]>): WindowsLayout {
  const chains = laneChains(siblings);
  const heads = [...siblings].filter(([, local]) => local.length === 0).map(([key]) => key);
  const readyAfterQueue = chains.flatMap((chain) => {
    const firstQueue = chain.findIndex((j) => WINDOWS_QUEUE_ONLY.includes(j));
    return firstQueue < 0
      ? []
      : chain.slice(firstQueue + 1).filter((j) => WINDOWS_READY.includes(j));
  });
  return {
    chains: formatChains(chains),
    strayHeads: heads.filter((h) => !WINDOWS_READY.includes(h)),
    queueHeads: heads.filter((h) => WINDOWS_QUEUE_ONLY.includes(h)),
    serviceTaskAfter: siblings.get("windows-service-task")?.[0],
    readyAfterQueue,
  };
}

const formatBoundary = (b: Boundary): string =>
  `${b.parts.map(([name, n]) => `${name} ${n}`).join(" + ")} = ${b.total} (cap ${CONCURRENCY_CAP})`;

const boundary = (parts: [string, number][]): Boundary => ({
  parts,
  total: parts.reduce((sum, [, n]) => sum + n, 0),
});

/** Every fact the lanes rules check, read from the workflow files and the reference under `root`. */
function analyse(root: string): Analysis {
  const read = (file: string): Jobs => {
    const doc = yaml.load(fs.readFileSync(path.join(root, ".github", "workflows", file), "utf8"));
    return ((doc as { jobs?: Jobs } | null)?.jobs ?? {}) as Jobs;
  };
  const build = read("build.yml");
  const callees: Record<string, Jobs> = { gate: read("_ci-gate.yml") };
  for (const k of [...LATER, "windows"]) callees[k] = read(`_ci-${k}.yml`);

  const shapes = Object.fromEntries(
    Object.entries(callees).map(([k, jobs]) => [k, laneShape(`_ci-${k}.yml`, jobs)]),
  );
  const lanes = Object.fromEntries(Object.entries(shapes).map(([k, s]) => [k, s.lanes]));
  const defects = Object.values(shapes).flatMap((s) => s.defects);

  const windowsShape = windowsLayout(shapes["windows"]?.siblings ?? new Map());

  // R42 (issue #2510): the lanes of _ci-modules.yml, and the p90 sum of each lane from the durations file of the tree.
  const modulesLanes = laneChains(shapes["modules"]?.siblings ?? new Map());
  const durations = (
    JSON.parse(fs.readFileSync(path.join(root, "ci", "ci-durations.json"), "utf8")) as {
      jobs: Record<string, { p90_s?: number }>;
    }
  ).jobs;
  const overBound = (callee: string, lanes: string[][], rule: string, bound: number): string[] => {
    const over: string[] = [];
    for (const lane of lanes) {
      const label = lane.join(" > ");
      const p90 = lane.map((job) => durations[`${callee} / ${job}`]?.p90_s);
      if (p90.some((s) => s === undefined)) {
        over.push(`${label}: a job of the lane has no p90 in ci/ci-durations.json`);
        continue;
      }
      const sum = p90.reduce<number>((total, s) => total + (s ?? 0), 0);
      if (sum > bound)
        over.push(
          `${label} sums to ${sum} s, over the ${bound} s bound of ${rule} (repack the lanes under ${rule}, or amend the bound of ${rule} with a measurement)`,
        );
    }
    return over;
  };
  const modulesOver = overBound("modules", modulesLanes, "R42", MODULES_LANE_P90_BOUND);
  // R43 (issue #2517): the same for the lanes of _ci-governance.yml.
  const governanceLanes = laneChains(shapes["governance"]?.siblings ?? new Map());
  const governanceOver = overBound("governance", governanceLanes, "R43", GOVERNANCE_LANE_P90_BOUND);

  const successors: string[] = [];
  let successorCount = 0;
  for (const [k, jobs] of Object.entries(callees))
    for (const [key, job] of Object.entries(jobs)) {
      if ((shapes[k]?.siblings.get(key) ?? []).length === 0) continue;
      successorCount++;
      const expr = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(job.if ?? "")?.[1] ?? "";
      const prefixed = /^!cancelled\(\)( && |$)/.test(expr);
      // The selection predicate is one parenthesised group, optionally after the pull-request guard (spec 0287 R28).
      const selects =
        !expr.includes("inputs.selected") ||
        /^!cancelled\(\) && (github\.event_name == 'pull_request' && )?\(/.test(expr);
      if (!prefixed || !selects)
        successors.push(`${k}/${key}: if ${JSON.stringify(job.if ?? null)}`);
    }

  const reference = readCapabilities(parse(readReference(root).text));
  const prPaths = new Map(
    reference.map((c) => [
      c.id,
      (c.triggers.find((t) => t.kind === "pull-request")?.paths.length ?? 0) > 0,
    ]),
  );
  const gateGroups: string[] = [];
  let gateGroupCount = 0;
  for (const [key, job] of Object.entries(callees.gate ?? {})) {
    // A classic job of the gate stage is one capability, not a group (spec 0287 R3 reads "group" as a grouped job).
    if (!isGrouped(job)) continue;
    gateGroupCount++;
    const members = memberIds(key, job);
    if (!members.some((m) => prPaths.get(m) === false))
      gateGroups.push(`${key} (${members.join(", ")})`);
  }

  // R37 (issue #2476): `checks` is a grouped lane head of _ci-governance.yml whose `mode: run` steps are exactly the ten
  // members, the nine without `paths:` with the runtime path gate off (`gate: false`) and docs-index with it on.
  const checks: string[] = [];
  const checksJob = callees.governance?.["checks"];
  if (checksJob === undefined || !isGrouped(checksJob))
    checks.push("_ci-governance.yml has no grouped job checks");
  else {
    if ((shapes["governance"]?.siblings.get("checks") ?? []).length > 0)
      checks.push(`checks needs ${needsOf(checksJob).join(", ")}, so it heads no lane`);
    const runSteps = (checksJob.steps ?? []).filter(
      (s) => (s.uses ?? "").includes("ci-job") && s.with?.mode === "run",
    );
    const ids = runSteps.map((s) => s.with?.id ?? "").sort();
    if (ids.join() !== [...CHECKS_MEMBERS].sort().join())
      checks.push(`checks runs ${ids.join(", ")}, not the ten members of R37`);
    for (const s of runSteps) {
      const off = s.with?.gate === false || s.with?.gate === "false";
      const id = s.with?.id ?? "";
      if (id === CHECKS_GATED && off) checks.push(`checks/${id} turns its runtime path gate off`);
      if (id !== CHECKS_GATED && !off) checks.push(`checks/${id} keeps the runtime path gate on`);
    }
  }

  // R2: each capability of the six groups runs in one job. A grouped job runs its `mode: run` step ids; any other job
  // stands for its own key. A caller job (`uses:`) runs nothing itself.
  const runners = new Map<string, string[]>();
  for (const [file, jobs] of [["build.yml", build], ...Object.entries(callees)] as [string, Jobs][])
    for (const [key, job] of Object.entries(jobs)) {
      if (job.uses !== undefined) continue;
      for (const id of isGrouped(job) ? memberIds(key, job) : [key])
        runners.set(id, [...(runners.get(id) ?? []), `${file}/${key}`]);
    }
  const wanted = new Set(reference.filter((c) => BUILD_GROUPS.has(c.group)).map((c) => c.id));
  const coverage: string[] = [];
  for (const id of wanted) if (!runners.has(id)) coverage.push(`${id} runs in no job`);
  for (const [id, where] of runners) {
    if (!wanted.has(id))
      coverage.push(`${id} (${where.join(", ")}) is no capability of the six groups`);
    if (where.length > 1) coverage.push(`${id} runs in ${where.length} jobs (${where.join(", ")})`);
  }

  const stage: string[] = [];
  const topLevelKeys = Object.entries(build)
    .filter(([, j]) => j.uses === undefined)
    .map(([k]) => k)
    .sort();
  const expectedTop = [...TOP_LEVEL, ...AGGREGATE].sort();
  if (topLevelKeys.join() !== expectedTop.join())
    stage.push(
      `the top-level jobs of build.yml are ${topLevelKeys.join(", ")}, not ${expectedTop.join(", ")}`,
    );
  const aggregateNeeds = [...needsOf(build["ci-result"] ?? {})].sort().join();
  const otherJobs = Object.keys(build)
    .filter((k) => !AGGREGATE.includes(k))
    .sort()
    .join();
  if (aggregateNeeds !== otherJobs) stage.push("ci-result must need every other job of build.yml");
  // Spec 0287 R4: pr-scope and push-dedupe start at the stage start; ratchet and lint-typescript need pr-scope only.
  for (const k of ["pr-scope", "push-dedupe"])
    if (needsOf(build[k] ?? {}).length > 0)
      stage.push(`${k} has a needs, so it is not a stage-start slot`);
  for (const k of ["lint-typescript", "ratchet"]) {
    const n = [...needsOf(build[k] ?? {})].sort().join();
    if (n !== "pr-scope") stage.push(`${k} needs ${n || "nothing"}, not pr-scope (R4)`);
  }
  // Spec 0287 R34: the gate caller needs push-dedupe, and only it.
  if (needsOf(build["gate"] ?? {}).join() !== "push-dedupe")
    stage.push("the gate caller must need push-dedupe only");
  for (const [k, j] of Object.entries(build))
    if (LATER.includes(calleeOf(j) ?? "") && [...needsOf(j)].sort().join() !== LATER_NEEDS.join())
      stage.push(`${k} needs ${needsOf(j).join(", ")}, not ${LATER_NEEDS.join(", ")} (R4)`);
  const laterCallers = Object.entries(build)
    .filter(([k, j]) => !AGGREGATE.includes(k) && needsOf(j).includes("gate"))
    .map(([k, j]) => calleeOf(j) ?? k)
    .sort();
  if (laterCallers.join() !== [...LATER].sort().join())
    stage.push(
      `the callers that need gate are ${laterCallers.join(", ")}, not ${LATER.join(", ")}`,
    );
  const windows = build["windows"];
  if (
    windows === undefined ||
    [...needsOf(windows)].sort().join() !== "pr-scope,push-dedupe" ||
    calleeOf(windows) !== "windows"
  )
    stage.push(
      "the windows caller must call _ci-windows.yml and need only pr-scope and push-dedupe",
    );

  // Stage start: the top-level runner jobs (R30 counts ratchet and lint-typescript here although they start after pr-scope),
  // the gate lanes, the Windows lanes (windows needs only pr-scope and push-dedupe), and the standalone jobs of the plan.
  const topLevel = Object.entries(build).filter(
    ([k, j]) => j.uses === undefined && !AGGREGATE.includes(k),
  );
  const t0 = boundary([
    ["top-level", topLevel.length],
    ["gate lanes", lanes["gate"] ?? 0],
    ["windows lanes", lanes["windows"] ?? 0],
    ["standalone", STANDALONE_T0],
  ]);
  // Later boundary: the four later callees, the Windows lanes (still running), and the standalone jobs of the plan.
  const later = boundary([
    ...LATER.map((k): [string, number] => [`${k} lanes`, lanes[k] ?? 0]),
    ["windows lanes", lanes["windows"] ?? 0],
    ["standalone", STANDALONE_LATER],
  ]);

  const jobTotal =
    Object.values(callees).reduce((sum, jobs) => sum + Object.keys(jobs).length, 0) +
    topLevelKeys.filter((k) => !AGGREGATE.includes(k)).length;
  return {
    lanes,
    windows: windowsShape,
    modulesChains: formatChains(modulesLanes),
    modulesOver,
    governanceChains: formatChains(governanceLanes),
    governanceOver,
    defects,
    successors,
    gateGroups,
    gateGroupCount,
    successorCount,
    checks,
    coverage,
    jobTotal,
    stage,
    t0,
    later,
  };
}

const real = analyse(REPO);
const lanesText = Object.entries(real.lanes)
  .map(([k, n]) => `${k} ${n}`)
  .join(", ");

/**
 * The durations file of a mutant copy, with figures of its own: every job of the two lane callees at 1 s, then the p90s that
 * the test names. The four mutation tests of the bounds below carry their own figures, so they do not read ci/ci-durations.json
 * (the refresh of #2642 moves that file, and the tests stay the same).
 */
function ownDurations(
  p90s: Readonly<Record<string, number>>,
): [file: string, from: RegExp, to: string] {
  const lanes: Record<string, string[][]> = {
    modules: [...MODULES_CHAINS, ...MODULES_OLD_CHAINS],
    governance: [...GOVERNANCE_CHAINS, ...GOVERNANCE_OLD_CHAINS],
  };
  const jobs: Record<string, { p50_s: number; p90_s: number }> = {};
  for (const [callee, chains] of Object.entries(lanes))
    for (const job of chains.flat()) {
      const key = `${callee} / ${job}`;
      jobs[key] = { p50_s: 1, p90_s: p90s[key] ?? 1 };
    }
  for (const key of Object.keys(p90s))
    if (!(key in jobs)) throw new Error(`${key} is not a job of a lane`);
  return [
    "ci/ci-durations.json",
    /^[\s\S]*$/,
    `${JSON.stringify({ method: "own figures of the lane tests (#2641)", jobs }, null, 2)}\n`,
  ];
}

/**
 * Analyse a copy of the tree in which each `from` anchor is replaced by its `to` text. A name starting with `ci/` is a path
 * from the tree root (the durations file); any other name is a workflow file.
 */
function analyseMutant(edits: [file: string, from: string | RegExp, to: string][]): Analysis {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ci-concurrency-lanes-"));
  try {
    fs.cpSync(path.join(REPO, ".github", "workflows"), path.join(root, ".github", "workflows"), {
      recursive: true,
    });
    fs.cpSync(path.join(REPO, "ci"), path.join(root, "ci"), { recursive: true });
    for (const [file, from, to] of edits) {
      const target = file.startsWith("ci/")
        ? path.join(root, file)
        : path.join(root, ".github", "workflows", file);
      const body = fs.readFileSync(target, "utf8");
      const present = typeof from === "string" ? body.includes(from) : from.test(body);
      assert.ok(present, `${file}: the anchor of the mutation is present`);
      fs.writeFileSync(target, body.replace(from, to));
    }
    return analyse(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("lane shape of the real tree (spec 0287 R29)", () => {
  it("in each callee a job names at most one sibling, no job is named by two, and no chain loops", () => {
    assert.deepEqual(real.defects, []);
  });

  it("the stage facts R30 counts on hold: the later callers need gate and pr-scope, gate needs push-dedupe, and windows needs pr-scope and push-dedupe", () => {
    assert.deepEqual(real.stage, []);
  });

  it(`each callee holds the lanes of the step 8c allocation (lanes per callee: ${lanesText})`, () => {
    assert.deepEqual(real.lanes, EXPECTED_LANES);
  });
});

const R33_TEXT = WINDOWS_CHAINS.map((c) => c.join(" > ")).join("; ");

describe("Windows lane layout of the real tree (spec 0287 R33, ADR-0030 decision 1)", () => {
  it("the lanes of _ci-windows.yml are the chains of R33", () => {
    assert.deepEqual(
      real.windows.chains,
      formatChains(WINDOWS_CHAINS),
      `a Windows chain deviates from R33; found: ${real.windows.chains.join("; ")}; expected: ${R33_TEXT}`,
    );
  });

  it("every Windows lane head is in the ready set", () => {
    assert.deepEqual(
      real.windows.strayHeads,
      [],
      `lane heads outside the ready set (${WINDOWS_READY.join(", ")}): ${real.windows.strayHeads.join(", ")}`,
    );
  });

  it("windows-service-task follows windows-history-import", () => {
    assert.equal(
      real.windows.serviceTaskAfter,
      "windows-history-import",
      `windows-service-task needs ${real.windows.serviceTaskAfter ?? "no sibling"}, not windows-history-import (R33)`,
    );
  });

  it("no queue-only job is a lane head and no ready-set job comes after a queue-only job", () => {
    assert.deepEqual(
      real.windows.queueHeads,
      [],
      `queue-only jobs that are a lane head: ${real.windows.queueHeads.join(", ")}`,
    );
    assert.deepEqual(
      real.windows.readyAfterQueue,
      [],
      `ready-set jobs after a queue-only job: ${real.windows.readyAfterQueue.join(", ")}`,
    );
  });
});

const R42_TEXT = MODULES_CHAINS.map((c) => c.join(" > ")).join("; ");

describe("modules lane layout of the real tree (spec 0287 R42, issue #2510)", () => {
  it("the lanes of _ci-modules.yml are the four chains of R42", () => {
    assert.deepEqual(
      real.modulesChains,
      formatChains(MODULES_CHAINS),
      `a modules chain deviates from R42; found: ${real.modulesChains.join("; ")}; expected: ${R42_TEXT}`,
    );
  });

  it(`each modules lane sums to at most ${MODULES_LANE_P90_BOUND} s of p90 (ci/ci-durations.json)`, () => {
    assert.deepEqual(real.modulesOver, [], real.modulesOver.join("; "));
  });
});

const R43_TEXT = GOVERNANCE_CHAINS.map((c) => c.join(" > ")).join("; ");

describe("governance lane layout of the real tree (spec 0287 R43, issue #2517)", () => {
  it("the lanes of _ci-governance.yml are the four chains of R43", () => {
    assert.deepEqual(
      real.governanceChains,
      formatChains(GOVERNANCE_CHAINS),
      `a governance chain deviates from R43; found: ${real.governanceChains.join("; ")}; expected: ${R43_TEXT}`,
    );
  });

  it(`each governance lane sums to at most ${GOVERNANCE_LANE_P90_BOUND} s of p90 (ci/ci-durations.json): ${GOVERNANCE_CHAINS.map((c) => c[0]).join(", ")} lanes sum to 257, 270, 275 and 274 s`, () => {
    assert.deepEqual(real.governanceOver, [], real.governanceOver.join("; "));
  });
});

describe("capability coverage and job total of the real tree (spec 0287 R2, issue #2321)", () => {
  it("every capability of the six groups runs in exactly one job, so none sits in two Linux jobs (R2)", () => {
    assert.deepEqual(real.coverage, []);
  });

  it(`the workflow holds at most ${JOB_CEILING} jobs (${real.jobTotal} now): raise JOB_CEILING only on purpose`, () => {
    assert.ok(real.jobTotal <= JOB_CEILING, `${real.jobTotal} jobs, ceiling ${JOB_CEILING}`);
  });
});

describe("slot count at each stage boundary of the real tree (spec 0287 R30)", () => {
  it(`the slots at the stage start hold at most ${CONCURRENCY_CAP}: ${formatBoundary(real.t0)}`, () => {
    assert.ok(real.t0.total <= CONCURRENCY_CAP, `stage start: ${formatBoundary(real.t0)}`);
  });

  it(`the slots at the later boundary hold at most ${CONCURRENCY_CAP}: ${formatBoundary(real.later)}`, () => {
    assert.ok(real.later.total <= CONCURRENCY_CAP, `later boundary: ${formatBoundary(real.later)}`);
  });
});

describe("successor and gate-group rules of the real tree (spec 0287 R28, R3)", () => {
  it("every lane successor starts its condition with !cancelled() (R28)", () => {
    assert.deepEqual(real.successors, []);
    assert.ok(real.successorCount >= 20, `only ${real.successorCount} lane successors were read`);
  });

  // Since issue #2476 _ci-gate.yml holds no grouped job (spec 0287 R1, R37), so the rule may read none; the mutation
  // below proves it still binds a grouped job that returns to the gate stage.
  it("every grouped job of _ci-gate.yml holds a capability without pull-request paths (R3)", () => {
    assert.deepEqual(real.gateGroups, [], `${real.gateGroupCount} grouped gate jobs were read`);
  });
});

describe("governance / checks of the real tree (spec 0287 R37, R9)", () => {
  it("checks heads a lane of _ci-governance.yml, runs exactly the ten members, and only docs-index keeps the path gate", () => {
    assert.deepEqual(real.checks, []);
  });
});

describe("the rules fail a mutated copy of the tree (mkdtemp fixtures, spec 0287 R9)", () => {
  it("a job with two sibling needs fails R29", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "  component-drift-selftest:\n    needs: extensions-checks\n",
        "  component-drift-selftest:\n    needs: [extensions-checks, docs-index-selftest]\n",
      ],
    ]);
    assert.ok(
      m.defects.some((d) => d.includes("2 siblings")),
      m.defects.join("; "),
    );
  });

  it("two jobs that need the same sibling fail R29 (fan-out)", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "    needs: component-drift-selftest\n",
        "    needs: extensions-checks\n",
      ],
    ]);
    assert.ok(
      m.defects.some((d) => d.includes("fan-out")),
      m.defects.join("; "),
    );
  });

  it("a sibling cycle fails R29", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "  extensions-yq:\n    if:",
        "  extensions-yq:\n    needs: docs-index-selftest\n    if:",
      ],
    ]);
    assert.ok(
      m.defects.some((d) => d.includes("loop back")),
      m.defects.join("; "),
    );
  });

  it("a lane successor without !cancelled() && fails R28", () => {
    const m = analyseMutant([
      [
        "_ci-modules.yml",
        "    needs: crewrig-launcher-ts\n    if: ${{ !cancelled() && (",
        "    needs: crewrig-launcher-ts\n    if: ${{ (",
      ],
    ]);
    assert.ok(
      m.successors.some((s) => s.startsWith("modules/model-ci-tooling-ts")),
      m.successors.join("; "),
    );
  });

  it("the Windows successor without !cancelled() fails R28", () => {
    const m = analyseMutant([
      [
        "_ci-windows.yml",
        "    needs: windows-history-import\n    if: ${{ !cancelled() && (",
        "    needs: windows-history-import\n    if: ${{ success() && (",
      ],
    ]);
    assert.ok(
      m.successors.some((s) => s.startsWith("windows/windows-service-task")),
      m.successors.join("; "),
    );
  });

  it("one head more on the later boundary (21 slots) fails R30", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "        uses: ./.github/actions/cancel-on-failure\n",
        "        uses: ./.github/actions/cancel-on-failure\n\n  fixture-head:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo fixture\n",
      ],
    ]);
    assert.ok(m.later.total > CONCURRENCY_CAP, formatBoundary(m.later));
  });

  // Issue #2476: the stage start holds 13 slots (one gate lane), so the fixture adds the 8 gate lanes that reach 21.
  it("the gate lanes that take the stage start to 21 slots fail R30", () => {
    const heads = Array.from(
      { length: CONCURRENCY_CAP + 1 - real.t0.total },
      (_, i) => `  fixture-${i}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ${i}\n`,
    ).join("");
    const m = analyseMutant([["_ci-gate.yml", "  paths-plan:\n", `${heads}  paths-plan:\n`]]);
    assert.equal(m.t0.total, CONCURRENCY_CAP + 1, formatBoundary(m.t0));
  });

  it("the stage start of the real tree holds 13 slots: push-dedupe and one gate lane (spec 0287 R30, R34, R37)", () => {
    assert.equal(real.t0.total, 13, formatBoundary(real.t0));
  });

  it("a push-dedupe with a needs frees a stage-start slot and fails the stage facts", () => {
    const m = analyseMutant([
      [
        "build.yml",
        "  push-dedupe:\n    runs-on: ubuntu-latest\n",
        "  push-dedupe:\n    needs: pr-scope\n    runs-on: ubuntu-latest\n",
      ],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("push-dedupe has a needs")),
      m.stage.join("; "),
    );
  });

  it("a gate caller that drops push-dedupe from its needs fails the stage facts (R34)", () => {
    const m = analyseMutant([["build.yml", "    needs: [push-dedupe]\n", ""]]);
    assert.ok(
      m.stage.some((s) => s.startsWith("the gate caller must need push-dedupe")),
      m.stage.join("; "),
    );
  });

  it("a windows caller that drops push-dedupe from its needs fails the stage facts (R34)", () => {
    const m = analyseMutant([
      ["build.yml", "    needs: [pr-scope, push-dedupe]\n", "    needs: [pr-scope]\n"],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("the windows caller must call")),
      m.stage.join("; "),
    );
  });

  it("a later caller that takes a required context into its needs fails the stage facts (R4, issue #2475)", () => {
    const m = analyseMutant([
      [
        "build.yml",
        "  modules:\n    needs: [gate, pr-scope]",
        "  modules:\n    needs: [gate, pr-scope, ratchet]",
      ],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("modules needs")),
      m.stage.join("; "),
    );
  });

  it("a later caller that loses its needs on pr-scope fails the stage facts (R39, issue #2492)", () => {
    const m = analyseMutant([
      ["build.yml", "  modules:\n    needs: [gate, pr-scope]", "  modules:\n    needs: [gate]"],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("modules needs")),
      m.stage.join("; "),
    );
  });

  it("ci-result that drops a job from its needs fails the stage facts (R32)", () => {
    const m = analyseMutant([
      [
        "build.yml",
        "needs: [gate, ratchet, lint-typescript, pr-scope, push-dedupe, modules, governance, extensions, integration, windows]",
        "needs: [gate, ratchet, lint-typescript, pr-scope, push-dedupe, modules, governance, extensions, integration]",
      ],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("ci-result must need")),
      m.stage.join("; "),
    );
  });

  it("ci-result holds no job slot: the job total excludes it (R32)", () => {
    const m = analyseMutant([["build.yml", "  ci-result:\n", "  ci-result-copy:\n"]]);
    assert.equal(m.jobTotal, real.jobTotal + 1, "a renamed aggregate counts as an ordinary job");
  });

  it("a needs on ratchet beyond pr-scope fails the stage facts (R4, issue #2475)", () => {
    const m = analyseMutant([
      [
        "build.yml",
        "  ratchet:\n    needs: [pr-scope]\n",
        "  ratchet:\n    needs: [pr-scope, push-dedupe]\n",
      ],
    ]);
    assert.ok(
      m.stage.some((s) => s.startsWith("ratchet needs")),
      m.stage.join("; "),
    );
  });

  it("a member step removed from a grouped job fails R2 (the capability runs in no job)", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "      - name: extension-manifest\n        id: extension-manifest\n        if: ${{ !cancelled() }}\n        uses: ./.github/actions/ci-job\n        with: {mode: run, id: extension-manifest, install: none}\n",
        "",
      ],
    ]);
    assert.ok(m.coverage.includes("extension-manifest runs in no job"), m.coverage.join("; "));
  });

  it("a capability run by two jobs fails R2", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "  build:\n    needs: component-drift-selftest\n",
        "  docs-index-copy:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ./.github/actions/ci-job\n        with: {mode: setup}\n      - name: docs-index\n        uses: ./.github/actions/ci-job\n        with: {mode: run, id: docs-index}\n  build:\n    needs: component-drift-selftest\n",
      ],
    ]);
    assert.ok(
      m.coverage.some((c) => c.startsWith("docs-index runs in 2 jobs")),
      m.coverage.join("; "),
    );
  });

  it("one job more than the ceiling fails the job total", () => {
    const m = analyseMutant([
      [
        "_ci-extensions.yml",
        "        if: failure()\n\n  # Lane E1 tail.",
        "        if: failure()\n\n  fixture-successor:\n    needs: extensions-yq\n    if: ${{ !cancelled() }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo fixture\n\n  # Lane E1 tail.",
      ],
    ]);
    assert.ok(m.jobTotal > JOB_CEILING, `${m.jobTotal} jobs, ceiling ${JOB_CEILING}`);
  });

  /** Edits that give each job of `file` the `needs` of `chains` (a job with no predecessor gets none), whatever it has now. */
  const rewireLanes = (file: string, chains: string[][]): [string, RegExp, string][] =>
    chains.flatMap((chain) =>
      chain.map((job, i): [string, RegExp, string] => [
        file,
        new RegExp(`^  ${job}:\\n(?:    needs: [^\\n]*\\n)?`, "m"),
        `  ${job}:\n${i > 0 ? `    needs: ${chain[i - 1]}\n` : ""}`,
      ]),
    );
  const rewireWindows = (chains: string[][]): [string, RegExp, string][] =>
    rewireLanes("_ci-windows.yml", chains);

  it("the rewiring helper rebuilds the R33 layout: no R29 defect and no R33 deviation (control)", () => {
    const m = analyseMutant(rewireWindows(WINDOWS_CHAINS));
    assert.deepEqual(m.defects, []);
    assert.deepEqual(m.windows.chains, formatChains(WINDOWS_CHAINS));
    assert.deepEqual(m.windows.strayHeads, []);
    assert.equal(m.windows.serviceTaskAfter, "windows-history-import");
    assert.deepEqual(m.windows.readyAfterQueue, []);
  });

  it("a launcher shard made a lane head fails R33 whatever the lane count says", () => {
    const m = analyseMutant(
      rewireWindows([
        ["windows-history-import", "windows-service-task", "windows-crewrig-launcher-b"],
        ["windows-crewrig-launcher-c"],
        ["windows-services"],
        ["windows-build", "windows-crewrig-extension"],
        ["windows-governance", "windows-crewrig-launcher"],
        ["windows-tooling", "windows-crewrig-author"],
      ]),
    );
    assert.deepEqual(m.defects, [], "the mutation keeps R29 valid");
    assert.deepEqual(m.windows.queueHeads, ["windows-crewrig-launcher-c"]);
    assert.deepEqual(m.windows.strayHeads, ["windows-crewrig-launcher-c"]);
    assert.notDeepEqual(
      m.windows.chains,
      formatChains(WINDOWS_CHAINS),
      m.windows.chains.join("; "),
    );
  });

  it("windows-service-task moved to another lane fails R33 and keeps R29", () => {
    const m = analyseMutant(
      rewireWindows([
        ["windows-history-import", "windows-crewrig-launcher-b"],
        ["windows-services", "windows-crewrig-launcher-c"],
        ["windows-build", "windows-service-task", "windows-crewrig-extension"],
        ["windows-governance", "windows-crewrig-launcher"],
        ["windows-tooling", "windows-crewrig-author"],
      ]),
    );
    assert.deepEqual(m.defects, [], "the mutation keeps R29 valid");
    assert.equal(m.windows.serviceTaskAfter, "windows-build");
    assert.deepEqual(m.windows.strayHeads, []);
    assert.deepEqual(m.windows.queueHeads, []);
    assert.notDeepEqual(
      m.windows.chains,
      formatChains(WINDOWS_CHAINS),
      m.windows.chains.join("; "),
    );
  });

  it("a ready-set job chained after a queue-only job fails R33", () => {
    const m = analyseMutant(
      rewireWindows([
        ["windows-history-import", "windows-service-task"],
        ["windows-services", "windows-crewrig-launcher-c"],
        ["windows-build", "windows-crewrig-extension"],
        ["windows-crewrig-launcher", "windows-governance", "windows-crewrig-launcher-b"],
        ["windows-tooling", "windows-crewrig-author"],
      ]),
    );
    assert.deepEqual(m.defects, [], "the mutation keeps R29 valid");
    assert.deepEqual(m.windows.readyAfterQueue, ["windows-governance"]);
    assert.deepEqual(m.windows.queueHeads, ["windows-crewrig-launcher"]);
  });

  it("the chains before ticket #2427 are reported as deviating from R33 (and nothing else)", () => {
    const m = analyseMutant(rewireWindows(WINDOWS_OLD_CHAINS));
    assert.deepEqual(m.defects, [], "the old layout is valid under R29");
    assert.deepEqual(m.windows.chains, formatChains(WINDOWS_OLD_CHAINS));
    assert.notDeepEqual(
      m.windows.chains,
      formatChains(WINDOWS_CHAINS),
      "the old chains must not equal R33",
    );
    assert.deepEqual(m.windows.strayHeads, []);
    assert.equal(m.windows.serviceTaskAfter, "windows-history-import");
  });

  it("the lanes of modules before issue #2510 are reported as deviating from R42 (and nothing else)", () => {
    const m = analyseMutant([
      ...rewireLanes("_ci-modules.yml", MODULES_OLD_CHAINS),
      ownDurations({
        "modules / skill-scripts-ts": 75,
        "modules / crewrig-launcher-ts": 420,
        "modules / modules-units-a": 30,
        "modules / node-24-0-floor": 30,
        "modules / crewrig-launcher-ts-b": 487,
      }),
    ]);
    assert.deepEqual(m.defects, [], "the old layout is valid under R29");
    assert.deepEqual(m.modulesChains, formatChains(MODULES_OLD_CHAINS));
    assert.notDeepEqual(m.modulesChains, formatChains(MODULES_CHAINS), m.modulesChains.join("; "));
    // The two lanes of the fixture sum to 495 s and 547 s of p90, both over the bound of R42.
    for (const lane of [
      "skill-scripts-ts > crewrig-launcher-ts sums to 495 s",
      "modules-units-a > node-24-0-floor > crewrig-launcher-ts-b sums to 547 s",
    ])
      assert.ok(
        m.modulesOver.some((s) => s.startsWith(lane)),
        `${lane}; found: ${m.modulesOver.join("; ")}`,
      );
  });

  it("a modules lane whose p90 sum exceeds 400 s fails R42, and the message names the lane, its sum and the remedies", () => {
    const m = analyseMutant([
      ownDurations({ "modules / crewrig-launcher-ts": 297, "modules / model-ci-tooling-ts": 110 }),
    ]);
    assert.deepEqual(m.modulesChains, formatChains(MODULES_CHAINS), "the chains are unchanged");
    assert.ok(
      m.modulesOver.some(
        (s) =>
          s.includes("crewrig-launcher-ts > model-ci-tooling-ts sums to 407 s") &&
          s.includes("repack the lanes under R42") &&
          s.includes("amend the bound of R42"),
      ),
      m.modulesOver.join("; "),
    );
    assert.equal(m.modulesOver.length, 1, m.modulesOver.join("; "));
  });

  it("the lanes of governance before issue #2517 are reported as deviating from R43 (and nothing else)", () => {
    const m = analyseMutant([
      ...rewireLanes("_ci-governance.yml", GOVERNANCE_OLD_CHAINS),
      ownDurations({
        "governance / governance-installs": 60,
        "governance / ci-parity": 60,
        "governance / taskfile-tree": 60,
        "governance / taskfile-commands": 80,
        "governance / check-skill-versions": 79,
      }),
    ]);
    assert.deepEqual(m.defects, [], "the old layout is valid under R29");
    assert.deepEqual(m.governanceChains, formatChains(GOVERNANCE_OLD_CHAINS));
    assert.notDeepEqual(
      m.governanceChains,
      formatChains(GOVERNANCE_CHAINS),
      m.governanceChains.join("; "),
    );
    // The five jobs of the old G1 lane sum to 339 s of p90 in the fixture, over the bound of R43; the other lanes are at most 5 s.
    const lane =
      "governance-installs > ci-parity > taskfile-tree > taskfile-commands > check-skill-versions sums to 339 s";
    assert.ok(
      m.governanceOver.some((s) => s.startsWith(lane)),
      `${lane}; found: ${m.governanceOver.join("; ")}`,
    );
  });

  it("a governance lane whose p90 sum exceeds 300 s fails R43, and the message names the lane, its sum and the remedies", () => {
    const m = analyseMutant([
      ownDurations({
        "governance / ci-parity": 126,
        "governance / usage-checks": 50,
        "governance / host-safety": 60,
        "governance / changeset-coverage-test": 50,
        "governance / grep-anti-patterns": 18,
      }),
    ]);
    assert.deepEqual(
      m.governanceChains,
      formatChains(GOVERNANCE_CHAINS),
      "the chains are unchanged",
    );
    assert.ok(
      m.governanceOver.some(
        (s) =>
          s.includes(
            "ci-parity > usage-checks > host-safety > changeset-coverage-test > grep-anti-patterns sums to 304 s",
          ) &&
          s.includes("repack the lanes under R43") &&
          s.includes("amend the bound of R43"),
      ),
      m.governanceOver.join("; "),
    );
    assert.equal(m.governanceOver.length, 1, m.governanceOver.join("; "));
  });

  it("a grouped gate job of path-filtered members alone fails R3", () => {
    const m = analyseMutant([
      [
        "_ci-gate.yml",
        "  paths-plan:\n",
        "  fixture-group:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ./.github/actions/ci-job\n        with: {mode: setup}\n      - uses: ./.github/actions/ci-job\n        with: {mode: run, id: grep-anti-patterns, install: none}\n  paths-plan:\n",
      ],
    ]);
    assert.ok(
      m.gateGroups.some((g) => g.startsWith("fixture-group")),
      m.gateGroups.join("; "),
    );
  });

  // Spec 0287 R37 (issue #2476): the four ways governance / checks can drift from its requirement.
  /** A member step of a grouped job as _ci-governance.yml writes it: one flow mapping on one line. */
  const memberStep = (id: string, inputs: string): string =>
    `      - {name: ${id}, id: ${id}, if: "\${{ !cancelled() }}", uses: ./.github/actions/ci-job, with: {mode: run, id: ${id}, ${inputs}}}\n`;
  const SWEEP = memberStep("callers-sweep", "install: omit-dev, gate: false");

  it("a member of R37 removed from checks fails R37", () => {
    const m = analyseMutant([["_ci-governance.yml", SWEEP, ""]]);
    assert.ok(
      m.checks.some((c) => c.startsWith("checks runs") && !c.includes("callers-sweep")),
      m.checks.join("; "),
    );
  });

  it("another capability added to checks fails R37", () => {
    const extra = memberStep("markdown-links", "install: none, gate: false");
    const m = analyseMutant([["_ci-governance.yml", SWEEP, `${SWEEP}${extra}`]]);
    assert.ok(
      m.checks.some((c) => c.startsWith("checks runs") && c.includes("markdown-links")),
      m.checks.join("; "),
    );
  });

  it("the runtime path gate turned off on the docs-index step fails R37", () => {
    const on = "with: {mode: run, id: docs-index, install: omit-dev, cache: true}";
    const m = analyseMutant([
      ["_ci-governance.yml", on, on.replace("cache: true}", "cache: true, gate: false}")],
    ]);
    assert.deepEqual(m.checks, ["checks/docs-index turns its runtime path gate off"]);
  });

  it("checks made a lane successor fails R37", () => {
    const m = analyseMutant([
      [
        "_ci-governance.yml",
        "  checks:\n    runs-on: ubuntu-latest\n",
        "  checks:\n    needs: frontmatter\n    runs-on: ubuntu-latest\n",
      ],
    ]);
    assert.ok(
      m.checks.some((c) => c === "checks needs frontmatter, so it heads no lane"),
      m.checks.join("; "),
    );
  });
});

// Spec 0287 R36 (issue #2423) and R28 (issue #2475): the `tier` operand that skips a job unconditionally belongs to the
// five queue-only Windows successors alone. A lane head and windows-service-task read the tier only inside their
// selection predicate, so at the ready tier they run exactly when they are selected.
describe("the tier operand sits on the five queue-only Windows successors only (spec 0287 R36, R33)", () => {
  const FILE = path.join(REPO, ".github", "workflows", "_ci-windows.yml");
  /** The keys of the jobs whose `if:` skips on the tier with no selection clause, in a `_ci-windows.yml` text, sorted. */
  const tierSkipJobs = (text: string): string[] =>
    Object.entries((yaml.load(text) as { jobs: Jobs }).jobs)
      .filter(([, j]) => {
        const c = String(j.if ?? "");
        return c.includes("inputs.tier") && !c.includes("inputs.selected");
      })
      .map(([k]) => k)
      .sort();
  const text = fs.readFileSync(FILE, "utf8");

  it("the real file: the five successors skip on the tier, and the ready set reads it only with its selection", () => {
    assert.deepEqual(tierSkipJobs(text), [...WINDOWS_QUEUE_ONLY].sort());
    const jobs = (yaml.load(text) as { jobs: Jobs }).jobs;
    for (const k of WINDOWS_READY) {
      const c = String(jobs[k]?.if ?? "");
      assert.ok(!c.includes("inputs.tier") || c.includes("inputs.selected"), k);
    }
  });
  it("a lane head that skips on the tier without its selection is caught", () => {
    const mutated = text.replace(
      /(  windows-services:\n {4}if: \$\{\{ )[^\n]*\}\}/,
      "$1github.event_name != 'pull_request' || inputs.tier != 'ready' }}",
    );
    assert.notEqual(mutated, text);
    assert.deepEqual(tierSkipJobs(mutated), [...WINDOWS_QUEUE_ONLY, "windows-services"].sort());
    assert.notDeepEqual(tierSkipJobs(mutated), [...WINDOWS_QUEUE_ONLY].sort());
  });
  it("windows-service-task given a tier operand without its selection is caught", () => {
    const mutated = text.replace(
      /(  windows-service-task:\n {4}needs: windows-history-import\n {4}if: \$\{\{ )[^\n]*\}\}/,
      "$1!cancelled() && (github.event_name != 'pull_request' || inputs.tier != 'ready') }}",
    );
    assert.notEqual(mutated, text);
    assert.ok(tierSkipJobs(mutated).includes("windows-service-task"));
  });
  it("a successor that lost its tier operand is caught", () => {
    const mutated = text.replace(
      /(windows-crewrig-author:\n {4}needs: windows-tooling\n {4}if: )\$\{\{[^\n]*\}\}/,
      "$1${{ !cancelled() }}",
    );
    assert.notEqual(mutated, text);
    assert.ok(!tierSkipJobs(mutated).includes("windows-crewrig-author"));
  });
  it("the successor conditions keep the !cancelled() prefix of R28 (the lane rule reads them)", () => {
    for (const k of WINDOWS_QUEUE_ONLY)
      assert.ok(
        String((yaml.load(text) as { jobs: Jobs }).jobs[k]?.if).startsWith("${{ !cancelled() && "),
        k,
      );
    assert.deepEqual(real.successors, []);
  });
});
