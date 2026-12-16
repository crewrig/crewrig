// Spec 0318 R5: the bundled-entry class of the self-contained check. Split out of
// framework-release-self-contained-classes.test.ts to stay under the 300-line limit (monorepo-release-file-size.test.ts).
// Real files in per-test temporary directories, no mock.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type BundleInput,
  findSelfContainedViolations,
} from "../lib/framework-release/self-contained.ts";
import { check, ex, listOf, tmp, tokensOf } from "./lib/framework-release-self-contained-rig.ts";

// ------------------------------------------------------------ the bundled-entry class (spec 0318 R5)

// Synthetic bundles: the classification is tested on files and inputs written by the test, never on an esbuild output.
const TREE = "dist/extensions/core/hello-world";
const BUNDLE = `${TREE}/dist/index.js`;
const BUNDLE_TEXT =
  "// src/index.ts\n// node_modules/zod/index.js\n" +
  "// see extensions/core/hello-world/README.md, run `task build`, read docs/guide.md\n" +
  'import x from "../../../../../scripts/lib/x.js";\n';

/** A first-party input of a bundle: its path relative to the extension directory, and a real file of the temp dir. */
function inputOf(rel: string, text: string): BundleInput {
  const [file] = listOf({ [rel]: text });
  if (file === undefined) throw new Error("listOf returns one file per entry");
  return { path: rel, abs: file.abs };
}

describe("self-contained check: the bundled-entry class (spec 0318 R5)", () => {
  it("exempts a bundle whose text names a repository path, a task command and a leaving import", () => {
    const files = listOf({ [BUNDLE]: BUNDLE_TEXT });

    assert.deepEqual(check(files, [], [{ bundle: BUNDLE, inputs: [] }]).findings, []);
  });

  it("reports the same text when no bundle reports its file", () => {
    const files = listOf({ [BUNDLE]: BUNDLE_TEXT });

    const tokens = tokensOf(check(files), BUNDLE);

    assert.ok(tokens.includes("extensions/core/hello-world/README.md"));
    assert.ok(tokens.includes("task build"));
    assert.ok(tokens.includes("docs/guide.md"));
  });

  it("flags a stray file beneath dist/extensions that no bundle reports", () => {
    const stray = `${TREE}/README.md`;
    const files = listOf({
      [BUNDLE]: "// clean\nexport {};\n",
      [stray]: "# hello\nSee `docs/guide.md` for more.\n",
    });

    const result = check(files, [], [{ bundle: BUNDLE, inputs: [] }]);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.line, f.token]),
      [[stray, 2, "docs/guide.md"]],
    );
  });

  it("flags a bundle-looking file that no bundle reports: the class covers exactly the reported bundles", () => {
    const lookalike = `${TREE}/dist/other.js`;
    const files = listOf({
      [BUNDLE]: BUNDLE_TEXT,
      [lookalike]: "// see docs/guide.md\nexport {};\n",
    });

    const result = check(files, [], [{ bundle: BUNDLE, inputs: [] }]);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.token]),
      [[lookalike, "docs/guide.md"]],
    );
  });

  it("flags an import that leaves the tree of a stray file, and keeps one inside the tree", () => {
    const hook = `${TREE}/hooks/h.ts`;
    const files = listOf({
      [hook]: 'import a from "../src/a.ts";\nimport b from "../../other/b.ts";\nexport {};\n',
    });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.line, f.token]),
      [[hook, 2, "../../other/b.ts"]],
    );
  });

  it("labels a first-party input that names a repository path with its bundle and the input", () => {
    const files = listOf({ [BUNDLE]: BUNDLE_TEXT });
    const bundles = [
      {
        bundle: BUNDLE,
        inputs: [inputOf("src/index.ts", "// Source of extensions/core/hello-world/README.md\n")],
      },
    ];

    const result = check(files, [], bundles);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.line, f.token, f.rule]),
      [
        [
          `${BUNDLE} (source src/index.ts)`,
          1,
          "extensions/core/hello-world/README.md",
          "repo-path",
        ],
      ],
    );
  });

  it("flags a first-party input whose relative import leaves the extension directory, and keeps one inside", () => {
    const bundles = [
      {
        bundle: BUNDLE,
        inputs: [
          inputOf(
            "src/index.ts",
            'import a from "../lib/a.ts";\nimport b from "../../../other/b.ts";\nexport {};\n',
          ),
        ],
      },
    ];

    const result = check(listOf({ [BUNDLE]: BUNDLE_TEXT }), [], bundles);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.line, f.token]),
      [[`${BUNDLE} (source src/index.ts)`, 2, "../../../other/b.ts"]],
    );
  });

  it("reads only the inputs it is given: a third-party module that the staging leaves out is never read", () => {
    // Written to disk, beside the inputs, and naming a repository path; the bundle does not list it as an input.
    listOf({ "node_modules/zod/index.js": "// see docs/guide.md\nexport {};\n" });
    const bundles = [{ bundle: BUNDLE, inputs: [inputOf("src/index.ts", "export {};\n")] }];

    const result = check(listOf({ [BUNDLE]: BUNDLE_TEXT }), [], bundles);

    assert.deepEqual(result.findings, []);
  });

  it("reports an input that cannot be read under its bundle label, and no exemption hides it", () => {
    const missing: BundleInput = { path: "src/gone.ts", abs: `${tmp}/absent/gone.ts` };
    const bundles = [{ bundle: BUNDLE, inputs: [missing] }];
    const exemption = ex(`${BUNDLE} (source src/gone.ts)`, "cannot be stat'ed");

    const result = check(listOf({ [BUNDLE]: BUNDLE_TEXT }), [exemption], bundles);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.line, f.rule]),
      [[`${BUNDLE} (source src/gone.ts)`, 0, "unreadable"]],
    );
  });

  it("with no bundles given, the check scans a file beneath dist/extensions as before", () => {
    const files = listOf({ [BUNDLE]: BUNDLE_TEXT });

    const bare = findSelfContainedViolations(files, []);

    assert.ok(bare.findings.length > 0);
    assert.deepEqual(bare, findSelfContainedViolations(files, [], []));
  });
});
