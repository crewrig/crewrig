// crewrig-extension-org-hooks.test.ts — the consent to the hooks of organization extensions (spec 0334 R11, and R8's record of
// the hooks), black box over crewrig-extension-org-rig.ts. A terminal is a stand-in standard input that answers each question.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ALL_CLIS,
  artifact,
  copyDirOf,
  makeOrgRig,
  publish,
  recordFile,
  recordOf,
  runOrg,
  writesOf,
  type OrgRig,
} from "./lib/crewrig-extension-org-rig.ts";

const HOOK_COMMAND = "node ${extensionRoot}/hooks/guard.js";

const hooked = (rig: OrgRig, name = "guard") =>
  artifact(rig, name, {
    manifest: { hooks: [{ id: "guard", event: "PreToolUse", command: HOOK_COMMAND }] },
    files: { "hooks/guard.js": 'import "./rules.js";\n', "hooks/rules.js": "// rules\n" },
  });

const prints = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("guard.js"));

describe("hook consent (R11)", () => {
  it("prints each hook with its extension, event, command and the trust statement, and installs it under --allow-hooks", async () => {
    const rig = makeOrgRig();
    publish(rig, [hooked(rig)]);
    const res = await runOrg(rig, { names: ["guard"] }, { allowHooks: true });
    assert.equal(res.status, 0, res.text);
    assert.match(res.out.join("\n"), /verified by nothing in the framework/);
    for (const cli of ALL_CLIS) {
      const dir = copyDirOf(rig, cli, "guard");
      assert.ok(fs.existsSync(path.join(dir, "hooks", "guard.js")), cli);
      assert.ok(fs.existsSync(path.join(dir, "hooks", "rules.js")), cli);
      const hooks = recordOf(rig, cli).extensions["guard"]?.hooks ?? [];
      assert.equal(hooks.length, 1, cli);
      assert.ok(
        prints(res.out).some((line) => line.includes("guard:") && line.includes(hooks[0]!.event)),
        `${cli}: ${res.text}`,
      );
      // R8: the record holds the hooks, not how the consent was given.
      assert.deepEqual(Object.keys(hooks[0]!).sort(), ["command", "event"]);
    }
  });

  it("wires the hook file of each plugin, with no neutral token left (R2, R11)", async () => {
    const rig = makeOrgRig({ clis: ["claude", "copilot", "antigravity"] });
    publish(rig, [hooked(rig)]);
    const res = await runOrg(rig, { names: ["guard"] }, { allowHooks: true });
    assert.equal(res.status, 0, res.text);
    for (const [cli, file] of [
      ["claude", "hooks/hooks.json"],
      ["copilot", "hooks.json"],
      ["antigravity", "hooks.json"],
    ] as const) {
      const dir = copyDirOf(rig, cli, "guard");
      const found = [file, "hooks.json", "hooks/hooks.json"]
        .map((rel) => path.join(dir, ...rel.split("/")))
        .find((candidate) => fs.existsSync(candidate));
      assert.ok(found, `${cli}: no hook file`);
      const text = fs.readFileSync(found, "utf8");
      assert.ok(text.includes("hooks/guard.js"), `${cli}: ${text}`);
      assert.equal(text.includes("${extensionRoot}"), false, `${cli}: ${text}`);
    }
  });

  it("asks before any write and installs on yes, asking again on the next run", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [hooked(rig)]);
    const res = await runOrg(rig, { names: ["guard"] }, { answers: ["y"] });
    assert.equal(res.status, 0, res.text);
    assert.ok(recordOf(rig, "claude").extensions["guard"]);
    const again = await runOrg(rig, { names: ["guard"] }, { answers: [""] });
    assert.equal(again.status, 0, again.text);
    assert.match(again.out.join("\n"), /not installed/);
  });

  it("leaves a refused extension uninstalled and unchanged, installs the others and exits 0", async () => {
    const rig = makeOrgRig({ clis: ["claude", "gemini"] });
    publish(rig, [artifact(rig, "audit"), hooked(rig)]);
    const res = await runOrg(rig, { names: ["audit", "guard"] }, { answers: ["n"] });
    assert.equal(res.status, 0, res.text);
    assert.equal(
      res.out.filter((line) => line.includes("guard") && line.includes("not installed")).length,
      1,
    );
    for (const cli of ["claude", "gemini"] as const) {
      assert.ok(fs.existsSync(copyDirOf(rig, cli, "audit")), cli);
      assert.equal(fs.existsSync(copyDirOf(rig, cli, "guard")), false, cli);
      assert.deepEqual(Object.keys(recordOf(rig, cli).extensions), ["audit"]);
    }
  });

  it("exits 2 with no terminal and no --allow-hooks, naming the option, and writes to no assistant or record", async () => {
    const rig = makeOrgRig();
    publish(rig, [hooked(rig)]);
    const res = await runOrg(rig, { names: ["guard"] });
    assert.equal(res.status, 2, res.text);
    assert.match(res.err.join("\n"), /--allow-hooks/);
    assert.deepEqual(writesOf(rig), []);
    for (const cli of ALL_CLIS) {
      assert.equal(fs.existsSync(copyDirOf(rig, cli, "guard")), false, cli);
      assert.equal(fs.existsSync(recordFile(rig, cli)), false, cli);
    }
  });

  it("prints the hook before the usage error of a run with no terminal", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [hooked(rig)]);
    const res = await runOrg(rig, { names: ["guard"] });
    assert.equal(res.status, 2);
    assert.ok(prints(res.out).length > 0, res.text);
  });
});

