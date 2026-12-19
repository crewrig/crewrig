// proposal.ts — the "after" model of PLAN v2 of issue #2466, loaded by replay.ts --variant after|target, critpath.ts and
// safety.ts. PROPOSAL_STAGE (env) selects how much of the plan is applied, cumulatively:
//   1 = slice 1: docs/** and **/*.md narrowed to the files read (reads audit, appendix A3)
//   2 = + slice 2: pull-request paths for the unconditional capabilities (appendix A2), Windows heads included
//   3 = + slice 3: the gate stage is paths-plan alone; the cheap always-needed checks are one governance job
//       `governance / checks`; ratchet and lint-typescript filtered (owner decision O3)   [default]
//   4 = + paths-plan folded into pr-scope (one orchestration job fewer)
// The model writes the stage predicate with inputs.selected (the evaluator's context). Moved capabilities keep their
// path decision; the p50 of a job that loses members is not re-measured (stated in the plan). `governance / checks`
// costs the sum of its members' measured steps (checks-cost.ts).
import fs from "node:fs";
import { dump, load } from "js-yaml";
import { durations, R } from "./lib.ts";

const STAGE = Number(process.env.PROPOSAL_STAGE ?? "3");
// Where ci-budget runs at stage 3 (BUDGET_PLACEMENT, env; v2-F1):
//   gate-job   [default, the v3 baseline] its own classic job of the gate stage, `gate / ci-budget` (spec 0147 R42,
//              ADR-0030 decision 11 as written);
//   paths-plan a step of the gate-stage paths-plan job (evaluated and rejected: paths-plan is continue-on-error and
//              carries no ci-job, spec 0287 R28, so a budget failure would no longer fail the run);
//   checks     a member of governance / checks (v2; needs owner decision O8, an amendment of R42 and decision 11).
export const BUDGET = process.env.BUDGET_PLACEMENT ?? "gate-job";

// ---- point 3: docs/** replaced by the files the closure reads (proof in the plan, reads-audit.ts) -----------------
const CLI = ["docs/cli-matrix.md", "docs/cli-matrix/**"];
const USAGE = [
  "docs/usage-storage.md",
  "docs/usage-attribution.md",
  "docs/usage-organization.md",
  "docs/usage-pricing.md",
];
const LAUNCHER = [...CLI, ...USAGE, "docs/agent-shell-environment.md"];
const GOV = [
  "docs/adoption-guide.md",
  "docs/spec-format.md",
  "docs/plan-format.md",
  "docs/agent-team-protocol.md",
  "docs/agent-team-protocol/**",
  "docs/logbook-issues.md",
  "docs/reviewer-seat.md",
  "docs/ticket-ownership.md",
  "docs/host-safety-check.md",
  "docs/adr/0018-forge-assignment-ownership.md",
  "docs/retroactive-loop.md",
  "docs/authoring.md",
  ...CLI,
];
export const DOCS_READS: Record<string, string[] | "keep"> = {
  "docs-index": "keep", // class S: scripts/lib/docs-index/walk.ts:38 walks docs/
  "markdown-links": [], // fixture suite: check-markdown-links-shared-references.test.ts:37 builds its own docs/
  "ci-pre-push-replay": ["docs/what-is-crewrig.md"],
  "golden-regen-setup": [],
  "golden-regen-skills": [],
  "golden-regen-base": [],
  e2e: CLI,
  "build-components-ts": CLI,
  "extension-builders-ts": [],
  "crewrig-launcher-ts": LAUNCHER,
  "crewrig-launcher-ts-b": LAUNCHER,
  "skill-scripts-ts": ["docs/skill-authoring-standard.md"], // callers-sweep moved to repository-scan (slice 3)
  "governance-checks-ts": GOV,
  "windows-crewrig-author": [],
  "windows-crewrig-launcher": LAUNCHER,
  "windows-crewrig-launcher-b": LAUNCHER,
  "windows-crewrig-launcher-c": LAUNCHER,
  "windows-build-components": CLI,
};
const DROP_MD = new Set(["**/*.md", "README.md", "AGENTS.md"]); // markdown-links only
// Other broad reads with a measured narrowing (slice 1): [capability, glob dropped, files read]
export const OTHER_NARROW: [string, string, string[]][] = [
  ["ci-pre-push-replay", "specs/**", ["specs/0279-pre-push-guard.md"]], // ci-pre-push-replay.test.ts:62
  ["skill-scripts-ts", "README.md", []], // skill-scripts-developer-pre-handoff.test.ts:85 writes a fixture README
];

