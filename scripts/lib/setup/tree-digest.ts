// tree-digest.ts — the SHA-256 digest of a file or a directory, never following a link (spec 0315 R25; spec 0324 R15).
//
// Moved out of install-record-remove.ts so that the organization-hook runner (scripts/lib/org-hooks/runner.ts) can
// recheck a hook copy without loading the whole removal module. The digests are unchanged: a file is hashed by its
// bytes, a directory by the sorted list of what it holds (directories, files with their own SHA-256, links by their
// target text, anything else by its name). Imports only Node.js built-in modules.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The type and digest of a file or a directory. */
export type PathDigest = {
  readonly type: "file" | "dir";
  readonly sha256: string;
};

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

function treeLines(dir: string, rel: string, out: string[]): void {
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const shown = JSON.stringify(rel === "" ? name : `${rel}/${name}`);
    const stat = fs.lstatSync(abs);
    if (stat.isDirectory()) {
      out.push(`d ${shown}`);
      treeLines(abs, rel === "" ? name : `${rel}/${name}`, out);
    } else if (stat.isFile()) out.push(`f ${shown} ${sha256(fs.readFileSync(abs))}`);
    else if (stat.isSymbolicLink()) out.push(`l ${shown} ${JSON.stringify(fs.readlinkSync(abs))}`);
    else out.push(`o ${shown}`);
  }
}

/** The digest of the file or directory at `abs`, never following a link; `undefined` for a link or nothing. */
export function pathDigest(abs: string): PathDigest | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return undefined;
  }
  if (stat.isFile()) return { type: "file", sha256: sha256(fs.readFileSync(abs)) };
  if (!stat.isDirectory()) return undefined;
  const lines: string[] = [];
  treeLines(abs, "", lines);
  return { type: "dir", sha256: sha256(lines.join("\n")) };
}
