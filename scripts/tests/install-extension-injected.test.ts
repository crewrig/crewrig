// install-extension-injected.test.ts — the inputs the install flow injects into the shared installer
// modules (spec 0321 R11): the js-yaml namespace, used in place of `loadDependency("js-yaml")`, and
// the presence predicates of the umbrella, which take the Gemini home they check as an argument. A
// call with no injected namespace loads js-yaml as before. POSIX only: the stub CLIs need the executable
// bit. The tree, render and marketplace inputs are in install-extension-inputs.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import type { EntryInput } from "../lib/extension/entry-ctx.ts";
import type { Env, ExtCtx } from "../lib/extension/types.ts";
import { binaryAvailable, geminiAvailable } from "../lib/install/all.ts";
import type { PluginInputs } from "../lib/install/plugin-common.ts";
import { loadDependency } from "../lib/require-dependency.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { minimalTree, writeTree } from "./lib/extension-trees.ts";
import { createHermeticEnv, writeStub } from "./lib/hermetic-env.ts";
import type { HermeticEnv } from "./lib/hermetic-env.ts";

const NAME = "minimal";
const SKIP = process.platform === "win32" ? "POSIX only: the stub CLI is a shell shim" : false;

const hermetic: HermeticEnv[] = [];
after(() => hermetic.forEach((h) => h.dispose()));

describe("the js-yaml namespace the flow injects (spec 0321 R11)", { skip: SKIP }, () => {
  it("createCtx takes the injected namespace and carries buildRoot, with js-yaml absent", async () => {
    // A fixture without node_modules: `loadDependency("js-yaml")` cannot resolve from it.
    const tree = createFixtureTree({ deps: "no-packages" });
    const file = path.join(tree.root, "scripts", "lib", "extension", "entry-ctx.ts");
    // test-select: loads scripts/lib/extension/entry-ctx.ts
    const { createCtx } = (await import(pathToFileURL(file).href)) as {
      createCtx: (input: EntryInput) => Promise<ExtCtx | null>;
    };
    const err: string[] = [];
    const input: EntryInput = {
      argv: [],
      env: {},
      platform: process.platform,
      entryFile: path.join(tree.root, "scripts", "build-extension.ts"),
      io: { out: () => {}, err: (line) => void err.push(line), errRaw: (t) => void err.push(t) },
    };
    assert.equal(await createCtx(input), null);
    const buildRoot = path.join(os.tmpdir(), "render-root-not-created");
    const ctx = await createCtx({ ...input, yaml: await loadDependency("js-yaml"), buildRoot });
    assert.ok(ctx);
    assert.equal(ctx.buildRoot, buildRoot);
    assert.equal(ctx.repoDir, tree.root);
  });

  it("the copilot installer builds with the namespace it is given, and not without it", async () => {
    const tree = createFixtureTree({ deps: "no-packages" });
    const h = createHermeticEnv({ poisonPython: false });
    hermetic.push(h);
    writeStub(h, "copilot", "exit 0\n");
    const treeDir = path.join(h.root, "archive", "dist", "extensions");
    writeTree(path.join(treeDir, "core", NAME), minimalTree());
    const file = path.join(tree.root, "scripts", "lib", "install", "copilot-plugin.ts");
    // test-select: loads scripts/lib/install/copilot-plugin.ts
    const { installCopilotPlugin: install } = (await import(pathToFileURL(file).href)) as {
      installCopilotPlugin: (input: EntryInput, inputs?: PluginInputs) => Promise<number>;
    };
    const err: string[] = [];
    const input = (yaml?: unknown): EntryInput => ({
      argv: [NAME],
      env: { ...h.env },
      platform: process.platform,
      entryFile: path.join(tree.root, "scripts", "install.ts"),
      io: { out: () => {}, err: (line) => void err.push(line), errRaw: (t) => void err.push(t) },
      yaml,
    });
    const inputs: PluginInputs = { treeDir, renderRoot: path.join(h.root, "render") };
    assert.equal(await install(input(), inputs), 1);
    assert.match(err.join("\n"), /'js-yaml'/);
    assert.equal(await install(input(await loadDependency("js-yaml")), inputs), 0);
    assert.ok(fs.existsSync(path.join(h.root, "render", NAME, "plugin.json")));
  });
});

describe("presence predicates with the home given (spec 0321 R11)", { skip: SKIP }, () => {
  it("gemini counts the home it is given, never GEMINI_HOME; a CLI counts its PATH", () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "install-presence-")));
    try {
      const existing = path.join(dir, "home-gemini");
      fs.mkdirSync(existing);
      const env: Env = { PATH: dir, GEMINI_HOME: existing };
      assert.equal(geminiAvailable(env, existing), true);
      const missing = path.join(dir, "absent");
      assert.equal(
        geminiAvailable(env, missing),
        `neither '${missing}' directory nor 'gemini' CLI binary found`,
      );
      fs.writeFileSync(path.join(dir, "copilot"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      assert.equal(binaryAvailable("copilot", { PATH: dir }), true);
      assert.equal(binaryAvailable("agy", { PATH: dir }), "'agy' CLI binary not found in PATH");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
