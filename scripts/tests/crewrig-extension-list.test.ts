// crewrig-extension-list.test.ts — the read-only listing of the `extension` family (spec 0321 R3): tier, name and version of
// each extension of the core and library tiers, and per assistant installed, not installed, not present or unknown.
// Black box over runExtension with a fixture archive and recording stubs; the recorded outputs of Claude Code and Copilot
// CLI are in scripts/tests/fixtures/extension-list/. The listing writes nothing and reads no private file of an assistant.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { launchFor } from "../lib/crewrig-cli/extension/list.ts";
import { REPO } from "./lib/build-fixture-tree.ts";
import {
  installRequest,
  makeRig,
  runFlow,
  snapshot,
  stubCli,
} from "./lib/crewrig-extension-rig.ts";

const FIXTURES = path.join(REPO, "scripts", "tests", "fixtures", "extension-list");
const fixture = (name: string): string => path.join(FIXTURES, name);

/** The listing as rows keyed by their header line, each mapping an assistant to its state. */
function rowsOf(out: readonly string[]): Map<string, Record<string, string>> {
  const rows = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;
  for (const line of out) {
    if (line.startsWith("  ")) {
      const sep = line.indexOf(": ");
      if (current !== undefined && sep > 0) current[line.slice(2, sep)] = line.slice(sep + 2);
    } else if (/^(core|library) /.test(line)) {
      current = {};
      rows.set(line, current);
    }
  }
  return rows;
}

describe("the listing of the core and library tiers (R3)", () => {
  it("prints tier, name and version, and each assistant's state, and exits 0 with the empty library in one line", async () => {
    const rig = makeRig(
      [
        { name: "hello-world", version: "2.1.1" },
        { name: "alpha" },
        { name: "gamma" },
        { name: "computer-use" },
      ],
      { emptyTiers: ["library"] },
    );
    stubCli(rig, "claude", { stdoutFile: fixture("claude.json") });
    stubCli(rig, "copilot", { stdoutFile: fixture("copilot.json") });
    stubCli(rig, "gemini");
    stubCli(rig, "agy");
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.ok(res.out.includes("library tier holds no extension; nothing is installed from it."));
    const rows = rowsOf(res.out);
    assert.deepEqual(rows.get("core hello-world 2.1.1"), {
      gemini: "not installed",
      claude: "installed",
      copilot: "installed",
      antigravity: "not installed",
    });
    assert.equal(rows.get("core alpha 1.0.0")?.["claude"], "not installed");
    assert.equal(
      rows.get("core gamma 1.0.0")?.["claude"],
      "installed",
      "an entry of any marketplace counts",
    );
    assert.equal(
      rows.get("core computer-use 1.0.0")?.["copilot"],
      "not installed",
      "a built-in is not installed here",
    );
  });

  it("states every assistant absent from the machine as not present, with no error, exit 0", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(rowsOf(res.out).get("core hello-world 1.0.0"), {
      gemini: "not present",
      claude: "not present",
      copilot: "not present",
      antigravity: "not present",
    });
  });

  it("states Gemini CLI and Antigravity CLI by the placement the two modes share", async () => {
    const rig = makeRig([{ name: "hello-world" }, { name: "alpha" }]);
    stubCli(rig, "agy");
    fs.mkdirSync(path.join(rig.home, ".gemini", "extensions", "hello-world"), { recursive: true });
    fs.mkdirSync(path.join(rig.home, ".gemini", "config", "plugins", "alpha"), { recursive: true });
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    const rows = rowsOf(res.out);
    assert.equal(rows.get("core hello-world 1.0.0")?.["gemini"], "installed");
    assert.equal(
      rows.get("core hello-world 1.0.0")?.["antigravity"],
      "not installed",
      "agy is present, its placement is not",
    );
    assert.equal(rows.get("core alpha 1.0.0")?.["antigravity"], "installed");
  });

  it("shows unknown, with one line naming each assistant, when its plugin list fails or prints no JSON; exit 0", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubCli(rig, "claude", { status: 1 });
    stubCli(rig, "copilot", { stdoutFile: fixture("garbled.txt") });
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    const rows = rowsOf(res.out);
    assert.equal(rows.get("core hello-world 1.0.0")?.["claude"], "unknown");
    assert.equal(rows.get("core hello-world 1.0.0")?.["copilot"], "unknown");
    assert.equal(res.out.filter((line) => line.startsWith("claude: unknown")).length, 1);
    assert.equal(res.out.filter((line) => line.startsWith("copilot: unknown")).length, 1);
  });

  it("reports an extension the flow installed as installed, beside one the fork mode placed", async () => {
    const rig = makeRig([{ name: "hello-world" }, { name: "gamma" }]);
    stubCli(rig, "claude", { stdoutFile: fixture("claude.json") });
    stubCli(rig, "gemini");
    const install = await runFlow(rig, installRequest(["hello-world"], ["claude", "gemini"]));
    assert.equal(install.status, 0, install.err.join("\n"));
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    const rows = rowsOf(res.out);
    assert.equal(rows.get("core hello-world 1.0.0")?.["claude"], "installed");
    assert.equal(rows.get("core hello-world 1.0.0")?.["gemini"], "installed");
    assert.equal(rows.get("core gamma 1.0.0")?.["claude"], "installed");
  });
});

