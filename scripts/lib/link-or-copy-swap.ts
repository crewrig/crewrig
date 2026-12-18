// link-or-copy-swap.ts — the staged swap of spec 0255 R14, R16: a copy or a link is built under a
// sibling staging name, then swapped in so a failure never destroys the old destination. Also the
// private stage of spec 0255 delta-05 R35 (`placeMasked`): a copy built in a 0700 directory beside the
// destination, masked, then swapped in. Synchronous, standard library only, prints nothing.

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The file-system calls the swap makes: a test injects a failing one (rollback, retry). */
export interface SwapFs {
  readonly lstatSync: (p: string) => fs.Stats;
  readonly mkdirSync: (p: string, o: { recursive: true }) => unknown;
  readonly renameSync: (from: string, to: string) => void;
  readonly rmSync: (
    p: string,
    o: { recursive: true; force: true; maxRetries?: number; retryDelay?: number },
  ) => void;
}

export interface SwapOptions {
  readonly fsImpl?: SwapFs;
  /** Defaults to `process.platform`; the rename retry only runs on `win32`. */
  readonly platform?: string;
  /** Blocking sleep in milliseconds; injectable so a test needs no real delay. */
  readonly sleep?: (ms: number) => void;
}

/** Attempts and spacing of a Windows rename that fails with `EPERM`/`EBUSY` (R16). */
export const RENAME_ATTEMPTS = 5;
export const RENAME_DELAY_MS = 50;
/** Attempts and spacing of a Windows removal of a stage that a busy file keeps (`rmSync` retries). */
export const REMOVE_RETRIES = 5;
export const REMOVE_RETRY_DELAY_MS = 50;
/** A stage modified more recently than this may be a concurrent run's live stage: kept by the sweep. */
export const STALE_STAGE_AGE_MS = 10 * 60 * 1000;

const realFs: SwapFs = {
  lstatSync: (p) => fs.lstatSync(p),
  mkdirSync: (p, o) => fs.mkdirSync(p, o),
  renameSync: (a, b) => fs.renameSync(a, b),
  rmSync: (p, o) => fs.rmSync(p, o),
};

function errCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "";
}

function blockingSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function beside(dest: string, infix: string): string {
  const abs = path.resolve(dest);
  const hex = randomBytes(6).toString("hex");
  return path.join(path.dirname(abs), `.${path.basename(abs)}.${infix}-${hex}`);
}

/** `.<name>.crewrig-tmp-<hex>` beside `dest`: same directory, hence same volume. Created by no one. */
export function stagedName(dest: string): string {
  return beside(dest, "crewrig-tmp");
}

/** Rename with the bounded Windows retry; after the last attempt the last error is thrown. */
export function renameRetry(from: string, to: string, opts: SwapOptions = {}): void {
  const f = opts.fsImpl ?? realFs;
  const retry = (opts.platform ?? process.platform) === "win32";
  const sleep = opts.sleep ?? blockingSleep;
  for (let attempt = 1; ; attempt++) {
    try {
      f.renameSync(from, to);
      return;
    } catch (error) {
      const busy = errCode(error) === "EPERM" || errCode(error) === "EBUSY";
      if (!retry || !busy || attempt >= RENAME_ATTEMPTS) throw error;
      sleep(RENAME_DELAY_MS);
    }
  }
}

/** Remove a leftover stage (file, directory or link, never followed); errors are ignored. */
export function discardStage(stage: string, opts: SwapOptions = {}): void {
  const retry = (opts.platform ?? process.platform) === "win32";
  try {
    (opts.fsImpl ?? realFs).rmSync(stage, {
      recursive: true,
      force: true,
      ...(retry ? { maxRetries: REMOVE_RETRIES, retryDelay: REMOVE_RETRY_DELAY_MS } : {}),
    });
  } catch {
    // a cleanup path: the caller already has the error that matters
  }
}

function existing(f: SwapFs, p: string): fs.Stats | null {
  try {
    return f.lstatSync(p);
  } catch (error) {
    if (errCode(error) === "ENOENT") return null;
    throw error;
  }
}

/**
 * Put `stage` at `dest`. Returns what was there: `"absent"`, `"symlink"` (dangling included, removed
 * as a link only) or `"other"` (file or directory). The old entry is renamed aside to
 * `.<name>.old-<hex>`, the stage renamed in, the old one deleted (best effort once the new entry is
 * in place); when the second rename fails the first is rolled back. On any failure the stage is
 * removed and the old entry is intact (or its aside path is in the thrown message when the rollback
 * itself failed). `dest` is inspected with `lstat`, never `existsSync`.
 */
export function swapIn(
  stage: string,
  dest: string,
  opts: SwapOptions = {},
): "absent" | "symlink" | "other" {
  const f = opts.fsImpl ?? realFs;
  try {
    f.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
    const old = existing(f, dest);
    if (old === null) {
      renameRetry(stage, dest, opts);
      return "absent";
    }
    const aside = beside(dest, "old");
    renameRetry(dest, aside, opts);
    try {
      renameRetry(stage, dest, opts);
    } catch (error) {
      try {
        renameRetry(aside, dest, opts);
      } catch (rollback) {
        throw new Error(
          `could not place '${dest}' and could not restore it: the previous entry is at '${aside}'`,
          { cause: rollback },
        );
      }
      throw error;
    }
    discardStage(aside, opts);
    return old.isSymbolicLink() ? "symlink" : "other";
  } catch (error) {
    discardStage(stage, opts);
    throw error;
  }
}

