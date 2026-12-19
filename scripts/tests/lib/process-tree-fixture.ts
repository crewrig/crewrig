// process-tree-fixture.ts — the stopChroma harness of scripts/tests/service-process-tree.test.ts
// (#2460). The PID file names the TEST process (always alive, so `pidState` says "alive");
// every other pid is synthetic and `kill` is a recording seam, so nothing is ever really
// ended and the run is the same on every host.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stopChroma } from "../../lib/service/chroma-state.ts";
import { setInspectRunnerForTests } from "../../lib/service/os-inspect.ts";

export interface Row {
  pid: number;
  ppid: number;
  start?: number;
}

export interface StopRun {
  readonly status: number;
  readonly killed: number[];
  readonly out: string[];
  readonly err: string[];
  /** Whether the PID file still exists after the stop. */
  readonly kept: boolean;
}

/** Run `stopChroma({platform:"win32"})` against a faked process table, `self` being the stop's pid. */
export async function driveStop(
  rows: Row[],
  self: number,
  pidFile: number = process.pid,
): Promise<StopRun> {
  const home = mkdtempSync(join(tmpdir(), "crewrig-stop-"));
  mkdirSync(join(home, ".mempalace"));
  const pidPath = join(home, ".mempalace", "chroma-server.pid");
  writeFileSync(pidPath, `${pidFile}\n`);
  setInspectRunnerForTests(() => ({
    ok: true,
    stdout: JSON.stringify({ task: null, processes: rows }),
  }));
  const killed: number[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const status = await stopChroma({
    platform: "win32",
    env: {},
    home,
    io: { out: (l) => out.push(l), err: (l) => err.push(l) },
    kill: (pid) => void killed.push(pid),
    self,
  });
  const kept = existsSync(pidPath);
  rmSync(home, { recursive: true, force: true });
  return { status, killed, out, err, kept };
}
