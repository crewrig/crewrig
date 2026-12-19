// target.ts — HAND-SET per-class target job sets of the PLAN of #2466 (appendix A1), for replay.ts --variant target.
// These sets are written by hand from the reads audit, not replayed: slice 1b must replace each by the replay of the
// narrowed reads and record the maxima it measures (v1-F6).
// Every file takes the stage-3 machinery (exact reads and code-edge closure), EXCEPT the classes whose triggers today
// come from broad declared reads (artifacts/**, config/**, taskfiles/**, ci/capabilities/**, .claude/** ...): for those
// the target replaces the closure by a fixed job set, reached once slice 1b narrows those reads. Union over the files.
// v2: changeset-coverage-test is unconditional (spec 0147 R28, R23), so it joins the base set.
import { BUDGET } from "./proposal.ts";

// v3: gate / ci-budget is in the base set under the baseline placement (BUDGET_PLACEMENT=gate-job).
export const BASE = [
  ...(BUDGET === "gate-job" ? ["gate / ci-budget"] : []),
  "pr-scope",
  "gate / paths-plan",
  "governance / checks",
  "governance / changeset-coverage-test",
  "ci-result",
];
export const FIXED: Record<string, string[]> = {
  rules: [
    "modules / modules-units-b",
    "extensions / extensions-checks",
    "governance / check-skill-versions",
  ],
  "skill-agent": [
    "extensions / extensions-checks",
    "governance / check-skill-versions",
    "governance / governance-checks",
    "integration / skill-evals-attestation",
    "integration / golden-regen-skills",
  ],
  "built-output": ["extensions / extensions-checks", "governance / check-skill-versions"],
  "workflow-ci": [
    "governance / repo-and-specs",
    "governance / check-ci-parity",
    "governance / gitlab-ci-check",
    "governance / governance-checks",
    "governance / changeset-coverage-test",
  ],
  "ci-capabilities": [
    "governance / repo-and-specs",
    "governance / taskfile-tree",
    "governance / ci-parity",
    "governance / check-ci-parity",
    "governance / gitlab-ci-check",
    "governance / governance-checks",
  ],
  taskfile: [
    "governance / taskfile-tree",
    "governance / taskfile-commands",
    "governance / check-ci-parity",
    "governance / gitlab-ci-check",
  ],
};
// Files of a fixed class that still take the closure: a skill or agent script is code; AGENTS.md has exact readers.
export const CLOSURE_OVERRIDE = /^artifacts\/.*\/scripts\/|^AGENTS(\.org)?\.md$|^CLAUDE\.md$/;
