// framework-release-extensions.test.ts — staging the core and library extensions into dist/extensions (spec 0321 R8, R12).
//
// These cases need no bundler: they stage trees with no entry point, or fail before the first write, so the suite runs in
// the `release-framework-modules-ts` lane, which installs without devDependencies. The bundling cases live in
// framework-release-extensions-bundle.test.ts. Every tree is built in a temporary directory, never in the checkout's dist/.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  ExtensionsError,
  entryPoints,
  lockedSdkVersion,
  stageExtensions,
} from "../lib/framework-release/extensions.ts";

let root = "";
let out = "";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-stage-ext-")));
  out = path.join(root, "dist", "extensions");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** Write files under the fixture root; `rel` paths are repository-relative. */
function write(files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

/** Every file beneath `dir`, relative to it, in byte order. */
function listFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (rel: string): void => {
    for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
      const child = rel === "" ? name : `${rel}/${name}`;
      if (fs.statSync(path.join(dir, child)).isDirectory()) walk(child);
      else found.push(child);
    }
  };
  if (fs.existsSync(dir)) walk("");
  return found.sort();
}

/** An installed SDK and a package-lock.json that pins `locked`. */
function sdk(installed: string, locked: string): void {
  write({
    "package-lock.json": JSON.stringify({
      packages: { "node_modules/@modelcontextprotocol/sdk": { version: locked } },
    }),
    "node_modules/@modelcontextprotocol/sdk/package.json": JSON.stringify({ version: installed }),
  });
}

const TOOL: Record<string, string> = {
  "extensions/core/tool/extension.json": JSON.stringify({
    name: "tool",
    version: "1.0.0",
    provenance: { canonical: "https://example.invalid/x" },
    context: { source: "CONTEXT.md" },
    commands: { location: "commands/" },
    skills: { location: "skills/" },
    agents: { location: "agents/" },
    hooks: [{ id: "h", event: "UserPromptSubmit", command: 'node "${extensionRoot}/hooks/h.ts"' }],
  }),
  "extensions/core/tool/package.json":
    '{"name":"tool-extension","version":"1.0.0","main":"dist/index.js"}',
  "extensions/core/tool/CONTEXT.md": "context",
  "extensions/core/tool/README.md": "readme",
  "extensions/core/tool/CHANGELOG.md": "changes",
  "extensions/core/tool/accepted-gaps.json": "{}",
  "extensions/core/tool/src/helper.ts": "export {};\n",
  "extensions/core/tool/dist/stale.js": "// compiled output, not shipped\n",
  "extensions/core/tool/commands/hello.md": "hello",
  "extensions/core/tool/skills/greeter/SKILL.md": "skill",
  "extensions/core/tool/agents/reviewer/AGENT.md": "agent",
  "extensions/core/tool/hooks/h.ts": "process.exitCode = 0;\n",
};

/** An extension whose MCP server launches `dist/index.js`, built from `src/index.ts` by its tsconfig.json. */
const SERVER: Record<string, string> = {
  "extensions/core/srv/extension.json": JSON.stringify({
    name: "srv",
    mcpServers: { default: { command: "node", args: ["${extensionRoot}/dist/index.js"] } },
  }),
  "extensions/core/srv/tsconfig.json": JSON.stringify({
    compilerOptions: { outDir: "dist", rootDir: "src" },
  }),
};

const TSCONFIG = { compilerOptions: { outDir: "dist", rootDir: "src" } };

describe("spec 0321 R8: the file set of a staged tree", () => {
  it("ships the files that the installers read, and no other", async () => {
    write(TOOL);
    const bundles = await stageExtensions(root, out);
    assert.deepEqual(bundles, []);
    assert.deepEqual(listFiles(path.join(out, "core", "tool")), [
      "CONTEXT.md",
      "agents/reviewer/AGENT.md",
      "commands/hello.md",
      "extension.json",
      "hooks/h.ts",
      "package.json",
      "skills/greeter/SKILL.md",
    ]);
  });

  it("ships no bundle for an extension without an MCP server, whatever its package.json says", async () => {
    write(TOOL);
    await stageExtensions(root, out);
    assert.equal(fs.existsSync(path.join(out, "core", "tool", "dist")), false);
  });
});

