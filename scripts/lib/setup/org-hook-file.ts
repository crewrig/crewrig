// org-hook-file.ts — reading and writing the hook file of a CLI for the organization hooks (spec 0324 R9, R17). The file
// is an operator's: it is never read or written through a link, a file that a rewrite would change (a duplicate key, a
// number JavaScript respells) is read for a digest and never written, and a write comes after a backup that succeeded. The
// Copilot CLI file is setup's own, so it goes when nothing but its skeleton is left.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import {
  backupFile,
  LossyJsonError,
  readJsonConfig,
  writeJsonConfig,
  type JsonObject,
} from "../hook-config.ts";
import type { Cli, Io } from "./context.ts";
import { guardedPath } from "./install-record-remove.ts";
import type { HookTarget } from "./org-hook-entries.ts";

export interface HookFileCtx {
  readonly home: string;
  readonly cli: Cli;
  readonly io: Pick<Io, "out" | "err">;
}

/**
 * A parsed hook file. `refusal` is set when a rewrite would change something in it: such a document is good for a digest,
 * never for a write.
 */
interface Parsed {
  readonly doc: JsonObject;
  readonly refusal?: string;
}

/** What can be read of a hook file: its document, or why there is none. */
export type Reading =
  | ({ readonly kind: "read" } & Parsed)
  | { readonly kind: "absent" }
  | { readonly kind: "unsafe" }
  | { readonly kind: "unreadable"; readonly reason: string };

function parse(file: string): Parsed | null {
  try {
    return readJsonConfig(file, { lossless: true });
  } catch (error) {
    if (!(error instanceof LossyJsonError)) throw error;
    const plain = readJsonConfig(file);
    return plain === null ? null : { doc: plain.doc, refusal: error.message };
  }
}

/** The message of `error`, with its control characters escaped. */
export const messageOf = (error: unknown): string =>
  escapeControl(error instanceof Error ? error.message : String(error));

const absolute = (home: string, target: HookTarget): string =>
  path.join(home, ...target.file.split("/"));

/** Read the hook file of `target` under `home`, never through a link. */
export function readHookFile(home: string, target: HookTarget): Reading {
  const file = guardedPath(home, target.file);
  if (file === undefined)
    return { kind: fs.existsSync(path.dirname(absolute(home, target))) ? "unsafe" : "absent" };
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return { kind: "absent" };
    if (!stat.isFile()) return { kind: "unsafe" };
    const parsed = parse(file);
    return parsed === null ? { kind: "absent" } : { kind: "read", ...parsed };
  } catch (error) {
    return { kind: "unreadable", reason: messageOf(error) };
  }
}

/** Whether nothing is left of the Copilot CLI file, which is setup's own (`version` and an empty `hooks`). */
function isBare(target: HookTarget, doc: JsonObject): boolean {
  if (target.shape !== "flat") return false;
  const hooks = doc["hooks"];
  const empty = typeof hooks === "object" && hooks !== null && Object.keys(hooks).length === 0;
  return empty && Object.keys(doc).every((key) => key === "version" || key === "hooks");
}

/**
 * Write `doc` over the hook file of `target`, which `readHookFile` has just read or found absent, after a backup; remove
 * the file when only setup's own skeleton is left. Returns whether it was done: a file with no backup is left as it is.
 */
export function writeHookFile(
  ctx: HookFileCtx,
  target: HookTarget,
  doc: JsonObject,
  was: "read" | "absent",
): boolean {
  const file = absolute(ctx.home, target);
  const backup = backupFile(file, { warn: ctx.io.err });
  if (backup.status !== (was === "read" ? "made" : "absent")) {
    ctx.io.err(`  ERROR: could not back up ${escapeControl(file)}; leaving it untouched.`);
    return false;
  }
  if (backup.status === "made")
    ctx.io.out(`  Backed up: ${path.basename(file)} -> ${path.basename(backup.path)}`);
  if (isBare(target, doc)) fs.rmSync(file, { force: true });
  else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJsonConfig(file, doc);
  }
  return true;
}
