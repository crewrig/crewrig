// child.ts — the parent side of a family command: it starts the worker (runtime/worker.ts) as a child Node.js process
// (spec 0319 R3, R4, R7, R8). The argument vector runs with shell off, in the version root by default; a request may name
// another working directory (the usage subcommands name the directory the command was run in, see ChildRequest.cwd). Standard
// output and error are pipes that the parent reads and passes through the writer, so a grandchild that inherits them
// (`mempalace mine`, `systemctl`, a Python helper) reaches the terminal only through it. Standard input is inherited
// only when the subcommand asks for it. SIGTERM is forwarded; SIGINT is not, because the terminal already sends it to
// the whole group and a second one can abort a Python child. A code other than 0, 1 or 2, or a signal, is reported as 1.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Writer } from "./writer.ts";

const WORKER = path.join(import.meta.dirname, "worker.ts");

/**
 * The root of the running version: this file sits in scripts/lib/crewrig-cli/runtime, four directories below it. The
 * worker runs from there, not from the organization directory the launcher was started in (spec 0319 R3).
 */
const VERSION_ROOT = path.resolve(import.meta.dirname, "..", "..", "..", "..");

export interface ChildRequest {
  /** The family and the subcommand, named in the message when the child ends with a code that is not 0, 1 or 2. */
  readonly step: string;
  /** The arguments after the worker's file: the family, the subcommand and its options. */
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly stdin: boolean;
  readonly stdout: Writer;
  readonly stderr: Writer;
  /**
   * The working directory of the child. The version root by default; the usage subcommands pass the directory the
   * command was run in, because their checkout identity (the scope of a declaration, the wing of a record) is derived
   * from it (spec 0319 R3, and a relative `--out` is resolved from it).
   */
  readonly cwd?: string;
}

/** The raw sinks of the worker's own standard streams; the parent's writers escape what passes through them. */
export interface WorkerIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** The parent side of a family: the environment the child keeps and the writers that escape what it prints. */
export interface FamilyChild {
  readonly env: NodeJS.ProcessEnv;
  readonly stdout: Writer;
  readonly stderr: Writer;
}

/** The worker side of a family: the root of the running version, the environment it keeps and the raw sinks. */
export interface WorkerRun {
  readonly versionRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly io: WorkerIo;
}

/** Start the worker and resolve, once its streams are closed, to the launcher code of the step: 0, 1 or 2. */
export function runChild(request: ChildRequest): Promise<0 | 1 | 2> {
  return new Promise((resolve) => {
    // R4: a missing worker is one message that names the file and the step, never the stack Node prints for it.
    if (!existsSync(WORKER)) {
      request.stderr.write(
        `crewrig ${request.step}: the file ${WORKER} is missing, so the step did not start.\n`,
      );
      resolve(1);
      return;
    }
    const child = spawn(process.execPath, [WORKER, ...request.argv], {
      shell: false,
      cwd: request.cwd ?? VERSION_ROOT,
      env: request.env,
      stdio: [request.stdin ? "inherit" : "ignore", "pipe", "pipe"],
    });
    const { stdout, stderr } = child;
    if (stdout === null || stderr === null) {
      request.stderr.write(`crewrig ${request.step}: the step has no output pipes.\n`);
      resolve(1);
      return;
    }
    stdout.setEncoding("utf8");
    stderr.setEncoding("utf8");
    stdout.on("data", (text: string) => request.stdout.write(text));
    stderr.on("data", (text: string) => request.stderr.write(text));

    const forwardTerm = process.platform !== "win32";
    const onTerm = (): void => void child.kill("SIGTERM");
    const onInt = (): void => undefined;
    if (forwardTerm) process.on("SIGTERM", onTerm);
    process.on("SIGINT", onInt);
    let settled = false;
    const settle = (code: 0 | 1 | 2): void => {
      if (settled) return;
      settled = true;
      if (forwardTerm) process.off("SIGTERM", onTerm);
      process.off("SIGINT", onInt);
      resolve(code);
    };
    child.on("error", (error) => {
      request.stderr.write(
        `crewrig ${request.step}: the step could not start (${error.message}).\n`,
      );
      settle(1);
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      if (code === 0 || code === 1 || code === 2) {
        settle(code);
        return;
      }
      const how = code === null ? `signal ${signal ?? "unknown"}` : `code ${code}`;
      request.stderr.write(`crewrig ${request.step}: the step ended with ${how}; reported as 1.\n`);
      settle(1);
    });
  });
}
