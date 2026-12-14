// setup-home-link-config.test.ts — the MCP configuration writers and the session check that a symbolic link on the way
// from HOME stops (issue #2347). A run skips the whole operation: nothing is backed up, asked about, written or removed
// through the link, the link is named once on standard error and each file once on standard output, and the run exits
// 0. Each group has a control: the same setup under a regular folder, or with a leaf link (a file that is itself a link),
// which the existing contract still replaces. The other writers are in setup-home-link-config-records.test.ts (Claude,
// organization servers, install-record removal), setup-home-link-config-hooks.test.ts, -usage.test.ts and
// -antigravity.test.ts; the tripwire over the writers' imports is in setup-home-link-config-callsites.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { prepare as agyPrepare, run as agyRun } from "../lib/setup/mcp-agy-step.ts";
import { run as copilotRun } from "../lib/setup/mcp-copilot-step.ts";
import { run as geminiRun } from "../lib/setup/mcp-gemini-step.ts";
import { HOOK_NAME } from "../lib/session-check-config.ts";
import { sessionCheckStep } from "../lib/setup/session-check.ts";
import type { Harness, HarnessOptions } from "./setup-mcp-claude-gemini-fixtures.ts";
import { CHROMA_HEADER, harness, PYTHON } from "./setup-mcp-claude-gemini-fixtures.ts";
import {
  assertSkipped,
  backupsUnder,
  isLink,
  joined,
  linkUnder,
  put,
  removeScratch,
  scratchDir,
  treeOf,
} from "./setup-home-link-fixtures.ts";

let h: Harness | undefined;

afterEach(() => {
  h?.cleanup();
  h = undefined;
  removeScratch();
});

function start(options: HarnessOptions): Harness {
  h?.cleanup();
  h = harness(options);
  return h;
}

/** A link under the harness HOME at `rel` to an empty directory outside it; the link and the target's real path. */
const linkedHome = (t: Harness, rel: string): { link: string; target: string } =>
  linkUnder(t.home, scratchDir(), rel);

const MERGED =
  "  Merged: settings.json (existing content kept; mempalace registered with the detected Python + wrapper path)";

describe("Gemini settings, the mcp step: a CLI home that is a link", () => {
  it("the settings file is neither backed up nor written through the link, and its link is named once", async () => {
    const t = start({ cli: "gemini", python: [PYTHON] });
    const { link, target } = linkedHome(t, ".gemini");
    const before = treeOf(target);
    const file = path.join(t.home, ".gemini", "settings.json");

    await geminiRun(t.env);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(t.home), []);
    assertSkipped(joined(t), link, [file]);
    assert.equal(t.env.state.mempalaceInstalled, false);
    assert.deepEqual(t.asked, []);
  });

  it("control: a leaf link to settings.json is replaced by the merged file, and its target is left as it was", async () => {
    const t = start({ cli: "gemini", python: [PYTHON] });
    const outside = path.join(scratchDir(), "outside.json");
    put(outside, "{}\n");
    const file = path.join(t.home, ".gemini", "settings.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(outside, file);

    await geminiRun(t.env);

    assert.equal(isLink(file), false);
    assert.equal(fs.readFileSync(outside, "utf8"), "{}\n");
    assert.ok(t.out.includes(MERGED), t.out.join("\n"));
  });
});

describe("Copilot MCP config, the mcp step: a CLI home that is a link", () => {
  it("the config is neither backed up, captured nor written; Chroma still runs and MemPalace is not registered", async () => {
    const t = start({ cli: "copilot", python: [PYTHON] });
    const { link, target } = linkedHome(t, ".copilot");
    const before = treeOf(target);

    await copilotRun(t.env);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(t.home), []);
    assertSkipped(joined(t), link, [path.join(t.home, ".copilot", "mcp-config.json")]);
    assert.ok(t.out.includes(CHROMA_HEADER), t.out.join("\n"));
    assert.equal(t.env.state.mempalaceInstalled, false);
  });

  it("control: a leaf link to the config is replaced, and its target is left as it was", async () => {
    const t = start({ cli: "copilot", python: [PYTHON] });
    put(path.join(t.repo, "config", "copilot", "mcp-config.json.template"), "{}\n");
    const outside = path.join(scratchDir(), "outside.json");
    put(outside, "{}\n");
    const file = path.join(t.home, ".copilot", "mcp-config.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(outside, file);

    await copilotRun(t.env);

    assert.equal(isLink(file), false);
    assert.equal(fs.readFileSync(outside, "utf8"), "{}\n");
  });
});

describe("Antigravity MCP config, the mcp-prepare and mcp steps: a folder that is a link", () => {
  it("the folder is not created or written through the link, nothing is asked, and the link is named once", async () => {
    const t = start({ cli: "antigravity", python: [PYTHON] });
    const rel = t.env.descriptor.homes.mcpConfig ?? ".gemini/config/mcp_config.json";
    // The link is the parent of the config's folder, so a folder made under it would land in the target.
    const { link, target } = linkedHome(t, rel.split("/")[0] ?? ".gemini");
    const before = treeOf(target);

    await agyPrepare(t.env);
    await agyRun(t.env);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(t.home), []);
    assert.deepEqual(t.asked, []);
    assertSkipped(joined(t), link, [path.join(t.home, rel)]);
    assert.equal(t.env.state.mempalaceInstalled, false);
  });

  it("control: a leaf link to the config is replaced by the written file, and its target is left as it was", async () => {
    const t = start({ cli: "antigravity", python: [PYTHON] });
    const rel = t.env.descriptor.homes.mcpConfig ?? ".gemini/config/mcp_config.json";
    const outside = path.join(scratchDir(), "outside.json");
    put(outside, "{}\n");
    const file = path.join(t.home, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(outside, file);

    await agyPrepare(t.env);
    await agyRun(t.env);

    assert.equal(isLink(file), false);
    assert.equal(fs.readFileSync(outside, "utf8"), "{}\n");
  });
});

describe("The session check: the CLI's hook file under a link", () => {
  it("no check is registered: no child is started, the hook file is not made, and the link is named once", async () => {
    const t = start({ cli: "copilot" });
    const { link, target } = linkedHome(t, ".copilot");
    const before = treeOf(target);

    await sessionCheckStep(t.env);

    assert.deepEqual(t.calls, []);
    assert.deepEqual(treeOf(target), before);
    assertSkipped(joined(t), link, [path.join(t.home, ".copilot", "hooks", `${HOOK_NAME}.json`)]);
  });

  it("control: under a regular folder the registration child is started", async () => {
    const t = start({ cli: "copilot" });

    await sessionCheckStep(t.env);

    assert.ok(
      t.calls.some((argv) => argv.includes("register") && argv.includes("copilot")),
      JSON.stringify(t.calls),
    );
    assert.deepEqual(t.err, []);
  });
});
