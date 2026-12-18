// crewrig-runtime-closure.test.ts — the archive closure of the family commands (spec 0319 R3, R12; R14, row "each run on
// the extracted archive and a fixture home"). The archive is built from scripts/lib/framework-release/manifest.txt plus
// one fake extension tree (HELLO_WORLD_TREE: this lane builds no dist/extensions), cached by the launcher as the version
// root under a fresh HOME, and every served subcommand runs from it through the
// launcher with the stub PATH: no missing file, no module-type warning on standard error (0315 R11), no `task`, no
// Taskfile.yml, no node_modules, no write beneath the version root (a digest before and after).
//
// POLICY (owner-approved, ticket #2236): `stop`, `uninstall-daemon`, `switch-http` and `rotate-token` are never run through
// the launcher (the service modules run the real service manager by absolute path); they run at module level, in a child
// Node.js process of the archive's own modules, against the inert manager stubs. Every child's environment passes the
// guard of the real account before it is spawned.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, describe, test } from "node:test";
import { REPO, testManifestEntries, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { usageWorld } from "./lib/usage-family-rig.ts";
import {
  digestTree,
  filesUnder,
  NO_MANAGER_STUB,
  NO_POSIX_FIXTURES,
  fixtureInterpreter,
  fixtureShell,
  runFamilyAtModuleLevel,
  assertLauncherRunIsSafe,
  isolatedEnv,
  newRuntimeWorld,
  requireIsolation,
  runLifecycleFromVersionRoot,
  runSwitchFromVersionRoot,
  runtimeArchive,
  startDaemon,
  writeAllAssistants,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

const FAILURE = /ERR_MODULE_NOT_FOUND|Cannot find module|MODULE_NOT_FOUND|ENOENT|no such file/i;
const WARNING = /Warning|MODULE_TYPELESS_PACKAGE_JSON|Module type of file|ExperimentalWarning/;
const TASK_FORM = /\btask\s+[a-z][\w-]*:[\w:-]+|\btask\s+import-|Taskfile/;
/** The entry scripts of the task form: the archive ships none of them (R12; plan v2 7a). */
const TASK_ENTRIES = [
  "scripts/doctor-mempalace.ts",
  "scripts/status-mcp-server.ts",
  "scripts/switch-mempalace-http.ts",
  "scripts/repair-mempalace-http.ts",
  "scripts/stop-mcp-server.ts",
  "scripts/uninstall-mcp-daemon.ts",
];

/**
 * The one extension tree of the archive: `dist/extensions/core/hello-world`, an extension.json with no MCP server, so no
 * bundle entry point is due. A checkout holds no dist/extensions unless the framework release build staged one, and this
 * lane runs without esbuild. The flow reads the tree (spec 0321 R4); with no assistant present, `install` exits 0 before
 * it reads the vendored YAML. This file proves the closure of the modules, not the bundle.
 */
const HELLO_WORLD_TREE = {
  "dist/extensions/core/hello-world/extension.json": `${JSON.stringify(
    {
      name: "hello-world",
      version: "1.0.0",
      description: "Fixture extension of the archive closure test.",
    },
    null,
    2,
  )}\n`,
};

/** A cached version root holding what the manifest ships and HELLO_WORLD_TREE, and nothing of the checkout. */
async function cachedWorld(): Promise<RuntimeWorld> {
  const world = await newRuntimeWorld(rigs, servers, {
    archive: runtimeArchive({ replace: HELLO_WORLD_TREE }),
  });
  await world.cache();
  return world;
}

describe("R12: the archive built from the manifest carries what the family loads, and nothing of the task form", () => {
  test("the shared message function and every file of the runtime layer are in the version root", async () => {
    const world = await cachedWorld();
    const files = new Set(filesUnder(world.versionRoot));

    for (const name of [
      "scripts/lib/runtime-command.ts",
      "scripts/lib/crewrig-cli/runtime/families.ts",
      "scripts/lib/crewrig-cli/runtime/args.ts",
      "scripts/lib/crewrig-cli/runtime/env-policy.ts",
      "scripts/lib/crewrig-cli/runtime/writer.ts",
      "scripts/lib/crewrig-cli/runtime/child.ts",
      "scripts/lib/crewrig-cli/runtime/guard.ts",
      "scripts/lib/crewrig-cli/runtime/mempalace.ts",
      "scripts/lib/crewrig-cli/runtime/run.ts",
      "scripts/lib/crewrig-cli/runtime/worker.ts",
      "scripts/lib/service/mcp-status.ts",
      "scripts/lib/service/switch-transaction.ts",
      "scripts/lib/service/doctor-run.ts",
      "scripts/lib/service/repair.ts",
      "scripts/lib/service/mcp-lifecycle.ts",
    ]) {
      assert.ok(files.has(name), `${name} is not in the archive`);
    }
  });

  test("no Taskfile.yml, no taskfiles/, no node_modules and none of the entry scripts of the task form", async () => {
    const world = await cachedWorld();
    const files = filesUnder(world.versionRoot);

    assert.deepEqual(
      files.filter((f) => f === "Taskfile.yml" || f.startsWith("taskfiles/")),
      [],
    );
    assert.deepEqual(
      files.filter((f) => f.split("/").includes("node_modules")),
      [],
    );
    for (const entry of TASK_ENTRIES)
      assert.equal(files.includes(entry), false, `${entry} is shipped`);
  });
});

describe("R11 b: scripts/lib/runtime-command.ts loads from an ES module caller without a warning", () => {
  /** Run a caller file with NO warning suppressed; the module must stay silent whatever the caller's module type. */
  function caller(
    world: RuntimeWorld,
    name: string,
    source: string,
    packageJson?: string,
  ): { status: number | null; stdout: string; stderr: string } {
    const dir = path.join(world.rig.root, `caller-${name}`);
    fs.mkdirSync(dir, { recursive: true });
    if (packageJson !== undefined) fs.writeFileSync(path.join(dir, "package.json"), packageJson);
    const file = path.join(dir, name);
    fs.writeFileSync(file, source);
    return spawnSync(process.execPath, [file], {
      cwd: dir,
      env: isolatedEnv(world.rig),
      encoding: "utf8",
    });
  }

  test("from an ES module (a named import and a dynamic import), and from an ES module in a module-typed package", async () => {
    const world = await cachedWorld();
    const runtimeFile = path.join(world.versionRoot, "scripts", "lib", "runtime-command.ts");
    const expected = "node crewrig mempalace status";
    const callers: Array<[string, string, string | undefined]> = [
      [
        "esm-named.mjs",
        `import { commandForm } from ${JSON.stringify(pathToFileURL(runtimeFile).href)};\nprocess.stdout.write(commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "esm-dynamic.mjs",
        `const m = await import(${JSON.stringify(pathToFileURL(runtimeFile).href)});\nprocess.stdout.write(m.commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "module-package.js",
        `import { commandForm } from ${JSON.stringify(pathToFileURL(runtimeFile).href)};\nprocess.stdout.write(commandForm("task mempalace:status"));\n`,
        '{"type":"module"}\n',
      ],
    ];

    for (const [name, source, packageJson] of callers) {
      const run = caller(world, name, source, packageJson);

      assert.equal(run.status, 0, `${name}: ${run.stderr}`);
      assert.equal(run.stdout, expected, name);
      assert.equal(run.stderr, "", `${name} wrote on standard error`);
    }
  });
});

describe("R12: each served subcommand runs from the extracted archive with a fixture home", () => {
  test("doctor, status and repair run through the launcher: no missing file, no warning, no task, nothing written beneath the version root", async () => {
    const world = await cachedWorld();
    const daemon = await startDaemon(world.rig);
    const before = digestTree(world.versionRoot);

    const runs = [] as Array<{ sub: string; code: number | null; out: string; stderr: string }>;
    for (const sub of ["doctor", "status", "repair"]) {
      // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
      const run = await world.run(["mempalace", sub], {
        allowRealServiceManagerReadOnly: true,
        env: { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: String(daemon.port) },
      });
      runs.push({ sub, code: run.code, out: run.out, stderr: run.stderr });
    }
    await daemon.close();

    for (const run of runs) {
      assert.ok(run.code === 0 || run.code === 1, `${run.sub}: exit ${run.code}`);
      assert.doesNotMatch(run.out, FAILURE, `${run.sub}: a file is missing`);
      assert.doesNotMatch(run.stderr, WARNING, `${run.sub}: a warning on standard error`);
      assert.doesNotMatch(run.out, TASK_FORM, `${run.sub}: names a task`);
      assert.ok(run.out.length > 0, `${run.sub} printed nothing`);
    }
    assert.equal(
      digestTree(world.versionRoot),
      before,
      "a subcommand wrote beneath the version root",
    );
    assert.equal(
      filesUnder(world.versionRoot).some(
        (f) => f.startsWith("node_modules/") || f === "Taskfile.yml",
      ),
      false,
    );
  });

  test(
    "switch-http and rotate-token, from the archive's own modules, reach the status report (no entry script is shipped)",
    { skip: NO_MANAGER_STUB },
    async () => {
      const world = await cachedWorld();
      const daemon = await startDaemon(world.rig);
      writeAllAssistants(world.home);
      const before = digestTree(world.versionRoot);

      const runs = [];
      for (const mode of ["switch", "rotate"] as const) {
        runs.push({
          mode,
          run: await runSwitchFromVersionRoot(
            world,
            mode,
            { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: String(daemon.port) },
            { maskModuleTypeWarning: false },
          ),
        });
      }
      await daemon.close();

      for (const { mode, run } of runs) {
        assert.match(
          run.stdout,
          /MemPalace MCP HTTP daemon/,
          `${mode}: the status report did not run`,
        );
        assert.doesNotMatch(run.out, FAILURE, `${mode}: a file is missing`);
        assert.doesNotMatch(run.stderr, WARNING, `${mode}: a warning`);
        assert.doesNotMatch(run.out, TASK_FORM, mode);
      }
      assert.equal(digestTree(world.versionRoot), before);
    },
  );

  test("stop and uninstall-daemon: their module graph loads from the archive on any machine", async () => {
    const world = await cachedWorld();
    const specifiers = [
      "service/exec.ts",
      "service/doctor-run.ts",
      "service/mcp-status.ts",
      "service/switch-transaction.ts",
      "service/repair.ts",
      "service/mcp-lifecycle.ts",
    ].map((rel) => pathToFileURL(path.join(world.versionRoot, "scripts", "lib", rel)).href);
    const file = path.join(world.rig.root, "load-graph.mjs");
    fs.writeFileSync(
      file,
      `const names = [];\nfor (const url of ${JSON.stringify(specifiers)}) { await import(url); names.push(url); }\nprocess.stdout.write(String(names.length));\n`,
    );

    const run = spawnSync(process.execPath, [file], {
      cwd: world.rig.root,
      env: isolatedEnv(world.rig),
      encoding: "utf8",
    });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, String(specifiers.length));
    assert.equal(run.stderr, "", "a warning or a message on standard error");
  });

  test(
    "stop and uninstall-daemon, from the archive's own modules at module level against the inert manager stubs: no missing file, no warning, no task, nothing written beneath the version root",
    { skip: NO_MANAGER_STUB },
    async () => {
      const world = await cachedWorld();
      const before = digestTree(world.versionRoot);

      for (const which of ["stop", "uninstall"] as const) {
        const run = await runLifecycleFromVersionRoot(
          world,
          which,
          { MEMPALACE_MCP_PORT: "9" },
          { maskModuleTypeWarning: false },
        );

        assert.equal(run.code, 0, `${which}: ${run.out}`);
        assert.doesNotMatch(run.out, FAILURE, which);
        assert.doesNotMatch(run.stderr, WARNING, which);
        assert.doesNotMatch(run.out, TASK_FORM, which);
      }
      assert.equal(digestTree(world.versionRoot), before);
      assert.ok(world.stubs.calls().length > 0, "the manager stubs were not called");
    },
  );
});

describe("R12: the closure test bites", () => {
  /** A copy of the version root without one file, run directly (no launcher) from a fresh directory. */
  function runWithout(
    world: RuntimeWorld,
    missing: string,
    args: readonly string[],
  ): { status: number | null; out: string } {
    // status and repair only read; the copy lacks a file, so a module that would ask the service manager never loads.
    assertLauncherRunIsSafe(["mempalace", ...args.slice(1)], true);
    const copy = path.join(world.rig.root, `without-${path.basename(missing)}`);
    fs.cpSync(world.versionRoot, copy, { recursive: true });
    fs.rmSync(path.join(copy, missing));
    const run = spawnSync(
      process.execPath,
      [path.join(copy, "scripts", "crewrig-cli.ts"), ...args],
      {
        cwd: world.org,
        env: isolatedEnv(world.rig),
        encoding: "utf8",
      },
    );
    return { status: run.status, out: run.stdout + run.stderr };
  }

  test("without the shared message function the status report fails with a missing file, not silently", async () => {
    const world = await cachedWorld();

    const run = runWithout(world, "scripts/lib/runtime-command.ts", ["mempalace", "status"]);

    assert.notEqual(run.status, 0);
    assert.match(run.out, FAILURE);
  });

  test("without the worker the family exits 1 and the message names the missing file", async () => {
    const world = await cachedWorld();

    const run = runWithout(world, "scripts/lib/crewrig-cli/runtime/worker.ts", [
      "mempalace",
      "repair",
    ]);

    assert.equal(run.status, 1, run.out);
    assert.match(run.out, /worker\.ts is missing, so the step did not start/);
  });

  // R4: "SHALL NOT print a stack trace". The parent checks that the worker exists before it starts it, so a missing
  // file is one message that names the file and the step, not the stack that Node prints for a missing entry file.
  test("a missing worker file prints no stack trace", async () => {
    const world = await cachedWorld();
    fs.rmSync(
      path.join(world.versionRoot, "scripts", "lib", "crewrig-cli", "runtime", "worker.ts"),
    );

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], { allowRealServiceManagerReadOnly: true });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /worker\.ts/, run.stderr);
    assert.match(run.stderr, /mempalace status/, run.stderr);
    assert.equal(run.stderr.trim().split("\n").length, 1, run.stderr);
    assert.doesNotMatch(run.out, /^\s+at .*\(.*:\d+:\d+\)/m, "a stack trace");
    assert.doesNotMatch(run.out, FAILURE, "Node's own error text");
  });
});

