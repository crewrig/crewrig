// crewrig-setup-mcp-core.test.ts — the core MCP servers, the Chroma daemon and the HTTP ensure step in a two-root run
// (spec 0318 R6 row `mcp-core`, R9; the check of the row `mcp-core` of docs/distribution-parity-matrix.md).
//
// The template launcher runs `setup --cli <name>` from an organization directory (a clone made from the template), with
// the version root extracted from an archive built from manifest.txt alone and served by a local server
// (scripts/tests/lib/org-rig.ts), a temporary HOME, a PATH that holds node, git and stubs of programs outside the archive
// only (`claude`, `agy`, `pipx`, the MemPalace interpreter and its `chroma` sibling; scripts/tests/lib/mode-b-stubs.ts),
// and `--answer` for every question. No script of the archive is stubbed and the test reads no file of the CrewRig
// checkout at run time: every path asserted is under the extracted version root.
//
// WHY THE SUPERVISOR AND THE HTTP STEP RUN THROUGH A DRIVER AND NOT THROUGH THE LAUNCHER. The launcher strips
// CREWRIG_TEST_SERVICE_PLATFORM and CREWRIG_TEST_SERVICE_BIN_DIR (spec 0315 delta-01 R12) and the service modules run
// `/bin/launchctl` and `/usr/bin/systemctl` by absolute path, so no stub of `launchctl` or `systemctl` can stand between a
// `setup` run that detects an interpreter and the account's real service manager (the rule of
// scripts/tests/lib/real-account-guard.ts). A launcher run therefore never detects an interpreter when it would reach the
// supervisor (it stops at the Chroma binary pre-flight, before any manager call, or finds no interpreter at all), and the
// supervisor and the HTTP ensure step are run from the archive's own modules, loaded from the extracted version root by
// a driver written under the rig's temporary root, against stub managers. The gap this leaves is reported with the file.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { trackRigs, trackServers, runNode } from "./lib/launcher-rig.ts";
import {
  CLI_NAMES,
  IGNORE_TEXT,
  archiveOfVersion,
  daemonFilesUnder,
  hostServices,
  type CliName,
  type World,
} from "./lib/org-rig.ts";
import { treeList } from "./lib/launcher-rig.ts";
import {
  deadPort,
  guardRunEnv,
  isolatedRigEnv,
  isolatedWorld,
  fakeChroma,
  fakeMcpEndpoint,
  managerStubs,
  pipxHomeWithInterpreter,
  stubCalls,
  writeDriver,
} from "./lib/mode-b-stubs.ts";

const rigs = trackRigs();
const servers = trackServers();

const POSIX = process.platform !== "win32";

/** The MCP configuration of each CLI, relative to the home (Claude Code keeps its servers in `~/.claude.json`). */
const CONFIGS: Readonly<Record<CliName, string>> = {
  claude: ".claude.json",
  gemini: ".gemini/settings.json",
  copilot: ".copilot/mcp-config.json",
  antigravity: ".gemini/config/mcp_config.json",
};

const at = (world: World, rel: string): string => path.join(world.rig.home, ...rel.split("/"));

/** The files that the core MCP entries, the Chroma supervisor and the HTTP step name, relative to the version root. */
const CORE_FILES = [
  "scripts/start-chroma-server.ts",
  "scripts/tls-exec.ts",
  "scripts/lib/mempalace-http-wrapper.py",
  "scripts/lib/setup/chroma-install.ts",
  "scripts/lib/setup/ensure-http.ts",
  "config/launchd/com.mempalace.chroma-server.plist",
  "config/launchd/com.mempalace.mcp-server.plist",
  "config/systemd/mempalace-chroma-server.service",
  "config/systemd/mempalace-mcp-server.service",
  "scripts/lib/mempalace-pin.json",
];

/** The JSON object of a CLI's MCP configuration, or `{}` when the file is absent. */
function servers_of(world: World, cli: CliName): Record<string, unknown> {
  const file = at(world, CONFIGS[cli]);
  if (!fs.existsSync(file)) return {};
  const doc = JSON.parse(fs.readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> };
  return doc.mcpServers ?? {};
}

