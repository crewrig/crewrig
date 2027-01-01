// extension-launched-delivery-builds.test.ts — the builders WITH a launched-file delivery (spec 0334 R1, R2). The
// baseline without one is extension-launched-delivery.test.ts, which skips on Windows; this suite runs everywhere.
// The builders run in this process; the delivered files are then run by Node.js from the built copy.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { buildMain } from "../lib/extension/build-main.ts";
import type { EntryInput } from "../lib/extension/entry-ctx.ts";
import { pluginMain } from "../lib/extension/plugin-main.ts";
import type { LaunchedDelivery, PluginTarget } from "../lib/extension/types.ts";
import { collectFiles, diffFiles, extensionRoot } from "./lib/extension-run.ts";
import type { FixtureTree } from "./lib/extension-run.ts";
import { writeTree } from "./lib/extension-trees.ts";
import type { FileMap } from "./lib/extension-trees.ts";

const PLUGINS: readonly PluginTarget[] = ["claude", "copilot", "antigravity"];
const TOKEN = "${extensionRoot}";
const INSTALL_ROOT = "/home/Jane Doe/.crewrig/copy";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function manifest(extra: Record<string, unknown>): string {
  return json({
    name: "audit",
    version: "1.0.0",
    description: "d",
    author: "a",
    ...extra,
  });
}

const LSP = {
  "audit-ls": {
    command: "node",
    args: [`${TOKEN}/server/lsp.js`, "--root", TOKEN],
    env: { LIB: `${TOKEN}/server/lib` },
    extensionToLanguage: { ".aud": "audit" },
  },
};

/** A language server and no MCP server: an ES module entry, a sibling it loads and two governing package.json. */
const LSP_ONLY: FileMap = {
  "extension.json": manifest({ claude: { lsp: LSP } }),
  "package.json": json({ type: "module" }),
  "server/package.json": json({ type: "module" }),
  "server/lsp.js": 'import { word } from "./lib/word.js";\nprocess.stdout.write(word);\n',
  "server/lib/word.js": 'export const word = "served";\n',
  "server/unlisted.js": "export default 1;\n",
};
const LSP_FILES = ["server/lsp.js", "server/lib/word.js"];

/** A hook file outside `hooks/` and an MCP entry point outside `dist/`, each loading a sibling. */
const HOOK_AND_MCP: FileMap = {
  "extension.json": manifest({
    mcpServers: { audit: { command: "node", args: [`${TOKEN}/mcp/main.cjs`] } },
    hooks: [{ id: "h", event: "session-start", command: `node ${TOKEN}/tools/guard.cjs` }],
  }),
  "package.json": json({ type: "commonjs" }),
  "mcp/main.cjs": 'process.stdout.write(require("./name.cjs"));\n',
  "mcp/name.cjs": 'module.exports = "mcp";\n',
  "tools/guard.cjs": 'process.stdout.write(require("./rule.cjs"));\n',
  "tools/rule.cjs": 'module.exports = "guarded";\n',
};
const HOOK_AND_MCP_FILES = ["mcp/main.cjs", "mcp/name.cjs", "tools/guard.cjs", "tools/rule.cjs"];

interface Built {
  readonly status: number;
  readonly err: string;
  readonly outDir: string;
}

interface Fixture {
  readonly tree: FixtureTree;
  readonly extDir: string;
}

/** The extension in a fixture root, at a path that holds a space. */
function fixture(files: FileMap): Fixture {
  const tree = extensionRoot({});
  const extDir = path.join(tree.root, "org dir", "audit");
  writeTree(extDir, files);
  return { tree, extDir };
}

function entry(tree: FixtureTree, script: string, argv: string[], err: string[]) {
  return {
    argv,
    env: {},
    platform: process.platform,
    entryFile: path.join(tree.root, "scripts", script),
    io: {
      out: () => {},
      err: (line: string) => void err.push(line),
      errRaw: (text: string) => void err.push(text),
    },
  } satisfies EntryInput;
}

async function buildPlugin(
  { tree, extDir }: Fixture,
  target: PluginTarget,
  delivery: LaunchedDelivery | undefined,
  label = "out",
): Promise<Built> {
  const outDir = path.join(tree.root, `${label} ${target}`);
  const err: string[] = [];
  const input = entry(tree, "build-extension.ts", [extDir, outDir], err);
  const status = await pluginMain(target, { ...input, delivery });
  return { status, err: err.join("\n"), outDir };
}

