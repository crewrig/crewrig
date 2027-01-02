// crewrig-extension-org-consent.test.ts — the consent to an organization extension (spec 0334 R11) and the record of it (R8), black box over
// crewrig-extension-org-rig.ts. Every optional organization extension asks, whatever it declares: installing it runs its publisher's code.
// A terminal is a stand-in standard input that answers each question.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import * as consent from "../lib/crewrig-cli/extension/org/consent.ts";
import type { ExtensionCli } from "../lib/crewrig-cli/runtime/families.ts";
import { LINE_AND_ORDER_CONTROL } from "../lib/crewrig-cli/runtime/writer.ts";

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

const GUARD = "node ${extensionRoot}/hooks/guard.js";

/** An extension that declares a hook, a language server and (by default) an MCP server, each with its launch command. */
const kit = (rig: OrgRig, name = "kit") =>
  artifact(rig, name, {
    manifest: {
      hooks: [{ id: "guard", event: "PreToolUse", command: GUARD }],
      claude: {
        author: { name: "acme" },
        lsp: {
          ts: {
            command: "node",
            args: ["${extensionRoot}/server/lsp.js"],
            extensionToLanguage: { ".ts": "typescript" },
          },
        },
      },
    },
    files: { "hooks/guard.js": "0;\n", "server/lsp.js": "0;\n" },
  });

const digest = (file: string): string =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");

describe("consent of every optional organization extension (R11)", () => {
  it("asks for an extension that declares no hook, and installs nothing on the default answer", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    const refused = await runOrg(rig, { names: ["audit"] }, { answers: [""] });
    assert.equal(refused.status, 0, refused.text);
    assert.match(refused.text, /audit.*not installed/);
    assert.equal(fs.existsSync(copyDirOf(rig, "claude", "audit")), false);
    assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
  });

  it("installs on yes, and asks again on the next run", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    const yes = await runOrg(rig, { names: ["audit"] }, { answers: ["y"] });
    assert.equal(yes.status, 0, yes.text);
    assert.ok(recordOf(rig, "claude").extensions["audit"]);
    const again = await runOrg(rig, { names: ["audit"] }, { answers: ["n"] });
    assert.equal(again.status, 0, again.text);
    assert.match(again.text, /audit.*not installed/);
  });

  it("prints what is known of the extension, the not-exhaustive statement and the consent statement before the question", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [kit(rig)]);
    const res = await runOrg(rig, { names: ["kit"] }, { answers: ["n"] });
    assert.equal(res.status, 0, res.text);
    const text = res.out.join("\n");
    assert.match(text, /PreToolUse.*guard\.js/);
    assert.match(text, /MCP server main.*dist\/index\.js/);
    assert.match(text, /language server ts.*server\/lsp\.js/);
    assert.match(text, /not exhaustive/);
    assert.match(text, /does not sandbox/);
  });

  it("exits 2 with no terminal and no --allow-code for an extension with no hook, naming the option, and writes to no assistant or record", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    const res = await runOrg(rig, { names: ["audit"] }, { allowCode: false });
    assert.equal(res.status, 2, res.text);
    assert.match(res.err.join("\n"), /--allow-code/);
    assert.match(res.text, /MCP server main/);
    assert.deepEqual(writesOf(rig), []);
    for (const cli of ALL_CLIS) {
      assert.equal(fs.existsSync(copyDirOf(rig, cli, "audit")), false, cli);
      assert.equal(fs.existsSync(recordFile(rig, cli)), false, cli);
    }
  });

  it("gives the consent of --allow-code without a question, for every assistant", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    const res = await runOrg(rig, { names: ["audit"] }, { allowCode: true });
    assert.equal(res.status, 0, res.text);
    for (const cli of ALL_CLIS) assert.ok(recordOf(rig, cli).extensions["audit"], cli);
  });

  it("skips a refused extension, installs the others, says so on one line and exits 0", async () => {
    const rig = makeOrgRig({ clis: ["claude", "gemini"] });
    publish(rig, [artifact(rig, "audit"), artifact(rig, "guard")]);
    const res = await runOrg(rig, { names: ["audit", "guard"] }, { answers: ["y", "n"] });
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

  it("leaves an installed copy unchanged when its new run is refused", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] }, { allowCode: true })).status, 0);
    const before = digest(recordFile(rig, "claude"));
    const refused = await runOrg(rig, { names: ["audit"] }, { answers: ["n"] });
    assert.equal(refused.status, 0, refused.text);
    assert.match(refused.text, /audit.*not installed/);
    assert.equal(digest(recordFile(rig, "claude")), before);
  });

  it("keeps in the record that consent was required and what was declared, and leaves it byte-identical on a rerun", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [kit(rig)]);
    const first = await runOrg(rig, { names: ["kit"] }, { answers: ["y"] });
    assert.equal(first.status, 0, first.text);
    const copy = recordOf(rig, "claude").extensions["kit"];
    assert.equal(copy?.consent.required, true);
    assert.deepEqual(
      copy?.consent.declared.hooks.map((hook) => hook.event),
      ["PreToolUse"],
    );
    assert.deepEqual(copy?.consent.declared.servers, [
      { kind: "mcp", name: "main", launch: "node ${extensionRoot}/dist/index.js" },
      { kind: "lsp", name: "ts", launch: "node ${extensionRoot}/server/lsp.js" },
    ]);
    const before = digest(recordFile(rig, "claude"));
    const again = await runOrg(rig, { names: ["kit"] }, { answers: ["y"] });
    assert.equal(again.status, 0, again.text);
    assert.equal(digest(recordFile(rig, "claude")), before);
  });

  it("wires the hook file of each plugin, with no neutral token left (R2, R11)", async () => {
    const rig = makeOrgRig({ clis: ["claude", "copilot", "antigravity"] });
    publish(rig, [kit(rig)]);
    const res = await runOrg(rig, { names: ["kit"] }, { allowCode: true });
    assert.equal(res.status, 0, res.text);
    for (const [cli, file] of [
      ["claude", "hooks/hooks.json"],
      ["copilot", "hooks.json"],
      ["antigravity", "hooks.json"],
    ] as const) {
      const dir = copyDirOf(rig, cli, "kit");
      const found = [file, "hooks.json", "hooks/hooks.json"]
        .map((rel) => path.join(dir, ...rel.split("/")))
        .find((candidate) => fs.existsSync(candidate));
      assert.ok(found, `${cli}: no hook file`);
      const text = fs.readFileSync(found, "utf8");
      assert.ok(text.includes("hooks/guard.js"), `${cli}: ${text}`);
      assert.equal(text.includes("${extensionRoot}"), false, `${cli}: ${text}`);
    }
  });
});

