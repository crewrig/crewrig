// mode-b-stubs.ts — stubs of the programs OUTSIDE the framework archive, for the mode-B verification tests of spec
// 0318 R6 (rows `mcp-core`, `mempalace-install`, `validation-backend`): `pipx`, the MemPalace interpreter and its
// sibling `chroma`, `systemctl` and `launchctl`, plus two loopback servers (the Chroma heartbeat and an MCP endpoint
// that accepts a bearer). No script of the archive is ever stubbed. Not a test file.
//
// Every stub is a one-line launcher around the same Node.js program, which records its argument list to
// `<state>/<name>.jsonl` (the shape of `Toolchain.calls`) and answers the few queries setup makes. The launcher is a
// `#!/bin/sh` file on POSIX and a `.cmd` on Windows.

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import type { Archive, Rig, RigFactory, TestServer } from "./launcher-rig.ts";
import { newWorld, type World } from "./org-rig.ts";
import {
  assertIsolatedEnvironment,
  FIXTURE_LOCATIONS,
  PIPX_AND_DATA_LOCATIONS,
} from "./real-account-guard.ts";

const STUB_PROGRAM = `const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const name = process.argv[2];
const state = process.argv[3];
const args = process.argv.slice(4);
fs.mkdirSync(state, { recursive: true });
fs.appendFileSync(path.join(state, name + ".jsonl"), JSON.stringify({ argv: args }) + "\\n");
if (name === "python") {
  const code = args[0] === "-c" ? String(args[1]) : "";
  if (code.includes("importlib.metadata")) console.log("3.12.0");
}
`;

export type StubName = "pipx" | "python" | "chroma" | "systemctl" | "launchctl";

/** Write the shared stub program once, and return where it is. */
function stubProgram(stateDir: string): string {
  const file = path.join(stateDir, "stub-program.js");
  fs.mkdirSync(stateDir, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, STUB_PROGRAM);
  return file;
}

/**
 * Write the executable `<file>` (`.cmd` suffix added on Windows) that runs the shared program as `label`, and return the
 * path written. `state` is where the program records its calls.
 */
export function writeStub(file: string, label: StubName, state: string): string {
  const program = stubProgram(state);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (process.platform === "win32") {
    const target = `${file}.cmd`;
    fs.writeFileSync(target, `@"${process.execPath}" "${program}" ${label} "${state}" %*\r\n`);
    return target;
  }
  fs.writeFileSync(
    file,
    `#!/bin/sh\nexec '${process.execPath}' '${program}' ${label} '${state}' "$@"\n`,
  );
  fs.chmodSync(file, 0o755);
  return file;
}

/** The argument lists that the stub `name` recorded in `state`, oldest first. */
export function stubCalls(state: string, name: StubName): string[][] {
  const file = path.join(state, `${name}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
}

/**
 * The launch of `node` in a hook or statusline command as `setup` writes it: the bare `node` behind the guarded prefix
 * on a cmd.exe-measured Windows surface, or `node "<path>"` quoted everywhere else (scripts/lib/hook-command.ts). As the
 * source of a RegExp, it matches either form, so one assertion serves both platforms.
 */
export const NODE_INVOCATION = "(?:set NoDefaultCurrentDirectoryInExePath=1&& )?node ";

/**
 * The script paths that end in `name` and that `command` launches, in order, in either form: quoted (`node "<path>"`)
 * or bare (`node <path>`, followed by a space, `&` or the end). On POSIX only the quoted form occurs, so the matches
 * there are the ones the quoted-only pattern found before.
 */
export function namedScripts(command: string, name: string): string[] {
  const escaped = name.replaceAll(".", "\\.");
  const quoted = new RegExp(`"([^"]*[\\\\/]${escaped})"`, "g");
  const bare = new RegExp(`node ([^\\s"&]*[\\\\/]${escaped})(?=[\\s&]|$)`, "g");
  return [...command.matchAll(quoted), ...command.matchAll(bare)].map(
    (match) => match[1] as string,
  );
}

