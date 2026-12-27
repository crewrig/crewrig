// cli-thread-worker.mjs — the worker of cli-thread.ts (#2641). One worker per test file runs the commands of a version root and
// answers each call with the exit code and the bytes that the same call writes as a child process.
//
// A call gets what its child gets: the environment (replaced by each call, so no variable survives from an earlier call), the
// working directory (process.cwd answers the caller's), the streams and the console (captured into the answer), and the glue
// of the entry point, which is the functions scripts/crewrig-cli.ts calls and not a copy of them (env-strip.ts for the strip,
// entry-commands.ts for `init` and the families).
//
// What a worker cannot do, so a case that depends on one of them stays in a child process (cli-thread.ts): os.homedir() reads
// the real home, process.umask() cannot be set, process.chdir() is refused, and the process.env of a worker is case-sensitive
// on Windows, where a child's is not. The modules are loaded once and stay loaded, so a module that reads the environment
// when it is imported keeps the value of the first call that imports it.
//
// The kinds `probe`, `hang-child` and `hang-thread` are test seams of crewrig-cli-thread.test.ts: they show what a call left in
// the environment and what a call that never answers does to the test process.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { format } from "node:util";
import { workerData } from "node:worker_threads";

const AUTHOR = {
  check: ["check.ts", "runAuthorCheck"],
  evals: ["evals.ts", "runAuthorEvals"],
  promote: ["promote.ts", "runAuthorPromote"],
};

const { port, flag: shared } = workerData;
const flag = new Int32Array(shared);
let stdout = "";
let stderr = "";

// Everything the modules write is captured into the answer: a console line or a standard stream line never reaches the test.
process.stdout.write = (text) => {
  stdout += text;
  return true;
};
process.stderr.write = (text) => {
  stderr += text;
  return true;
};
for (const name of ["log", "info", "debug"])
  console[name] = (...args) => void (stdout += `${format(...args)}\n`);
for (const name of ["error", "warn"])
  console[name] = (...args) => void (stderr += `${format(...args)}\n`);

// The io of an author module, as the runner of author-rig.ts writes it: one line, then a newline, on the stream of the line.
const io = {
  out: (line) => void (stdout += `${line}\n`),
  err: (line) => void (stderr += `${line}\n`),
  errRaw: (text) => void (stderr += text),
};

/** The environment of the call, exactly: every variable of the worker goes, then the call's own are set. */
function replaceEnvironment(env) {
  for (const name of Object.keys(process.env)) delete process.env[name];
  for (const [name, value] of Object.entries(env))
    if (value !== undefined) process.env[name] = value;
}

async function run({ kind, versionRoot, cwd, argv, env }) {
  // test-select: loads scripts/lib/crewrig-cli/author/check.ts, scripts/lib/crewrig-cli/author/evals.ts, scripts/lib/crewrig-cli/author/promote.ts, scripts/lib/crewrig-cli/env-strip.ts, scripts/lib/crewrig-cli/entry-commands.ts
  const load = (rel) => import(pathToFileURL(path.join(versionRoot, ...rel.split("/"))).href);
  if (kind === "probe") {
    stdout = JSON.stringify(Object.keys(process.env).sort());
    return 0;
  }
  if (kind === "hang-child") {
    // The grandchild holds no pipe of the test, so the test's own pipes close when the test process is killed.
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], { stdio: "ignore" });
    return 0;
  }
  if (kind === "hang-thread") return new Promise(() => {});
  if (Object.hasOwn(AUTHOR, kind)) {
    const [file, entry] = AUTHOR[kind];
    const module = await load(`scripts/lib/crewrig-cli/author/${file}`);
    return module[entry]({ argv, cwd, versionRoot, io });
  }
  const { stripForCommandLine } = await load("scripts/lib/crewrig-cli/env-strip.ts");
  const { runFamilyCommand, runInitCommand } = await load(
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

port.on("message", async (call) => {
  stdout = "";
  stderr = "";
  replaceEnvironment(call.env);
  process.cwd = () => call.cwd;
  let code;
  try {
    code = await run(call);
  } catch (error) {
    // An uncaught error ends a child with 1 and its stack on the standard error, so the answer does the same.
    stderr += `${error?.stack ?? error}\n`;
    code = 1;
  }
  port.postMessage({ code, stdout, stderr });
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
