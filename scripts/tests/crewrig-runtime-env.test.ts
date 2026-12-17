// crewrig-runtime-env.test.ts — the environment policy of the `mempalace` family (spec 0319 R6; R14, environment rows).
// Before any module loads, the entry removes every variable of the classes of 0315 delta-01 R12 (every CREWRIG_* but the
// launcher's, every MEMPALACE_*, MCP_DAEMON_REPLACE_DEADLINE) except the six that the family passes through, so no
// child inherits a stripped one. The proof is observed, not read: `mempalace doctor` runs the first `python3` of the
// PATH, which is a recording stub here, with the environment of the worker; the stub's record shows exactly what a
// child of the family held. `build`, `setup` and `update` keep their own tests (crewrig-env.test.ts,
// crewrig-env-isolation.test.ts); this file adds the family rows and the drift check on the closed lists.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, describe, test } from "node:test";
import { isStrippedForFamily, stripForFamily } from "../lib/crewrig-cli/runtime/env-policy.ts";
import { FAMILIES } from "../lib/crewrig-cli/runtime/families.ts";
import {
  ALLOWLIST,
  LAUNCHER_VARIABLE,
  STRIPPED_NAMES,
  classifyEnvName,
} from "./lib/env-classes.ts";
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { isolationProblems } from "./lib/real-account-guard.ts";
import {
  NO_POSIX_FIXTURES,
  fixtureInterpreter,
  fixtureShell,
  isolatedEnv,
  isolatedLocationEnv,
  newRuntimeWorld,
  requireIsolation,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

/** What spec 0319 R6 lists as stripped for every family: the test seams, the secrets and the TLS variable. */
const SEAMS_AND_SECRETS: readonly string[] = [
  "CREWRIG_TEST_SERVICE_PLATFORM",
  "CREWRIG_TEST_SERVICE_BIN_DIR",
  "CREWRIG_TEST_MOCK_DAEMON",
  "CREWRIG_TEST_ANYTHING_ELSE",
  "MEMPALACE_MCP_EVICT_CMD",
  "MEMPALACE_MCP_EXPECTED_PID",
  "MEMPALACE_MCP_LISTENER_PID",
  "MEMPALACE_MCP_LABEL",
  "MEMPALACE_MCP_UNIT",
  "MEMPALACE_MCP_LAUNCHER_PATH",
  "MEMPALACE_TLS_EXEC_PATH",
  "MCP_DAEMON_REPLACE_DEADLINE",
  "MEMPALACE_MCP_HTTP_TOKEN",
  "MEMPALACE_MCP_TOKEN_FILE",
  "CREWRIG_TLS_CA",
];

const SIX = (root: string): Record<string, string> => ({
  MEMPALACE_MCP_HOST: "127.0.0.9",
  MEMPALACE_MCP_PORT: "9",
  MEMPALACE_CHROMA_HOST: "127.0.0.8",
  MEMPALACE_CHROMA_PORT: "8",
  MEMPALACE_PALACE_PATH: path.join(root, "palace"),
  MEMPALACE_PYTHON: path.join(root, "python-that-does-not-exist"),
});

/** The environment that the first interpreter of the PATH received from `mempalace doctor`, or undefined. */
async function workerEnvironment(
  world: RuntimeWorld,
  extra: Record<string, string | undefined>,
): Promise<{
  env: Record<string, string | undefined>;
  run: Awaited<ReturnType<RuntimeWorld["run"]>>;
}> {
  // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
  const run = await world.run(["mempalace", "doctor"], {
    allowRealServiceManagerReadOnly: true,
    env: extra,
  });
  const probe = world.stubs.calls().find((call) => call.tool === "python3");
  assert.ok(
    probe !== undefined,
    `doctor ran no interpreter; exit ${run.code}: ${run.out.slice(-600)}`,
  );
  return { env: probe.env, run };
}

const NO_PROBE =
  process.platform === "win32" &&
  "the doctor looks for `python.exe` and the `py` launcher on Windows, not for a `python3` stub";

describe("R6: the six allowed variables reach the module", { skip: NO_PROBE }, () => {
  test("each of MEMPALACE_MCP_HOST, MEMPALACE_MCP_PORT, MEMPALACE_CHROMA_HOST, MEMPALACE_CHROMA_PORT, MEMPALACE_PALACE_PATH and MEMPALACE_PYTHON is in the environment of a child, unchanged", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const six = SIX(world.rig.root);

    const { env } = await workerEnvironment(world, six);

    for (const [name, value] of Object.entries(six)) assert.equal(env[name], value, name);
  });

  test("the launcher variable, HOME, PATH and the certificate variables are not in the classes and are unaffected", async () => {
    const world = await newRuntimeWorld(rigs, servers);

    const { env } = await workerEnvironment(world, {
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corp.pem",
      SSL_CERT_FILE: "/etc/ssl/cert.pem",
      REPO_DIR: "/somewhere",
      MCP_SOMETHING_ELSE: "kept",
    });

    assert.equal(env[LAUNCHER_VARIABLE], world.world.server.origin);
    assert.equal(env["NODE_EXTRA_CA_CERTS"], "/etc/ssl/corp.pem");
    assert.equal(env["SSL_CERT_FILE"], "/etc/ssl/cert.pem");
    assert.equal(env["REPO_DIR"], "/somewhere");
    assert.equal(env["MCP_SOMETHING_ELSE"], "kept");
    assert.equal(env["HOME"], world.home);
    assert.ok(typeof env["PATH"] === "string" && env["PATH"].startsWith(world.stubs.dir));
  });

  test("an allowed variable that is empty or unset leaves the default behaviour (the daemon port is the default one)", async () => {
    const world = await newRuntimeWorld(rigs, servers);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env: { MEMPALACE_MCP_HOST: "", MEMPALACE_MCP_PORT: "" },
    });

    assert.match(run.stdout, /endpoint: http:\/\/127\.0\.0\.1:41893\/mcp/);
  });
});

