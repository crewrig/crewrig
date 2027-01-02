// launcher-rig.ts — the rig of the organization launcher tests (plan of issue #2101, v2 step 4).
//
// Every launcher test runs the template file templates/org-repo/crewrig UNMODIFIED, as a black box
// (spec 0314 R13). The rig gives each test:
//   - a temporary root under fs.realpathSync(os.tmpdir()), outside the checkout, holding a HOME that
//     is also USERPROFILE, with GIT_CEILING_DIRECTORIES set to the root and every GIT_* variable
//     scrubbed, so no test reads or writes the account's home or the checkout's repository;
//   - a local HTTP server that counts requests (no test reaches any other host);
//   - a copy of the template with a pin of the test's choosing;
//   - archives: a tiny one with a scripted entry point, one built from the manifest of the framework
//     release (the files `init` needs), and hostile ones through hostile-tar.ts.
//
// The one dependency on the launcher's cache layout is DIGEST_MARKER, the file that records the digest an
// entry was verified against; tests use it only to forge a "same version, other digest" entry.

// test-select: reads templates/org-repo/**, templates/org-ci/**, scripts/lib/**, scripts/*.ts, hooks/**, artifacts/core/**, config/**, model-mappings/**, schemas/**, tests/e2e/**, .github/skills/**, .claude/skills/**, .agents/skills/**, .gemini/**, crewrig.entry.json

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import { writeFrameworkArchive } from "../../lib/framework-release/archive.ts";
import {
  buildComponentIndex,
  COMPONENT_INDEX_PATH,
} from "../../lib/framework-release/component-index.ts";
import { EXTENSIONS_DIR, stageExtensions } from "../../lib/framework-release/extensions.ts";
import {
  MANIFEST_FILE,
  parseManifest,
  parseManifestEntries,
  resolveManifest,
  type ManifestEntry,
  type ShippedFile,
} from "../../lib/framework-release/manifest.ts";
import { isTransientReplaceError, stageVendored } from "../../lib/framework-release/vendor.ts";
import { REMOVE_OPTIONS } from "./build-fixture-tree.ts";
import { buildTar, file, writeTgz } from "./hostile-tar.ts";
import { DEFAULT_DAEMON_PORTS, drawPortOutside, PORT_DRAWS } from "./production-ports.ts";
import { assertIsolatedHome } from "./real-account-guard.ts";

export const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
export const TEMPLATE_DIR = path.join(REPO, "templates", "org-repo");
export const LAUNCHER_SOURCE = path.join(TEMPLATE_DIR, "crewrig");
export const ENTRY_POINT = path.join(REPO, "scripts", "crewrig-cli.ts");
export const NO_TYPELESS_WARNING = "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON";
/** `node` arguments that load the fast-clock preload (30 s becomes 150 ms, 300 s becomes 1.5 s). */
export const FAST_CLOCK_ARGS: readonly string[] = [
  NO_TYPELESS_WARNING,
  "--import",
  pathToFileURL(path.join(import.meta.dirname, "fast-clock.ts")).href,
];
/** The file in a cache entry that records the digest the entry was verified against. */
export const DIGEST_MARKER = ".crewrig-digest";

export function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * The entries of an archive of the rig: those of manifest.txt, minus any `dist/` entry the build has not produced in this
 * checkout, plus the component index, which the rig writes itself (`releaseFiles`).
 */
export function testManifestEntries(): string[] {
  return [...testManifestRecords().map((entry) => entry.archive), COMPONENT_INDEX_PATH];
}

/**
 * The manifest records (archive path and source) of the checkout, without the absent dist/ entries and without the
 * component index. The index is a per-release file (spec 0331 R6): `build-main` writes it, a checkout may or may not hold
 * a stale one under its git-ignored `dist/`, so no test reads that one.
 */
export function testManifestRecords(): ManifestEntry[] {
  return parseManifestEntries(fs.readFileSync(MANIFEST_FILE, "utf8")).filter(
    (entry) =>
      entry.source !== COMPONENT_INDEX_PATH &&
      !(entry.source.startsWith("dist/") && !fs.existsSync(path.join(REPO, entry.source))),
  );
}

