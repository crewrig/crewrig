// gap-decls.ts — the declarations of the glob gap plan (#2431, PR 1): the thresholds, the reads the audit marks over-declared,
// the inputs of the checks, the own tests of the gap listing, and the fingerprint of all of them. Pure. gap-globs.ts reads
// them, and a change to one changes the fingerprint of every capability, so the proof is re-planned (gap-record.ts).

import { digestOf } from "./gap-digest.ts";
import { ROOT_RE } from "./gap-wild.ts";
import { R17_COMPANIONS, R17_NOTE, ROOT_TASKFILE, SHARD_GROUPS } from "./gap-units.ts";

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

/** The fingerprint of every declaration above: a change to one of them changes the fingerprint of every unit. */
export const DECLARATIONS = digestOf({
  A_MAX_LINES,
  B_FRACTION,
  OVER_DECLARED,
  CHECK_INPUTS,
  OWN_TEST_WIRING,
  ROOT_RE: ROOT_RE.source,
  ROOT_TASKFILE,
  R17_COMPANIONS,
  R17_NOTE,
  SHARD_GROUPS,
  T_NOTE,
});
