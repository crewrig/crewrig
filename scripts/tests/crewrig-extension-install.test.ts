// crewrig-extension-install.test.ts — the install of the `extension` family (spec 0321 R1, R5, R6, R7, R12, R13), black box:
// the flow runs in process over a fixture archive (crewrig-extension-rig.ts), with a fresh HOME and recording stubs of the
// four CLIs on the PATH. No task, no checkout dist/, no network. The unknown-name, integrity and library cases are in
// crewrig-extension-trees.test.ts; the listing is in crewrig-extension-list.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import {
  callsOf,
  installRequest,
  makeRig,
  runFlow,
  snapshot,
  stubCli,
} from "./lib/crewrig-extension-rig.ts";
import type { Rig } from "./lib/crewrig-extension-rig.ts";

const MARKET = "crewrig-launcher";

/** Stubs for the four assistants, all present. */
function stubAll(rig: Rig, claudeStatus = 0): void {
  stubCli(rig, "claude", { status: claudeStatus });
  stubCli(rig, "copilot");
  stubCli(rig, "gemini");
  stubCli(rig, "agy", { agyCopy: true });
}

const under = (rig: Rig, rel: string): string => path.join(rig.home, rel);

const statusLines = (out: readonly string[]): string[] =>
  out.filter((line) => line.startsWith("["));

