// framework-release-extensions-bundle.test.ts — the trees that the release bundles with esbuild (spec 0321 R12; spec 0318 R5).
//
// These cases really bundle, so they need the devDependencies (esbuild): they run where `npm ci --ignore-scripts` has
// installed them, and are wired to a full-install CI job by the CI capability of spec 0321 step 9. They stage into a
// temporary directory and never into the checkout's dist/ (the Windows EPERM race of taskfiles/ci/windows.yml).
// The MCP session starts the bundle with an empty environment, from a directory outside the checkout, so that no
// node_modules directory can be reached: the bundle must run with Node.js alone.

import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, beforeEach, describe, it } from "node:test";

import { stageExtensions } from "../lib/framework-release/extensions.ts";
import {
  findSelfContainedViolations,
  formatReport,
} from "../lib/framework-release/self-contained.ts";
import { lookupOf, scanExtension } from "../lib/crewrig-cli/author/extensions/specifiers.ts";
import { listedFiles } from "../lib/extension/tree-files.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const MAX_BYTES = 2 * 1024 * 1024;
const HELLO_BUNDLE = "dist/extensions/core/hello-world/dist/index.js";

let scratch = "";
let out = "";
beforeEach(() => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-stage-bundle-")));
  out = path.join(scratch, "dist", "extensions");
});
afterEach(() => fs.rmSync(scratch, { recursive: true, force: true }));

function write(files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(scratch, rel)), { recursive: true });
    fs.writeFileSync(path.join(scratch, rel), text);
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
  walk("");
  return found.sort();
}

interface Session {
  request<T>(method: string, params: object): Promise<T>;
  notify(method: string): void;
  close(): void;
}

/** A newline-delimited JSON-RPC session over the stdio of `bundle`, started with an empty environment. */
function openSession(bundle: string): Session {
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [bundle], {
    cwd: path.dirname(bundle),
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => undefined);
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let nextId = 0;
  return {
    async request<T>(method: string, params: object): Promise<T> {
      const id = ++nextId;
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      for (;;) {
        const line = await lines.next();
        if (line.done === true) throw new Error(`no reply to ${method}: ${stderr}`);
        let message: unknown;
        try {
          message = JSON.parse(line.value) as unknown;
        } catch {
          continue;
        }
        if (typeof message !== "object" || message === null) continue;
        const reply = message as { id?: unknown; result?: T; error?: unknown };
        if (reply.id !== id) continue;
        if (reply.error !== undefined) {
          throw new Error(`${method} failed: ${JSON.stringify(reply.error)}`);
        }
        return reply.result as T;
      }
    },
    notify(method: string): void {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
    },
    close(): void {
      child.kill();
    },
  };
}

