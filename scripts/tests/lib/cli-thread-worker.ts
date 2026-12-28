// cli-thread-worker.ts — the worker of cli-thread.ts (#2641). One worker per test file runs the commands of a version root and
// answers each call with the exit code and the bytes that the same call writes as a child process.
//
// A call gets what its child gets: the environment (replaced by each call, so no variable survives from an earlier call), the
// working directory (process.cwd answers the caller's), the streams and the console (captured into the answer), and the glue
// of the entry point, which is the functions scripts/crewrig-cli.ts calls and not a copy of them (env-strip.ts for the strip,
// entry-commands.ts for `init` and the families).
//
// What a worker cannot do, so a case that depends on one of them stays in a child process (cli-thread.ts): os.homedir() reads
// the real home, process.umask() cannot be set, process.chdir() is refused (the test thread enters the call's directory for it,
// cli-thread.ts), and the process.env of a worker is case-sensitive
// on Windows, where a child's is not. The modules are loaded once and stay loaded, so a module that reads the environment
// when it is imported keeps the value of the first call that imports it.
//
// The kinds `probe`, `hang-child` and `hang-thread` are test seams of crewrig-cli-thread.test.ts: they show what a call left in
// the environment and what a call that never answers does to the test process.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { format } from "node:util";
import { type MessagePort, workerData } from "node:worker_threads";
import type { ThreadCall, ThreadKind } from "./cli-thread.ts";

/** The author modules a call can run, with the file of each and the entry that takes the request. */
type AuthorKind = "check" | "evals" | "promote";

const AUTHOR: Record<AuthorKind, readonly [file: string, entry: string]> = {
  check: ["check.ts", "runAuthorCheck"],
  evals: ["evals.ts", "runAuthorEvals"],
  promote: ["promote.ts", "runAuthorPromote"],
};

/** The io of an author module, as the runner of author-rig.ts gives it. */
interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly errRaw: (text: string) => void;
}

interface AuthorRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: Io;
}

type AuthorEntry = (request: AuthorRequest) => number | Promise<number>;

/** The part of env-strip.ts that the worker calls. */
interface StripModule {
  stripForCommandLine(argv: readonly string[], env: NodeJS.ProcessEnv): void;
}

/** The part of entry-commands.ts that the worker calls. */
interface EntryModule {
  runFamilyCommand(
    command: string,
    rest: readonly string[],
    deps: {
      readonly env: NodeJS.ProcessEnv;
      readonly out: (text: string) => void;
      readonly err: (text: string) => void;
    },
  ): Promise<number | undefined>;
  runInitCommand(
    rest: readonly string[],
    request: {
      readonly cwd: string;
      readonly templateRoot: string;
      readonly env: NodeJS.ProcessEnv;
      readonly platform: NodeJS.Platform;
      readonly err: (message: string) => void;
    },
  ): Promise<number>;
}

const { port, flag: shared } = workerData as { port: MessagePort; flag: SharedArrayBuffer };
const flag = new Int32Array(shared);
let stdout = "";
let stderr = "";

// Everything the modules write is captured into the answer: a console line or a standard stream line never reaches the test.
process.stdout.write = (text: string | Uint8Array): boolean => {
  stdout += text;
  return true;
};
process.stderr.write = (text: string | Uint8Array): boolean => {
  stderr += text;
  return true;
};
const captureOut = (...args: Parameters<typeof format>): void => {
  stdout += `${format(...args)}\n`;
};
const captureErr = (...args: Parameters<typeof format>): void => {
  stderr += `${format(...args)}\n`;
};
console.log = captureOut;
console.info = captureOut;
console.debug = captureOut;
console.error = captureErr;
console.warn = captureErr;

// The io of an author module, as the runner of author-rig.ts writes it: one line, then a newline, on the stream of the line.
const io: Io = {
  out: (line) => void (stdout += `${line}\n`),
  err: (line) => void (stderr += `${line}\n`),
  errRaw: (text) => void (stderr += text),
};

