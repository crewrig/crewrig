// queue-only-fake-task.ts — a fake `task` executable for the ci:queue-only tests (spec 0279 R24, PLAN step 10).
//
// API:
//   fakeTask(tasks, caps)  a Node-script `task` in a mkdtemp bin/ that logs one JSON line per call (argv, env, cwd,
//                          start/end ms, pid) and follows the scenario per capability: exit code, stdout, stderr,
//                          a sleep, an optional grandchild in the same process group; `--list-all --json` answers
//                          the `tasks` given
//   readCalls / capCalls   the logged calls (a killed call is kept with end null)
//   hermeticPath(fake)     a PATH holding the fake only
// Nothing here removes a path it did not create: every directory comes from makeSandbox (removed at file end).

import fs from "node:fs";
import path from "node:path";
import { makeSandbox } from "./governance-sandbox.ts";

/** What a fake capability does: exit code, text on stdout and stderr, a sleep, and an optional grandchild. */
export interface CapScenario {
  exit?: number;
  out?: string;
  err?: string;
  sleepMs?: number;
  /** Spawns a long-lived child in the same process group before sleeping. */
  grandchild?: boolean;
}

export interface FakeTask {
  bin: string;
  log: string;
}

export interface Call {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd: string;
  start: number;
  end: number;
  pid: number;
}

const SCRIPT = (log: string, scenario: object): string => `#!${process.execPath}
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const S = ${JSON.stringify(scenario)};
const argv = process.argv.slice(2);
const call = { argv, env: process.env, cwd: process.cwd(), start: Date.now(), pid: process.pid };
const done = (code) => {
  call.end = Date.now();
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + "\\n");
  process.exit(code);
};
if (argv[0] === "--list-all") {
  process.stdout.write(JSON.stringify({ tasks: S.tasks.map((n) => ({ name: n })) }) + "\\n");
  done(0);
} else {
  const c = S.caps[argv[0].replace(/^ci:/, "")] ?? {};
  if (c.out) process.stdout.write(c.out);
  if (c.err) process.stderr.write(c.err);
  if (c.grandchild) spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  // The call is logged at start for a task that never returns (a timeout kills it).
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ ...call, end: null }) + "\\n");
  setTimeout(() => {
    call.end = Date.now();
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + "\\n");
    process.exit(c.exit ?? 0);
  }, c.sleepMs ?? 0);
}
`;

/**
 * A fake `task` in a fresh bin/ directory. `tasks` are the names `--list-all --json` answers; `caps` the per-id
 * scenario of `task ci:<id>`. A capability absent from `caps` exits 0 silently.
 */
export function fakeTask(
  tasks: readonly string[],
  caps: Record<string, CapScenario> = {},
): FakeTask {
  const dir = makeSandbox("queue-only-bin-");
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.jsonl");
  fs.mkdirSync(bin);
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(bin, "task"), SCRIPT(log, { tasks, caps }), { mode: 0o755 });
  return { bin, log };
}

/** The finished calls of the fake, in log order (the start-only lines of a killed call are kept with end null). */
export function readCalls(f: FakeTask): Call[] {
  return fs
    .readFileSync(f.log, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Call);
}

/** The capability calls (`task ci:<id>`), one per capability: the start-only lines are dropped when it finished. */
export function capCalls(f: FakeTask): Call[] {
  const calls = readCalls(f).filter((c) => c.argv[0]?.startsWith("ci:") === true);
  return calls.filter(
    (c) => c.end !== null || !calls.some((d) => d.pid === c.pid && d.end !== null),
  );
}

/** A PATH holding only the fake `task` (its shebang names Node): no host yq, python3 or docker is visible. */
export const hermeticPath = (f: FakeTask): string => f.bin;
