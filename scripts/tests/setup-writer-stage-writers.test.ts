// setup-writer-stage-writers.test.ts — the R35 writers place through a private stage: a link at an agent
// destination or a dangling link at the Copilot settings path is replaced, never written through
// (S3, S5); a failed copy leaves no partial tree and no stage leftover (S4); the Gemini tier path
// masks like the Claude one (S6). Spec 0255 delta-05 R35, ticket #2272. Temporary directories only,
// placements under `process.umask(0)`. Imports no `placeMasked`: it observes the writers.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { installAntigravityTier } from "../lib/setup/antigravity-tier.ts";
import { copilotSteps } from "../lib/setup/steps-copilot.ts";
import { installTierToHome } from "../lib/setup/tier-install.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";
import { descriptor, run, sandbox, useSandbox } from "./setup-flow-fixtures.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const ROOT = process.getuid?.() === 0;

let base: string;
let home: string;
let repo: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "writer-stage-")));
  home = path.join(base, "home");
  repo = path.join(base, "repo");
  fs.mkdirSync(home);
  fs.mkdirSync(repo);
});
afterEach(() => {
  // an unreadable fixture file must not block the cleanup
  fs.rmSync(base, { recursive: true, force: true });
});

const ctx = (): TierCtx => ({
  io: { out: () => {}, err: () => {}, errRaw: () => {} },
  env: { HOME: home },
  platform: process.platform,
  link: false,
  home,
  repoDir: repo,
});

const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const leftovers = (d: string): string[] =>
  fs.existsSync(d) ? fs.readdirSync(d).filter((n) => n.includes(".crewrig-stage-")) : [];

function umaskZero(fn: () => void): void {
  const previous = process.umask(0);
  try {
    fn();
  } finally {
    process.umask(previous);
  }
}

function put(p: string, bits: number, text = "content\n"): string {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  fs.chmodSync(p, bits);
  return p;
}

const staged = (root: string, ...rel: string[]): string =>
  path.join(repo, "dist", "library", root, ...rel);

const installClaude = (): void => installTierToHome({ ctx: ctx(), cli: "claude", tier: "library" });
const installGemini = (): void => installTierToHome({ ctx: ctx(), cli: "gemini", tier: "library" });

describe("link at an agent destination is replaced (S3)", { skip: SKIP }, () => {
  const cases = [
    ["Claude", ".claude", installClaude],
    ["Gemini", ".gemini", installGemini],
  ] as const;
  for (const [label, dotdir, install] of cases) {
    test(`${label}: a link at the agent destination becomes a regular file, its target untouched`, () => {
      put(staged(dotdir, "agents", "dev.md"), 0o664, "agent bytes\n");
      const outside = put(path.join(base, "outside", "target.md"), 0o644, "outside bytes\n");
      const dest = path.join(home, dotdir, "agents", "dev.md");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.symlinkSync(outside, dest);
      umaskZero(install);
      assert.ok(fs.lstatSync(dest).isFile());
      assert.equal(mode(dest), 0o664 & 0o755);
      assert.equal(fs.readFileSync(dest, "utf8"), "agent bytes\n");
      assert.equal(fs.readFileSync(outside, "utf8"), "outside bytes\n");
      assert.equal(mode(outside), 0o644);
      assert.deepEqual(leftovers(path.dirname(dest)), []);
    });
    test(`${label}: a real directory at the agent file name fails the install and is kept`, () => {
      put(staged(dotdir, "agents", "dev.md"), 0o664, "agent bytes\n");
      const dir = path.join(home, dotdir, "agents", "dev.md");
      put(path.join(dir, "user.txt"), 0o644, "keep\n");
      assert.throws(() => umaskZero(install), /is a directory/);
      assert.equal(fs.readFileSync(path.join(dir, "user.txt"), "utf8"), "keep\n");
    });
  }
});

