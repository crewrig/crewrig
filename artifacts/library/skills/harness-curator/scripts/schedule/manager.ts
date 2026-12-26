// manager.ts — the bounded spawn of a service manager (launchctl, systemctl, schtasks), its
// executable lookup and the platform it acts on (spec 0258 requirement 15).
//
// A repetition of the primitives of the CrewRig service layer that the calendar job needs. The
// two copies must behave the same: a conformance test runs both on the same inputs. The seams
// CREWRIG_TEST_SERVICE_PLATFORM and CREWRIG_TEST_SERVICE_BIN_DIR are read here as they are there.
//
// No shell is involved: the program is an executable path and the arguments are an array. Every
// call has a timeout, captures stdout, stderr and the exit status, and never throws. Variables
// whose name suggests a secret are dropped from the child environment.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import path from "node:path";

export type ManagerTool = "launchctl" | "systemctl" | "schtasks";

/** How a call ended. `ok` is exit status 0; `nonzero` any other status. */
export type ExecKind = "ok" | "nonzero" | "timeout" | "absent" | "error";

export interface ExecResult {
  readonly kind: ExecKind;
  /** The exit status, or `null` when the program did not run to completion. */
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** The spawn error code (`ENOENT`, `ETIMEDOUT`, ...), when there was one. */
  readonly code?: string;
}

export interface RunOptions {
  /** Whole-call bound in milliseconds. Default 30 000. */
  readonly timeoutMs?: number;
  /** Cap on captured stdout and on captured stderr, in bytes. Default 1 MiB. */
  readonly maxBufferBytes?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_BUFFER_BYTES = 1024 * 1024;

type Env = Readonly<Record<string, string | undefined>>;
type FileProbe = (file: string) => boolean;

/**
 * The platform the job acts on: `process.platform`, except that on POSIX the seam
 * `CREWRIG_TEST_SERVICE_PLATFORM` (`darwin`, `linux` or `freebsd`) replaces it.
 */
export function servicePlatform(env: Env = process.env): NodeJS.Platform {
  if (process.platform === "win32") return process.platform;
  const fake = env["CREWRIG_TEST_SERVICE_PLATFORM"];
  return fake === "darwin" || fake === "linux" || fake === "freebsd" ? fake : process.platform;
}

const overrides = new Map<ManagerTool, string>();

/** Test-only seam: run `executable` instead of the tool named `tool`; `null` removes it. */
export function setExecutableOverride(tool: ManagerTool, executable: string | null): void {
  if (executable === null) overrides.delete(tool);
  else overrides.set(tool, executable);
}

/**
 * The executable that `tool` resolves to: the seam, else the test bin-dir stub, else the
 * operating system's own absolute location. A bare name is never returned on macOS or Windows.
 */
export function executableFor(
  tool: "launchctl" | "schtasks",
  platform?: NodeJS.Platform,
  env?: Env,
  exists?: FileProbe,
): string;
export function executableFor(
  tool: "systemctl",
  platform?: NodeJS.Platform,
  env?: Env,
  exists?: FileProbe,
): string | undefined;
export function executableFor(
  tool: ManagerTool,
  platform?: NodeJS.Platform,
  env?: Env,
  exists?: FileProbe,
): string | undefined;
export function executableFor(
  tool: ManagerTool,
  platform: NodeJS.Platform = servicePlatform(),
  env: Env = process.env,
  exists: FileProbe = existsSync,
): string | undefined {
  const seam = overrides.get(tool);
  if (seam !== undefined) return seam;
  const binDir = env["CREWRIG_TEST_SERVICE_BIN_DIR"];
  // Only an absolute directory is honoured: a relative one would run `./launchctl` from the cwd.
  if (process.platform !== "win32" && binDir !== undefined && path.isAbsolute(binDir)) {
    const stub = `${binDir.replace(/\/+$/, "")}/${tool}`;
    if (exists(stub)) return stub;
  }
  if (platform === "win32" && tool === "schtasks") {
    const root = env["SystemRoot"] ?? env["windir"] ?? "C:\\Windows";
    return `${root}\\System32\\schtasks.exe`;
  }
  if (platform === "darwin" && tool === "launchctl") return "/bin/launchctl";
  if (tool === "systemctl") return systemctlPath(platform, env, exists);
  return tool;
}

/** systemctl is a Linux program: its fixed locations first, then the absolute PATH entries. */
function systemctlPath(platform: NodeJS.Platform, env: Env, exists: FileProbe): string | undefined {
  if (platform !== "linux") return undefined;
  return (
    ["/usr/bin/systemctl", "/bin/systemctl"].find(exists) ??
    findOnPath("systemctl", env, { platform: "linux" })
  );
}

const SECRET_KEY_RE = /token|secret|password|bearer|api[_-]?key|credential/i;

/** The child environment: the given one (default: ours) without secret-looking keys. */
export function scrubbedEnv(env: Env = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !SECRET_KEY_RE.test(key)) out[key] = value;
  }
  return out;
}

function classify(status: number | null, code: string | undefined): ExecKind {
  if (code === "ETIMEDOUT") return "timeout";
  if (code === "ENOENT") return "absent";
  if (code !== undefined || status === null) return "error";
  return status === 0 ? "ok" : "nonzero";
}

function boundedMs(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

/** Run a service manager to completion, bounded. Never throws. */
export function runManager(
  tool: ManagerTool,
  args: readonly string[],
  options: RunOptions = {},
): ExecResult {
  const program = executableFor(tool);
  if (program === undefined) {
    return { kind: "absent", status: null, stdout: "", stderr: "", code: "ENOENT" };
  }
  const run = spawnSync(program, [...args], {
    shell: false,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: boundedMs(options.timeoutMs),
    killSignal: "SIGKILL",
    maxBuffer: options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES,
    windowsHide: true,
    env: scrubbedEnv(options.env),
  });
  const raw: unknown = run.error;
  const code =
    raw instanceof Error && "code" in raw && typeof raw.code === "string" ? raw.code : undefined;
  const stdout: unknown = run.stdout;
  const stderr: unknown = run.stderr;
  return {
    kind: classify(run.status, code),
    status: run.status,
    stdout: typeof stdout === "string" ? stdout : "",
    stderr: typeof stderr === "string" ? stderr : "",
    ...(code === undefined ? {} : { code }),
  };
}

function isExecutableFile(target: string): boolean {
  try {
    if (!statSync(target).isFile()) return false;
    accessSync(target, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * `command -v name`: the executable `name` resolves to on `env`'s PATH, always as an absolute
 * path. A relative PATH entry is skipped, and a relative `name` is refused.
 */
export function findOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  host: { readonly platform?: NodeJS.Platform } | undefined,
): string | undefined {
  const windows = (host?.platform ?? process.platform) === "win32";
  const p = windows ? path.win32 : path.posix;
  if (/[\\/]/.test(name)) return p.isAbsolute(name) && isExecutableFile(name) ? name : undefined;
  const pathKey = Object.keys(env).find((k) =>
    windows ? k.toLowerCase() === "path" : k === "PATH",
  );
  const rawPath = pathKey === undefined ? "" : envText(env, pathKey);
  const exts = windows
    ? ["", ...(envText(env, "PATHEXT") || ".EXE;.CMD").split(";").filter((e) => e !== "")]
    : [""];
  for (const dir of rawPath.split(windows ? ";" : ":")) {
    if (dir === "" || !p.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      if (isExecutableFile(full)) return full;
    }
  }
  return undefined;
}

function envText(env: NodeJS.ProcessEnv, key: string): string {
  const value: unknown = env[key];
  return typeof value === "string" ? value : "";
}
