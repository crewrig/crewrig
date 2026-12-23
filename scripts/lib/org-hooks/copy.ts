// copy.ts — what the runner checks of an installed copy of a hook before it trusts the copy (spec 0324 R12, R15). The
// digest covers what a copy holds; a link in the copy can read a file outside it, so a link is not a plain entry.

import fs from "node:fs";
import path from "node:path";

/**
 * Whether the copy is a directory all of whose entries are regular files or directories, none of them a link (lstat, so
 * a link is seen as itself). A copy that cannot be read is not judged here: the digest check that follows refuses it.
 */
export function isPlainTree(dir: string): boolean {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    for (const name of fs.readdirSync(dir)) {
      const entry = path.join(dir, name);
      const stat = fs.lstatSync(entry);
      if (stat.isDirectory()) {
        if (!isPlainTree(entry)) return false;
      } else if (!stat.isFile()) {
        return false;
      }
    }
    return true;
  } catch {
    return true;
  }
}

/** Whether `p` is an existing directory; a link to one is followed. */
export function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
