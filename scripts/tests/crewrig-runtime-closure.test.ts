// crewrig-runtime-closure.test.ts — the archive closure of the family commands (spec 0319 R3, R12; R14, row "each run on
// the extracted archive and a fixture home"). The archive is built from scripts/lib/framework-release/manifest.txt ALONE,
// cached by the launcher as the version root under a fresh HOME, and every served subcommand runs from it through the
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
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  digestTree,
  filesUnder,
  NO_MANAGER_STUB,
  isolatedEnv,
  newRuntimeWorld,
  requireIsolation,
  runLifecycleFromVersionRoot,
  runSwitchFromVersionRoot,
  startDaemon,
  writeAllAssistants,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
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

/** A cached version root holding what the manifest ships, and nothing of the checkout. */
async function cachedWorld(): Promise<RuntimeWorld> {
  const world = await newRuntimeWorld(rigs, servers);
  await world.cache();
  return world;
}

describe("R12: the archive built from the manifest alone carries what the family loads, and nothing of the task form", () => {
  test("the shared message function and every file of the runtime layer are in the version root", async () => {
    const world = await cachedWorld();
    const files = new Set(filesUnder(world.versionRoot));

    for (const name of [
      "scripts/lib/runtime-command.cjs",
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

describe("R11 b: scripts/lib/runtime-command.cjs loads from an ESM and a CJS caller without a warning", () => {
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

  test("from an ES module (a default and a named import), a CommonJS file and a CommonJS file in a typeless package", async () => {
    const world = await cachedWorld();
    const cjs = path.join(world.versionRoot, "scripts", "lib", "runtime-command.cjs");
    const expected = "node crewrig mempalace status";
    const callers: Array<[string, string, string | undefined]> = [
      [
        "esm-named.mjs",
        `import { commandForm } from ${JSON.stringify(pathToFileURL(cjs).href)};\nprocess.stdout.write(commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "esm-default.mjs",
        `import form from ${JSON.stringify(pathToFileURL(cjs).href)};\nprocess.stdout.write(form.commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "esm-dynamic.mjs",
        `const m = await import(${JSON.stringify(pathToFileURL(cjs).href)});\nprocess.stdout.write(m.commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "plain.cjs",
        `process.stdout.write(require(${JSON.stringify(cjs)}).commandForm("task mempalace:status"));\n`,
        undefined,
      ],
      [
        "typeless.js",
        `process.stdout.write(require(${JSON.stringify(cjs)}).commandForm("task mempalace:status"));\n`,
        "{}\n",
      ],
      [
        "module-package.js",
        `import { commandForm } from ${JSON.stringify(pathToFileURL(cjs).href)};\nprocess.stdout.write(commandForm("task mempalace:status"));\n`,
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
      const run = await world.run(["mempalace", sub], {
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

    const run = runWithout(world, "scripts/lib/runtime-command.cjs", ["mempalace", "status"]);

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
    assert.match(run.out, FAILURE);
    assert.match(run.out, /worker\.ts/);
  });

  // KNOWN GAP (R4: "SHALL NOT print a stack trace"): Node.js itself prints the stack of a worker file that is missing,
  // and the parent passes it through. Delete `todo` when child.ts checks the worker before it starts it.
  test(
    "a missing worker file prints no stack trace",
    { todo: "child.ts does not check that the worker exists" },
    async () => {
      const world = await cachedWorld();

      const run = runWithout(world, "scripts/lib/crewrig-cli/runtime/worker.ts", [
        "mempalace",
        "repair",
      ]);

      assert.doesNotMatch(run.out, /^\s+at .*\(.*:\d+:\d+\)/m);
    },
  );
});
