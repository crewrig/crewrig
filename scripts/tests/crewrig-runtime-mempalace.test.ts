// crewrig-runtime-mempalace.test.ts — the `mempalace` family from the extracted archive (spec 0319 R2, R4, R5, R7, R9, R11;
// the scenarios "a colleague checks the shared memory service", "a divergent daemon makes doctor fail", "the token is
// rotated and never leaves its file"). Run in a temporary HOME with a real daemon process (a separate Node.js process that
// answers like the shared one: healthz 200, /mcp without a bearer 401, the status probe's tools/call to a well-formed bearer).
//
// POLICY (owner-approved, ticket #2236). `doctor`, `status` and `repair` with no flag are read-only and run THROUGH THE
// LAUNCHER from an organization clone. `stop`, `uninstall-daemon`, `switch-http`, `rotate-token` and `repair` with a flag
// are never run through the launcher: the service modules run the real `launchctl`, `systemctl` or `schtasks` by absolute
// path and R6 strips the seams, so they run at MODULE level, in a child Node.js process of the extracted archive's own
// modules, with the inert manager stubs installed through `setExecutableOverride` (runtime-rig.ts, `runModuleProbe`).
// Every child's environment passes the guard of the real account before it is spawned.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, describe, test } from "node:test";
import * as runtimeCommand from "../lib/runtime-command.ts";
import { trackRigs, trackServers, REPO } from "./lib/launcher-rig.ts";
import {
  CLIS,
  NO_MANAGER_STUB,
  STDIO_ENTRY,
  assertSameTrees,
  configOf,
  diffListings,
  digestOf,
  installLauncherFixture,
  isWindowsProfileEntry,
  listingOf,
  listTree,
  newRuntimeWorld,
  snapshotOf,
  requireIsolation,
  runDoctorFromRoot,
  runLifecycleFromVersionRoot,
  runRepairFromVersionRoot,
  runStatusFromVersionRoot,
  runSwitchFromVersionRoot,
  startDaemon,
  stubsReachManager,
  tokenFileOf,
  writeConfig,
  type FakeDaemon,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

before(() => requireIsolation(rigs));

// 32 or more characters of [A-Za-z0-9_-]: the launcher's shape rule, so the status probe reads it as a token.
const SENTINEL = "SENTINEL-TOKEN-1-0123456789abcdef0123";
const TASK_TARGET = /\btask\s+[a-z][\w-]*:[\w:-]+|Taskfile/;
const ROUTE = "node crewrig setup --cli <name>";
const STDIO = STDIO_ENTRY;
const lines = (text: string): string[] => text.split(/\r?\n/);
const withRoute = (text: string): string[] => lines(text).filter((line) => line.includes(ROUTE));
const MANAGER = process.platform === "darwin" ? "launchctl" : "systemctl";

/** A fixture home: a palace with the sentinel token file (owner-only), and a fake daemon the family reaches by its port. */
async function fixture(
  world: RuntimeWorld,
): Promise<{ daemon: FakeDaemon; palace: string; tokenFile: string; env: Record<string, string> }> {
  const daemon = await startDaemon(world.rig);
  const palace = path.join(world.home, "palace");
  fs.mkdirSync(palace);
  const tokenFile = tokenFileOf(world.home, palace);
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, `${SENTINEL}\n`, { mode: 0o600 });
  return {
    daemon,
    palace,
    tokenFile,
    env: {
      MEMPALACE_MCP_HOST: "127.0.0.1",
      MEMPALACE_MCP_PORT: String(daemon.port),
      MEMPALACE_PALACE_PATH: palace,
    },
  };
}

