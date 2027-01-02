// runtime-rig.ts — the rig of the family-command tests (spec 0319 R14; plan of issue #2236, PR A step 11).
//
// Every test runs the template launcher UNMODIFIED, as a black box (spec 0314 R13), in an organization directory
// that is a git clone made from the template, with the archive of manifest.txt ALONE cached by the launcher as the
// version root under a temporary HOME. The rig adds, on top of org-rig.ts:
//   - a PATH whose first directory holds recording stubs for the programs OUTSIDE the archive (`pipx`, `mempalace`,
//     `python3`, `gemini`, `copilot`) and whose rest is org-rig's restricted PATH (node, git, stub assistants). A stub
//     appends `{tool, argv, env}` to one JSON-lines record, so a test can read every argument vector and environment
//     that a child received. No service manager is on any PATH: the service modules run the real `launchctl`,
//     `systemctl` or `schtasks` by absolute path whatever the PATH holds (`executableFor` of exec.ts), so the rig keeps
//     the inert recording stubs of the three managers in `stubs.managerDir` for the MODULE-LEVEL probes only, which
//     install them with `setExecutableOverride` before any module runs;
//   - a scrubbed environment: no MEMPALACE_*, CREWRIG_* (but the launcher's base URL) or MCP_DAEMON_* name of the
//     machine that runs the tests reaches a child unless the test sets it (the family strips the seams, R6);
//   - the guard of the real account (`assertIsolatedEnvironment`, real-account-guard.ts), applied to the environment of
//     EVERY child before it is spawned: HOME, USERPROFILE and the temporary directories under a fresh temporary
//     directory, and no service manager on the PATH;
//   - a digest of a tree that can leave `.git` out (the organization directory is compared by working tree, R5).
//
// Policy (owner-approved, ticket #2236): `stop`, `uninstall-daemon`, `switch-http` and `rotate-token` are NEVER run through
// the launcher; they run at module level, in a child Node.js process, in a temporary HOME, with the manager stubs.
//
// One world per test (a fresh HOME, a fresh clone, a fresh version root): the archive is built once per process,
// with a retry on the EPERM that a concurrent build of another test file can raise on Windows while it stages
// `dist/vendor/js-yaml` in the shared checkout.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { archiveOfVersion, gitIn, withUpstream, type ArchiveVariant } from "./org-rig.ts";
import { windowsHostDirectories } from "./org-toolchain.ts";
import { parseFamilyArguments } from "../../lib/crewrig-cli/runtime/args.ts";
import {
  FIXTURE_LOCATIONS,
  PIPX_AND_DATA_LOCATIONS,
  assertIsolatedEnvironment,
  assertIsolatedHome,
  isUnderTemporaryRoot,
} from "./real-account-guard.ts";
import { familyNamed } from "../../lib/crewrig-cli/runtime/families.ts";
import { makeWorld, type World } from "./org-rig.ts";
import {
  closedPort,
  runLauncher,
  sha256,
  serveArchive,
  type Archive,
  type Rig,
  type RunResult,
  type TestServer,
} from "./launcher-rig.ts";
import { DEFAULT_DAEMON_PORTS } from "./production-ports.ts";

export { assertIsolatedEnvironment };
export type { RunResult, World };

/** The programs outside the archive that the stubs stand for. */
export const STUB_TOOLS = ["pipx", "mempalace", "python3", "gemini", "copilot"] as const;
export type StubTool = (typeof STUB_TOOLS)[number];

const STUB_SOURCE = `// recording stub of a program outside the archive: appends {tool, argv, env} to the record, answers by state files.
const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const tool = process.argv[2];
const args = process.argv.slice(3);
const state = path.join(path.dirname(process.argv[1]), "..", "runtime-stub-state");
fs.mkdirSync(state, { recursive: true });
fs.appendFileSync(path.join(state, "records.jsonl"), JSON.stringify({ tool, argv: args, env: process.env }) + "\\n");
if (tool === "launchctl" || tool === "systemctl" || tool === "schtasks") {
  // Inert: every call succeeds and does nothing; a pid file makes the manager name a supervised process.
  const pidFile = path.join(state, "manager-pid");
  const pid = fs.existsSync(pidFile) ? fs.readFileSync(pidFile, "utf8").trim() : "";
  if (pid !== "" && tool === "launchctl" && args[0] === "print") console.log("\tpid = " + pid);
  if (pid !== "" && tool === "systemctl" && args.includes("show")) console.log(pid);
  process.exit(0);
}
if (tool === "mempalace" && args[0] === "--version") {
  console.log("mempalace 0.0.0 (stub)");
  process.exit(0);
}
if (tool !== "mempalace" && tool !== "gemini" && tool !== "copilot") process.stderr.write("stub " + tool + ": no such service, nothing installed\\n");
process.exit(tool === "mempalace" || tool === "gemini" || tool === "copilot" ? 0 : 1);
`;

export interface StubRecord {
  readonly tool: string;
  readonly argv: string[];
  readonly env: Record<string, string | undefined>;
}

export interface Stubs {
  /** The directory that goes first on PATH. */
  readonly dir: string;
  /** The inert stubs of launchctl, systemctl and schtasks (POSIX only): for `setExecutableOverride`, never a PATH. */
  readonly managerDir: string;
  /** Make the manager stubs name `pid` as the supervised process of the daemon. */
  superviseWith(pid: number): void;
  /** Every call, oldest first. */
  calls(): StubRecord[];
}

function makeStubs(rig: Rig, tools: readonly StubTool[]): Stubs {
  const dir = path.join(rig.root, "runtime-stub-bin");
  fs.mkdirSync(dir);
  const script = path.join(dir, "stub-tool.js");
  fs.writeFileSync(script, STUB_SOURCE);
  for (const tool of tools) {
    if (process.platform === "win32") {
      fs.writeFileSync(
        path.join(dir, `${tool}.cmd`),
        `@"${process.execPath}" "${script}" ${tool} %*\r\n`,
      );
    } else {
      const file = path.join(dir, tool);
      fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${script}' ${tool} "$@"\n`);
      fs.chmodSync(file, 0o755);
    }
  }
  const managerDir = path.join(rig.root, "runtime-manager-stubs");
  fs.mkdirSync(managerDir);
  if (process.platform !== "win32") {
    for (const tool of ["launchctl", "systemctl", "schtasks"]) {
      const file = path.join(managerDir, tool);
      fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${script}' ${tool} "$@"\n`);
      fs.chmodSync(file, 0o755);
    }
  }
  const record = path.join(rig.root, "runtime-stub-state", "records.jsonl");
  return {
    dir,
    managerDir,
    superviseWith(pid) {
      fs.mkdirSync(path.dirname(record), { recursive: true });
      fs.writeFileSync(path.join(path.dirname(record), "manager-pid"), String(pid));
    },
    calls() {
      if (!fs.existsSync(record)) return [];
      return fs
        .readFileSync(record, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as StubRecord);
    },
  };
}

// ------------------------------------------------------------------------------------------ archive

/**
 * The archive of the manifest, built once per process and variant; a Windows EPERM from a concurrent build is retried.
 * `variant` adds or replaces archive paths (the default: none).
 */
export function runtimeArchive(variant: ArchiveVariant = {}): Archive {
  let last: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return archiveOfVersion("1.0.0-test.1", variant);
    } catch (error) {
      last = error;
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (attempt + 1));
    }
  }
  throw last;
}

// ------------------------------------------------------------------------------------------- the world

/**
 * Every variable that decides where pipx keeps its virtual environments, where a tool keeps per-user data, or where a
 * temporary file goes, set under the rig and with every other spelling of its name removed (a Windows process may carry
 * `LocalAppData` or `Temp`, and a second spelling in the child would be read instead). A child of the rig so never finds
 * the account's own `<pipx home>/venvs/mempalace` interpreter, which the detection probe of doctor and status would run.
 */
