// manage-home-link.test.ts — a manage placement or JSON merge into a CLI home that lies under a symbolic link (issues
// #2341 and #2347, scripts/lib/manage/overlay-loop.ts through scripts/lib/setup/home-link-guard.ts). Nothing is created
// or placed in the link's target, the warning names the link and its resolved target, and the explicit request fails
// with status 1. The controls are a regular skills directory, and a configuration file that is itself a link, which
// still receive their component or entry.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { ANTIGRAVITY, CLAUDE, COPILOT, GEMINI } from "../lib/manage/descriptors.ts";
import { disposeBoxes, newBox, skill, write } from "./lib/overlay-loop-box.ts";
import type { Box } from "./lib/overlay-loop-box.ts";

after(disposeBoxes);

/** A link under HOME at `rel` to an empty directory outside HOME; returns the link and the target's real path. */
function linkHome(b: Box, rel: string): { link: string; target: string } {
  const target = path.join(path.dirname(b.home), "elsewhere", rel.replaceAll("/", "_"));
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(path.join(b.home, rel)), { recursive: true });
  fs.symlinkSync(target, path.join(b.home, rel), "dir");
  return { link: path.join(b.home, rel), target: fs.realpathSync(target) };
}

function warned(b: Box, link: string, target: string): boolean {
  return b.err.some(
    (line) => line.includes("WARNING") && line.includes(link) && line.includes(target),
  );
}

describe("manage, a placement into a CLI home under a link", () => {
  test("claude-skills: a skills directory that is a link receives nothing and the request fails", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.claude/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".claude/skills");
    assert.deepEqual(b.run(CLAUDE, "claude-skills", "alpha"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.deepEqual(b.out, []);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("copilot-skills: a skills directory that is a link receives nothing and the request fails", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.github/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".copilot/skills");
    assert.deepEqual(b.run(COPILOT, "skills", "alpha"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("a CLI home that is a link blocks the install-all request before anything is created inside it", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.claude/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".claude");
    assert.deepEqual(b.run(CLAUDE, "claude-skills"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("copilot mcp-servers: a CLI home that is a link refuses the JSON merge with status 1, and nothing is written", () => {
    const b = newBox();
    write(
      path.join(b.repo, "artifacts/community/mcp-servers/playwright.json"),
      '{"command":"npx"}',
    );
    const { link, target } = linkHome(b, ".copilot");
    assert.deepEqual(b.run(COPILOT, "mcp-servers"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.deepEqual(b.out, [
      `  Skipped: ${path.join(b.home, ".copilot", "mcp-config.json")} (symbolic link on its path)`,
    ]);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("control: a configuration file that is itself a link is still merged through, the target receives the entry", () => {
    const b = newBox();
    write(
      path.join(b.repo, "artifacts/community/mcp-servers/playwright.json"),
      '{"command":"npx"}',
    );
    const target = path.join(path.dirname(b.home), "elsewhere", "mcp-config.json");
    write(target, '{"mcpServers":{}}\n');
    fs.mkdirSync(path.join(b.home, ".copilot"));
    const config = path.join(b.home, ".copilot", "mcp-config.json");
    fs.symlinkSync(target, config);
    assert.deepEqual(b.run(COPILOT, "mcp-servers"), { status: 0, abort: false });
    assert.ok(fs.lstatSync(config).isSymbolicLink());
    assert.match(fs.readFileSync(target, "utf8"), /"playwright"/);
    assert.equal(
      b.err.some((line) => line.includes("WARNING")),
      false,
    );
  });

  test("control: a regular skills directory still receives the component", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.claude/skills/alpha/SKILL.md"), "alpha", true);
    assert.deepEqual(b.run(CLAUDE, "claude-skills", "alpha"), { status: 0, abort: false });
    assert.deepEqual(b.out, ["  Copied: alpha"]);
    assert.ok(fs.existsSync(path.join(b.home, ".claude/skills/alpha/SKILL.md")));
    assert.equal(
      b.err.some((line) => line.includes("WARNING")),
      false,
    );
  });

  test("gemini-skills: a skills directory that is a link receives nothing and the request fails", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.gemini/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".gemini/skills");
    assert.deepEqual(b.run(GEMINI, "skills", "alpha"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("antigravity-skills: a customization skills directory that is a link receives nothing, request fails", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.agents/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".gemini/config/skills");
    assert.deepEqual(b.run(ANTIGRAVITY, "antigravity-skills", "alpha"), { status: 1, abort: true });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("antigravity migration: a superseded home that is a link keeps the framework skill it holds", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.agents/skills/alpha/SKILL.md"), "alpha", true);
    const { link, target } = linkHome(b, ".gemini/antigravity-cli");
    const superseded = path.join(target, "skills/alpha/SKILL.md");
    skill(superseded, "alpha", true);
    assert.deepEqual(b.run(ANTIGRAVITY, "antigravity-skills", "alpha"), {
      status: 0,
      abort: false,
    });
    assert.ok(fs.existsSync(superseded), "the superseded copy is not removed through the link");
    assert.ok(warned(b, link, target), b.err.join("\n"));
  });

  test("control: a regular superseded home loses the framework skill it holds", () => {
    const b = newBox();
    skill(path.join(b.repo, "dist/library/.agents/skills/alpha/SKILL.md"), "alpha", true);
    const superseded = path.join(b.home, ".gemini/antigravity-cli/skills/alpha/SKILL.md");
    skill(superseded, "alpha", true);
    assert.deepEqual(b.run(ANTIGRAVITY, "antigravity-skills", "alpha"), {
      status: 0,
      abort: false,
    });
    assert.equal(fs.existsSync(superseded), false);
  });
});
