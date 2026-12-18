// setup-home-link-rules.test.ts — a symbolic link on the way to a rules or instructions directory, or to a CLI home,
// is never written through by the rules steps (issue #2341). The real `runSetup` runs the rules steps of each CLI's
// data (setup-steps-rules-fixtures.ts) against a temporary home, the link target lying outside it. The control is a
// regular Copilot instructions directory, which receives the shared rules.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type { Cli } from "../lib/setup/context.ts";
import type { StepId } from "../lib/setup/descriptor.ts";
import {
  PICKS,
  VALIDATION,
  box,
  rulesDescriptor,
  runRules,
  useRulesSandbox,
} from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

/** A link under HOME at `rel` to an empty directory outside HOME; returns the link and the target's real path. */
function linkHome(rel: string): { link: string; target: string } {
  const target = path.join(box.root, "elsewhere", rel.replaceAll("/", "_"));
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(path.join(box.home, rel)), { recursive: true });
  fs.symlinkSync(target, path.join(box.home, rel), "dir");
  return { link: path.join(box.home, rel), target: fs.realpathSync(target) };
}

const POSIX = {
  skip: process.platform === "win32" ? "symbolic links need the privilege on Windows" : false,
};

/** The rules steps of each CLI that place into the rules directory, with the steps that precede them in its run. */
const STEPS: Readonly<Record<Cli, readonly StepId[]>> = {
  claude: ["ensure-home", "rules-existing", "rules-shared"],
  gemini: ["ensure-home", "rules-existing", "rules-shared"],
  copilot: ["rules-existing", "rules-shared"],
  antigravity: ["ensure-home", "rules-existing", "rules-shared"],
};

describe("the rules steps, a link on the way to the rules directory", POSIX, () => {
  it("copilot: an instructions directory that is a link receives nothing and names its target", async () => {
    const { link, target } = linkHome(".copilot/instructions");
    const result = await runRules(rulesDescriptor("copilot", STEPS.copilot), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.match(result.err, /WARNING/);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("copilot: a CLI home that is a link gets no instructions directory created inside its target", async () => {
    const { link, target } = linkHome(".copilot");
    const result = await runRules(rulesDescriptor("copilot", STEPS.copilot), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("claude: a CLI home that is a link gets no rules directory created inside its target", async () => {
    const { link, target } = linkHome(".claude");
    const result = await runRules(rulesDescriptor("claude", STEPS.claude), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("gemini: a CLI home that is a link receives no rule file", async () => {
    const { link, target } = linkHome(".gemini");
    const result = await runRules(rulesDescriptor("gemini", STEPS.gemini), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("antigravity: a CLI home under a linked .gemini receives no rule file", async () => {
    const { link, target } = linkHome(".gemini");
    const result = await runRules(rulesDescriptor("antigravity", STEPS.antigravity), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("antigravity: its own CLI home, .gemini/antigravity-cli, receives no rule file when it is a link", async () => {
    const { link, target } = linkHome(".gemini/antigravity-cli");
    const result = await runRules(rulesDescriptor("antigravity", STEPS.antigravity), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("control: a regular Copilot instructions directory receives the shared rules", async () => {
    const dir = path.join(box.home, ".copilot", "instructions");
    const result = await runRules(rulesDescriptor("copilot", STEPS.copilot), VALIDATION);
    assert.equal(result.status, 0, result.err);
    assert.equal(result.err.includes("WARNING"), false);
    assert.ok(fs.readdirSync(dir).length > 0);
  });
});

describe("the rules selection, a link on the way to the rules directory", POSIX, () => {
  it("claude: a rules directory that is a link receives no catalogue pick and no marker", async () => {
    const { link, target } = linkHome(".claude/rules");
    const result = await runRules(rulesDescriptor("claude", ["rules-selection"]), PICKS);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.equal(fs.existsSync(path.join(box.home, ".claude", ".selected_team")), false);
    assert.ok(result.err.includes(link) && result.err.includes(target), result.err);
  });

  it("control: a regular rules directory receives the catalogue pick and its marker", async () => {
    const result = await runRules(rulesDescriptor("claude", ["rules-selection"]), PICKS);
    assert.equal(result.status, 0, result.err);
    assert.ok(fs.readdirSync(path.join(box.home, ".claude", "rules")).length > 0);
    assert.equal(fs.existsSync(path.join(box.home, ".claude", ".selected_team")), true);
  });
});
