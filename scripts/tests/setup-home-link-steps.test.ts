// setup-home-link-steps.test.ts — a symbolic link on the way to a directory that the distribution skills, the Gemini
// legacy context file or the Antigravity generated context file would write into or remove from is never written
// through (issue #2341). The real `runSetup` runs the one step of each case against a temporary home, the link target
// lying outside it. Each case has a regular directory beside it as its control. The rules selection is covered in
// setup-home-link-rules.test.ts, the authored and superseded placements in setup-home-link-tiers.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import type { OrgRoots } from "../lib/setup/context.ts";
import { distributionTargets } from "../lib/setup/steps-distribution.ts";
import { linkUnder, put, treeOf } from "./setup-home-link-fixtures.ts";
import { box, rulesDescriptor, runRules, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

/** This checkout, whose `.claude/skills` holds the distribution skills a two-root run copies. */
const REAL_ROOT = path.resolve(import.meta.dirname, "..", "..");

/** The start of the generated-section marker that the legacy GEMINI.md carries (steps-agy.ts). */
const SECTION = "<!-- crewrig-section:";

const POSIX = {
  skip: process.platform === "win32" ? "symbolic links need the privilege on Windows" : false,
};

/** A link under HOME at `rel` to an empty directory outside HOME; returns the link and the target's real path. */
const linkHome = (rel: string): { link: string; target: string } =>
  linkUnder(box.home, box.root, rel);

/** An organization directory with the two files a run requires, and the Claude Code distribution skills. */
function orgWithDistribution(): OrgRoots {
  const dir = path.join(box.root, "org");
  const staging = path.join(box.root, "staging");
  put(path.join(dir, "config", "ORGANIZATION.md"), "# ORGANIZATION.md\n");
  put(path.join(dir, "config", "TOOLS.md"), "# TOOLS.md\n");
  fs.mkdirSync(staging, { recursive: true });
  for (const target of distributionTargets("claude", REAL_ROOT, box.home)) {
    const rel = path.relative(REAL_ROOT, target.src);
    fs.cpSync(target.src, path.join(box.repo, rel), { recursive: true });
  }
  return { dir, staging };
}

describe(
  "the distribution skills, a link on the way to the Claude Code skills directory",
  POSIX,
  () => {
    it("a skills directory that is a link receives no distribution skill", async () => {
      const { link, target } = linkHome(".claude/skills");
      const org = orgWithDistribution();
      const result = await runRules(
        rulesDescriptor("claude", ["distribution-skills"]),
        [],
        "",
        [],
        org,
      );
      assert.equal(result.status, 0, result.err);
      assert.deepEqual(fs.readdirSync(target), []);
      assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
    });

    it("control: a regular skills directory receives the distribution skills", async () => {
      const org = orgWithDistribution();
      const result = await runRules(
        rulesDescriptor("claude", ["distribution-skills"]),
        [],
        "",
        [],
        org,
      );
      assert.equal(result.status, 0, result.err);
      assert.equal(
        fs.existsSync(path.join(box.home, ".claude", "skills", "init-team", "SKILL.md")),
        true,
      );
    });
  },
);

describe("the Gemini legacy context file, a link on the way to it", POSIX, () => {
  it("a CLI home that is a link keeps its marked GEMINI.md, which is never removed through it", async () => {
    const { link, target } = linkHome(".gemini");
    put(path.join(target, "GEMINI.md"), `${SECTION} soul.md -->\nold\n`);
    const result = await runRules(rulesDescriptor("gemini", ["legacy-context-cleanup"]), []);
    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(path.join(target, "GEMINI.md")), true);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("control: a regular CLI home loses its marked GEMINI.md", async () => {
    put(path.join(box.home, ".gemini", "GEMINI.md"), `${SECTION} soul.md -->\nold\n`);
    const result = await runRules(rulesDescriptor("gemini", ["legacy-context-cleanup"]), []);
    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(path.join(box.home, ".gemini", "GEMINI.md")), false);
  });
});

describe("the Antigravity generated context file, a link on the way to it", POSIX, () => {
  /** A deployed context file of the Antigravity home, which the generation concatenates into AGENTS.md. */
  function deployContext(): void {
    put(path.join(box.home, ".gemini", "antigravity-cli", "01_soul.md"), "# soul\n");
  }

  it("a customization directory that is a link receives no generated AGENTS.md", async () => {
    const { link, target } = linkHome(".gemini/config");
    deployContext();
    const result = await runRules(rulesDescriptor("antigravity", ["system-context-file"]), []);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("control: a regular customization directory receives the generated AGENTS.md", async () => {
    deployContext();
    const result = await runRules(rulesDescriptor("antigravity", ["system-context-file"]), []);
    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(path.join(box.home, ".gemini", "config", "AGENTS.md")), true);
  });
});

describe("no backup and no change through a linked home (spec 0256 R46)", POSIX, () => {
  const backups = (): boolean => fs.existsSync(path.join(box.home, ".crewrig", "backups"));

  for (const cli of CLIS) {
    it(`${cli}: a refresh of a linked rules directory`, async () => {
      const d = rulesDescriptor(cli, ["rules-existing"]);
      const { target } = linkHome(d.homes.rulesDir);
      const first = d.rules.shared[0]?.dest as string;
      put(path.join(target, first), "edited\n");
      const before = treeOf(target);

      const result = await runRules(d, ["rules-action=refresh"]);

      assert.equal(result.status, 0, result.err);
      assert.deepEqual(treeOf(target), before);
      assert.equal(backups(), false);
    });
  }

  it("a hand-written AGENTS.md behind a linked customization directory", async () => {
    const { target } = linkHome(".gemini/config");
    put(path.join(target, "AGENTS.md"), "hand written\n");
    put(path.join(box.home, ".gemini", "antigravity-cli", "01_soul.md"), "# soul\n");
    const before = treeOf(target);

    const result = await runRules(rulesDescriptor("antigravity", ["system-context-file"]), []);

    assert.equal(result.status, 0, result.err);
    assert.deepEqual(treeOf(target), before);
    assert.equal(backups(), false);
  });

  it("a marked GEMINI.md behind a linked CLI home", async () => {
    const { target } = linkHome(".gemini");
    put(path.join(target, "GEMINI.md"), `${SECTION} soul.md -->\nold\n`);

    const result = await runRules(rulesDescriptor("gemini", ["legacy-context-cleanup"]), []);

    assert.equal(result.status, 0, result.err);
    assert.equal(backups(), false);
  });
});