describe("R3: the worker runs from the version root, and a program is never looked for in the current directory", () => {
  test("the worker's working directory is the version root, whatever directory the entry was started in", async () => {
    const world = await cachedWorld();
    const copy = path.join(world.rig.root, "cwd-probe-root");
    fs.cpSync(world.versionRoot, copy, { recursive: true });
    // Only the scratch copy gets a probe worker: it reports where it runs and loads no module, so no service is queried.
    fs.writeFileSync(
      path.join(copy, "scripts", "lib", "crewrig-cli", "runtime", "worker.ts"),
      'process.stdout.write(JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2) }) + "\\n");\n',
    );
    const elsewhere = world.rig.newDir("elsewhere");

    for (const cwd of [world.org, elsewhere, world.home]) {
      const run = spawnSync(
        process.execPath,
        [path.join(copy, "scripts", "crewrig-cli.ts"), "mempalace", "status"],
        { cwd, env: isolatedEnv(world.rig), encoding: "utf8" },
      );

      assert.equal(run.status, 0, run.stderr);
      const report = JSON.parse(run.stdout) as { cwd: string; argv: string[] };
      assert.equal(fs.realpathSync(report.cwd), fs.realpathSync(copy), `started in ${cwd}`);
      assert.deepEqual(report.argv, ["mempalace", "status"]);
    }
  });

  const POSIX_ONLY =
    process.platform === "win32" && "the executable bit and the PATH separator are POSIX rules";

  /** Run findOnPath of the version root's own module in a child whose working directory is `cwd`. */
  function find(world: RuntimeWorld, cwd: string, name: string, pathValue: string): string | null {
    const file = path.join(world.rig.root, "find-on-path.mjs");
    const module = pathToFileURL(
      path.join(world.versionRoot, "scripts", "lib", "mempalace-python.ts"),
    ).href;
    fs.writeFileSync(
      file,
      `import { findOnPath } from ${JSON.stringify(module)};\n` +
        `process.stdout.write(JSON.stringify(findOnPath(process.argv[2], { PATH: process.argv[3] }, undefined) ?? null));\n`,
    );
    const run = spawnSync(process.execPath, [file, name, pathValue], {
      cwd,
      env: isolatedEnv(world.rig),
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout) as string | null;
  }

  function planted(dir: string, name: string): string {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    return file;
  }

  test(
    "an executable planted in the current directory is not returned for an empty entry, `.` or a relative entry",
    { skip: POSIX_ONLY },
    async () => {
      const world = await cachedWorld();
      const cwd = world.rig.newDir("hostile-cwd");
      planted(cwd, "mempalace");
      planted(path.join(cwd, "bin"), "mempalace");

      for (const value of [
        "",
        ":",
        ".",
        "./",
        ":.:",
        "bin",
        "./bin",
        `bin${path.delimiter}.`,
        `${path.delimiter}bin`,
      ]) {
        assert.equal(find(world, cwd, "mempalace", value), null, `PATH=${JSON.stringify(value)}`);
      }
    },
  );

  test(
    "an absolute entry is searched and the result is an absolute path, even when relative entries come first",
    { skip: POSIX_ONLY },
    async () => {
      const world = await cachedWorld();
      const cwd = world.rig.newDir("hostile-cwd");
      planted(cwd, "mempalace");
      const real = planted(world.rig.newDir("real-bin"), "mempalace");

      const found = find(
        world,
        cwd,
        "mempalace",
        [".", "", "bin", path.dirname(real)].join(path.delimiter),
      );

      assert.equal(found, real);
      assert.ok(path.isAbsolute(found ?? ""));
    },
  );

  test(
    "a name that carries a separator is refused unless it is an absolute path to an executable",
    { skip: POSIX_ONLY },
    async () => {
      const world = await cachedWorld();
      const cwd = world.rig.newDir("hostile-cwd");
      const local = planted(cwd, "mempalace");
      const real = planted(world.rig.newDir("real-bin"), "mempalace");

      assert.equal(find(world, cwd, "./mempalace", ""), null);
      assert.equal(find(world, cwd, "../" + path.basename(cwd) + "/mempalace", ""), null);
      assert.equal(
        find(world, cwd, local, ""),
        local,
        "an absolute path to an executable is itself",
      );
      assert.equal(find(world, cwd, real, path.dirname(real)), real);
    },
  );

  test(
    "a file without the executable bit is not a program, in an absolute entry as well",
    { skip: POSIX_ONLY },
    async () => {
      const world = await cachedWorld();
      const dir = world.rig.newDir("plain-bin");
      fs.writeFileSync(path.join(dir, "mempalace"), "not executable\n", { mode: 0o644 });

      assert.equal(find(world, dir, "mempalace", dir), null);
    },
  );
});

describe("R12: the archive built from the manifest alone carries what the history and machine families load", () => {
  test("the manifest names scripts/lib/history-import, doctor-shell.ts and every scripts/lib/playwright-mcp*.ts file", () => {
    const entries = new Set(testManifestEntries());
    const onDisk = fs
      .readdirSync(path.join(REPO, "scripts", "lib"))
      .filter((name) => /^playwright-mcp.*\.ts$/.test(name));

    assert.ok(
      entries.has("scripts/lib/history-import") ||
        [...entries].some((e) => e.startsWith("scripts/lib/history-import/")),
      "history-import",
    );
    assert.ok(entries.has("scripts/lib/doctor-shell.ts"));
    assert.ok(onDisk.length >= 4, "the scan found no playwright-mcp file");
    for (const name of onDisk)
      assert.ok(entries.has(`scripts/lib/${name}`), `${name} is not in the manifest`);
    assert.ok(entries.has("scripts/tls-exec.ts"), "the wrapper that the Playwright entry names");
  });

  test("every file of the history-import tree, the Python helper, the machine modules and the wrapper are in the version root", async () => {
    const world = await cachedWorld();
    const files = new Set(filesUnder(world.versionRoot));
    const tree = fs.readdirSync(path.join(REPO, "scripts", "lib", "history-import"));

    for (const name of tree)
      assert.ok(files.has(`scripts/lib/history-import/${name}`), `history-import/${name}`);
    assert.ok(files.has("scripts/lib/history-import/prune_drawers.py"));
    for (const name of [
      "scripts/lib/doctor-shell.ts",
      "scripts/lib/playwright-mcp.ts",
      "scripts/lib/playwright-mcp-claude.ts",
      "scripts/lib/playwright-mcp-contract.ts",
      "scripts/lib/playwright-mcp-shape.ts",
      "scripts/lib/crewrig-cli/runtime/history.ts",
      "scripts/lib/crewrig-cli/runtime/machine.ts",
      "scripts/tls-exec.ts",
    ]) {
      assert.ok(files.has(name), `${name} is not in the archive`);
    }
    for (const entry of [
      "scripts/import-claude-history.ts",
      "scripts/prune-transcripts.ts",
      "scripts/setup-playwright-mcp.ts",
      "scripts/doctor-shell.ts",
    ]) {
      assert.equal(files.has(entry), false, `${entry}, an entry of the task form, is shipped`);
    }
  });

  test("the module graph of both families loads from the archive with no warning and no missing file", async () => {
    const world = await cachedWorld();
    const modules = [
      "history-import/sources.ts",
      "history-import/flow.ts",
      "history-import/prompt.ts",
      "history-import/detect.ts",
      "history-import/pin.ts",
      "history-import/prune-run.ts",
      "doctor-shell.ts",
      "playwright-mcp.ts",
      "crewrig-cli/runtime/history.ts",
      "crewrig-cli/runtime/machine.ts",
      "crewrig-cli/runtime/run.ts",
    ].map((rel) => pathToFileURL(path.join(world.versionRoot, "scripts", "lib", rel)).href);
    const file = path.join(world.rig.root, "load-history-machine.mjs");
    fs.writeFileSync(
      file,
      `for (const url of ${JSON.stringify(modules)}) await import(url);\nprocess.stdout.write("loaded");\n`,
    );

    const run = spawnSync(process.execPath, [file], {
      cwd: world.rig.root,
      env: isolatedEnv(world.rig),
      encoding: "utf8",
    });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "loaded");
    assert.equal(run.stderr, "", "a warning or a message on standard error");
  });

  test(
    "each subcommand runs from the extracted archive with fixtures: no missing file, no warning, no task, nothing written beneath the version root",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const world = await cachedWorld();
      const fx = fixtureInterpreter(world.rig);
      const shell = fixtureShell(world.rig, ["alias rm='rm -i'"]);
      fs.mkdirSync(path.join(world.home, ".claude", "projects"), { recursive: true });
      fx.setDrawers(world.home, ["app-2020-01-01-abcdef12"]);
      const before = digestTree(world.versionRoot);
      const unmasked = { maskModuleTypeWarning: false };

      const runs = [
        [
          "import nothing",
          await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
            env: { PATH: fx.pathWith(world) },
            ...unmasked,
          }),
        ],
        [
          "prune dry run",
          await runFamilyAtModuleLevel(world, "history", ["prune"], {
            env: { MEMPALACE_PYTHON: fx.file },
            ...unmasked,
          }),
        ],
        [
          "prune --apply",
          await runFamilyAtModuleLevel(world, "history", ["prune", "--apply"], {
            env: { MEMPALACE_PYTHON: fx.file },
            ...unmasked,
          }),
        ],
        [
          "playwright-mcp",
          await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], {
            env: { PATH: world.world.tools.binDir },
            ...unmasked,
          }),
        ],
        [
          "doctor-shell",
          await runFamilyAtModuleLevel(world, "machine", ["doctor-shell", "--strict"], {
            env: { SHELL: shell },
            ...unmasked,
          }),
        ],
      ] as const;

      const expected: Record<string, number> = {
        "import nothing": 0,
        "prune dry run": 0,
        "prune --apply": 0,
        "playwright-mcp": 0,
        "doctor-shell": 1,
      };
      for (const [name, run] of runs) {
        assert.equal(run.code, expected[name], `${name}: ${run.out}`);
        assert.doesNotMatch(run.out, FAILURE, `${name}: a file is missing`);
        assert.doesNotMatch(run.stderr, WARNING, `${name}: a warning on standard error`);
        assert.doesNotMatch(run.out, TASK_FORM, `${name}: names a task`);
        assert.doesNotMatch(
          run.out,
          /scripts\/(prune-transcripts|import-|setup-playwright|doctor-shell)/,
          name,
        );
        assert.ok(run.out.length > 0, `${name} printed nothing`);
      }
      assert.equal(
        digestTree(world.versionRoot),
        before,
        "a subcommand wrote beneath the version root",
      );
      assert.equal(
        filesUnder(world.versionRoot).some(
          (f) => f.startsWith("node_modules/") || f === "Taskfile.yml",
        ),
        false,
      );
    },
  );

  test(
    "without a module of the import flow the family fails with a missing file, not silently",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const world = await cachedWorld();
      const copy = path.join(world.rig.root, "without-flow");
      fs.cpSync(world.versionRoot, copy, { recursive: true });
      fs.rmSync(path.join(copy, "scripts", "lib", "history-import", "flow.ts"));
      fs.mkdirSync(path.join(world.home, ".claude", "projects"), { recursive: true });

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        root: copy,
      });

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, FAILURE);
    },
  );
});