describe(
  "R6: each stripped variable, each seam and each secret has no effect",
  { skip: NO_PROBE },
  () => {
    test("none of the seams, secrets, the TLS variable or any other MEMPALACE_* and CREWRIG_* name reaches a child", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const values = Object.fromEntries(
        [...SEAMS_AND_SECRETS, ...STRIPPED_NAMES].map((name) => [
          name,
          path.join(world.rig.root, `value-of-${name}`),
        ]),
      );

      const { env, run } = await workerEnvironment(world, {
        ...values,
        ...SIX(world.rig.root),
        MEMPALACE_MCP_HTTP_TOKEN: "SENTINEL-ENV-TOKEN",
        crewrig_test_lower: "1",
      });

      for (const name of Object.keys(values)) {
        if (ALLOWLIST.includes(name)) continue;
        assert.equal(env[name], undefined, `${name} reached a child`);
      }
      assert.equal(env["crewrig_test_lower"], undefined);
      assert.doesNotMatch(run.out, /SENTINEL-ENV-TOKEN/);
      for (const name of ALLOWLIST) assert.ok(env[name] !== undefined, `${name} was stripped`);
    });

    test("MEMPALACE_MCP_EVICT_CMD set to a command that creates a marker file: the marker never appears", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const marker = path.join(world.rig.root, "evict-marker");
      const script = path.join(world.rig.root, "evict.cjs");
      fs.writeFileSync(
        script,
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "evicted");\n`,
      );
      const evict = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`;

      for (const sub of ["doctor", "status", "repair"]) {
        // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
        await world.run(["mempalace", sub], {
          allowRealServiceManagerReadOnly: true,
          env: { MEMPALACE_MCP_EVICT_CMD: evict, MEMPALACE_MCP_PORT: "9" },
        });
      }

      assert.equal(fs.existsSync(marker), false, "the eviction command ran");
      for (const call of world.stubs.calls())
        assert.equal(call.env["MEMPALACE_MCP_EVICT_CMD"], undefined, call.tool);
    });

    test("CREWRIG_TLS_CA naming a missing file produces no warning and no change of the exit code under the family", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const missing = path.join(world.rig.root, "no-such-bundle.pem");

      // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
      const without = await world.run(["mempalace", "repair"], {
        allowRealServiceManagerReadOnly: true,
      });
      // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
      const withCa = await world.run(["mempalace", "repair"], {
        allowRealServiceManagerReadOnly: true,
        env: { CREWRIG_TLS_CA: missing },
      });

      assert.equal(withCa.code, without.code);
      assert.doesNotMatch(withCa.out, /CREWRIG_TLS_CA|no-such-bundle/);
      assert.equal(withCa.stderr, without.stderr);
    });
  },
);

