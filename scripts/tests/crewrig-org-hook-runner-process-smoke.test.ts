// crewrig-org-hook-runner-process-smoke.test.ts — regression tests of the process findings of the organization hook
// runner (spec 0324 R12): a signal to the runner ends the script it runs (S5), and the Windows taskkill is the system
// copy run from its own directory, never a bare name (S4).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import {
  CLEAN_ENV,
  SHIM,
  digestOf,
  makeCopy,
  markerOf,
  probeEnv,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The pid the probe recorded in its marker once it has started, or `undefined` when it never did. */
async function scriptPidOf(marker: string): Promise<number | undefined> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pid = markerOf(marker).find((record) => typeof record["pid"] === "number")?.["pid"];
    if (typeof pid === "number") return pid;
    await sleep(50);
  }
  return undefined;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 50) {
    if (!alive(pid)) return true;
    await sleep(50);
  }
  return !alive(pid);
}

describe("a signal to the runner ends the script it runs (spec 0324 R12, finding S5)", () => {
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    test(
      `${signal} to the runner ends the script's group, then the runner exits`,
      { skip: process.platform === "win32" },
      async () => {
        const copy = makeCopy(path.join(tmp, `signal-${signal}`), "claude", { timeout: 30 });
        const marker = path.join(tmp, `signal-${signal}.log`);
        const runner = spawn(
          process.execPath,
          [SHIM, "claude", "pre-tool", copy, digestOf(copy), "allow"],
          {
            cwd: tmp,
            env: { ...CLEAN_ENV, ...probeEnv(marker, "hang") },
            stdio: ["pipe", "ignore", "ignore"],
          },
        );
        const exited = new Promise<number | null>((resolve) =>
          runner.on("exit", (code) => resolve(code)),
        );
        runner.stdin.end(
          JSON.stringify({
            session_id: "smoke",
            cwd: tmp,
            tool_name: "Bash",
            tool_input: { command: "x" },
          }),
        );
        const scriptPid = await scriptPidOf(marker);
        try {
          assert.equal(typeof scriptPid, "number", "the probe started");
          runner.kill(signal);
          const code = await exited;
          assert.equal(await goneWithin(scriptPid as number, 3_000), true, "the script is gone");
          assert.equal(
            code,
            128 + os.constants.signals[signal],
            "the runner exits with the signal's code",
          );
        } finally {
          if (typeof scriptPid === "number") {
            try {
              process.kill(scriptPid, "SIGKILL");
            } catch {
              // the script has already ended
            }
          }
        }
      },
    );
  }
});

describe("the Windows taskkill is the system copy, run from its own directory (spec 0324 R12, finding S4)", () => {
  test("the file is under %SystemRoot%\\System32, the cwd is that directory, and no bare name is run", async () => {
    const module = (await import("../lib/org-hooks/run-script.ts")) as Record<string, unknown>;
    const taskkillCommand = module["taskkillCommand"] as
      | ((
          pid: number,
          env: Record<string, string | undefined>,
        ) => {
          file: string;
          args: readonly string[];
          cwd: string;
        })
      | undefined;
    assert.equal(typeof taskkillCommand, "function", "the path is built by taskkillCommand");
    assert.deepEqual(taskkillCommand?.(4242, { SystemRoot: "D:\\WinDir" }), {
      file: "D:\\WinDir\\System32\\taskkill.exe",
      args: ["/pid", "4242", "/T", "/F"],
      cwd: "D:\\WinDir\\System32",
    });
    assert.equal(taskkillCommand?.(7, {})?.file, "C:\\Windows\\System32\\taskkill.exe");
  });
});
