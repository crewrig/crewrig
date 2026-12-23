// run-script.ts — runs one organization hook script as its own Node.js process, bounded in time and in output
// (spec 0324 R5, R12, R18). The script is spawned with `process.execPath` (the Node.js that runs the runner), in the
// working directory of the CLI, with the user's environment, and reads the neutral input (R6) on standard input.
//
// At the timeout the script is killed with the process group it leads on POSIX, so a child it spawned dies with it;
// on Windows its process tree is ended by taskkill. Standard output is read up to OUTPUT_LIMIT bytes; past it the
// script is killed and the run is an error. Standard error is drained and never shown: a script may echo its input
// there, and the runner's diagnostics must not carry it.
//
// Once the outcome is decided the runner lets go of the script (release): its pipes are closed and its handle is
// unref'd, so a child that escaped the group and still holds stdout cannot keep the runner alive. A script that exits
// 0 is answered from what it wrote: its stdout is read to its end, or for EXIT_GRACE_MS after the exit when a child it
// left behind still holds the pipe. That child is not killed: it is the script's own background work, and the runner
// does not wait for it.

import { spawn } from "node:child_process";

/** The most standard output a script may write (spec 0324 R5 bounds the answer; this bounds the memory). */
export const OUTPUT_LIMIT = 64 * 1024;

/** After a script has exited 0, how long its stdout is read for what it wrote when its end does not come. */
const EXIT_GRACE_MS = 100;

export type ScriptRun =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly cause: string };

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

    const killTree = (): void => {
      if (pid === undefined) return;
      try {
        if (posix) process.kill(-pid, "SIGKILL");
        else
          spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          }).on("error", () => {});
      } catch {
        // the group has already ended
      }
    };
    const finish = (result: ScriptRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      release(child);
      resolve(result);
    };
    const answer = (): ScriptRun => ({ ok: true, stdout: Buffer.concat(chunks).toString("utf8") });
    const stop = (cause: string): void => {
      killTree();
      child.kill("SIGKILL");
      finish({ ok: false, cause });
    };

    timer = setTimeout(() => stop(`timed out after ${timeoutSeconds} s`), timeoutSeconds * 1000);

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
        else grace = setTimeout(() => finish(answer()), EXIT_GRACE_MS);
      }
    });
  });
}