describe("install of one extension for each assistant (R1, R12)", () => {
  it("installs for Claude Code and Gemini CLI at the flow's own locations, and writes nothing under the version root", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const before = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["hello-world"], ["claude", "gemini"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(statusLines(res.out), [
      "[INSTALLED] gemini: hello-world",
      "[INSTALLED] claude: hello-world",
    ]);
    assert.ok(fs.existsSync(under(rig, ".gemini/extensions/hello-world/gemini-extension.json")));
    const market = JSON.parse(
      fs.readFileSync(
        under(rig, ".crewrig/claude-marketplace/.claude-plugin/marketplace.json"),
        "utf8",
      ),
    ) as { name: string; plugins: { name: string }[] };
    assert.equal(market.name, MARKET);
    assert.deepEqual(
      market.plugins.map((plugin) => plugin.name),
      ["hello-world"],
    );
    assert.ok(
      fs.existsSync(
        under(rig, ".crewrig/claude-marketplace/hello-world/.claude-plugin/plugin.json"),
      ),
    );
    assert.deepEqual(callsOf(rig, "claude"), [
      [
        "plugin",
        "marketplace",
        "add",
        under(rig, ".crewrig/claude-marketplace"),
        "--scope",
        "user",
      ],
      ["plugin", "install", `hello-world@${MARKET}`, "--scope", "user"],
    ]);
    assert.deepEqual(
      callsOf(rig, "gemini"),
      [],
      "Gemini CLI is never called: the copy step places the tree",
    );
    assert.equal(
      fs.existsSync(under(rig, ".claude/local-marketplace")),
      false,
      "the fork mode's home is not created",
    );
    assert.deepEqual(snapshot(rig.archive), before);
  });

  it("drives Copilot CLI with the stable render path, not the checkout's dist-copilot-plugin", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const res = await runFlow(rig, installRequest(["hello-world"], ["copilot"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    const render = under(rig, ".crewrig/extensions/copilot/hello-world");
    assert.deepEqual(callsOf(rig, "copilot"), [["plugin", "install", render]]);
    assert.ok(fs.existsSync(path.join(render, "plugin.json")));
  });

  it("drives Antigravity CLI with its render, then resolves the tokens at the placement", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const res = await runFlow(rig, installRequest(["hello-world"], ["antigravity"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    const render = under(rig, ".crewrig/extensions/antigravity/hello-world");
    assert.deepEqual(callsOf(rig, "agy"), [["plugin", "install", render]]);
    const mcp = fs.readFileSync(
      under(rig, ".gemini/config/plugins/hello-world/mcp_config.json"),
      "utf8",
    );
    assert.equal(mcp.includes("${extensionRoot}"), false);
    // The token is replaced by the placement's path, the rest of the value follows it as written; the JSON text escapes
    // the separators of Windows, so the path is compared as the JSON text holds it.
    const root = under(rig, ".gemini/config/plugins/hello-world");
    assert.ok(mcp.includes(JSON.stringify(`${root}/dist/index.js`).slice(1, -1)));
  });
});

describe("a home whose path holds a space (spec 0321 R11, R12)", () => {
  it("installs for all four assistants under the space and exits 0, the renders at the stable paths", async () => {
    const rig = makeRig([{ name: "hello-world" }], { homeName: "home with space" });
    stubAll(rig);
    const res = await runFlow(rig, installRequest(["hello-world"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(statusLines(res.out), [
      "[INSTALLED] gemini: hello-world",
      "[INSTALLED] claude: hello-world",
      "[INSTALLED] copilot: hello-world",
      "[INSTALLED] antigravity: hello-world",
    ]);
    assert.deepEqual(callsOf(rig, "copilot"), [
      ["plugin", "install", under(rig, ".crewrig/extensions/copilot/hello-world")],
    ]);
    assert.deepEqual(callsOf(rig, "agy"), [
      ["plugin", "install", under(rig, ".crewrig/extensions/antigravity/hello-world")],
    ]);
    assert.ok(fs.existsSync(under(rig, ".gemini/config/plugins/hello-world/mcp_config.json")));
  });
});

describe("reinstalling for Gemini CLI, which copies on install (R12, R13)", () => {
  it("replaces the placement with the pinned content, a file left in it does not survive, exit 0", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const first = await runFlow(rig, installRequest(["hello-world"], ["gemini"]));
    assert.equal(first.status, 0, first.err.join("\n"));
    const placement = under(rig, ".gemini/extensions/hello-world");
    const pinned = snapshot(placement);
    fs.writeFileSync(path.join(placement, "STALE"), "left in the placement by an earlier run\n");
    const second = await runFlow(rig, installRequest(["hello-world"], ["gemini"]));
    assert.equal(second.status, 0, second.err.join("\n"));
    assert.deepEqual(snapshot(placement), pinned);
    assert.deepEqual(callsOf(rig, "gemini"), [], "Gemini CLI is never called");
  });
});

describe("re-running the install (R5, R12)", () => {
  it("leaves the files it wrote byte-identical when run twice, exit 0 both times", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const first = await runFlow(rig, installRequest(["hello-world"]));
    const afterFirst = snapshot(rig.home);
    const second = await runFlow(rig, installRequest(["hello-world"]));
    assert.equal(first.status, 0, first.err.join("\n"));
    assert.equal(second.status, 0, second.err.join("\n"));
    assert.deepEqual(snapshot(rig.home), afterFirst);
  });

  it("replaces a render that a crashed run left behind, and nothing of its marker reaches the install", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const stale = [
      ".crewrig/extensions/gemini/hello-world/build/extensions/hello-world",
      ".crewrig/extensions/copilot/hello-world",
      ".crewrig/extensions/antigravity/hello-world",
      ".crewrig/claude-marketplace/hello-world",
    ];
    for (const dir of stale) {
      fs.mkdirSync(under(rig, dir), { recursive: true });
      fs.writeFileSync(under(rig, `${dir}/STALE`), "left by a crashed run\n");
    }
    const res = await runFlow(rig, installRequest(["hello-world"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    const leaked = Object.keys(snapshot(rig.home)).filter((key) => key.endsWith("STALE"));
    assert.deepEqual(leaked, []);
  });
});

describe("assistants absent from the machine (R5)", () => {
  it("names each assistant as skipped and writes nothing when none is present; exit 0", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    const before = snapshot(rig.home);
    const res = await runFlow(rig, installRequest(["hello-world"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(statusLines(res.out), [
      "[SKIPPED] gemini: not present on this machine",
      "[SKIPPED] claude: not present on this machine",
      "[SKIPPED] copilot: not present on this machine",
      "[SKIPPED] antigravity: not present on this machine",
    ]);
    assert.ok(res.out.some((line) => line.startsWith("No assistant is present")));
    assert.deepEqual(snapshot(rig.home), before);
  });

  it("skips an assistant named by --cli that is absent, and installs the one that is present", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubCli(rig, "claude");
    const res = await runFlow(rig, installRequest(["hello-world"], ["copilot", "claude"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(statusLines(res.out), [
      "[INSTALLED] claude: hello-world",
      "[SKIPPED] copilot: not present on this machine",
    ]);
    assert.equal(fs.existsSync(under(rig, ".crewrig/extensions/copilot")), false);
  });
});

describe("a placing failure (R6, R7)", () => {
  it("names the assistant and the step, exits 1, and stops before the next assistant; nothing is rolled back", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig, 1);
    const res = await runFlow(
      rig,
      installRequest(["hello-world"], ["gemini", "claude", "copilot"]),
    );
    assert.equal(res.status, 1);
    assert.deepEqual(
      res.err.filter((line) => line.startsWith("[FAILED]")),
      ["[FAILED] claude: install hello-world"],
    );
    assert.deepEqual(callsOf(rig, "copilot"), [], "Copilot CLI is not reached after the failure");
    assert.ok(
      fs.existsSync(under(rig, ".gemini/extensions/hello-world/gemini-extension.json")),
      "Gemini CLI's placement is kept",
    );
  });
});

describe("both modes on one machine (R13)", () => {
  it("leaves the fork mode's Claude Code marketplace and Copilot render as they were, and replaces the shared Gemini placement", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubAll(rig);
    const forkMarket = under(rig, ".claude/local-marketplace");
    fs.mkdirSync(path.join(forkMarket, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(forkMarket, ".claude-plugin", "marketplace.json"),
      '{"name":"fork-local"}\n',
    );
    fs.mkdirSync(path.join(forkMarket, "hello-world", ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(forkMarket, "hello-world", ".claude-plugin", "plugin.json"),
      '{"name":"fork"}\n',
    );
    const forkRepo = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-extension-fork-")),
    );
    fs.mkdirSync(path.join(forkRepo, "dist-copilot-plugin", "hello-world"), { recursive: true });
    fs.writeFileSync(
      path.join(forkRepo, "dist-copilot-plugin", "hello-world", "plugin.json"),
      '{"name":"fork"}\n',
    );
    const forkBefore = snapshot(forkRepo);
    const claudeBefore = snapshot(forkMarket);
    const gemini = under(rig, ".gemini/extensions/hello-world");
    fs.mkdirSync(gemini, { recursive: true });
    fs.writeFileSync(path.join(gemini, "fork-marker.txt"), "task-form copy\n");

    const res = await runFlow(
      rig,
      installRequest(["hello-world"], ["claude", "copilot", "gemini"]),
    );
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(snapshot(forkMarket), claudeBefore);
    assert.deepEqual(snapshot(forkRepo), forkBefore);
    assert.deepEqual(
      callsOf(rig, "claude")
        .map((argv) => argv.join(" "))
        .filter((line) => line.includes("local")),
      [],
    );
    assert.equal(
      fs.existsSync(path.join(gemini, "fork-marker.txt")),
      false,
      "the shared Gemini placement holds the pinned content",
    );
    assert.ok(fs.existsSync(path.join(gemini, "gemini-extension.json")));
    assert.equal(
      callsOf(rig, "copilot")[0]?.[2],
      under(rig, ".crewrig/extensions/copilot/hello-world"),
    );
  });
});
