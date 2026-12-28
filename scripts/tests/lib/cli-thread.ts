// cli-thread.ts — a command of a version root run in a warm worker thread, for the tests (#2641). One worker serves every call
// of a test file: the modules load once, and a call still returns its answer before the test goes on, so no assertion moves.
// The worker (cli-thread-worker.ts) gives each call the environment, the working directory, the arguments and the glue of
// the child the call replaces, and captures what the child would write.
//
// The working directory of a call is the call's: the test process enters `cwd` before the call is posted and leaves it after the
// answer or the error, so a relative path and a child started without `cwd` act in the call's directory. The worker cannot change
// its directory itself (process.chdir is refused there). The cases that stay in a child process are chosen by their caller, and
// the reasons are the limits of a worker: os.homedir() reads the real home, process.umask() cannot be set, and the process.env of
// a worker is case-sensitive on Windows. Another version root, a module root, a case with its own environment, a hang limit, a successful
// `init`, and a case marked `spawned` therefore keep their process. A call that does not answer within its limit prints which
// call hung and kills the test process with SIGKILL: a worker blocked in a child process cannot be ended from here.

import fs from "node:fs";
import {
  MessageChannel,
  type MessagePort,
  receiveMessageOnPort,
  Worker,
} from "node:worker_threads";

/**
 * What a call runs: an author module (`check`, `evals`, `promote`), `init`, or a family (`argv` is the whole command line).
 * The last five are the seams of crewrig-cli-thread.test.ts: what a call left in the environment, a call that never answers,
 * and a call that writes relatively and through a child started without `cwd`, with or without a failure after the writes.
 */
export type ThreadKind =
  | "check"
  | "evals"
  | "promote"
  | "init"
  | "family"
  | "probe"
  | "hang-child"
  | "hang-thread"
  | "write"
  | "write-then-fail";

export interface ThreadCall {
  readonly kind: ThreadKind;
  /** The version root the modules are imported from. */
  readonly versionRoot: string;
  /** The working directory the call sees (process.cwd of the worker answers it). */
  readonly cwd: string;
  /** The arguments the child would get: after the script for an author module and `init`, the family and its arguments otherwise. */
  readonly argv: readonly string[];
  /** The complete environment of the call; an undefined value is absent, as in a child. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** How long the call may run before the test process is killed (default 120 s). */
  readonly limitMs?: number;
}

export interface ThreadOutcome {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** stdout and stderr, for a message that names what failed. */
  readonly out: string;
}

/** The limit of a call that does not say its own (the same as a child's default). */
export const DEFAULT_LIMIT_MS = 120_000;

interface Thread {
  readonly port: MessagePort;
  readonly flag: Int32Array;
}

let warm: Thread | undefined;

function start(): Thread {
  const shared = new SharedArrayBuffer(4);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL("./cli-thread-worker.ts", import.meta.url), {
    workerData: { flag: shared, port: port2 },
    transferList: [port2],
    execArgv: ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
  });
  worker.unref();
  port1.unref();
  return { port: port1, flag: new Int32Array(shared) };
}

/** `env` without its undefined values, which a message cannot carry as the child's absence of a variable. */
function definedOnly(env: ThreadCall["env"]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/**
 * Run `call` in the warm worker and return its answer; the call is complete when this function returns. Past its limit the
 * test process names the call on its standard error and is killed with SIGKILL.
 */
export function inThread(call: ThreadCall): ThreadOutcome {
  const thread = warm ?? (warm = start());
  const limit = call.limitMs ?? DEFAULT_LIMIT_MS;
  const previous = process.cwd();
  enter(call);
  try {
    Atomics.store(thread.flag, 0, 0);
    thread.port.postMessage({ ...call, env: definedOnly(call.env) });
    if (Atomics.wait(thread.flag, 0, 0, limit) === "timed-out") {
      fs.writeSync(
        2,
        `crewrig thread: the ${call.kind} call ${JSON.stringify(call.argv)} did not answer within ${limit} ms; the test process is killed\n`,
      );
      process.kill(process.pid, "SIGKILL");
    }
    const reply = receiveMessageOnPort(thread.port)?.message as
      | { code: number; stdout: string; stderr: string }
      | undefined;
    if (reply === undefined) throw new Error(`crewrig thread: no answer to the ${call.kind} call`);
    return {
      code: reply.code,
      stdout: reply.stdout,
      stderr: reply.stderr,
      out: `${reply.stdout}${reply.stderr}`,
    };
  } finally {
    process.chdir(previous);
  }
}

/**
 * Makes `call.cwd` the working directory of this process for the call. The worker cannot change it (process.chdir is refused in
 * a worker), so a relative path and a child started without `cwd` act in the directory of this process, which the call takes.
 * A directory that does not exist, or was removed, is refused here, before the call is posted, with its name.
 */
function enter(call: ThreadCall): void {
  try {
    process.chdir(call.cwd);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `crewrig thread: the working directory of the ${call.kind} call cannot be entered: ${call.cwd} (${reason})`,
    );
  }
}