/** The components of the checkout's own `core` and `library` sources, read once per process. */
const INDEXED = (await buildComponentIndex(REPO, "0.0.0")).components;

/** The component index that the release of `version` would carry, in the form `writeComponentIndex` writes. */
export function componentIndexText(version: string): string {
  return `${JSON.stringify({ schema: 1, version, components: INDEXED }, null, 2)}\n`;
}

/** The files of an archive of `version`: the manifest's and the component index, which is written under `dir`. */
export function releaseFiles(version: string, dir: string): ShippedFile[] {
  const index = path.join(dir, `framework-components-${version}.json`);
  fs.writeFileSync(index, componentIndexText(version));
  return [
    ...resolveManifest(REPO, testManifestRecords()),
    { path: COMPONENT_INDEX_PATH, mode: 0o644, abs: index },
  ].sort((x, y) => (x.path < y.path ? -1 : 1));
}

/** Copy the files of an archive of `version` into `root`, the layout the launcher extracts, without the archive. */
export function writeVersionRoot(root: string, version: string): void {
  ensureBuiltTier();
  stageVendored(REPO);
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-index-"));
  try {
    for (const file of releaseFiles(version, scratch)) {
      const target = path.join(root, ...file.path.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(file.abs, target);
      fs.chmodSync(target, file.mode);
    }
  } finally {
    fs.rmSync(scratch, REMOVE_OPTIONS);
  }
}

/** The built library tier of this checkout (git-ignored `dist/library`), which every archive builder needs first. */
export function ensureBuiltTier(): void {
  ensureTierAt(REPO, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-build-home-"));
    try {
      const env = { ...process.env };
      setEnvVariable(env, "HOME", home);
      setEnvVariable(env, "USERPROFILE", home);
      assertIsolatedHome(env);
      const run = spawnSync(
        process.execPath,
        [
          NO_TYPELESS_WARNING,
          path.join(REPO, "scripts", "build-components.ts"),
          "--tier",
          "library",
        ],
        { cwd: REPO, encoding: "utf8", env },
      );
      if (run.status !== 0)
        throw new Error(`build-components.ts failed: ${run.stdout}${run.stderr}`);
    } finally {
      fs.rmSync(home, REMOVE_OPTIONS);
    }
  });
}

/** The marker of the library tier: the id of the test run whose build produced it. Git-ignored, outside `dist/library`. */
export const TIER_MARKER = "dist/library-tier.run";

/**
 * The id of the test run of this process: the runner's pid for a file that `node --test` runs, else the process's own pid.
 * A later run whose runner gets the same pid would accept the tier of the earlier run (local checkouts only: a CI job starts
 * without a dist/).
 */
export function testRunId(): number {
  return process.env.NODE_TEST_CONTEXT !== undefined ? process.ppid : process.pid;
}

/**
 * Makes `root` hold the library tier that `build` builds for the run `runId` (default: testRunId()): complete when the marker
 * names `runId` and `dist/library/.claude` exists. An incomplete tier is built under the run's lock, created exclusively. A
 * process that finds the lock held polls until the tier is complete or the lock is free, and fails past `waitMs`.
 */