describe("spec 0321 R12: the core tree of hello-world, bundled with esbuild", () => {
  it("bundles the entry point that the tsconfig maps from src/index.ts, naming that one first-party input", async () => {
    const bundles = await stageExtensions(REPO, out);
    assert.deepEqual(
      bundles.map((b) => b.bundle),
      [HELLO_BUNDLE],
    );
    assert.deepEqual(
      bundles[0]?.inputs.map((input) => input.path),
      ["src/index.ts"],
    );
    assert.equal(
      bundles[0]?.inputs[0]?.abs,
      path.join(REPO, "extensions", "core", "hello-world", "src", "index.ts"),
    );
  });

  it("ships the R8 file set of the tree and nothing else", async () => {
    await stageExtensions(REPO, out);
    assert.deepEqual(listFiles(path.join(out, "core", "hello-world")), [
      "CONTEXT.md",
      "agents/reference-guide/AGENT.md",
      "commands/hello.md",
      "dist/index.js",
      "extension.json",
      "hooks/prompt-logger.ts",
      "hooks/shell-logger.ts",
      "package.json",
      "skills/greeter/SKILL.md",
    ]);
  });

  it("passes the module specifier check of organization extensions (spec 0332 R11)", async () => {
    await stageExtensions(REPO, out);
    const dir = path.join(out, "core", "hello-world");
    const text = fs.readFileSync(path.join(dir, "extension.json"), "utf8");
    const manifest = JSON.parse(text) as Record<string, unknown>;

    const scan = await scanExtension({
      extDir: dir,
      prefix: "hello-world",
      lookup: lookupOf(dir),
      launched: ["dist/index.js", "hooks/shell-logger.ts", "hooks/prompt-logger.ts"],
      listed: new Set(listedFiles(dir, manifest, "hello-world")),
      acorn: path.join(REPO, "node_modules", "acorn", "dist", "acorn.mjs"),
    });

    assert.deepEqual(
      scan.findings.filter((finding) => finding.severity === "error"),
      [],
    );
  });

  it("holds a bundle under 2 MB", async () => {
    await stageExtensions(REPO, out);
    const size = fs.statSync(path.join(out, "core", "hello-world", "dist", "index.js")).size;
    assert.ok(size < MAX_BYTES, `bundle is ${size} bytes`);
  });

  it("names no extensions/ path in the bundle, so that no module comment names a repository path (spec 0318 R5)", async () => {
    await stageExtensions(REPO, out);
    const text = fs.readFileSync(path.join(out, "core", "hello-world", "dist", "index.js"), "utf8");
    assert.doesNotMatch(text, /extensions\//);
    assert.match(text, /^\/\/ src\/index\.ts$/m);
  });

  it("passes the self-contained check on the staged tree, its bundles and their first-party inputs (spec 0318 R5)", async () => {
    const bundles = await stageExtensions(REPO, out);
    const files = listFiles(out).map((rel) => ({
      path: `dist/extensions/${rel}`,
      abs: path.join(out, rel),
      mode: 0o644,
    }));
    assert.ok(
      files.some((file) => file.path === HELLO_BUNDLE),
      "the hello-world bundle is staged",
    );
    assert.deepEqual(formatReport(findSelfContainedViolations(files, [], bundles)), []);
  });

  it(
    "runs an MCP session over stdio with Node.js alone, an empty environment and no node_modules reachable",
    {
      timeout: 60_000,
    },
    async () => {
      await stageExtensions(REPO, out);
      const bundle = path.join(out, "core", "hello-world", "dist", "index.js");
      assert.ok(
        !bundle.startsWith(`${REPO}${path.sep}`),
        "the bundle must sit outside the checkout",
      );
      const session = openSession(bundle);
      try {
        const init = await session.request<{ serverInfo: { name: string } }>("initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "crewrig-staging-test", version: "0.0.0" },
        });
        assert.equal(init.serverInfo.name, "hello-world");
        session.notify("notifications/initialized");
        const list = await session.request<{ tools: { name: string }[] }>("tools/list", {});
        assert.deepEqual(
          list.tools.map((tool) => tool.name),
          ["greet", "farewell"],
        );
        const call = await session.request<{ content: { text: string }[] }>("tools/call", {
          name: "greet",
          arguments: { name: "Ada" },
        });
        assert.match(call.content[0]?.text ?? "", /Hello, Ada!/);
      } finally {
        session.close();
      }
    },
  );
});

describe("spec 0321 R2, R12: a library extension is bundled from its directory alone", () => {
  it(
    "stages a library extension whose entry point imports only node: built-ins, and the bundle runs",
    {
      timeout: 60_000,
    },
    async () => {
      const sdkVersion = (
        JSON.parse(
          fs.readFileSync(
            path.join(REPO, "node_modules", "@modelcontextprotocol", "sdk", "package.json"),
            "utf8",
          ),
        ) as { version: string }
      ).version;
      write({
        "package-lock.json": JSON.stringify({
          packages: { "node_modules/@modelcontextprotocol/sdk": { version: sdkVersion } },
        }),
        "node_modules/@modelcontextprotocol/sdk/package.json": JSON.stringify({
          version: sdkVersion,
        }),
        "extensions/library/lib-tool/extension.json": JSON.stringify({
          name: "lib-tool",
          mcpServers: { default: { command: "node", args: ["${extensionRoot}/dist/server.js"] } },
        }),
        "extensions/library/lib-tool/tsconfig.json": JSON.stringify({
          compilerOptions: { outDir: "dist", rootDir: "src" },
        }),
        "extensions/library/lib-tool/src/server.ts":
          'import { writeSync } from "node:fs";\nwriteSync(1, "lib-tool ready\\n");\n',
      });
      const bundles = await stageExtensions(scratch, out);
      assert.deepEqual(
        bundles.map((b) => b.bundle),
        ["dist/extensions/library/lib-tool/dist/server.js"],
      );
      assert.deepEqual(
        bundles[0]?.inputs.map((input) => input.path),
        ["src/server.ts"],
      );
      const stdout = execFileSync(
        process.execPath,
        [path.join(out, "library", "lib-tool", "dist", "server.js")],
        {
          cwd: scratch,
          env: {},
          encoding: "utf8",
        },
      );
      assert.equal(stdout, "lib-tool ready\n");
    },
  );
});