/** Whether a real directory (not a link to one) sits at `dest`. */
export function isRealDirectory(dest: string): boolean {
  return fs.lstatSync(dest, { throwIfNoEntry: false })?.isDirectory() === true;
}

/**
 * Gives every real directory under `p` owner rwx before a private stage is removed: a read-only
 * source directory keeps its mode inside the stage, and removing its entries needs the write bit.
 * Each directory is opened with O_NOFOLLOW and chmod-ed through its descriptor to the fixed mode
 * 0700, so a link or a swapped path is never chmod-ed. The listing is taken by path, so it is read
 * only while the path still names the directory just chmod-ed. A child that is a file or a link
 * fails its open and is skipped. A no-op where the flags or POSIX modes do not exist (win32).
 * Errors are ignored, as in `discardStage`.
 */
function ownerWritable(p: string): void {
  const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = fs.constants;
  if (process.platform === "win32" || O_DIRECTORY === undefined || O_NOFOLLOW === undefined) return;
  try {
    let names: string[] = [];
    const fd = fs.openSync(p, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      const opened = fs.fstatSync(fd);
      if (!opened.isDirectory()) return;
      fs.fchmodSync(fd, 0o700);
      const named = fs.lstatSync(p);
      if (named.dev !== opened.dev || named.ino !== opened.ino) return;
      names = fs.readdirSync(p);
    } finally {
      fs.closeSync(fd);
    }
    for (const name of names) ownerWritable(path.join(p, name));
  } catch {
    // a cleanup path: the removal that follows reports what it cannot remove
  }
}

/**
 * Removes the stages a killed run left beside `target`: real directories named exactly
 * `.<basename>.crewrig-stage-` + the six characters `fs.mkdtempSync` appends, owned by the running
 * user (POSIX) and last modified more than STALE_STAGE_AGE_MS ago, so a concurrent run's live stage
 * is kept. A link or a file of that name is never touched. An unreadable parent skips the sweep.
 */
function sweepStaleStages(target: string, opts: SwapOptions = {}): void {
  const dir = path.dirname(target);
  const prefix = `.${path.basename(target)}.crewrig-stage-`;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    // a writable but unreadable parent must not fail a placement that used to succeed
    return;
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  for (const name of names) {
    if (!name.startsWith(prefix) || !/^[A-Za-z0-9]{6}$/.test(name.slice(prefix.length))) continue;
    const entry = path.join(dir, name);
    const st = fs.lstatSync(entry, { throwIfNoEntry: false });
    if (!st?.isDirectory()) continue;
    if (uid !== undefined && st.uid !== uid) continue;
    if (Date.now() - st.mtimeMs < STALE_STAGE_AGE_MS) continue;
    ownerWritable(entry);
    discardStage(entry, opts);
  }
}

/** The options of `placeMasked`: the swap's platform and file-system seams, and a test seam. */
export interface PlaceMaskedOptions {
  readonly swap?: SwapOptions;
  /** Test seam: called with the masked entry inside its private stage, just before the swap. */
  readonly onStaged?: (staged: string) => void;
}

/**
 * Builds `dest` inside a private stage and swaps in only the masked result (spec 0255 delta-05 R35).
 * The stage is a directory created by fs.mkdtempSync beside dest, named
 * `.<basename(dest)>.crewrig-stage-XXXXXX` (mode 0700). Stages a killed run left behind are swept
 * first, only those owned by the running user and last modified more than STALE_STAGE_AGE_MS ago: a
 * fresh stage may be a concurrent run's live one and is left alone. `build(staged)` writes the entry
 * at `staged` = path.join(stageDir, basename(dest)); then maskCopiedTree(src, staged) masks it,
 * `opts.onStaged` observes it, and swapIn(staged, dest) puts
 * it at dest (a symbolic link at dest is replaced, never written through). The stage directory is
 * always removed; if build, the mask or the swap throws, the error propagates and nothing new
 * reaches dest.
 */
export function placeMasked(
  src: string,
  dest: string,
  build: (staged: string) => void,
  opts: PlaceMaskedOptions = {},
): void {
  const target = path.resolve(dest);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  sweepStaleStages(target, opts.swap);
  const stageDir = fs.mkdtempSync(
    path.join(path.dirname(target), `.${path.basename(target)}.crewrig-stage-`),
  );
  try {
    const staged = path.join(stageDir, path.basename(target));
    build(staged);
    maskCopiedTree(src, staged);
    opts.onStaged?.(staged);
    swapIn(staged, target, opts.swap);
  } finally {
    ownerWritable(stageDir);
    discardStage(stageDir, opts.swap);
  }
}

/**
 * The source counterpart's mode `& 0o755`. A counterpart that cannot be stat-ed (the source is
 * absent) gives the placed entry's own mode `& 0o755`, which drops the same write bits.
 */
function maskedSourceMode(src: string, placed: fs.Stats): number {
  try {
    return fs.statSync(src).mode & 0o755;
  } catch {
    return placed.mode & 0o755;
  }
}

/**
 * Masks a tree a writer has just placed at `dest` (spec 0255 delta-05 R35): each file and
 * directory, the root included, takes the mode of its source counterpart `& 0o755`, so no group or
 * other write bit survives. A symbolic link is left as is and never descended into, so no `chmod`
 * follows a link to its target. Children are masked before their directory.
 */
function maskCopiedTree(src: string, dest: string): void {
  const placed = fs.lstatSync(dest);
  if (placed.isSymbolicLink()) return;
  if (placed.isDirectory()) {
    for (const name of fs.readdirSync(dest))
      maskCopiedTree(path.join(src, name), path.join(dest, name));
  }
  fs.chmodSync(dest, maskedSourceMode(src, placed));
}
