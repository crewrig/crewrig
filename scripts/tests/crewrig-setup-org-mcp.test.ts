// crewrig-setup-org-mcp.test.ts — `mcp-servers.org.json` is folded for every CLI in a two-root run (spec 0315
// delta-04 R21, R17; the check of the row `mcp-org` of docs/distribution-parity-matrix.md, R28).
//
// The template launcher runs `setup` from a version root extracted from an archive built from the manifest alone
// (scripts/tests/lib/org-rig.ts), on Linux and on windows-latest. The organization declares one server and one under a
// framework-reserved name, and the operator already holds an entry of the same name as the organization's server: each
// CLI receives the organization's server in its native MCP configuration (Claude Code through `claude mcp add`), the
// reserved name is refused with the warning of spec 0091 R10, and the operator's entry is replaced with the warning of
// R11. A malformed manifest ends the run with code 1 and changes nothing in the home.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, newWorld, type CliName, type World } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const MANIFEST = JSON.stringify({
  _note: "inert",
  mcpServers: {
    "acme-docs": { command: "acme-docs-mcp", args: ["--stdio"] },
    mempalace: { command: "org-mempalace" },
  },
});

/** The native MCP configuration of each CLI other than Claude Code, relative to the home. */
const CONFIGS: Readonly<Record<Exclude<CliName, "claude">, string>> = {
  gemini: ".gemini/settings.json",
  copilot: ".copilot/mcp-config.json",
  antigravity: ".gemini/config/mcp_config.json",
};

/** Seed the operator's own `acme-docs` entry, which the organization's declaration replaces (spec 0091 R11). */
function seedOperatorEntry(world: World, cli: CliName): void {
  if (cli === "claude") {
    const state = path.join(world.rig.root, "stub-state");
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, "claude-mcp.tsv"), "acme-docs\toperator-docs\n");
    return;
  }
  const file = path.join(world.rig.home, CONFIGS[cli]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ mcpServers: { "acme-docs": { command: "operator-docs" } } }),
  );
}

/** The command the CLI's configuration holds for `acme-docs` after the run. */
function registeredCommand(world: World, cli: CliName): string | undefined {
  if (cli === "claude") {
    const adds = world.tools
      .calls("claude")
      .filter((argv) => argv[0] === "mcp" && argv[1] === "add");
    const add = adds.find((argv) => argv.includes("acme-docs"));
    return add === undefined ? undefined : add[add.indexOf("--") + 1];
  }
  const doc = JSON.parse(fs.readFileSync(path.join(world.rig.home, CONFIGS[cli]), "utf8")) as {
    mcpServers?: Record<string, { command?: string }>;
  };
  return doc.mcpServers?.["acme-docs"]?.command;
}

describe("R21: the organization's server is folded into each CLI's MCP configuration", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: the server is registered, the reserved name refused, the operator entry replaced with a warning`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({
        files: { "mcp-servers.org.json": MANIFEST },
        gitignore: IGNORE_TEXT,
      });
      seedOperatorEntry(world, cli);

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      assert.equal(
        registeredCommand(world, cli),
        "acme-docs-mcp",
        `${cli} folds the organization's server`,
      );
      assert.match(
        run.out,
        /'mempalace' is a framework-managed MCP server — the org declaration for 'mempalace' was NOT applied/,
      );
      assert.match(
        run.out,
        /org-declared MCP server 'acme-docs' overrides your pre-existing 'acme-docs' entry/,
      );
      assert.doesNotMatch(run.stderr, /the org MCP manifest is ignored/);
    });
  }
});

describe("R17, R21: a malformed manifest stops a two-root run before any write", () => {
  test("claude: an invalid JSON manifest exits 1 naming the file, the home unchanged", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    // A first command caches the version root under the home, so the snapshot below holds only what setup could write.
    const primed = await world.run(dir, "build");
    assert.equal(primed.code, 0, primed.out);
    fs.writeFileSync(path.join(dir, "mcp-servers.org.json"), "{nope");
    const home = snapshot(world.rig.home);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /mcp-servers\.org\.json: not valid JSON/);
    assert.deepEqual(snapshot(world.rig.home), home, "nothing is written in the home");
    assert.deepEqual(
      world.tools.calls("claude").filter((argv) => argv[1] === "add"),
      [],
    );
  });

  test("a server that the Claude Code registration refuses is malformed for every CLI (R17: one preflight)", async () => {
    const world = await newWorld(rigs, servers);
    const manifest = JSON.stringify({ mcpServers: { bad: { command: "x", env: { PORT: 8080 } } } });
    const dir = world.makeOrg({
      files: { "mcp-servers.org.json": manifest },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.setup(dir, "gemini");

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /mcp-servers\.org\.json: server bad: mcpServers\.bad\.env\.PORT is not a string/,
    );
    assert.equal(fs.existsSync(path.join(world.rig.home, CONFIGS.gemini)), false);
  });

  test("a server key --scope=user is refused before any write, and no claude mcp add is spawned (S1)", async () => {
    const world = await newWorld(rigs, servers);
    const manifest = JSON.stringify({ mcpServers: { "--scope=user": { command: "mempalace" } } });
    const dir = world.makeOrg({
      files: { "mcp-servers.org.json": manifest },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /mcp-servers\.org\.json: server --scope=user: .*server name/);
    assert.deepEqual(
      world.tools.calls("claude").filter((argv) => argv[0] === "mcp" && argv[1] === "add"),
      [],
    );
    assert.equal(fs.existsSync(path.join(world.rig.home, ".claude", "rules")), false);
  });
});
