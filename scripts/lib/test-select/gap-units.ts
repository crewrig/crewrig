// gap-units.ts — the units of the glob gap plan (#2431, PR 1). Pure: the launcher shard groups, the root Taskfile and
// its R17 companions, and the helpers gap-globs.ts applies. A shard group is one unit: its members keep the same paths,
// so every member gets the union of the members' globs (ci-launcher-shards.test.ts asserts identical triggers, paths and
// requires). A capability that names the root Taskfile also names its companions (spec 0278 R17).

/**
 * The launcher shards that must share their triggers, paths and requires: the LINUX and WINDOWS groups of
 * scripts/tests/ci-launcher-shards.test.ts, by capability id.
 */
export const SHARD_GROUPS: readonly (readonly string[])[] = [
  ["crewrig-launcher-ts", "crewrig-launcher-ts-b"],
  ["windows-crewrig-launcher", "windows-crewrig-launcher-b", "windows-crewrig-launcher-c"],
];

/** The root Taskfile, by name. Only this file of the plan names it as a literal (check-taskfile-tree, check (b)). */
export const ROOT_TASKFILE = "Taskfile.yml";

/** The paths every job that lists the root Taskfile also lists (spec 0278 R17, check-taskfile-tree-ci-wiring.test.ts). */
export const R17_COMPANIONS: readonly string[] = [
  "taskfiles/**",
  "scripts/lib/taskfile-tree.ts",
  "scripts/lib/taskfile-tree-parse.ts",
  "scripts/lib/governance/taskfile-tree-guard.ts",
];

/** The provenance of a companion path (class C). */
export const R17_NOTE = `R17 companions of the root Taskfile (spec 0278 R17): the job lists ${ROOT_TASKFILE}, so it lists the tree and its companions`;

/** The shard group of `id`, or undefined when it is in none. */
export function shardGroupOf(id: string): readonly string[] | undefined {
  return SHARD_GROUPS.find((group) => group.includes(id));
}

/** `items` with a repeated key dropped, the first occurrence kept. */
export function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The companions a list adds when it names the root Taskfile: each one the capability's own `paths:` does not name
 * literally (the R17 test reads the literal strings), and the list does not already add. Empty without the root.
 */
export function companionsFor(names: readonly string[], ownPaths: readonly string[]): string[] {
  if (!names.includes(ROOT_TASKFILE)) return [];
  return R17_COMPANIONS.filter((c) => !ownPaths.includes(c) && !names.includes(c));
}