describe("R12: the archive built from the manifest alone carries what the usage family loads, and nothing of the task form", () => {
  /** The files that the family must not ship: the entry scripts of the task form and three libraries that only they load. */
  const NOT_SHIPPED = [
    "scripts/lib/usage-record-validator.js",
    "scripts/lib/usage-wrapper.ts",
    "scripts/lib/usage-headless.ts",
  ];

  test("the manifest names the dashboard and the price trees, and none of the entry scripts or of the three libraries that stay out", () => {
    const entries = testManifestEntries();

    assert.ok(entries.includes("scripts/lib/usage-dashboard"), "usage-dashboard");
    assert.ok(entries.includes("scripts/lib/usage-price"), "usage-price");
    assert.ok(entries.includes("scripts/lib/usage-store"), "usage-store");
    assert.ok(entries.includes("scripts/lib/usage-inventory"), "usage-inventory");
    assert.ok(entries.includes("scripts/lib/usage-capture"), "usage-capture (the backfill)");
    for (const name of NOT_SHIPPED)
      assert.equal(entries.includes(name), false, `${name} is in the manifest`);
    assert.deepEqual(
      entries.filter((entry) => /^scripts\/usage-[^/]*\.ts$/.test(entry)),
      [],
      "an entry script of the task form is in the manifest",
    );
  });

  test("the version root holds the modules of every subcommand, the two CommonJS package.json files, and ships no task-form entry", async () => {
    const { world } = await usageWorld(rigs, servers);
    const files = new Set(filesUnder(world.versionRoot));

    for (const module of [
      "usage-store/query.js",
      "usage-store/declaration.js",
      "usage-store/ledger.js",
      "usage-store/prune.js",
      "usage-store/mirror.js",
      "usage-store/journal.js",
      "usage-price/cli.js",
      "usage-dashboard/cli.js",
      "usage-dashboard/server.js",
      "usage-capture/backfill.js",
      "usage-inventory/inventory.ts",
    ]) {
      assert.ok(files.has(`scripts/lib/${module}`), module);
    }
    for (const tree of ["usage-dashboard", "usage-price"]) {
      const manifest = `scripts/lib/${tree}/package.json`;
      assert.ok(files.has(manifest), manifest);
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(world.versionRoot, manifest), "utf8")),
        { type: "commonjs" },
      );
    }
    for (const name of NOT_SHIPPED) assert.equal(files.has(name), false, `${name} is shipped`);
    assert.deepEqual(
      [...files].filter((f) => /^scripts\/usage-[^/]*\.ts$/.test(f)),
      [],
    );
    assert.equal(
      [...files].some(
        (f) =>
          f === "Taskfile.yml" ||
          f.startsWith("taskfiles/") ||
          f.split("/").includes("node_modules"),
      ),
      false,
    );
  });

  test("every subcommand runs from the extracted archive: no missing file, no `require is not defined`, no module-type warning, no task, nothing beneath the version root", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const before = digestTree(world.versionRoot);
    const commands: string[][] = [
      ["query", "--period", "2026-12"],
      ["price", "--period", "2026-12"],
      ["task", "show"],
      ["task", "set", "--task-key", "1", "--channel", "explicit"],
      ["task", "clear"],
      ["attribute", "list", "--period", "2026-12"],
      ["prune", "claude-code", "2026-01"],
      ["inventory", "list", "--json"],
      ["mirror"],
      ["drain"],
      ["dashboard"],
      ["dashboard", "report"],
      ["dashboard", "report", "--json"],
      ["backfill"],
    ];

    for (const args of commands) {
      const run = await world.run(["usage", ...args], { env });

      assert.ok(
        run.code === 0 || run.code === 1,
        `${args.join(" ")}: exit ${run.code}: ${run.out}`,
      );
      assert.doesNotMatch(run.out, FAILURE, `${args.join(" ")}: a file is missing`);
      assert.doesNotMatch(
        run.out,
        /require is not defined|ERR_REQUIRE_ESM|ReferenceError/,
        args.join(" "),
      );
      assert.doesNotMatch(run.stderr, WARNING, `${args.join(" ")}: a warning on standard error`);
      assert.doesNotMatch(run.out, TASK_FORM, `${args.join(" ")}: names a task`);
    }
    assert.equal(
      digestTree(world.versionRoot),
      before,
      "a subcommand wrote beneath the version root",
    );
  });
});

