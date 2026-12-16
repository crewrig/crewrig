// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  listOf,
  DEMO,
  demoSkill,
  check,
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

// ------------------------------------------------------------------------- shipped-set selection
