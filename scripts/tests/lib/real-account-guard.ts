// real-account-guard.ts — the guard that keeps the family tests off the real account (owner-approved rule of ticket #2236).
//
// A test of a command that writes an assistant configuration, a token, a unit or a launcher must run with a HOME, a
// USERPROFILE and a temporary directory under a fresh directory of the system's temporary root, and with a PATH that
// holds no service manager.
//
// AN ISOLATED HOME DOES NOT ISOLATE THE SERVICE MANAGER. The service modules run the real `launchctl`, `systemctl` or
// `schtasks` by absolute path (`executableFor` of scripts/lib/service/exec.ts), no PATH stub redirects them, and the
// family strips the one seam that would (`CREWRIG_TEST_SERVICE_BIN_DIR`). So `node crewrig mempalace stop`,
// `uninstall-daemon`, `switch-http` or `rotate-token` run through the launcher in a temporary HOME would still act on the
// account's real daemon. The launcher runner of runtime-rig.ts therefore refuses those subcommands before it spawns
// anything (`assertLauncherRunIsSafe`); they are tested at module level with the manager stubs installed through
// `setExecutableOverride`. This guard covers the rest: the environment a child receives.
//
// On Windows the system directory (`%SystemRoot%\\System32`) holds `schtasks.exe` and is on every PATH: that one file of
// that one directory is the only service manager a PATH entry may hold (the family runs it by absolute path anyway, and the
// launcher runner refuses the mutating subcommands); `launchctl`, `systemctl` or any other `schtasks` fails the guard.
//
// `assertIsolatedEnvironment` throws, which fails the test file, before any child process is spawned. It rejects a HOME or
// USERPROFILE that is the real home of the account (compared by real path, from `os.userInfo().homedir`, which only
// names a path), and a temporary root that is the file system root or an ancestor of the real home: the temporary root
// comes from the process's TMPDIR, so a hostile or mistaken TMPDIR could otherwise make the account's own home "temporary".

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The service-manager programs whose presence on a PATH entry makes the environment unsafe (any extension). */
const MANAGERS = /^(launchctl|systemctl|schtasks)(\.(exe|cmd|bat|com))?$/i;

/** The one manager the Windows system directory may hold: `schtasks.exe` (see the header). */
const SYSTEM_SCHTASKS = /^schtasks\.exe$/i;

/**
 * The variables that decide where pipx keeps its virtual environments and where a tool looks for per-user data. The
 * detection probe of `mempalace doctor` and `status` spawns `<pipx home>/venvs/mempalace/bin/python -c "import
 * mempalace.mcp_server"` (scripts/lib/mempalace-python.ts): `PIPX_HOME`, else `LOCALAPPDATA` (Windows) or `XDG_DATA_HOME`
 * (Linux), so a child that inherits the account's values would RUN THE ACCOUNT'S OWN pipx interpreter. A test sets each of
 * them under its temporary root (`isolatedLocationEnv` of runtime-rig.ts), and this guard refuses any other value.
 */
export const PIPX_AND_DATA_LOCATIONS = [
  "PIPX_HOME",
  "PIPX_BIN_DIR",
  "XDG_DATA_HOME",
  "XDG_CONFIG_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "LOCALAPPDATA",
  "APPDATA",
] as const;

/**
 * The variables that name a file or a directory that the history and machine commands read or run: the interpreter of the
 * prune, the palace, the shell that doctor-shell executes (`$SHELL -ic`) and the transcript source overrides. When set they
 * must resolve under the temporary root, or they would point a child at the account's own files.
 */
export const FIXTURE_LOCATIONS = [
  "MEMPALACE_PYTHON",
  "MEMPALACE_PALACE_PATH",
  "SHELL",
  "CLAUDE_PROJECTS_DIR",
  "GEMINI_TMP_DIR",
  "COPILOT_SESSIONS_DIR",
  "ANTIGRAVITY_HISTORY_FILE",
  // The usage root: records, the journal and the declarations live there; the default is `~/.crewrig/usage` of the account.
  "CREWRIG_USAGE_ROOT",
] as const;

/** The variables that name the account's home, a temporary directory, a fixture, or where pipx and the tools keep data. */
const LOCATIONS = [
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TEMP",
  "TMP",
  ...PIPX_AND_DATA_LOCATIONS,
  ...FIXTURE_LOCATIONS,
] as const;

/** The checks' inputs; the defaults are this process's platform, its `SystemRoot` and the file system. */
export interface IsolationOptions {
  /** The platform whose PATH rules apply (default `process.platform`). */
  readonly platform?: NodeJS.Platform;
  /** The Windows system root whose `System32` may hold `schtasks.exe` (default: `SystemRoot` of this process). */
  readonly systemRoot?: string;
  /** The names in one PATH entry (default: its directory listing). A test passes a fixed listing. */
  readonly listDir?: (dir: string) => readonly string[];
  /** The temporary root (default: `os.tmpdir()`, which comes from the process's TMPDIR). */
  readonly tmpRoot?: string;
  /** The real home of the account (default: `os.userInfo().homedir`, a path that is only named, never read). */
  readonly realHome?: string;
  /**
   * The real path of an EXISTING path, throwing for one that does not exist (default: `fs.realpathSync.native`). A test
   * injects a function that maps one spelling to another (a Windows 8.3 short name to the long one), so the rule that
   * a path is judged through its nearest existing ancestor is exercised on any platform.
   */
  readonly realpath?: (target: string) => string;
}

