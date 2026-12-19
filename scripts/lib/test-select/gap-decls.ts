// gap-decls.ts — the declarations of the glob gap plan (#2431): the thresholds, the planner version, and the tables the
// planner reads from docs/test-selection/gap-declarations.json (the reads the audit marks over-declared, the inputs of the
// checks, the own tests of the gap listing, the pattern scans of suites, the known pattern-scan gaps). A change to any of
// them changes the fingerprint of every unit (declarationsOf), so the record is re-planned (gap-record.ts).
//
// The tables live in JSON, not here, on purpose: a wildcard or test-path literal in a .ts file is read by the closure scan
// (gap-wild.ts, gap-classes.ts), so a declaration written here would add paths to every capability whose tests load this
// module (the ci-parity side effect of the first declarations). The JSON file is data, imported statically below, so it is
// an edge of this module: a change to it selects every capability whose tests load this module.

import declarations from "../../../docs/test-selection/gap-declarations.json" with { type: "json" };

import { digestOf } from "./gap-digest.ts";
import { ROOT_RE } from "./gap-wild.ts";
import { R17_COMPANIONS, R17_NOTE, ROOT_TASKFILE, SHARD_GROUPS } from "./gap-units.ts";

/**
 * The version of the planning rules: gap-classes.ts (the edge rule), gap-collapse.ts (the collapse), gap-globs.ts and
 * gap-unit.ts (the classes, the units and the provenance texts), gap-wild.ts (the wildcard classes). Bump it with any change
 * to one of them that changes a plan or a provenance text: the fingerprint of every unit includes it, so the record is
 * re-planned and `--check` turns stale until `--write` records the new decisions. A change that keeps every plan and every
 * text the same needs no bump. Version 2: class B is added to the paths (directory covers), and the record keeps no count.
 * Version 3: the code-edge provenance drops its count of gap files (a tracked-file count the record must not hold).
 * Version 4: a wildcard select.reads glob is never copied into the paths as class R. It is added only when
 * PENDING_WILDCARD_READS names it or PATTERN_SCANS declares it (class S); any other one is a finding (gap-run.ts).
 */
export const PLANNER_VERSION = 4;

/** A capability whose lossless collapse has more lines than this is class B (D2). */
export const A_MAX_LINES = 50;
/** The cover of class B: the fraction of a directory's tracked files that must be covered (D1, O2). */
export const B_FRACTION = 0.75;

/** A class S entry: the glob a suite scans by pattern, the suite, and the source line that reads it when there is one. */
interface PatternScan {
  glob: string;
  suite: string;
  source?: string;
}

interface Declarations {
  overDeclared: Record<string, string[]>;
  checkInputs: Record<string, { glob: string; why: string }[]>;
  ownTestWiring: Record<string, string[]>;
  patternScans: Record<string, PatternScan[]>;
  pendingWildcardReads: Record<string, string[]>;
  knownPatternScanGaps: { test: string; capability: string; scans: string }[];
}

const DATA = declarations as Declarations;

/** The reads the audit marks over-declared: class R leaves them out (docs/test-selection.md, Over-declared reads). */
export const OVER_DECLARED: Readonly<Record<string, readonly string[]>> = DATA.overDeclared;

/**
 * The inputs a governance check reads that its own `paths:` must cover (class H): the glob and why the check reads it.
 * The plan adds each one, and the proof records it; a glob the paths already name is recorded once.
 */
export const CHECK_INPUTS: Readonly<Record<string, readonly { glob: string; why: string }[]>> =
  DATA.checkInputs;

/**
 * The test files a job lists for the gap listing itself (class T): the PR wires them, and the proof records them so that
 * the paths of the job account for them. The plan lists each one whether or not the paths name it already.
 */
export const OWN_TEST_WIRING: Readonly<Record<string, readonly string[]>> = DATA.ownTestWiring;

/** The provenance of a class T path. */
export const T_NOTE =
  "own test of the glob gap listing (#2431), wired into this job by the PR (gap-decls.ts OWN_TEST_WIRING)";

/** The run that showed the gap of class S (the release driver's file-size suite, PR #2452). */
export const S_RUN = "merge_group run 50385136465, PR #2452";

/**
 * The directories and file patterns a suite scans through `git ls-files` by pattern (class S): the suite's covered set is a
 * function of the tracked files, so the job's paths must reach each one. A glob the paths already name literally is skipped.
 * Each entry names the suite that scans the glob; the provenance cites it and the run that showed the gap, or the source
 * line that reads the tracked files when the entry has one (#2473).
 */
export const PATTERN_SCANS: Readonly<Record<string, readonly PatternScan[]>> = DATA.patternScans;

/**
 * The wildcard select.reads globs that class R still adds, by capability: the pairs the proof recorded before PLANNER_VERSION
 * 4 (a transitional list, #2473). It only shrinks: #2477 drains it, and a pair leaves it when its capability lists the files
 * the glob reads, or declares a class S scan of it. A pair not listed here is a finding, not a path.
 */
export const PENDING_WILDCARD_READS: Readonly<Record<string, readonly string[]>> =
  DATA.pendingWildcardReads;

/**
 * The tests that scan tracked files by a pattern no capability's paths reach, found by the survey of the test files that run
 * `git ls-files` (docs/test-selection.md, Known pattern-scan gaps). A follow-up, not a declaration: the rule adds no glob for
 * them, and a row is removed when its capability's paths reach the scan (#2453). The counts are not kept: they move with the tree.
 */
export const KNOWN_PATTERN_SCAN_GAPS: readonly {
  test: string;
  capability: string;
  scans: string;
}[] = DATA.knownPatternScanGaps;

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
    PENDING_WILDCARD_READS,
    ROOT_RE: ROOT_RE.source,
    ROOT_TASKFILE,
    R17_COMPANIONS,
    R17_NOTE,
    SHARD_GROUPS,
    S_RUN,
    T_NOTE,
  });
}