export function isolatedLocationEnv(rig: Rig): Record<string, string | undefined> {
  const tmp = path.join(rig.root, "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const values: Record<string, string> = { TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  for (const name of PIPX_AND_DATA_LOCATIONS) {
    const dir = path.join(rig.root, "locations", name.toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    values[name] = dir;
  }
  const out: Record<string, string | undefined> = {};
  for (const key of Object.keys(process.env)) if (key.toUpperCase() in values) out[key] = undefined;
  return { ...out, ...values };
}

/**
 * The names of this machine's environment that no child of the rig may inherit: the seams and settings of the classes
 * (MEMPALACE_*, CREWRIG_*, MCP_DAEMON_*) and every variable that points a child at the account's own interpreter, shell or
 * transcripts (FIXTURE_LOCATIONS). A test that needs one sets it to a fixture under the temporary root.
 */
function scrubbedNames(): Record<string, undefined> {
  const scrub: Record<string, undefined> = {};
  for (const name of Object.keys(process.env))
    if (SCRUBBED_NAMES.test(name)) scrub[name] = undefined;
  for (const name of FIXTURE_LOCATIONS) scrub[name] = undefined;
  return scrub;
}

const SCRUBBED_NAMES = /^(mempalace_|crewrig_(?!release_base_url$)|mcp_daemon_)/i;

export interface RuntimeWorld {
  readonly world: World;
  readonly rig: Rig;
  /** The organization directory: a git clone made from the template (an `origin` remote, a committed tree). */
  readonly org: string;
  /** `<home>/.crewrig/versions/<version>`, once the launcher has cached it (`cache()`). */
  readonly versionRoot: string;
  readonly home: string;
  readonly stubs: Stubs;
  /** The environment of a child: the stub PATH, the scrubbed names removed, `extra` applied (undefined removes). */
  env(extra?: Record<string, string | undefined>): Record<string, string | undefined>;
  /** `node <org>/crewrig <args...>` with the environment of `env(extra)`. */
  run(
    args: readonly string[],
    options?: {
      env?: Record<string, string | undefined>;
      stdin?: string;
      cwd?: string;
      timeoutMs?: number;
      /**
       * `mempalace doctor`, `status` and `repair` with no flag only read, but they ask the machine's own service manager
       * (`executableFor` runs `/bin/launchctl` or `/usr/bin/systemctl` by absolute path, whatever the HOME and the PATH
       * hold). A test that runs one through the launcher says so with this option. Nothing else is accepted but a refusal.
       */
      allowRealServiceManagerReadOnly?: boolean;
    },
  ): Promise<RunResult>;
  /** How many launcher processes this world has started (a refused call starts none). */
  readonly launches: number;
  /** Let the launcher download, verify and cache the version (a refused family call does it as a side effect). */
  cache(): Promise<void>;
}

// ------------------------------------------------------------- the launcher runner never reaches the real daemon

/**
 * THE ALLOWLIST of family runs that may go through the launcher with `allowRealServiceManagerReadOnly`: the three
 * read-only `mempalace` subcommands, with no argument. They only read, but they ask the machine's own service manager.
 * A subcommand that a later change adds to runtime/families.ts is NOT here, so it is refused until someone adds it on
 * purpose (a test walks the table of families and fails on any other pass).
 */
export const LAUNCHER_READ_ONLY_ALLOWLIST: readonly string[] = [
  "mempalace doctor",
  "mempalace status",
  "mempalace repair",
];

/**
 * Throw, before any process is started, unless a launcher run with `args` is safe on a machine that has a real daemon.
 * An isolated HOME does not isolate the service manager: the service modules run the absolute `/bin/launchctl`,
 * `/usr/bin/systemctl` or `schtasks.exe`, and the family strips the seam that would redirect it, so
 * `node crewrig mempalace stop|uninstall-daemon|switch-http|rotate-token` would act on the account's REAL daemon.
 * For a command that is a family of runtime/families.ts:
 *   - a refusal (the real argument checker of runtime/args.ts says no) exits 2 before any module runs: allowed;
 *   - an entry of LAUNCHER_READ_ONLY_ALLOWLIST with no argument needs `allowRead`;
 *   - `history prune` without `--apply`, and `machine doctor-shell`, only when MEMPALACE_PYTHON (prune) or SHELL (doctor-shell)
 *     in `env` names a fixture file under the temporary root; `history import`, `history prune --apply` and
 *     `machine playwright-mcp` stay refused (module level only);
 *   - everything else, a stop, a repair with a flag, a subcommand of a later PR: refused here.
 * A command that is no family (init, build, setup, update, an unknown one) is not the family's concern.
 */
export function assertLauncherRunIsSafe(
  args: readonly string[],
  allowRead: boolean,
  env: Readonly<Record<string, string | undefined>> = {},
  platform: NodeJS.Platform = process.platform,
): void {
  const family = familyNamed(args[0]);
  if (family === undefined) return;
  const parsed = parseFamilyArguments(family, args.slice(1));
  if (!parsed.ok) return;
  const command = `node crewrig ${args.join(" ")}`;
  const key = `${family} ${parsed.subcommand.name}`;
  // The two family-specific allowances of PR B: a fixture file under the temporary root must be named by the environment.
  if (key === "history prune" && !parsed.args.includes("--apply")) {
    requireFixtureFile(env["MEMPALACE_PYTHON"], "MEMPALACE_PYTHON", command);
    return;
  }
  if (key === "machine doctor-shell") {
    requireFixtureFile(env["SHELL"], "SHELL", command);
    return;
  }
  if (family === "usage") {
    requireUsageFixtures(args, parsed.verb?.name, env, command);
    return;
  }
  if (family === "extension") {
    requireStubOnlyPath(env["PATH"], command, platform);
    return;
  }
  if (!LAUNCHER_READ_ONLY_ALLOWLIST.includes(key) || parsed.args.length > 0) {
    throw new Error(
      `REFUSING TO RUN \`${command}\` through the launcher: it is not an allowlisted read-only run (${LAUNCHER_READ_ONLY_ALLOWLIST.join(", ")}, with no argument); ` +
        "it could act on the real service manager and daemon of this machine (an isolated HOME does not isolate launchctl, " +
        "systemctl or schtasks). Run it at module level (runModuleProbe and its wrappers) with the inert manager stubs.",
    );
  }
  if (!allowRead) {
    throw new Error(
      `REFUSING TO RUN \`${command}\` through the launcher: it queries the real service manager of this machine. ` +
        "Pass allowRealServiceManagerReadOnly: true to say that a read-only query is intended.",
    );
  }
}

/** The five programs an extension run looks up by name: no PATH entry outside the stubs may hold one of them (spec 0321 R7). */
const EXTENSION_PROGRAMS: readonly string[] = ["claude", "copilot", "gemini", "agy", "task"];

/**
 * The `extension` family drives the four assistants' own CLIs by name from the PATH (spec 0321). It is safe to run through
 * the launcher only when every PATH entry is a directory under the temporary root (the recording stubs and `node`), so no
 * real `claude`, `copilot`, `gemini` or `agy` of the account can be reached. On Windows the toolchain's own PATH also names
 * the host directories of org-toolchain.ts (node's, git's and System32): such an entry is accepted only when it holds none
 * of the five programs under any PATHEXT extension.
 */
function requireStubOnlyPath(
  value: string | undefined,
  command: string,
  platform: NodeJS.Platform,
): void {
  const windows = platform === "win32";
  const refuse = (why: string): never => {
    throw new Error(
      `REFUSING TO RUN \`${command}\` through the launcher: ${why}. An extension run needs a PATH made only of directories under the temporary root (recording stubs and node)${windows ? " and the host directories of the Windows toolchain" : ""}.`,
    );
  };
  if (value === undefined || value === "") refuse("PATH is not set");
  const hosts = windows ? windowsHostDirectories().map(windowsKey) : [];
  for (const entry of (value as string).split(path.delimiter)) {
    if (entry !== "" && path.isAbsolute(entry) && isUnderTemporaryRoot(entry)) continue;
    if (
      windows &&
      entry !== "" &&
      path.win32.isAbsolute(entry) &&
      hosts.includes(windowsKey(entry))
    ) {
      if (holdsExtensionProgram(entry)) {
        refuse(
          `the host directory ${JSON.stringify(entry)} holds one of ${EXTENSION_PROGRAMS.join(", ")}`,
        );
      }
      continue;
    }
    refuse(
      `the PATH entry ${JSON.stringify(entry)} is not an absolute directory under the temporary root${windows ? " or a host directory of the toolchain" : ""}`,
    );
  }
}

/** A directory spelling that Windows compares as equal: case-insensitive, without a trailing separator. */
function windowsKey(dir: string): string {
  return path.win32
    .normalize(dir)
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

/** Whether `dir` holds one of the extension programs under its bare name or any PATHEXT extension. */
function holdsExtensionProgram(dir: string): boolean {
  const extensions = ["", ...(process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";")]
    .map((extension) => extension.trim().toLowerCase())
    .filter((extension) => extension === "" || extension.startsWith("."));
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return false;
  }
  return names.some((name) => {
    const lower = name.toLowerCase();
    return EXTENSION_PROGRAMS.some((program) =>
      extensions.some((extension) => lower === `${program}${extension}`),
    );
  });
}

/** The options of `usage price` that reach the network. */
const NETWORK_USAGE_OPTIONS: readonly string[] = [
  "--refresh-pricelist",
  "--refresh-fx",
  "--fx-mirror",
  "--cross-check",
];

/**
 * `usage <subcommand>` through the launcher (the third allowance of PR C). The usage modules write records, the journal
 * and the declarations under CREWRIG_USAGE_ROOT, read the assistants' transcripts under HOME and dial the MemPalace
 * daemon at MEMPALACE_MCP_HOST:PORT (the account's own at its default port). So the call is allowed only when:
 *   - CREWRIG_USAGE_ROOT names an existing directory under the temporary root;
 *   - MEMPALACE_PYTHON, when set, names a fixture file under it (the guard also checks it);
 *   - MEMPALACE_MCP_PORT and MEMPALACE_CHROMA_PORT are set to a port that is not a default one (the test names an unused one);
 *   - an `--out` names a place under the temporary root (a relative one lands in the organization clone, which is under it);
 *   - the verb is not `serve`: a server is long-running, module level only, with a timeout.
 */
function requireUsageFixtures(
  args: readonly string[],
  verb: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  command: string,
): void {
  const refuse = (why: string): never => {
    throw new Error(
      `REFUSING TO RUN \`${command}\` through the launcher: ${why}. A usage run needs CREWRIG_USAGE_ROOT, MEMPALACE_MCP_PORT and MEMPALACE_CHROMA_PORT set to fixtures.`,
    );
  };
  if (verb === "serve")
    refuse("`usage dashboard serve` is long-running: run it at module level with a timeout");
  // The options that make the price command reach the network (a commits API, a raw file host, the exchange-rate mirrors,
  // OpenRouter): never run through the launcher in a test, whatever the environment says. A value that the argument
  // checker refuses (a bad `--sha`) never gets here: the run exits 2 before any module.
  for (const option of NETWORK_USAGE_OPTIONS) {
    if (args.includes(option))
      refuse(`\`${option}\` reaches the network: a test never runs it through the launcher`);
  }
  const root = env["CREWRIG_USAGE_ROOT"];
  if (root === undefined || root === "") refuse("CREWRIG_USAGE_ROOT is not set");
  if (!path.isAbsolute(root as string))
    refuse(`CREWRIG_USAGE_ROOT is not an absolute path (${root})`);
  if (!isUnderTemporaryRoot(root as string))
    refuse(`CREWRIG_USAGE_ROOT is not under the temporary root (${root})`);
  if (!fs.existsSync(root as string) || !fs.statSync(root as string).isDirectory()) {
    refuse(`CREWRIG_USAGE_ROOT is not an existing directory (${root})`);
  }
  const python = env["MEMPALACE_PYTHON"];
  if (python !== undefined && python !== "")
    requireFixtureFile(python, "MEMPALACE_PYTHON", command);
  for (const name of ["MEMPALACE_MCP_PORT", "MEMPALACE_CHROMA_PORT"] as const) {
    const port = env[name];
    if (
      port === undefined ||
      !/^[0-9]{1,5}$/.test(port) ||
      Number(port) < 1 ||
      Number(port) > 65535
    ) {
      refuse(`${name} is not set to a port number`);
    }
    if (DEFAULT_DAEMON_PORTS.includes(port as string))
      refuse(`${name}=${port} is a default port of the account's own daemon`);
  }
  const out = args.indexOf("--out");
  if (out >= 0) {
    const target = args[out + 1] ?? "";
    if (path.isAbsolute(target) && !isUnderTemporaryRoot(target))
      refuse(`--out names a place outside the temporary root (${target})`);
  }
}

/** Throw unless `value` names a regular file under the temporary root (a fixture the test wrote). */
function requireFixtureFile(value: string | undefined, name: string, command: string): void {
  const problem = (why: string): never => {
    throw new Error(
      `REFUSING TO RUN \`${command}\` through the launcher: ${name} ${why}. It must name a fixture file under the temporary root.`,
    );
  };
  if (value === undefined || value === "") problem("is not set");
  const file = value as string;
  if (!path.isAbsolute(file)) problem(`is not an absolute path (${file})`);
  if (!isUnderTemporaryRoot(file)) problem(`is not under the temporary root (${file})`);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile())
    problem(`is not an existing file (${file})`);
}

