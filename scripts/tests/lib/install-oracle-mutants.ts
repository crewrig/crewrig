// install-oracle-mutants.ts — the mutants of the install oracle mutation proof (spec 0255, spec 0263
// requirement 20), shared by its two test files: install-oracle-mutation.test.ts (half a) and
// install-oracle-mutation-b.test.ts (half b). Each half runs its own green baseline before its mutants.
// HALVES names the mutants of each half by id; partitionProblems() is the guard that every mutant,
// the Taskfile mutants of R19 included, is in exactly one half.

import type { Mutation } from "./oracle-ts-runner.ts";
import { TASKFILE_MUTANTS, type TaskfileMutant } from "./oracle-taskfile-mutants.ts";

const named = (names: readonly string[]): string[] =>
  // test-select: loads scripts/tests/tier-resolution-*.test.ts, scripts/tests/antigravity-manage-sandbox.test.ts, scripts/tests/antigravity-tier-twin.test.ts, scripts/tests/print-manage-declarations.test.ts
  names.map((n) => `scripts/tests/${n}.test.ts`);
const TIER = named([
  "tier-resolution-collision",
  "tier-resolution-declarations",
  "tier-resolution-install",
  "tier-resolution-landing",
  "tier-resolution-taskfile",
  "tier-resolution-three-tiers",
]);
const AGY = named([
  "antigravity-manage-sandbox",
  "antigravity-tier-twin",
  "print-manage-declarations", // G17/G18: the declarations the sandbox suite does not read
]);
export const SUITES: Readonly<Record<string, readonly string[]>> = { tier: TIER, agy: AGY };
export const DECLARATIONS = "scripts/tests/tier-resolution-declarations.test.ts";
export const SANDBOX = "scripts/tests/antigravity-manage-sandbox.test.ts";
export const PRINT = "scripts/tests/print-manage-declarations.test.ts";
const DESCRIPTORS = "scripts/lib/manage/descriptors.ts";
const ROOTS = "scripts/lib/component-roots.ts";
const OVERLAY = "scripts/lib/manage/overlay-loop.ts";
const HELPER = "scripts/tests/lib/print-manage-declarations.ts";
const GUARD = "deps.place.placed.length > 0";
const CALL = '"skills",\n      deps.place.placed,';

/** The files that hold the expected red tests of one suite, and the lowercase label parts that must go red. */
interface Expected {
  readonly files: readonly string[];
  readonly tests: readonly string[];
}

export interface Mutant extends Mutation {
  /** suite -> the expected red tests. The mutant runs the files of each entry, not the whole suite. */
  readonly red: Readonly<Record<string, Expected>>;
}

/**
 * Every mutant changes what the TypeScript implementation really installs, and the declaration
 * tests of other files read the same sources, so other tests may legitimately go red too: only
 * the named ones are required. A mutant whose named test is not in its files stays green there
 * and fails the check below.
 */
