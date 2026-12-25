// org-hook-smoke.ts — helpers of the organization hook runner tests (spec 0324 R5, R6, R9, R15):
// the probe hook copied per CLI, the shim run as a process, and the native payload of each CLI.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pathDigest } from "../../lib/setup/tree-digest.ts";
import type { Cli } from "../../lib/org-hooks/verdict.ts";
import { REMOVE_OPTIONS } from "./build-fixture-tree.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const SHIM = path.join(ROOT, "hooks", "org-hook-runner.cjs");
export const PROBE = path.join(ROOT, "scripts", "tests", "fixtures", "org-hooks", "probe");
export const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];
export const DENY_REASON = "org-hook probe: denied by mode deny";

/**
 * The manifest timeout, in seconds, of a case that must reach its timeout AND needs its script to have started (a marker
 * line or a pid): a loaded machine can take more than 1 s to start Node.js. It stays well under the 15 s life of the child
 * of the `escape` mode, so a runner that waits for that child is still told apart.
 */
export const HANG_TIMEOUT = 5;

/** The scratch directory of the test file that imports this module; the file removes it after its tests. */
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-org-hook-smoke-"));

// The environment of a hook run without NODE_OPTIONS, so that a module-type notice is the runner's own.
export const CLEAN_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key !== "NODE_OPTIONS"),
);

export interface Run {
  readonly code: number | null;
  /** The signal that ended the runner, when the test's own limit did; null when the runner ended by itself. */
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
}

export function runShim(
  args: readonly string[],
  options: {
    payload?: string;
    env?: Record<string, string>;
    cwd?: string;
    shim?: string;
    limitMs?: number;
  } = {},
): Run {
  const started = Date.now();
  const result = spawnSync(process.execPath, [options.shim ?? SHIM, ...args], {
    input: options.payload ?? "",
    cwd: options.cwd ?? tmp,
    env: { ...CLEAN_ENV, ...options.env },
    encoding: "utf8",
    timeout: options.limitMs ?? 60_000,
  });
  return {
    code: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    ms: Date.now() - started,
  };
}

/** `runShim` without blocking, so that the cases of one file that wait on a timeout can run side by side. */
export function startShim(
  args: readonly string[],
  options: { payload?: string; env?: Record<string, string> } = {},
): Promise<Run> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SHIM, ...args], {
      cwd: tmp,
      env: { ...CLEAN_ENV, ...options.env },
      timeout: 60_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (stdout += text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (stderr += text));
    child.on("error", reject);
    child.on("close", (code, signal) =>
      resolve({ code, signal, stdout, stderr, ms: Date.now() - started }),
    );
    child.stdin.end(options.payload ?? "");
  });
}

/** A hook copy named `probe` under `base/<cli>`, holding the given files; `main` is the script of its manifest. */
export function makeScriptCopy(
  base: string,
  cli: string,
  files: Record<string, string>,
  options: { main: string; timeout?: number; tools?: string },
): string {
  const dir = path.join(base, cli, "probe");
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    name: "probe",
    description: "A hook written by a test",
    event: "pre-tool",
    script: options.main,
    tools: options.tools ?? "any",
    timeout: options.timeout ?? 10,
  };
  fs.writeFileSync(path.join(dir, "hook.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

/** A hook copy of the probe under `base/<cli>/probe`: hook.json with the given timeout and tools, probe.mjs stripped. */
export function makeCopy(
  base: string,
  cli: string,
  options: { timeout?: number; tools?: string } = {},
): string {
  const dir = path.join(base, cli, "probe");
  fs.mkdirSync(dir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(PROBE, "hook.json"), "utf8")) as Record<
    string,
    unknown
  >;
  manifest["timeout"] = options.timeout ?? 10;
  if (options.tools !== undefined) manifest["tools"] = options.tools;
  fs.writeFileSync(path.join(dir, "hook.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const source = fs.readFileSync(path.join(PROBE, "org-hook-probe.ts"), "utf8");
  fs.writeFileSync(path.join(dir, "probe.mjs"), stripTypeScriptTypes(source));
  return dir;
}

export const digestOf = (dir: string): string => pathDigest(dir)?.sha256 ?? "";

/** The native payload of a shell call, in the shape each CLI sends it (Copilot CLI's shape is documented, not measured). */
export function shellPayload(cli: Cli, cwd: string, command: string): string {
  switch (cli) {
    case "claude":
      return JSON.stringify({
        session_id: "smoke",
        cwd,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command },
      });
    case "gemini":
      return JSON.stringify({
        session_id: "smoke",
        cwd,
        hook_event_name: "BeforeTool",
        tool_name: "run_shell_command",
        tool_input: { command },
      });
    case "copilot":
      return JSON.stringify({
        timestamp: 1,
        cwd,
        toolName: "bash",
        toolArgs: JSON.stringify({ command }),
      });
    case "antigravity":
      return JSON.stringify({
        conversationId: "smoke",
        cwd,
        workspacePaths: [cwd],
        hookEventName: "PreToolUse",
        toolCall: { id: "t1", name: "run_command", args: { CommandLine: command } },
      });
  }
}

/** The native payload of a call that is not a shell call. */
export function otherPayload(cli: Cli, cwd: string): string {
  if (cli === "antigravity")
    return JSON.stringify({ cwd, toolCall: { name: "view_file", args: { AbsolutePath: "/x" } } });
  if (cli === "copilot")
    return JSON.stringify({ cwd, toolName: "view", toolArgs: JSON.stringify({ path: "/x" }) });
  return JSON.stringify({ cwd, tool_name: "Read", tool_input: { file_path: "/x" } });
}

/** The records the probe wrote to a marker file: none when the script did not run. */
export function markerOf(file: string): Record<string, unknown>[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

export const probeEnv = (marker: string, mode = "allow"): Record<string, string> => ({
  ORG_HOOK_PROBE_MARKER: marker,
  ORG_HOOK_PROBE_MODE: mode,
});

/** Whether a process with this id exists: signal 0 sends nothing and throws when there is no such process. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ends a process that a test recorded: SIGKILL, then a poll until its id no longer answers to signal 0. A process still
 * answering after 10 s fails the test. On POSIX an id that stops answering is an ended process. On Windows it can stop
 * answering before the system has released the process's handles, its working directory included, so the removal of the
 * suite's directory retries (removeTmp) rather than relying on this poll alone.
 */
export async function endProcess(pid: number): Promise<void> {
  // A non-positive id would signal a process group (0) or every process (-1): only a real process id is accepted.
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`not a process id: ${String(pid)}`);
  if (alive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // the process ended between the two calls
    }
  }
  const deadline = Date.now() + 10_000;
  while (alive(pid)) {
    if (Date.now() > deadline) throw new Error(`process ${pid} is still running after SIGKILL`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Removes a directory the tests used, with the repository's teardown options (spec 0258 R40): Node retries the removal on
 * EPERM, EBUSY, ENOTEMPTY, EMFILE and ENFILE, 10 tries 100 ms apart, because a process ended a moment ago can still hold
 * the directory as its working directory. A directory still there after the retries throws, so the test fails.
 */
export function removeTmp(dir: string): void {
  fs.rmSync(dir, REMOVE_OPTIONS);
}

/**
 * Ends the child whose id the test's own script wrote to `file`, and returns once it is gone. A missing file records no
 * child, so the call is harmless after a child that ended by itself.
 */
export async function endRecordedPid(file: string): Promise<void> {
  if (!fs.existsSync(file)) return;
  await endProcess(Number(fs.readFileSync(file, "utf8")));
}