/** A fresh HOME, a fresh organization clone and a server that serves the archive of manifest.txt. */
export function newRuntimeWorld(
  rigs: { make(): Rig },
  servers: { start(): Promise<TestServer> },
  options: { stubTools?: readonly StubTool[]; archive?: Archive } = {},
): Promise<RuntimeWorld> {
  const rig = rigs.make();
  const archive = options.archive ?? runtimeArchive();
  return servers.start().then((server) => {
    serveArchive(server, archive);
    const world = makeWorld(rig, server, archive);
    const stubs = makeStubs(rig, options.stubTools ?? STUB_TOOLS);
    const template = world.makeOrg({ gitignore: "dist/\n" });
    const org = cloneOfTemplate(rig, template);
    const env = (
      extra: Record<string, string | undefined> = {},
    ): Record<string, string | undefined> => {
      const scrub = scrubbedNames();
      const result = {
        ...world.env(),
        ...scrub,
        PATH: `${stubs.dir}${path.delimiter}${world.tools.pathValue}`,
        ...isolatedLocationEnv(rig),
        ...extra,
      };
      // The environment a child will really receive (the rig adds HOME and USERPROFILE): checked before any spawn.
      assertIsolatedEnvironment(rig.env(result));
      return result;
    };
    let launches = 0;
    const runtime: RuntimeWorld = {
      world,
      rig,
      org,
      home: rig.home,
      versionRoot: world.versionRoot(),
      stubs,
      env,
      get launches() {
        return launches;
      },
      run(args, options = {}) {
        const callEnv = env(options.env);
        assertLauncherRunIsSafe(args, options.allowRealServiceManagerReadOnly === true, callEnv);
        launches += 1;
        // The launcher file is the organization clone's; `options.cwd` is the directory the command is RUN in (the usage
        // family derives its checkout identity from it), which may be a sub-directory of the clone or another place.
        const runOptions = {
          env: callEnv,
          stdin: options.stdin,
          timeoutMs: options.timeoutMs,
          cwd: options.cwd ?? org,
        };
        // No argument at all is the bare launcher, which gives the entry no command; an empty command is another one.
        if (args.length === 0)
          return runLauncher(rig, org, [], {
            ...runOptions,
            env: world.env(runOptions.env),
          });
        const [command, ...rest] = args;
        // world.run adds its own environment under the options; the options carry the whole of ours.
        return world.run(org, command ?? "", rest, runOptions).then((result) => result);
      },
      async cache() {
        const first = await runtime.run(["mempalace"]);
        if (
          first.code !== 2 ||
          !fs.existsSync(path.join(runtime.versionRoot, "scripts", "crewrig-cli.ts"))
        ) {
          throw new Error(`the launcher did not cache the version (${first.code}): ${first.out}`);
        }
      },
    };
    return runtime;
  });
}

/** The command line `node crewrig` with no command at all (the launcher passes nothing to the entry). */
export function runNoCommand(world: RuntimeWorld): Promise<RunResult> {
  return world.run([]);
}

/**
 * The organization clone of a template directory. A local `git clone` can fail once in a while with "failed to copy
 * file" under a heavy parallel run (seen on macOS); the whole commit-push-clone is repeated, in fresh directories.
 */
function cloneOfTemplate(rig: Rig, template: string): string {
  let last: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return withUpstream(rig, template).clone;
    } catch (error) {
      last = error;
      // a short pause: the failure is a race of the file system under a parallel run, not of the repository
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150 * (attempt + 1));
      for (const entry of [".git"])
        fs.rmSync(path.join(template, entry), { recursive: true, force: true });
    }
  }
  throw last;
}

// ---------------------------------------------------------------------------------------------- digests

export interface TreeOptions {
  /** Leave the top-level `.git` out (the metadata of the clone is not a file of the working tree for R5). */
  readonly excludeGit?: boolean;
  /** Whether a relative path (`/` separated) is left out, with everything beneath it. */
  readonly skip?: (rel: string) => boolean;
}

/**
 * The profile trees that Windows creates under a USERPROFILE by itself: `AppData` directly under the home, and the
 * `NTUSER*` registry hives and their logs directly under it. A child that the launcher starts for `status` or `doctor`
 * runs PowerShell and the Task Scheduler, and those write these trees outside the code under test. Only on win32;
 * elsewhere nothing is left out. `rel` is relative to the home, with `/` separators.
 */
export function isWindowsProfileEntry(
  rel: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== "win32") return false;
  const [first = "", ...rest] = rel.split("/");
  if (first.toLowerCase() === "appdata") return true;
  return rest.length === 0 && /^ntuser/i.test(first);
}

/**
 * Every entry of a tree by its relative path (`/` separated, in byte order): a kind and a mode with a content digest
 * for a file, the target for a link, and `D` for a directory (whose entries follow it).
 */
export function listTree(root: string, options: TreeOptions = {}): Map<string, string> {
  const entries = new Map<string, string>();
  const walk = (rel: string): void => {
    const names = fs
      .readdirSync(path.join(root, rel))
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    for (const name of names) {
      if (rel === "" && name === ".git" && options.excludeGit === true) continue;
      const child = rel === "" ? name : `${rel}/${name}`;
      if (options.skip?.(child) === true) continue;
      const full = path.join(root, child);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) entries.set(child, `L ${fs.readlinkSync(full)}`);
      else if (stat.isDirectory()) {
        entries.set(child, "D");
        walk(child);
      } else
        entries.set(child, `F ${(stat.mode & 0o777).toString(8)} ${sha256(fs.readFileSync(full))}`);
    }
  };
  walk("");
  return entries;
}

