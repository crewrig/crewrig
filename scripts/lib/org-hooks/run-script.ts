// run-script.ts — runs one organization hook script as its own Node.js process, bounded in time and in output
// (spec 0324 R5, R12, R18). The script is spawned with `process.execPath` (the Node.js that runs the runner), in the
// working directory of the CLI, with the user's environment, and reads the neutral input (R6) on standard input.
//
// At the timeout the script is killed with the process group it leads on POSIX, so a child it spawned dies with it;
// on Windows its process tree is ended by the system taskkill (taskkillCommand), and the script itself only if that
// fails. Standard output is read up to OUTPUT_LIMIT bytes; past it the script is killed and the run is an error.
// Standard error is drained and never shown: a script may echo its input there, and the runner's diagnostics must not
// carry it.
//
// While a script runs, a SIGTERM, SIGINT or SIGHUP to the runner ends the script's group and then the runner, with the
// signal's conventional status (128 plus the signal number): the runner does not outlive the call it was run for.
//
// Once the outcome is decided the runner lets go of the script (release): its pipes are closed and its handle is
// unref'd, so a child that escaped the group and still holds stdout cannot keep the runner alive. A script that exits
// 0 is answered from what it wrote: its stdout is read to its end, or for EXIT_GRACE_MS after the exit when a child it
// left behind still holds the pipe, and never past the timeout. That child is not killed: it is the script's own
// background work, and the runner does not wait for it.

import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

import { NEUTRAL_LIMIT } from "./payload.ts";

/**
 * The most standard output a script may write. A reason is cut to REASON_LIMIT characters only after it is read, and a
 * reason that quotes the neutral input JSON-escaped must still parse and be a refusal (spec 0324 R5). JSON escaping
 * grows only the quote and the backslash, each to two characters, so the escaped text is at most twice the neutral
 * input; the answer around it adds a little more. The bound is therefore twice NEUTRAL_LIMIT plus 64 KiB. A script that
 * escapes its output beyond that standard form exceeds the bound, which is an error.
 */
export const OUTPUT_LIMIT = 2 * NEUTRAL_LIMIT + 64 * 1024;

/**
 * After a script has exited 0, how long its stdout is read for what it wrote when its end does not come. The grace costs
 * time only when a child the script left behind holds the pipe, and it never runs past the timeout: the timeout ends the
 * wait, and after a clean exit the answer is then taken from what was read, since the script itself did not time out.
 * A second of grace covers a starved machine, and on Windows the pipe and the exit event are not ordered.
 */
const EXIT_GRACE_MS = 1000;

/** How long the Windows taskkill may run before the runner stops waiting for it and kills the script (spec 0324 R12). */
const TASKKILL_TIMEOUT_MS = 5000;

/** The signals that end a run: the runner ends the script first, then itself. */
const RUN_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

export type ScriptRun =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly cause: string };

/**
 * The Windows command that ends a process tree: the system copy of taskkill, under %SystemRoot%, run from its own
 * directory. A bare name would be searched for first in the directory the command runs from, where a project could
 * place a file of that name (spec 0324 R12).
 */
export function taskkillCommand(
  pid: number,
  env: Record<string, string | undefined>,
): { file: string; args: string[]; cwd: string } {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows";
  const system32 = path.win32.join(root, "System32");
  return {
    file: path.win32.join(system32, "taskkill.exe"),
    args: ["/pid", String(pid), "/T", "/F"],
    cwd: system32,
  };
}

function start(scriptPath: string, cwd: string, posix: boolean) {
  return spawn(process.execPath, [scriptPath], {
    cwd,
    detached: posix,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/** Lets go of the script once the outcome is decided: its pipes are closed and its handle no longer holds the runner. */
function release(child: ReturnType<typeof start>): void {
  child.stdin.destroy();
  child.stdout.destroy();
  child.stderr.destroy();
  child.unref();
}

/** Run `scriptPath` with `input` on standard input; resolves once, with the output or the cause of the failure. */
export function runScript(
  scriptPath: string,
  cwd: string,
  input: string,
  timeoutSeconds: number,
): Promise<ScriptRun> {
  const posix = process.platform !== "win32";
  return new Promise((resolve) => {
    let child: ReturnType<typeof start>;
    try {
      child = start(scriptPath, cwd, posix);
    } catch {
      resolve({ ok: false, cause: "the script cannot be started" });
      return;
    }
    const pid = child.pid;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let exitedOk = false;
    let stdoutEnded = false;
    const chunks: Buffer[] = [];
    let size = 0;

    /**
     * Ends the script's process tree, then the script. On POSIX the group it leads is killed. On Windows taskkill walks
     * the tree from the parent, so it runs to its end first, and the parent is killed only when taskkill fails: killing
     * the parent first could leave taskkill with no tree to walk (spec 0324 R12). taskkill runs synchronously, because a
     * signal ends the runner right after this call.
     */
    const endTree = (): void => {
      if (pid === undefined) {
        child.kill("SIGKILL");
        return;
      }
      if (posix) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // the group has already ended
        }
        child.kill("SIGKILL");
        return;
      }
      const kill = taskkillCommand(pid, process.env);
      // A stuck taskkill ends at the timeout, which sets `error` (ETIMEDOUT) and no status: the parent is then killed too.
      const walked = spawnSync(kill.file, kill.args, {
        cwd: kill.cwd,
        windowsHide: true,
        stdio: "ignore",
        timeout: TASKKILL_TIMEOUT_MS,
      });
      if (walked.error !== undefined || walked.status !== 0) child.kill("SIGKILL");
    };
    const stop = (cause: string): void => {
      endTree();
      finish({ ok: false, cause });
    };
    const onSignal = (signal: NodeJS.Signals): void => {
      endTree();
      process.exit(128 + os.constants.signals[signal]);
    };
    const finish = (result: ScriptRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      for (const signal of RUN_SIGNALS) process.off(signal, onSignal);
      release(child);
      resolve(result);
    };
    const answer = (): ScriptRun => ({ ok: true, stdout: Buffer.concat(chunks).toString("utf8") });
    /**
     * Answers from what was read when the wait after a clean exit ends. One more turn of the event loop runs first: a
     * read that is ready at that moment is taken, so an answer the script wrote is not lost to a timer that fired first.
     */
    const settleAfterExit = (): void => {
      setImmediate(() => finish(answer()));
    };

    for (const signal of RUN_SIGNALS) process.on(signal, onSignal);
    timer = setTimeout(() => {
      if (exitedOk) settleAfterExit();
      else stop(`timed out after ${timeoutSeconds} s`);
    }, timeoutSeconds * 1000);

    child.stdin.on("error", () => {
      // a script that exits before it reads its input closes the pipe
    });
    child.stdin.end(input);
    child.stderr.resume();
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > OUTPUT_LIMIT) {
        stop(`its output exceeds ${OUTPUT_LIMIT} bytes`);
        return;
      }
      chunks.push(chunk);
    });
    child.stdout.on("end", () => {
      stdoutEnded = true;
      if (exitedOk) finish(answer());
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      finish({ ok: false, cause: `the script cannot be started (${err.code ?? "error"})` });
    });
    child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      if (signal !== null) finish({ ok: false, cause: `it was killed by signal ${signal}` });
      else if (code !== 0)
        finish({ ok: false, cause: `it exited with status ${code ?? "unknown"}` });
      else {
        exitedOk = true;
        if (stdoutEnded) finish(answer());
        else grace = setTimeout(settleAfterExit, EXIT_GRACE_MS);
      }
    });
  });
}
