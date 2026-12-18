// gap-decls.ts — the declarations of the glob gap plan (#2431, PR 1): the thresholds, the reads the audit marks over-declared,
// the inputs of the checks, the own tests of the gap listing, the pattern scans of suites (class S), and the planner version.
// Pure. gap-globs.ts reads them, and a change to any of them changes the fingerprint of every unit (declarationsOf), so the
// record is re-planned (gap-record.ts).

import { digestOf } from "./gap-digest.ts";
import { ROOT_RE } from "./gap-wild.ts";
import { R17_COMPANIONS, R17_NOTE, ROOT_TASKFILE, SHARD_GROUPS } from "./gap-units.ts";

/**
 * The version of the planning rules: gap-classes.ts (the edge rule), gap-collapse.ts (the collapse), gap-globs.ts and
 * gap-unit.ts (the classes and the units), gap-wild.ts (the wildcard classes). Bump it with any change to one of them that
 * changes a plan: the fingerprint of every unit includes it, so the record is re-planned and `--check` turns stale until
 * `--write` records the new decisions. A change that keeps every plan the same needs no bump.
 */
export const PLANNER_VERSION = 1;

/** A capability whose lossless collapse has more lines than this is class B (D2). */
export const A_MAX_LINES = 50;
/** The cover of class B: the fraction of a directory's tracked files that must be covered (D1, O2). */
export const B_FRACTION = 0.75;

/** The reads the audit marks over-declared: class R leaves them out (docs/test-selection.md, Over-declared reads). */
export const OVER_DECLARED: Readonly<Record<string, readonly string[]>> = {
  "golden-regen-base": ["ci/task-pin.json", "ci/yq-pin.json", "ci/capabilities/**"],
  "golden-regen-skills": ["ci/task-pin.json", "ci/yq-pin.json", "ci/capabilities/**"],
};

/**
 * The inputs a governance check reads that its own `paths:` must cover (class H): the glob and why the check reads it.
 * The plan adds each one, and the proof records it; a glob the paths already name is recorded once.
 */
export const CHECK_INPUTS: Readonly<Record<string, readonly { glob: string; why: string }[]>> = {
  "check-test-select": [
    { glob: ROOT_TASKFILE, why: "the entries of each closure come from the Taskfile tree" },
    { glob: "taskfiles/**", why: "the entries of each closure come from the Taskfile tree" },
    { glob: "docs/test-selection.md", why: "the glob gap ledger it checks is on this page" },
    {
      glob: "docs/test-selection/**",
      why: "the glob gap proof and the override list it checks are in this directory",
    },
  ],
};

/**
 * The test files a job lists for the gap listing itself (class T): the PR wires them, and the proof records them so that
 * the paths of the job account for them. The plan lists each one whether or not the paths name it already.
 */
export const OWN_TEST_WIRING: Readonly<Record<string, readonly string[]>> = {
  "ci-parity": [
    "scripts/tests/test-select-gap-classes.test.ts",
    "scripts/tests/test-select-gap-globs.test.ts",
    "scripts/tests/test-select-gap-reads.test.ts",
    "scripts/tests/test-select-gap-run.test.ts",
  ],
};

/** The provenance of a class T path. */
export const T_NOTE =
  "own test of the glob gap listing (#2431), wired into this job by the PR (gap-decls.ts OWN_TEST_WIRING)";

/** The run that showed the gap of class S (the release driver's file-size suite, PR #2452). */
export const S_RUN = "merge_group run 50385136465, PR #2452";

/**
 * The directories and file patterns a suite scans through `git ls-files` by pattern (class S): the suite's covered set is a
 * function of the tracked files, so the job's paths must reach each one. A glob the paths already name literally is skipped.
 * Each entry names the suite that scans the glob; the provenance cites it and the run that showed the gap.
 */
