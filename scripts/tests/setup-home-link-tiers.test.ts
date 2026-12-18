// setup-home-link-tiers.test.ts — a symbolic link on the way to a CLI home, skills or agents directory is never
// written through by the tier installs (issue #2341): installTierToHome (Claude, Gemini, Copilot) and
// installAntigravityTier, against temporary directories with the link target outside HOME. Each case has a
// regular directory beside it as its control. The authored JSON merge route, a configuration write (issue #2347),
// is covered at the end. The rules and instructions cases are in setup-home-link-rules.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  installAntigravityTier,
  migrateSupersededPlacement,
} from "../lib/setup/antigravity-tier.ts";
import { newPlacementLog, sourceKey } from "../lib/setup/install-record.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import { installTierToHome } from "../lib/setup/tier-install.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";
import { linkUnder, put as putFile } from "./setup-home-link-fixtures.ts";

/** The staging root of each CLI (tier-build.ts), the directories a tier installs into, and the one a link replaces. */
const ROOTS = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".github",
  antigravity: ".agents",
} as const;
const DIRS = {
  claude: { cliHome: ".claude", skills: ".claude/skills", agents: ".claude/agents" },
  gemini: { cliHome: ".gemini", skills: ".gemini/skills", agents: ".gemini/agents" },
  copilot: { cliHome: ".copilot", skills: ".copilot/skills", agents: ".copilot/agents" },
  antigravity: {
    cliHome: ".gemini",
    skills: ".gemini/config/skills",
    agents: ".gemini/config/agents",
  },
} as const;

let base: string;
let home: string;
let repo: string;
let elsewhere: string;
let out: string[];
let err: string[];

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "setup-home-link-tiers-")));
  home = path.join(base, "home");
  repo = path.join(base, "repo");
  elsewhere = path.join(base, "elsewhere");
  for (const dir of [home, repo, elsewhere]) fs.mkdirSync(dir);
  out = [];
  err = [];
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

/**
 * The run's context. An organization is set so that the library tier's placements are recorded (as protected paths):
 * without one, noteTierPlacement records nothing and "no placement recorded" could not fail.
 */
function ctxOf(sources?: ReadonlyMap<string, string>): TierCtx {
  const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l), errRaw: () => {} };
  return {
    io,
    env: {},
    platform: process.platform,
    link: false,
    home,
    repoDir: repo,
    org: {
      dir: repo,
      staging: path.join(base, "staging"),
      ...(sources === undefined ? {} : { sources }),
    },
    placements: newPlacementLog(),
  };
}

/** The placements the run recorded or protected in the install record. */
function recorded(ctx: TierCtx): number {
  return (ctx.placements?.noted.size ?? 0) + (ctx.placements?.protectedPaths.size ?? 0);
}

const put = (file: string, text = "x\n"): void => putFile(file, text);

function stage(tier: string, cli: keyof typeof ROOTS, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files))
    put(path.join(repo, "dist", tier, ROOTS[cli], rel), text);
}

/** A link under HOME at `rel` to an empty directory outside HOME (`elsewhere`); see `linkUnder`. */
const linkHome = (rel: string): { link: string; target: string } => linkUnder(home, base, rel);

/** The warning names the link under HOME and its resolved target. */
function assertWarned(link: string, target: string): void {
  const text = err.join("\n");
  assert.match(text, /WARNING/);
  assert.ok(text.includes(link), `the warning names ${link}:\n${text}`);
  assert.ok(text.includes(target), `the warning names ${target}:\n${text}`);
}

const POSIX = {
  skip: process.platform === "win32" ? "symbolic links need the privilege on Windows" : false,
};

