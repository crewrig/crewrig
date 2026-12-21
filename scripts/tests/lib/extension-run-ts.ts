// extension-run-ts.ts — run a TypeScript builder entry in a fixture root (spec 0254 R22, R23). Split out of
// extension-run.ts (#2506): a suite that only collects or compares outputs imports extension-run.ts and must not
// reach the two entries this helper spawns, which the test-selection closure reads as a file-grain edge.

import type { FixtureTree, RunResult } from "./build-fixture-tree.ts";

/** `node scripts/<script>.ts <args>` in the root (the TypeScript entry). */
export function runTs(tree: FixtureTree, script: string, args: readonly string[]): RunResult {
  // test-select: loads scripts/build-extension.ts, scripts/migrate-extension.ts
  return tree.run(args, { entry: `scripts/${script}.ts` });
}
