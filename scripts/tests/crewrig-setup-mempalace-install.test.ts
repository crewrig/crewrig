// crewrig-setup-mempalace-install.test.ts — the MemPalace install offer in a two-root run (spec 0318 R6 row
// `mempalace-install`, R9; the check of the row `mempalace-install` of docs/distribution-parity-matrix.md).
//
// The template launcher runs `setup --cli <name>` from an organization directory, with the version root extracted from an
// archive built from manifest.txt alone and served by a local server, a temporary HOME, a PATH that holds node, git and
// stubs of programs outside the archive (`claude`, `agy`, and here `pipx`; no MemPalace interpreter, so the offer is
// made) and `--answer` for every question. The archive carries its own `scripts/lib/mempalace-pin.json` (a range that
// differs from the checkout's), so a run that read the pin from the checkout instead of the version root would fail the
// assertions. No script of the archive is stubbed; no file of the CrewRig checkout is read at run time.
//
// With the interpreter absent: answered yes, the install command the offer runs names the pin of the version root;
// answered no, `setup` exits 0, says the install was skipped and names the manual route, and writes no MemPalace entry
// for any of the four CLIs. With `pipx` itself absent no question is asked and the manual route is printed (R9: the
// absent input has a documented result, not an error).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import { trackRigs, trackServers, treeList } from "./lib/launcher-rig.ts";
import {
  CLI_NAMES,
  IGNORE_TEXT,
  answerArgs,
  archiveOfVersion,
  daemonFilesUnder,
  hostServices,
  type CliName,
  type World,
} from "./lib/org-rig.ts";
import {
  isolatedWorld,
  pipxHomeWithInterpreter,
  stubCalls,
  writeStub,
} from "./lib/mode-b-stubs.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

/** The pin of the version root: not the checkout's, so that only a read of the version root can match. */
const PIN = { min: "3.9.0", maxExclusive: "4.0" };
const SPEC = `mempalace>=${PIN.min},<${PIN.maxExclusive}`;

const archive = (): ReturnType<typeof archiveOfVersion> =>
  archiveOfVersion("1.0.0-test.pin", {
    replace: { "scripts/lib/mempalace-pin.json": `${JSON.stringify(PIN)}\n` },
  });

/** The MCP configuration of each CLI, relative to the home (Claude Code registers through `claude mcp add`). */
const CONFIGS: Readonly<Record<Exclude<CliName, "claude">, string>> = {
  gemini: ".gemini/settings.json",
  copilot: ".copilot/mcp-config.json",
  antigravity: ".gemini/config/mcp_config.json",
};

/** Whether the CLI holds any MemPalace entry after the run. */
function holdsMempalaceEntry(world: World, cli: CliName): boolean {
  if (cli === "claude") {
    return world.tools
      .calls("claude")
      .some((argv) => argv[0] === "mcp" && argv[1] === "add" && argv.includes("mempalace"));
  }
  const file = path.join(world.rig.home, ...CONFIGS[cli].split("/"));
  if (!fs.existsSync(file)) return false;
  const doc = JSON.parse(fs.readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> };
  return "mempalace" in (doc.mcpServers ?? {});
}

/** A world over the archive with its own pin, and a PATH that holds `pipx` when `withPipx`. */
async function machine(withPipx: boolean): Promise<{
  world: World;
  state: string;
  env: Record<string, string>;
}> {
  const world = await isolatedWorld(rigs, servers, archive());
  const state = path.join(world.rig.root, "mode-b-state");
  const bin = path.join(world.rig.root, "mode-b-bin");
  if (withPipx) writeStub(path.join(bin, "pipx"), "pipx", state);
  const env = {
    PATH: withPipx ? [world.tools.pathValue, bin].join(path.delimiter) : world.tools.pathValue,
  };
  return { world, state, env };
}

// On win32 the rig's pipx is a `.cmd` stub, and the Windows launch plan (scripts/lib/worktree-claim/launch-windows.ts,
// spec 0315 R43) refuses a `.cmd` argument holding `<` or `>` before any stub runs: the pinned range (`mempalace>=<min>,<<max>`) is
// such an argument. A real pipx.exe is spawned directly, with the pin as one argument. The answered-yes cases therefore
// run on POSIX only; the answered-no and failing-pipx cases run on every platform.
const POSIX = process.platform !== "win32";

