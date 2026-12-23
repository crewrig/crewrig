// setup-home-link-config-records.test.ts — the Claude settings template, the legacy ~/.claude/mcp.json, the organization
// servers and the install-record removal, under a symbolic link on the way from HOME (issue #2347). Each group skips the
// whole operation: nothing is written, backed up or removed through the link, the link is named once and each file once,
// and the run exits 0. Each group has a control under a regular folder, or a leaf link, which the contract still replaces.
// The MCP writers of the other CLIs are in setup-home-link-config.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import type { Spawner } from "../lib/setup/context.ts";
import { entryDigest, readEntry, removePlacement } from "../lib/setup/install-record-remove.ts";
import type { KeyedPlacement } from "../lib/setup/install-record.ts";
import { installSettingsTemplate, removeLegacyMcpJson } from "../lib/setup/mcp-claude-flow.ts";
import { applyOrgMcpServers, readScreenedOrgMcpManifest } from "../lib/setup/org-mcp-fold.ts";
import type { Harness } from "./setup-mcp-claude-gemini-fixtures.ts";
import { harness } from "./setup-mcp-claude-gemini-fixtures.ts";
import {
  assertSkipped,
  backupsUnder,
  isLink,
  joined,
  linkUnder,
  put,
  removeScratch,
  scratchDir,
  sink,
  treeOf,
} from "./setup-home-link-fixtures.ts";

let h: Harness | undefined;

afterEach(() => {
  h?.cleanup();
  h = undefined;
  removeScratch();
});

/** A harness whose `.claude` folder is the test's to lay out: the default one is removed first. */
function claudeHome(answers?: Record<string, string>): Harness {
  h?.cleanup();
  h = harness({ cli: "claude", answers });
  fs.rmSync(path.join(h.home, ".claude"), { recursive: true, force: true });
  return h;
}

describe("Claude settings template and legacy mcp.json: a CLI home that is a link", () => {
  it("neither the settings template is installed nor the legacy file removed through the link; both are named once", async () => {
    const t = claudeHome();
    const { link, target } = linkUnder(t.home, scratchDir(), ".claude");
    put(path.join(target, "mcp.json"), "{}\n");
    const before = treeOf(target);

    assert.equal(await installSettingsTemplate(t.env.ctx, t.env.session), false);
    assert.equal(await removeLegacyMcpJson(t.env.ctx, t.env.session), false);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(t.home), []);
    assert.deepEqual(t.asked, []);
    assertSkipped(joined(t), link, [
      path.join(t.home, ".claude", "settings.json"),
      path.join(t.home, ".claude", "mcp.json"),
    ]);
  });

  it("control: a regular .claude gets the settings template and loses the legacy file, which is backed up", async () => {
    const t = claudeHome({ "install-settings": "yes", "legacy-mcp-removal": "yes" });
    put(path.join(t.home, ".claude", "mcp.json"), "{}\n");

    assert.equal(await installSettingsTemplate(t.env.ctx, t.env.session), true);
    assert.equal(await removeLegacyMcpJson(t.env.ctx, t.env.session), true);

    assert.ok(fs.existsSync(path.join(t.home, ".claude", "settings.json")));
    assert.equal(fs.existsSync(path.join(t.home, ".claude", "mcp.json")), false);
    assert.ok(backupsUnder(t.home).length > 0);
  });

  it("control: a leaf link to the legacy mcp.json is removed as a link, and its target is left as it was", async () => {
    const t = claudeHome({ "legacy-mcp-removal": "yes" });
    const outside = path.join(scratchDir(), "outside.json");
    put(outside, "{}\n");
    const legacy = path.join(t.home, ".claude", "mcp.json");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.symlinkSync(outside, legacy);

    assert.equal(await removeLegacyMcpJson(t.env.ctx, t.env.session), true);

    assert.throws(() => fs.lstatSync(legacy), "the link itself is removed");
    assert.equal(fs.readFileSync(outside, "utf8"), "{}\n");
  });
});

describe("Organization MCP servers: the configuration file under a link", () => {
  /** The organization manifest of a checkout, read as the setup reads it, then folded into `file`. */
  function fold(home: string, file: string, run: { out: string[]; err: string[] }): boolean {
    const repoDir = scratchDir();
    put(path.join(repoDir, "mcp-servers.org.json"), '{"mcpServers":{"good":{"command":"g"}}}');
    const io = {
      out: (l: string) => void run.out.push(l),
      err: (l: string) => void run.err.push(l),
    };
    const manifest = readScreenedOrgMcpManifest({ io, repoDir });
    return applyOrgMcpServers(
      { io, platform: "linux", home },
      "copilot",
      manifest,
      file,
      new Map(),
      "",
    );
  }

  it("the servers are not folded in: the file stays as it was, nothing is recorded, and the link is named once", () => {
    const home = scratchDir();
    const { link, target } = linkUnder(home, scratchDir(), ".copilot");
    const file = path.join(home, ".copilot", "mcp-config.json");
    put(path.join(target, "mcp-config.json"), "{}\n");
    const before = treeOf(target);
    const s = sink();

    assert.equal(fold(home, file, s), false);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(home), []);
    assertSkipped(joined(s), link, [file]);
  });

  it("control: under a regular folder the servers are folded in", () => {
    const home = scratchDir();
    const file = path.join(home, ".copilot", "mcp-config.json");
    put(file, "{}\n");
    const s = sink();

    assert.equal(fold(home, file, s), true);

    assert.ok(fs.readFileSync(file, "utf8").includes('"good"'));
    assert.deepEqual(s.err, []);
  });
});

describe("Install-record removal: a recorded entry under a linked parent", () => {
  const SETTINGS = `${JSON.stringify({ mcpServers: { acme: { command: "a" } } })}\n`;
  const never: Spawner = () => assert.fail("nothing is spawned");
  const quiet = { out: () => undefined, err: () => undefined };

  /** The placement of the `acme` entry of `file` (HOME-relative), digested as the install record notes it. */
  function entryOf(home: string, file: string): KeyedPlacement {
    const value = readEntry(path.join(home, file), "mcpServers", "acme");
    assert.ok(value !== undefined, `${file} holds the acme entry`);
    return {
      kind: "entry",
      file,
      key: "mcpServers",
      name: "acme",
      source: "artifacts/org/mcp/acme",
      type: "entry",
      sha256: entryDigest(value).sha256,
    };
  }

  it("unsafe: a parent that is a link is never removed through, and the target is left as it was", () => {
    const home = scratchDir();
    const { target } = linkUnder(home, scratchDir(), ".gemini");
    put(path.join(target, "settings.json"), SETTINGS);
    const before = treeOf(target);
    const placement = entryOf(home, ".gemini/settings.json");

    const result = removePlacement({ home, platform: "linux", io: quiet }, never, placement);

    assert.equal(result.outcome, "unsafe");
    assert.deepEqual(treeOf(target), before);
  });

  it("control: under a regular .gemini the same entry is removed", () => {
    const home = scratchDir();
    put(path.join(home, ".gemini", "settings.json"), SETTINGS);
    const placement = entryOf(home, ".gemini/settings.json");

    const result = removePlacement({ home, platform: "linux", io: quiet }, never, placement);

    assert.equal(result.outcome, "removed");
  });
});