export function ensureTierAt(
  root: string,
  build: () => void,
  runId = testRunId(),
  waitMs = 60_000,
): void {
  const marker = path.join(root, TIER_MARKER);
  // Named after the run: a lock that a killed run left behind never blocks a later run.
  const lock = path.join(root, "dist", `library-tier.${runId}.lock`);
  const complete = (): boolean => {
    try {
      return (
        fs.readFileSync(marker, "utf8") === String(runId) &&
        fs.existsSync(path.join(root, "dist", "library", ".claude"))
      );
    } catch {
      return false; // no marker, or one that Windows refuses to read while a peer replaces it
    }
  };
  const deadline = Date.now() + waitMs;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  while (!complete()) {
    if (createExclusive(lock)) {
      try {
        if (!complete()) {
          fs.rmSync(marker, { force: true });
          build();
          fs.writeFileSync(marker, String(runId));
        }
      } finally {
        fs.rmSync(lock, { force: true });
      }
      return;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `the library tier was not built within ${waitMs} ms while ${lock} was held; ` +
          "if no build is running, delete that file and run the suite again",
      );
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}

/** Creates `file` exclusively: false when it exists, or while Windows refuses the name for a pending deletion. */
function createExclusive(file: string): boolean {
  try {
    fs.closeSync(fs.openSync(file, "wx"));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST" || isTransientReplaceError(error))
      return false;
    throw error;
  }
}

// ---------------------------------------------------------------- temporary roots and environment

export interface Rig {
  /** The temporary root, a real path outside the checkout. */
  readonly root: string;
  /** HOME and USERPROFILE of every child process. */
  readonly home: string;
  /** `<home>/.crewrig/versions`, where the launcher caches versions. */
  readonly versions: string;
  /** A fresh empty directory under the root. */
  newDir(name: string): string;
  /** The scrubbed environment of a child process; an `undefined` value in `extra` removes the variable. */
  env(extra?: Record<string, string | undefined>): NodeJS.ProcessEnv;
  dispose(): void;
}

const SCRUBBED =
  /^(git_|crewrig_release_base_url$|crewrig_gitlab_hosts$|node_options$|node_use_env_proxy$|(https?|all|no)_proxy$)/i;

/**
 * Set `key` in `env` (remove it when `value` is undefined). On Windows a name is case-insensitive but a plain object is not:
 * `process.env` copied into one keeps `Path`, and setting `PATH` beside it leaves a child environment with two spellings of
 * one variable, of which Windows reads either. So on `win32` every other spelling goes first. `platform` is a parameter so
 * a test can exercise the Windows rule anywhere.
 */
export function setEnvVariable(
  env: NodeJS.ProcessEnv,
  key: string,
  value: string | undefined,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === "win32") {
    for (const existing of Object.keys(env)) {
      if (existing !== key && existing.toUpperCase() === key.toUpperCase()) delete env[existing];
    }
  }
  if (value === undefined) delete env[key];
  else env[key] = value;
}

/**
 * The scrubbed environment of a child of a rig: a copy of `base` without the names of SCRUBBED, the rig's HOME,
 * USERPROFILE and git variables, then `extra` (an undefined value removes the variable). Every assignment goes through
 * setEnvVariable, so on Windows a variable that `base` holds as `Path` or `Temp` and that the rig or a test sets as `PATH`
 * or `TEMP` ends as one key, the one that was set.
 */
export function buildRigEnvironment(
  base: NodeJS.ProcessEnv,
  rig: { home: string; root: string },
  extra: Record<string, string | undefined> = {},
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (!SCRUBBED.test(key)) env[key] = value;
  }
  setEnvVariable(env, "HOME", rig.home, platform);
  setEnvVariable(env, "USERPROFILE", rig.home, platform);
  setEnvVariable(env, "GIT_CEILING_DIRECTORIES", rig.root, platform);
  setEnvVariable(env, "GIT_CONFIG_NOSYSTEM", "1", platform);
  for (const [key, value] of Object.entries(extra)) setEnvVariable(env, key, value, platform);
  return env;
}

function makeRig(): Rig {
  // The native real path: on Windows it spells the long user name, where the JavaScript one may keep the 8.3 short name
  // (`RUNNER~1`), so every path of a test derives from the same spelling that the guard of the real account resolves to.
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "crewrig-launcher-")),
  );
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  let counter = 0;
  return {
    root,
    home,
    versions: path.join(home, ".crewrig", "versions"),
    newDir(name) {
      counter += 1;
      const dir = path.join(root, `${name}-${counter}`);
      fs.mkdirSync(dir);
      return dir;
    },
    env(extra = {}) {
      return buildRigEnvironment(process.env, { home, root }, extra);
    },
    dispose() {
      fs.rmSync(root, REMOVE_OPTIONS);
    },
  };
}

/** Rigs are removed after the test file; call this once at the top level of a test file. */
export function trackRigs(): { make(): Rig } {
  const rigs: Rig[] = [];
  after(() => {
    for (const rig of rigs) rig.dispose();
  });
  return {
    make() {
      const rig = makeRig();
      rigs.push(rig);
      return rig;
    },
  };
}