export const PATTERN_SCANS: Readonly<Record<string, readonly { glob: string; suite: string }[]>> = {
  "release-driver-modules-ts": [
    {
      glob: "scripts/lib/monorepo-release/**",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/lib/framework-release/**",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/monorepo-release.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/framework-release-*.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/tests/framework-release-*.test.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/tests/lib/framework-release-*.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/tests/monorepo-release-*.test.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
    {
      glob: "scripts/tests/lib/release-*.ts",
      suite: "scripts/tests/monorepo-release-file-size.test.ts",
    },
  ],
};

/**
 * The tests that scan tracked files by a pattern no capability's paths reach, found by the survey of the test files that run
 * `git ls-files` (docs/test-selection.md, Known pattern-scan gaps). A follow-up, not a declaration: the rule adds no glob for
 * them, and a row is removed when its capability's paths reach the scan. The counts are not kept here: they move with the tree.
 */
export const KNOWN_PATTERN_SCAN_GAPS: readonly {
  test: string;
  capability: string;
  scans: string;
}[] = [
  {
    test: "scripts/tests/build-components-references.test.ts",
    capability: "build-components-ts",
    scans: "the whole tree (untracked list)",
  },
  {
    test: "scripts/tests/ci-cache-guard-scan.test.ts",
    capability: "path-ownership-selftest",
    scans: "scripts/lib/governance and scripts/lib/ci-cache-guard, with two script files",
  },
  {
    test: "scripts/tests/ci-pre-push-replay.test.ts",
    capability: "ci-pre-push-replay",
    scans: "the whole tree (cached and other files)",
  },
  {
    test: "scripts/tests/create-extension-skeleton-toolchain.test.ts",
    capability: "extension-builders-ts",
    scans: "the whole tree",
  },
  {
    test: "scripts/tests/e2e-toml-subset.test.ts",
    capability: "e2e",
    scans: "every tracked *.toml file",
  },
  {
    test: "scripts/tests/extension-references.test.ts",
    capability: "test-wiring-selftest",
    scans: "the whole tree (untracked list)",
  },
  {
    test: "scripts/tests/install-references.test.ts",
    capability: "install-ts",
    scans: "the whole tree (untracked list)",
  },
  {
    test: "scripts/tests/setup-references.test.ts",
    capability: "setup-modules-ts, windows-setup-units",
    scans: "the whole tree (untracked list)",
  },
  {
    test: "scripts/tests/packaging-file-size.test.ts",
    capability: "packaging-modules-ts",
    scans: "the packaging and docs-index directories and a regex list of scripts",
  },
  {
    test: "scripts/tests/test-select-decide.test.ts",
    capability: "ci-parity",
    scans: "the whole tree",
  },
  {
    test: "scripts/tests/model-ci-tooling-agent-profiles.test.ts",
    capability: "model-ci-tooling-ts",
    scans: "artifacts/*/agents/*/AGENT.md",
  },
  {
    test: "scripts/tests/lib/golden-regen-selftest.ts",
    capability: "golden-regen-setup, golden-regen-skills, golden-regen-base",
    scans: "the whole tree (cached and other files)",
  },
  {
    test: "scripts/tests/lib/ci-parity-fixture.ts",
    capability: "ci-parity",
    scans: "ci/, .github/ and .gitlab-ci.yml",
  },
  {
    test: "scripts/tests/lib/extension-trees.ts",
    capability: "extension-builders-ts-node-24-0, install-ts, windows-extension-builders",
    scans: "extensions/core/hello-world",
  },
  {
    test: "scripts/tests/lib/windows-build-proof.ts",
    capability: "windows-build-components",
    scans: "the agent and skill directories of .agents, .claude, .gemini and .github",
  },
  {
    test: "scripts/tests/lib/release-engine-fixture.ts",
    capability: "release-tests, build-components-ts, windows-build-components",
    scans: "scripts/ except scripts/tests",
  },
  {
    test: "scripts/tests/lib/callers-sweep.ts",
    capability: "skill-scripts-ts",
    scans: "the whole tree",
  },
  {
    test: "scripts/tests/lib/create-extension-sandbox.ts",
    capability: "extension-builders-ts",
    scans: "the whole tree",
  },
  {
    test: "scripts/tests/lib/differential-sandbox.ts",
    capability: "check-taskfile-tree-selftest",
    scans: "the whole tree",
  },
  {
    test: "scripts/tests/lib/governance-sandbox.ts",
    capability: "owners of its importers",
    scans: "caller-supplied pathspecs (not expanded by the survey)",
  },
  {
    test: "scripts/tests/lib/mutation-copy.ts",
    capability: "owners of its importers",
    scans: "caller-supplied pathspecs (not expanded by the survey)",
  },
];

/** The fingerprint of the declarations above and of the planner version: a change to either changes every unit. */
export function declarationsOf(version: number): string {
  return digestOf({
    version,
    A_MAX_LINES,
    B_FRACTION,
    OVER_DECLARED,
    CHECK_INPUTS,
    OWN_TEST_WIRING,
    PATTERN_SCANS,
    ROOT_RE: ROOT_RE.source,
    ROOT_TASKFILE,
    R17_COMPANIONS,
    R17_NOTE,
    SHARD_GROUPS,
    T_NOTE,
  });
}