describe("R12: the archive carries the extension family's modules, and no other file of its tree is new", () => {
  const FAMILY_MODULES = [
    "scripts/lib/crewrig-cli/runtime/extension.ts",
    "scripts/lib/crewrig-cli/extension/index.ts",
  ];

  test("the two modules of the family are in the archive, and the archive's crewrig-cli tree is the checkout's, file for file", async () => {
    const world = await cachedWorld();
    const archive = filesUnder(world.versionRoot).filter((f) =>
      f.startsWith("scripts/lib/crewrig-cli/"),
    );
    const checkout = filesUnder(path.join(REPO, "scripts", "lib", "crewrig-cli")).map(
      (f) => `scripts/lib/crewrig-cli/${f}`,
    );

    for (const name of FAMILY_MODULES)
      assert.ok(archive.includes(name), `${name} is not in the archive`);
    assert.deepEqual(
      archive,
      checkout,
      "the archive's crewrig-cli tree differs from the checkout's",
    );
  });

  test("the stub flow runs from the archive with no warning and no missing file, and writes nothing beneath the version root", async () => {
    const world = await cachedWorld();
    const before = digestTree(world.versionRoot);
    const worker = path.join(
      world.versionRoot,
      "scripts",
      "lib",
      "crewrig-cli",
      "runtime",
      "worker.ts",
    );

    for (const rest of [
      ["list"],
      ["install", "hello-world", "--cli", "claude"],
      ["install", "all"],
    ]) {
      const run = spawnSync(process.execPath, [worker, "extension", ...rest], {
        cwd: world.rig.root,
        env: isolatedEnv(world.rig),
        encoding: "utf8",
      });

      assert.equal(run.status, 0, `${rest.join(" ")}: ${run.stderr}`);
      assert.doesNotMatch(run.stderr, FAILURE, `${rest.join(" ")}: a missing file`);
      assert.doesNotMatch(run.stderr, WARNING, `${rest.join(" ")}: a warning on standard error`);
    }
    assert.equal(
      digestTree(world.versionRoot),
      before,
      "the family wrote beneath the version root",
    );
  });

  test("the family's launcher module loads the flow inside the worker only: a type import and one dynamic import, no value import", () => {
    // Every launcher entry process loads runtime/extension.ts for its parent half (run.ts); a value import of the flow
    // would load the whole install graph there on each spawn. The dynamic specifier stays in the closure rules: the
    // archive test above holds extension/index.ts, and the scan reads `import("...")` as it reads a static one.
    const source = fs
      .readFileSync(
        path.join(REPO, "scripts", "lib", "crewrig-cli", "runtime", "extension.ts"),
        "utf8",
      )
      .replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
    const valueImport = /\b(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*["']\.\.\/extension\//;

    assert.doesNotMatch(
      source,
      valueImport,
      "runtime/extension.ts has a value import of ../extension/",
    );
    assert.match(source, /\bimport\s+type\b[^;]*\bfrom\s*"\.\.\/extension\/index\.ts"/);
    assert.equal(source.match(/\bimport\("\.\.\/extension\/index\.ts"\)/g)?.length, 1);
  });
});
