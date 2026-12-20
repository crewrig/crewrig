// queue-only-docker-rig.ts — inspection helpers for the recorded `docker` calls and the SIGINT driver of the
// container-mode tests of `ci:queue-only` (spec 0279 R24(i)); built on queue-only-fake-docker.ts.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { capOf, execOf, type Call, type FakeDocker } from "./queue-only-fake-docker.ts";

const HELPER = path.join(import.meta.dirname, "queue-only-fake-docker.ts");
const ENTRY = path.join(import.meta.dirname, "..", "..", "lib", "ci-pre-push", "queue-only.ts");

export const subs = (calls: readonly Call[]): string[] => calls.map((c) => c.argv[0] ?? "");
export const execs = (calls: readonly Call[]): Call[] => calls.filter((c) => capOf(c) !== null);
export const gitCmds = (calls: readonly Call[]): string[] =>
  calls.flatMap((c) => {
    const e = execOf(c);
    return e?.cmd[0] === "git"
      ? [e.cmd.filter((a, i, all) => a !== "-c" && all[i - 1] !== "-c").join(" ")]
      : [];
  });
export const indexOf = (calls: readonly Call[], pred: (c: Call) => boolean): number =>
  calls.findIndex(pred);
export const hasCmd = (c: Call, ...words: string[]): boolean => {
  const cmd = execOf(c)?.cmd ?? [];
  return words.every((w) => cmd.includes(w));
};

/** Runs `queueOnlyMain` as a subprocess, interrupts it while one capability hangs, and returns its exit code. */
export async function interrupted(fd: FakeDocker, repoDir: string): Promise<number | null> {
  const driver = path.join(fd.root, "driver.mjs");
  fs.writeFileSync(
    driver,
    `const c = JSON.parse(process.argv[2]);
const { queueOnlyMain } = await import(c.entry);
const { queueProbes } = await import(c.helper);
const code = await queueOnlyMain(c.argv, { cwd: c.cwd, env: c.env, probes: queueProbes(), out: () => {}, err: () => {}, logDir: () => c.logDir });
process.exit(code);
`,
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const cfg = {
    entry: `file://${ENTRY}`,
    helper: `file://${HELPER}`,
    cwd: repoDir,
    argv: ["--linux", "--jobs", "1"],
    env: fd.env({ CREWRIG_PRE_PUSH_BASE: "main" }),
    logDir: fs.mkdtempSync(path.join(fd.root, "logs-")),
  };
  const child = spawn(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", driver, JSON.stringify(cfg)],
    {
      env,
      stdio: "ignore",
    },
  );
  const closed = new Promise<number | null>((resolve) =>
    child.on("close", (code) => resolve(code)),
  );
  const deadline = Date.now() + 15000;
  while (!fd.hangStarted() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  child.kill("SIGINT");
  return closed;
}
