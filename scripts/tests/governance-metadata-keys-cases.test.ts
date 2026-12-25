// governance-metadata-keys-cases.test.ts — Replaces scripts/tests/test-check-component-metadata-keys.sh
// (sections S1 migrated/legacy shapes, S2 tier scoping, S3 default glob and exit 2).
// Spec 0265 (row J2): black-box on scripts/check-component-metadata-keys.ts. Findings are on
// stderr, the OK line on stdout; the streams are never merged. The entry loads js-yaml from
// the checkout's own node_modules.
//
// S3's literal 25 is a forcing function: update it when a governed source is legitimately added
// or removed (#2569 removed doc-writer, 30 before; #2577 removed spec-author, 29 before; #2591 added
// org-authoring, 28 before; #2375 removed harness-curator, 29 before; #2375 removed ci-parity, 28
// before; #2375 removed ci-configurator, 27 before; #2375 removed ci-debugger, 26
// before).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { makeSandbox, REPO, runEntry } from "./lib/governance-sandbox.ts";

const ENTRY = path.join(REPO, "scripts", "check-component-metadata-keys.ts");
const root = makeSandbox("metadata-keys-");

/** Write a fixture source under the sandbox root and return its path. */
function fixture(rel: string, frontMatter: string): string {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---\n${frontMatter}---\nBody.\n`);
  return file;
}
const run = (file: string) => runEntry(ENTRY, { args: [file], env: { CREWRIG_REPO_DIR: root } });
const PROV = '  provenance:\n    canonical: "x"\n    version: "1.0.0"\n';

describe("S1 — the migrated shape, the legacy key, R9's top-level exemption", () => {
  test("S1 migrated shape (metadata: {model, provenance}) is green", () => {
    const f = fixture(
      "artifacts/core/agents/probe-migrated/AGENT.md",
      `name: probe\nmetadata:\n  model:\n    intelligence: high\n${PROV}`,
    );
    const r = run(f);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /K1/);
    assert.equal(r.stderr, "");
  });

  test("S1 R38 mutation 1: metadata.claude is rejected, naming the metadata. path", () => {
    const f = fixture(
      "artifacts/core/agents/probe-legacy/AGENT.md",
      `name: probe\nmetadata:\n  claude:\n    model: sonnet\n${PROV}`,
    );
    const r = run(f);
    assert.equal(r.status, 1);
    assert.match(
      r.stderr,
      new RegExp(
        `^${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: K1 metadata\\.claude is not admitted`,
        "m",
      ),
    );
    assert.match(r.stderr, /\nFAILED: 1 rejection\(s\) across 1 source\(s\)/);
    assert.equal(r.stdout, "");
  });

  test("S1 both keys: metadata.claude beside metadata.model is still rejected", () => {
    const f = fixture(
      "artifacts/core/agents/probe-both/AGENT.md",
      `name: probe\nmetadata:\n  claude:\n    model: sonnet\n  model:\n    intelligence: high\n${PROV}`,
    );
    const r = run(f);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /: K1 metadata\.claude /);
  });

  test("S1 no metadata: a source with no metadata key at all is green", () => {
    const f = fixture("artifacts/core/skills/probe-none/SKILL.md", "name: probe\ndescription: x\n");
    const r = run(f);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    assert.match(r.stdout, /^OK: 1 source\(s\) checked/);
  });

  test("S1 R9: a top-level claude: section is a legal override surface, never named", () => {
    const f = fixture(
      "artifacts/core/agents/probe-toplevel/AGENT.md",
      `name: probe\nmetadata:\n  model:\n    intelligence: high\n${PROV}claude:\n  allowed-tools:\n    - Bash\n`,
    );
    const r = run(f);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
  });
});

describe("S2 — tier scoping (R8 last clause)", () => {
  test("S2 library: a source carrying metadata.claude is governed and rejected", () => {
    const f = fixture(
      "artifacts/library/agents/probe/AGENT.md",
      `name: probe\nmetadata:\n  claude:\n    model: sonnet\n${PROV}`,
    );
    const r = run(f);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /: K1 metadata\.claude /);
  });

  for (const tier of ["community", "org"]) {
    test(`S2 ${tier}: a source carrying metadata.claude is not governed`, () => {
      const f = fixture(
        `artifacts/${tier}/agents/probe/AGENT.md`,
        `name: probe\nmetadata:\n  claude:\n    model: sonnet\n${PROV}`,
      );
      const r = run(f);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, "");
    });
  }
});

describe("S4 — metadata.tools on agents only, and the rule of R17 as amended (spec 0291 R9, R17, delta 01)", () => {
  const tools = (list: string): string => `name: probe\nmetadata:\n  tools: ${list}\n${PROV}`;
  const agentWith = (name: string, list: string, tier = "core"): string =>
    fixture(`artifacts/${tier}/agents/${name}/AGENT.md`, tools(list));

  test("S4 read, search, web and agent (no edit, no execute) are accepted on an agent source", () => {
    for (const [name, list] of [
      ["probe-tools-ok", "[read, search, web]"],
      ["probe-tools-agent", "[agent, read]"],
    ] as const) {
      const r = run(agentWith(name, list));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, "");
    }
  });

  test("S4 an allowlist with execute and no skill is rejected, naming the file and the class skill", () => {
    const f = agentWith("probe-tools-execute", "[read, execute]");
    const r = run(f);
    assert.equal(r.status, 1);
    assert.ok(
      r.stderr.includes(`${f}: K2 metadata.tools names edit or execute without the class skill;`),
      r.stderr,
    );
    assert.match(r.stderr, /R17 as amended/);
    assert.match(r.stderr, /\nFAILED: 1 rejection\(s\) across 1 source\(s\)/);
  });

  test("S4 an allowlist with edit and no skill is rejected once, however many classes need skill", () => {
    const edit = run(agentWith("probe-tools-edit", "[edit]"));
    assert.equal(edit.status, 1);
    assert.match(
      edit.stderr,
      /: K2 metadata\.tools names edit or execute without the class skill;/,
    );
    const both = run(agentWith("probe-tools-both", "[read, execute, edit, message]"));
    assert.equal(both.status, 1);
    assert.match(both.stderr, /\nFAILED: 1 rejection\(s\)/);
  });

  test("S4 an allowlist naming skill is accepted whatever else it holds", () => {
    for (const [name, list] of [
      ["probe-tools-es", "[read, execute, skill, message]"],
      ["probe-tools-all", "[read, search, edit, execute, web, agent, skill, message]"],
      ["probe-tools-skill", "[skill]"],
      ["probe-tools-message", "[message, read]"],
    ] as const) {
      const r = run(agentWith(name, list));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, "");
    }
  });

  test("S4 library agents are governed too", () => {
    const r = run(agentWith("probe-tools-lib", "[execute]", "library"));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /K2 metadata\.tools names edit or execute without the class skill/);
    assert.equal(run(agentWith("probe-tools-lib-ok", "[execute, skill]", "library")).status, 0);
  });

  test("S4 community and org agents are outside the check", () => {
    for (const tier of ["community", "org"]) {
      const r = run(agentWith(`probe-tools-${tier}`, "[read, execute, edit]", tier));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, "");
    }
  });

  test("S4 a SKILL.md or a command source carrying metadata.tools is rejected, naming file and key", () => {
    const skill = fixture("artifacts/core/skills/probe-tools/SKILL.md", tools("[read]"));
    const command = fixture("artifacts/core/commands/probe-tools.md", tools("[read]"));
    for (const f of [skill, command]) {
      const r = run(f);
      assert.equal(r.status, 1, f);
      assert.ok(r.stderr.includes(`${f}: K1 metadata.tools is not admitted`), r.stderr);
      assert.match(r.stderr, /metadata\.tools on an AGENT\.md/);
    }
  });
});

describe("S3 — default glob over the real checkout, and prerequisite failure", () => {
  test("S3 default glob: no arguments reports 25 sources, clean", () => {
    const r = runEntry(ENTRY, { env: { CREWRIG_REPO_DIR: undefined } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^OK: 25 source\(s\) checked/m);
  });

  test("S3 exit 2: a named argument that does not exist is a prerequisite failure", () => {
    const r = run(path.join(root, "does-not-exist.md"));
    assert.equal(r.status, 2);
  });
});