describe("R6 mempalace-install: answered yes, the install command names the pin of the version root", () => {
  for (const cli of CLI_NAMES) {
    test(
      `${cli}: pipx install '${SPEC}' is run once, exit 0, no MemPalace entry when pipx leaves no interpreter`,
      { skip: !POSIX },
      async () => {
        const before = hostServices();
        const { world, state, env } = await machine(true);
        const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

        const run = await world.run(
          dir,
          "setup",
          ["--cli", cli, ...answerArgs({ "mempalace-install": "yes" })],
          { env },
        );

        assert.equal(run.code, 0, run.out);
        assert.match(run.stdout, /MemPalace not found\./);
        assert.match(run.stdout, /\[answer\] mempalace-install=yes/);
        assert.deepEqual(stubCalls(state, "pipx"), [["install", SPEC]]);
        assert.match(run.stdout, /MemPalace installed\./);
        assert.equal(holdsMempalaceEntry(world, cli), false, `${cli} holds no MemPalace entry`);
        assert.deepEqual(daemonFilesUnder(treeList(world.rig.home)), []);
        assert.deepEqual(hostServices(), before, "the host's service manager is unchanged");
      },
    );
  }

  test("a failing pipx install ends on the documented line, exit 0, nothing registered", async () => {
    const { world, env } = await machine(true);
    const bin = path.join(world.rig.root, "mode-b-bin");
    if (process.platform === "win32") {
      fs.writeFileSync(path.join(bin, "pipx.cmd"), "@exit /b 1\r\n");
    } else {
      fs.writeFileSync(path.join(bin, "pipx"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(
      dir,
      "setup",
      ["--cli", "gemini", ...answerArgs({ "mempalace-install": "yes" })],
      { env },
    );

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.stdout,
      /pipx install failed — install MemPalace manually then re-run this script\./,
    );
    assert.equal(holdsMempalaceEntry(world, "gemini"), false);
  });
});

describe("R6 mempalace-install: answered no, setup exits 0, names the manual route and writes no MemPalace entry", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: the install is skipped, the manual route with the version root's pin is named, pipx is never run, no MemPalace entry is written`, async () => {
      const before = hostServices();
      const { world, state, env } = await machine(true);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.run(
        dir,
        "setup",
        ["--cli", cli, ...answerArgs({ "mempalace-install": "no" })],
        { env },
      );

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /MemPalace not found\./);
      assert.match(run.stdout, /\[answer\] mempalace-install=no/);
      assert.match(run.stdout, /MemPalace install skipped\./);
      assert.ok(
        run.stdout.includes(`pipx install '${SPEC}'`) ||
          run.stdout.includes(`pipx install --force '${SPEC}'`),
        `the output names the manual route with the pin of the version root (${SPEC}):\n${run.stdout}`,
      );
      assert.deepEqual(stubCalls(state, "pipx"), [], "pipx was not run");
      assert.equal(holdsMempalaceEntry(world, cli), false, `${cli} holds no MemPalace entry`);
      assert.deepEqual(daemonFilesUnder(treeList(world.rig.home)), []);
      assert.deepEqual(hostServices(), before, "the host's service manager is unchanged");
    });
  }
});

describe("R9 mempalace-install: with pipx absent no question is asked and the manual route is printed", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 0, the pin of the version root in the manual command, no MemPalace entry`, async () => {
      const { world, env } = await machine(false);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.run(
        dir,
        "setup",
        ["--cli", cli, ...answerArgs({ "mempalace-install": "yes" })],
        { env },
      );

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /pipx not found — install MemPalace manually:/);
      assert.ok(run.stdout.includes(`    pipx install '${SPEC}'`), run.stdout);
      assert.doesNotMatch(run.stdout, /\[answer\] mempalace-install=/, "no question was asked");
      assert.equal(holdsMempalaceEntry(world, cli), false);
    });
  }
});

// Regression (security review F1): a child of a rig must not inherit the account's pipx or data locations. A developer
// whose shell names a MemPalace venv in PIPX_HOME must not have `setup` find it, nor run it.
describe("R6 mempalace-install: the locations of the account are never read", () => {
  test("PIPX_HOME of the environment names a MemPalace venv outside the rig: setup does not find it and never runs it", async () => {
    const outside = fs.mkdtempSync(
      path.join(fs.realpathSync.native(os.tmpdir()), "crewrig-outside-"),
    );
    const state = path.join(outside, "state");
    const saved = process.env["PIPX_HOME"];
    process.env["PIPX_HOME"] = pipxHomeWithInterpreter(outside, state);
    try {
      const { world, env } = await machine(false);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.run(
        dir,
        "setup",
        ["--cli", "copilot", ...answerArgs({ "mempalace-install": "no" })],
        { env },
      );

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /MemPalace not found\./, "the venv outside the rig is not detected");
      assert.deepEqual(stubCalls(state, "python"), [], "the venv outside the rig is never run");
    } finally {
      if (saved === undefined) delete process.env["PIPX_HOME"];
      else process.env["PIPX_HOME"] = saved;
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
