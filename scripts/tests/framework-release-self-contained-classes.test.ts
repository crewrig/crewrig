// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type BundleInput,
  findSelfContainedViolations,
} from "../lib/framework-release/self-contained.ts";
import {
  listOf,
  DEMO,
  demoSkill,
  check,
  ex,
  tmp,
  tokensOf,
  FINDING_CLASSES,
} from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: each token class of R3 is a finding", () => {
  for (const c of FINDING_CLASSES) {
    it(`reports ${c.name} with its archive path, line and token`, () => {
      const result = check(listOf({ [c.file]: c.content }));

      assert.deepEqual(
        result.findings.map((f) => [f.path, f.line, f.token]),
        [[c.file, 2, c.token]],
      );
      assert.ok(result.findings[0]?.rule, "the finding names the rule that flagged it");
      assert.deepEqual(result.staleExemptions, []);
    });
  }

  it("reports a relative import that leaves the skill root, and not one that stays inside", () => {
    const files = demoSkill({
      [`${DEMO}/scripts/imp.ts`]:
        'import { a } from "./run.ts";\nimport { b } from "../references/data.ts";\nimport { c } from "../../shared/helper.ts";\n',
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0]?.path, `${DEMO}/scripts/imp.ts`);
    assert.equal(result.findings[0]?.line, 3);
    assert.ok(result.findings[0]?.token.includes("../../shared/helper.ts"));
  });

  it("reports a version-cache path whose <path> is absent from the archive list", () => {
    const files = demoSkill({
      [`${DEMO}/references/v.md`]: "Open `~/.crewrig/versions/<version>/scripts/nowhere.ts` now.\n",
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0]?.path, `${DEMO}/references/v.md`);
    assert.ok(result.findings[0]?.token.includes("nowhere.ts"));
  });

  it("accepts a version-cache path whose <path> is in the archive list", () => {
    const files = demoSkill({
      [`${DEMO}/references/v.md`]:
        "Open `~/.crewrig/versions/<version>/scripts/crewrig-cli.ts` now.\n",
      "scripts/crewrig-cli.ts": "export {};\n",
    });

    assert.deepEqual(check(files).findings, []);
  });

  it("reports a placeholder path whose literal prefix resolves to no file of the skill", () => {
    const files = demoSkill({
      [`${DEMO}/references/p.md`]: "Run `scripts/setup-<cli>-interactive.ts` now.\n",
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.ok(result.findings[0]?.token.startsWith("scripts/setup-"));
  });

  it("reports a bundled-looking scripts/ path that names no file of the skill", () => {
    const files = demoSkill({
      [`${DEMO}/references/m.md`]: "Run `scripts/missing.ts` now.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/m.md`), ["scripts/missing.ts"]);
  });
});

describe("self-contained check: non-finding classes pass", () => {
  const NON_FINDINGS: { name: string; line: string }[] = [
    { name: "a bundled scripts/ path", line: "Run `scripts/run.ts` now." },
    { name: "a bundled references/ path", line: "Read `references/r.md` now." },
    {
      name: "a placeholder path that resolves",
      line: "Run `scripts/<name>.ts` now.",
    },
    {
      name: "an organization path under artifacts/org/",
      line: "See `artifacts/org/skills/x.md`.",
    },
    {
      name: "an organization config/ path",
      line: "See `config/teams/a.md` now.",
    },
    { name: "crewrig.pin.json", line: "Edit `crewrig.pin.json` now." },
    { name: "crewrig.config.toml", line: "Edit `crewrig.config.toml` now." },
    { name: "a dist/ path", line: "See `dist/library/x.md` now." },
    {
      name: "a home ~/.crewrig/ path",
      line: "See `~/.crewrig/system-context/a.md` now.",
    },
    {
      name: "a home ~/.claude/ path",
      line: "See `~/.claude/settings.json` now.",
    },
    {
      name: "a home ~/.copilot/ path",
      line: "See `~/.copilot/config.json` now.",
    },
    {
      name: "a home ~/.gemini/ path",
      line: "See `~/.gemini/settings.json` now.",
    },
    {
      name: "a checkout form paired with its launcher form in one sentence",
      line: "Run `task mempalace:status` (or `node crewrig mempalace status`) to check.",
    },
    {
      name: "a checkout form paired with its launcher form in one list item",
      line: "- `task mempalace:status` or `node crewrig mempalace status`: the palace state.",
    },
  ];
  for (const c of NON_FINDINGS) {
    it(`does not report ${c.name}`, () => {
      const files = demoSkill({ [`${DEMO}/references/n.md`]: `${c.line}\n` });

      const result = check(files);

      assert.deepEqual(result.findings, []);
      assert.deepEqual(result.staleExemptions, []);
    });
  }

  it("reports a checkout form whose launcher form stands in another sentence", () => {
    const files = demoSkill({
      [`${DEMO}/references/n.md`]:
        "Run `task mempalace:status`.\n\nElsewhere, `node crewrig mempalace status` also works.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/n.md`), ["task mempalace:status"]);
  });

  it("reports a task target that the launcher form beside it does not pair", () => {
    const files = demoSkill({
      [`${DEMO}/references/n.md`]: "Run `task build` or `node crewrig mempalace status`.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/n.md`), ["task build"]);
  });
});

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

// ------------------------------------------------------------------------- shipped-set selection