// ---------------------------------------------------------------------------- local HTTP server

export type Handler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  server: TestServer,
) => void;

export interface TestServer {
  readonly port: number;
  /** `http://127.0.0.1:<port>` */
  readonly origin: string;
  /** Every request, in arrival order, as `<METHOD> <url>`. */
  readonly requests: string[];
  /** `performance.now()` at the arrival of each request, parallel to `requests`. */
  readonly arrivals: number[];
  /** Answer a path (exact string) or a pattern (matched against the path without its query). */
  route(match: string | RegExp, handler: Handler): void;
  close(): Promise<void>;
}

export async function startServer(): Promise<TestServer> {
  const routes: Array<{ match: string | RegExp; handler: Handler }> = [];
  const requests: string[] = [];
  const arrivals: number[] = [];
  const sockets = new Set<Socket>();
  let self: TestServer | undefined;
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    arrivals.push(performance.now());
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";
    const hit = routes.find((r) =>
      typeof r.match === "string" ? r.match === pathname : r.match.test(pathname),
    );
    if (hit === undefined || self === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    hit.handler(req, res, self);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  self = {
    port,
    origin: `http://127.0.0.1:${port}`,
    requests,
    arrivals,
    route(match, handler) {
      routes.push({ match, handler });
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      });
    },
  };
  return self;
}

/** Start servers and close them after the test file; call at the top level of a test file. */
export function trackServers(): { start(): Promise<TestServer> } {
  const servers: TestServer[] = [];
  after(async () => {
    for (const server of servers) await server.close();
  });
  return {
    async start() {
      const server = await startServer();
      servers.push(server);
      return server;
    },
  };
}

/** Draws `closedPort` spends on refused ports before it gives up (production-ports.ts `PORT_DRAWS`). */
export const CLOSED_PORT_DRAWS = PORT_DRAWS;

/**
 * A port on 127.0.0.1 where nothing listens (a connection is refused at once). An OS-assigned port
 * that is one of the account's own daemon ports (`DEFAULT_DAEMON_PORTS`) is redrawn: runtime-rig
 * refuses a run that names one. `draw` is the test seam for the OS draw.
 */
export async function closedPort(
  draw: () => Promise<number> = async () => {
    const server = await startServer();
    const { port } = server;
    await server.close();
    return port;
  },
  refused: readonly string[] = DEFAULT_DAEMON_PORTS,
): Promise<number> {
  return drawPortOutside(draw, refused);
}

/** The path the launcher requests for a version (spec 0288 R6, spec 0314 R8). */
export function assetPath(version: string): string {
  return `/crewrig-v${version}/crewrig-${version}.tgz`;
}

export const serveBytes =
  (bytes: Buffer, headers: Record<string, string> = {}): Handler =>
  (_req, res) => {
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      ...headers,
    });
    res.end(bytes);
  };

export function serveArchive(
  server: TestServer,
  archive: Archive,
  headers?: Record<string, string>,
): void {
  server.route(assetPath(archive.version), serveBytes(fs.readFileSync(archive.file), headers));
}

export const redirectTo =
  (location: string, status = 302): Handler =>
  (_req, res) => {
    res.writeHead(status, { location });
    res.end();
  };

/** Headers and one byte of a longer body, then nothing: only the inactivity timer can end this. */
export const stall: Handler = (_req, res) => {
  res.writeHead(200, { "content-length": "100" });
  res.write("x");
};

/** One byte every `every` ms for as long as the client stays: only the total deadline can end this. */
export const drip =
  (every: number): Handler =>
  (_req, res) => {
    res.writeHead(200);
    const timer = setInterval(() => res.write("y"), every);
    res.on("close", () => clearInterval(timer));
  };

// ------------------------------------------------------------------------------------ archives

export interface Archive {
  /** The `.tgz` file. */
  file: string;
  version: string;
  sha256: string;
}

/**
 * The entry point of the tiny archive: it prints what it was given, and `ENTRY_MODE` scripts its end:
 * `exit:<n>`, `signal:<name>` or `stdin` (echo standard input). Plain CommonJS, so it runs from any
 * extraction directory.
 */
