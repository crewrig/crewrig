// setup-steps-rules-org.test.ts — the organization rules of a two-root run (spec 0315 R16, R20): the rules step reads
// AGENTS.org.md from the organization directory, places nothing when there is none, and judges a link out of the
// organization directory when it places the file, whether or not the file exists when the run starts. Split from
// setup-steps-rules-edge.test.ts to keep each setup test file within the limit of setup-file-size.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import type { OrgRoots } from "../lib/setup/context.ts";
import { OverlayLinkError } from "../lib/setup/org-roots.ts";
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
  /** An organization directory and a staging directory beside the sandbox, with the two files the run requires. */
  function orgRoots(): OrgRoots {
    const dir = path.join(box.root, "org");
    const staging = path.join(box.root, "staging");
    fs.mkdirSync(path.join(dir, "config"), { recursive: true });
    fs.mkdirSync(staging, { recursive: true });
    fs.writeFileSync(path.join(dir, "config", "ORGANIZATION.md"), "# ORGANIZATION.md\n");
    fs.writeFileSync(path.join(dir, "config", "TOOLS.md"), "# TOOLS.md\n");
    // A two-root run reads the distribution-only skills from the version root (spec 0315 R6).
    fs.cpSync(
      path.join(REAL_ROOT, ".gemini", "skills", "init-team"),
      path.join(box.repo, ".gemini", "skills", "init-team"),
      { recursive: true },
    );
    fs.mkdirSync(path.join(box.repo, ".gemini", "commands"), { recursive: true });
    for (const command of ["init-soul.toml", "init-personal-profile.toml"]) {
      fs.copyFileSync(
        path.join(REAL_ROOT, ".gemini", "commands", command),
        path.join(box.repo, ".gemini", "commands", command),
      );
    }
    return { dir, staging };
  }
  const placed = (): string => path.join(box.home, ".gemini", "66_ORG_RULES.md");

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
