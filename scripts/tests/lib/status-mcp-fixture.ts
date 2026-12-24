// status-mcp-fixture.ts — the process runner, the loopback stand-in and the isolated
// HOME shared by the status-mcp-lifecycle tests (spec 0252 requirements 15, 16, 22, 24).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { type FakeMcp, type FakeMcpOptions, startFakeMcp } from "./mcp-daemon-rig.ts";
import { freePort } from "./windows-service-fixture.ts";

export const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
export const posix = process.platform !== "win32";
export const root = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-status-mcp-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

export interface Result {
  status: number | null;
  out: string;
  ms: number;
}

export type Entry = (name: string) => [string, string[]];
export const ENTRIES: Array<[string, Entry, string | false]> = [
  // test-select: loads scripts/status-mcp-server.ts, scripts/uninstall-mcp-daemon.ts
  ["TypeScript entry", (n) => [process.execPath, [`scripts/${n}.ts`]], false],
];

/**
 * The environment of a run: the inherited one minus every MCP seam and the palace locations, plus an isolated
 * HOME. The palace locations go so that a developer's shell cannot send a test to a real palace's token.
 */
export function envOf(home: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("MEMPALACE_MCP_")) delete env[k];
  delete env["MEMPALACE_PALACE_PATH"];
  return { ...env, HOME: home, USERPROFILE: home, ...extra };
}

/** Async on purpose: the stand-in servers live in this process and must keep answering. */
export function runEntry(
  entry: Entry,
  name: string,
  home: string,
  extra: Record<string, string>,
): Promise<Result> {
  const [cmd, args] = entry(name);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: REPO, env: envOf(home, extra), windowsHide: true });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, out, ms: Date.now() - t0 });
    });
  });
}

export type Stand = FakeMcp;

/**
 * A loopback stand-in: /healthz 200, POST /mcp answers `mcpCode`. With `options.token`, the bearer of a
 * `tools/call` gets the palace answer (mcp-daemon-rig.ts `startFakeMcp`). `authSeen` lists every
 * Authorization header received on POST /mcp.
 */
export async function standIn(
  mcpCode: number,
  port?: number,
  options: FakeMcpOptions = {},
): Promise<Stand> {
  return startFakeMcp(port ?? (await freePort()), mcpCode, options);
}

export const newHome = (tag: string): string => {
  const h = fs.mkdtempSync(path.join(root, `${tag}-`));
  return h;
};