export const ENTRY_SOURCE = `const mode = process.env.ENTRY_MODE ?? "";
if (mode.startsWith("exit:")) process.exit(Number(mode.slice(5)));
if (mode.startsWith("signal:")) {
  process.kill(process.pid, mode.slice(7));
  setTimeout(() => process.exit(0), 5000);
} else if (mode === "stdin") {
  process.stdin.on("data", (chunk) => process.stdout.write(chunk));
} else {
  console.log(
    JSON.stringify({
      entry: "tiny",
      args: process.argv.slice(2),
      cwd: process.cwd(),
      execPath: process.execPath,
      marker: process.env.FORWARD_MARKER ?? null,
    }),
  );
}
`;

/** What the tiny entry point prints in its default mode. */
export interface EntryReport {
  entry: string;
  args: string[];
  cwd: string;
  execPath: string;
  marker: string | null;
}

export function parseEntryReport(stdout: string): EntryReport {
  return JSON.parse(stdout) as EntryReport;
}

export const TINY_DESCRIPTOR = `${JSON.stringify({ entry: "scripts/entry.js", note: "ignored" })}\n`;

/** A valid archive with a descriptor and a scripted entry point; `extra` adds entries after them. */
export function tinyArchive(
  dir: string,
  version: string,
  options: {
    entrySource?: string;
    extra?: Parameters<typeof buildTar>[0];
  } = {},
): Archive {
  const tar = buildTar([
    file("crewrig.entry.json", TINY_DESCRIPTOR),
    file("scripts/entry.js", options.entrySource ?? ENTRY_SOURCE),
    ...(options.extra ?? []),
  ]);
  const target = path.join(dir, `crewrig-${version}-${sha256(String(Math.random()))}.tgz`);
  return { file: target, version, sha256: writeTgz(target, tar) };
}

/** The archive of any tar stream (hostile ones included). */
export function archiveOf(dir: string, version: string, tar: Buffer): Archive {
  const target = path.join(dir, `crewrig-${version}-${sha256(tar)}.tgz`);
  return { file: target, version, sha256: writeTgz(target, tar) };
}

let cachedArchiveDir: string | undefined;
let cachedArchive: Archive | undefined;

/**
 * The archive of the files of manifest.txt (`testManifestEntries()`), built once per process with the
 * producer of the release. Its version label is free: the launcher never reads a version from it.
 */
export function manifestArchive(version = "1.0.0-test.1"): Archive {
  if (cachedArchive !== undefined && cachedArchive.version === version) return cachedArchive;
  ensureBuiltTier();
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-archive-")),
  );
  cachedArchiveDir = dir;
  process.once("exit", () => {
    fs.rmSync(dir, REMOVE_OPTIONS);
  });
  const target = path.join(dir, `crewrig-${version}.tgz`);
  stageVendored(REPO);
  const files = releaseFiles(version, dir);
  cachedArchive = {
    file: target,
    version,
    sha256: writeFrameworkArchive(files, target),
  };
  return cachedArchive;
}

let stagedExtensions: Promise<string> | undefined;

/** The staged `dist/extensions` of the checkout's sources, built once per process in its own temporary root. */
function stagedExtensionsRoot(): Promise<string> {
  stagedExtensions ??= (async () => {
    // Never the checkout's dist/: a concurrent suite that stages it on Windows races with this one (EPERM).
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-extensions-")),
    );
    process.once("exit", () => {
      fs.rmSync(root, REMOVE_OPTIONS);
    });
    await stageExtensions(REPO, path.join(root, EXTENSIONS_DIR));
    return root;
  })();
  return stagedExtensions;
}

export interface ExtensionArchiveOptions {
  /** Version label (default `1.0.0-test.2`). */
  version?: string;
  /** True: the archive holds no `dist/extensions` at all, whatever the checkout's dist/ holds. */
  withoutExtensions?: boolean;
  /** Archive path to new bytes: that staged file is replaced (an altered tree). */
  replace?: Readonly<Record<string, string>>;
}

const extensionArchives = new Map<string, Archive>();