describe("scenario: a colleague checks the shared memory service (`mempalace status`)", () => {
  test("through the launcher, a serving daemon with authentication enforced: the report says so, no line holds the token, nothing is written", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const { daemon, env } = await fixture(world);
    writeConfig(world.home, "gemini", {
      type: "http",
      url: `http://127.0.0.1:${daemon.port}/mcp`,
      headers: { Authorization: `Bearer ${SENTINEL}` },
    });
    await world.cache();
    const before = snapshotOf(world);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env,
    });
    await daemon.close();

    // The palace call is made only when the machine's own service manager does not name another owner
    // (spec 0252 R15): HEALTHY follows the call, and the call is the owner's business, not the launcher's.
    if (/calls:\s+ANSWERED/.test(run.stdout)) assert.match(run.stdout, /state:\s+HEALTHY/);
    else assert.doesNotMatch(run.stdout, /state:\s+HEALTHY/);
    assert.match(run.stdout, /auth:\s+ENFORCED/);
    assert.match(run.stdout, /gemini\s+http \(shared daemon\)/);
    for (const line of lines(run.out))
      assert.ok(!line.includes(SENTINEL), `a line holds the token: ${line}`);
    assertSameTrees(
      before,
      snapshotOf(world),
      "status wrote into the home, the version root or the organization directory",
    );
    assert.deepEqual(
      world.stubs.calls().filter((call) => JSON.stringify(call).includes(SENTINEL)),
      [],
    );
    // The owner of the listener is named by the machine's own service manager, which the launcher run cannot replace:
    // the exit code follows the owner line, and the module-level test below fixes the manager and expects 0.
    const owner = /owner:\s+(\S+)/.exec(run.stdout)?.[1];
    if (owner === "VERIFIED") assert.equal(run.code, 0, run.out);
    else assert.equal(run.code, 1, `owner ${owner}: ${run.out}`);
  });

  test(
    "at module level, with the daemon installed, supervised and serving with auth enforced: exit 0, VERIFIED, no token in any line",
    { skip: NO_MANAGER_STUB },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const { daemon, env } = await fixture(world);
      await installLauncherFixture(world, daemon.port);
      writeConfig(world.home, "gemini", {
        type: "http",
        url: `http://127.0.0.1:${daemon.port}/mcp`,
        headers: { Authorization: `Bearer ${SENTINEL}` },
      });
      world.stubs.superviseWith(daemon.pid);
      const before = snapshotOf(world);

      const run = await runStatusFromVersionRoot(world, env);
      await daemon.close();

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /state:\s+HEALTHY/);
      assert.match(run.stdout, /auth:\s+ENFORCED/);
      assert.match(run.stdout, /owner:\s+VERIFIED/);
      for (const line of lines(run.out))
        assert.ok(!line.includes(SENTINEL), `a line holds the token: ${line}`);
      assertSameTrees(
        before,
        snapshotOf(world),
        "status changed the version root or the organization directory",
        ["versionRoot", "org"],
      );
      assert.ok(
        world.stubs.calls().some((call) => call.tool === MANAGER),
        "the manager stub was not called: the real one was",
      );
    },
  );

  test(
    "a usurped listener prints the rotation command once, in launcher form",
    { skip: NO_MANAGER_STUB },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const { daemon, env } = await fixture(world);
      const stranger = await startDaemon(world.rig);
      world.stubs.superviseWith(stranger.pid);

      const run = await runStatusFromVersionRoot(world, env);
      await daemon.close();
      await stranger.close();

      assert.equal(run.code, 1, run.out);
      assert.match(run.stdout, /USURPED LISTENER/);
      assert.equal(
        lines(run.stdout).filter((line) => line.includes("node crewrig mempalace rotate-token"))
          .length,
        1,
        run.stdout,
      );
      assert.doesNotMatch(run.out, TASK_TARGET);
    },
  );

  test("no daemon at that endpoint: exit 1, NOT SERVING, and the home is still unchanged", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    await world.cache();
    const before = snapshotOf(world);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env: { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: "9" },
    });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /NOT SERVING/);
    assertSameTrees(
      before,
      snapshotOf(world),
      "status wrote into the home, the version root or the organization directory",
    );
  });
});

describe("scenario: a divergent daemon makes doctor fail (`mempalace doctor`)", () => {
  test("an assistant registered for stdio beside a serving daemon: exit 1, the assistant, its file and the launcher-form fix, no task target", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const { daemon, env } = await fixture(world);
    writeConfig(world.home, "gemini", STDIO);
    await world.cache();
    const before = snapshotOf(world);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "doctor"], {
      allowRealServiceManagerReadOnly: true,
      env,
    });
    await daemon.close();

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /Gemini CLI\n\s+config file:\s+~\/\.gemini\/settings\.json/);
    assert.match(run.stdout, /daemon conflict:\s+\*\*\* LOCKED OUT BY RUNNING DAEMON \*\*\*/);
    assert.match(
      run.stdout,
      /- Gemini CLI: registered as stdio while shared MCP daemon is running; locked out of writes \(run: node crewrig mempalace switch-http\)/,
    );
    assert.doesNotMatch(run.out, TASK_TARGET);
    assertSameTrees(before, snapshotOf(world), "doctor is read only");
  });

  test("every message of a read-only run names the launcher form: no `task` target, no Taskfile, in any subcommand's output", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const { daemon, env } = await fixture(world);
    writeConfig(world.home, "gemini", STDIO);

    for (const sub of ["doctor", "status", "repair"]) {
      // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
      const run = await world.run(["mempalace", sub], {
        allowRealServiceManagerReadOnly: true,
        env,
      });

      assert.ok(
        run.code === 0 || run.code === 1,
        `${sub} was refused (exit ${run.code}): ${run.out}`,
      );
      assert.ok(run.stdout.length > 0, `${sub} printed nothing`);
      assert.doesNotMatch(run.out, TASK_TARGET, `${sub}: ${run.out}`);
    }
    await daemon.close();
  });
});