// ---- point 2: pull-request paths for the unconditional capabilities ------------------------------------------------
const CODE = [
  "scripts/**",
  "hooks/**",
  "artifacts/**/scripts/**",
  "extensions/**",
  "package.json",
  "package-lock.json",
];
const WIN = [
  ...CODE,
  "extension-skeleton/**",
  "Taskfile.yml",
  "taskfiles/**",
  ".github/workflows/_ci-windows.yml",
  ".github/actions/**",
  "ci/capabilities/windows-*.yml",
  "config/**",
  "model-mappings/**",
  "templates/**",
  "artifacts/**",
];
const CI_DEF = [
  ".github/workflows/**",
  ".github/actions/**",
  ".gitlab-ci.yml",
  "ci/**",
  "Taskfile.yml",
  "taskfiles/**",
];
export const NEW_PATHS: Record<string, string[] | "always"> = {
  build: [
    "extensions/**",
    "extension-skeleton/**",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
  ],
  "org-workspaces": [
    "package.json",
    "package-lock.json",
    "extensions/**/package.json",
    "scripts/check-org-workspaces.ts",
  ],
  "repository-scan": "always", // verdict depends on every tracked file (spec 0251 R4)
  "lint-markdown": "always", // spec 0147 coverage argument (R10, case 3) lists it in the always-run set; moves to node@24 to join governance / checks
  "lint-specs": "always", // verdict depends on the branch name and the base status of the spec it implements (spec 0109 R2): failed 3x on PR #1960, which changed no spec
  "ci-budget": "always", // spec 0147 R42, ADR-0030 decision 11: the budget guard must not skip itself (v1-F1)
  "check-agents-size": "always",
  "check-comment-size": "always",
  "check-rules-size": "always", // 1 s each: a gate costs as much
  "check-setup-file-size": ["scripts/**"],
  "pr-scope": "always",
  "ci-result": "always",
  "push-dedupe": "always",
  "paths-plan": "always",
  ratchet: [
    "**/*.sh",
    "**/*.js",
    "**/*.mjs",
    "**/*.cjs",
    "**/*.py",
    "scripts/**",
    "hooks/**",
    "artifacts/**/scripts/**",
    ".githooks/**",
    "docker/**",
    "extensions/**",
    "extension-skeleton/**",
    "templates/**",
    "ci/shell-allowlist.txt",
    "ci/js-*.txt",
  ],
  "lint-typescript": [
    "**/*.ts",
    "**/*.mts",
    "**/*.cts",
    "**/*.js",
    "**/*.mjs",
    "**/*.cjs",
    "tsconfig.json",
    "package.json",
    "package-lock.json",
    ".oxlintrc.json",
    ".oxfmtrc.json",
    "ci/js-exceptions.txt",
    "taskfiles/lint.yml",
  ],
  "changeset-coverage-test": "always", // spec 0147 R28 coverage-tools guard, R23 (v1-F1); own job: needs yq (0049 R33)
  "path-ownership": "always", // verdict depends on the set of tracked files: any added file (spec 0147 R11)
  "host-safety": [...CODE, "ci/host-safety-allowlist.txt"],
  "node-floor-guard": ["scripts/lib/node-floor-guard.js", "package.json"],
  "gitlab-ci-check": [...CI_DEF, "scripts/build-ci.ts", "scripts/lib/**"],
  "check-ci-parity": [
    ...CI_DEF,
    "scripts/check-ci-parity.ts",
    "scripts/build-ci.ts",
    "scripts/lib/**",
  ],
  "check-skill-versions": [
    "artifacts/**",
    ".claude/**",
    ".gemini/**",
    ".agents/**",
    ".github/skills/**",
    ".github/agents/**",
    "scripts/check-skill-versions.ts",
    "scripts/lib/governance/**",
  ],
  "check-spec-id-reserved": ["specs/**", "scripts/check-spec-id-reserved.ts"],
  "check-feedback-routing": [
    "artifacts/**",
    "extensions/**",
    "scripts/check-feedback-routing.ts",
    "scripts/lib/**",
  ],
  "test-harness-curate": [
    "artifacts/library/skills/harness-curator/**",
    "scripts/tests/harness-curator-*",
    "scripts/tests/lib/**",
  ],
  "crewrig-launcher-floor": [
    "scripts/tests/crewrig-launcher-floor.test.ts",
    "templates/org-repo/**",
    "scripts/crewrig-cli.ts",
    "scripts/lib/crewrig-cli/**",
  ],
  "runtime-foundations": [
    "scripts/lib/**",
    "scripts/tests/**",
    "package.json",
    "package-lock.json",
  ],
  "skill-evals-attestation": [
    "artifacts/**",
    "scripts/skill-evals-attestation.ts",
    "scripts/lib/skill-evals/**",
  ],
};
for (const id of [
  "build-components-ts",
  "extension-builders-ts",
  "usage-capture",
  "worktree-guard",
  "mempalace-transcript",
  "crewrig-module-type",
  "install-ts",
])
  NEW_PATHS[`${id}-node-24-0`] = CODE;

