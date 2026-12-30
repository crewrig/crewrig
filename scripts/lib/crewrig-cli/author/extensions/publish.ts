// publish.ts — where `author pack` and `author lock` write (spec 0332 R13): `dist/extensions/` of the organization directory, and the
// lock beside the declarations. A `dist/` that is a link or leaves the organization directory is refused, as `author evals` refuses
// it (spec 0320 R2). A write goes through a temporary file unique to this process, then a rename, so a reader never sees a torn file.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The directory of the artifacts, relative to the organization directory. */
export const ARTIFACT_DIR = path.join("dist", "extensions");

function inside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent + path.sep);
}

/**
 * The real path of `dist/extensions/` under `orgDir`, created when `create` is set. Refused (with a message) when `dist/` or
 * `dist/extensions/` is a link, is not a directory, or resolves outside the organization directory. Nothing else is created.
 */
export function artifactDir(
  orgDir: string,
  create: boolean,
): { ok: true; dir: string } | { ok: false; message: string } {
  const refused =
    "refused: dist/ of the organization directory is a symbolic link or leaves it; nothing was written.";
  const realOrg = fs.realpathSync(orgDir);
  for (const dir of [path.join(orgDir, "dist"), path.join(orgDir, ARTIFACT_DIR)]) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat === undefined) {
      if (!create) return { ok: true, dir: path.join(orgDir, ARTIFACT_DIR) };
      fs.mkdirSync(dir);
    } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return { ok: false, message: refused };
    }
    if (!inside(fs.realpathSync(dir), realOrg)) return { ok: false, message: refused };
  }
  return { ok: true, dir: path.join(orgDir, ARTIFACT_DIR) };
}

/** Write `bytes` to `target` through a temporary file in the same directory, then rename it over the target. */
export function writeAtomically(target: string, bytes: Buffer): void {
  const temp = `${path.join(path.dirname(target), `.${path.basename(target)}`)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, bytes, { flag: "wx" });
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