/** The digest of a listing: every entry in its order, so two trees are equal when their listings are. */
export function digestOf(entries: ReadonlyMap<string, string>): string {
  const hash = createHash("sha256");
  for (const [rel, entry] of entries) hash.update(`${JSON.stringify([rel, entry])}\n`);
  return hash.digest("hex");
}

/** The digest of a tree (see listTree and digestOf). */
export function digestTree(root: string, options: TreeOptions = {}): string {
  return digestOf(listTree(root, options));
}

/** A tree's listing and its digest, kept together so a failed comparison can name the files that differ. */
export interface TreeListing {
  readonly digest: string;
  readonly entries: ReadonlyMap<string, string>;
}

export function listingOf(root: string, options: TreeOptions = {}): TreeListing {
  const entries = listTree(root, options);
  return { digest: digestOf(entries), entries };
}

/** The listings of the three trees that R5 and the scenarios compare before and after a run. */
export interface Snapshot {
  readonly versionRoot: TreeListing;
  readonly org: TreeListing;
  readonly home: TreeListing;
}

/**
 * The listings of the version root, the organization directory and the home. On win32 the home leaves out the profile
 * trees that Windows creates (isWindowsProfileEntry); every other path of the home, and every path of the other two
 * trees, is compared in full.
 */
export function snapshotOf(
  world: RuntimeWorld,
  platform: NodeJS.Platform = process.platform,
): Snapshot {
  return {
    versionRoot: listingOf(world.versionRoot),
    org: listingOf(world.org, { excludeGit: true }),
    home: listingOf(world.home, {
      skip: (rel) => isWindowsProfileEntry(rel, platform),
    }),
  };
}

export interface Digests {
  readonly versionRoot: string;
  readonly org: string;
  readonly home: string;
}

/** The digests of snapshotOf, for the comparisons that need no listing. */
export function digestsOf(world: RuntimeWorld): Digests {
  const snapshot = snapshotOf(world);
  return {
    versionRoot: snapshot.versionRoot.digest,
    org: snapshot.org.digest,
    home: snapshot.home.digest,
  };
}

/** The first `limit` differences of two listings, one line each: `+` added, `-` removed, `~` changed. */
export function diffListings(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
  limit = 20,
): string[] {
  const names = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)),
  );
  const lines: string[] = [];
  for (const name of names) {
    const was = before.get(name);
    const now = after.get(name);
    if (was === now) continue;
    lines.push(was === undefined ? `+ ${name}` : now === undefined ? `- ${name}` : `~ ${name}`);
  }
  const shown = lines.slice(0, limit);
  if (lines.length > limit) shown.push(`... and ${lines.length - limit} more`);
  return shown;
}

/**
 * Fail unless the named trees of `after` equal those of `before`. The failure message is `message` followed, for each
 * tree that changed, by the first 20 differing relative paths of that tree, so a failure names the files.
 */
export function assertSameTrees(
  before: Snapshot,
  after: Snapshot,
  message: string,
  names: readonly (keyof Snapshot)[] = ["versionRoot", "org", "home"],
): void {
  const report: string[] = [];
  for (const name of names) {
    if (before[name].digest === after[name].digest) continue;
    report.push(
      `${name} differs:`,
      ...diffListings(before[name].entries, after[name].entries).map((line) => `  ${line}`),
    );
  }
  if (report.length > 0) assert.fail(`${message}\n${report.join("\n")}`);
}

/** Every file path under `root`, relative with `/` separators (a missing root is empty). */
export function filesUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const name of fs.readdirSync(path.join(root, rel))) {
      const child = rel === "" ? name : `${rel}/${name}`;
      if (fs.lstatSync(path.join(root, child)).isDirectory()) walk(child);
      else out.push(child);
    }
  };
  if (fs.existsSync(root)) walk("");
  return out.sort();
}

// ---------------------------------------------------------------------------- the service-manager premise

/** The service manager program the platform's backend runs. */
export function managerTool(): "launchctl" | "systemctl" | "schtasks" {
  return process.platform === "darwin"
    ? "launchctl"
    : process.platform === "win32"
      ? "schtasks"
      : "systemctl";
}

/**
 * Whether a PATH stub is what the family runs for the platform's service manager. `executableFor` of the version
 * root answers an absolute path when the real program exists (`/bin/launchctl`, `/usr/bin/systemctl`,
 * `System32\schtasks.exe`), and nothing or a name that is not absolute otherwise; no stub is then reached by a bare
 * name, which is what this reports.
 */
export async function stubsReachManager(world: RuntimeWorld): Promise<boolean> {
  await world.cache();
  const url = pathToFileURL(
    path.join(world.versionRoot, "scripts", "lib", "service", "exec.ts"),
  ).href;
  // test-select: loads scripts/lib/service/exec.ts
  const exec = (await import(url)) as {
    executableFor: (
      tool: string,
      platform: NodeJS.Platform,
      env: Record<string, string | undefined>,
    ) => string | undefined;
  };
  const env = world.env();
  const found = exec.executableFor(managerTool(), process.platform, env);
  return found === undefined || !path.isAbsolute(found);
}

// ---------------------------------------------------------------------------------------- a real daemon

export interface FakeDaemon {
  readonly port: number;
  readonly pid: number;
  /** The requests it answered, as `<METHOD> <path> <has authorization header>`. */
  close(): Promise<void>;
}

// A well-formed bearer (the launcher's shape: 32 or more characters of [A-Za-z0-9_-]) gets the palace answer
// to `tools/call`: the expected "Drawer not found" of the status probe. The daemon cannot know a rotated token,
// so any well-formed bearer does; the status probe's refusal is tested in service-call-probe.test.ts.
const DAEMON_SOURCE = `const http = require("node:http");
const WELL_FORMED = /^Bearer [A-Za-z0-9_-]{32,}$/;
const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/healthz") { res.writeHead(200); res.end("ok"); return; }
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    if (WELL_FORMED.test(req.headers.authorization || "") && body.includes("tools/call")) {
      const text = JSON.stringify({ error: "Drawer not found: crewrig-status-probe" });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }] } }));
      return;
    }
    res.writeHead(401, { "content-type": "application/json" });
    res.end("{}");
  });
});
server.listen(0, "127.0.0.1", () => { process.stdout.write(String(server.address().port) + "\\n"); });
process.on("SIGTERM", () => process.exit(0));
`;

/**
 * A daemon in its own process: /healthz answers 200, every /mcp request without a well-formed bearer is refused
 * with 401, and a `tools/call` with one answers the status probe, as the shared daemon does. A separate process, so the listener is a real other process and the test's event loop
 * is never starved while a family child probes it.
 */
export async function startDaemon(rig: Rig): Promise<FakeDaemon> {
  const file = path.join(rig.root, "fake-daemon.cjs");
  fs.writeFileSync(file, DAEMON_SOURCE);
  const env = rig.env();
  assertIsolatedHome(env);
  const child: ChildProcess = spawn(process.execPath, [file], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  // A test that fails before it closes the daemon must not keep the test process alive.
  const reap = (): void => void child.kill();
  process.once("exit", reap);
  const port = await new Promise<number>((resolve, reject) => {
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      if (text.includes("\n")) resolve(Number(text.trim()));
    });
    child.once("error", reject);
    child.once("exit", () => reject(new Error("the fake daemon ended before it listened")));
  });
  child.stdout?.destroy();
  child.unref();
  return {
    port,
    pid: child.pid ?? 0,
    close() {
      return new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
      });
    },
  };
}

/** Whether a TCP port answers on 127.0.0.1 (used to prove a daemon was or was not started by a run). */
export function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 1000 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

export { gitIn };

// --------------------------------------------------------------------- a real worker for child.ts (R3, R4, R8)

/**
 * The fixture worker: it reads a plan from `FIXTURE_PLAN` (a JSON array) and runs it step by step. A step is
 * `{out}` or `{err}` (written to the worker's own pipe), `{gc: {out?, err?}}` (a GRANDCHILD process that inherits the
 * worker's pipes and writes), `{sleep: ms}`, `{waitFile: path}` (block until the file exists: the test's acknowledgement, so
 * a step is sequenced on an event, not on a timer; it gives up with exit 9 after 30 s so a bug fails rather than hangs),
 * `{exit: n}` or `{kill: signal}`.
 */
