// Shared harness of the Chroma installer tests (setup-chroma-install*.test.ts): a sandbox repository
// stand-in, a home and venv per run, a recording Spawner, a fake health clock and a recording stand-in
// for the detached start. No service manager is ever run.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { ChromaInstallSeams } from "../../lib/setup/chroma-install.ts";
import type { ChromaInstallArgs } from "../../lib/setup/chroma-types.ts";
import type { SpawnResult, Spawner } from "../../lib/setup/context.ts";
import type { StartOptions } from "../../lib/service/chroma-launch.ts";
import { plantSystemctl } from "./service-bin-stub.ts";

const realRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const posix = process.platform !== "win32";
export const LABEL = "com.mempalace.chroma-server";
export const UNIT = "mempalace-chroma-server";
/** The sandbox of the running test file: its root and the repository stand-in. */
export const sandbox = { root: "", repoDir: "" };

/** Register the before/after hooks that create and remove the sandbox of one test file. */
export function useSandbox(): void {
  before(() => {
    const root = mkdtempSync(path.join(os.tmpdir(), "chroma-install-"));
    const repoDir = path.join(root, "repo");
    sandbox.root = root;
    sandbox.repoDir = repoDir;
    for (const rel of [`config/systemd/${UNIT}.service`, `config/launchd/${LABEL}.plist`]) {
      mkdirSync(path.dirname(path.join(repoDir, rel)), { recursive: true });
      writeFileSync(path.join(repoDir, rel), readFileSync(path.join(realRepo, rel)));
    }
    mkdirSync(path.join(repoDir, "scripts", "lib"), { recursive: true });
    writeFileSync(path.join(repoDir, "scripts", "tls-exec.ts"), "\n");
  });
  after(() => rmSync(sandbox.root, { recursive: true, force: true }));
}

export interface Run {
  readonly args: ChromaInstallArgs;
  readonly out: string[];
  readonly err: string[];
  readonly calls: string[][];
  readonly home: string;
}

/** A sandbox home, a venv, a recording spawner and the platform seam. `listing` is `launchctl list`. */
export function setup(
  opts: {
    platform?: string;
    chroma?: boolean;
    listing?: string;
    fail?: string;
    /** A call that includes `match` ends with this status and stderr (127 = the spawner's "cannot run"). */
    answer?: { match: string; status: number; stderr?: string };
  } = {},
): Run {
  const { root, repoDir } = sandbox;
  const home = mkdtempSync(path.join(root, "home-"));
  const venv = path.join(root, `venv-${path.basename(home)}`, "bin");
  mkdirSync(venv, { recursive: true });
  const python = path.join(venv, "python");
  if (opts.chroma !== false) {
    writeFileSync(path.join(venv, "chroma"), "#!/bin/sh\n");
    chmodSync(path.join(venv, "chroma"), 0o755);
  }
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[][] = [];
  const spawn: Spawner = (argv): SpawnResult => {
    calls.push([...argv]);
    const failing = opts.fail !== undefined && argv.includes(opts.fail);
    const stdout = argv[1] === "list" ? (opts.listing ?? "") : "";
    if (opts.answer !== undefined && argv.includes(opts.answer.match)) {
      return { status: opts.answer.status, stdout, stderr: opts.answer.stderr ?? "" };
    }
    return { status: failing ? 1 : 0, stdout, stderr: "" };
  };
  const env: Record<string, string> = {};
  if (opts.platform !== undefined) env["CREWRIG_TEST_SERVICE_PLATFORM"] = opts.platform;
  env["CREWRIG_TEST_SERVICE_BIN_DIR"] = plantSystemctl(
    path.join(root, `bin-${path.basename(home)}`),
  );
  const io = {
    out: (l: string) => void out.push(l),
    err: (l: string) => void err.push(l),
    errRaw: () => {},
  };
  const ctx = { io, env, platform: process.platform, home, repoDir };
  return { args: { ctx, spawn, python }, out, err, calls, home };
}

/** A fake clock: every sleep advances it; `probes` counts the health calls. */
export function clock(healthyAfter: number) {
  let t = 0;
  let probes = 0;
  const seams: ChromaInstallSeams = {
    now: () => t,
    sleep: async (ms) => void (t += ms),
    health: async (sink) => {
      probes += 1;
      const ok = probes > healthyAfter;
      sink.out(ok ? "chroma server: HEALTHY" : "chroma server: NOT RUNNING (no PID file)");
      return ok;
    },
  };
  return { seams, probes: () => probes };
}

/** A recording stand-in for the detached start; `status` is what `startChroma` would return. */
export function detached(status = 0) {
  const seen: StartOptions[] = [];
  return {
    seen,
    start: async (options: StartOptions): Promise<number> => (seen.push(options), status),
  };
}

export const HEADER = ["", "Installing shared ChromaDB HTTP daemon supervisor (issue #98)..."];
export const posixTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !posix }, fn);