export const MUTANTS: readonly Mutant[] = [
  {
    id: "1 gemini staging root",
    file: DESCRIPTORS,
    from: 'staged("skills", ".gemini/skills", ".gemini/skills", "gemini")',
    to: 'staged("skills", ".gemini/skills-x", ".gemini/skills", "gemini")',
    red: { tier: { files: [DECLARATIONS], tests: ["r20/r2+r5"] } },
  },
  {
    id: "2 org tier dropped",
    file: ROOTS,
    from: '["library", "community", "org"]',
    to: '["library", "community"]',
    red: { tier: { files: [DECLARATIONS], tests: ["r20/r2+r5"] } },
  },
  {
    id: "3 antigravity skills destination",
    file: DESCRIPTORS,
    from: '".agents/skills", ".gemini/config/skills", "antigravity"',
    to: '".agents/skills", ".gemini/config/skills-x", "antigravity"',
    red: {
      tier: { files: [DECLARATIONS], tests: ["r20/r1"] },
      agy: { files: [SANDBOX], tests: ["g19/g20"] },
    },
  },
  {
    id: "4 antigravity customization root",
    file: DESCRIPTORS,
    from: 'customizationRoot: ".gemini/config",',
    to: 'customizationRoot: ".gemini/config-x",',
    red: { agy: { files: [PRINT], tests: ["destinations and roots are in sentinel form"] } },
  },
  {
    id: "5 migration guard unreachable (placed.length > 99)",
    file: OVERLAY,
    from: GUARD,
    to: "deps.place.placed.length > 99",
    red: { agy: { files: [SANDBOX], tests: ["g19/g20"] } },
  },
  {
    id: "6 migration called with no names (every served name)",
    file: OVERLAY,
    from: CALL,
    to: '"skills",\n      [],',
    red: { agy: { files: [SANDBOX], tests: ["g19/g20"] } },
  },
  {
    id: "7 empty helper output",
    file: HELPER,
    from: null,
    to: "",
    red: {
      tier: {
        files: [DECLARATIONS],
        tests: ["the manage declaration helper prints facts", "r20/r1", "r20/r2+r5"],
      },
      agy: { files: [PRINT], tests: ["print-manage-declarations.test.ts"] },
    },
  },
];

export type Half = "a" | "b";

/** The mutant ids of each half. A mutant in neither half, or in both, fails the guard. */
export const HALVES: Readonly<Record<Half, readonly string[]>> = {
  a: [
    "2 org tier dropped",
    "3 antigravity skills destination",
    "5 migration guard unreachable (placed.length > 99)",
    "6 migration called with no names (every served name)",
    "T1 second command removed",
    "T2 first command fails",
  ],
  b: [
    "1 gemini staging root",
    "4 antigravity customization root",
    "7 empty helper output",
    "T3 script named in neither spelling",
    "T4 entry absent (extraction yields no command)",
  ],
};

/** The id of every mutant of the old single file: the Taskfile mutants of R19 included. */
export const ALL_IDS: readonly string[] = [
  ...MUTANTS.map((m) => m.id),
  ...TASKFILE_MUTANTS.map((m: TaskfileMutant) => m.id),
];

/** The mutants of one half, from the Mutant list. */
export function ownMutants(half: Half): Mutant[] {
  return MUTANTS.filter((m) => HALVES[half].includes(m.id));
}

/** The Taskfile mutants of one half of R19. */
export function ownTaskfile(half: Half): TaskfileMutant[] {
  return TASKFILE_MUTANTS.filter((m) => HALVES[half].includes(m.id));
}

/** The files a baseline of `suite` runs: those its mutants of the half use, nothing else. */
export function baselineFiles(mutants: readonly Mutant[], suite: string): string[] {
  const files = new Set<string>();
  for (const m of mutants) for (const f of m.red[suite]?.files ?? []) files.add(f);
  return [...files].sort();
}

/** The suites a half has mutants in, in the order of SUITES. */
export function baselineSuites(mutants: readonly Mutant[]): string[] {
  return Object.keys(SUITES).filter((suite) => baselineFiles(mutants, suite).length > 0);
}

/** The guard: ids in no half, ids in both halves, and half entries that name no mutant. */
export function partitionProblems(): { missing: string[]; doubled: string[]; unknown: string[] } {
  const count = (id: string): number =>
    HALVES.a.filter((x) => x === id).length + HALVES.b.filter((x) => x === id).length;
  return {
    missing: ALL_IDS.filter((id) => count(id) === 0),
    doubled: ALL_IDS.filter((id) => count(id) > 1),
    unknown: [...HALVES.a, ...HALVES.b].filter((id) => !ALL_IDS.includes(id)),
  };
}

/** The tests a mutant of `suite` must turn red, over the mutants of one half, without repeats. */
export function namedTests(mutants: readonly Mutant[], suite: string): string[] {
  const tests = new Set<string>();
  for (const m of mutants) for (const t of m.red[suite]?.tests ?? []) tests.add(t);
  return [...tests].sort();
}
