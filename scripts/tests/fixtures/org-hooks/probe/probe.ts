// probe.ts — the measurement script of the organization hook runner probe (spec 0324 R11; the runbook
// docs/runbooks/org-hook-runner-probe.md). It is not an organization hook. A hook copy holds it as `probe.mjs`, made by
// stripping the types with Node.js (`module.stripTypeScriptTypes`, see the runbook): the ratchet admits no new JavaScript
// file, so the repository keeps only this TypeScript source, which the type check covers.
//
// Each run appends one JSON line to the marker file: the event, the CLI, the working directory, the tool class and
// name, and the mode. It never records the command, a tool argument or the standard input (spec 0324 R19).
//
// Mode, from ORG_HOOK_PROBE_MODE in the environment of the CLI that runs the hook (default `allow`):
//   allow     {"decision": "allow"} on stdout, exit 0
//   silent    empty stdout, exit 0
//   deny      {"decision": "deny", "reason": ...} on stdout, exit 0
//   garbage   a line that is not a verdict, exit 0
//   throw     exit status 3
//   hang      never ends: the runner's timeout must kill it
//   flood     writes past the runner's output bound
//   orphan    starts a child that never ends, records its pid in the marker, then hangs
//   escape    starts a detached child that inherits stdout and ends after 15 s, records its pid, then hangs
//   escape-flood  as escape, then writes past the runner's output bound and exits 0
//   background    starts a child that inherits stdout and ends after 15 s, records its pid, writes a deny
//                 verdict and exits 0 while the child still holds stdout
// Marker file, from ORG_HOOK_PROBE_MARKER (default: crewrig-org-hook-probe.log in the temporary directory).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mode = process.env["ORG_HOOK_PROBE_MODE"] ?? "allow";
const markerPath =
  process.env["ORG_HOOK_PROBE_MARKER"] ?? path.join(os.tmpdir(), "crewrig-org-hook-probe.log");

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mark(fields: Record<string, unknown>): void {
  fs.appendFileSync(
    markerPath,
    `${JSON.stringify({ at: new Date().toISOString(), mode, ...fields })}\n`,
  );
}

/** A child that inherits this process's stdout and ends after 15 s; unref'd, so the probe does not wait for it. */
function inheritingChild(detached: boolean): number | undefined {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 15000)"], {
    detached,
    stdio: ["ignore", "inherit", "ignore"],
  });
  child.unref();
  return child.pid;
}

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  let input: Record<string, unknown> = {};
  try {
    input = record(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
  } catch {
    input = {};
  }
  const tool = record(input["tool"]);
  mark({
    pid: process.pid,
    event: input["event"],
    cli: input["cli"],
    cwd: input["cwd"],
    toolKind: tool["kind"],
    toolName: tool["name"],
    version: process.version,
  });

  switch (mode) {
    case "silent":
      return;
    case "deny":
      process.stdout.write(
        `${JSON.stringify({ decision: "deny", reason: "org-hook probe: denied by mode deny" })}\n`,
      );
      return;
    case "garbage":
      process.stdout.write("this is not a verdict\n");
      return;
    case "throw":
      process.exitCode = 3;
      return;
    case "hang":
      setInterval(() => undefined, 1000);
      return;
    case "flood":
      process.stdout.write("x".repeat(1024 * 1024));
      return;
    case "orphan": {
      const child = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], {
        stdio: "ignore",
      });
      mark({ childPid: child.pid });
      setInterval(() => undefined, 1000);
      return;
    }
    case "escape":
      mark({ childPid: inheritingChild(true) });
      setTimeout(() => undefined, 20_000);
      return;
    case "escape-flood":
      mark({ childPid: inheritingChild(true) });
      process.stdout.write("x".repeat(1024 * 1024));
      return;
    case "background":
      mark({ childPid: inheritingChild(false) });
      process.stdout.write(
        `${JSON.stringify({ decision: "deny", reason: "org-hook probe: denied by mode background" })}\n`,
      );
      return;
    default:
      process.stdout.write(`${JSON.stringify({ decision: "allow" })}\n`);
  }
}

void main();
