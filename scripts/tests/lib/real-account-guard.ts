// real-account-guard.ts — the guard that keeps the family tests off the real account (owner-approved rule of ticket #2236).
//
// A test of a command that writes an assistant configuration, a token, a unit or a launcher must run with a HOME, a
// USERPROFILE and a temporary directory under a fresh directory of the system's temporary root, and with a PATH that
// holds no service manager: the service modules run the real `launchctl`, `systemctl` or `schtasks` by absolute path
// (`executableFor` of scripts/lib/service/exec.ts) and no PATH stub redirects them, so a PATH that even names one is a
// sign that a test could reach the account's own services. `assertIsolatedEnvironment` throws, which fails the test
// file, before any child process is spawned.
//
// Windows: the system directory (`<SystemRoot>\System32`) is on every PATH and holds `schtasks.exe`, which a child
// cannot run without. That one file is allowed there, and nowhere else: the tests run no mutating subcommand through
// the launcher (the modules run with overrides), so a schtasks of the system directory is the account's own and inert
// to them. Every other manager, in that directory or any other, is still refused.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The service-manager programs whose presence on a PATH entry makes the environment unsafe (any extension). */
const MANAGERS = /^(launchctl|systemctl|schtasks)(\.(exe|cmd|bat|com))?$/i;

/** The one manager the Windows system directory may hold: `schtasks.exe` (see the header). */
const SYSTEM_SCHTASKS = /^schtasks\.exe$/i;

/** The variables that name the account's home or a temporary directory. */
const LOCATIONS = ["HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP"] as const;

/** The checks' inputs; the defaults are this process's platform, its `SystemRoot` and the file system. */
export interface IsolationOptions {
  /** The platform whose PATH rules apply (default `process.platform`). */
  readonly platform?: NodeJS.Platform;
  /** The Windows system root whose `System32` may hold `schtasks.exe` (default: `SystemRoot` of this process). */
  readonly systemRoot?: string;
  /** The names in one PATH entry (default: its directory listing). A test passes a fixed listing. */
  readonly listDir?: (dir: string) => readonly string[];
}

function realOrResolved(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

function isUnder(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** The value of a variable whose name matches `name` in any case (Windows names are case-insensitive). */
function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

/** The names of a directory, or none when it cannot be read. */
function listNames(dir: string): readonly string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** A Windows directory in the form Windows compares: separators unified, no trailing separator, case folded. */
function windowsKey(dir: string): string {
  return path.win32
    .normalize(dir)
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

/** `<root>\System32`, or undefined when no root is known: the exemption then does not apply (fail closed). */
function systemDirectory(root: string | undefined): string | undefined {
  return root === undefined || root === "" ? undefined : path.win32.join(root, "System32");
}

/** Why `env` is not isolated, or an empty list. */
export function isolationProblems(
  env: NodeJS.ProcessEnv,
  options: IsolationOptions = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const windows = platform === "win32";
  const delimiter = windows ? path.win32.delimiter : path.posix.delimiter;
  const listDir = options.listDir ?? listNames;
  const systemDir = windows
    ? systemDirectory(options.systemRoot ?? envValue(process.env, "SystemRoot"))
    : undefined;
  const problems: string[] = [];
  const root = realOrResolved(os.tmpdir());
  for (const name of ["HOME", "USERPROFILE"] as const) {
    if (env[name] === undefined || env[name] === "") problems.push(`${name} is not set`);
  }
  for (const name of LOCATIONS) {
    const value = env[name];
    if (value === undefined || value === "") continue;
    if (!isUnder(realOrResolved(value), root)) {
      problems.push(`${name}=${value} is not under the temporary root ${root}`);
    }
  }
  const pathValue = envValue(env, "PATH") ?? "";
  const entries = pathValue.split(delimiter).filter((entry) => entry !== "");
  for (const entry of entries) {
    const inSystem = systemDir !== undefined && windowsKey(entry) === windowsKey(systemDir);
    for (const name of listDir(entry)) {
      if (!MANAGERS.test(name)) continue;
      if (inSystem && SYSTEM_SCHTASKS.test(name)) continue;
      problems.push(`PATH entry ${entry} holds ${name}`);
    }
  }
  return problems;
}

/**
 * Throw unless HOME, USERPROFILE and (when set) TMPDIR, TEMP and TMP resolve under the system's temporary directory and
 * no PATH entry holds a `launchctl`, `systemctl` or `schtasks` (but the `schtasks.exe` of the Windows system directory).
 * `env` defaults to this process's environment, which is the account's own and so throws on a developer machine: pass
 * the environment a child is about to receive.
 */
export function assertIsolatedEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  options: IsolationOptions = {},
): void {
  const problems = isolationProblems(env, options);
  if (problems.length > 0) {
    throw new Error(
      `REFUSING TO RUN: the environment is not isolated from the real account:\n  ${problems.join("\n  ")}`,
    );
  }
}