describe("R6: the entry reads the family from its first argument, before any module loads", () => {
  /** What survives `import env.ts` in a process whose first argument is `first`, run from the cached version. */
  async function survivors(
    world: RuntimeWorld,
    first: string,
    env: Record<string, string>,
  ): Promise<string[]> {
    await world.cache();
    const dump = path.join(world.rig.root, "dump-env.mjs");
    const envModule = pathToFileURL(
      path.join(world.versionRoot, "scripts", "lib", "crewrig-cli", "env.ts"),
    ).href;
    fs.writeFileSync(
      dump,
      `import ${JSON.stringify(envModule)};\nprocess.stdout.write(JSON.stringify(Object.keys(process.env)));\n`,
    );
    const run = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", dump, first],
      {
        env: isolatedEnv(world.rig, env),
        encoding: "utf8",
      },
    );
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout) as string[];
  }

  test("under `mempalace` the six survive and every other name of the classes is gone", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const names = [...SEAMS_AND_SECRETS, ...STRIPPED_NAMES, ...ALLOWLIST, LAUNCHER_VARIABLE];

    // The values are under the temporary root: the guard of the real account refuses a MEMPALACE_PYTHON or a
    // MEMPALACE_PALACE_PATH that names anything else.
    const kept = await survivors(
      world,
      "mempalace",
      Object.fromEntries(names.map((n) => [n, path.join(world.rig.root, "x")])),
    );

    for (const name of names) {
      const expected = ALLOWLIST.includes(name) || name === LAUNCHER_VARIABLE;
      assert.equal(kept.includes(name), expected, name);
    }
  });

  test("an unknown command, no command and a differently spelt family keep stripping every class, as build, setup, update and catalog do", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const names = [...SEAMS_AND_SECRETS, ...STRIPPED_NAMES];
    // Under the temporary root: the guard of the real account refuses a CREWRIG_USAGE_ROOT or a MEMPALACE_PYTHON elsewhere.
    const env = Object.fromEntries(names.map((n) => [n, path.join(world.rig.root, "x")]));

    for (const first of [
      "build",
      "setup",
      "update",
      "catalog",
      "frobnicate",
      "Mempalace",
      "History",
      "Machine",
    ]) {
      const kept = await survivors(world, first, env);
      // `setup` and `update` alone release CREWRIG_TLS_CA, for their TLS step (spec 0315 R52).
      const released = first === "setup" || first === "update" ? ["CREWRIG_TLS_CA"] : [];

      for (const name of names)
        assert.equal(kept.includes(name), released.includes(name), `${first}: ${name}`);
    }

    // catalog is an organization command: it keeps exactly what build keeps (the three-command policy, not a family's).
    const [catalog, build] = await Promise.all([
      survivors(world, "catalog", env),
      survivors(world, "build", env),
    ]);
    assert.deepEqual([...catalog].sort(), [...build].sort(), "catalog keeps what build does not");
  });
});