interface Trigger {
  on?: string;
  paths?: string[];
}
interface Cap {
  id: string;
  group?: string;
  paths?: string[];
  trigger?: Trigger[];
}
interface Step {
  uses?: string;
  with?: Record<string, string>;
}
interface Job {
  needs?: string | string[];
  if?: string;
  steps?: Step[];
  [k: string]: unknown;
}
interface Workflow {
  jobs: Record<string, Job>;
}

export function transformReference(text: string): string {
  const doc = load(text) as { capabilities: Cap[] };
  for (const c of doc.capabilities) {
    const pr = (c.trigger ?? []).find((t) => t.on === "pull-request");
    if (pr === undefined) continue;
    const own = pr.paths !== undefined;
    let paths: string[] | undefined = own ? pr.paths : c.paths;
    // slice 1
    const dr = DOCS_READS[c.id];
    if (paths !== undefined && dr !== undefined && dr !== "keep") {
      paths = paths.filter(
        (g) => g !== "docs/**" && !(c.id === "markdown-links" && DROP_MD.has(g)),
      );
      paths = [...new Set([...paths, ...dr])];
    }
    for (const [id, drop, add] of OTHER_NARROW)
      if (paths !== undefined && id === c.id && paths.includes(drop))
        paths = [...new Set([...paths.filter((g) => g !== drop), ...add])];
    // slice 2
    if (STAGE >= 2 && (paths === undefined || paths.length === 0)) {
      const np = NEW_PATHS[c.id] ?? (c.group === "windows" ? WIN : undefined);
      const o3 = c.id === "ratchet" || c.id === "lint-typescript";
      if (np !== undefined && np !== "always" && !(STAGE < 3 && o3)) paths = np;
    }
    if (paths !== undefined) {
      if (own) pr.paths = paths;
      else c.paths = paths;
    }
  }
  return dump(doc, { lineWidth: -1 });
}

// ---- workflow transform (slices 2 and 3) ---------------------------------------------------------------------------
const S = (members: string[]): string =>
  [
    "github.event_name != 'pull_request'",
    "inputs.selected == ''",
    "inputs.selected == 'all'",
    ...members.map((m) => `contains(inputs.selected, ',${m},')`),
  ].join(" || ");
const isRun = (s: Step): boolean => (s.uses ?? "").includes("ci-job") && s.with?.mode !== "setup";
const membersOf = (key: string, job: Job): string[] => {
  const ids = (job.steps ?? []).filter(isRun).map((s) => s.with?.id ?? "");
  return ids.length > 0 ? ids : [key];
};
const needsOf = (j: Job): string[] =>
  Array.isArray(j.needs) ? j.needs : j.needs !== undefined ? [j.needs] : [];