const FIXTURE_WORKER = `import { spawnSync } from "node:child_process";
import fs from "node:fs";
const plan = JSON.parse(process.env.FIXTURE_PLAN ?? "[]");
const grandchild = "const [o, e] = process.argv.slice(1).map((x) => Buffer.from(x, 'base64').toString());" +
  "if (o) process.stdout.write(o); if (e) process.stderr.write(e);";
const b64 = (text) => Buffer.from(text ?? "").toString("base64");
for (const step of plan) {
  if ("out" in step) process.stdout.write(step.out);
  else if ("err" in step) process.stderr.write(step.err);
  else if ("gc" in step) spawnSync(process.execPath, ["-e", grandchild, b64(step.gc.out), b64(step.gc.err)], { stdio: "inherit" });
  else if ("sleep" in step) await new Promise((resolve) => setTimeout(resolve, step.sleep));
  else if ("waitFile" in step) {
    const stop = Date.now() + 30000;
    while (!fs.existsSync(step.waitFile)) {
      if (Date.now() > stop) process.exit(9);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  else if ("exit" in step) process.exitCode = step.exit;
  else if ("kill" in step) process.kill(process.pid, step.kill);
}
`;

export type FixtureStep =
  | { out: string }
  | { err: string }
  | { gc: { out?: string; err?: string } }
  | { sleep: number }
  | { waitFile: string }
  | { exit: number }
  | { kill: string };

export interface ChildFixture {
  /** `child.ts` as shipped, copied beside a fixture worker, so `runChild` starts that worker, not the real one. */
  runChild(
    plan: readonly FixtureStep[],
    sinks: { out: (text: string) => void; err: (text: string) => void },
    mode?: "text" | "json",
  ): Promise<0 | 1 | 2>;
}

/** A copy of runtime/child.ts and writer.ts next to a fixture worker (the real worker path is fixed in child.ts). */
export async function childFixture(rig: Rig): Promise<ChildFixture> {
  const dir = rig.newDir("child-fixture");
  const runtime = path.resolve(import.meta.dirname, "..", "..", "lib", "crewrig-cli", "runtime");
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}\n');
  for (const name of ["child.ts", "writer.ts"])
    fs.copyFileSync(path.join(runtime, name), path.join(dir, name));
  fs.writeFileSync(path.join(dir, "worker.ts"), FIXTURE_WORKER);
  // test-select: loads scripts/lib/crewrig-cli/runtime/child.ts
  const child = (await import(pathToFileURL(path.join(dir, "child.ts")).href)) as {
    runChild: (request: Record<string, unknown>) => Promise<0 | 1 | 2>;
  };
  // test-select: loads scripts/lib/crewrig-cli/runtime/writer.ts
  const writer = (await import(pathToFileURL(path.join(dir, "writer.ts")).href)) as {
    createWriter: (sink: (text: string) => void, mode: "text" | "json") => unknown;
  };
  return {
    runChild(plan, sinks, mode = "text") {
      return child.runChild({
        step: "mempalace doctor",
        argv: ["mempalace", "doctor"],
        env: isolatedEnv(rig, { FIXTURE_PLAN: JSON.stringify(plan) }),
        stdin: false,
        stdout: writer.createWriter(sinks.out, mode),
        stderr: writer.createWriter(sinks.err, "text"),
      });
    },
  };
}

// ------------------------------------------------------------------ the switch transaction, from the version root

/** The token file of a palace: `~/.mempalace/server/<sha256 of the palace's real path, 24 hex>/token` (usage-store/mcp.js). */
export function tokenFileOf(home: string, palacePath: string): string {
  const resolved = fs.existsSync(palacePath)
    ? fs.realpathSync(palacePath)
    : path.join(fs.realpathSync(path.dirname(palacePath)), path.basename(palacePath));
  const key = createHash("sha256").update(resolved).digest("hex").slice(0, 24);
  return path.join(home, ".mempalace", "server", key, "token");
}

/**
 * The environment of a helper child that is not a launcher run: the rig's HOME and USERPROFILE, temporary directories
 * under the rig, and a PATH that is one empty directory of the rig (the child is given `process.execPath` by absolute
 * path). It is checked by the guard of the real account before it is returned.
 */
export function isolatedEnv(
  rig: Rig,
  extra: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const empty = path.join(rig.root, "empty-path");
  fs.mkdirSync(empty, { recursive: true });
  const env = rig.env({
    ...scrubbedNames(),
    PATH: empty,
    ...isolatedLocationEnv(rig),
    NODE_OPTIONS: undefined,
    ...extra,
  });
  assertIsolatedEnvironment(env);
  return env;
}

/** Fail the test file, before any child is spawned, unless a child of this rig would run isolated from the account. */
export function requireIsolation(rigs: { make(): Rig }): void {
  assertIsolatedEnvironment(isolatedEnv(rigs.make()));
}

/** The reason that a module-level probe cannot run here, or undefined: the manager stubs are executables (POSIX). */
export const NO_MANAGER_STUB: string | false =
  process.platform === "win32" &&
  "an executable override must be a program that spawn can start without a shell; the Windows legs are in service-windows tests";

const PROBE_PREAMBLE = `import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [root, expectedHome, stubDir, ...args] = process.argv.slice(2);
// The probe writes the assistants' configuration, tokens, units and launchers under the home: never the account's.
if (os.homedir() !== expectedHome) {
  process.stderr.write("refusing to run: the home is " + os.homedir() + ", not the temporary " + expectedHome + "\\n");
  process.exit(3);
}
const load = (rel) => import(pathToFileURL(path.join(root, "scripts", "lib", rel)).href);
// The service managers are the inert recording stubs of the rig, installed before any module can run one: the real
// launchctl, systemctl and schtasks are never resolved (R6 strips the seams of the family, so the override is the way).
const exec = await load("service/exec.ts");
for (const tool of ["launchctl", "systemctl", "schtasks"]) exec.setExecutableOverride(tool, path.join(stubDir, tool));
const io = { out: (line) => process.stdout.write(line + "\\n"), err: (line) => process.stderr.write(line + "\\n") };
`;

export interface ProbeResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly out: string;
}

/**
 * Run `body` (ES module source with `root`, `args`, `load`, `io` and the process environment in scope) in a child
 * Node.js process in the temporary HOME, with the manager stubs installed as the executable override and the guard of
 * the real account applied to its environment. `root` defaults to the version root of the extracted archive.
 */
export async function runModuleProbe(
  world: RuntimeWorld,
  body: string,
  args: readonly string[] = [],
  extra: Record<string, string | undefined> = {},
  options: { maskModuleTypeWarning?: boolean; root?: string } = {},
): Promise<ProbeResult> {
  await world.cache();
  const probe = path.join(world.rig.root, `probe-${sha256(body).slice(0, 12)}.mjs`);
  fs.writeFileSync(probe, PROBE_PREAMBLE + body);
  const env = world.rig.env(world.env(extra));
  assertIsolatedEnvironment(env);
  return await new Promise((resolve, reject) => {
    const flags =
      options.maskModuleTypeWarning === false
        ? []
        : ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
    const child = spawn(
      process.execPath,
      [
        ...flags,
        probe,
        options.root ?? world.versionRoot,
        world.home,
        world.stubs.managerDir,
        ...args,
      ],
      {
        cwd: world.org,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, out: stdout + stderr }));
  });
}

const SWITCH_BODY = `const { runSwitch } = await load("service/switch-transaction.ts");
const kind = process.platform === "darwin" ? "launchd" : "systemd";
process.exitCode = await runSwitch({
  rotate: args[0] === "rotate",
  repoDir: root,
  env: process.env,
  home: os.homedir(),
  platform: process.platform,
  io,
  // Install and replace succeed and the daemon is up (a real process): the manager is the one thing that is faked.
  backend: { kind },
  installDaemon: async () => ({ ok: true, lines: ["  (installation of the daemon: not exercised)"] }),
  replaceProcess: async () => true,
});
`;

/** `switch-http` (`mode` switch) or `rotate-token` (`mode` rotate) from the version root's own modules, at module level. */
export function runSwitchFromVersionRoot(
  world: RuntimeWorld,
  mode: "switch" | "rotate",
  extra: Record<string, string | undefined> = {},
  options: { maskModuleTypeWarning?: boolean; root?: string } = {},
): Promise<ProbeResult> {
  return runModuleProbe(world, SWITCH_BODY, [mode], extra, options);
}

const LIFECYCLE_BODY = `const { stopMcp, uninstallMcp } = await load("service/mcp-lifecycle.ts");
const run = args[0] === "stop" ? stopMcp : uninstallMcp;
process.exitCode = await run({ env: process.env, platform: process.platform, io });
`;

/** `stop` or `uninstall-daemon` at module level, against the inert manager stubs. */
export function runLifecycleFromVersionRoot(
  world: RuntimeWorld,
  which: "stop" | "uninstall",
  extra: Record<string, string | undefined> = {},
  options: { maskModuleTypeWarning?: boolean; root?: string } = {},
): Promise<ProbeResult> {
  return runModuleProbe(world, LIFECYCLE_BODY, [which], extra, options);
}

