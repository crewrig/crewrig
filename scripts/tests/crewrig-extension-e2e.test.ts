// crewrig-extension-e2e.test.ts — the `extension` family THROUGH THE REAL LAUNCHER (spec 0321 R1 to R7, the scenarios of the
// flow), where the in-process suites (crewrig-extension-{install,list,trees}.test.ts) cannot reach: the launcher process,
// the version root it resolves from the pin, its archive integrity check (code 13), the family's environment policy and
// its exit-code mapping. The world: the template launcher unmodified in an organization clone, a pin, an archive served on
// 127.0.0.1 that holds manifest.txt plus the extension trees staged by the release's own producer (extensionArchive), a
// fresh HOME, and a PATH of recording stubs only (runtime-rig.ts) with no `task` and no checkout of the framework.
// On Windows the PATH of a run is the stub directory and the host directories of the toolchain (org-toolchain.ts): the
// safety assertion (assertLauncherRunIsSafe, runtime-rig.ts) accepts no other directory and no host directory that holds
// one of the five programs.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  extensionArchive,
  homeOutsideVersions,
  pinOf,
  snapshot,
  trackRigs,
  trackServers,
  treeList,
} from "./lib/launcher-rig.ts";
import type { ExtensionArchiveOptions } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT } from "./lib/org-rig.ts";
import { assertLauncherRunIsSafe, newRuntimeWorld } from "./lib/runtime-rig.ts";
import type { RuntimeWorld } from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
/** A world over the archive with the extension trees (or a variant), its version cached and its server counted. */
async function world(options: ExtensionArchiveOptions = {}, pinOptions?: ExtensionArchiveOptions) {
  const served = await extensionArchive(options);
  const w = await newRuntimeWorld(rigs, servers, { archive: served });
  if (pinOptions !== undefined) {
    // The pin names another archive's digest than the one the server holds (an altered tree).
    const pinned = await extensionArchive(pinOptions);
    fs.writeFileSync(
      path.join(w.org, "crewrig.pin.json"),
      `${JSON.stringify(pinOf(pinned), null, 2)}\n`,
    );
  } else await w.cache();
  return w;
}

const extension = (w: RuntimeWorld, ...args: string[]) => w.run(["extension", ...args]);
/** The home the user sees: everything but the launcher's own cache. */
const userHome = (w: RuntimeWorld): string[] => homeOutsideVersions(w.rig);
const claudeCalls = (w: RuntimeWorld): string[][] => w.world.tools.calls("claude");
/** What an installed extension leaves in the user's home, and what asks Claude Code to install a plugin (R5 observers). */
const extensionTraces = (w: RuntimeWorld): string[] =>
  userHome(w).filter((l) => /hello-world|claude-marketplace|\.crewrig[\\/]extensions/.test(l));
const pluginCalls = (w: RuntimeWorld): string[][] =>
  claudeCalls(w).filter((argv) => argv[0] === "plugin");
const copilotRecords = (w: RuntimeWorld) => w.stubs.calls().filter((r) => r.tool === "copilot");
const noCall = (w: RuntimeWorld): void => {
  assert.deepEqual(claudeCalls(w), [], "claude was called");
  assert.deepEqual(w.stubs.calls(), [], "a stubbed program was called");
};