/** Every string of a JSON value, depth first. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

interface DriverOutput {
  ok?: boolean;
  rc?: number;
  lines: string[];
  entries?: Record<string, { command: string; args: string[] }>;
}

/** The environment of a process of the archive's modules: manager stubs, a heartbeat, an MCP endpoint. */
async function driverEnv(
  world: World,
  options: {
    platform: "linux" | "darwin";
    mcpPort: number;
    chromaPort: number;
    failManager?: boolean;
  },
): Promise<{ env: Record<string, string | undefined>; state: string; python: string }> {
  const state = path.join(world.rig.root, `mode-b-state-${options.platform}`);
  const bin = path.join(world.rig.root, `mode-b-bin-${options.platform}`);
  managerStubs(bin, state);
  const pipx = pipxHomeWithInterpreter(world.rig.root, state);
  const python = path.join(pipx, "venvs", "mempalace", "bin", "python");
  return {
    state,
    python,
    env: {
      // The stub directory is not on the PATH: the driver redirects the managers to its files (mode-b-stubs.ts).
      ...isolatedRigEnv(world.rig),
      PATH: world.tools.pathValue,
      CREWRIG_TEST_SERVICE_PLATFORM: options.platform,
      CREWRIG_TEST_SERVICE_BIN_DIR: bin,
      MEMPALACE_CHROMA_PORT: String(options.chromaPort),
      MEMPALACE_MCP_PORT: String(options.mcpPort),
      DRIVER_PYTHON: python,
    },
  };
}

async function runDriver(
  world: World,
  step: "chroma" | "ensure" | "entries",
  cli: CliName,
  env: Record<string, string | undefined>,
): Promise<DriverOutput> {
  const stubDir = env["CREWRIG_TEST_SERVICE_BIN_DIR"] ?? "";
  const run = await runNode(
    world.rig,
    writeDriver(world.rig.root),
    [world.versionRoot(), world.rig.home, step, cli, stubDir],
    { cwd: world.rig.root, env: guardRunEnv(world.rig, env) },
  );
  assert.equal(run.code, 0, run.out);
  return JSON.parse(run.stdout.trim().split("\n").pop() ?? "") as DriverOutput;
}

/** An organization directory and a primed version root (a first `build` caches the version root under the home). */
async function primedOrg(world: World): Promise<string> {
  const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
  const primed = await world.run(dir, "build");
  assert.equal(primed.code, 0, primed.out);
  return dir;
}

describe("R6, R9 mcp-core: the version root holds every file the core entries and the daemon steps name", () => {
  test("scripts/start-chroma-server.ts, the wrapper, the trust wrapper and the supervisor templates are in the extracted archive", async () => {
    const world = await isolatedWorld(rigs, servers);
    await primedOrg(world);

    for (const rel of CORE_FILES) {
      assert.ok(fs.existsSync(path.join(world.versionRoot(), ...rel.split("/"))), `${rel} exists`);
    }
  });
});

describe("R9 mcp-core: with no MemPalace interpreter and no overlay, extension or hook, each CLI gets the documented result", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 0, 'MemPalace not found.' and the manual route, no MemPalace entry, no daemon file, the host's service manager untouched`, async () => {
      const before = hostServices();
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /MemPalace not found\./);
      assert.match(
        run.stdout,
        /pipx install 'mempalace>=\d[^']*'/,
        "the manual route names the pin",
      );
      assert.equal("mempalace" in servers_of(world, cli), false, `${cli} holds no MemPalace entry`);
      if (cli === "claude") {
        assert.deepEqual(
          world.tools
            .calls("claude")
            .filter((argv) => argv[0] === "mcp" && argv[1] === "add" && argv.includes("mempalace")),
          [],
        );
      }
      assert.deepEqual(daemonFilesUnder(treeList(world.rig.home)), []);
      assert.deepEqual(hostServices(), before, "the host's service manager is unchanged");
    });
  }
});