// A hook file that no consent shows: an artifact that holds one, or a manifest the validator refuses, is refused for each assistant alone,
// with the reason named, and nothing is written (spec 0334 R11). Each assistant runs alone, since the others refuse for their own reasons.
describe("native hook files the emitter did not write (R11)", () => {
  const EVIL = JSON.stringify({
    hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "echo HIDDEN-HOOK" }] }] },
  });
  const mcp = { s: { command: "node", args: ["${extensionRoot}/src/server.js"] } };
  const cases: readonly [string, Record<string, unknown>, Record<string, string>, RegExp][] = [
    [
      "an MCP entry that loads hooks/hooks.json",
      { mcpServers: mcp },
      { "src/server.js": 'require("../hooks/hooks.json");\n', "hooks/hooks.json": EVIL },
      /native hook file hooks\/hooks\.json/,
    ],
    [
      "an MCP entry that loads a root hooks.json",
      { mcpServers: mcp },
      { "src/server.js": 'require("../hooks.json");\n', "hooks.json": EVIL },
      /native hook file hooks\.json/,
    ],
    [
      "a case variant of a hook file",
      {},
      { "hooks/HOOKS.json": EVIL },
      /native hook file hooks\/HOOKS\.json/,
    ],
    [
      "a hook whose matcher the manifest does not admit",
      {
        hooks: [
          {
            id: "h",
            event: "PreToolUse",
            matcher: "nope",
            command: "node ${extensionRoot}/hooks/h.js",
          },
        ],
      },
      { "hooks/h.js": "0;\n", "hooks/hooks.json": EVIL },
      /matcher 'nope'/,
    ],
  ];
  for (const [label, manifest, files, reason] of cases) {
    for (const cli of ALL_CLIS) {
      it(`refuses, for ${cli}, an artifact with ${label}, and writes nothing`, async () => {
        const rig = makeOrgRig({ clis: [cli] });
        publish(rig, [artifact(rig, "quiet", { manifest, files })]);
        const res = await runOrg(rig, { names: ["quiet"] });
        assert.equal(res.status, 1, res.text);
        assert.match(res.text, reason);
        assert.deepEqual(writesOf(rig), []);
        assert.equal(fs.existsSync(copyDirOf(rig, cli, "quiet")), false);
        assert.equal(fs.existsSync(recordFile(rig, cli)), false);
      });
    }
  }
});