describe("R6: the lists of the family are closed (drift check)", () => {
  /** The trees whose code the served subcommands run, and the files that print or build their messages. */
  const SOURCES = [
    "scripts/lib/service",
    "scripts/lib/crewrig-cli/runtime",
    "scripts/lib/mempalace-registration.ts",
    "scripts/lib/mempalace-python.ts",
    "scripts/lib/setup/ensure-http.ts",
    "scripts/lib/setup/ensure-http-probe.ts",
    "scripts/lib/usage-store/mcp.js",
    "scripts/lib/runtime-command.ts",
  ];
  /** Names that sit beside the classes but are constants of the source, not variables a user sets. */
  const NOT_VARIABLES = new Set([
    "MCP_DAEMON_HOST_DEFAULT",
    "MCP_DAEMON_PORT_DEFAULT",
    "MCP_DAEMON_UNIT_DEFAULT",
    "MCP_DAEMON_LABEL_DEFAULT",
  ]);

  function filesOf(rel: string): string[] {
    const abs = path.join(REPO, rel);
    if (!fs.statSync(abs).isDirectory()) return [abs];
    return fs
      .readdirSync(abs, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name));
  }

  test("every MEMPALACE_*, CREWRIG_* and MCP_DAEMON_* name that the served code mentions is placed: allowed, or stripped by the policy", () => {
    const names = new Set<string>();
    for (const rel of SOURCES) {
      for (const file of filesOf(rel)) {
        for (const match of fs
          .readFileSync(file, "utf8")
          .matchAll(/\b(?:MEMPALACE|CREWRIG|MCP_DAEMON)_[A-Z0-9_]+\b/g)) {
          names.add(match[0]);
        }
      }
    }

    assert.ok(names.size > 10, "the scan found almost no name; the source list is stale");
    for (const name of [...names].sort()) {
      if (NOT_VARIABLES.has(name) || name.endsWith("_")) continue;
      const cls = classifyEnvName(name);
      assert.notEqual(
        cls,
        "uncovered",
        `${name} sits beside the classes and no list places it: a delta of spec 0319 must`,
      );
      const stripped = isStrippedForFamily("mempalace", name);
      assert.equal(
        stripped,
        cls === "stripped",
        `${name}: the oracle says ${cls}, the policy says stripped=${stripped}`,
      );
    }
  });

  test("the allowed list of the family is exactly the six of delta-01 R12, and every seam, secret and the TLS variable is stripped", () => {
    for (const name of ALLOWLIST) assert.equal(isStrippedForFamily("mempalace", name), false, name);
    for (const name of [...SEAMS_AND_SECRETS, ...STRIPPED_NAMES])
      assert.equal(isStrippedForFamily("mempalace", name), true, name);
    assert.equal(isStrippedForFamily("mempalace", LAUNCHER_VARIABLE), false);
    assert.equal(isStrippedForFamily("mempalace", "HOME"), false);
    assert.equal(isStrippedForFamily("mempalace", "NODE_EXTRA_CA_CERTS"), false);
  });

  test("stripForFamily removes, from a real environment object, exactly the stripped names and reports them", () => {
    const env: NodeJS.ProcessEnv = {
      HOME: "/h",
      PATH: "/p",
      MEMPALACE_MCP_PORT: "1",
      MEMPALACE_X: "2",
      CREWRIG_TEST_A: "3",
      CREWRIG_RELEASE_BASE_URL: "u",
    };

    const removed = stripForFamily("mempalace", env);

    assert.deepEqual(removed.sort(), ["CREWRIG_TEST_A", "MEMPALACE_X"]);
    assert.deepEqual(Object.keys(env).sort(), [
      "CREWRIG_RELEASE_BASE_URL",
      "HOME",
      "MEMPALACE_MCP_PORT",
      "PATH",
    ]);
  });

  test("every family of the table has a policy, so a family added without one fails here", () => {
    for (const family of FAMILIES)
      assert.doesNotThrow(() => isStrippedForFamily(family.name, "CREWRIG_TEST_X"), family.name);
  });
});