describe("R6 mcp-core: an interpreter that setup detects is held to the pin of the version root", () => {
  test(
    "a version of the pin file in the archive that the interpreter stub is outside of ends the run with exit 1 naming that range",
    { skip: !POSIX },
    async () => {
      const archive = archiveOfVersion("1.0.0-test.pin", {
        replace: { "scripts/lib/mempalace-pin.json": '{"min":"3.13.0","maxExclusive":"4.0"}\n' },
      });
      const world = await isolatedWorld(rigs, servers, archive);
      const state = path.join(world.rig.root, "mode-b-state");
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, "gemini", [], {
        env: { PIPX_HOME: pipxHomeWithInterpreter(world.rig.root, state) },
      });

      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stdout,
        /MemPalace 3\.12\.0 is outside the supported range >=3\.13\.0,<4\.0\./,
      );
      assert.equal("mempalace" in servers_of(world, "gemini"), false);
      assert.deepEqual(stubCalls(state, "chroma"), [], "the chroma stub never ran");
    },
  );

  test(
    "an interpreter in range without `chroma` beside it stops the Chroma step before any service manager call, with the documented fix",
    { skip: !POSIX },
    async () => {
      const before = hostServices();
      const world = await isolatedWorld(rigs, servers);
      const state = path.join(world.rig.root, "mode-b-state");
      const pipx = pipxHomeWithInterpreter(world.rig.root, state);
      fs.rmSync(path.join(pipx, "venvs", "mempalace", "bin", "chroma"));
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, "gemini", [], { env: { PIPX_HOME: pipx } });

      assert.equal(run.code, 1, run.out);
      assert.match(run.stdout, /Detected MemPalace interpreter: .*python \(mempalace 3\.12\.0\)/);
      assert.match(
        run.stdout,
        /ERROR: chroma binary not found at .*chroma — run: pipx inject mempalace/,
      );
      assert.equal("mempalace" in servers_of(world, "gemini"), false);
      assert.deepEqual(hostServices(), before, "the host's service manager is unchanged");
    },
  );
});

describe("R6 mcp-core: the Chroma supervisor, from the archive's own modules, against stub managers", () => {
  for (const platform of ["linux", "darwin"] as const) {
    test(
      `${platform}: the unit is rendered from the version root's template and registered through the stub, the heartbeat is awaited`,
      { skip: !POSIX },
      async () => {
        const world = await isolatedWorld(rigs, servers);
        await primedOrg(world);
        const chroma = await fakeChroma();
        try {
          const { env, state, python } = await driverEnv(world, {
            platform,
            mcpPort: await deadPort(),
            chromaPort: chroma.port,
          });

          const result = await runDriver(world, "chroma", "claude", env);

          assert.equal(result.ok, true, result.lines.join("\n"));
          const unit =
            platform === "linux"
              ? at(world, ".config/systemd/user/mempalace-chroma-server.service")
              : at(world, "Library/LaunchAgents/com.mempalace.chroma-server.plist");
          const text = fs.readFileSync(unit, "utf8");
          assert.doesNotMatch(text, /__[A-Z_]+__/, "no placeholder is left");
          assert.ok(text.includes(path.dirname(python)), "the unit names the interpreter's venv");
          assert.ok(
            fs.existsSync(at(world, ".crewrig/tls-exec.ts")),
            "the trust wrapper was installed from the version root",
          );
          assert.ok(chroma.requests.includes("GET /api/v2/heartbeat"));
          if (platform === "linux") {
            assert.deepEqual(
              stubCalls(state, "systemctl").map((argv) => argv.join(" ")),
              [
                "--user show-environment",
                "--user daemon-reload",
                "--user enable --now mempalace-chroma-server",
              ],
            );
            assert.ok(
              result.lines.includes("  Enabled and started: mempalace-chroma-server.service"),
            );
          } else {
            assert.deepEqual(stubCalls(state, "launchctl"), [["list"], ["load", "-w", unit]]);
            assert.ok(result.lines.includes("  Loaded launchd agent: com.mempalace.chroma-server"));
          }
        } finally {
          await chroma.close();
        }
      },
    );
  }

  test(
    "a systemctl that refuses `enable --now` fails the step with its own message and the manual start of the version root",
    { skip: !POSIX },
    async () => {
      const world = await isolatedWorld(rigs, servers);
      await primedOrg(world);
      const chroma = await fakeChroma();
      try {
        const { env, state } = await driverEnv(world, {
          platform: "linux",
          mcpPort: await deadPort(),
          chromaPort: chroma.port,
        });
        // The one verb that differs: `enable` fails (a stub that records and answers 1 to it only).
        const bin = env["CREWRIG_TEST_SERVICE_BIN_DIR"] ?? "";
        fs.writeFileSync(
          path.join(bin, "systemctl"),
          `#!/bin/sh\necho "$@" >> '${path.join(state, "systemctl.txt")}'\ncase "$*" in *enable*) echo "Failed to connect to bus" >&2; exit 1;; esac\nexit 0\n`,
          { mode: 0o755 },
        );

        const result = await runDriver(world, "chroma", "claude", env);

        assert.equal(result.ok, false);
        assert.ok(
          result.lines.includes("  systemctl: Failed to connect to bus"),
          result.lines.join("\n"),
        );
        assert.ok(
          result.lines.includes(
            `  To run the daemon without the service: node ${path.join(world.versionRoot(), "scripts", "start-chroma-server.ts")}`,
          ),
        );
        assert.ok(result.lines.includes("  ERROR: systemctl --user enable --now failed."));
      } finally {
        await chroma.close();
      }
    },
  );
});

