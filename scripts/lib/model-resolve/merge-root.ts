// merge-root.ts — the merge root, its ownership guard, the content digest and cleanup.
//
// Twins of the retired model-resolve.sh `_mapping_merge_root` (:115), `_mapping_sha256` (:134)
// and `mapping_merge_cleanup` (:506), plus the filesystem tests of `_merge_mapping`
// (:402, :409, :410: `-e`, `-O`, `mkdir -p -m 700`). Spec 0199 R26-R28, D11; spec
// 0250 R20. R2 (spec 0250): this slice moved only because the step (b) build
// depends on it, not as precedent for the other consumers of the library.
//
// The root is `MAPPING_MERGE_DIR` with one trailing slash removed, else a directory
// made by `mkdtemp` under `<TMPDIR or the platform temporary directory>/
// crewrig-mapping-<pid>-`: private (0700) and unpredictable, so no other user can
// pre-create it or plant a link in its place (issue #2273). `mappingMergeRoot` is the
// pure derivation (the `mkdtemp` prefix, or the explicit directory); the directory
// actually made is remembered for the process, so the merge happens once per root and
// `mappingMergeCleanup` removes it, and only when the library derived it (D11).
// Every existence and ownership check is an `lstat`: a link is never followed or used.
// The parent directory (TMPDIR, or the parent of MAPPING_MERGE_DIR) is trusted: a sticky or
// user-private one is the caller's responsibility.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { ResolveContext } from "./types.ts";

/** Join path parts: `/` on POSIX (byte parity with the shell, trailing slashes kept), native on win32. */
export function pathJoin(platform: NodeJS.Platform, ...parts: string[]): string {
  return platform === "win32" ? path.join(...parts) : parts.join("/");
}

/** `[ -f path ]`: a regular file, symbolic links followed. */
export function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function withoutOneSlash(text: string): string {
  return text.endsWith("/") ? text.slice(0, -1) : text;
}

/** `_mapping_merge_root`: pure, no side effect. For a derived root this is the `mkdtemp` prefix, without its random suffix. */
export function mappingMergeRoot(ctx: ResolveContext): string {
  const dir = ctx.env["MAPPING_MERGE_DIR"];
  if (dir !== undefined && dir !== "") return withoutOneSlash(dir);
  const tmp = ctx.env["TMPDIR"];
  const base = withoutOneSlash(tmp !== undefined && tmp !== "" ? tmp : ctx.tmpdir);
  return pathJoin(ctx.platform, base, `crewrig-mapping-${ctx.pid}`);
}

/** The directory `mkdtemp` made for each derived prefix in this process (the prefix carries the pid). */
const madeRoots = new Map<string, string>();

/** `mapping_merge_cleanup`: removes only a root the library derived (D11); never throws. */
export function mappingMergeCleanup(ctx: ResolveContext): void {
  const dir = ctx.env["MAPPING_MERGE_DIR"];
  if (dir !== undefined && dir !== "") return;
  const prefix = mappingMergeRoot(ctx);
  const made = madeRoots.get(prefix);
  madeRoots.delete(prefix);
  if (made === undefined) return;
  try {
    fs.rmSync(made, { recursive: true, force: true });
  } catch {
    // the shell's `rm -rf` ignored failures and returned 0
  }
}

function readBytes(file: string): Buffer {
  try {
    return fs.readFileSync(file);
  } catch {
    return Buffer.alloc(0);
  }
}

/**
 * `_mapping_sha256`: the lower-case SHA-256 of `<target>`, NUL, the core file's bytes
 * (nothing when it does not exist), NUL, the org file's bytes.
 */
export function mappingSha256(target: string, core: string, org: string): string {
  return createHash("sha256")
    .update(target)
    .update(Buffer.from([0]))
    .update(isFile(core) ? readBytes(core) : Buffer.alloc(0))
    .update(Buffer.from([0]))
    .update(readBytes(org))
    .digest("hex");
}

/**
 * `-e` and `-O` of the shell, as one answer: `absent`, `owned` by the effective user
 * (`-O` tests the effective uid, so the context carries `process.geteuid()`), or `foreign`.
 * `lstat`: a link, whatever it points at, and anything but the `kind` asked for is `foreign`.
 * Ownership is not modelled on win32, where an existing entry is `owned`.
 */
export function entryState(
  ctx: ResolveContext,
  p: string,
  kind: "dir" | "file",
): "absent" | "owned" | "foreign" {
  try {
    const stat = fs.lstatSync(p);
    if (kind === "dir" ? !stat.isDirectory() : !stat.isFile()) return "foreign";
    return ctx.uid === undefined || stat.uid === ctx.uid ? "owned" : "foreign";
  } catch {
    return "absent";
  }
}

/** The mode test of an explicit root: a directory the group or others can write to is refused (POSIX only). */
function writableByOthers(ctx: ResolveContext, p: string): boolean {
  if (ctx.platform === "win32" || ctx.uid === undefined) return false;
  try {
    return (fs.lstatSync(p).mode & 0o022) !== 0;
  } catch {
    return true;
  }
}

/**
 * The merge root to write under, or `null` when none is usable (R22: the caller degrades).
 * A derived root is made by `mkdtemp` once per process and reused while it is still an owned
 * directory; a failure to make it is `null`, never a fall back to the predictable prefix. An
 * explicit `MAPPING_MERGE_DIR` is created `mkdir -p -m 700` when absent, then refused unless it
 * is an owned directory that neither the group nor others can write to (POSIX). Every check is
 * an `lstat`. The parent directory (TMPDIR, or the parent of `MAPPING_MERGE_DIR`) is trusted: a
 * sticky or user-private one is the caller's responsibility. Never throws.
 */
export function ensureMergeRoot(ctx: ResolveContext): string | null {
  const explicit = ctx.env["MAPPING_MERGE_DIR"];
  const root = mappingMergeRoot(ctx);
  if (explicit === undefined || explicit === "") return derivedRoot(ctx, root);
  try {
    fs.mkdirSync(path.dirname(root), { recursive: true });
    if (entryState(ctx, root, "dir") === "absent") fs.mkdirSync(root, { mode: 0o700 });
  } catch {
    // an existing root, or a refusal the ownership test below turns into a note
  }
  return entryState(ctx, root, "dir") === "owned" && !writableByOthers(ctx, root) ? root : null;
}

/** The `mkdtemp` root of a derived prefix: `null` on any failure, the prefix itself is never used. */
function derivedRoot(ctx: ResolveContext, prefix: string): string | null {
  try {
    fs.mkdirSync(path.dirname(prefix), { recursive: true });
    const known = madeRoots.get(prefix);
    if (known !== undefined && entryState(ctx, known, "dir") === "owned") return known;
    const made = fs.mkdtempSync(`${prefix}-`);
    madeRoots.set(prefix, made);
    return entryState(ctx, made, "dir") === "owned" ? made : null;
  } catch {
    return null;
  }
}
