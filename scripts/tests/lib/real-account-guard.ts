// real-account-guard.ts — the guard that keeps the family tests off the real account (owner-approved rule of ticket #2236).
//
// A test of a command that writes an assistant configuration, a token, a unit or a launcher must run with a HOME, a
// USERPROFILE and a temporary directory under a fresh directory of the system's temporary root, and with a PATH that
// holds no service manager: the service modules run the real `launchctl`, `systemctl` or `schtasks` by absolute path
// (`executableFor` of scripts/lib/service/exec.ts) and no PATH stub redirects them, so a PATH that even names one is a
// sign that a test could reach the account's own services. `assertIsolatedEnvironment` throws, which fails the test
// file, before any child process is spawned.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The service-manager programs whose presence on a PATH entry makes the environment unsafe (any extension). */
const MANAGERS = /^(launchctl|systemctl|schtasks)(\.(exe|cmd|bat|com))?$/i;

/** The variables that name the account's home or a temporary directory. */
const LOCATIONS = ["HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP"] as const;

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

/** Why `env` is not isolated, or an empty list. */
export function isolationProblems(env: NodeJS.ProcessEnv): string[] {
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
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  const entries =
    pathKey === undefined ? [] : (env[pathKey] ?? "").split(path.delimiter).filter((e) => e !== "");
  for (const entry of entries) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(entry);
    } catch {
      continue;
    }
    for (const name of names) {
      if (MANAGERS.test(name)) problems.push(`PATH entry ${entry} holds ${name}`);
    }
  }
  return problems;
}

/**
 * Throw unless HOME, USERPROFILE and (when set) TMPDIR, TEMP and TMP resolve under the system's temporary directory and
 * no PATH entry holds a `launchctl`, `systemctl` or `schtasks`. `env` defaults to this process's environment, which
 * is the account's own and so throws on a developer machine: pass the environment a child is about to receive.
 */
export function assertIsolatedEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  const problems = isolationProblems(env);
  if (problems.length > 0) {
    throw new Error(
      `REFUSING TO RUN: the environment is not isolated from the real account:\n  ${problems.join("\n  ")}`,
    );
  }
}