/** The environment of the call, exactly: every variable of the worker goes, then the call's own are set. */
function replaceEnvironment(env: Readonly<Record<string, string | undefined>>): void {
  for (const name of Object.keys(process.env)) delete process.env[name];
  for (const [name, value] of Object.entries(env))
    if (value !== undefined) process.env[name] = value;
}

function isAuthor(kind: ThreadKind): kind is AuthorKind {
  return Object.hasOwn(AUTHOR, kind);
}

/** The URL of a module of a version root: `rel` is a path below the root, with slashes. */
function moduleHref(versionRoot: string, rel: string): string {
  return pathToFileURL(path.join(versionRoot, ...rel.split("/"))).href;
}

async function run(call: ThreadCall): Promise<number> {
  // test-select: loads scripts/lib/crewrig-cli/author/check.ts, scripts/lib/crewrig-cli/author/evals.ts, scripts/lib/crewrig-cli/author/promote.ts, scripts/lib/crewrig-cli/env-strip.ts, scripts/lib/crewrig-cli/entry-commands.ts
  const load = <T>(rel: string) => import(moduleHref(call.versionRoot, rel)) as Promise<T>;
  const { kind, versionRoot, cwd, argv } = call;
  if (kind === "probe") {
    stdout = JSON.stringify(Object.keys(process.env).sort());
    return 0;
  }
  if (kind === "hang-child") {
    // It starts in versionRoot, not in the call's directory: the test deletes that directory after the kill, and Windows
    // refuses to delete a directory that a live process uses as its current one. It holds no pipe of the test, so the
    // pipes close when the test process is killed.
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], {
      cwd: versionRoot,
      stdio: "ignore",
    });
    return 0;
  }
  if (kind === "hang-thread") return new Promise<number>(() => {});
  if (kind === "write" || kind === "write-then-fail") {
    // `argv` names two files: one written by a relative path, one by a child started without `cwd`.
    fs.writeFileSync(argv[0] ?? "", "relative\n");
    spawnSync(
      process.execPath,
      ["-e", "require('node:fs').writeFileSync(process.argv[1], 'child\\n')", argv[1] ?? ""],
      { stdio: "ignore" },
    );
    if (kind === "write-then-fail") throw new Error("the call fails after its writes");
    return 0;
  }
  if (isAuthor(kind)) {
    const [file, entry] = AUTHOR[kind];
    const module = await load<Record<string, AuthorEntry>>(
      `scripts/lib/crewrig-cli/author/${file}`,
    );
    return module[entry]({ argv, cwd, versionRoot, io });
  }
  const { stripForCommandLine } = await load<StripModule>("scripts/lib/crewrig-cli/env-strip.ts");
  const { runFamilyCommand, runInitCommand } = await load<EntryModule>(
    "scripts/lib/crewrig-cli/entry-commands.ts",
  );
  if (kind === "init") {
    stripForCommandLine(["init", ...argv], process.env);
    return runInitCommand(argv, {
      cwd,
      templateRoot: versionRoot,
      env: process.env,
      platform: process.platform,
      err: (message) => void (stderr += `${message}\n`),
    });
  }
  // A family: `argv` is the command line the entry point would receive, the family's name first.
  stripForCommandLine(argv, process.env);
  const code = await runFamilyCommand(argv[0], argv.slice(1), {
    env: process.env,
    out: (text) => void (stdout += text),
    err: (text) => void (stderr += text),
  });
  if (code === undefined) throw new Error(`not a command of a family: ${argv[0]}`);
  return code;
}

port.on("message", async (call: ThreadCall) => {
  stdout = "";
  stderr = "";
  replaceEnvironment(call.env);
  process.cwd = () => call.cwd;
  let code: number;
  try {
    code = await run(call);
  } catch (error) {
    // An uncaught error ends a child with 1 and its stack on the standard error, so the answer does the same.
    const stack = (error as { stack?: unknown } | null | undefined)?.stack;
    stderr += `${String(stack ?? error)}\n`;
    code = 1;
  }
  port.postMessage({ code, stdout, stderr });
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