describe("R11 b: the one shared function names the form that exists where the module runs", () => {
  test("from the extracted archive an unrecognised registration names `node crewrig mempalace repair`", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const { daemon, env } = await fixture(world);
    const file = configOf(world.home, "gemini");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{ this is not json");

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env,
    });
    await daemon.close();

    assert.match(run.stdout, /gemini\s+\S*\s*.*UNRECOGNISED — run 'node crewrig mempalace repair'/);
    assert.doesNotMatch(run.out, TASK_TARGET);
  });

  const cjs = (): typeof runtimeCommand => runtimeCommand;

  test("from a root that holds a Taskfile.yml (a checkout) the same function answers the task form, from an archive root the launcher form", () => {
    const { commandForm, FORMS } = cjs();
    const checkout = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "crewrig-checkout-like-"),
    );
    const archive = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "crewrig-archive-like-"),
    );
    try {
      fs.writeFileSync(path.join(checkout, "Taskfile.yml"), "version: '3'\n");

      for (const [task, launcher] of FORMS) {
        assert.equal(commandForm(task, checkout), task, `checkout: ${task}`);
        assert.equal(commandForm(task, archive), launcher, `archive: ${task}`);
      }
      assert.equal(commandForm("task mempalace:repair", checkout), "task mempalace:repair");
      assert.equal(commandForm("task mempalace:repair", archive), "node crewrig mempalace repair");
      assert.equal(
        commandForm("task mempalace:repair -- --restore-backup", archive),
        "node crewrig mempalace repair --restore-backup",
      );
    } finally {
      fs.rmSync(checkout, { recursive: true, force: true });
      fs.rmSync(archive, { recursive: true, force: true });
    }
  });

  test("the table holds every mempalace row of R2, in both spellings of the task form that a message names", () => {
    const { FORMS } = cjs();

    for (const name of [
      "doctor",
      "status",
      "switch-http",
      "rotate-token",
      "repair",
      "stop",
      "uninstall-daemon",
    ]) {
      assert.equal(FORMS.get(`task mempalace:${name}`), `node crewrig mempalace ${name}`, name);
    }
    assert.equal(
      FORMS.get("node scripts/switch-mempalace-http.ts --rotate"),
      "node crewrig mempalace rotate-token",
    );
  });

  test("the install route of R9 exists in an archive and not in a checkout", () => {
    const { installRoute } = cjs();
    const checkout = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "crewrig-checkout-like-"),
    );
    const archive = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "crewrig-archive-like-"),
    );
    try {
      fs.writeFileSync(path.join(checkout, "Taskfile.yml"), "version: '3'\n");

      assert.equal(installRoute(archive), ROUTE);
      assert.equal(installRoute(checkout), undefined);
      assert.equal(
        installRoute(),
        undefined,
        "the checkout's own copy has a Taskfile.yml at its root",
      );
    } finally {
      fs.rmSync(checkout, { recursive: true, force: true });
      fs.rmSync(archive, { recursive: true, force: true });
    }
  });
});