describe("spec 0321 R2, R12: the tiers", () => {
  it("stages nothing for a library tier that holds only its README", async () => {
    write({
      ...TOOL,
      "extensions/library/README.md": "library",
      "extensions/library/.gitkeep": "",
    });
    await stageExtensions(root, out);
    assert.equal(fs.existsSync(path.join(out, "library")), false);
    assert.ok(fs.existsSync(path.join(out, "core", "tool", "extension.json")));
  });

  it("stages nothing for a library tier that is absent, and an empty output when no tier exists", async () => {
    assert.deepEqual(await stageExtensions(root, out), []);
    assert.ok(fs.statSync(out).isDirectory());
    assert.deepEqual(listFiles(out), []);
  });

  it("fails an extension directory that has no extension.json", async () => {
    write({ "extensions/core/bare/README.md": "no descriptor" });
    await assert.rejects(stageExtensions(root, out), /core\/bare has no extension\.json/);
    assert.equal(fs.existsSync(out), false);
  });

  it("replaces the previous content of the output, so that a removed extension does not ship", async () => {
    write({ "dist/extensions/core/gone/extension.json": "{}" });
    write(TOOL);
    await stageExtensions(root, out);
    assert.equal(fs.existsSync(path.join(out, "core", "gone")), false);
    assert.ok(fs.existsSync(path.join(out, "core", "tool", "extension.json")));
  });
});

describe("spec 0321 R12: entry points from mcpServers", () => {
  it("maps the entry that an args member names to its source through the tsconfig", () => {
    const manifest = {
      mcpServers: { default: { command: "node", args: ["${extensionRoot}/dist/index.js"] } },
    };
    assert.deepEqual(
      entryPoints("core/x", manifest, () => TSCONFIG),
      [{ entry: "dist/index.js", source: "src/index.ts" }],
    );
  });

  it("maps the entry that a command names, and each entry once", () => {
    const manifest = {
      mcpServers: {
        a: { command: "${extensionRoot}/dist/server.js", args: [] },
        b: { command: "node", args: ["--no-warnings", "${extensionRoot}/dist/server.js"] },
      },
    };
    assert.deepEqual(
      entryPoints("core/x", manifest, () => TSCONFIG),
      [{ entry: "dist/server.js", source: "src/server.ts" }],
    );
  });

  it("names no entry point, and reads no tsconfig, for an extension without an MCP server", () => {
    const manifest = { main: "dist/index.js", name: "x" };
    assert.deepEqual(
      entryPoints("core/x", manifest, () => {
        throw new Error("the tsconfig must not be read");
      }),
      [],
    );
  });

  it("refuses an entry outside outDir, a non-JavaScript entry, and a tsconfig without outDir and rootDir", () => {
    const named = (entry: string) => ({
      mcpServers: { s: { command: `\${extensionRoot}/${entry}` } },
    });
    assert.throws(
      () => entryPoints("core/x", named("lib/a.js"), () => TSCONFIG),
      /not a \.js file beneath outDir dist/,
    );
    assert.throws(
      () => entryPoints("core/x", named("dist/a.cjs"), () => TSCONFIG),
      /not a \.js file/,
    );
    assert.throws(
      () => entryPoints("core/x", named("dist/a.js"), () => ({})),
      /must name outDir and rootDir/,
    );
    assert.throws(
      () => entryPoints("core/x", named("../a.js"), () => TSCONFIG),
      /not a clean path/,
    );
  });

  it("fails naming the extension and the source when the source of an entry point is missing", async () => {
    write({ ...SERVER });
    await assert.rejects(
      stageExtensions(root, out),
      (error: unknown) =>
        error instanceof ExtensionsError &&
        error.message === "core/srv: entry point dist/index.js has no source src/index.ts",
    );
    assert.equal(fs.existsSync(out), false);
  });
});

describe("spec 0321 R12: the lock guard for @modelcontextprotocol/sdk", () => {
  it("reads the version that package-lock.json pins, and fails when it pins none", () => {
    sdk("1.32.1", "1.32.1");
    assert.equal(lockedSdkVersion(root), "1.32.1");
    write({ "package-lock.json": '{"packages":{}}' });
    assert.throws(
      () => lockedSdkVersion(root),
      /does not pin node_modules\/@modelcontextprotocol\/sdk/,
    );
  });

  it("refuses an installed SDK that differs from the lock, before anything is written", async () => {
    write({ ...SERVER, "extensions/core/srv/src/index.ts": "export {};\n" });
    sdk("1.32.2", "1.32.1");
    await assert.rejects(
      stageExtensions(root, out),
      /installed @modelcontextprotocol\/sdk 1\.32\.2 differs from package-lock\.json 1\.32\.1/,
    );
    assert.equal(fs.existsSync(out), false);
  });
});
