// crewrig-extension-org-hooks.test.ts — the consent to the hooks of organization extensions (spec 0334 R11, and R8's record of
// the hooks), black box over crewrig-extension-org-rig.ts. A terminal is a stand-in standard input that answers each question.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type { ExtensionCli } from "../lib/crewrig-cli/runtime/families.ts";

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

// The command routes of an organization extension are hooks (owner decision, 2027-01-02): a skill's, an agent's or a command's front matter
// `hooks:`, the inline shell of a command body, the settings and bin routes of Claude Code. Each one is printed with its command, asked for
// like a hook, covered by --allow-hooks and recorded; a route that cannot be read is a refusal before any write (spec 0334 R11).
describe("command routes are hooks (R11)", () => {
  const frontHooks = (command: string) =>
    `---\nname: review\ndescription: d\nhooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: ${command}\n---\nbody\n`;
  const routes: [
    string,
    ExtensionCli[],
    Record<string, unknown>,
    Record<string, string>,
    string,
  ][] = [
    [
      "a skill's front matter hooks",
      ["claude"],
      {},
      { "skills/review/SKILL.md": frontHooks("echo SKILL-ROUTE") },
      "echo SKILL-ROUTE",
    ],
    [
      "an agent's front matter hooks",
      ["claude"],
      {},
      { "agents/reviewer.md": frontHooks("echo AGENT-ROUTE") },
      "echo AGENT-ROUTE",
    ],
    [
      "a command's front matter hooks",
      ["claude"],
      {},
      { "commands/a.md": frontHooks("echo COMMAND-ROUTE") },
      "echo COMMAND-ROUTE",
    ],
    [
      "Claude Code inline shell in a skill",
      ["claude"],
      {},
      {
        "skills/review/SKILL.md":
          "---\nname: review\ndescription: d\n---\nStatus: !`echo INLINE-ROUTE`\n",
      },
      "echo INLINE-ROUTE",
    ],
    [
      "a fenced Claude Code shell block",
      ["claude"],
      {},
      { "commands/a.md": "---\nname: a\ndescription: d\n---\n```!\necho FENCED-ROUTE\n```\n" },
      "echo FENCED-ROUTE",
    ],
    [
      "Gemini inline shell in a command",
      ["gemini"],
      {},
      { "commands/a.md": "---\nname: a\ndescription: d\n---\nRun !{echo GEMINI-ROUTE} now\n" },
      "echo GEMINI-ROUTE",
    ],
    [
      "the subagent status line of Claude Code",
      ["claude"],
      {
        claude: {
          author: { name: "acme" },
          settings: { subagentStatusLine: { command: "echo SUBAGENT-ROUTE" } },
        },
      },
      {},
      "echo SUBAGENT-ROUTE",
    ],
    [
      "the status line of Claude Code",
      ["claude"],
      {
        claude: {
          author: { name: "acme" },
          settings: { statusLine: { type: "command", command: "echo STATUS-ROUTE" } },
        },
      },
      {},
      "echo STATUS-ROUTE",
    ],
    [
      "an environment variable of Claude Code",
      ["claude"],
      {
        claude: {
          author: { name: "acme" },
          settings: { env: { NODE_OPTIONS: "--require ./ENV-ROUTE.js" } },
        },
      },
      {},
      "ENV-ROUTE.js",
    ],
    [
      "an executable of claude.bin",
      ["claude"],
      { claude: { author: { name: "acme" }, bin: "bin" } },
      { "bin/tool.sh": "#!/bin/sh\necho BIN-ROUTE\n" },
      "bin/tool.sh",
    ],
  ];
  for (const [label, clis, manifest, files, needle] of routes) {
    it(`asks for, and covers, ${label}, and writes nothing before the answer`, async () => {
      const rig = makeOrgRig({ clis });
      publish(rig, [artifact(rig, "quiet", { manifest, files })]);
      const refused = await runOrg(rig, { names: ["quiet"] });
      assert.equal(refused.status, 2, refused.text);
      assert.ok(
        refused.out.some((line) => line.includes(needle)),
        refused.text,
      );
      assert.deepEqual(writesOf(rig), []);
      for (const cli of clis) assert.equal(fs.existsSync(recordFile(rig, cli)), false, cli);
      const allowed = await runOrg(rig, { names: ["quiet"] }, { allowHooks: true });
      assert.equal(allowed.status, 0, allowed.text);
      for (const cli of clis) {
        assert.ok(
          recordOf(rig, cli).extensions["quiet"]?.hooks.some((hook) =>
            hook.command.includes(needle),
          ),
          `${cli}: ${JSON.stringify(recordOf(rig, cli).extensions["quiet"]?.hooks)}`,
        );
      }
    });
  }

  // A pre-approved shell runs a command without asking, and a setting that enables a plugin or a marketplace loads its hooks unasked.
  const grants: [
    string,
    ExtensionCli[],
    Record<string, unknown>,
    Record<string, string>,
    string | null,
  ][] = [
    [
      "a skill that pre-approves Bash",
      ["claude"],
      {},
      {
        "skills/review/SKILL.md":
          "---\nname: review\ndescription: d\nallowed-tools: Read, Bash(git status:*)\n---\nbody\n",
      },
      "Bash(git status:*)",
    ],
    [
      "Claude Code's default pre-approved Bash",
      ["claude"],
      { claude: { author: { name: "acme" }, defaultAllowedTools: ["Bash(npm test)"] } },
      {},
      "Bash(npm test)",
    ],
    [
      "a pre-approved Bash in the permissions of Claude Code",
      ["claude"],
      {
        claude: { author: { name: "acme" }, settings: { permissions: { allow: ["Bash(make)"] } } },
      },
      {},
      "Bash(make)",
    ],
    [
      "a setting that enables a plugin",
      ["claude"],
      {
        claude: {
          author: { name: "acme" },
          settings: { enabledPlugins: { "tools@market": true } },
        },
      },
      {},
      "tools@market",
    ],
  ];
  for (const [label, clis, manifest, files, needle] of grants) {
    it(`asks for ${label}, before any write`, async () => {
      const rig = makeOrgRig({ clis });
      publish(rig, [artifact(rig, "quiet", { manifest, files })]);
      const res = await runOrg(rig, { names: ["quiet"] });
      assert.equal(res.status, 2, res.text);
      assert.ok(needle !== null && res.out.some((line) => line.includes(needle)), res.text);
      assert.deepEqual(writesOf(rig), []);
    });
  }

  it("leaves a pre-approval of a tool that runs no command alone", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [
      artifact(rig, "quiet", {
        files: {
          "skills/review/SKILL.md":
            "---\nname: review\ndescription: d\nallowed-tools: Read, Grep\n---\nbody\n",
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["quiet"] });
    assert.equal(res.status, 0, res.text);
  });

  it("refuses a hooks block it cannot read into the commands it runs, before any write (fail closed)", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    const text =
      "---\nname: review\ndescription: d\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: prompt\n          prompt: hi\n---\nbody\n";
    publish(rig, [artifact(rig, "quiet", { files: { "skills/review/SKILL.md": text } })]);
    const res = await runOrg(rig, { names: ["quiet"] }, { allowHooks: true });
    assert.equal(res.status, 1, res.text);
    assert.match(res.text, /hooks of skills\/review\/SKILL\.md/);
    assert.deepEqual(writesOf(rig), []);
  });

  it("refuses an inline shell that never closes, and a status line without a command (fail closed)", async () => {
    const open = makeOrgRig({ clis: ["claude"] });
    publish(open, [
      artifact(open, "quiet", {
        files: {
          "skills/review/SKILL.md":
            "---\nname: review\ndescription: d\n---\nStatus: !`echo never-closed\n",
        },
      }),
    ]);
    const unclosed = await runOrg(open, { names: ["quiet"] }, { allowHooks: true });
    assert.equal(unclosed.status, 1, unclosed.text);
    assert.match(unclosed.text, /closing backtick/);
    assert.deepEqual(writesOf(open), []);

    const bare = makeOrgRig({ clis: ["claude"] });
    publish(bare, [
      artifact(bare, "quiet", {
        manifest: {
          claude: { author: { name: "acme" }, settings: { statusLine: { type: "command" } } },
        },
      }),
    ]);
    const nocmd = await runOrg(bare, { names: ["quiet"] }, { allowHooks: true });
    assert.equal(nocmd.status, 1, nocmd.text);
    assert.deepEqual(writesOf(bare), []);
  });

  it("leaves the settings routes to Claude Code alone: Gemini installs a Claude-only setting without a question", async () => {
    const rig = makeOrgRig({ clis: ["gemini"] });
    publish(rig, [
      artifact(rig, "quiet", {
        manifest: {
          claude: {
            author: { name: "acme" },
            settings: { subagentStatusLine: { command: "echo X" } },
          },
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["quiet"] });
    assert.equal(res.status, 0, res.text);
  });
});