describe(
  "scenario: the token is rotated and never leaves its file (`mempalace rotate-token`, at module level)",
  { skip: NO_MANAGER_STUB },
  () => {
    /** Four assistants, installed (stub CLIs on the PATH) and registered for stdio, as before a first switch. */
    function allAssistants(world: RuntimeWorld): string[] {
      return CLIS.map((cli) => writeConfig(world.home, cli, STDIO));
    }

    test("a new owner-only token, the sentinel and the new value in no output line and in no child argument vector or environment", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const { daemon, tokenFile, env } = await fixture(world);
      const configs = allAssistants(world);
      await world.cache();
      const before = snapshotOf(world);

      const run = await runSwitchFromVersionRoot(world, "rotate", env);
      await daemon.close();

      assert.match(run.stdout, /Rotating the shared MemPalace daemon bearer token/);
      assert.match(
        run.stdout,
        /Done\. Every supported assistant on this machine now reaches shared memory/,
      );
      const fresh = fs.readFileSync(tokenFile, "utf8").trim();
      assert.notEqual(fresh, SENTINEL);
      assert.match(fresh, /^[A-Za-z0-9]{48}$/);
      assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600, "the token file is not owner-only");
      for (const line of lines(run.out)) {
        assert.ok(
          !line.includes(SENTINEL) && !line.includes(fresh),
          `a line holds a token: ${line}`,
        );
      }
      const assistantCalls = [
        ...world.world.tools.calls("claude"),
        ...world.world.tools.calls("agy"),
      ].map((argv) => ({ tool: "assistant CLI", argv }));
      for (const call of [...world.stubs.calls(), ...assistantCalls]) {
        const seen = JSON.stringify(call);
        assert.ok(
          !seen.includes(SENTINEL) && !seen.includes(fresh),
          `a child ${call.tool} received a token`,
        );
      }
      // The task form writes the bearer header into the configuration of an assistant, so the new value may be there; the
      // superseded one may not.
      for (const file of configs)
        assert.ok(
          !fs.readFileSync(file, "utf8").includes(SENTINEL),
          `${file} holds the superseded token`,
        );
      const after = snapshotOf(world);
      assert.notEqual(
        after.home.digest,
        before.home.digest,
        "the rotation wrote nothing under the home",
      );
      assertSameTrees(
        before,
        after,
        "the rotation changed the version root or the organization directory",
        ["versionRoot", "org"],
      );
    });

    test("switch-http and rotate-token run past the status call from the archive, which ships no status entry script", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      const { daemon, env } = await fixture(world);
      allAssistants(world);
      await world.cache();

      for (const mode of ["switch", "rotate"] as const) {
        const run = await runSwitchFromVersionRoot(world, mode, env);

        assert.match(
          run.stdout,
          /MemPalace MCP HTTP daemon\n\s+endpoint: http:\/\/127\.0\.0\.1:/,
          `${mode}: the status report did not run`,
        );
        assert.doesNotMatch(
          run.out,
          /status-mcp-server|ERR_MODULE_NOT_FOUND|Cannot find module|ENOENT/,
          mode,
        );
      }
      await daemon.close();
      assert.equal(
        fs.existsSync(path.join(world.versionRoot, "scripts", "status-mcp-server.ts")),
        false,
      );
    });
  },
);