// The capabilities with no pull-request paths: always in `selected`. v2 adds ci-budget and changeset-coverage-test
// (spec 0147 R42, R28, R23; ADR-0030 decision 11), lint-markdown (0147 coverage argument) and the 1 s size checks.
const ALWAYS = new Set([
  "repository-scan",
  "path-ownership",
  "lint-specs",
  "ci-budget",
  "lint-markdown",
  "check-agents-size",
  "check-rules-size",
  "check-comment-size",
  "changeset-coverage-test",
  "pr-scope",
  "ci-result",
  "push-dedupe",
  "paths-plan",
]);
// v2: check-spec-id-reserved stays out (pull-request only, and a member step if: must be !cancelled(), 0049 R33);
// ci-budget is in. Every member is unconditional except docs-index, which keeps the ci-job runtime path gate
// (`gate:` default true: ci-paths-gate.ts --capability, the decide() of gate.ts on the same reference and diff as
// paths-plan; check-ci-parity ties `gate:` to `paths:`).
export const MOVE_TO_CHECKS = new Set([
  "repository-scan",
  "path-ownership",
  "lint-specs",
  ...(BUDGET === "checks" ? ["ci-budget"] : []),
  "lint-markdown",
  "docs-index",
  "check-agents-size",
  "check-rules-size",
  "check-comment-size",
]);
// Every capability pulled out of its stage-2 job at stage 3: the checks members plus ci-budget wherever it goes.
const PULLED = new Set([...MOVE_TO_CHECKS, "ci-budget"]);
const unwrap = (s: string): string => s.replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
function gated(job: Job, members: string[]): void {
  if (members.some((m) => ALWAYS.has(m))) return;
  const pred = S(members);
  const old = job.if === undefined ? "" : unwrap(String(job.if));
  if (old === "" || old.includes("inputs.selected"))
    job.if = `\${{ ${job.needs !== undefined ? "!cancelled() && " : ""}(${pred}) }}`;
  else job.if = `\${{ (${old}) && (${pred}) }}`;
}
const gateAll = (jobs: Record<string, Job>): void => {
  for (const [k, j] of Object.entries(jobs)) gated(j, membersOf(k, j));
};
/** Removes the checks members from a job; drops the job and rewires its dependants when nothing is left. */
function pull(jobs: Record<string, Job>, k: string, j: Job): void {
  if (!membersOf(k, j).some((m) => PULLED.has(m))) return;
  const keep = (j.steps ?? []).filter((s) => !(isRun(s) && PULLED.has(s.with?.id ?? "")));
  if (keep.some(isRun) || !membersOf(k, j).every((m) => PULLED.has(m))) {
    j.steps = keep;
    return;
  }
  for (const o of Object.values(jobs)) {
    if (o.needs === undefined) continue;
    const nn = needsOf(o).flatMap((x) => (x === k ? needsOf(j) : [x]));
    if (nn.length > 0) o.needs = nn;
    else delete o.needs;
  }
  delete jobs[k];
}
export function transformWorkflow(rel: string, text: string): string {
  if (STAGE < 2) return text;
  const wf = load(text) as Workflow;
  const jobs = wf.jobs;
  if (rel.endsWith("_ci-windows.yml")) gateAll(jobs);
  else if (STAGE < 3) {
    if (/_ci-(modules|governance|extensions|integration)\.yml$/.test(rel)) gateAll(jobs);
  } else {
    // slice 3: pull the cheap always-needed checks out of their jobs into governance / checks
    if (/_ci-(gate|governance|extensions|modules|integration)\.yml$/.test(rel))
      for (const [k, j] of Object.entries({ ...jobs })) if (k !== "paths-plan") pull(jobs, k, j);
    // G4: the gate stage keeps paths-plan alone. Every other gate job, and the new grouped job `checks`, moves to the
    // governance callee, where it reads `selected` (spec 0287 R3: a job the PLAN measures above 60 s leaves gate;
    // checks is 65 s p50). `checks` is a lane head with no needs; its predicate lists its members and is always true,
    // because its anchors have no paths. Inside it, docs-index keeps the default ci-job runtime gate.
    if (rel.endsWith("_ci-gate.yml")) {
      for (const k of Object.keys(jobs)) if (k !== "paths-plan") delete jobs[k];
      // v3 baseline: ci-budget stays in the gate stage as a classic job of one capability (no anchor needed, R3).
      if (BUDGET === "gate-job")
        jobs["ci-budget"] = {
          "runs-on": "ubuntu-latest",
          steps: [
            { uses: "actions/checkout@v4", with: { "fetch-depth": "0" } },
            {
              uses: "./.github/actions/ci-job",
              with: { id: "ci-budget", install: "omit-dev", gate: "false" },
            },
          ],
        };
    }
    if (rel.endsWith("_ci-governance.yml")) {
      const gate = (load(fs.readFileSync(R(".github/workflows/_ci-gate.yml"), "utf8")) as Workflow)
        .jobs;
      for (const [k, j] of Object.entries(gate)) {
        if (k === "paths-plan" || k in jobs || membersOf(k, j).every((m) => PULLED.has(m)))
          continue;
        j.steps = (j.steps ?? []).filter((st) => !(isRun(st) && PULLED.has(st.with?.id ?? "")));
        delete j.needs;
        jobs[k] = j;
      }
      jobs["checks"] = {
        "runs-on": "ubuntu-latest",
        if: `\${{ ${S([...MOVE_TO_CHECKS])} }}`,
        steps: [...MOVE_TO_CHECKS].map((id): Step => ({
          uses: "./.github/actions/ci-job",
          with: id === "docs-index" ? { mode: "run", id } : { mode: "run", id, gate: "false" },
        })),
      };
    }
    if (/_ci-(modules|governance|extensions|integration)\.yml$/.test(rel)) gateAll(jobs);
    if (rel.endsWith("build.yml")) {
      for (const id of ["ratchet", "lint-typescript"]) jobs[id].if = `\${{ ${S([id])} }}`;
      const ok = (n: string): string =>
        `(needs.${n}.result == 'success' || needs.${n}.result == 'skipped')`;
      for (const k of ["modules", "governance", "extensions", "integration"])
        jobs[k].if =
          `\${{ !cancelled() && needs.gate.result == 'success' && ${ok("ratchet")} && ${ok("lint-typescript")} }}`;
    }
  }
  return dump(wf, { lineWidth: -1 });
}

