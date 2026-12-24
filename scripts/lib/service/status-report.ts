// status-report.ts — the launcher-drift, task and assistant sections of the
// MCP daemon status report (spec 0252 requirement 15; plan v3 D1 row
// status-report, D8). Messages are those of scripts/status-mcp-server.sh
// sections 4 and 5; the `task:` line is Windows only.
//
// Each section returns the exit contribution (0 or 1) and prints through
// `write`. Nothing here spawns except through exec.ts and task-snapshot.ts.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { reportArrangements } from "./assistant-arrangement.ts";
import { runManager } from "./exec.ts";
import { LAUNCHER_PYTHON_FILES } from "./launcher/bundle.ts";
import { plistProgram } from "./launchd-program.ts";
import { launcherSourceSha } from "./program-install.ts";
import { recordForm } from "./launcher-record.ts";
import { serviceNames, taskPathOf } from "./names.ts";
import type { ServiceNames } from "./names.ts";
import { readTaskSnapshot } from "./task-snapshot.ts";
import type { Snapshot } from "./task-snapshot.ts";
import { commandForm, installRoute } from "../runtime-command.ts";

export type Write = (line: string) => void;
type Env = NodeJS.ProcessEnv;

/**
 * The hash the repository's launcher source has now. A launcher still in the retired shell form
 * (no program) is compared against it too: its recorded hash never equals it, so it reads DRIFTED.
 */
function currentSha(_program: string | null, repoRoot: string): string | null {
  try {
    return launcherSourceSha(path.join(repoRoot, "scripts", "lib"));
  } catch {
    return null;
  }
}

/** The interpreter the supervisor definition runs (an absolute path), or null when it cannot be told. */
export function definitionInterpreter(
  platform: NodeJS.Platform,
  names: ServiceNames,
  home: string,
): string | null {
  try {
    if (platform === "darwin") {
      const plist = readFileSync(
        path.join(home, "Library", "LaunchAgents", `${names.label}.plist`),
        "utf8",
      );
      return plistProgram(plist) ?? null;
    }
    if (platform === "linux") {
      const unit = readFileSync(
        path.join(home, ".config", "systemd", "user", `${names.unit}.service`),
        "utf8",
      );
      const exec = /^ExecStart=\s*(\S+)/m.exec(unit);
      return exec?.[1] ?? null;
    }
  } catch {
    // no definition on disk: nothing to compare
  }
  return null;
}

export interface DriftOptions {
  env: Env;
  home: string;
  repoRoot: string;
  platform: NodeJS.Platform;
  names: ServiceNames;
  launcher: string;
  write: Write;
}

/**
 * The repair of a launcher that is drifted, missing or incomplete (spec 0252 R15). Setup never refreshes a
 * serving daemon; the switch rewrites the launcher and, on Windows, replaces the task that restarts it.
 * The report itself repairs, restarts and writes nothing.
 */
function switchRepair(platform: NodeJS.Platform, pad: string): string[] {
  const lines = [
    `${pad}Setup does not refresh a daemon that is serving. Repair it by re-running the switch`,
    `${pad}from a checkout that you will keep:`,
    `${pad}  ${commandForm("node scripts/switch-mempalace-http.ts")}`,
  ];
  if (platform === "win32") {
    lines.push(`${pad}On Windows the switch replaces the task, which restarts the daemon.`);
  } else {
    lines.push(`${pad}A running daemon loads the new copy at its next restart. Restart it with`);
    lines.push(
      `${pad}${commandForm("task mempalace:stop")}, which interrupts every session for a few seconds.`,
    );
  }
  return lines;
}

/** Section 4: the launcher in both forms, then the supervisor interpreter. Returns 1 on failure. */
export function launcherSection(o: DriftOptions): 0 | 1 {
  const { launcher, write } = o;
  let rc: 0 | 1 = 0;
  let isRegular = false;
  try {
    isRegular = statSync(launcher).isFile();
  } catch {
    isRegular = false;
  }
  if (!isRegular) {
    write(`  launcher: NOT INSTALLED at ${launcher}`);
    const route = installRoute();
    if (route !== undefined) {
      write(
        `  the shared MemPalace daemon is not installed on this machine: run ${route} to install it.`,
      );
    }
    return 1;
  }
  const text = readFileSync(launcher, "utf8");
  const form = recordForm(text);
  const program = form.form === "typescript" ? form.program : null;
  const recorded = /(?:^|\n)LAUNCHER_SOURCE_SHA="([^"\n]*)"/.exec(text)?.[1] ?? "";
  if (program !== null && !existsSync(program)) {
    write(`  launcher: ${launcher} *** PROGRAM MISSING ***`);
    write(`            the record names ${program}, which does not exist.`);
    for (const line of switchRepair(o.platform, "            ")) write(line);
    rc = 1;
  } else {
    const current = currentSha(program, o.repoRoot) ?? "";
    if (recorded === "" || current === "") {
      write(`  launcher: ${launcher} (drift UNKNOWN — no recorded source hash)`);
    } else if (recorded === current) {
      write(`  launcher: ${launcher} (in sync with the repository)`);
    } else {
      write(`  launcher: ${launcher} *** DRIFTED ***`);
      write(`            built from ${recorded}, repository now ${current}`);
      write(
        "            The daemon keeps running its installed copy: drift alone does not explain",
      );
      write("            slow calls.");
      for (const line of switchRepair(o.platform, "            ")) write(line);
      rc = 1;
    }
  }
  if (program !== null && existsSync(program)) {
    const serviceLib = path.join(path.dirname(program), "service-lib");
    const missing = LAUNCHER_PYTHON_FILES.map((f) => path.basename(f)).filter(
      (f) => !existsSync(path.join(serviceLib, f)),
    );
    if (missing.length > 0) {
      write(`  launcher: ${launcher} *** BUNDLE INCOMPLETE ***`);
      write(`            ${serviceLib} lacks: ${missing.join(", ")}`);
      for (const line of switchRepair(o.platform, "            ")) write(line);
      rc = 1;
    }
  }
  let programText = "";
  try {
    programText = program !== null ? readFileSync(program, "utf8") : text;
  } catch {
    programText = "";
  }
  const baked = /(?:^|\n)const CREWRIG_REPO_DIR: string = ("(?:[^"\\\n]|\\.)*");/.exec(
    programText,
  )?.[1];
  if (baked !== undefined) {
    let bakedDir = "";
    try {
      bakedDir = JSON.parse(baked) as string;
    } catch {
      bakedDir = "";
    }
    if (bakedDir !== "" && !existsSync(bakedDir)) {
      write(`  note:     the checkout baked into the launcher (${bakedDir}) no longer exists;`);
      write("            the daemon no longer depends on it. The vanished checkout is not the");
      write("            cause of a drift.");
    }
  }
  const interpreter = definitionInterpreter(o.platform, o.names, o.home);
  if (staleInterpreter(write, `launcher: ${launcher}`, interpreter)) rc = 1;
  return rc;
}