/**
 * The archive of the files of manifest.txt plus the extension trees of `dist/extensions`, staged by the producer of the
 * release into a temporary root (never the checkout's dist/). The descriptors and the vendored js-yaml that the
 * install flow needs are manifest entries already. Built once per process and option set.
 */
export async function extensionArchive(options: ExtensionArchiveOptions = {}): Promise<Archive> {
  const version = options.version ?? "1.0.0-test.2";
  const key = JSON.stringify([version, options.withoutExtensions ?? false, options.replace ?? {}]);
  const known = extensionArchives.get(key);
  if (known !== undefined) return known;
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-ext-archive-")),
  );
  process.once("exit", () => {
    fs.rmSync(dir, REMOVE_OPTIONS);
  });
  ensureBuiltTier();
  stageVendored(REPO);
  const files: ShippedFile[] = releaseFiles(version, dir).filter(
    (f) => f.path !== EXTENSIONS_DIR && !f.path.startsWith(`${EXTENSIONS_DIR}/`),
  );
  if (options.withoutExtensions !== true) {
    const root = await stagedExtensionsRoot();
    const walk = (rel: string): void => {
      for (const entry of fs.readdirSync(path.join(root, rel), {
        withFileTypes: true,
      })) {
        const child = `${rel}/${entry.name}`;
        if (entry.isDirectory()) walk(child);
        else files.push({ path: child, abs: path.join(root, child), mode: 0o644 });
      }
    };
    walk(EXTENSIONS_DIR);
  }
  for (const [rel, content] of Object.entries(options.replace ?? {})) {
    const at = files.findIndex((f) => f.path === rel);
    if (at < 0) throw new Error(`extensionArchive: no staged file ${rel} to replace`);
    const abs = path.join(dir, `replacement-${at}`);
    fs.writeFileSync(abs, content);
    files[at] = { path: rel, abs, mode: 0o644 };
  }
  files.sort((x, y) => (x.path < y.path ? -1 : 1));
  const target = path.join(dir, `crewrig-${version}.tgz`);
  const archive = {
    file: target,
    version,
    sha256: writeFrameworkArchive(files, target),
  };
  extensionArchives.set(key, archive);
  return archive;
}

/** Where `manifestArchive` keeps its file (for tests that build variants beside it). */
export function cachedArchiveDirectory(): string {
  manifestArchive();
  if (cachedArchiveDir === undefined) throw new Error("manifest archive directory is unset");
  return cachedArchiveDir;
}

// ------------------------------------------------------------------------------ template copy

export type PinInput = Record<string, unknown> | string | null;

/** The pin of an archive, in the form the template holds it. */
export function pinOf(
  archive: Archive,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { version: archive.version, sha256: archive.sha256, ...extra };
}

/**
 * A copy of templates/org-repo in a fresh directory: the launcher byte for byte with its executable
 * mode, the README, and the pin the test chooses (`null` leaves the pin file out; a string is written
 * as is, so a malformed pin can be tested). `extraFiles` adds files beside them.
 */
export function copyTemplate(
  rig: Rig,
  pin: PinInput,
  extraFiles: Record<string, string> = {},
): string {
  const dir = rig.newDir("org");
  fs.copyFileSync(LAUNCHER_SOURCE, path.join(dir, "crewrig"));
  fs.chmodSync(path.join(dir, "crewrig"), 0o755);
  fs.copyFileSync(path.join(TEMPLATE_DIR, "README.md"), path.join(dir, "README.md"));
  if (pin !== null) {
    const text = typeof pin === "string" ? pin : `${JSON.stringify(pin, null, 2)}\n`;
    fs.writeFileSync(path.join(dir, "crewrig.pin.json"), text);
  }
  for (const [name, content] of Object.entries(extraFiles)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

// ----------------------------------------------------------------------------- running a child

export interface RunOptions {
  /** Defaults to the directory of the template copy for `runLauncher`. */
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Options placed before the script: `--import ...`, `--disable-warning=...`. */
  nodeArgs?: readonly string[];
  stdin?: string;
  /** Test-side guard that kills a hung child (default 60 s). */
  timeoutMs?: number;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  /** stdout then stderr. */
  out: string;
  /** Wall-clock milliseconds from spawn to exit. */
  ms: number;
}

/** Run `node <script> <args>` with the rig's environment; never rejects on a non-zero exit. */
export function runNode(
  rig: Rig,
  script: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const env = rig.env(options.env);
    assertIsolatedHome(env);
    const child = spawn(process.execPath, [...(options.nodeArgs ?? []), script, ...args], {
      cwd: options.cwd ?? path.dirname(script),
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`child still running after ${options.timeoutMs ?? 60_000} ms: ${script}`));
    }, options.timeoutMs ?? 60_000);
    child.on("error", (error) => {
      clearTimeout(guard);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(guard);
      resolve({
        code,
        signal,
        stdout,
        stderr,
        out: stdout + stderr,
        ms: performance.now() - started,
      });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.stdin ?? "");
  });
}