/** A directory of stubs to put on the PATH after the toolchain's own: `pipx`, `systemctl` and `launchctl`. */
export function managerStubs(dir: string, state: string): void {
  for (const name of ["pipx", "systemctl", "launchctl"] as const) {
    writeStub(path.join(dir, name), name, state);
  }
}

/**
 * The pipx home that holds the MemPalace interpreter stub (`venvs/mempalace/bin/python`) and its sibling `chroma`, the
 * first candidate of the detector, so the interpreter is an absolute path. Returns the home to give as `PIPX_HOME`.
 */
export function pipxHomeWithInterpreter(root: string, state: string): string {
  const home = path.join(root, "pipx-home");
  const bin = path.join(
    home,
    "venvs",
    "mempalace",
    process.platform === "win32" ? "Scripts" : "bin",
  );
  const python = writeStub(path.join(bin, "python"), "python", state);
  // A `.cmd` cannot be the interpreter of a spawn without a shell: the callers of this rig skip win32.
  writeStub(path.join(bin, "chroma"), "chroma", state);
  void python;
  return home;
}

export interface Listener {
  readonly port: number;
  /** The requests received, as `<METHOD> <url>`. */
  readonly requests: string[];
  close(): Promise<void>;
}

async function listen(handler: http.RequestListener): Promise<Listener> {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A Chroma daemon stand-in: `GET /api/v2/heartbeat` answers 200. */
export function fakeChroma(): Promise<Listener> {
  return listen((req, res) => {
    res.writeHead(req.url === "/api/v2/heartbeat" ? 200 : 404);
    res.end("{}");
  });
}

/** An MCP endpoint that answers every POST (the authenticated `tools/list` probe) with 200. */
export function fakeMcpEndpoint(): Promise<Listener> {
  return listen((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
    });
  });
}

/** A loopback port where nothing listens. */
export async function deadPort(): Promise<number> {
  const listener = await listen(() => undefined);
  const { port } = listener;
  await listener.close();
  return port;
}

// ------------------------------------------------------- the environment of a child: nothing of the account

/**
 * The names that a child of a mode-B rig must not inherit: MEMPALACE_* (the MemPalace settings of the machine) and
 * CREWRIG_TEST_SERVICE_* (the service seams, which the launcher strips; a driver sets its own). Compared without case.
 */
const INHERITED_NAMES = /^(MEMPALACE_|CREWRIG_TEST_SERVICE_)/i;

/**
 * The overrides that put a child of `rig` off the account's data. A rig merges the developer's environment as the base
 * of every child (launcher-rig.ts, buildRigEnvironment), so without these a child inherits PIPX_HOME, XDG_DATA_HOME,
 * LOCALAPPDATA and the fixture locations, and setup then finds and runs the account's own MemPalace (steps-mcp-common.ts,
 * mempalace-python.ts). Every pipx and data location and the temporary directories are set under `rig.root`, the
 * fixture locations and the inherited names are removed (an `undefined` value removes the variable).
 */
