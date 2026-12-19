// windows-pid-reuse-fixture.ts — the drivers of the #2460 reproduction in
// scripts/tests/chroma-windows-pidfile.test.ts. A process keeps its dead parent's pid as
// PPID and Windows reuses pids within seconds. `A` spawns B0 (runs the real stop) and
// bystanders B1..B3, then exits: they all record A.pid. Batches of cheap processes run until
// one is given A.pid (the target P). Ported from the throwaway probe (scratch/2460-probe).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { waitFor } from "./windows-service-fixture.ts";

type Child = ReturnType<typeof spawn>;

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const A_SCRIPT = `const { spawn } = require("child_process"), fs = require("fs");
const dir = process.argv[2], kids = [];
for (let i = 0; i < 4; i++) {
  const c = spawn(process.execPath, [dir + "/idle.js", dir, String(i)], { detached: true, stdio: "ignore", windowsHide: true });
  c.unref();
  kids.push(c.pid);
}
fs.writeFileSync(dir + "/a.json", JSON.stringify({ a: process.pid, kids }));
setTimeout(() => process.exit(0), 300);
`;
const IDLE_SCRIPT = `const fs = require("fs"), { spawnSync } = require("child_process");
const dir = process.argv[2], i = process.argv[3];
let ran = false;
setInterval(() => {
  if (fs.existsSync(dir + "/exit")) process.exit(0);
  if (i === "0" && !ran && fs.existsSync(dir + "/go")) {
    ran = true;
    const r = spawnSync(process.execPath, [${JSON.stringify(path.join(REPO, "scripts", "stop-chroma-server.ts"))}], {
      cwd: ${JSON.stringify(REPO)}, encoding: "utf8", timeout: 60000,
      env: { ...process.env, HOME: dir + "/home", USERPROFILE: dir + "/home", MEMPALACE_CHROMA_HOST: "127.0.0.1", MEMPALACE_CHROMA_PORT: "1" },
    });
    fs.writeFileSync(dir + "/result.json", JSON.stringify({ status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr, error: r.error && String(r.error) }));
  }
}, 100);
`;
export const REUSE_BATCHES = 60;
const REUSE_BATCH_SIZE = 100;
const PING = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "PING.EXE");

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function killPid(pid: number): void {
  try {
    process.kill(pid);
  } catch {
    /* already gone */
  }
}

/** Write the drivers into `dir`, run A to completion and return A's pid and its orphans' pids. */
export async function spawnOrphans(dir: string): Promise<{ a: number; kids: number[] }> {
  fs.writeFileSync(path.join(dir, "a.js"), A_SCRIPT);
  fs.writeFileSync(path.join(dir, "idle.js"), IDLE_SCRIPT);
  const a = spawn(process.execPath, [path.join(dir, "a.js"), dir], {
    stdio: "ignore",
    windowsHide: true,
  });
  const exited = new Promise((r) => a.once("exit", r));
  const rec = await waitFor<{ a: number; kids: number[] }>(
    "A record",
    () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, "a.json"), "utf8")) as {
          a: number;
          kids: number[];
        };
      } catch {
        return null;
      }
    },
    30_000,
  );
  await exited;
  return rec;
}

/**
 * Batches of simultaneously alive cheap processes until one owns `pid`. Every spawned pid is
 * pushed to `pings` (the caller kills them); the target, when reached, is returned.
 */
export async function reusePid(
  pid: number,
  pings: number[],
): Promise<{ target: Child | null; batches: number }> {
  let target: Child | null = null;
  let batches = 0;
  while (target === null && batches < REUSE_BATCHES) {
    batches += 1;
    const batch: Child[] = [];
    for (let i = 0; i < REUSE_BATCH_SIZE; i++) {
      const c = spawn(PING, ["-n", "900", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
      c.on("error", () => {});
      batch.push(c);
      if (c.pid !== undefined) pings.push(c.pid);
    }
    await nap(150);
    target = batch.find((c) => c.pid === pid) ?? null;
    for (const c of batch) if (c !== target && c.pid !== undefined) killPid(c.pid);
    if (target === null) await nap(100);
  }
  return { target, batches };
}

export interface StopResult {
  status: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  error?: string;
}

/** Tell B0 to run the stop and wait for its recorded result. */
export async function runStopFromB0(dir: string): Promise<StopResult> {
  fs.writeFileSync(path.join(dir, "go"), "");
  const raw = await waitFor<string>(
    "the stop result",
    () => {
      try {
        return fs.readFileSync(path.join(dir, "result.json"), "utf8");
      } catch {
        return null;
      }
    },
    90_000,
  );
  return JSON.parse(raw) as StopResult;
}
