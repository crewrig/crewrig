// crewrig-extension-org-install.test.ts — `extension install` of published organization extensions (spec 0334 R1, R2, R3, R4,
// R8, R11's closed standard input), black box: the flow runs in process over crewrig-extension-org-rig.ts, the artifacts in the
// cache, the assistants stand-ins. No network, no forge tool, no real assistant.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { snapshot } from "./lib/crewrig-extension-rig.ts";
import {
  ALL_CLIS,
  PLACE,
  artifact,
  copyDirOf,
  makeOrgRig,
  publish,
  recordFile,
  recordOf,
  runOrg,
  writesOf,
} from "./lib/crewrig-extension-org-rig.ts";

const digest = (file: string): string =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const read = (file: string): string => fs.readFileSync(file, "utf8");

const statusLines = (out: readonly string[]): string[] =>
  out.filter((line) => line.startsWith("[INSTALLED]"));

/** Every file of an installed copy, as one text. */
// Every file of an installed copy but the source manifest, which Gemini CLI's copy keeps and never launches from.
const textOf = (dir: string): string =>
  Object.entries(snapshot(dir))
    .filter(([rel, value]) => value !== "dir" && rel !== "extension.json")
    .map(([rel]) => read(path.join(dir, rel)))
    .join("\n");

const savedRoot = (home: string): string => path.join(home, ".crewrig", "org-extensions", "saved");

// The launched files of Gemini (spec 0334 R1): the Gemini build strips the files of its generated class, so a launched file that the
// artifact supplies under one of those names is delivered back, as the plugin assistants deliver it, unless the Gemini CLI loads it as
// its own manifest, context, command or skill, which an organization artifact may not supply (spec 0334 R1, R11).
describe("launched files of Gemini (R1)", () => {
  const mcp = { s: { command: "node", args: ["${extensionRoot}/src/server.js"] } };

  it("delivers a file that the launched entry loads and the generated class strips, as the plugins do", async () => {
    const rig = makeOrgRig({ clis: ["gemini"] });
    const item = artifact(rig, "quiet", {
      manifest: { mcpServers: mcp },
      files: {
        "src/server.js": 'require("../mcp_config.json");\n',
        "mcp_config.json": '{"note": "kept"}\n',
      },
    });
    publish(rig, [item]);
    const res = await runOrg(rig, { names: ["quiet"] });
    assert.equal(res.status, 0, res.text);
    assert.equal(
      read(path.join(copyDirOf(rig, "gemini", "quiet"), "mcp_config.json")),
      '{"note": "kept"}\n',
    );
  });

  for (const name of ["GEMINI.md", "commands/x.toml"]) {
    it(`refuses, for Gemini, a launched file the Gemini CLI loads as its own, ${name}, and writes nothing`, async () => {
      const rig = makeOrgRig({ clis: ["gemini"] });
      const item = artifact(rig, "quiet", {
        manifest: { mcpServers: mcp },
        files: {
          "src/server.js": `require("../${name}");\n`,
          [name]: "// supplied by the artifact\n",
        },
      });
      publish(rig, [item]);
      const res = await runOrg(rig, { names: ["quiet"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, new RegExp(`${name.replace(".", "\\.")}.*its own`));
      assert.deepEqual(writesOf(rig), []);
      assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "quiet")), false);
    });
  }
});