/** The real home of the account that runs the test, as a real path. */
function accountHome(): string {
  try {
    return realOrResolved(os.userInfo().homedir);
  } catch {
    return realOrResolved(os.homedir());
  }
}

const MAX_LINKS = 40;

/**
 * The real location of `target`, also when it does not exist yet: the real path of its NEAREST EXISTING ANCESTOR with the
 * missing tail appended; a dangling symbolic link is followed to where it points. Judging only an existing path by its
 * real path is not enough: on Windows the temporary root can be spelled with an 8.3 short name (`RUNNER~1`) by one
 * function and with the long name (`runneradmin`) by another, and a file that is not created yet (`...\\missing`) keeps
 * the short spelling unless the ancestor that exists is resolved. Both sides of every containment test go through this.
 */
export function realOrResolved(
  target: string,
  realpath: (target: string) => string = fs.realpathSync.native,
  depth = 0,
): string {
  const absolute = path.resolve(target);
  try {
    return realpath(absolute);
  } catch {
    // not an existing path: resolved through its link, else through its parent, below
  }
  if (depth < MAX_LINKS) {
    try {
      if (fs.lstatSync(absolute).isSymbolicLink()) {
        return realOrResolved(
          path.resolve(path.dirname(absolute), fs.readlinkSync(absolute)),
          realpath,
          depth + 1,
        );
      }
    } catch {
      // nothing there: climb
    }
  }
  const parent = path.dirname(absolute);
  if (parent === absolute) return absolute;
  return path.join(realOrResolved(parent, realpath, depth), path.basename(absolute));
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
  const resolve = (target: string): string => realOrResolved(target, options.realpath);
  const root = resolve(options.tmpRoot ?? os.tmpdir());
  const home = resolve(options.realHome ?? accountHome());
  if (root === path.parse(root).root) {
    problems.push(`the temporary root ${root} is the file system root`);
  } else if (root === home || isUnder(home, root)) {
    problems.push(
      `the temporary root ${root} is the real home of the account or an ancestor of it`,
    );
  }
  // Windows names are case-insensitive: `Temp` is TEMP, and a child that gets both spellings reads one of them, so every
  // spelling is read and a variable that appears twice fails. On POSIX `Temp` is another variable and only the exact name counts.
  const valueOf = (name: string): string | undefined => (windows ? envValue(env, name) : env[name]);
  if (windows) {
    for (const name of ["PATH", "HOME", "USERPROFILE", ...LOCATIONS]) {
      const spellings = Object.keys(env).filter((key) => key.toUpperCase() === name);
      if (spellings.length > 1) {
        problems.push(
          `${name} appears with ${spellings.length} spellings (${spellings.join(", ")})`,
        );
      }
    }
  }
  for (const name of ["HOME", "USERPROFILE"] as const) {
    const value = valueOf(name);
    if (value === undefined || value === "") problems.push(`${name} is not set`);
    else if (resolve(value) === home)
      problems.push(`${name}=${value} is the real home of the account`);
  }
  for (const name of LOCATIONS) {
    const value = valueOf(name);
    if (value === undefined || value === "") continue;
    if (!isUnder(resolve(value), root)) {
      problems.push(`${name}=${value} is not under the temporary root ${root}`);
    }
  }
  const pathValue = valueOf("PATH") ?? "";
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

/**
 * Throw unless the child about to receive `env` has a home of its own. Without HOME a child takes the account's home from passwd, and a
 * `setup` in it rewrites the account's real configuration. The rigs that run `crewrig`, a setup or an install entry call this before each
 * spawn. Windows reads USERPROFILE for the home, so both variables are judged there.
 */
export function assertIsolatedHome(env: NodeJS.ProcessEnv, options: IsolationOptions = {}): void {
  const windows = (options.platform ?? process.platform) === "win32";
  const resolve = (target: string): string => realOrResolved(target, options.realpath);
  const home = resolve(options.realHome ?? accountHome());
  for (const name of windows ? ["HOME", "USERPROFILE"] : ["HOME"]) {
    const value = windows ? envValue(env, name) : env[name];
    const missing = value === undefined || value === "";
    if (missing || resolve(value) === home) {
      const why = missing ? "is not set" : "is the real home of the account";
      throw new Error(`REFUSING TO SPAWN: ${name} ${why}`);
    }
  }
}

/** Whether `target` resolves under the system's temporary directory (or `options.tmpRoot`). */
export function isUnderTemporaryRoot(target: string, options: IsolationOptions = {}): boolean {
  const resolve = (path: string): string => realOrResolved(path, options.realpath);
  return isUnder(resolve(target), resolve(options.tmpRoot ?? os.tmpdir()));
}
