// blobs.ts — blob identity, upstream-history membership and the synced-marker files of the
// sync (spec 0253 R19-R21; shell `blob_sha`, `upstream_has_blob`, `strict_blob_is_dirty`,
// `write_marker`, `path_in_org_history` and the two-tier decision shared by
// `reconcile_member` and the blob adopt-on-edit arm).

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { git, lines } from "./git.ts";
import type { Ctx } from "./types.ts";

/** `$(...)` strips every trailing newline. */
function stripTrailingNewlines(text: string): string {
  return text.replace(/\n+$/, "");
}

/** Working-tree blob of `path` (the HEAD blob when the file is absent); "" when git fails. */
export function blobSha(ctx: Ctx, path: string): string {
  const full = `${ctx.repoDir}/${path}`;
  const result = existsSync(full) ? git(["hash-object", full]) : git(["rev-parse", `HEAD:${path}`]);
  return result.status === 0 ? stripTrailingNewlines(result.stdout) : "";
}

/**
 * True iff `sha` equals the blob of `path` at any commit of FETCH_HEAD history.
 *
 * `--full-history` is required: when a merge leaves `path` identical to one parent, default history
 * simplification follows only that parent, so a blob that lives only on the other side of the merge
 * is pruned and the fork's file is reported as locally modified (#2394).
 */
export function upstreamHasBlob(path: string, sha: string): boolean {
  const log = git(["log", "--format=%H", "--full-history", "FETCH_HEAD", "--", path]);
  for (const commit of lines(log.stdout)) {
    const hist = git(["rev-parse", `${commit}:${path}`]);
    if (hist.status !== 0) continue;
    if (stripTrailingNewlines(hist.stdout) === sha) return true;
  }
  return false;
}

/**
 * The distinct blob shas `path` has at the commits of FETCH_HEAD history, in one batch lookup; empty
 * when upstream never shipped it as a file (a shallow clone may hide every version: that counts as
 * never shipped). A tree of the same name is not a version. The log pathspec is literal, so a name
 * with `[` or `*` in it matches only itself.
 */
export function upstreamVersions(path: string): string[] {
  const commits = lines(
    git(["log", "--format=%H", "--full-history", "FETCH_HEAD", "--", `:(literal)${path}`]).stdout,
  );
  if (commits.length === 0) return [];
  const probe = git(["cat-file", "--batch-check=%(objecttype) %(objectname)"], {
    input: commits.map((commit) => `${commit}:${path}\n`).join(""),
  });
  const shas = new Set<string>();
  for (const row of lines(probe.stdout)) {
    const [type, sha] = row.split(" ");
    if (type === "blob" && sha !== undefined) shas.add(sha);
  }
  return [...shas];
}

/** The blob of `path` at the adopter's HEAD; "" when HEAD does not hold it. */
export function headBlob(path: string): string {
  const result = git(["rev-parse", `HEAD:${path}`]);
  return result.status === 0 ? stripTrailingNewlines(result.stdout) : "";
}

/**
 * Blob identity of the working-tree path `full` (spec 0064 R7). A symbolic link is hashed by its link
 * text and never followed, so an unmodified link is not edited and a dangling one still has an identity;
 * a file is hashed by git, with its clean filters. "" when the path cannot be read.
 */
export function workingBlob(full: string): string {
  try {
    if (lstatSync(full).isSymbolicLink()) {
      const link = readlinkSync(full, { encoding: "buffer" });
      const hashed = git(["hash-object", "--stdin"], { input: link });
      return hashed.status === 0 ? stripTrailingNewlines(hashed.stdout) : "";
    }
  } catch {
    return "";
  }
  const result = git(["hash-object", full]);
  return result.status === 0 ? stripTrailingNewlines(result.stdout) : "";
}

/** True iff `path` resolves to an object (blob or tree) at FETCH_HEAD. */
export function resolvesAtFetchHead(path: string): boolean {
  return git(["cat-file", "-e", `FETCH_HEAD:${path}`]).status === 0;
}

/** The object type of `path` at FETCH_HEAD; "" when it does not resolve. */
export function objectTypeAtFetchHead(path: string): string {
  const result = git(["cat-file", "-t", `FETCH_HEAD:${path}`]);
  return result.status === 0 ? stripTrailingNewlines(result.stdout) : "";
}

/** True iff `path` is locally modified relative to upstream (the strict dirty test). */
export function strictBlobIsDirty(ctx: Ctx, path: string): boolean {
  const full = `${ctx.repoDir}/${path}`;
  if (existsSync(full)) {
    const current = stripTrailingNewlines(git(["hash-object", full]).stdout);
    return !upstreamHasBlob(path, current);
  }
  // Absent locally: dirty iff it was in HEAD (locally deleted).
  return git(["cat-file", "-e", `HEAD:${path}`]).status === 0;
}

/** True iff `path` is reachable from the adopter's own HEAD history. */
export function pathInOrgHistory(path: string): boolean {
  return git(["rev-list", "HEAD", "--", path]).stdout.trim() !== "";
}

function markerPath(ctx: Ctx, path: string): string {
  return join(ctx.markersDir, `${path}.sha`);
}

/** The marker content (trailing newlines stripped, as `$(cat file)` does); undefined when not a file. */
export function readMarker(ctx: Ctx, path: string): string | undefined {
  const file = markerPath(ctx, path);
  try {
    if (!statSync(file).isFile()) return undefined;
    return stripTrailingNewlines(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** Record `sha` as the last-synced blob marker of `path`. */
export function writeMarker(ctx: Ctx, path: string, sha: string): void {
  const file = markerPath(ctx, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${sha}\n`);
}

/** The stateless two-tier "modified?" decision: marker fast path, then upstream-history membership. */
export function blobEntryDecision(
  ctx: Ctx,
  path: string,
): { readonly decision: "update" | "freeze"; readonly current: string } {
  const current = blobSha(ctx, path);
  if (current !== "" && readMarker(ctx, path) === current) return { decision: "update", current };
  if (current !== "" && upstreamHasBlob(path, current)) return { decision: "update", current };
  return { decision: "freeze", current };
}