describe("install of a published extension (R1, R4, R8)", () => {
  it("installs the locked version from the cache for the four assistants, with no forge tool, and records every file", async () => {
    const rig = makeOrgRig({ homeName: "home with space" });
    const audit = artifact(rig, "audit");
    publish(rig, [audit]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(
      statusLines(res.out),
      ALL_CLIS.map((cli) => `[INSTALLED] ${cli}: audit`),
    );
    for (const cli of ALL_CLIS) {
      const dir = copyDirOf(rig, cli, "audit");
      assert.ok(fs.existsSync(path.join(dir, "dist", "index.js")), cli);
      // R2: no neutral token is left in the installed copy.
      assert.equal(textOf(dir).includes("${extensionRoot}"), false, cli);
      const record = recordOf(rig, cli);
      const copy = record.extensions["audit"];
      assert.ok(copy, cli);
      assert.equal(copy.version, "1.0.0");
      assert.equal(copy.artifactSha256, audit.sha256);
      assert.deepEqual(copy.publication, PLACE);
      assert.equal(copy.checkable, true, cli);
      assert.equal(copy.locations[0]?.path, dir);
      assert.ok(copy.locations[0]?.registration.startsWith("audit"));
      // R8: every file of the copy, with its digest after the last write of the flow.
      const onDisk = Object.entries(snapshot(dir)).filter(([, value]) => value !== "dir");
      assert.deepEqual(copy.files, Object.fromEntries(onDisk), cli);
    }
  });

  it("leaves the records byte-identical on a second install of the same artifact, and saves nothing", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    const first = ALL_CLIS.map((cli) => digest(recordFile(rig, cli)));
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(
      ALL_CLIS.map((cli) => digest(recordFile(rig, cli))),
      first,
    );
    assert.equal(fs.existsSync(savedRoot(rig.home)), false);
  });

  it("upgrades to the newly locked version on the four assistants", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    publish(rig, [artifact(rig, "audit", { version: "1.1.0" })]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    for (const cli of ALL_CLIS) {
      assert.equal(recordOf(rig, cli).extensions["audit"]?.version, "1.1.0");
      assert.match(
        read(path.join(copyDirOf(rig, cli, "audit"), "dist", "index.js")),
        /audit 1\.1\.0/,
      );
    }
    assert.ok(writesOf(rig).includes("claude plugin update audit@crewrig-launcher --scope user"));
  });

  it("installs the language server of an extension with no MCP server, names the assistants that get none (R1, R2)", async () => {
    const rig = makeOrgRig({ clis: ["claude", "copilot"] });
    publish(rig, [
      artifact(rig, "lang", {
        manifest: {
          mcpServers: undefined,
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
        files: {
          "server/lsp.js": 'import "./helper.js";\n',
          "server/helper.js": "// loaded by the server\n",
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["lang"] });
    assert.equal(res.status, 0, res.text);
    const dir = copyDirOf(rig, "claude", "lang");
    assert.ok(fs.existsSync(path.join(dir, "server", "lsp.js")));
    assert.ok(fs.existsSync(path.join(dir, "server", "helper.js")));
    const lsp = read(path.join(dir, ".lsp.json"));
    assert.equal(lsp.includes("${extensionRoot}"), false);
    assert.ok(lsp.includes("server/lsp.js"), lsp);
    assert.equal(
      res.out.filter((line) => line.startsWith("lang:") && line.includes("copilot")).length,
      1,
      res.text,
    );
  });

  it("skips an assistant that the artifact does not support, whatever the directory says, and a absent one (R4)", async () => {
    const rig = makeOrgRig({ clis: ["claude", "gemini"] });
    const audit = artifact(rig, "audit", { manifest: { assistants: ["claude"] } });
    publish(rig, [audit]);
    fs.writeFileSync(
      path.join(rig.org, "extensions", "org", "audit", "extension.json"),
      JSON.stringify({ name: "audit", version: "1.0.0", assistants: ["claude", "gemini"] }),
    );
    const res = await runOrg(rig, { names: ["audit"] }, { clis: ["claude", "gemini", "copilot"] });
    assert.equal(res.status, 0, res.text);
    assert.equal(
      res.out.filter((line) => line.startsWith("[SKIPPED]") && line.includes("gemini")).length,
      1,
      res.text,
    );
    assert.equal(
      res.out.filter((line) => line.startsWith("[SKIPPED] copilot")).length,
      1,
      res.text,
    );
    assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "audit")), false);
    assert.ok(fs.existsSync(copyDirOf(rig, "claude", "audit")));
  });

  it("refuses a name the lock does not hold, even when its directory exists, and lists the names (R4)", async () => {
    const rig = makeOrgRig({ core: ["hello-world"] });
    publish(rig, [artifact(rig, "audit")]);
    const draft = path.join(rig.org, "extensions", "org", "draft");
    fs.mkdirSync(draft, { recursive: true });
    fs.writeFileSync(path.join(draft, "extension.json"), '{"name":"draft","version":"1.0.0"}');
    const res = await runOrg(rig, { names: ["draft"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /draft.*published/);
    assert.match(res.text, /hello-world, audit/);
    assert.deepEqual(writesOf(rig), []);
  });

  it("covers the locked extensions with `all`, and refuses a name both tiers hold (R4)", async () => {
    const rig = makeOrgRig({ clis: ["claude"], core: ["hello-world"] });
    publish(rig, [artifact(rig, "audit")]);
    const res = await runOrg(rig, { names: ["all"] });
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(statusLines(res.out), ["[INSTALLED] claude: hello-world, audit"]);
    publish(rig, [artifact(rig, "hello-world")]);
    const clash = await runOrg(rig, { names: ["all"] });
    assert.equal(clash.status, 1);
    assert.match(clash.text, /hello-world.*clash/s);
  });

  it("refuses a locked name that a core extension also holds when it is named explicitly (R4)", async () => {
    const rig = makeOrgRig({ clis: ["claude"], core: ["hello-world"] });
    publish(rig, [artifact(rig, "hello-world")]);
    const res = await runOrg(rig, { names: ["hello-world"] });
    assert.equal(res.status, 1, res.text);
    assert.match(res.text, /hello-world.*clash/s);
    assert.deepEqual(writesOf(rig), []);
  });

  it("serves core only outside an organization directory, and refuses any other name (R3)", async () => {
    const rig = makeOrgRig({ clis: ["claude"], core: ["hello-world"] });
    const res = await runOrg(rig, { names: ["audit"] }, {}, rig.root);
    assert.equal(res.status, 1);
    assert.match(res.text, /not an organization directory/);
    assert.equal((await runOrg(rig, { names: ["hello-world"] }, {}, rig.root)).status, 0);
  });

  it("closes the standard input of an assistant's tool while placing a core extension (R11)", () => {
    const rig = makeOrgRig({ core: ["hello-world"] });
    const index = path.join(
      import.meta.dirname,
      "..",
      "lib",
      "crewrig-cli",
      "extension",
      "index.ts",
    );
    const runner = path.join(rig.root, "runner.mjs");
    fs.writeFileSync(
      runner,
      `const { runExtension } = await import(${JSON.stringify(pathToFileURL(index).href)});
process.exitCode = await runExtension(
  { subcommand: "install", names: ["hello-world"], clis: ["claude", "copilot", "antigravity"], allowHooks: false },
  { versionRoot: ${JSON.stringify(rig.archive)}, orgDir: ${JSON.stringify(rig.root)}, env: ${JSON.stringify(rig.env)},
    io: { out: () => {}, err: (line) => console.error(line) } },
);
`,
    );
    const run = spawnSync(process.execPath, [runner], { input: "y\n", encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const lines = read(path.join(rig.root, "calls.jsonl")).trim().split("\n");
    assert.ok(lines.length >= 3);
    for (const line of lines) {
      assert.equal((JSON.parse(line) as { stdin: string }).stdin, "", line);
    }
  });
});