const STATUS_BODY = `const { statusMcp } = await load("service/mcp-status.ts");
process.exitCode = await statusMcp({ env: process.env, repoRoot: root, platform: process.platform, io });
`;

/** `status` at module level against the inert manager stubs (the owner of the listener is named by the stubs). */
export function runStatusFromVersionRoot(
  world: RuntimeWorld,
  extra: Record<string, string | undefined> = {},
  options: { maskModuleTypeWarning?: boolean; root?: string } = {},
): Promise<ProbeResult> {
  return runModuleProbe(world, STATUS_BODY, [], extra, options);
}

// ------------------------------------------------------------------------------------- the assistants' files

export const CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type Cli = (typeof CLIS)[number];

/** Where an assistant keeps its MCP configuration under a home (the paths of the task form). */
export function configOf(home: string, cli: Cli): string {
  const rel = {
    claude: [".claude.json"],
    gemini: [".gemini", "settings.json"],
    copilot: [".copilot", "mcp-config.json"],
    antigravity: [".gemini", "config", "mcp_config.json"],
  }[cli];
  return path.join(home, ...rel);
}

/** Write an assistant's configuration with one `mempalace` entry; returns the file. */
export function writeConfig(home: string, cli: Cli, mempalace: unknown): string {
  const file = configOf(home, cli);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ mcpServers: { mempalace } }, null, 2)}\n`);
  return file;
}

/** The registration of the stdio wrapper, as before a first switch to the daemon. */
export const STDIO_ENTRY = {
  command: "python3",
  args: ["/nowhere/mempalace-http-wrapper.py"],
};

/** The four assistants, installed (their CLIs are stubs on the PATH) and registered for stdio. */
export function writeAllAssistants(home: string): string[] {
  return CLIS.map((cli) => writeConfig(home, cli, STDIO_ENTRY));
}

const REPAIR_BODY = `const { runRepair } = await load("service/repair.ts");
process.exitCode = await runRepair({ argv: args, env: process.env, home: os.homedir(), io });
`;

/** `repair` with its arguments at module level (it writes an assistant's configuration under the temporary HOME). */
export function runRepairFromVersionRoot(
  world: RuntimeWorld,
  argv: readonly string[],
): Promise<ProbeResult> {
  return runModuleProbe(world, REPAIR_BODY, argv);
}

const DOCTOR_BODY = `const { doctorMempalace } = await load("service/doctor-run.ts");
process.exitCode = await doctorMempalace({ env: process.env, scriptDir: path.join(root, "scripts"), platform: process.platform, io: { out: io.out } });
`;

/** `doctor` at module level from any root (the archive's, or the checkout's own for the task-form half). */
export function runDoctorFromRoot(
  world: RuntimeWorld,
  root: string,
  extra: Record<string, string | undefined> = {},
): Promise<ProbeResult> {
  return runModuleProbe(world, DOCTOR_BODY, [], extra, { root });
}

const LAUNCHER_BODY = `const pi = await load("service/program-install.ts");
const paths = pi.installedPaths(os.homedir(), process.env);
pi.installLauncherProgram({ paths, repoDir: root, host: "127.0.0.1", port: args[0], chromaHost: "127.0.0.1", chromaPort: "1", python: process.execPath, palacePath: "" });
`;

/** Install the daemon's launcher program and record under the temporary HOME, as `setup` leaves them (a file fixture). */
export async function installLauncherFixture(world: RuntimeWorld, port: number): Promise<void> {
  const run = await runModuleProbe(world, LAUNCHER_BODY, [String(port)]);
  if (run.code !== 0) throw new Error(`the launcher fixture failed: ${run.out}`);
}

// ------------------------------------------------------------------ fixtures of the history and machine families

/** The fixtures below are POSIX programs (a `#!/bin/sh` wrapper around Node.js); the Windows legs are not covered. */
export const NO_POSIX_FIXTURES: string | false =
  process.platform === "win32" && "the interpreter, shell and CLI fixtures are #!/bin/sh programs";

const INTERPRETER_SOURCE = `// fixture interpreter: stands for python3 in three roles and records every call without reading standard input.
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const dir = path.dirname(process.argv[1]);
const mempalaceEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^MEMPALACE_|^CREWRIG_|^MCP_DAEMON_/i.test(k)));
const record = (extra) =>
  fs.appendFileSync(path.join(dir, "interpreter-records.jsonl"), JSON.stringify({ argv, cwd: process.cwd(), env: mempalaceEnv, ...extra }) + "\\n");
function names(root) {
  const out = [];
  const walk = (rel) => {
    for (const name of fs.readdirSync(path.join(root, rel))) {
      const child = rel === "" ? name : rel + "/" + name;
      if (fs.statSync(path.join(root, child)).isDirectory()) walk(child);
      else out.push(child);
    }
  };
  if (fs.existsSync(root) && fs.statSync(root).isDirectory()) walk("");
  else out.push(path.basename(root));
  return out.sort();
}
if (argv[0] === "-c") {
  // the importability probe of detectMempalacePython
  record({ kind: "probe" });
  process.exit(Number(process.env.FIXTURE_PROBE_EXIT || 0));
}
if (argv[0] === "-m" && argv[1] === "mempalace" && argv[2] === "mine") {
  const source = argv[3];
  const dryRun = argv.includes("--dry-run");
  record({ kind: "mine", source, dryRun, files: names(source) });
  process.stdout.write("fixture mine: " + source + (dryRun ? " (dry run)" : "") + "\\n");
  process.exit(Number(process.env.FIXTURE_MINE_EXIT || 0));
}
if (argv[0] && argv[0].endsWith("prune_drawers.py")) {
  // a stand-in for the helper: the drawers are rooms <project>-<date>-<sid> in a JSON file under the HOME
  const e = process.env;
  record({ kind: "prune", wing: e.TRANSCRIPTS_WING, project: e.PROJECT_FILTER, cutoff: e.CUTOFF_DATE, dryRun: e.DRY_RUN });
  const file = path.join(e.HOME, ".fixture-palace", "drawers.json");
  const rooms = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const keep = [];
  let aged = 0;
  for (const room of rooms) {
    const m = /^(.+)-(\\d{4}-\\d{2}-\\d{2})-([a-f0-9]{8})$/.exec(room);
    const old = m !== null && m[2] < e.CUTOFF_DATE && (e.PROJECT_FILTER === "" || m[1] === e.PROJECT_FILTER);
    if (!old) { keep.push(room); continue; }
    aged += 1;
    process.stdout.write((e.DRY_RUN === "true" ? "would delete: " : "deleted: ") + room + "\\n");
  }
  if (e.DRY_RUN !== "true") fs.writeFileSync(file, JSON.stringify(keep));
  process.stdout.write("aged out: " + aged + "\\n");
  process.exit(0);
}
record({ kind: "other" });
process.exit(3);
`;

export interface InterpreterRecord {
  readonly kind: "probe" | "mine" | "prune" | "other";
  readonly argv: string[];
  readonly cwd: string;
  /** The MEMPALACE_*, CREWRIG_* and MCP_DAEMON_* variables the interpreter received. */
  readonly env: Record<string, string>;
  readonly source?: string;
  readonly dryRun?: boolean | string;
  readonly files?: string[];
  readonly project?: string;
  readonly cutoff?: string;
}

export interface FixtureInterpreter {
  /** The interpreter as one executable file: a value for MEMPALACE_PYTHON. */
  readonly file: string;
  /** A directory whose `python3` is the same interpreter: put it first on a PATH. */
  readonly binDir: string;
  /** `PATH` with the fixture's `python3` ahead of the rig's own. */
  pathWith(world: RuntimeWorld): string;
  /** Every call, oldest first. */
  records(): InterpreterRecord[];
  /** The drawers of the fixture palace of `home`: rooms named `<project>-<YYYY-MM-DD>-<8 hex>`. */
  setDrawers(home: string, rooms: readonly string[]): void;
  drawers(home: string): string[];
}

/** An interpreter fixture under the rig's root: it answers the probe, `-m mempalace mine` and the prune helper. */
export function fixtureInterpreter(rig: Rig): FixtureInterpreter {
  const dir = path.join(rig.root, "fixture-interpreter");
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const script = path.join(dir, "interpreter.cjs");
  fs.writeFileSync(script, INTERPRETER_SOURCE);
  const file = path.join(dir, "fixture-python");
  const shim = `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`;
  for (const target of [file, path.join(binDir, "python3")]) {
    fs.writeFileSync(target, shim);
    fs.chmodSync(target, 0o755);
  }
  const record = path.join(dir, "interpreter-records.jsonl");
  const palace = (home: string): string => path.join(home, ".fixture-palace", "drawers.json");
  return {
    file,
    binDir,
    pathWith(world) {
      return `${binDir}${path.delimiter}${world.env()["PATH"] ?? ""}`;
    },
    records() {
      if (!fs.existsSync(record)) return [];
      return fs
        .readFileSync(record, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as InterpreterRecord);
    },
    setDrawers(home, rooms) {
      fs.mkdirSync(path.dirname(palace(home)), { recursive: true });
      fs.writeFileSync(palace(home), JSON.stringify(rooms));
    },
    drawers(home) {
      return fs.existsSync(palace(home))
        ? (JSON.parse(fs.readFileSync(palace(home), "utf8")) as string[])
        : [];
    },
  };
}