describe("install through the launcher (R1, R4, R5, R7)", () => {
  test("installs the core extension for Claude Code and Gemini CLI, exit 0, writes nothing beneath the version root, downloads nothing more", async () => {
    const w = await world();
    const versionRoot = snapshot(w.versionRoot);
    const requests = w.world.server.requests.length;

    const run = await extension(w, "install", "hello-world", "--cli", "claude", "--cli", "gemini");

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /\[INSTALLED\] gemini: hello-world/);
    assert.match(run.stdout, /\[INSTALLED\] claude: hello-world/);
    const placed = path.join(w.home, ".gemini", "extensions", "hello-world");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(placed, "gemini-extension.json"), "utf8"),
    ) as { mcpServers: Record<string, { args: string[] }> };
    const entry = manifest.mcpServers["default"]?.args[0] ?? "";
    assert.ok(entry.length > 0, "gemini-extension.json names an entry point");
    const resolved = entry.replace(/\$\{(extensionPath|extensionRoot)\}/, placed);
    assert.ok(fs.statSync(resolved).isFile(), `the entry point exists at ${resolved}`);
    assert.ok(
      claudeCalls(w).some((argv) => argv.join(" ").startsWith("plugin install hello-world@")),
    );
    assert.equal(
      fs.existsSync(path.join(w.home, ".crewrig", "claude-marketplace", "hello-world")),
      true,
      "the Claude Code render sits outside the version root and persists",
    );
    assert.deepEqual(snapshot(w.versionRoot), versionRoot, "the version root is unchanged");
    assert.equal(w.world.server.requests.length, requests, "the flow downloaded nothing");
  });

  test("run twice, the files it wrote are byte-identical and the exit is 0 both times", async () => {
    const w = await world();
    const args = [
      "install",
      "hello-world",
      "--cli",
      "claude",
      "--cli",
      "gemini",
      "--cli",
      "copilot",
    ];

    const first = await extension(w, ...args);
    const afterFirst = userHome(w);
    const second = await extension(w, ...args);

    assert.equal(first.code, 0, first.out);
    assert.equal(second.code, 0, second.out);
    assert.deepEqual(userHome(w), afterFirst);
  });

  test("a name no tier holds exits 1, names it and the available ones, and writes and runs nothing", async () => {
    const w = await world();
    const before = userHome(w);

    const run = await extension(w, "install", "hello-world", "no-such-extension");

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /no extension named 'no-such-extension'.*available extensions: .*hello-world/,
    );
    assert.deepEqual(userHome(w), before);
    noCall(w);
  });

  test("a launcher-run flow ends with 0, 1 or 2 and never a code of the launcher (10 to 14)", async () => {
    const w = await world();

    const codes = [
      (await extension(w, "install", "hello-world", "--cli", "gemini")).code,
      (await extension(w, "install", "nope")).code,
      (await extension(w, "install")).code,
      (await extension(w, "list")).code,
    ];

    assert.deepEqual(codes, [0, 1, 2, 0]);
  });

  test("`setup` installs no extension, even with the extension trees in the archive (R5)", async () => {
    const w = await world();
    const org = w.world.makeOrg({ gitignore: IGNORE_TEXT });
    assert.ok(
      treeList(w.versionRoot).includes("dist/extensions/core/hello-world/"),
      "the version root holds the extension trees setup could install",
    );

    const run = await w.world.setup(org, "claude");

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(extensionTraces(w), []);
    assert.deepEqual(pluginCalls(w), [], "setup never asks Claude Code to install a plugin");
  });

  test("the observers of the `setup` test above see an extension that is installed (negative control, R5)", async () => {
    const w = await world();
    const run = await extension(w, "install", "hello-world", "--cli", "claude");

    assert.equal(run.code, 0, run.out);
    assert.notDeepEqual(extensionTraces(w), []);
    assert.notDeepEqual(pluginCalls(w), []);
  });
});

describe("the family's environment policy through the launcher (R7)", () => {
  test("a variable of the stripped classes never reaches the assistant's CLI the flow starts", async () => {
    const w = await world();

    const run = await w.run(["extension", "install", "hello-world", "--cli", "copilot"], {
      env: {
        MEMPALACE_MCP_PORT: "61005",
        CREWRIG_TEST_MARKER: "planted",
        MCP_DAEMON_REPLACE_DEADLINE: "5",
        CREWRIG_RELEASE_BASE_URL: w.world.server.origin,
      },
    });

    assert.equal(run.code, 0, run.out);
    const [record] = copilotRecords(w);
    assert.ok(record !== undefined, "copilot was started");
    assert.deepEqual(record.argv.slice(0, 2), ["plugin", "install"]);
    for (const name of ["MEMPALACE_MCP_PORT", "CREWRIG_TEST_MARKER", "MCP_DAEMON_REPLACE_DEADLINE"])
      assert.equal(record.env[name], undefined, `${name} reached the child`);
    assert.equal(record.env["HOME"], w.home);
  });
});