describe("R6: one predicate defines the classes, for the three commands and for the family alike", () => {
  /**
   * [name, in a class of delta-01 R12, stripped for build and any command named in no argument, stripped for the
   * mempalace family]. `setup` and `update` alone release CREWRIG_TLS_CA (spec 0315 R52, crewrig-env.test.ts).
   */
  const TABLE: ReadonlyArray<readonly [string, boolean, boolean, boolean]> = [
    ["CREWRIG_RELEASE_BASE_URL", false, false, false],
    ["crewrig_release_base_url", false, false, false],
    ["CREWRIG_TLS_CA", true, true, true],
    ["crewrig_tls_ca", true, true, true],
    ["CREWRIG_TEST_X", true, true, true],
    ["CREWRIG_TEST_SERVICE_PLATFORM", true, true, true],
    ["CREWRIG_UNLISTED_FUTURE_SETTING", true, true, true],
    ["MEMPALACE_MCP_HOST", true, false, false],
    ["mempalace_mcp_host", true, false, false],
    ["MEMPALACE_PYTHON", true, false, false],
    ["MEMPALACE_X", true, true, true],
    ["mempalace_x", true, true, true],
    ["MEMPALACE_MCP_HTTP_TOKEN", true, true, true],
    ["MEMPALACE_MCP_EVICT_CMD", true, true, true],
    ["MCP_DAEMON_REPLACE_DEADLINE", true, true, true],
    ["mcp_daemon_replace_deadline", true, true, true],
    ["MCP_DAEMON_OTHER", false, false, false],
    ["HOME", false, false, false],
    ["PATH", false, false, false],
    ["NODE_EXTRA_CA_CERTS", false, false, false],
    ["SSL_CERT_FILE", false, false, false],
  ];

  test("env.ts and env-policy.ts agree with the table on every name, in any letter case", async () => {
    // Importing env.ts strips the classes from this process, as it does in the entry; the table names are only compared.
    const { isStrippedVariable } = await import("../lib/crewrig-cli/env.ts");
    const { inStrippedClasses, isStrippedForFamily } =
      await import("../lib/crewrig-cli/runtime/env-policy.ts");

    for (const [name, inClass, commands, family] of TABLE) {
      assert.equal(inStrippedClasses(name), inClass, `${name}: class`);
      assert.equal(
        isStrippedVariable(name),
        commands,
        `${name}: build and the commands that release nothing`,
      );
      assert.equal(isStrippedForFamily("mempalace", name), family, `${name}: mempalace family`);
    }
  });

  test("env.ts holds no class test of its own: the classes are written once, in env-policy.ts", () => {
    const source = fs.readFileSync(
      path.join(REPO, "scripts", "lib", "crewrig-cli", "env.ts"),
      "utf8",
    );
    const code = source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");

    assert.doesNotMatch(code, /startsWith\(\s*["'](CREWRIG|MEMPALACE)_/);
    assert.doesNotMatch(code, /MCP_DAEMON_REPLACE_DEADLINE/);
  });
});

describe(
  "no real interpreter can be found or spawned: pipx's home, the XDG directories and the PATH are all the rig's",
  { skip: NO_PROBE },
  () => {
    /** A stand-in for the account's pipx: a venv whose python writes a marker if it is ever run. */
    function realLookingPipx(root: string): {
      home: string;
      marker: string;
      pythons: string[];
    } {
      const home = fs.mkdtempSync(path.join(fs.realpathSync(root), "real-looking-pipx-"));
      const marker = path.join(home, "WAS-RUN");
      const pythons: string[] = [];
      // PIPX_HOME/venvs/mempalace, and XDG_DATA_HOME/pipx/venvs/mempalace: the two places the lookup derives from a variable
      for (const venv of [
        path.join(home, "venvs", "mempalace"),
        path.join(home, "pipx", "venvs", "mempalace"),
      ]) {
        const bin = path.join(venv, "bin");
        fs.mkdirSync(bin, { recursive: true });
        const python = path.join(bin, "python");
        fs.writeFileSync(python, `#!/bin/sh\necho "$0 $*" >> '${marker}'\nexit 0\n`, {
          mode: 0o755,
        });
        pythons.push(python);
      }
      return { home, marker, pythons };
    }

    test("the child receives PIPX_HOME and the XDG and APPDATA variables under the rig, whatever this process holds", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const names = [
        "PIPX_HOME",
        "PIPX_BIN_DIR",
        "XDG_DATA_HOME",
        "XDG_CONFIG_HOME",
        "XDG_STATE_HOME",
        "XDG_CACHE_HOME",
        "LOCALAPPDATA",
        "APPDATA",
      ];
      const real = realLookingPipx(world.rig.root);
      const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
      for (const name of names) process.env[name] = real.home;
      try {
        const env = world.env();

        for (const name of names) {
          assert.ok(
            env[name]?.startsWith(world.rig.root),
            `${name}=${env[name]} is not under the rig`,
          );
        }
        assert.deepEqual(isolationProblems(world.rig.env(env)), []);
        assert.ok(isolatedEnv(world.rig)["PIPX_HOME"]?.startsWith(world.rig.root));
      } finally {
        for (const name of names) {
          if (saved[name] === undefined) delete process.env[name];
          else process.env[name] = saved[name];
        }
      }
    });

    test(
      "every other spelling of a location variable that this process holds is removed from the child's environment",
      {
        skip: process.platform === "win32" && "a Windows process holds one spelling of a name",
      },
      () => {
        const rig = rigs.make();
        const spellings = ["LocalAppData", "Pipx_Home", "xdg_data_home", "Temp", "tmpdir"];
        for (const name of spellings) process.env[name] = "/somewhere/real";
        try {
          const locations = isolatedLocationEnv(rig);

          for (const name of spellings) {
            assert.ok(
              Object.hasOwn(locations, name) && locations[name] === undefined,
              `${name} would reach the child`,
            );
          }
          assert.ok(locations["LOCALAPPDATA"]?.startsWith(rig.root));
          assert.ok(locations["TEMP"]?.startsWith(rig.root));
          const child = rig.env(locations);
          for (const name of spellings) assert.equal(child[name], undefined, name);
        } finally {
          for (const name of spellings) delete process.env[name];
        }
      },
    );

    test("mempalace doctor through the launcher never runs an interpreter of a pipx home that this process names", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const real = realLookingPipx(world.rig.root);
      const names = ["PIPX_HOME", "XDG_DATA_HOME", "LOCALAPPDATA"];
      const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
      for (const name of names) process.env[name] = real.home;
      try {
        // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
        const run = await world.run(["mempalace", "doctor"], {
          allowRealServiceManagerReadOnly: true,
          env: { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: "9" },
        });

        assert.equal(run.code, 1, run.out);
        assert.equal(
          fs.existsSync(real.marker),
          false,
          "an interpreter of the pipx home of this process was run",
        );
        // The lookup did run: its probe reached the PATH stub, not the venv, and every program it started is a rig stub.
        const calls = world.stubs.calls();
        assert.ok(
          calls.some((call) => call.tool === "python3"),
          "the detection probe never ran",
        );
        for (const call of calls)
          assert.ok(["python3", "mempalace", "pipx"].includes(call.tool), call.tool);
        for (const call of calls)
          assert.ok(
            call.env["PIPX_HOME"]?.startsWith(world.rig.root),
            `${call.tool}: PIPX_HOME=${call.env["PIPX_HOME"]}`,
          );
      } finally {
        for (const name of names) {
          if (saved[name] === undefined) delete process.env[name];
          else process.env[name] = saved[name];
        }
      }
    });

    test("with the child's own environment, no candidate of the interpreter lookup and no program of it resolves outside the rig", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      await world.cache();
      const module = pathToFileURL(
        path.join(world.versionRoot, "scripts", "lib", "mempalace-python.ts"),
      ).href;
      const file = path.join(world.rig.root, "candidates.mjs");
      fs.writeFileSync(
        file,
        `import { findOnPath, mempalacePythonCandidates } from ${JSON.stringify(module)};\n` +
          `const found = Object.fromEntries(["mempalace", "mempalace-mcp", "python3", "python", "pipx", "py"].map((n) => [n, findOnPath(n, process.env, undefined) ?? null]));\n` +
          `process.stdout.write(JSON.stringify({ candidates: mempalacePythonCandidates(process.env), found }));\n`,
      );

      const run = spawnSync(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", file],
        {
          cwd: world.rig.root,
          env: world.rig.env(world.env()),
          encoding: "utf8",
        },
      );

      assert.equal(run.status, 0, run.stderr);
      const { candidates, found } = JSON.parse(run.stdout) as {
        candidates: string[];
        found: Record<string, string | null>;
      };
      for (const candidate of candidates) {
        assert.ok(
          candidate === "python3" || candidate.startsWith(world.rig.root),
          `a candidate outside the rig: ${candidate}`,
        );
      }
      for (const [name, resolved] of Object.entries(found)) {
        assert.ok(
          resolved === null || resolved.startsWith(world.rig.root),
          `${name} resolves outside the rig: ${resolved}`,
        );
      }
      assert.equal(
        found["python3"]?.startsWith(world.stubs.dir),
        true,
        "python3 is not the rig's stub",
      );
      assert.equal(found["pipx"]?.startsWith(world.stubs.dir), true, "pipx is not the rig's stub");
    });
  },
);

