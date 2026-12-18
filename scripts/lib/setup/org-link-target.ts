// org-link-target.ts — the physical place a symbolic link names, for the escaping-link refusal of spec 0315 R16.
// A link is followed to its realpath when its whole chain resolves. A dangling link is followed by hand, through the
// directories that exist, so the place it names is known before anything is created there. A link that loops, or that
// cannot be judged, raises one of the two error classes below, which `refuseEscapingLink` turns into a refusal.

import fs from "node:fs";
import path from "node:path";

/** The most links one resolution follows before the path is taken for a loop, which is refused. */
const MAX_LINK_HOPS = 40;

/** Raised when a resolution follows more than MAX_LINK_HOPS links. */
export class LinkLoopError extends Error {}

/**
 * Raised when a link cannot be judged: an error other than not-found stops its resolution, and the path is refused
 * (fail closed, spec 0315 R16).
 */
export class UnjudgeableLinkError extends Error {}

/**
 * The `lstat` of `p`, or undefined when nothing is there: ENOENT, or ENOTDIR below a file. Any other error (a path too
 * long for the platform, an unreadable directory) throws UnjudgeableLinkError, so the entry is never taken for a plain
 * directory.
 */
export function lstatOrUndefined(p: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw new UnjudgeableLinkError(p);
  }
}

/**
 * The place `raw` names when it is read from the physical directory `base`. Each link on the way is followed by hand,
 * a link whose target does not exist yet included. A segment that does not exist is appended as it is: nothing can
 * exist below it, so its place is known. An absolute `raw` starts at its root and ignores `base`. An error other than
 * not-found on the way (a segment that cannot be statted, a link that cannot be read) throws UnjudgeableLinkError.
 */
function locate(base: string, raw: string, hops: { left: number }): string {
  const root = path.parse(raw).root;
  let out = root === "" ? base : root;
  // A backslash is a file-name byte on POSIX, as the kernel reads it, and a separator only on win32.
  const separators = path.sep === "\\" ? /[\\/]+/ : /\/+/;
  for (const segment of raw.slice(root.length).split(separators)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      out = path.dirname(out);
      continue;
    }
    const next = path.join(out, segment);
    if (lstatOrUndefined(next)?.isSymbolicLink() !== true) {
      out = next;
      continue;
    }
    hops.left -= 1;
    if (hops.left < 0) throw new LinkLoopError(next);
    let linked: string;
    try {
      linked = fs.readlinkSync(next);
    } catch {
      throw new UnjudgeableLinkError(next);
    }
    out = locate(out, linked, hops);
  }
  return out;
}

/**
 * The physical place the absolute path `link` names: its realpath when the whole chain resolves, else the place that
 * `locate` finds from the physical directory of `link`, following a dangling link through its existing directories.
 * That fallback runs only for not-found (ENOENT, ENOTDIR). Throws LinkLoopError on ELOOP and UnjudgeableLinkError on
 * any other error. The directory is resolved strictly: through a link, a spelled directory's `..` can name another
 * place than the kernel's, so a fallback to the spelled path could accept an escape.
 */
export function linkTarget(link: string): string {
  try {
    return fs.realpathSync.native(link);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") throw new LinkLoopError(link);
    if (code !== "ENOENT" && code !== "ENOTDIR") throw new UnjudgeableLinkError(link);
  }
  let dir: string;
  try {
    dir = fs.realpathSync.native(path.dirname(link));
  } catch {
    throw new UnjudgeableLinkError(link);
  }
  return locate(dir, path.basename(link), { left: MAX_LINK_HOPS });
}