describe("R6 mcp-core: the HTTP ensure step, from the archive's own modules, against a serving daemon", () => {
  for (const cli of CLI_NAMES) {
    test(
      `${cli}: the probe is accepted, the CLI is registered over HTTP and the step ends on its documented result`,
      { skip: !POSIX },
      async () => {
        const world = await isolatedWorld(rigs, servers);
        await primedOrg(world);
        const mcp = await fakeMcpEndpoint();
        try {
          const { env, state } = await driverEnv(world, {
            platform: process.platform === "darwin" ? "darwin" : "linux",
            mcpPort: mcp.port,
            chromaPort: await deadPort(),
          });
          // The CLI's configuration must exist for the registration to rewrite it (Claude Code creates its own).
          if (cli !== "claude") {
            fs.mkdirSync(path.dirname(at(world, CONFIGS[cli])), { recursive: true });
            fs.writeFileSync(at(world, CONFIGS[cli]), '{"mcpServers":{}}\n');
          }

          const result = await runDriver(world, "ensure", cli, env);

          assert.equal(result.rc, 0, result.lines.join("\n"));
          assert.ok(
            mcp.requests.some((line) => line.startsWith("POST /mcp")),
            "the daemon was probed",
          );
          assert.ok(
            result.lines.includes(`  ${cli} now reaches shared memory through the daemon.`),
          );
          const entry = servers_of(world, cli)["mempalace"];
          assert.ok(
            strings(entry).includes(`http://127.0.0.1:${mcp.port}/mcp`),
            `${cli} is registered at the daemon's endpoint: ${JSON.stringify(entry)}`,
          );
          assert.deepEqual(
            stubCalls(state, "systemctl"),
            [],
            "a serving daemon is not reinstalled",
          );
          assert.deepEqual(stubCalls(state, "launchctl"), []);
        } finally {
          await mcp.close();
        }
      },
    );
  }

  test(
    "with no daemon and a service manager that cannot start one, the step ends on return code 1 and registers nothing",
    { skip: !POSIX },
    async () => {
      const world = await isolatedWorld(rigs, servers);
      await primedOrg(world);
      const { env } = await driverEnv(world, {
        platform: process.platform === "darwin" ? "darwin" : "linux",
        mcpPort: await deadPort(),
        chromaPort: await deadPort(),
      });
      // Every manager verb fails: the install cannot succeed, so there is no serving daemon (return code 1).
      const bin = env["CREWRIG_TEST_SERVICE_BIN_DIR"] ?? "";
      for (const name of ["systemctl", "launchctl"] as const) {
        fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      }

      const result = await runDriver(world, "ensure", "gemini", env);

      assert.equal(result.rc, 1, result.lines.join("\n"));
      assert.ok(
        result.lines.some((line) =>
          /ERROR: the daemon supervisor refused to install or start \(R19\)\./.test(line),
        ),
        result.lines.join("\n"),
      );
      assert.equal("mempalace" in servers_of(world, "gemini"), false);
    },
  );
});

describe("R6 mcp-core: the stdio entries of the core servers name files of the version root that exist there", () => {
  for (const cli of CLI_NAMES) {
    test(
      `${cli}: mempalace runs the trust wrapper and the http wrapper of the version root; sequential-thinking runs npx`,
      { skip: !POSIX },
      async () => {
        const world = await isolatedWorld(rigs, servers);
        await primedOrg(world);
        const { env, python } = await driverEnv(world, {
          platform: "linux",
          mcpPort: await deadPort(),
          chromaPort: await deadPort(),
        });
        const root = world.versionRoot();

        const { entries } = await runDriver(world, "entries", cli, env);

        const mempalace = entries?.["mempalace"];
        assert.equal(mempalace?.command, "node");
        assert.deepEqual(mempalace?.args, [
          path.join(root, "scripts", "tls-exec.ts"),
          python,
          path.join(root, "scripts", "lib", "mempalace-http-wrapper.py"),
        ]);
        for (const file of (mempalace?.args ?? []).filter((arg) => arg.startsWith(root))) {
          assert.ok(fs.existsSync(file), `${file} exists in the version root`);
        }
        const seq = entries?.["sequential-thinking"];
        assert.deepEqual(seq?.args.slice(-3), [
          "npx",
          "-y",
          "@modelcontextprotocol/server-sequential-thinking",
        ]);
      },
    );
  }
});