for (const cli of ["claude", "gemini", "copilot"] as const) {
  describe(`installTierToHome, ${cli}, a link on the way to a placement directory`, POSIX, () => {
    it("an agents directory that is a link receives nothing, names its target and records nothing", () => {
      const { link, target } = linkHome(DIRS[cli].agents);
      stage("library", cli, { "agents/a.md": "a\n" });
      const ctx = ctxOf();
      installTierToHome({ ctx, cli, tier: "library" });
      assert.deepEqual(fs.readdirSync(target), []);
      assert.equal(
        out.some((line) => line.includes("Installed agent")),
        false,
      );
      assertWarned(link, target);
      assert.equal(recorded(ctx), 0);
    });

    it("a skills directory that is a link receives nothing", () => {
      const { link, target } = linkHome(DIRS[cli].skills);
      stage("library", cli, { "skills/s/SKILL.md": "s\n" });
      const ctx = ctxOf();
      installTierToHome({ ctx, cli, tier: "library" });
      assert.deepEqual(fs.readdirSync(target), []);
      assertWarned(link, target);
      assert.equal(recorded(ctx), 0);
    });

    it("a regular agents directory still installs beside a linked skills directory (control)", () => {
      const { target } = linkHome(DIRS[cli].skills);
      stage("library", cli, { "skills/s/SKILL.md": "s\n", "agents/a.md": "a\n" });
      const ctx = ctxOf();
      installTierToHome({ ctx, cli, tier: "library" });
      assert.deepEqual(fs.readdirSync(target), []);
      assert.equal(fs.readFileSync(path.join(home, DIRS[cli].agents, "a.md"), "utf8"), "a\n");
      assert.equal(recorded(ctx), 1);
    });

    it("a CLI home that is a link blocks every placement under it", () => {
      const { link, target } = linkHome(DIRS[cli].cliHome);
      stage("library", cli, { "skills/s/SKILL.md": "s\n", "agents/a.md": "a\n" });
      const ctx = ctxOf();
      installTierToHome({ ctx, cli, tier: "library" });
      assert.deepEqual(fs.readdirSync(target), []);
      assertWarned(link, target);
      assert.equal(recorded(ctx), 0);
    });
  });
}

describe("installAntigravityTier, a link on the way to a placement directory", POSIX, () => {
  it("a config agents directory that is a link receives nothing, names its target and records nothing", () => {
    const { link, target } = linkHome(DIRS.antigravity.agents);
    stage("library", "antigravity", { "agents/a.md": "a\n" });
    const ctx = ctxOf();
    assert.equal(installAntigravityTier(ctx, "library"), 0);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.equal(
      out.some((line) => line.includes("Installed agent")),
      false,
    );
    assertWarned(link, target);
    assert.equal(ctx.placements?.noted.size, 0);
  });

  it("a link on .gemini/config, an intermediate segment of both placements, blocks skills and agents", () => {
    const { link, target } = linkHome(".gemini/config");
    stage("library", "antigravity", { "skills/s/SKILL.md": "s\n", "agents/a.md": "a\n" });
    const ctx = ctxOf();
    assert.equal(installAntigravityTier(ctx, "library"), 0);
    assert.deepEqual(fs.readdirSync(target), []);
    assertWarned(link, target);
    assert.equal(ctx.placements?.noted.size, 0);
  });

  it("a config skills directory that is a link receives nothing and names its target", () => {
    const { link, target } = linkHome(DIRS.antigravity.skills);
    stage("library", "antigravity", { "skills/s/SKILL.md": "s\n" });
    const ctx = ctxOf();
    assert.equal(installAntigravityTier(ctx, "library"), 0);
    assert.deepEqual(fs.readdirSync(target), []);
    assertWarned(link, target);
    assert.equal(recorded(ctx), 0);
  });

  it("regular skills still install beside a linked agents directory (control)", () => {
    const { target } = linkHome(DIRS.antigravity.agents);
    stage("library", "antigravity", { "skills/s/SKILL.md": "s\n", "agents/a.md": "a\n" });
    const ctx = ctxOf();
    assert.equal(installAntigravityTier(ctx, "library"), 0);
    assert.deepEqual(fs.readdirSync(target), []);
    assert.equal(fs.existsSync(path.join(home, DIRS.antigravity.skills, "s", "SKILL.md")), true);
    assert.equal(recorded(ctx), 1);
  });
});

/** The organization's source of the compiled command `init`: a staged route records a placement only with it. */
function commandSources(): ReadonlyMap<string, string> {
  const source = path.join(repo, "artifacts", "library", "commands", "init.md");
  return new Map([[sourceKey("library", "skill", "init"), source]]);
}