describe("R9: absent input has a defined result, with the permitted route", () => {
  test("`status` through the launcher with no daemon installed: the route appears once in an archive; exit 1", async () => {
    const world = await newRuntimeWorld(rigs, servers, { stubTools: ["gemini"] });
    await world.cache();
    const before = snapshotOf(world);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env: { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: "9" },
    });

    assert.equal(run.code, 1, run.out);
    const naming = withRoute(run.out);
    assert.equal(naming.length, 1, run.out);
    assert.match(naming[0] ?? "", /shared MemPalace daemon is not installed/);
    assertSameTrees(before, snapshotOf(world), "the subcommand created what it found absent");
  });

  test("`doctor` through the launcher with no mempalace command on the machine: the route appears once; exit 1", async () => {
    const world = await newRuntimeWorld(rigs, servers, { stubTools: [] });
    await world.cache();
    const before = snapshotOf(world);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "doctor"], {
      allowRealServiceManagerReadOnly: true,
      env: { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: "9" },
    });

    assert.equal(run.code, 1, run.out);
    const naming = withRoute(run.out);
    assert.equal(naming.length, 1, run.out);
    assert.match(naming[0] ?? "", /mempalace command is not installed/);
    assertSameTrees(
      before,
      snapshotOf(world),
      "doctor wrote into the home, the version root or the organization directory",
    );
  });

  test("a checkout (a root with a Taskfile.yml) keeps its output: no route in status and doctor, run from the checkout's own modules", async () => {
    const world = await newRuntimeWorld(rigs, servers, { stubTools: [] });
    const env = { MEMPALACE_MCP_HOST: "127.0.0.1", MEMPALACE_MCP_PORT: "9" };

    const status = await runStatusFromVersionRoot(world, env, { root: REPO });
    const doctor = await runDoctorFromRoot(world, REPO, env);

    assert.equal(status.code, 1, status.out);
    assert.match(status.stdout, /launcher: NOT INSTALLED/);
    assert.equal(withRoute(status.out).length, 0, status.out);
    assert.equal(doctor.code, 1, doctor.out);
    assert.match(doctor.stdout, /ABSENT/);
    assert.equal(withRoute(doctor.out).length, 0, doctor.out);
  });

  for (const which of ["stop", "uninstall"] as const) {
    test(
      `\`${which === "stop" ? "stop" : "uninstall-daemon"}\` at module level with no daemon installed: the route once in an archive, none in a checkout; the stub manager was called`,
      { skip: NO_MANAGER_STUB },
      async () => {
        const world = await newRuntimeWorld(rigs, servers, { stubTools: [] });
        const env = { MEMPALACE_MCP_PORT: "9" };

        const archive = await runLifecycleFromVersionRoot(world, which, env);
        const checkout = await runLifecycleFromVersionRoot(world, which, env, { root: REPO });

        assert.equal(archive.code, 0, archive.out);
        assert.equal(withRoute(archive.out).length, 1, archive.out);
        assert.match(withRoute(archive.out)[0] ?? "", /daemon is not installed/);
        assert.equal(checkout.code, 0, checkout.out);
        assert.equal(withRoute(checkout.out).length, 0, checkout.out);
        assert.ok(
          world.stubs.calls().some((call) => call.tool === MANAGER),
          "the real service manager was reached, not the stub",
        );
      },
    );
  }

  test(
    "uninstall-daemon from the archive prints each launcher-form command once and no task target",
    { skip: NO_MANAGER_STUB },
    async () => {
      const world = await newRuntimeWorld(rigs, servers, { stubTools: [] });

      const run = await runLifecycleFromVersionRoot(world, "uninstall", {
        MEMPALACE_MCP_PORT: "9",
      });

      assert.doesNotMatch(run.out, TASK_TARGET);
      assert.equal(
        lines(run.stdout).filter((line) => line.includes("node crewrig mempalace rotate-token"))
          .length,
        1,
        run.stdout,
      );
    },
  );
});

describe("R5: the files a subcommand writes are those of the task form, under the home", () => {
  test("`repair --reset-none` (at module level) rewrites an assistant configuration under the home only", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    // Neither the http nor the stdio shape: the residue of an interrupted switch (spec 0165).
    const file = writeConfig(world.home, "gemini", { weird: true });
    await world.cache();
    const before = snapshotOf(world);

    const run = await runRepairFromVersionRoot(world, ["--reset-none"]);

    assert.equal(run.code, 0, run.out);
    const after = snapshotOf(world);
    assertSameTrees(
      before,
      after,
      "repair changed the version root or the organization directory",
      ["versionRoot", "org"],
    );
    assert.notEqual(
      after.home.digest,
      before.home.digest,
      "the repair changed nothing, so the fixture is not a residue",
    );
    const doc = JSON.parse(fs.readFileSync(file, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    assert.equal(doc.mcpServers["mempalace"], undefined, "the registration is still there");
  });
});

describe("the isolation premise of spec 0315 delta-01 R14 and spec 0319 R6", () => {
  // KNOWN GAP, reported with the tests of PR A. The plan of #2236 isolates the service manager with stubs first on the
  // PATH because R6 strips the CREWRIG_TEST_* seams. `executableFor` (scripts/lib/service/exec.ts) answers the absolute
  // `/bin/launchctl`, `/usr/bin/systemctl` or `System32\schtasks.exe` whenever the real program exists, so on every
  // machine that has it (all of macOS, Windows and a Linux with systemd) the PATH stub is never run and a mutating
  // subcommand run through the launcher would act on the account's real services under their production label. For that
  // reason no mutating subcommand is run through the launcher in these tests. Delete `todo` once the family offers an
  // isolation that survives R6.
  test(
    "a PATH stub is the program that the family runs for the service manager",
    { todo: "executableFor ignores the PATH when the real manager exists" },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);

      assert.equal(
        await stubsReachManager(world),
        true,
        "the service modules would run the host's own service manager",
      );
    },
  );
});