describe("the archive and the tree it holds (R4)", () => {
  test("an altered extension tree is refused by the launcher's own code 13 before the flow runs, nothing is installed", async () => {
    const w = await world(
      {
        replace: { "dist/extensions/core/hello-world/extension.json": "{}\n" },
      },
      {},
    );
    const before = userHome(w);

    const run = await extension(w, "install", "hello-world", "--cli", "claude", "--cli", "gemini");

    assert.equal(run.code, 13, run.out);
    assert.doesNotMatch(run.out, /\[INSTALLED\]|no extension named/);
    assert.deepEqual(userHome(w), before);
    noCall(w);
  });

  test("an archive whose digest matches the pin but holds no dist/extensions: install and list exit 1 naming the tree, nothing written", async () => {
    const w = await world({ withoutExtensions: true });
    const before = userHome(w);

    const install = await extension(w, "install", "hello-world");
    const list = await extension(w, "list");

    for (const run of [install, list]) {
      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /dist\/extensions/);
    }
    assert.deepEqual(userHome(w), before);
    noCall(w);
  });
});

describe("usage errors (R9)", () => {
  // Two rows only: the bare family and a value the --cli option refuses. Every other refusal of the table (an unknown
  // subcommand, an unknown option or an argument on `list` and on `install`, a missing name, a repeated --cli) is asserted
  // through the launcher by the REFUSED table of crewrig-runtime-dispatch.test.ts ("R1, R2, R9: the extension family"), with
  // the same exit code, message and no-write checks, on both platforms. These two keep the checks of this file: no recorded
  // call of any assistant.
  const refusals: readonly (readonly string[])[] = [
    [],
    ["install", "hello-world", "--cli", "nope"],
  ];
  for (const args of refusals) {
    test(`\`extension ${args.join(" ")}\` exits 2 with the accepted forms and writes nothing`, async () => {
      const w = await world();
      const before = userHome(w);

      const run = await extension(w, ...args);

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, /install|list/);
      assert.deepEqual(userHome(w), before);
      noCall(w);
    });
  }
});

describe("list through the launcher (R3)", () => {
  test("is read-only: the whole home is identical before and after, the exit is 0, and the empty library is one line", async () => {
    const w = await world();
    await extension(w, "install", "hello-world", "--cli", "gemini");
    const before = snapshot(w.home);

    const run = await extension(w, "list");

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /core hello-world \d+\.\d+\.\d+/);
    assert.match(run.stdout, /gemini: installed/);
    assert.match(run.stdout, /library tier holds no extension/);
    assert.deepEqual(snapshot(w.home), before);
  });
});

describe("the launcher runner's safety assertion lets an extension run through only over a stub-only PATH", () => {
  test("refuses a missing PATH and a PATH entry outside the temporary root, allows the world's stub PATH", async () => {
    const w = await world();
    const args = ["extension", "install", "hello-world"];

    assert.throws(() => assertLauncherRunIsSafe(args, false, {}), /PATH is not set/);
    assert.throws(
      () =>
        assertLauncherRunIsSafe(args, false, {
          PATH: `${w.stubs.dir}${path.delimiter}/usr/bin`,
        }),
      /not an absolute directory under the temporary root/,
    );
    assert.doesNotThrow(() => assertLauncherRunIsSafe(args, false, w.env()));
  });

  test("on Windows the same rule refuses a directory outside the temporary root and the host directories (platform win32)", async () => {
    const w = await world();
    const args = ["extension", "install", "hello-world"];

    assert.doesNotThrow(() => assertLauncherRunIsSafe(args, false, { PATH: w.stubs.dir }, "win32"));
    assert.throws(
      () =>
        assertLauncherRunIsSafe(
          args,
          false,
          { PATH: `${w.stubs.dir}${path.delimiter}C:\\Users\\Other\\bin` },
          "win32",
        ),
      /not an absolute directory under the temporary root or a host directory/,
    );
  });
});