describe("installAuthoredTypes, a link on the way to the authored place route", POSIX, () => {
  it("gemini: a commands directory that is a link receives no compiled command and records none", () => {
    const { link, target } = linkHome(".gemini/commands");
    stage("library", "gemini", { "commands/init.toml": "x\n" });
    const ctx = ctxOf(commandSources());
    installAuthoredTypes({ ctx, cli: "gemini", tier: "library" });
    assert.deepEqual(fs.readdirSync(target), []);
    assertWarned(link, target);
    assert.equal(recorded(ctx), 0);
  });

  it("control: a regular commands directory still receives the compiled command, and it is recorded", () => {
    stage("library", "gemini", { "commands/init.toml": "x\n" });
    const ctx = ctxOf(commandSources());
    installAuthoredTypes({ ctx, cli: "gemini", tier: "library" });
    assert.equal(
      fs.readFileSync(path.join(home, ".gemini", "commands", "init.toml"), "utf8"),
      "x\n",
    );
    assert.equal(recorded(ctx), 1);
  });
});

describe("installAuthoredTypes, a link on the way to the authored JSON merge route", POSIX, () => {
  const declaration = (): void =>
    put(
      path.join(repo, "artifacts", "library", "mcp-servers", "acme.json"),
      '{"command":"node"}\n',
    );

  it("gemini: a CLI home that is a link receives no entry, no backup and records no entry, and its file is listed once", () => {
    const { link, target } = linkHome(".gemini");
    declaration();
    put(
      path.join(repo, "artifacts", "library", "mcp-servers", "beta.json"),
      '{"command":"node"}\n',
    );
    const ctx = ctxOf();
    const backedUp = new Set<string>();
    installAuthoredTypes({ ctx, cli: "gemini", tier: "library", backedUp });
    assert.deepEqual(fs.readdirSync(target), []);
    assert.deepEqual(out, [
      `  Skipped: ${path.join(home, ".gemini", "settings.json")} (symbolic link on its path)`,
    ]);
    assertWarned(link, target);
    assert.equal(recorded(ctx), 0);
    assert.equal(backedUp.size, 0);
  });

  it("control: a regular CLI home still receives the entry, which is backed up and recorded", () => {
    declaration();
    const ctx = ctxOf();
    const backedUp = new Set<string>();
    installAuthoredTypes({ ctx, cli: "gemini", tier: "library", backedUp });
    const settings = JSON.parse(
      fs.readFileSync(path.join(home, ".gemini", "settings.json"), "utf8"),
    ) as { mcpServers: Record<string, unknown> };
    assert.deepEqual(Object.keys(settings.mcpServers), ["acme"]);
    assert.equal(recorded(ctx), 1);
    assert.equal(backedUp.size, 1);
  });
});

describe("migrateSupersededPlacement, a link on the superseded Antigravity home", POSIX, () => {
  /** A framework skill that the library serves, and its superseded copy under `root` with the provenance it carries. */
  function supersededCopy(root: string): string {
    put(
      path.join(repo, "artifacts", "library", "skills", "alpha", "SKILL.md"),
      "---\nname: alpha\n---\n",
    );
    const file = path.join(root, "skills", "alpha", "SKILL.md");
    put(
      file,
      '---\nname: alpha\nmetadata:\n  provenance:\n    canonical: "https://example.test/x"\n---\n',
    );
    return file;
  }

  it("a superseded home that is a link keeps the framework skill it holds", () => {
    const { link, target } = linkHome(".gemini/antigravity-cli");
    const file = supersededCopy(target);
    migrateSupersededPlacement(ctxOf());
    assert.equal(fs.existsSync(file), true);
    assertWarned(link, target);
  });

  it("control: a regular superseded home loses the framework skill it holds", () => {
    const file = supersededCopy(path.join(home, ".gemini", "antigravity-cli"));
    migrateSupersededPlacement(ctxOf());
    assert.equal(fs.existsSync(file), false);
  });
});