describe("the home digest leaves the Windows profile trees out on win32 only, and names the files that differ", () => {
  /** A home holding what a Windows profile holds, and entries that look like it but are not profile trees. */
  function profileHome(): string {
    const home = rigs.make().home;
    const put = (rel: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.writeFileSync(path.join(home, rel), text);
    };
    put("AppData/Local/Microsoft/Windows/usrclass.dat", "profile");
    put("NTUSER.DAT", "hive");
    put("ntuser.dat.LOG1", "log");
    put("notes/NTUSER.DAT", "kept");
    put(".crewrig/AppData/kept.txt", "kept");
    put("plain.txt", "kept");
    return home;
  }
  const KEPT_ON_WINDOWS = [
    ".crewrig",
    ".crewrig/AppData",
    ".crewrig/AppData/kept.txt",
    "notes",
    "notes/NTUSER.DAT",
    "plain.txt",
  ];
  const onWindows = (rel: string): boolean => isWindowsProfileEntry(rel, "win32");

  test("isWindowsProfileEntry names AppData and NTUSER* directly under the home on win32, and nothing on other platforms", () => {
    for (const rel of ["AppData", "appdata", "AppData/Local", "NTUSER.DAT", "ntuser.dat.LOG1"])
      assert.equal(isWindowsProfileEntry(rel, "win32"), true, rel);
    for (const rel of ["notes/NTUSER.DAT", ".crewrig/AppData", "AppDataX", "plain.txt"])
      assert.equal(isWindowsProfileEntry(rel, "win32"), false, rel);
    for (const platform of ["linux", "darwin"] as const)
      assert.equal(isWindowsProfileEntry("AppData", platform), false, platform);
  });

  test("the listing of the home leaves the profile trees out on win32 and keeps every entry elsewhere", () => {
    const home = profileHome();

    const win = [...listTree(home, { skip: onWindows }).keys()].sort();
    assert.deepEqual(win, [...KEPT_ON_WINDOWS].sort());

    const elsewhere = [
      ...listTree(home, { skip: (rel) => isWindowsProfileEntry(rel, "linux") }).keys(),
    ];
    assert.ok(elsewhere.includes("AppData/Local/Microsoft/Windows/usrclass.dat"));
    assert.ok(elsewhere.includes("NTUSER.DAT"));
  });

  test("the digest of the home is unchanged by the profile trees on win32, and changes with them elsewhere", () => {
    const home = profileHome();
    const digestOn = (platform: NodeJS.Platform): string =>
      digestOf(listTree(home, { skip: (rel) => isWindowsProfileEntry(rel, platform) }));
    const win = digestOn("win32");
    const linux = digestOn("linux");

    fs.writeFileSync(path.join(home, "AppData/Local/Microsoft/Windows/usrclass.dat"), "rewritten");
    fs.writeFileSync(path.join(home, "NTUSER.DAT"), "rewritten hive");
    assert.equal(digestOn("win32"), win, "a profile tree changed the digest on win32");
    assert.notEqual(digestOn("linux"), linux, "a profile tree was left out off Windows");
  });

  test("a change beyond the profile trees fails on win32, and the message names the first differing paths", () => {
    const home = profileHome();
    const listing = (): ReturnType<typeof listingOf> => listingOf(home, { skip: onWindows });
    const before = { versionRoot: listing(), org: listing(), home: listing() };
    fs.writeFileSync(path.join(home, "plain.txt"), "changed");
    fs.writeFileSync(path.join(home, "new.txt"), "added");
    const after = { versionRoot: listing(), org: listing(), home: listing() };

    assert.throws(
      () => assertSameTrees(before, after, "the home changed", ["home"]),
      (error: Error) =>
        error.message.startsWith("the home changed\nhome differs:") &&
        error.message.includes("\n  + new.txt") &&
        error.message.includes("\n  ~ plain.txt"),
    );
  });

  test("the listing of a difference names at most 20 paths and says how many are left", () => {
    const names = Array.from({ length: 25 }, (_, i) => `f${String(i).padStart(2, "0")}`);
    const before = new Map(names.map((name): [string, string] => [name, "a"]));
    const after = new Map(names.map((name): [string, string] => [name, "b"]));

    const lines = diffListings(before, after);
    assert.equal(lines.length, 21);
    assert.equal(lines[0], "~ f00");
    assert.equal(lines[20], "... and 5 more");
  });
});