export function isolatedRigEnv(rig: Rig): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  const tmp = path.join(rig.root, "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  for (const name of ["TMPDIR", "TEMP", "TMP"]) out[name] = tmp;
  for (const name of PIPX_AND_DATA_LOCATIONS) {
    const dir = path.join(rig.root, "locations", name.toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    out[name] = dir;
  }
  for (const name of FIXTURE_LOCATIONS) out[name] = undefined;
  for (const key of Object.keys(process.env)) if (INHERITED_NAMES.test(key)) out[key] = undefined;
  return out;
}

/**
 * The `env` option of one run of `rig`: `extra` applied over isolatedRigEnv. The environment the child will receive is
 * checked by assertIsolatedEnvironment BEFORE any spawn, so a run that would reach the account fails here.
 */
export function guardRunEnv(
  rig: Rig,
  extra: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const overrides = { ...isolatedRigEnv(rig), ...extra };
  assertIsolatedEnvironment(rig.env(overrides));
  return overrides;
}

/**
 * A world of the rig whose launcher runs (`world.run`, and so `world.setup`) are isolated by guardRunEnv: the PATH and
 * the release URL that the world gives, then the test's own `env`, are the child's environment.
 */
export async function isolatedWorld(
  rigs: RigFactory,
  servers: { start(): Promise<TestServer> },
  archive?: Archive,
): Promise<World> {
  const world = await newWorld(rigs, servers, archive);
  const run = world.run;
  world.run = (dir, command, args = [], options = {}) =>
    run(dir, command, args, { ...options, env: guardRunEnv(world.rig, world.env(options.env)) });
  return world;
}

// ------------------------------------------------------------------ the modules of the version root, run directly

/**
 * A driver that imports setup modules FROM THE EXTRACTED VERSION ROOT and runs one step with the real spawner of the
 * archive. It is written under the rig's temporary root (never read from the checkout). The setup launcher strips the
 * service-manager seams (spec 0315 delta-01 R12) and runs `launchctl` and `systemctl` by absolute path, so a launcher
 * run that reaches the Chroma supervisor would act on the account's real service manager; this driver is how the
 * supervisor and the HTTP ensure step are run, from the archive's own modules, against stub managers.
 *
 * The managers are redirected with `setExecutableOverride` (the test seam of scripts/lib/service/exec.ts, which comes
 * before every other rule of `executableFor`), not with the bin-dir variable: that variable falls back to the real
 * `launchctl` or `systemctl` when a stub file is missing, so the driver checks both stubs exist and refuses to run
 * otherwise. The stub directory is never on the PATH of the driver.
 *
 * Arguments: <versionRoot> <home> <step> <cli> <stubDir> ; the step prints one JSON line {rc, ok, lines, entries}.
 */
const DRIVER = `import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [root, home, step, cli, stubDir] = process.argv.slice(2);
const load = (rel) => import(pathToFileURL(path.join(root, ...rel.split("/"))).href);
const exec = await load("scripts/lib/service/exec.ts");
for (const tool of ["launchctl", "systemctl"]) {
  const stub = path.join(stubDir, process.platform === "win32" ? tool + ".cmd" : tool);
  if (!fs.existsSync(stub)) throw new Error("no stub " + stub + ": refusing to run the real " + tool);
  exec.setExecutableOverride(tool, stub);
}
const lines = [];
const io = { out: (l) => lines.push(l), err: (l) => lines.push("ERR " + l), errRaw: (t) => lines.push("ERR " + t) };
const ctx = { io, env: process.env, platform: process.platform, home, repoDir: root };
const { createSpawner } = await load("scripts/lib/setup/spawner.ts");
const spawn = createSpawner(ctx);
let result = {};
if (step === "chroma") {
  const { installChromaDaemon } = await load("scripts/lib/setup/chroma-install.ts");
  const r = await installChromaDaemon({ ctx, spawn, python: process.env.DRIVER_PYTHON });
  result = { ok: r.ok };
} else if (step === "ensure") {
  const { ensureMempalaceHttp } = await load("scripts/lib/setup/ensure-http.ts");
  result = { rc: await ensureMempalaceHttp({ ctx, cli, spawn }) };
} else if (step === "entries") {
  const stdio = await load("scripts/lib/setup/mempalace-stdio.ts");
  const env = { platform: process.platform, home, repoDir: root };
  result = {
    entries: {
      mempalace: stdio.mempalaceStdioEntry(cli, env, process.env.DRIVER_PYTHON),
      "sequential-thinking": stdio.sequentialThinkingEntry(cli, env),
    },
  };
}
console.log(JSON.stringify({ ...result, lines }));
`;

export function writeDriver(rigRoot: string): string {
  const file = path.join(rigRoot, "mode-b-driver.mjs");
  fs.writeFileSync(file, DRIVER);
  return file;
}
