// settings.ts — what a scheduled run carries from the installer's environment, the environment its
// preflight runs in, and the refusals of an installation (spec 0258 requirement 15; spec 0323 R11).
//
// An ES module of the job, built-ins only. Nothing here names a file of the CrewRig repository.

import path from "node:path";

/** The eight settings of spec 0258 R15: the only names `--set` takes and the only ones a job carries. */
export const SETTINGS: readonly string[] = [
  "CREWRIG_GITLAB_HOSTS",
  "MEMPALACE_PYTHON",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PALACE",
  "MEMPAL_PALACE_PATH",
  "MEMPALACE_CONFIG_DIR",
  "MEMPALACE_BACKEND",
  "XDG_CONFIG_HOME",
];

/** The settings that name a path: a relative value is made absolute, since the job starts elsewhere. */
const PATH_SETTINGS: readonly string[] = [
  "MEMPALACE_PYTHON",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PALACE",
  "MEMPAL_PALACE_PATH",
  "MEMPALACE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
];

/** The connection settings of a remote MemPalace backend: they can hold a credential. */
const REMOTE_RE = /^MEMPALACE_(MILVUS|PGVECTOR|QDRANT)_/;
const SECRET_RE = /token|secret|password|bearer|api[_-]?key|credential/i;
/**
 * The variables that the session gives every job, besides PATH (macOS and Linux). launchd gives none
 * of the locale variables; the bus and agent sockets are what gh and glab need for a keyring login.
 */
const SESSION_VARS: readonly string[] = [
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "SSH_AUTH_SOCK",
];

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The name of a remote-backend connection setting that `env` sets, or `undefined`. Only the name
 * is returned: the value may be a credential and no message may carry it.
 */
export function remoteSetting(env: Env): string | undefined {
  return Object.keys(env).find((name) => REMOTE_RE.test(name) && (env[name] ?? "") !== "");
}

/** The settings that `env` sets, in the order of SETTINGS; a relative path is made absolute. */
export function jobSettings(env: Env): [string, string][] {
  const out: [string, string][] = [];
  for (const name of SETTINGS) {
    const raw = env[name];
    if (raw === undefined || raw === "") continue;
    // A value starting with `~` is left as it is: MemPalace expands it. MEMPALACE_PYTHON is a
    // path only when it holds a separator; a bare name is a command.
    const relative = !path.isAbsolute(raw) && !raw.startsWith("~");
    // MemPalace ignores a relative XDG_CONFIG_HOME, so making it absolute would move the palace: the
    // job is given no such setting.
    if (name === "XDG_CONFIG_HOME" && relative) continue;
    const isPath =
      PATH_SETTINGS.includes(name) && (name !== "MEMPALACE_PYTHON" || /[\\/]/.test(raw));
    out.push([name, isPath && relative ? path.resolve(raw) : raw]);
  }
  return out;
}

/**
 * The environment that a job, and its preflight, will have: on Windows the installer's without the
 * names that suggest a secret; elsewhere the session's variables and PATH. The settings are added
 * to either.
 */
export function jobEnvironment(
  env: Env,
  settings: readonly [string, string][],
  windows: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const kept = windows ? !SECRET_RE.test(key) : [...SESSION_VARS, "PATH"].includes(key);
    if (value !== undefined && kept) out[key] = value;
  }
  for (const [name, value] of settings) out[name] = value;
  return out;
}

/** Whether `entry` lies under the framework's version cache of `home` (the cache is built from segments). */
export function underVersionCache(entry: string, home: string): boolean {
  return entry.startsWith(path.join(home, ".crewrig", "versions") + path.sep);
}