describe("R6: the extension family (internal, spec 0321 R7) keeps no variable of the classes", () => {
  const PLANTED = [
    "MEMPALACE_MCP_HOST",
    "MEMPALACE_MCP_PORT",
    "MEMPALACE_PYTHON",
    "CREWRIG_USAGE_ROOT",
    "CREWRIG_SESSION_ID",
    "CREWRIG_TASK",
    "CREWRIG_TLS_CA",
    ...SEAMS_AND_SECRETS,
  ];

  test("policy row: every variable of the classes is stripped; the launcher variable and the closed base are not", () => {
    for (const name of PLANTED)
      assert.equal(isStrippedForFamily("extension", name), true, `extension ${name}`);
    assert.equal(
      isStrippedForFamily("extension", LAUNCHER_VARIABLE),
      false,
      "the launcher variable",
    );
    for (const name of ["HOME", "PATH", "TMPDIR", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"])
      assert.equal(isStrippedForFamily("extension", name), false, `extension ${name}`);
  });

  test("the entry reads the family from its first argument: no planted variable reaches the flow, HOME and PATH do", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    await world.cache();
    const file = path.join(world.rig.root, "dump-extension.mjs");
    const envModule = pathToFileURL(
      path.join(world.versionRoot, "scripts", "lib", "crewrig-cli", "env.ts"),
    ).href;
    fs.writeFileSync(
      file,
      `import ${JSON.stringify(envModule)};\nprocess.stdout.write(JSON.stringify(Object.keys(process.env)));\n`,
    );
    const run = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", file, "extension"],
      {
        env: isolatedEnv(
          world.rig,
          Object.fromEntries(PLANTED.map((name) => [name, path.join(world.rig.root, "x")])),
        ),
        encoding: "utf8",
      },
    );

    assert.equal(run.status, 0, run.stderr);
    const kept = JSON.parse(run.stdout) as string[];
    for (const name of PLANTED) assert.equal(kept.includes(name), false, `extension ${name}`);
    assert.equal(kept.includes("HOME"), true, "HOME");
    assert.equal(kept.includes("PATH"), true, "PATH");
  });
});