/** A transcript line that no output, argument vector or environment may ever carry. */
export const TRANSCRIPT_SENTINEL = "SENTINEL-TRANSCRIPT-LINE-1";

export type SourceCli = "claude" | "gemini" | "copilot" | "antigravity";

/** The source each importer reads under a home (spec 0253 R14: a fixed per-assistant layout), with the sentinel line. */
export function transcriptSource(home: string, cli: SourceCli): string {
  return {
    claude: path.join(home, ".claude", "projects"),
    gemini: path.join(home, ".gemini", "tmp"),
    copilot: path.join(home, ".copilot", "session-state"),
    antigravity: path.join(home, ".gemini", "antigravity-cli", "history.jsonl"),
  }[cli];
}

/** Write fixture transcripts for `cli` under `source` (default: its real layout under `home`); returns the source. */
export function writeTranscripts(
  home: string,
  cli: SourceCli,
  source = transcriptSource(home, cli),
): string {
  const line = JSON.stringify({ role: "user", text: TRANSCRIPT_SENTINEL });
  const put = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  if (cli === "claude") put(path.join(source, "-work-app", "0001.jsonl"), `${line}\n`);
  if (cli === "gemini") {
    put(path.join(source, "abc123", "chats", "session-1.json"), `${line}\n`);
    put(path.join(source, "abc123", "logs.json"), `[${line}]\n`);
  }
  if (cli === "copilot") put(path.join(source, "sess-1", "events.jsonl"), `${line}\n`);
  if (cli === "antigravity") put(source, `${line}\n${line}\n`);
  return source;
}

/** The environment variable that overrides the source of `cli`. */
export const SOURCE_VARIABLE: Readonly<Record<SourceCli, string>> = {
  claude: "CLAUDE_PROJECTS_DIR",
  gemini: "GEMINI_TMP_DIR",
  copilot: "COPILOT_SESSIONS_DIR",
  antigravity: "ANTIGRAVITY_HISTORY_FILE",
};

/** A shell fixture for doctor-shell: `$SHELL -ic alias` prints `aliases`, one per line, and nothing else. */
export function fixtureShell(rig: Rig, aliases: readonly string[], name = "fixture-sh"): string {
  const file = path.join(rig.newDir("fixture-shell"), name);
  // The lines are written as they are (a heredoc with a quoted delimiter, read with builtins: the PATH of a test holds no `cat`).
  const body =
    aliases.length === 0
      ? ""
      : `while IFS= read -r line; do printf '%s\\n' "$line"; done <<'FIXTURE_ALIASES'\n${aliases.join("\n")}\nFIXTURE_ALIASES\n`;
  fs.writeFileSync(
    file,
    `#!/bin/sh\n# fixture shell: only \`-ic alias\` is answered\n${body}exit 0\n`,
  );
  fs.chmodSync(file, 0o755);
  return file;
}

const CLAUDE_FIXTURE_SOURCE = `// fixture claude: records argv and keeps user-scope servers in ~/.claude.json as Claude Code stores them.
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(path.dirname(process.argv[1]), "claude-records.jsonl"), JSON.stringify({ argv }) + "\\n");
const file = path.join(process.env.HOME, ".claude.json");
const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
doc.mcpServers = doc.mcpServers || {};
const [mcp, verb] = argv;
if (mcp === "mcp" && verb === "add") {
  const rest = argv.slice(2).filter((a, i, all) => a !== "--scope" && all[i - 1] !== "--scope");
  const split = rest.indexOf("--");
  const name = rest[0];
  const launch = rest.slice(split + 1);
  doc.mcpServers[name] = { type: "stdio", command: launch[0], args: launch.slice(1), env: {} };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\\n");
} else if (mcp === "mcp" && verb === "remove") {
  delete doc.mcpServers[argv[argv.length - 1]];
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\\n");
} else if (mcp === "mcp" && verb === "add-json") {
  doc.mcpServers[argv[argv.length - 2]] = JSON.parse(argv[argv.length - 1]);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\\n");
}
`;

export interface FixtureClaude {
  /** A directory holding `claude`: put it first on a PATH. */
  readonly binDir: string;
  /** Every `claude` call, oldest first. */
  calls(): string[][];
}

/** A `claude` that stores the registrations it is given in `~/.claude.json`, as the real one does. */
export function fixtureClaude(rig: Rig): FixtureClaude {
  const binDir = rig.newDir("fixture-claude");
  const script = path.join(binDir, "claude.cjs");
  fs.writeFileSync(script, CLAUDE_FIXTURE_SOURCE);
  const file = path.join(binDir, "claude");
  fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
  fs.chmodSync(file, 0o755);
  const record = path.join(binDir, "claude-records.jsonl");
  return {
    binDir,
    calls() {
      if (!fs.existsSync(record)) return [];
      return fs
        .readFileSync(record, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
    },
  };
}

// ----------------------------------------------------- a family run at module level (no launcher, no real worker input)

const FAMILY_BODY = `// The entry's own first lines: the family is read from the first argument, then env.ts strips the classes.
process.argv[2] = args[0];
await load("crewrig-cli/env.ts");
const { runFamily } = await load("crewrig-cli/runtime/run.ts");
process.exitCode = await runFamily(args[0], args.slice(1), {
  env: process.env,
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
`;

/**
 * `runFamily` of the version root (the dispatch the entry calls, its worker, writer and modules), in a child Node.js
 * process in the temporary HOME, after the strip that the entry applies. The launcher and the real service manager are
 * not involved: only `history` and `machine` are accepted here, and every location they read comes from the world's
 * environment (HOME, the source variables, the PATH of the fixtures), which the guard of the real account has checked.
 * `stdin` is the text the family's standard input carries; `undefined` leaves it closed (an end of input at once).
 */
export async function runFamilyAtModuleLevel(
  world: RuntimeWorld,
  family: "history" | "machine" | "usage",
  rest: readonly string[],
  options: {
    env?: Record<string, string | undefined>;
    stdin?: string;
    root?: string;
    maskModuleTypeWarning?: boolean;
  } = {},
): Promise<ProbeResult> {
  await world.cache();
  // The usage family is held to the same conditions as through the launcher (a usage root, unused ports, no `serve`).
  if (family === "usage") assertLauncherRunIsSafe(["usage", ...rest], true, world.env(options.env));
  const probe = path.join(world.rig.root, `family-probe-${sha256(FAMILY_BODY).slice(0, 8)}.mjs`);
  fs.writeFileSync(probe, PROBE_PREAMBLE + FAMILY_BODY);
  const env = world.rig.env(world.env(options.env));
  assertIsolatedEnvironment(env);
  return await new Promise((resolve, reject) => {
    const flags =
      options.maskModuleTypeWarning === false
        ? []
        : ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
    const child = spawn(
      process.execPath,
      [
        ...flags,
        probe,
        options.root ?? world.versionRoot,
        world.home,
        world.stubs.managerDir,
        family,
        ...rest,
      ],
      {
        cwd: world.org,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, out: stdout + stderr }));
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.stdin ?? "");
  });
}

/** U+202E, written without an escape sequence in the source (the formatter rewrites a bidirectional escape into the raw character). */
export const RLO = String.fromCharCode(0x202e);

/**
 * The pattern of what a terminal acts on, for the tests of the writer: C0 but LF, DEL, C1, the line and paragraph
 * separators, the direction marks and the bidirectional controls (spec 0319 R8).
 */
export const RAW_TERMINAL = new RegExp(
  "[\\u0000-\\u0009\\u000B-\\u001F\\u007F-\\u009F\\u061C\\u200E\\u200F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069]",
);

// ------------------------------------------------------------------------------- the `usage` family (PR C)

/**
 * The environment of a `usage` run: a usage root inside the rig, and a daemon and a Chroma port where nothing listens
 * (the usage modules dial the MemPalace daemon at MEMPALACE_MCP_HOST:PORT, which defaults to the account's own).
 */
export async function usageEnvironment(
  world: RuntimeWorld,
  extra: Record<string, string | undefined> = {},
): Promise<Record<string, string | undefined>> {
  const root = path.join(world.rig.root, "usage-root");
  fs.mkdirSync(root, { recursive: true });
  return {
    CREWRIG_USAGE_ROOT: root,
    MEMPALACE_MCP_HOST: "127.0.0.1",
    MEMPALACE_MCP_PORT: String(await closedPort()),
    MEMPALACE_CHROMA_PORT: String(await closedPort()),
    ...extra,
  };
}