// governance / checks: the sum of its members' measured step times over the 10 latest green merge_group runs
// (checks-cost.ts on the steps fetched by `fetch.ts steps`): setup 9 (1 + full checkout 3 + ci-job setup 5) +
// repository-scan 2 + path-ownership 7 + lint-specs 14 + lint-markdown 23 + docs-index 6 + three size checks 3 = 64 s
// p50; the sum of the per-step maxima, 83 s, stands for p90 (65 / 84 with ci-budget as a member, BUDGET=checks).
// lint-markdown and docs-index are counted with their own job setup (an upper bound). CHECKS_P90 (env) overrides p90
// for the sensitivity run of critpath.ts.
const withBudget = BUDGET === "checks" ? 1 : 0;
export const extraDurations: Record<string, { p50_s: number; p90_s: number }> = {
  "governance / checks": {
    p50_s: 64 + withBudget,
    p90_s: Number(process.env.CHECKS_P90 ?? String(83 + withBudget)),
  },
};
// gate / ci-budget (BUDGET=gate-job), from the same measured steps of gate / repo-and-specs: setup job 1 (max 2),
// full checkout 3 (5), ci-job setup 5 (12), ci-budget 1 (1) = 10 s p50, 20 s p90.
if (BUDGET === "gate-job") extraDurations["gate / ci-budget"] = { p50_s: 10, p90_s: 20 };
// paths-plan with ci-budget as a step (BUDGET=paths-plan), an estimate: + full history instead of depth 2 (checkout
// max 5 against 3), + the task tool (1 s), + ci-budget (1 s): 13 -> 15 s p50, 19 -> 23 s p90.
if (BUDGET === "paths-plan") extraDurations["gate / paths-plan"] = { p50_s: 15, p90_s: 23 };
// A gate job moved to governance keeps its measured gate p50/p90 (not re-measured after it loses members).
const DUR = durations();
for (const k of [
  "taskfile-tree",
  "taskfile-commands",
  "docs-and-provisioning",
  "repo-and-specs",
  "frontmatter",
  "grep-anti-patterns",
]) {
  const d = DUR[`gate / ${k}`];
  if (d !== undefined) extraDurations[`governance / ${k}`] = d;
}
// Slice 4 folds paths-plan into pr-scope: modelled by dropping the gate / paths-plan job id from the counts.
export const foldedJobs: string[] = STAGE >= 4 ? ["gate / paths-plan"] : [];
