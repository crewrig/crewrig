// create-extension-golden-regen.ts — regenerates the per-mask manifests of the scaffolder in
// scripts/tests/fixtures/create-extension/ (spec 0258 R29) from the TypeScript entry,
// scripts/create-extension.ts, run plain (no `fzf`) under each component mask.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/create-extension-golden-regen.ts [mask ...]
//
// Arguments: the masks (integers 0-63) to regenerate; none means all 64. Environment:
// CREATE_EXTENSION_GOLDEN_OUT=<dir> writes the manifests into <dir> instead of the fixtures
// directory, for a check that must not touch the committed files.
//
// OS: any OS with Node.js 24. No bash, jq, fzf or container is needed: the differential suite
// (create-extension-differential.test.ts and its -b half) asserts the entry against these manifests on every OS,
// so a clean checkout regenerates with no change on any of them.
//
// It writes only the manifests whose text changes, prints their paths, and prints "golden unchanged"
// when none changed. It exits 1 at the first mask whose entry run exits non-zero, without writing
// that mask.

import { createCases, maskSpec } from "./create-extension-cases.ts";
import {
  GOLDEN_DIR,
  MASKS,
  goldenFile,
  manifestOf,
  writeGolden,
} from "./create-extension-golden.ts";

function main(args: readonly string[]): number {
  const bad = args.find((arg) => !/^\d+$/.test(arg) || Number(arg) > 63);
  if (bad !== undefined) {
    process.stderr.write(`Error: a mask is an integer from 0 to 63, got '${bad}'\n`);
    return 2;
  }
  const masks = args.length === 0 ? MASKS : args.map(Number);
  const base = process.env["CREATE_EXTENSION_GOLDEN_OUT"] ?? GOLDEN_DIR;
  const cases = createCases();
  const changed: string[] = [];
  for (const mask of masks) {
    const observed = cases.observe("entry", maskSpec(mask));
    if (observed.status !== 0) {
      process.stderr.write(
        `Error: the entry exits ${observed.status} for mask ${mask}; its manifest is not written.\n` +
          observed.stderr,
      );
      return 1;
    }
    if (writeGolden(mask, manifestOf(observed), base)) changed.push(goldenFile(mask, base));
  }
  process.stdout.write(changed.length === 0 ? "golden unchanged\n" : `${changed.join("\n")}\n`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