const SEED_BODY = `import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const journal = require(path.join(root, "scripts", "lib", "usage-store", "journal.js"));
const records = JSON.parse(fs.readFileSync(args[0], "utf8"));
process.stdout.write(JSON.stringify(records.map((record) => journal.write(record))));
`;

/**
 * Write usage records into the usage root of `env` through the version root's own store (`journal.js` `write`), in a
 * child process of the temporary HOME. The mirror catch-up that a write would start is switched off (CREWRIG_USAGE_MIRROR=0):
 * it spawns the shipped scripts/lib/usage-store/mirror.js with `--from-write`.
 */
export async function seedUsageRecords(
  world: RuntimeWorld,
  env: Record<string, string | undefined>,
  records: readonly unknown[],
): Promise<void> {
  const file = path.join(
    world.rig.root,
    `seed-${sha256(JSON.stringify(records)).slice(0, 10)}.json`,
  );
  fs.writeFileSync(file, JSON.stringify(records));
  const run = await runModuleProbe(world, SEED_BODY, [file], {
    ...env,
    CREWRIG_USAGE_MIRROR: "0",
    CREWRIG_USAGE_OFFLINE: "1",
  });
  if (run.code !== 0) throw new Error(`seeding the usage root failed: ${run.out}`);
  for (const result of JSON.parse(run.stdout) as Array<{ status: string }>) {
    if (result.status !== "stored")
      throw new Error(`a seeded record was not stored: ${run.stdout}`);
  }
}

/**
 * One module of the `usage` family run directly in a child of the rig (what the worker does), from the version root, in the
 * organization clone, with the world's environment and `extra`: no launcher, no family table. It answers what the MODULE
 * itself accepts, which a test compares with the table of the family.
 */
export async function runUsageModuleFile(
  world: RuntimeWorld,
  script: string,
  args: readonly string[],
  extra: Record<string, string | undefined>,
  options: { cwd?: string; root?: string } = {},
): Promise<ProbeResult> {
  await world.cache();
  const env = world.rig.env(world.env(extra));
  assertIsolatedEnvironment(env);
  const file = path.join(options.root ?? world.versionRoot, "scripts", "lib", script);
  return await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", file, ...args],
      {
        cwd: options.cwd ?? world.org,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, out: stdout + stderr }));
  });
}

const FAKE_MCP_SOURCE = `const http = require("node:http");
const fs = require("node:fs");
const [stateFile, callsFile] = process.argv.slice(2);
const load = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
const answer = (tool, args) => {
  const state = load();
  if (tool === "mempalace_list_wings") {
    const wings = {};
    for (const d of state.drawers) wings[d.wing] = (wings[d.wing] || 0) + 1;
    return { wings };
  }
  if (tool === "mempalace_list_drawers") {
    const all = state.drawers.filter((d) => d.wing === args.wing && (!args.room || d.room === args.room));
    const slice = all.slice(args.offset || 0, (args.offset || 0) + (args.limit || 100));
    return { drawers: slice.map((d) => ({ drawer_id: d.drawer_id, wing: d.wing, room: d.room, content_preview: String(d.content).slice(0, 40), metadata: {}, chunks: 1, chunk_ids: [] })), total: all.length, count: slice.length, offset: args.offset || 0, limit: args.limit || 100 };
  }
  if (tool === "mempalace_get_drawer") {
    const d = state.drawers.find((x) => x.drawer_id === args.drawer_id);
    return d ? { drawer_id: d.drawer_id, content: d.content, wing: d.wing, room: d.room, metadata: {}, chunks: 1, chunk_ids: [] } : { error: "Drawer not found: " + args.drawer_id };
  }
  if (tool === "mempalace_delete_drawer") {
    const before = state.drawers.length;
    state.drawers = state.drawers.filter((x) => x.drawer_id !== args.drawer_id);
    fs.writeFileSync(stateFile, JSON.stringify(state));
    return { success: state.drawers.length < before };
  }
  if (tool === "mempalace_add_drawer") return { success: true, drawer_id: "added-" + (args.source_file || "") };
  if (tool === "mempalace_delete_by_source") return { success: true, dry_run: false, deleted: 0 };
  return { error: "unknown tool " + tool };
};
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const hasBearer = /^Bearer \\S+$/.test(req.headers.authorization || "");
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {}
    const tool = body.params && body.params.name;
    fs.appendFileSync(callsFile, JSON.stringify({ tool, args: body.params && body.params.arguments, hasBearer }) + "\\n");
    if (!hasBearer) { res.writeHead(401); res.end("{}"); return; }
    const payload = answer(tool, (body.params && body.params.arguments) || {});
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } }));
  });
});
server.listen(0, "127.0.0.1", () => process.stdout.write(String(server.address().port) + "\\n"));
process.on("SIGTERM", () => process.exit(0));
`;

export interface FakeMcp {
  readonly port: number;
  /** Every tool call, oldest first (the bearer is only said to be present, never recorded). */
  calls(): Array<{
    tool: string;
    args: Record<string, unknown>;
    hasBearer: boolean;
  }>;
  /** The drawer ids the fake still holds. */
  drawerIds(): string[];
  close(): Promise<void>;
}

/**
 * A MemPalace MCP daemon in its own process, on an ephemeral loopback port, serving the four tools the inventory calls from
 * a state file of drawers. The usage modules reach it only because the test names its port (MEMPALACE_MCP_PORT) and writes
 * a token file for the palace under the temporary HOME. The real daemon of the account is never dialled.
 */
export async function startFakeMcp(
  rig: Rig,
  drawers: ReadonlyArray<{
    drawer_id: string;
    wing: string;
    room: string;
    content: string;
  }>,
): Promise<FakeMcp> {
  const dir = rig.newDir("fake-mcp");
  const script = path.join(dir, "fake-mcp.cjs");
  const state = path.join(dir, "state.json");
  const calls = path.join(dir, "calls.jsonl");
  fs.writeFileSync(script, FAKE_MCP_SOURCE);
  fs.writeFileSync(state, JSON.stringify({ drawers }));
  fs.writeFileSync(calls, "");
  const env = rig.env();
  assertIsolatedHome(env);
  const child: ChildProcess = spawn(process.execPath, [script, state, calls], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  process.once("exit", () => void child.kill());
  const port = await new Promise<number>((resolve, reject) => {
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      if (text.includes("\n")) resolve(Number(text.trim()));
    });
    child.once("error", reject);
    child.once("exit", () => reject(new Error("the fake MCP daemon ended before it listened")));
  });
  child.stdout?.destroy();
  child.unref();
  return {
    port,
    calls() {
      return fs
        .readFileSync(calls, "utf8")
        .split("\n")
        .filter(Boolean)
        .map(
          (line) =>
            JSON.parse(line) as {
              tool: string;
              args: Record<string, unknown>;
              hasBearer: boolean;
            },
        );
    },
    drawerIds() {
      return (
        JSON.parse(fs.readFileSync(state, "utf8")) as {
          drawers: Array<{ drawer_id: string }>;
        }
      ).drawers.map((d) => d.drawer_id);
    },
    close() {
      return new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
      });
    },
  };
}

const MIRROR_WRITE_BODY = `import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const journal = require(path.join(root, "scripts", "lib", "usage-store", "journal.js"));
const layout = require(path.join(root, "scripts", "lib", "usage-store", "layout.js"));
const records = JSON.parse(fs.readFileSync(args[0], "utf8"));
process.stdout.write(JSON.stringify(records.map((record) => {
  const result = journal.write(record);
  const per = layout.period(record);
  return {
    status: result.status,
    pending: layout.pendingMarker(record.provenance.cli, per, record.recordId),
    mirrored: layout.mirroredMarker(record.provenance.cli, per, record.recordId),
  };
})));
`;

/**
 * Write usage records through the version root's own store WITH THE MIRROR LEFT ENABLED: a write that finds a token file
 * leaves a pending marker and starts the detached catch-up (`mirror.js --from-write`) that drains it. The probe returns the
 * paths of each record's pending and mirrored markers; the catch-up outlives the probe, so a test polls for them.
 */
export async function writeUsageRecordsWithMirror(
  world: RuntimeWorld,
  env: Record<string, string | undefined>,
  records: readonly unknown[],
): Promise<Array<{ status: string; pending: string; mirrored: string }>> {
  const file = path.join(
    world.rig.root,
    `mirror-write-${sha256(JSON.stringify(records)).slice(0, 10)}.json`,
  );
  fs.writeFileSync(file, JSON.stringify(records));
  const run = await runModuleProbe(world, MIRROR_WRITE_BODY, [file], {
    ...env,
    CREWRIG_USAGE_MIRROR: undefined,
    CREWRIG_USAGE_OFFLINE: "1",
  });
  if (run.code !== 0) throw new Error(`writing with the mirror enabled failed: ${run.out}`);
  return JSON.parse(run.stdout) as Array<{
    status: string;
    pending: string;
    mirrored: string;
  }>;
}
