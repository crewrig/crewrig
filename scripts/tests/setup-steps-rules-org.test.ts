// setup-steps-rules-org.test.ts — the organization rules of a two-root run (spec 0315 R16, R20): the rules step reads
// AGENTS.org.md from the organization directory and places it at the destination of each of the four CLIs (Claude Code
// in a two-root run only), places nothing when there is none or when it holds only whitespace (the absent case of R17),
// and judges a link out of the organization directory when it places the file, whether or not the file exists when the
// run starts. Split from
// setup-steps-rules-edge.test.ts to keep each setup test file within the limit of setup-file-size.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import type { Cli, OrgRoots } from "../lib/setup/context.ts";
import { OverlayLinkError } from "../lib/setup/org-roots.ts";
import { distributionTargets } from "../lib/setup/steps-distribution.ts";
import {
  VALIDATION,
  box,
  rulesDescriptor,
  runRules,
  useRulesSandbox,
} from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();
const posix = { skip: process.platform === "win32" };
const REAL_ROOT = path.resolve(import.meta.dirname, "..", "..");

describe("two-root placement of the organization rules (spec 0315 R16, R20)", posix, () => {
  /** Where each CLI receives the organization rules (spec 0315 R20). */
  const DESTINATIONS: Readonly<Record<Cli, string>> = {
    claude: ".claude/rules/66-org-rules.md",
    gemini: ".gemini/66_ORG_RULES.md",
    copilot: ".copilot/instructions/66-org-rules.instructions.md",
    antigravity: ".gemini/antigravity-cli/66_ORG_RULES.md",
  };
  /** An organization directory and a staging directory beside the sandbox, with the two files the run requires. */
  function orgRoots(): OrgRoots {
    const dir = path.join(box.root, "org");
    const staging = path.join(box.root, "staging");
    fs.mkdirSync(path.join(dir, "config"), { recursive: true });
    fs.mkdirSync(staging, { recursive: true });
    fs.writeFileSync(path.join(dir, "config", "ORGANIZATION.md"), "# ORGANIZATION.md\n");
    fs.writeFileSync(path.join(dir, "config", "TOOLS.md"), "# TOOLS.md\n");
    // A two-root run reads the distribution-only skills of every CLI from the version root (spec 0315 R6, R8).
    for (const cli of Object.keys(DESTINATIONS) as Cli[]) {
      for (const target of distributionTargets(cli, REAL_ROOT, box.home)) {
        const rel = path.relative(REAL_ROOT, target.src);
        fs.cpSync(target.src, path.join(box.repo, rel), { recursive: true });
      }
    }
    return { dir, staging };
  }
  const placed = (): string => path.join(box.home, ".gemini", "66_ORG_RULES.md");

  for (const [cli, dest] of Object.entries(DESTINATIONS) as [Cli, string][]) {
    test(`${cli}: the organization rules reach ${dest}`, async () => {
      const org = orgRoots();
      fs.writeFileSync(path.join(org.dir, "AGENTS.org.md"), "# org rules\n");

      const result = await runRules(
        rulesDescriptor(cli, ["rules-shared"]),
        VALIDATION,
        "",
        [],
        org,
      );

      assert.equal(result.status, 0, result.err);
      assert.equal(fs.readFileSync(path.join(box.home, dest), "utf8"), "# org rules\n");
      assert.match(result.out, /Copied: AGENTS\.org\.md -> /);
    });
  }

  test("a whitespace-only AGENTS.org.md is absent (R17): no CLI receives it", async () => {
    const org = orgRoots();
    fs.writeFileSync(path.join(org.dir, "AGENTS.org.md"), " \n\t\n");

    for (const [cli, dest] of Object.entries(DESTINATIONS) as [Cli, string][]) {
      const result = await runRules(
        rulesDescriptor(cli, ["rules-shared"]),
        VALIDATION,
        "",
        [],
        org,
      );
      assert.equal(result.status, 0, result.err);
      assert.equal(fs.existsSync(path.join(box.home, dest)), false, cli);
    }
  });

  test("the organization rules are read from the organization directory, not from the version root", async () => {
    const org = orgRoots();
    fs.writeFileSync(path.join(org.dir, "AGENTS.org.md"), "# org rules\n");
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "# version root placeholder\n");

    const result = await runRules(
      rulesDescriptor("gemini", ["rules-shared"]),
      VALIDATION,
      "",
      [],
      org,
    );

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.readFileSync(placed(), "utf8"), "# org rules\n");
  });

  test("a two-root run without organization rules places none, even when the version root holds a placeholder", async () => {
    const org = orgRoots();
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "");

    const result = await runRules(
      rulesDescriptor("gemini", ["rules-shared"]),
      VALIDATION,
      "",
      [],
      org,
    );

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(placed()), false);
  });

  test("a link out of the organization directory is judged when the rules are placed, and refused", async () => {
    const org = orgRoots();
    const outside = path.join(box.root, "outside.md");
    fs.writeFileSync(outside, "# outside\n");
    fs.symlinkSync(outside, path.join(org.dir, "AGENTS.org.md"));

    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError && error.file === "AGENTS.org.md",
    );
    assert.equal(fs.existsSync(placed()), false, "nothing is placed");
  });

  test("a dangling link whose parent leads out is refused at placement, though its file is absent when the run starts", async () => {
    const org = orgRoots();
    const outside = path.join(box.root, "notyet");
    fs.symlinkSync(outside, path.join(org.dir, "sub"), "dir");
    fs.symlinkSync("sub/f", path.join(org.dir, "AGENTS.org.md"));

    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError,
    );
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "f"), "# late\n");
    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError,
    );
    assert.equal(fs.existsSync(placed()), false, "nothing is placed, whenever the file appears");
  });
});

describe("the checkout run is unchanged (spec 0315 R20)", () => {
  test("Claude Code places no organization rules file in a checkout: it imports AGENTS.org.md natively", async () => {
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "# checkout rules\n");

    const result = await runRules(rulesDescriptor("claude", ["rules-shared"]), VALIDATION);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(path.join(box.home, ".claude", "rules", "66-org-rules.md")), false);
    assert.doesNotMatch(result.out, /AGENTS\.org\.md/);
  });

  test("Gemini CLI still places a checkout AGENTS.org.md as it did, an empty one included", async () => {
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "");

    const result = await runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.readFileSync(path.join(box.home, ".gemini", "66_ORG_RULES.md"), "utf8"), "");
  });
});
