// home-backup.ts — the backups of a setup run (spec 0256 R46 c to g, spec 0061 R10). Before a refresh deletes, or a
// placement overwrites, a file CrewRig did not write, a copy goes to `~/.crewrig/backups/<cli>/<YYYYMMDD-HHMMSS>[.NN]/`,
// a directory outside every one a CLI loads. The copy keeps the base name, the content and the mode of a file; a link is
// copied as a link with its text, never followed. Nothing is pruned. The one helper that protects `AGENTS.md`
// (steps-agy.ts) and the organization policies (tier-authored.ts). Layer 1: node built-ins and repository modules only.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { Cli, Io } from "./context.ts";
import { stamp } from "./backup.ts";
import { isUnchanged } from "./rule-digests.ts";
import { failClosed } from "./steps.ts";

/** What a backup reads: the HOME of the run, the CLI whose directory holds it, and the output of the run. */
export interface BackupCtx {
  readonly home: string;
  readonly cli: Cli;
  readonly io: Io;
}

/** The new backup directory of one run: `<stamp>`, or `<stamp>.NN` after a same-second collision (`.01` to `.99`). */
function makeDirectory(root: string, when: Date): string {
  const base = path.join(root, stamp(when));
  for (let n = 0; n <= 99; n++) {
    const dir = n === 0 ? base : `${base}.${String(n).padStart(2, "0")}`;
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(`no free backup name for ${stamp(when)} after 99 same-second collisions`);
}

/** One copy: a link is recreated from its text, a file is created exclusively and keeps its mode. */
function copyOne(source: string, copy: string): void {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(source), copy);
  } else if (stat.isFile()) {
    fs.copyFileSync(source, copy, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(copy, stat.mode & 0o777);
  } else {
    throw new Error("not a regular file or a link");
  }
}

/**
 * Copy each of `files` (regular files or links, from one directory) into one new backup directory under its base name, and
 * print `  Backed up: <file> -> <copy>` for each. Returns the directory. A failure exits 1 (failClosed) and names the file: the
 * caller therefore copies everything before it deletes or overwrites anything. `now` is the clock (the real one by default).
 */
export function backUpFiles(
  ctx: BackupCtx,
  files: readonly string[],
  now: () => Date = () => new Date(),
): string {
  const root = path.join(ctx.home, ".crewrig", "backups", ctx.cli);
  const named = files.map((file) => escapeControl(file)).join(", ");
  const dir = failClosed(
    ctx.io,
    `cannot back up ${named}: cannot create a backup directory in ${escapeControl(root)}`,
    () => {
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      return makeDirectory(root, now());
    },
  );
  for (const file of files) {
    const copy = path.join(dir, path.basename(file));
    failClosed(ctx.io, `cannot back up ${escapeControl(file)}`, () => copyOne(file, copy));
    ctx.io.out(`  Backed up: ${escapeControl(file)} -> ${escapeControl(copy)}`);
  }
  return dir;
}

/** Whether the regular file `file` already holds `bytes`. */
function holdsBytes(file: string, bytes: Buffer | undefined): boolean {
  if (bytes === undefined) return false;
  try {
    return fs.readFileSync(file).equals(bytes);
  } catch {
    return false;
  }
}

/**
 * Back `file` up before a setup overwrites it with `bytes` (the new content; `undefined` when unknown). Nothing is copied when
 * the file is absent, is neither a file nor a link, still has its recorded digest, or (a regular file) already holds `bytes`.
 * Otherwise `backUpFiles` runs, and its failure exits 1 before the overwrite.
 */
export function protectBeforeWrite(
  ctx: BackupCtx,
  file: string,
  bytes: Buffer | undefined,
  now?: () => Date,
): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return;
  }
  if (!stat.isFile() && !stat.isSymbolicLink()) return;
  if (isUnchanged(ctx, file)) return;
  if (stat.isFile() && holdsBytes(file, bytes)) return;
  backUpFiles(ctx, [file], now);
}
