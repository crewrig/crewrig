// install-extension-inputs.test.ts — the optional inputs the install flow passes to the shared installer
// modules (spec 0321 R11, R12): the tree directory, the render root, the Claude marketplace home and
// name, and a stale render left by a crashed run. A call that passes none of them is the fork mode's
// call and keeps its values (the first suite). POSIX only: the assistants are shell stubs on a
// hermetic PATH. The injected js-yaml namespace and the umbrella's presence predicates are in
// install-extension-injected.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";

import type { EntryInput } from "../lib/extension/entry-ctx.ts";
import type { Env, Io } from "../lib/extension/types.ts";
import { installAntigravityExtension } from "../lib/install/antigravity-plugin.ts";
import { installClaudePlugin } from "../lib/install/claude-plugin.ts";
import { installCopilotPlugin } from "../lib/install/copilot-plugin.ts";
import type { InstallCtx } from "../lib/install/ctx.ts";
import { installOne } from "../lib/install/extension.ts";
import type { ExtensionInputs } from "../lib/install/extension.ts";
import type { PluginInputs } from "../lib/install/plugin-common.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import type { FixtureTree } from "./lib/build-fixture-tree.ts";
import { minimalTree, writeTree } from "./lib/extension-trees.ts";
import { createHermeticEnv, writeStub } from "./lib/hermetic-env.ts";
import type { HermeticEnv } from "./lib/hermetic-env.ts";

const NAME = "minimal";
const MARKER = "STALE-RENDER";
const SKIP = process.platform === "win32" ? "POSIX only: the stub CLIs are shell shims" : false;

const hermetic: HermeticEnv[] = [];
after(() => hermetic.forEach((h) => h.dispose()));

interface Rig {
  /** A repository with no `extensions/` tree: the fork mode finds nothing in it. */
  readonly repo: FixtureTree;
  readonly h: HermeticEnv;
  readonly config: string;
  /** The tiers the flow reads, outside the repository: `<treeDir>/core/<name>`. */
  readonly treeDir: string;
  readonly env: Env;
  readonly io: Io;
  readonly err: string[];
  /** The argument lines a stub CLI logged, one per call. */
  calls(cli: string): string[];
}

/** `claude`, `copilot` and `agy` stubs on the PATH, each logging its argv; `CLAUDE_CONFIG_DIR` set. */
function rig(): Rig {
  const repo = createFixtureTree();
  const h = createHermeticEnv({ poisonPython: false });
  hermetic.push(h);
  for (const cli of ["claude", "copilot", "agy"]) {
    writeStub(h, cli, `printf '%s\\n' "$*" >> '${h.root}/${cli}.argv'\nexit 0\n`);
  }
  const config = path.join(h.root, "cfg");
  fs.mkdirSync(config);
  const err: string[] = [];
  const io: Io = {
    out: () => {},
    err: (line) => void err.push(line),
    errRaw: (text) => void err.push(text),
  };
  const calls = (cli: string): string[] => {
    const log = `${h.root}/${cli}.argv`;
    if (!fs.existsSync(log)) return [];
    return fs
      .readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line !== "");
  };
  return {
    repo,
    h,
    config,
    treeDir: path.join(h.root, "archive", "dist", "extensions"),
    env: { ...h.env, HOME: h.home, USERPROFILE: h.home, CLAUDE_CONFIG_DIR: config },
    io,
    err,
    calls,
  };
}

const entry = (r: Rig): EntryInput => ({
  argv: [NAME],
  env: r.env,
  platform: process.platform,
  entryFile: path.join(r.repo.root, "scripts", "install.ts"),
  io: r.io,
});

const ctxOf = (r: Rig, env: Env = r.env): InstallCtx => ({
  io: r.io,
  env,
  platform: process.platform,
  home: r.h.home,
  repoDir: r.repo.root,
});

const stage = (r: Rig): void => writeTree(path.join(r.treeDir, "core", NAME), minimalTree());

/** A render a crashed run left behind: a marker file, and one nested. */
function plant(dir: string): void {
  fs.mkdirSync(path.join(dir, "nested"), { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), "stale\n");
  fs.writeFileSync(path.join(dir, "nested", MARKER), "stale\n");
}

const hasMarker = (dir: string): boolean =>
  fs.existsSync(path.join(dir, MARKER)) || fs.existsSync(path.join(dir, "nested", MARKER));