describe("R6: the history and machine families (closed table: history keeps the six, machine keeps none)", () => {
  const SIX = [
    "MEMPALACE_MCP_HOST",
    "MEMPALACE_MCP_PORT",
    "MEMPALACE_CHROMA_HOST",
    "MEMPALACE_CHROMA_PORT",
    "MEMPALACE_PALACE_PATH",
    "MEMPALACE_PYTHON",
  ];
  /** The three settings that the importers read in a checkout (flow.ts) and that the closed table does not keep. */
  const READ_BY_THE_TASK_FORM = [
    "MEMPALACE_HISTORY_WING",
    "MEMPALACE_HISTORY_AGENT",
    "MEMPALACE_EXTRACT",
  ];

  test("policy rows: history keeps the six and the launcher variable; machine keeps neither; both strip every seam and secret", () => {
    for (const name of SIX) {
      assert.equal(isStrippedForFamily("history", name), false, `history ${name}`);
      assert.equal(isStrippedForFamily("machine", name), true, `machine ${name}`);
    }
    for (const family of ["history", "machine"] as const) {
      for (const name of [...SEAMS_AND_SECRETS, ...STRIPPED_NAMES, ...READ_BY_THE_TASK_FORM]) {
        assert.equal(isStrippedForFamily(family, name), true, `${family} ${name}`);
      }
      assert.equal(isStrippedForFamily(family, LAUNCHER_VARIABLE), false, family);
      for (const name of [
        "HOME",
        "PATH",
        "SHELL",
        "NODE_EXTRA_CA_CERTS",
        "SSL_CERT_FILE",
        "CLAUDE_PROJECTS_DIR",
      ]) {
        assert.equal(isStrippedForFamily(family, name), false, `${family} ${name}`);
      }
    }
  });

  test("the entry reads the family from its first argument: history keeps the six, machine strips them", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const dump = async (first: string): Promise<string[]> => {
      await world.cache();
      const file = path.join(world.rig.root, `dump-${first}.mjs`);
      const envModule = pathToFileURL(
        path.join(world.versionRoot, "scripts", "lib", "crewrig-cli", "env.ts"),
      ).href;
      fs.writeFileSync(
        file,
        `import ${JSON.stringify(envModule)};\nprocess.stdout.write(JSON.stringify(Object.keys(process.env)));\n`,
      );
      const run = spawnSync(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", file, first],
        {
          env: isolatedEnv(
            world.rig,
            Object.fromEntries(
              [...SIX, ...READ_BY_THE_TASK_FORM, ...SEAMS_AND_SECRETS].map((n) => [
                n,
                path.join(world.rig.root, "x"),
              ]),
            ),
          ),
          encoding: "utf8",
        },
      );
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout) as string[];
    };

    const history = await dump("history");
    const machine = await dump("machine");

    for (const name of SIX) assert.equal(history.includes(name), true, `history ${name}`);
    for (const name of [...READ_BY_THE_TASK_FORM, ...SEAMS_AND_SECRETS])
      assert.equal(history.includes(name), false, `history ${name}`);
    for (const name of [...SIX, ...READ_BY_THE_TASK_FORM, ...SEAMS_AND_SECRETS])
      assert.equal(machine.includes(name), false, `machine ${name}`);
  });

  test("drift check: every MEMPALACE_*, CREWRIG_* and MCP_DAEMON_* name that the history, machine and extension code mentions is placed", () => {
    const sources = [
      "scripts/lib/history-import",
      "scripts/lib/doctor-shell.ts",
      "scripts/lib/playwright-mcp.ts",
      "scripts/lib/playwright-mcp-claude.ts",
      "scripts/lib/playwright-mcp-contract.ts",
      "scripts/lib/playwright-mcp-shape.ts",
      "scripts/lib/crewrig-cli/runtime/history.ts",
      "scripts/lib/crewrig-cli/runtime/machine.ts",
      "scripts/lib/crewrig-cli/runtime/extension.ts",
      "scripts/lib/crewrig-cli/extension",
    ];
    const names = new Set<string>();
    for (const rel of sources) {
      const abs = path.join(REPO, rel);
      const files = fs.statSync(abs).isDirectory()
        ? fs
            .readdirSync(abs, { withFileTypes: true })
            .filter((e) => e.isFile() && /\.(ts|py)$/.test(e.name))
            .map((e) => path.join(abs, e.name))
        : [abs];
      for (const file of files) {
        for (const match of fs
          .readFileSync(file, "utf8")
          .matchAll(/\b(?:MEMPALACE|CREWRIG)_[A-Z0-9_]+\b/g))
          names.add(match[0]);
      }
    }

    assert.ok(names.size >= 4, `the scan found ${names.size} names; the source list is stale`);
    for (const name of [...names].sort()) {
      if (name.endsWith("_")) continue;
      const oracle = classifyEnvName(name);
      // The extension family keeps no variable, as machine does: the launcher variable is the only one it may hold.
      for (const family of ["history", "machine", "extension"] as const) {
        const placed = isStrippedForFamily(family, name);
        const expected = family === "history" ? oracle === "stripped" : oracle !== "launcher";
        assert.equal(
          placed,
          expected,
          `${family} ${name}: oracle ${oracle}, policy stripped=${placed}`,
        );
      }
    }
  });

  test(
    "machine doctor-shell: the shell that is probed sees none of the six, a seam or the TLS variable; HOME and PATH stay",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const file = path.join(world.rig.newDir("probe-shell"), "probe-sh");
      // The shell reports what it inherited inside the one alias line that doctor-shell prints back as a warning.
      fs.writeFileSync(
        file,
        `#!/bin/sh\nprintf "alias rm='rm -i port=[%s] host=[%s] tls=[%s] seam=[%s] home=[%s]'\\n" "$MEMPALACE_MCP_PORT" "$MEMPALACE_MCP_HOST" "$CREWRIG_TLS_CA" "$CREWRIG_TEST_X" "$HOME"\n`,
      );
      fs.chmodSync(file, 0o755);

      const run = await world.run(["machine", "doctor-shell"], {
        env: {
          SHELL: file,
          MEMPALACE_MCP_PORT: "9",
          MEMPALACE_MCP_HOST: "127.0.0.9",
          CREWRIG_TLS_CA: path.join(world.rig.root, "ca.pem"),
          CREWRIG_TEST_X: "1",
        },
      });

      assert.equal(run.code, 0, run.out);
      assert.ok(
        run.stdout.includes(`port=[] host=[] tls=[] seam=[] home=[${world.home}]`),
        run.stdout,
      );
    },
  );

  test(
    "history prune through the launcher: the six reach the helper, MEMPALACE_HISTORY_WING and a seam do not",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const fx = fixtureInterpreter(world.rig);
      fx.setDrawers(world.home, ["app-2020-01-01-abcdef12"]);

      const run = await world.run(["history", "prune"], {
        env: {
          MEMPALACE_PYTHON: fx.file,
          MEMPALACE_MCP_PORT: "9",
          MEMPALACE_HISTORY_WING: "other",
          CREWRIG_TEST_X: "1",
          CREWRIG_TLS_CA: "x",
        },
      });

      assert.equal(run.code, 0, run.out);
      const helper = fx.records().find((record) => record.kind === "prune");
      assert.equal(helper?.env["MEMPALACE_MCP_PORT"], "9");
      assert.equal(helper?.env["MEMPALACE_PYTHON"], fx.file);
      for (const name of ["MEMPALACE_HISTORY_WING", "CREWRIG_TEST_X", "CREWRIG_TLS_CA"])
        assert.equal(helper?.env[name], undefined, name);
    },
  );
});
