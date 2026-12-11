// guard.ts — the path guard of spec 0319 R5: a path that a command writes must not resolve, once the symbolic links of
// its existing ancestors are followed, to a place beneath the version cache `~/.crewrig/versions/`. The first caller is
// `usage dashboard --out` (a later PR). The check reads links and writes nothing.

import fs from "node:fs";
import path from "node:path";

/** Bound on the links followed in one path, so a cycle of links ends in an answer. */
const MAX_LINKS = 40;

/** The real location of `target`: the longest existing prefix resolved, a dangling link followed, the rest appended. */
export function realLocation(target: string, depth = 0): string {
  const absolute = path.resolve(target);
  try {
    return fs.realpathSync.native(absolute);
  } catch {
    // Not an existing path: a dangling link is followed, anything else is resolved through its parent below.
  }
  if (depth < MAX_LINKS && isDanglingLink(absolute)) {
    const linked = path.resolve(path.dirname(absolute), fs.readlinkSync(absolute));
    return realLocation(linked, depth + 1);
  }
  const parent = path.dirname(absolute);
  if (parent === absolute) return absolute;
  return path.join(realLocation(parent, depth), path.basename(absolute));
}

function isDanglingLink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The version cache of the user `home` (spec 0319 R5). */
export function versionCacheRoot(home: string): string {
  return path.join(home, ".crewrig", "versions");
}

/** Whether `target`, once resolved, is the version cache of `home` or a place beneath it. */
export function isInVersionCache(target: string, home: string): boolean {
  const relative = path.relative(realLocation(versionCacheRoot(home)), realLocation(target));
  if (relative === "") return true;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