/** Run `node <dir>/crewrig <args>`: the launcher of a template copy. */
export function runLauncher(
  rig: Rig,
  dir: string,
  args: readonly string[] = [],
  options: RunOptions = {},
): Promise<RunResult> {
  return runNode(rig, path.join(dir, "crewrig"), args, {
    cwd: dir,
    ...options,
  });
}

// ----------------------------------------------------------------------------- tree inspection

/** Every path under `root` in byte order, directories with a trailing `/`, links with a trailing `@`. */
export function treeList(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    const names = fs
      .readdirSync(path.join(root, rel))
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    for (const name of names) {
      const child = rel === "" ? name : `${rel}/${name}`;
      const stat = fs.lstatSync(path.join(root, child));
      if (stat.isSymbolicLink()) out.push(`${child}@`);
      else if (stat.isDirectory()) {
        out.push(`${child}/`);
        walk(child);
      } else out.push(child);
    }
  };
  walk("");
  return out;
}

/** The listing of `root` with the SHA-256 of every file: equal snapshots mean nothing changed. */
export function snapshot(root: string): string[] {
  return treeList(root).map((entry) => {
    if (entry.endsWith("/") || entry.endsWith("@")) return entry;
    return `${entry}\t${sha256(fs.readFileSync(path.join(root, entry)))}`;
  });
}

/** Files that stand for the rest of `~/.crewrig/`, which the launcher must never touch (0288 R7). */
export function seedOtherCrewrigState(rig: Rig): void {
  fs.mkdirSync(path.join(rig.home, ".crewrig", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(rig.home, ".crewrig", "hooks", "x"), "hook\n");
  fs.writeFileSync(path.join(rig.home, ".crewrig", "validation.conf"), "validation\n");
}

/** The snapshot of the home without `.crewrig/versions`. */
export function homeOutsideVersions(rig: Rig): string[] {
  return snapshot(rig.home).filter(
    (line) => line !== ".crewrig/versions/" && !line.startsWith(".crewrig/versions/"),
  );
}

/** The entries of `versions/` (cache entries, staging and aside directories alike). */
export function versionEntries(rig: Rig): string[] {
  try {
    return fs.readdirSync(rig.versions).sort();
  } catch {
    return [];
  }
}

// -------------------------------------------------------------------------------- primed caches

/**
 * Run the launcher once against a throwaway server that serves `archive`, so that the returned
 * `~/.crewrig` directory holds a complete entry the launcher itself wrote. Clone it with `cloneCache`.
 */
export async function primeCache(rigs: { make(): Rig }, archive: Archive): Promise<string> {
  const rig = rigs.make();
  const server = await startServer();
  try {
    serveArchive(server, archive);
    const dir = copyTemplate(rig, pinOf(archive));
    const run = await runLauncher(rig, dir, ["prime"], {
      env: { CREWRIG_RELEASE_BASE_URL: server.origin },
    });
    if (run.code !== 0) throw new Error(`priming the cache failed (${run.code}): ${run.out}`);
  } finally {
    await server.close();
  }
  return path.join(rig.home, ".crewrig");
}

/** Copy a primed `~/.crewrig` into the home of `rig`. */
export function cloneCache(primed: string, rig: Rig): void {
  fs.cpSync(primed, path.join(rig.home, ".crewrig"), { recursive: true });
}
