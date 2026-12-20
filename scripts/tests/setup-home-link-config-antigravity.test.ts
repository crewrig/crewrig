// setup-home-link-config-antigravity.test.ts — the Antigravity hook and statusline writers under a symbolic link on the way
// from HOME (issue #2347): the transcript-hook deployment, the in-place rewrite of the installed hooks, and the usage
// capture step with its statusline migration. Each writer returns before its write: nothing is made, rewritten or backed
// up through the link, the link is named once and each file once, and the run exits 0. Each group has a control under a
// regular folder. The general groups are in setup-home-link-config.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  agyPaths,
  deployAntigravityTranscriptHooks,
  type AgyCtx,
} from "../lib/setup/antigravity-hooks.ts";
import { rewriteInstalledAntigravityHooks } from "../lib/setup/antigravity-hooks-rewrite.ts";
import { migrateInstalledStatusline } from "../lib/setup/antigravity-statusline.ts";
import { agyUsageCapture } from "../lib/setup/steps-agy.ts";
import type { Spawner } from "../lib/setup/context.ts";
import { pretty } from "./lib/usage-capture-rig.ts";
import { harness, type Harness } from "./setup-mcp-claude-gemini-fixtures.ts";
import {
  assertSkipped,
  joined,
  linkUnder,
  okSpawn,
  put,
  removeScratch,
  scratchDir,
  sink,
  treeOf,
} from "./setup-home-link-fixtures.ts";

afterEach(() => removeScratch());

/** A checkout holding the transcript manifest and the stubs it copies, and an empty HOME, with the sink for the run. */
function agy() {
  const root = scratchDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(repo, "hooks"), { recursive: true });
  fs.mkdirSync(path.join(repo, "scripts", "lib"), { recursive: true });
  fs.mkdirSync(home);
  put(path.join(repo, "scripts", "lib", "node-floor-guard.js"), "");
  fs.copyFileSync(
    path.join(import.meta.dirname, "..", "..", "hooks", "antigravity-transcript-hooks.json"),
    path.join(repo, "hooks", "antigravity-transcript-hooks.json"),
  );
  for (const name of ["worktree-git-guard", "mempalace-transcript", "antigravity-statusline-shim"])
    // test-select: loads hooks/*.ts
    put(path.join(repo, "hooks", `${name}.ts`), "");
  const s = sink();
  const ctx: AgyCtx = { io: s.io, env: {}, platform: "linux", home, repoDir: repo };
  const req = {
    manifestSrc: path.join(repo, "hooks", "antigravity-transcript-hooks.json"),
    hooksDir: path.join(home, ".gemini", "antigravity-cli", "hooks"),
    manifestTarget: path.join(home, ".gemini", "config", "hooks.json"),
    guardSrc: path.join(repo, "hooks", "worktree-git-guard.ts"),
  };
  return { ctx, home, req, s };
}

describe("Antigravity transcript hooks: the manifest folder or the hooks folder under a link", () => {
  it("the manifest is not deployed through a link on its folder, and the link is named once", () => {
    const { ctx, home, req, s } = agy();
    const { link, target } = linkUnder(home, scratchDir(), ".gemini/config");
    const before = treeOf(target);

    assert.deepEqual(deployAntigravityTranscriptHooks(ctx, okSpawn, req), {
      ok: true,
      wired: false,
    });

    assert.deepEqual(treeOf(target), before);
    assert.equal(fs.existsSync(req.hooksDir), false);
    assertSkipped(joined(s), link, [req.manifestTarget]);
  });

  it("the hooks folder is not made through a link on it: nothing is deployed", () => {
    const { ctx, home, req } = agy();
    const { target } = linkUnder(home, scratchDir(), ".gemini/antigravity-cli");
    const before = treeOf(target);

    assert.deepEqual(deployAntigravityTranscriptHooks(ctx, okSpawn, req), {
      ok: true,
      wired: false,
    });

    assert.deepEqual(treeOf(target), before);
    assert.equal(fs.existsSync(req.manifestTarget), false);
  });

  it("control: under regular folders both hooks are deployed", () => {
    const { ctx, home, req } = agy();
    fs.mkdirSync(path.join(home, ".gemini", "config"), { recursive: true });

    assert.deepEqual(deployAntigravityTranscriptHooks(ctx, okSpawn, req), {
      ok: true,
      wired: true,
    });
    assert.ok(fs.existsSync(req.manifestTarget));
  });
});

