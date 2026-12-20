// queue-only-docker-rig.ts — inspection helpers for the recorded `docker` calls and the signal driver of the
// container-mode tests of `ci:queue-only` (spec 0279 R24(i)); built on queue-only-fake-docker.ts.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  capOf,
  execOf,
  type Call,
  type FakeDocker,
  type Scenario,
} from "./queue-only-fake-docker.ts";

const HELPER = path.join(import.meta.dirname, "queue-only-fake-docker.ts");
const ENTRY = path.join(import.meta.dirname, "..", "..", "lib", "ci-pre-push", "queue-only.ts");

const NOTICE = "NOTICE: task ci:cap-notice checked no golden on darwin: Linux only.\n";
/** A merge with one failing capability (`cap-fail`) and one that prints the NOTICE of a non-Linux run (`cap-notice`). */
export const MIXED: Scenario = {
  exec: { "cap-fail": { code: 1, out: "boom\n" }, "cap-notice": { out: NOTICE } },
};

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

const until = async (pred: () => boolean): Promise<void> => {
  const deadline = Date.now() + 15000;
  while (!pred() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
};

/**
 * Runs `queueOnlyMain` as a subprocess and sends `signal` (SIGINT by default) once `during` is reached: a capability
 * hanging in exec (`exec`, the default) or the `docker run` in flight (`start`, needs the scenario `runHold`). The
 * driver's console lines come back in `out`; a held `docker run` is released only after the handler has logged the
 * interrupt, so the removal is tested while the create is still in flight.
 */
export async function interrupted(
  fd: FakeDocker,
  repoDir: string,
  opts: { signal?: NodeJS.Signals; during?: "exec" | "start" } = {},
): Promise<{ code: number | null; out: string }> {
  const signal = opts.signal ?? "SIGINT";
  const driver = path.join(fd.root, "driver.mjs");
  fs.writeFileSync(
    driver,
    `const c = JSON.parse(process.argv[2]);
const { queueOnlyMain } = await import(c.entry);
const { queueProbes } = await import(c.helper);
const code = await queueOnlyMain(c.argv, { cwd: c.cwd, env: c.env, probes: queueProbes(), out: (l) => process.stdout.write(l + "\\n"), err: () => {}, logDir: () => c.logDir });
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
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  let out = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  const closed = new Promise<number | null>((resolve) =>
    child.on("close", (code) => resolve(code)),
  );
  await until(() => (opts.during === "start" ? fd.runStarted() : fd.hangStarted()));
  child.kill(signal);
  await until(() => out.includes(`interrupted by ${signal}`));
  fs.writeFileSync(path.join(fd.root, "release"), "");
  return { code: await closed, out };
}
