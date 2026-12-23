// org-hook-copy.ts — the installed copy of an organization hook, `~/.crewrig/org-hooks/<key>/<cli>/<name>/` (spec 0324
// R14, R15). The copy is built beside its place, checked against the digest the person was shown, and swapped in whole:
// a failure at any point leaves the previous copy. It holds regular files and directories only, readable by their owner
// alone, with no execute permission.

import fs from "node:fs";
import path from "node:path";

import { discardStage, stagedName, swapIn } from "../link-or-copy-swap.ts";
import { pathDigest } from "./tree-digest.ts";

/** Copy the files of `from` into the new directory `to`; a link or anything else that is no file is an error. */
function copyPlain(from: string, to: string): void {
  fs.mkdirSync(to, { mode: 0o700 });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyPlain(source, dest);
    else if (entry.isFile())
      fs.writeFileSync(dest, fs.readFileSync(source), { flag: "wx", mode: 0o600 });
    else throw new Error(`${entry.name} is not a regular file or a directory`);
  }
}

/**
 * Install the hook directory `source`, whose digest was `digest` when consent was asked, at `dest`. A copy that already
 * has that digest is left untouched. Throws, with the previous copy in place, when the copy cannot be made or when the
 * source is no longer what was shown.
 */
export function installHookCopy(
  source: string,
  dest: string,
  digest: string,
): "installed" | "updated" | "unchanged" {
  if (pathDigest(dest)?.sha256 === digest) return "unchanged";
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const stage = stagedName(dest);
  try {
    copyPlain(source, stage);
    if (pathDigest(stage)?.sha256 !== digest)
      throw new Error("its files changed after the question was asked");
  } catch (error) {
    discardStage(stage);
    throw error;
  }
  return swapIn(stage, dest) === "absent" ? "installed" : "updated";
}