describe("Antigravity hooks rewrite: the hooks file under a link", () => {
  // The hooks document keys each hook by name (setup-antigravity-hooks.test.ts): the guard is `crewrig-worktree-git-guard`.
  const guardHook = (command: string) => ({
    "crewrig-worktree-git-guard": { PreToolUse: [{ hooks: [{ type: "command", command }] }] },
  });

  it("the guard command is not rewritten through the link; the file is named once", () => {
    const home = scratchDir();
    const { link, target } = linkUnder(home, scratchDir(), ".gemini/config");
    const hooksJson = path.join(home, ".gemini", "config", "hooks.json");
    put(
      path.join(target, "hooks.json"),
      pretty(guardHook('bash "/x/hooks/worktree-git-guard.sh"')),
    );
    const before = treeOf(target);
    const s = sink();

    rewriteInstalledAntigravityHooks(
      { io: s.io, env: {}, platform: "linux", home, repoDir: home },
      okSpawn,
      agyPaths({ io: s.io, env: {}, platform: "linux", home, repoDir: home }),
    );

    assert.deepEqual(treeOf(target), before);
    assertSkipped(joined(s), link, [hooksJson]);
  });

  it("control: under a regular folder the guard command is rewritten", () => {
    const home = scratchDir();
    // The rewrite leaves a command with no `.ts` beside its `.sh`, and needs the floor guard of the checkout (home).
    const script = path.join(home, "checkout", "hooks", "worktree-git-guard.sh");
    put(script, "");
    put(path.join(home, "checkout", "hooks", "worktree-git-guard.ts"), "");
    put(path.join(home, "scripts", "lib", "node-floor-guard.js"), "");
    const hooksJson = path.join(home, ".gemini", "config", "hooks.json");
    put(hooksJson, pretty(guardHook(`bash "${script}"`)));
    const before = fs.readFileSync(hooksJson, "utf8");
    const s = sink();

    rewriteInstalledAntigravityHooks(
      { io: s.io, env: {}, platform: "linux", home, repoDir: home },
      okSpawn,
      agyPaths({ io: s.io, env: {}, platform: "linux", home, repoDir: home }),
    );

    assert.notEqual(fs.readFileSync(hooksJson, "utf8"), before);
  });
});

describe("Antigravity usage capture: the settings and the statusline under a link", () => {
  const STATUS = pretty({
    statusLine: { command: "bash /x/hooks/antigravity-statusline-shim.sh" },
  });
  const MARKER = pretty({
    installedStatusLineCommand: "bash /x/hooks/antigravity-statusline-shim.sh",
  });

  it("the step asks nothing and writes neither the settings nor the marker through the link", async () => {
    const t: Harness = harness({ cli: "antigravity" });
    try {
      const { link, target } = linkUnder(t.home, scratchDir(), ".gemini/antigravity-cli");
      put(path.join(target, "settings.json"), STATUS);
      const marker = path.join(t.home, ".crewrig", "usage", "state", "antigravity-statusline.json");
      put(marker, MARKER);
      const before = treeOf(target);

      await agyUsageCapture(t.env);

      assert.deepEqual(t.asked, []);
      assert.deepEqual(treeOf(target), before);
      assert.equal(fs.readFileSync(marker, "utf8"), MARKER);
      assertSkipped(joined(t), link, [
        path.join(t.home, ".gemini", "antigravity-cli", "settings.json"),
      ]);
    } finally {
      t.cleanup();
    }
  });

  it("migrateInstalledStatusline neither rewrites the settings nor runs the floor guard under a link", () => {
    const home = scratchDir();
    const { link, target } = linkUnder(home, scratchDir(), ".gemini/antigravity-cli");
    put(path.join(target, "settings.json"), STATUS);
    put(path.join(home, ".crewrig", "usage", "state", "antigravity-statusline.json"), MARKER);
    const before = treeOf(target);
    const s = sink();
    const calls: string[][] = [];
    const spy: Spawner = (argv) => {
      calls.push([...argv]);
      return { status: 0, stdout: "", stderr: "" };
    };

    migrateInstalledStatusline(
      { io: s.io, env: {}, platform: "linux", home, repoDir: home },
      spy,
      agyPaths({ io: s.io, env: {}, platform: "linux", home, repoDir: home }),
    );

    assert.deepEqual(calls, []);
    assert.deepEqual(treeOf(target), before);
    assertSkipped(joined(s), link, [
      path.join(home, ".gemini", "antigravity-cli", "settings.json"),
    ]);
  });
});