/**
 * A supervisor definition that runs an interpreter which no longer exists. The switch rewrites and
 * reloads every supervised definition (the MCP daemon and ChromaDB), so its repair command is named.
 */
function staleInterpreter(write: Write, head: string, interpreter: string | null): boolean {
  if (interpreter === null || !path.isAbsolute(interpreter) || existsSync(interpreter)) {
    return false;
  }
  write(`  ${head} *** DRIFTED ***`);
  write(`            the supervisor definition runs ${interpreter}, which no longer exists`);
  write("            (a removed or upgraded Node.js). Re-run the switch:");
  write(`            ${commandForm("node scripts/switch-mempalace-http.ts")}`);
  return true;
}

/** Section 4b: the ChromaDB supervisor definition, checked the way the MCP one is. Returns 1 when it is stale. */
export function chromaDefinitionSection(
  o: Pick<DriftOptions, "env" | "home" | "platform" | "write">,
): 0 | 1 {
  const names = serviceNames("chroma", o.env);
  const interpreter = definitionInterpreter(o.platform, names, o.home);
  return staleInterpreter(o.write, `chroma-server: ${names.label}`, interpreter) ? 1 : 0;
}

export const TASK_STATES: Readonly<Record<number, string>> = {
  0: "unknown",
  1: "disabled",
  2: "queued",
  3: "ready",
  4: "running",
};
/** Success, running, not yet run, terminated by the user, and an ignored new instance. */
export const NOT_FAILURES: ReadonlySet<number> = new Set([
  0, 0x41301, 0x41303, 0x41306, 0x800710e0,
]);

export const hex = (n: number): string => `0x${n.toString(16)}`;

export interface TaskOptions {
  names: ServiceNames;
  write: Write;
  /** Seams for tests. */
  snapshot?: (taskPath: string) => Snapshot;
  registered?: (taskPath: string) => boolean;
}

/** Windows only: the `task:` line. Returns 1 when the task is registered, not running and failed. */
export function taskSection(o: TaskOptions): 0 | 1 {
  const taskPath = taskPathOf(o.names);
  const registered = (
    o.registered ?? ((p) => runManager("schtasks", ["/Query", "/TN", p]).kind === "ok")
  )(taskPath);
  const snap = (o.snapshot ?? ((p) => readTaskSnapshot(p)))(taskPath);
  const presence = registered ? "registered" : "NOT REGISTERED";
  if (!snap.ok) {
    o.write(
      `  task:     ${presence}, state UNDETERMINED, last result UNDETERMINED (${snap.reason})`,
    );
    return 0;
  }
  const t = snap.task;
  if (t === null || !t.present) {
    o.write(`  task:     ${presence}, state UNDETERMINED, last result UNDETERMINED`);
    return 0;
  }
  const state = TASK_STATES[t.state] ?? `state ${t.state}`;
  const line = `  task:     ${presence}, ${state}, last result ${hex(t.lastResult)}`;
  if (registered && t.state !== 4 && !NOT_FAILURES.has(t.lastResult)) {
    o.write(`${line} *** FAILED ***`);
    o.write("            The task is not running and its last run failed; the repeating trigger");
    o.write(
      "            starts it again within about a minute. If it stays down, re-run the switch:",
    );
    o.write(`            ${commandForm("node scripts/switch-mempalace-http.ts")}`);
    return 1;
  }
  o.write(line);
  return 0;
}

/**
 * Section 5: the per-assistant arrangement report. Returns 1 when an assistant is locked out. The verdict
 * is decided by `serving` alone: a listening daemon that enforces authentication and is not usurped
 * (spec 0252 R15), whatever the drift and the palace call say.
 */
export function assistantSection(
  serving: boolean,
  installedEndpoint: string,
  env: Env,
  home: string,
  write: Write,
): 0 | 1 {
  write("");
  write("Assistant registrations:");
  if (!serving) {
    reportArrangements("", installedEndpoint, env, home, write);
    return 0;
  }
  if (reportArrangements("serving", installedEndpoint, env, home, write)) return 0;
  write("            One or more assistants are still in stdio mode while the shared");
  write("            daemon is serving. They are locked out of writes by the daemon's");
  write(
    `            exclusive lease. Run: ${commandForm("node scripts/switch-mempalace-http.ts")}`,
  );
  return 1;
}
