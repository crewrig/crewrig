// setup-tier-install-copilot-agents.test.ts — the Copilot agents of installTierToHome
// (scripts/lib/setup/tier-install.ts, spec 0258 R42 and R43 d) against temporary directories
// (never the real home). Split from setup-tier-install.test.ts to stay under the 300-line limit.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { installTierToHome } from "../lib/setup/tier-install.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";

let base: string;
let home: string;
let repo: string;
let out: string[];

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "setup-tier-copilot-agents-")));
  home = path.join(base, "home");
  repo = path.join(base, "repo");
  fs.mkdirSync(home);
  fs.mkdirSync(repo);
  out = [];
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

function ctxOf(): TierCtx {
  const io = { out: (l: string) => out.push(l), err: () => {}, errRaw: () => {} };
  return { io, env: {}, platform: process.platform, link: false, home, repoDir: repo };
}

function put(file: string, text = "x\n"): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function stage(tier: string, root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files))
    put(path.join(repo, "dist", tier, root, rel), text);
}

describe("installTierToHome, Copilot agents", () => {
  it("installs a tier compiled with agents alone and creates no skills directory", () => {
    stage("community", ".github", { "agents/a.md": "a\n" });
    installTierToHome({ ctx: ctxOf(), cli: "copilot", tier: "community" });
    assert.deepEqual(out, ["  Installed agent: community/a.md -> ~/.copilot/agents/a.md"]);
    assert.equal(fs.existsSync(path.join(home, ".copilot/skills")), false);
    assert.equal(fs.readFileSync(path.join(home, ".copilot/agents/a.md"), "utf8"), "a\n");
  });
  it("a skills-only Copilot tier creates no ~/.copilot/agents directory (spec 0258 R43 d)", () => {
    stage("library", ".github", { "skills/s/SKILL.md": "s\n" });
    installTierToHome({ ctx: ctxOf(), cli: "copilot", tier: "library" });
    assert.deepEqual(out, ["  Copied dir: library/s -> ~/.copilot/skills/s"]);
    assert.equal(fs.existsSync(path.join(home, ".copilot/agents")), false);
  });
  it("leaves an agent already in ~/.copilot/agents that the tier does not ship untouched (spec 0258 R42)", () => {
    put(path.join(home, ".copilot/agents/mine.md"), "mine\n");
    stage("library", ".github", { "skills/s/SKILL.md": "s\n" });
    installTierToHome({ ctx: ctxOf(), cli: "copilot", tier: "library" });
    assert.equal(fs.readFileSync(path.join(home, ".copilot/agents/mine.md"), "utf8"), "mine\n");
    assert.deepEqual(out, ["  Copied dir: library/s -> ~/.copilot/skills/s"]);
  });
  it("an agent the tier ships is placed beside an unrelated agent, which stays untouched", () => {
    put(path.join(home, ".copilot/agents/mine.md"), "mine\n");
    stage("library", ".github", { "skills/s/SKILL.md": "s\n", "agents/a.md": "a\n" });
    installTierToHome({ ctx: ctxOf(), cli: "copilot", tier: "library" });
    assert.equal(fs.readFileSync(path.join(home, ".copilot/agents/mine.md"), "utf8"), "mine\n");
    assert.equal(fs.readFileSync(path.join(home, ".copilot/agents/a.md"), "utf8"), "a\n");
  });
});