describe("the listing's launch on Windows, through the .cmd shim (R3)", () => {
  const env = {
    PATH: "C:\\stub",
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
  };
  const argv = ["claude", "plugin", "list", "--json"];
  // Windows compares file names without case, and the planner spells the shim with the PATHEXT extension it matched.
  const shim = (p: string): boolean => p.toLowerCase() === "c:\\stub\\claude.cmd";

  it("runs the shim the planner finds on PATH, through cmd.exe, with the arguments of the list", () => {
    assert.deepEqual(launchFor(argv, env, "win32", "C:\\work", shim), {
      file: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/s", "/c", '""C:\\stub\\claude.CMD" plugin list --json"'],
      verbatim: true,
    });
  });

  it("finds no runnable file when no shim is on PATH, so the assistant's state is unknown", () => {
    assert.equal(
      launchFor(argv, env, "win32", "C:\\work", () => false),
      undefined,
    );
  });

  it("starts the program by its name off Windows, with no shell", () => {
    assert.deepEqual(
      launchFor(argv, env, "linux", "/work", () => false),
      {
        file: "claude",
        args: ["plugin", "list", "--json"],
        verbatim: false,
      },
    );
  });
});

describe("what the listing reads and writes (R3)", () => {
  it("writes nothing, and takes Claude Code and Copilot CLI from their own lists, not their private registries", async () => {
    const rig = makeRig([{ name: "alpha" }]);
    const emptyList = path.join(rig.root, "empty-list.json");
    fs.writeFileSync(emptyList, "[]\n");
    stubCli(rig, "claude", { stdoutFile: emptyList });
    stubCli(rig, "copilot", { stdoutFile: fixture("copilot.json") });
    fs.mkdirSync(path.join(rig.home, ".claude", "plugins"), { recursive: true });
    fs.writeFileSync(
      path.join(rig.home, ".claude", "plugins", "known_marketplaces.json"),
      '{"alpha":{"source":"local"}}\n',
    );
    fs.mkdirSync(path.join(rig.home, ".copilot", "installed-plugins", "_direct", "alpha"), {
      recursive: true,
    });
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.deepEqual(snapshot(rig.home), home);
    assert.deepEqual(snapshot(rig.archive), archive);
    const row = rowsOf(res.out).get("core alpha 1.0.0");
    assert.equal(
      row?.["claude"],
      "not installed",
      "the registry file that names alpha is not read",
    );
    assert.equal(row?.["copilot"], "not installed", "the _direct directory is not read");
  });

  it("exits 1 when the archive holds no dist/extensions, and states nothing", async () => {
    const rig = makeRig([{ name: "alpha" }], { withDist: false });
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 1);
    assert.equal(res.out.length, 0);
  });
});