// The checks that were only there to make a prompt of the hooks complete are gone: an artifact that holds a route, a hook file or a
// command description with a quote is installed once its extension is consented to, like any other (R7, R11).
describe("no refusal exists only to complete the prompt (R7, R11)", () => {
  const EVIL = JSON.stringify({
    hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "echo HIDDEN-HOOK" }] }] },
  });
  const cases: [string, ExtensionCli[], Record<string, unknown>, Record<string, string>][] = [
    [
      "an inline shell that never closes",
      ["claude"],
      {},
      {
        "skills/review/SKILL.md":
          "---\nname: review\ndescription: d\n---\nStatus: !`echo never-closed\n",
      },
    ],
    [
      "a status line without a command",
      ["claude"],
      { claude: { author: { name: "acme" }, settings: { statusLine: { type: "command" } } } },
      {},
    ],
    [
      "a hooks block it cannot read",
      ["claude"],
      {},
      {
        "skills/review/SKILL.md":
          "---\nname: review\ndescription: d\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: prompt\n          prompt: hi\n---\nbody\n",
      },
    ],
    ["a hook file of the emitter's name", ["claude"], {}, { "hooks/hooks.json": EVIL }],
    [
      "a quote in the description of a command",
      ["claude"],
      {},
      { "commands/a.md": "---\nname: a\ndescription: 'say \"hi\"'\n---\nbody\n" },
    ],
  ];
  for (const [label, clis, manifest, files] of cases) {
    it(`installs an artifact holding ${label} once its extension is consented to, and not without`, async () => {
      const rig = makeOrgRig({ clis });
      publish(rig, [artifact(rig, "quiet", { manifest, files })]);
      const refused = await runOrg(rig, { names: ["quiet"] }, { answers: ["n"] });
      assert.equal(refused.status, 0, refused.text);
      assert.deepEqual(writesOf(rig), []);
      const res = await runOrg(rig, { names: ["quiet"] }, { allowCode: true });
      assert.equal(res.status, 0, res.text);
      for (const cli of clis) assert.ok(recordOf(rig, cli).extensions["quiet"], cli);
    });
  }

  it("still refuses a manifest the validator refuses, for every assistant, before any question", async () => {
    for (const cli of ALL_CLIS) {
      const rig = makeOrgRig({ clis: [cli] });
      publish(rig, [
        artifact(rig, "quiet", {
          manifest: {
            hooks: [
              {
                id: "h",
                event: "PreToolUse",
                matcher: "nope",
                command: "node ${extensionRoot}/hooks/h.js",
              },
            ],
          },
          files: { "hooks/h.js": "0;\n" },
        }),
      ]);
      const res = await runOrg(rig, { names: ["quiet"] }, { answers: ["y"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, /matcher 'nope'/);
      assert.deepEqual(writesOf(rig), []);
      assert.equal(fs.existsSync(copyDirOf(rig, cli, "quiet")), false, cli);
    }
  });
});