async function buildGemini(
  { tree, extDir }: Fixture,
  delivery: LaunchedDelivery | undefined,
): Promise<Built> {
  const err: string[] = [];
  const input = entry(tree, "build-extension.ts", ["--target", "gemini", extDir], err);
  const status = await buildMain({ ...input, delivery });
  const outDir = path.join(tree.root, "build", "extensions", "audit");
  return { status, err: err.join("\n"), outDir };
}

const delivering = (files: readonly string[]): LaunchedDelivery => ({
  files,
  installRoot: INSTALL_ROOT,
});

/** Run a file of the built copy with Node.js, from a directory outside it. */
function runCopy(built: Built, rel: string): string {
  const run = spawnSync(process.execPath, [path.join(built.outDir, rel)], {
    cwd: path.dirname(built.outDir),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

function assertHolds(built: Built, extDir: string, files: readonly string[]): void {
  assert.equal(built.status, 0, built.err);
  for (const rel of files) {
    const held = fs.readFileSync(path.join(built.outDir, rel));
    assert.ok(held.equals(fs.readFileSync(path.join(extDir, rel))), rel);
  }
}

describe("a delivery puts every launched file in the built copy (spec 0334 R1)", () => {
  for (const target of PLUGINS) {
    test(`${target}: a language server with no MCP server, and what it loads`, async () => {
      const fx = fixture(LSP_ONLY);

      const built = await buildPlugin(fx, target, delivering(LSP_FILES));

      assertHolds(built, fx.extDir, [...LSP_FILES, "package.json", "server/package.json"]);
      assert.equal(runCopy(built, "server/lsp.js"), "served");
      assert.equal(fs.existsSync(path.join(built.outDir, "server/unlisted.js")), false);
    });

    test(`${target}: a hook outside hooks/ and an MCP entry outside dist/`, async () => {
      const fx = fixture(HOOK_AND_MCP);

      const built = await buildPlugin(fx, target, delivering(HOOK_AND_MCP_FILES));

      assertHolds(built, fx.extDir, [...HOOK_AND_MCP_FILES, "package.json"]);
      assert.equal(runCopy(built, "mcp/main.cjs"), "mcp");
      assert.equal(runCopy(built, "tools/guard.cjs"), "guarded");
    });
  }

  test("gemini: the render holds the launched files and succeeds", async () => {
    const fx = fixture(LSP_ONLY);

    const built = await buildGemini(fx, delivering(LSP_FILES));

    assertHolds(built, fx.extDir, LSP_FILES);
    assert.equal(runCopy(built, "server/lsp.js"), "served");
  });

  // The tree copy strips the generated class; a launched file of that class that the Gemini CLI does not load is copied back (spec 0334 R1).
  test("gemini: a launched file the generated class strips is delivered back, as the plugins deliver it", async () => {
    const fx = fixture({ ...LSP_ONLY, "observed-gaps.json": "{}\n" });

    const built = await buildGemini(fx, delivering(["observed-gaps.json"]));

    assert.equal(built.status, 0, built.err);
    assert.equal(fs.readFileSync(path.join(built.outDir, "observed-gaps.json"), "utf8"), "{}\n");
  });

  test("the mode of a delivered file is kept", { skip: process.platform === "win32" }, async () => {
    const fx = fixture(LSP_ONLY);
    fs.chmodSync(path.join(fx.extDir, "server/lsp.js"), 0o750);

    const built = await buildPlugin(fx, "claude", delivering(LSP_FILES));

    assert.equal(fs.statSync(path.join(built.outDir, "server/lsp.js")).mode & 0o777, 0o750);
  });
});

/** Everything already delivered by today's builders: the MCP entry in `dist/`, the hook in `hooks/`. */
const ALREADY_DELIVERED: FileMap = {
  "extension.json": manifest({
    mcpServers: { audit: { command: "node", args: [`${TOKEN}/dist/index.js`] } },
    hooks: [{ id: "h", event: "session-start", command: `node ${TOKEN}/hooks/guard.js` }],
  }),
  "package.json": json({ type: "module" }),
  "dist/index.js": "export default 1;\n",
  "hooks/guard.js": "export default 2;\n",
};

describe("what is already delivered does not change (spec 0334 R1)", () => {
  for (const target of PLUGINS) {
    test(`${target}: the build with the delivery equals the build without it`, async () => {
      const fx = fixture(ALREADY_DELIVERED);
      const plain = await buildPlugin(fx, target, undefined, "plain");

      const delivered = await buildPlugin(
        fx,
        target,
        delivering(["dist/index.js", "hooks/guard.js"]),
      );

      assert.equal(delivered.status, 0, delivered.err);
      assert.deepEqual(diffFiles(collectFiles(plain.outDir), collectFiles(delivered.outDir)), []);
    });
  }
});

describe("the root token of a language server (spec 0334 R2)", () => {
  const lspOf = (built: Built): string =>
    fs.readFileSync(path.join(built.outDir, ".lsp.json"), "utf8");

  test("claude: .lsp.json names the installed folder, spaces kept, no literal token", async () => {
    const fx = fixture(LSP_ONLY);

    const built = await buildPlugin(fx, "claude", delivering(LSP_FILES));

    assert.deepEqual(JSON.parse(lspOf(built)), {
      "audit-ls": {
        command: "node",
        args: [`${INSTALL_ROOT}/server/lsp.js`, "--root", INSTALL_ROOT],
        env: { LIB: `${INSTALL_ROOT}/server/lib` },
        extensionToLanguage: { ".aud": "audit" },
      },
    });
  });

  test("claude: a Windows install folder is written with forward slashes", async () => {
    const fx = fixture(LSP_ONLY);

    const built = await buildPlugin(fx, "claude", {
      files: LSP_FILES,
      installRoot: "C:\\Users\\Jane Doe\\.crewrig\\copy",
    });

    const lsp = JSON.parse(lspOf(built)) as Record<string, { args: string[] }>;
    assert.equal(lsp["audit-ls"]?.args[0], "C:/Users/Jane Doe/.crewrig/copy/server/lsp.js");
  });

  test("claude: without a delivery the token is left as written", async () => {
    const fx = fixture(LSP_ONLY);

    const built = await buildPlugin(fx, "claude", undefined);

    assert.deepEqual(JSON.parse(lspOf(built)), LSP);
  });

  test("claude: the MCP file keeps the assistant's own token", async () => {
    const fx = fixture(HOOK_AND_MCP);

    const built = await buildPlugin(fx, "claude", delivering(HOOK_AND_MCP_FILES));

    const mcp = fs.readFileSync(path.join(built.outDir, ".mcp.json"), "utf8");
    assert.ok(mcp.includes("${CLAUDE_PLUGIN_ROOT}/mcp/main.cjs"), mcp);
  });
});

/** A directory link (a junction on Windows, which needs no privilege). */
function linkDirectory(target: string, link: string): void {
  fs.symlinkSync(target, link, "junction");
}

describe("a launched file that cannot be delivered fails the build, naming it", () => {
  for (const target of PLUGINS) {
    test(`${target}: missing from the extension`, async () => {
      const fx = fixture(LSP_ONLY);

      const built = await buildPlugin(fx, target, delivering(["server/absent.js"]));

      assert.equal(built.status, 1);
      assert.match(built.err, /launched file server\/absent\.js is missing/);
    });

    test(`${target}: reached through a link`, async () => {
      const fx = fixture(LSP_ONLY);
      linkDirectory(path.join(fx.extDir, "server"), path.join(fx.extDir, "linked"));

      const built = await buildPlugin(fx, target, delivering(["linked/lsp.js"]));

      assert.equal(built.status, 1);
      assert.match(built.err, /launched file linked\/lsp\.js .*link/);
      assert.equal(fs.existsSync(path.join(built.outDir, "linked")), false);
    });

    test(`${target}: a path that steps out of the extension`, async () => {
      const fx = fixture(LSP_ONLY);
      fs.writeFileSync(path.join(fx.extDir, "..", "outside.js"), "1;\n");

      const built = await buildPlugin(fx, target, delivering(["../outside.js"]));

      assert.equal(built.status, 1);
      assert.match(built.err, /launched file \.\.\/outside\.js/);
      assert.equal(fs.existsSync(path.join(built.outDir, "..", "outside.js")), false);
    });

    // i1-F2: on Windows a backslash separates path parts, so `..\` in one part steps out of the extension.
    test(
      `${target}: a part holding a backslash is refused, even when a file of that name exists`,
      {
        skip:
          process.platform === "win32" ? "a backslash is a name character only on POSIX" : false,
      },
      async () => {
        const name = "server\\..\\outside.js";
        const fx = fixture({ ...LSP_ONLY, [name]: "1;\n" });

        const built = await buildPlugin(fx, target, delivering([name]));

        assert.equal(built.status, 1);
        assert.ok(built.err.includes(`launched file ${name} `), built.err);
        assert.equal(fs.existsSync(path.join(built.outDir, name)), false);
      },
    );

    test(`${target}: a backslash path that steps out of the extension is refused`, async () => {
      const fx = fixture(LSP_ONLY);
      fs.writeFileSync(path.join(fx.tree.root, "outside.js"), "1;\n");

      const built = await buildPlugin(fx, target, delivering(["server\\..\\..\\outside.js"]));

      assert.equal(built.status, 1);
      assert.equal(fs.existsSync(path.join(built.outDir, "outside.js")), false);
    });
  }

  // The file each builder generates at the root of its output, so a launched file of that name collides.
  const GENERATED: Readonly<Record<PluginTarget, string>> = {
    claude: ".lsp.json",
    copilot: "plugin.json",
    antigravity: "plugin.json",
  };
  for (const target of PLUGINS) {
    test(`${target}: the builder generated other content at its path`, async () => {
      const rel = GENERATED[target];
      const fx = fixture({ ...LSP_ONLY, [rel]: "other\n" });

      const built = await buildPlugin(fx, target, delivering([rel]));

      assert.equal(built.status, 1);
      assert.ok(built.err.includes(`launched file ${rel} is generated with other content`));
      assert.notEqual(fs.readFileSync(path.join(built.outDir, rel), "utf8"), "other\n");
    });
  }

  for (const [why, rel] of [
    ["absent from the extension", "server/absent.js"],
    ["in a folder the render skips", "node_modules/x/index.js"],
  ] as const) {
    test(`gemini: ${why}`, async () => {
      const files = rel === "server/absent.js" ? LSP_ONLY : { ...LSP_ONLY, [rel]: "1\n" };
      const fx = fixture(files);

      const built = await buildGemini(fx, delivering([rel]));

      assert.equal(built.status, 1);
      assert.ok(built.err.includes(`launched file ${rel} is missing from the Gemini build`));
    });
  }

  // i1-F1: the Gemini render must refuse what the three builders refuse: a link, a directory, a backslash path.
  test("gemini: reached through a directory link", async () => {
    const fx = fixture(LSP_ONLY);
    linkDirectory(path.join(fx.extDir, "server"), path.join(fx.extDir, "linked"));

    const built = await buildGemini(fx, delivering(["linked/lsp.js"]));

    assert.equal(built.status, 1);
    assert.match(built.err, /launched file linked\/lsp\.js .*link/);
  });

  test(
    "gemini: a link to a file outside the extension",
    {
      skip: process.platform === "win32" ? "a file link needs a privilege on Windows" : false,
    },
    async () => {
      const fx = fixture(LSP_ONLY);
      fs.writeFileSync(path.join(fx.tree.root, "outside.js"), "1;\n");
      fs.symlinkSync(
        path.join(fx.tree.root, "outside.js"),
        path.join(fx.extDir, "server", "linked.js"),
      );

      const built = await buildGemini(fx, delivering(["server/linked.js"]));

      assert.equal(built.status, 1);
      assert.match(built.err, /launched file server\/linked\.js .*link/);
    },
  );

  test("gemini: a directory named as a launched file", async () => {
    const fx = fixture(LSP_ONLY);

    const built = await buildGemini(fx, delivering(["server"]));

    assert.equal(built.status, 1);
    assert.match(built.err, /launched file server .*directory/);
  });

  test(
    "gemini: a part holding a backslash is refused",
    {
      skip: process.platform === "win32" ? "a backslash is a name character only on POSIX" : false,
    },
    async () => {
      const name = "server\\..\\outside.js";
      const fx = fixture({ ...LSP_ONLY, [name]: "1;\n" });

      const built = await buildGemini(fx, delivering([name]));

      assert.equal(built.status, 1);
      assert.ok(built.err.includes(`launched file ${name} `), built.err);
    },
  );
});
