// entries.ts — the entries of a capability: the repository files its Taskfile closure runs (spec 0325 R2).
//
// The entries are the scripts, tests and checks that `task ci:<id>` reaches over the Taskfile tree
// (scripts/lib/ci-push/closure.ts, the `scripts` reach with its glob expansion). A `windows-*` capability's
// task is defined in taskfiles/ci/windows.yml or windows-b.yml and resolves through the flattened include, so
// the same closure covers it. A capability whose task reaches no file has no entry: its shadow decision is the
// glob decision.

import { closure } from "../ci-push/closure.ts";
import type { TaskfileTree } from "../taskfile-tree.ts";

/** The tracked files `task ci:<id>` runs, sorted; empty when the task is absent or reaches none. */
export function entriesOf(tree: TaskfileTree, id: string, files: readonly string[]): string[] {
  const tracked = new Set(files);
  return closure(tree, [`task ci:${id}`], files).scripts.filter((f) => tracked.has(f));
}
