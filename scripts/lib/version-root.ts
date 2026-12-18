// version-root.ts — whether the running framework is a checkout or an archive (spec 0319 R11 b). A version root that holds a
// Taskfile.yml is a checkout of the framework; the archive ships none. This file is the whole decision: scripts/lib/runtime-command.ts
// re-exports it for the messages of the modules, and hooks/worktree-git-guard.ts loads it alone in its slow path, so the hook's
// closure gains no table of task forms. The archive root is `type: module`, so this file is ESM like every other shipped module.

import { existsSync } from "node:fs";
import path from "node:path";

/** The version root of the running framework: this file sits in scripts/lib, two directories below the root. */
export const RUNNING_VERSION_ROOT: string = path.resolve(import.meta.dirname, "..", "..");

/**
 * Whether `versionRoot` is a checkout of the framework (it holds a Taskfile.yml) rather than an archive. A checkout
 * keeps every message as it was; an archive has no task form, so a message names its launcher form or drops a path that
 * the archive does not ship (spec 0319 R11).
 */
export function isCheckout(versionRoot: string = RUNNING_VERSION_ROOT): boolean {
  return existsSync(path.join(versionRoot, "Taskfile.yml"));
}