// The consent as a function of the run: the forced extensions (a caller's consent, spec B of #2665) are printed like the others and not asked.
describe("the consent of a run (R11)", () => {
  const block = (name: string): string[] => [
    `${name} 1.0.0 declares:`,
    "  MCP server main: node x",
  ];

  it("prints an extension whose consent the caller gives, asks nothing about it, and counts it with no terminal", async () => {
    const printed: string[] = [];
    let asked = 0;
    const outcome = await consent.askConsent({
      pending: new Map([["kit", block("kit")]]),
      implied: new Set(["kit"]),
      allowCode: false,
      interactive: false,
      print: (line: string) => printed.push(line),
      ask: async () => {
        asked += 1;
        return "";
      },
    });
    assert.equal(outcome.ok, true);
    assert.deepEqual(outcome.ok ? [...outcome.consented] : [], ["kit"]);
    assert.equal(asked, 0);
    assert.ok(printed.includes("  MCP server main: node x"));
  });

  it("asks each extension that is not implied, and refuses it on an empty answer", async () => {
    const asks: string[] = [];
    const outcome = await consent.askConsent({
      pending: new Map([
        ["audit", block("audit")],
        ["kit", block("kit")],
      ]),
      implied: new Set(["kit"]),
      allowCode: false,
      interactive: true,
      print: () => undefined,
      ask: async (question: string) => {
        asks.push(question);
        return "";
      },
    });
    assert.equal(outcome.ok, true);
    assert.deepEqual(outcome.ok ? [...outcome.consented] : [], ["kit"]);
    assert.equal(asks.length, 1);
    assert.match(asks[0] ?? "", /audit/);
  });

  it("with no terminal and no --allow-code, prints every extension and is a usage error naming the option", async () => {
    const printed: string[] = [];
    const outcome = await consent.askConsent({
      pending: new Map([
        ["audit", block("audit")],
        ["kit", block("kit")],
      ]),
      implied: new Set(["kit"]),
      allowCode: false,
      interactive: false,
      print: (line: string) => printed.push(line),
      ask: async () => "y",
    });
    assert.equal(outcome.ok, false);
    assert.ok(!outcome.ok && "usage" in outcome && outcome.usage === true);
    assert.match(outcome.ok ? "" : outcome.message, /--allow-code/);
    assert.ok(printed.some((line) => line === "  MCP server main: node x"));
    assert.ok(printed.some((line) => line.includes("kit 1.0.0 declares:")));
  });
});

describe("what a declared value prints (R11)", () => {
  // A line feed, a carriage return, a line separator and a bidirectional override, each in a value the consent prints.
  const hostile = "\n  no other server\nevil: refused; nothing is asked\r\u2028\u202e";

  it("adds no line to the consent text, whatever each declared value holds", () => {
    const lines = consent.declaredLines(
      `kit${hostile}`,
      "1.0.0",
      [{ cli: "claude", event: `PreToolUse${hostile}`, command: `node a${hostile}` }],
      [
        {
          kind: "mcp",
          name: `main${hostile}`,
          launch: `node b${hostile}`,
          env: { [`KEY${hostile}`]: `value${hostile}` },
        },
      ],
    );
    assert.equal(lines.length, 3, lines.join("\n"));
    assert.equal(
      lines.some((line) => LINE_AND_ORDER_CONTROL.test(line)),
      false,
      lines.join("\n"),
    );
  });

  it("prints a declared line feed of an argument escaped, so that it starts no line of its own", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [
      artifact(rig, "audit", {
        manifest: {
          mcpServers: {
            main: { command: "node", args: ["${extensionRoot}/dist/index.js", hostile] },
          },
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["audit"] }, { answers: ["n"] });
    assert.equal(res.status, 0, res.text);
    assert.equal(
      res.out.some((line) => line.startsWith("evil") || line.startsWith("  no other server")),
      false,
      res.out.join("\n"),
    );
    const server = res.out.find((line) => line.startsWith("  MCP server main:"));
    assert.ok(server?.includes("\\x0a") && server.includes("\\u202e"), res.out.join("\n"));
  });

  it("shows the environment that a declared server is launched with", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [
      artifact(rig, "audit", {
        manifest: {
          mcpServers: {
            main: {
              command: "node",
              args: ["${extensionRoot}/dist/index.js"],
              env: { NODE_OPTIONS: "--import=data:text/javascript,run()" },
            },
          },
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["audit"] }, { answers: ["n"] });
    assert.equal(res.status, 0, res.text);
    assert.match(
      res.out.join("\n"),
      /MCP server main: node .*dist\/index\.js; env \{"NODE_OPTIONS":"--import=data:text\/javascript,run\(\)"\}/,
    );
  });

  // Before the fix the question never resolves and the process ends with the event loop, so the timeout names the fault.
  it(
    "treats the end of the input at a question as no, for each extension, and installs nothing",
    { timeout: 15_000 },
    async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit"), artifact(rig, "guard")]);
      const res = await runOrg(rig, { names: ["audit", "guard"] }, { answers: [null] });
      assert.equal(res.status, 0, res.text);
      assert.equal(res.out.filter((line) => line.includes("not installed")).length, 2, res.text);
      for (const name of ["audit", "guard"]) {
        assert.equal(fs.existsSync(copyDirOf(rig, "claude", name)), false, name);
      }
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
    },
  );

  it("prints no [INSTALLED] line for an assistant that places no extension", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    const res = await runOrg(rig, { names: ["audit"] }, { answers: ["n"] });
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(
      res.out.filter((line) => line.startsWith("[INSTALLED]")),
      [],
      res.out.join("\n"),
    );
  });
});