/** The name and the plugin names of the Claude Code marketplace held at `home`. */
function market(home: string): { name: string; plugins: string[] } {
  const doc = JSON.parse(
    fs.readFileSync(path.join(home, ".claude-plugin", "marketplace.json"), "utf8"),
  ) as { name: string; plugins: { name: string }[] };
  return { name: doc.name, plugins: doc.plugins.map((p) => p.name) };
}

describe("a call with no input keeps the fork mode's values", { skip: SKIP }, () => {
  it("copilot renders into dist-copilot-plugin under the repository", async () => {
    const r = rig();
    writeTree(path.join(r.repo.root, "extensions", "core", NAME), minimalTree());
    const render = path.join(r.repo.root, "dist-copilot-plugin", NAME);
    assert.equal(await installCopilotPlugin(entry(r)), 0);
    assert.ok(fs.existsSync(path.join(render, "plugin.json")));
    assert.deepEqual(r.calls("copilot"), [`plugin install ${render}`]);
  });

  it("antigravity renders into dist-antigravity-plugin under the repository", async () => {
    const r = rig();
    writeTree(path.join(r.repo.root, "extensions", "core", NAME), minimalTree());
    const render = path.join(r.repo.root, "dist-antigravity-plugin", NAME);
    assert.equal(await installAntigravityExtension(entry(r)), 0);
    assert.ok(fs.existsSync(path.join(render, "plugin.json")));
    assert.deepEqual(r.calls("agy"), [`plugin install ${render}`]);
  });

  it("claude uses local-marketplace of CLAUDE_CONFIG_DIR, named <folder>-local", async () => {
    const r = rig();
    writeTree(path.join(r.repo.root, "extensions", "core", NAME), minimalTree());
    const home = path.join(r.config, "local-marketplace");
    const name = `${path.basename(r.repo.root)}-local`;
    assert.equal(await installClaudePlugin(entry(r)), 0);
    assert.deepEqual(market(home), { name, plugins: [NAME] });
    assert.deepEqual(r.calls("claude"), [
      `plugin marketplace add ${home} --scope user`,
      `plugin install ${NAME}@${name} --scope user`,
    ]);
  });

  it("gemini finds no extension the repository does not hold, and places nothing", async () => {
    const r = rig();
    assert.equal(await installOne(ctxOf(r), NAME, "install", []), 1);
    assert.deepEqual(r.err, [`Error: extension '${NAME}' not found.`]);
    assert.equal(fs.existsSync(path.join(r.h.home, ".gemini", "extensions", NAME)), false);
  });
});

