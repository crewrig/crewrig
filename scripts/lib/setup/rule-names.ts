// rule-names.ts — the names of a CLI's rules directory (spec 0256 requirement 22, spec 0256 R46): the simple globs of
// `rules.existingGlob`, the listing `find` makes with them, and the check of a recorded relative path. A leaf module: the
// digest record (rule-digests.ts) and the steps that read it import it, so it imports nothing of the setup graph. Layer 1:
// node built-ins only.

import fs from "node:fs";
import path from "node:path";

/** A relative path with `/` separators, no empty, `.`, `..` or drive segment, no backslash and no control character. */
export function isPlainRelative(rel: unknown): rel is string {
  if (typeof rel !== "string" || rel === "" || /[\\:\u0000-\u001f]/.test(rel)) return false;
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** The regular-expression form of the simple globs of `rules.existingGlob` (`*`, `[0-9]`, literals). */
export function globRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (c === "*") source += ".*";
    else if (c === "[" && glob.indexOf("]", i) > i) {
      const end = glob.indexOf("]", i);
      source += glob.slice(i, end + 1);
      i = end;
    } else source += c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "s");
}

/**
 * `find "$DIR" -maxdepth 1 \( -type f -o -type l \) -name "<glob>"`: the base names, in directory
 * order. A directory that is itself a link lists nothing (`find` does not follow a starting link).
 */
export function listExisting(dir: string, glob: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    return [];
  }
  if (!stat.isDirectory()) return [];
  const pattern = globRegExp(glob);
  return fs.readdirSync(dir).filter((name) => {
    if (!pattern.test(name)) return false;
    try {
      const entry = fs.lstatSync(path.join(dir, name));
      return entry.isFile() || entry.isSymbolicLink();
    } catch {
      return false;
    }
  });
}