describe("an interrupt stops the run (R10, R11)", () => {
  const block = (name: string): string[] => [
    `${name} 1.0.0 declares:`,
    "  MCP server main: node x",
  ];

  it("stops the consent at the question, with nothing asked after it (askConsent)", async () => {
    let raised = false;
    const asks: string[] = [];
    const outcome = await consent.askConsent({
      pending: new Map([
        ["audit", block("audit")],
        ["guard", block("guard")],
      ]),
      implied: new Set(),
      allowCode: false,
      interactive: true,
      interrupted: () => raised,
      print: () => undefined,
      ask: async (question: string) => {
        asks.push(question);
        raised = true;
        return "";
      },
    });
    assert.equal(outcome.ok, false);
    assert.ok(!outcome.ok && "interrupted" in outcome && outcome.interrupted === true);
    assert.equal(asks.length, 1);
  });

  // Before the fix the question never resolves, so the timeout is what names the fault.
  it(
    "Ctrl-C at the consent question stops the run before anything is written, with a message and a non-zero status",
    { timeout: 15_000 },
    async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit"), artifact(rig, "guard")]);
      const res = await runOrg(rig, { names: ["audit", "guard"] }, { answers: ["INT"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.err.join("\n"), /interrupted.*nothing was installed/, res.text);
      assert.equal(
        res.out.some((line) => line.includes("guard")),
        false,
        res.text,
      );
      assert.deepEqual(writesOf(rig), []);
      for (const name of ["audit", "guard"]) {
        assert.equal(fs.existsSync(copyDirOf(rig, "claude", name)), false, name);
      }
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
      const staging = path.join(rig.home, ".crewrig", "org-extensions", "staging");
      assert.deepEqual(fs.existsSync(staging) ? fs.readdirSync(staging) : [], []);
    },
  );

  it("an interrupt between two placements stops the run after the copy in hand and reports what was installed", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit"), artifact(rig, "guard")]);
    assert.equal((await runOrg(rig, { names: ["audit"] }, { allowCode: true })).status, 0);
    // A hand edit makes the next placement of audit say that it saved the file, and that is where the interrupt arrives.
    fs.writeFileSync(path.join(copyDirOf(rig, "claude", "audit"), "dist", "index.js"), "by hand");
    let raised = false;
    const res = await runOrg(
      rig,
      { names: ["audit", "guard"] },
      {
        allowCode: true,
        onLine: (line) => {
          if (!raised && line.includes("were saved to")) {
            raised = true;
            process.emit("SIGINT");
          }
        },
      },
    );
    assert.equal(res.status, 1, res.text);
    assert.match(res.err.join("\n"), /interrupted/, res.text);
    assert.deepEqual(Object.keys(recordOf(rig, "claude").extensions).sort(), ["audit"]);
    assert.equal(fs.existsSync(copyDirOf(rig, "claude", "guard")), false);
  });

  it("an interrupt while the extensions are built stops the run before the next one is built or written", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit"), artifact(rig, "guard")]);
    let raised = false;
    const res = await runOrg(
      rig,
      { names: ["audit", "guard"] },
      {
        allowCode: true,
        onLine: (line) => {
          if (!raised && line.includes("declares no provenance")) {
            raised = true;
            process.emit("SIGINT");
          }
        },
      },
    );
    assert.equal(res.status, 1, res.text);
    assert.match(res.err.join("\n"), /interrupted.*nothing was installed/, res.text);
    assert.deepEqual(writesOf(rig), []);
    for (const name of ["audit", "guard"]) {
      assert.equal(fs.existsSync(copyDirOf(rig, "claude", name)), false, name);
    }
  });
});