describe(
  "tree directory, render root, marketplace home and name (spec 0321 R11)",
  { skip: SKIP },
  () => {
    it("copilot renders from the tree directory into the render root only", async () => {
      const r = rig();
      stage(r);
      const root = path.join(r.h.root, "render", "copilot");
      const inputs: PluginInputs = { treeDir: r.treeDir, renderRoot: root };
      assert.equal(await installCopilotPlugin(entry(r), inputs), 0);
      assert.ok(fs.existsSync(path.join(root, NAME, "plugin.json")));
      assert.deepEqual(r.calls("copilot"), [`plugin install ${path.join(root, NAME)}`]);
      assert.equal(fs.existsSync(path.join(r.repo.root, "dist-copilot-plugin")), false);
    });

    it("antigravity runs agy on the render root and writes nothing in the repository", async () => {
      const r = rig();
      stage(r);
      const root = path.join(r.h.root, "render", "antigravity");
      const inputs: PluginInputs = { treeDir: r.treeDir, renderRoot: root };
      assert.equal(await installAntigravityExtension(entry(r), inputs), 0);
      assert.ok(fs.existsSync(path.join(root, NAME, "plugin.json")));
      assert.deepEqual(r.calls("agy"), [`plugin install ${path.join(root, NAME)}`]);
      assert.equal(fs.existsSync(path.join(r.repo.root, "dist-antigravity-plugin")), false);
    });

    it("claude registers its own marketplace, the fork marketplace stays byte-identical", async () => {
      const r = rig();
      stage(r);
      const fork = path.join(r.config, "local-marketplace");
      writeTree(fork, { ".claude-plugin/marketplace.json": "fork marketplace\n" });
      const home = path.join(r.h.home, ".crewrig", "claude-marketplace");
      const inputs: PluginInputs = {
        treeDir: r.treeDir,
        marketHome: home,
        marketName: "crewrig-launcher",
      };
      assert.equal(await installClaudePlugin(entry(r), inputs), 0);
      assert.deepEqual(market(home), { name: "crewrig-launcher", plugins: [NAME] });
      assert.ok(fs.existsSync(path.join(home, NAME, ".claude-plugin", "plugin.json")));
      assert.deepEqual(r.calls("claude"), [
        `plugin marketplace add ${home} --scope user`,
        `plugin install ${NAME}@crewrig-launcher --scope user`,
      ]);
      const forkFile = path.join(fork, ".claude-plugin", "marketplace.json");
      assert.equal(fs.readFileSync(forkFile, "utf8"), "fork marketplace\n");
      assert.equal(fs.existsSync(path.join(fork, NAME)), false);
    });

    it("gemini copies the build from the build root, and never reads GEMINI_HOME", async () => {
      const r = rig();
      stage(r);
      const buildRoot = path.join(r.h.root, "render", "gemini");
      const other = path.join(r.h.root, "other-gemini");
      const inputs: ExtensionInputs = { treeDir: r.treeDir, buildRoot };
      const placed = path.join(r.h.home, ".gemini", "extensions", NAME);
      const ctx = ctxOf(r, { ...r.env, GEMINI_HOME: other });
      assert.equal(await installOne(ctx, NAME, "install", [], inputs), 0);
      const built = path.join(buildRoot, "build", "extensions", NAME);
      assert.ok(fs.existsSync(path.join(built, "gemini-extension.json")));
      assert.ok(fs.existsSync(path.join(placed, "gemini-extension.json")));
      assert.equal(fs.lstatSync(placed).isSymbolicLink(), false);
      assert.equal(fs.existsSync(other), false);
      assert.equal(fs.existsSync(path.join(r.repo.root, "build")), false);
    });
  },
);

describe(
  "a stale render of a crashed run is replaced, never kept (spec 0321 R12)",
  { skip: SKIP },
  () => {
    it("copilot", async () => {
      const r = rig();
      stage(r);
      const root = path.join(r.h.root, "render", "copilot");
      plant(path.join(root, NAME));
      const inputs: PluginInputs = { treeDir: r.treeDir, renderRoot: root };
      assert.equal(await installCopilotPlugin(entry(r), inputs), 0);
      assert.equal(hasMarker(path.join(root, NAME)), false);
      assert.ok(fs.existsSync(path.join(root, NAME, "plugin.json")));
    });

    it("antigravity", async () => {
      const r = rig();
      stage(r);
      const root = path.join(r.h.root, "render", "antigravity");
      plant(path.join(root, NAME));
      const inputs: PluginInputs = { treeDir: r.treeDir, renderRoot: root };
      assert.equal(await installAntigravityExtension(entry(r), inputs), 0);
      assert.equal(hasMarker(path.join(root, NAME)), false);
      assert.ok(fs.existsSync(path.join(root, NAME, "plugin.json")));
    });

    it("claude, in its persistent marketplace home", async () => {
      const r = rig();
      stage(r);
      const home = path.join(r.h.root, "marketplace");
      plant(path.join(home, NAME));
      const inputs: PluginInputs = {
        treeDir: r.treeDir,
        marketHome: home,
        marketName: "crewrig-launcher",
      };
      assert.equal(await installClaudePlugin(entry(r), inputs), 0);
      assert.equal(hasMarker(path.join(home, NAME)), false);
      assert.ok(fs.existsSync(path.join(home, NAME, ".claude-plugin", "plugin.json")));
    });

    it("gemini, in the build root and in the copy placed under <home>/.gemini", async () => {
      const r = rig();
      stage(r);
      const buildRoot = path.join(r.h.root, "render", "gemini");
      const built = path.join(buildRoot, "build", "extensions", NAME);
      plant(built);
      const inputs: ExtensionInputs = { treeDir: r.treeDir, buildRoot };
      assert.equal(await installOne(ctxOf(r), NAME, "install", [], inputs), 0);
      assert.equal(hasMarker(built), false);
      assert.equal(hasMarker(path.join(r.h.home, ".gemini", "extensions", NAME)), false);
    });
  },
);
