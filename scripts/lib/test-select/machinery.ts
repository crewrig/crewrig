// machinery.ts — THE list of the paths that make every shadow decision `all` (spec 0325 R5), kept in one
// place. A change to a file of the selection cannot be judged by that selection, so it selects everything.
//
// The list is the graph builder and the selection library, the paths gate, and the library's own imports:
// everything the entry points scripts/ci-paths-gate.ts and the shadow worker import from this repository
// (the transitive set). A test asserts that cover. A path ending in `/` covers its directory.
// Packages (package.json, package-lock.json, any directory) and the workflow and action trees are fail-safe
// too, as R5 lists them; the CI-definition files (ci/capabilities, taskfiles) are not, they go by R6.

/** The selection machinery: exact files and directories (ending in `/`). */
export const SELECTION_MACHINERY: readonly string[] = [
  "scripts/ci-paths-gate.ts",
  "scripts/lib/ci-paths-gate/",
  "scripts/lib/test-select/",
  "scripts/lib/ci-push/closure.ts",
  "scripts/lib/taskfile-tree.ts",
  "scripts/lib/taskfile-tree-parse.ts",
  "scripts/lib/glob-engine.ts",
  "scripts/lib/ci-parity/reference-read.ts",
  "scripts/lib/ci-parity/state.ts",
  "scripts/lib/ci-parity/select-field.ts",
  "scripts/lib/yq-accessors/",
];

/** Directory prefixes whose every file is fail-safe (R5). `.github/skills/` and `.github/agents/` are not. */
export const FAIL_SAFE_PREFIXES: readonly string[] = [".github/workflows/", ".github/actions/"];

/** File basenames that are fail-safe wherever they sit (R5). */
export const FAIL_SAFE_BASENAMES: readonly string[] = ["package.json", "package-lock.json"];

/** True when a repository-relative path is part of the selection machinery. */
export function isSelectionMachinery(file: string): boolean {
  return SELECTION_MACHINERY.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));
}

/** True when a changed file makes the shadow decision of every capability `all` (R5). */
export function isFailSafePath(file: string): boolean {
  const base = file.slice(file.lastIndexOf("/") + 1);
  return (
    FAIL_SAFE_BASENAMES.includes(base) ||
    FAIL_SAFE_PREFIXES.some((p) => file.startsWith(p)) ||
    isSelectionMachinery(file)
  );
}