describe("Gemini tier path masks like Claude (S6)", { skip: SKIP }, () => {
  test("skill files 0666 land 0644, a 0777 directory 0755, a 0755 script stays 0755", () => {
    const root = staged(".gemini", "skills", "alpha");
    put(path.join(root, "SKILL.md"), 0o666);
    put(path.join(root, "sub", "run.sh"), 0o755);
    fs.chmodSync(path.join(root, "sub"), 0o777);
    fs.chmodSync(root, 0o777);
    umaskZero(installGemini);
    const dest = path.join(home, ".gemini", "skills", "alpha");
    assert.equal(mode(path.join(dest, "SKILL.md")), 0o644);
    assert.equal(mode(path.join(dest, "sub")), 0o755);
    assert.equal(mode(dest), 0o755);
    assert.equal(mode(path.join(dest, "sub", "run.sh")), 0o755);
    assert.deepEqual(leftovers(path.dirname(dest)), []);
  });

  test("agents 0666 land 0644 and a 0755 agent stays 0755", () => {
    put(staged(".gemini", "agents", "a.md"), 0o666);
    put(staged(".gemini", "agents", "b.md"), 0o755);
    umaskZero(installGemini);
    assert.equal(mode(path.join(home, ".gemini", "agents", "a.md")), 0o644);
    assert.equal(mode(path.join(home, ".gemini", "agents", "b.md")), 0o755);
    assert.deepEqual(leftovers(path.join(home, ".gemini", "agents")), []);
  });
});

describe("a failed copy leaves no partial tree (S4)", { skip: SKIP || ROOT }, () => {
  function unreadableSkill(root: string): void {
    put(path.join(staged(root, "skills", "alpha"), "SKILL.md"), 0o644);
    put(path.join(staged(root, "skills", "alpha"), "zz-secret.txt"), 0o000);
  }

  test("Antigravity: a skill with an unreadable file is reported missing, nothing at its path", () => {
    unreadableSkill(".agents");
    const err: string[] = [];
    const c = {
      ...ctx(),
      io: { out: () => {}, err: (l: string) => err.push(l), errRaw: () => {} },
    };
    let status = -1;
    umaskZero(() => void (status = installAntigravityTier(c, "library")));
    const skills = path.join(home, ".gemini", "config", "skills");
    assert.equal(status, 1);
    assert.equal(fs.existsSync(path.join(skills, "alpha")), false);
    assert.ok(err.some((l) => l.includes("skill library/alpha")));
    assert.deepEqual(leftovers(skills), []);
  });

  test("tier-install: an unreadable skill file leaves no partial tree at the final path", () => {
    unreadableSkill(".claude");
    const skills = path.join(home, ".claude", "skills");
    umaskZero(() => {
      try {
        installClaude();
      } catch {
        // whether the error propagates is the writer's contract; the final path is what is asserted
      }
    });
    assert.equal(fs.existsSync(path.join(skills, "alpha")), false);
    assert.deepEqual(leftovers(skills), []);
  });
});

describe("Copilot settings at a dangling link (S5)", { skip: SKIP }, () => {
  useSandbox();
  test("a dangling link at settings.json is replaced by the masked template, its target not created", async () => {
    put(path.join(sandbox.tmp, "config/copilot/settings.json.template"), 0o666, "{}\n");
    const target = path.join(base, "elsewhere", "created.json");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const settings = path.join(sandbox.tmp, ".github", "copilot", "settings.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.symlinkSync(target, settings);
    const flow = descriptor(["copilot-workspace-files"], "copilot");
    const steps = { "copilot-workspace-files": copilotSteps["copilot-workspace-files"] };
    const previous = process.umask(0);
    try {
      assert.equal((await run(flow, steps)).status, 0);
    } finally {
      process.umask(previous);
    }
    assert.ok(fs.lstatSync(settings).isFile());
    assert.equal(mode(settings), 0o644);
    assert.equal(fs.readFileSync(settings, "utf8"), "{}\n");
    assert.equal(fs.existsSync(target), false);
    assert.deepEqual(leftovers(path.dirname(settings)), []);
  });

  test("a real directory at settings.json fails closed and is kept", async () => {
    put(path.join(sandbox.tmp, "config/copilot/settings.json.template"), 0o666, "{}\n");
    const settings = path.join(sandbox.tmp, ".github", "copilot", "settings.json");
    put(path.join(settings, "user.txt"), 0o644, "keep\n");
    const steps = { "copilot-workspace-files": copilotSteps["copilot-workspace-files"] };
    const result = await run(descriptor(["copilot-workspace-files"], "copilot"), steps);
    assert.equal(result.status, 1);
    assert.match(result.err, /is a directory/);
    assert.equal(fs.readFileSync(path.join(settings, "user.txt"), "utf8"), "keep\n");
    assert.deepEqual(leftovers(path.dirname(settings)), []);
  });
});
