// definitions.ts — where the scheduled job's definition goes, how it is written, and which backend
// serves a platform (spec 0258 requirement 15).
//
// A repetition of the primitives of the CrewRig service layer that the calendar job needs; a
// conformance test runs both copies on the same inputs.

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { servicePlatform } from "./manager.ts";

export type BackendKind = "launchd" | "systemd" | "schtasks";

/** Write `data` to `target` through a random temp sibling and a rename. */
export function writeStaged(target: string, data: string | Buffer, mode: number): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const staging = `${target}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(staging, data, { flag: "wx", mode });
    if (servicePlatform() !== "win32") chmodSync(staging, mode);
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { force: true });
    throw error;
  }
}

/** `~/Library/LaunchAgents/<label>.plist`. */
export function plistPathFor(names: { readonly label: string }, home: string): string {
  return path.join(home, "Library", "LaunchAgents", `${names.label}.plist`);
}

/** `~/.config/systemd/user/<unit>.service`. */
export function unitPathFor(names: { readonly unit: string }, home: string): string {
  return path.join(home, ".config", "systemd", "user", `${names.unit}.service`);
}

export const WINDOWS_TASK_FOLDER = "\\CrewRig";

const LEAF_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * `\CrewRig\<leaf>`. A leaf with a path separator, a space or any other character outside
 * `[A-Za-z0-9._-]` would name another task or escape the folder, so it is refused.
 */
export function windowsTaskPath(leaf: string): string {
  if (!LEAF_RE.test(leaf)) {
    throw new RangeError(`invalid Windows Task Scheduler name: ${JSON.stringify(leaf)}`);
  }
  return `${WINDOWS_TASK_FOLDER}\\${leaf}`;
}

/** The shell's wording (the daemon backends' message), exit status 1. */
export const UNSUPPORTED_OS_MESSAGE =
  "MCP daemon: unsupported OS — manage the supervisor unit manually.";

export class UnsupportedOsError extends Error {
  readonly platform: string;
  constructor(platform: string) {
    super(UNSUPPORTED_OS_MESSAGE);
    this.name = "UnsupportedOsError";
    this.platform = platform;
  }
}

/** The backend of a `process.platform` value, or `null` for an unsupported one. */
export function backendKindFor(platform: string): BackendKind | null {
  switch (platform) {
    case "darwin":
      return "launchd";
    case "linux":
      return "systemd";
    case "win32":
      return "schtasks";
    default:
      return null;
  }
}
