// tree-walk.ts — deterministic directory walk for the release archive (spec 0257 R11).
//
// Names, order and modes are a pure function of the tree: the entries come back in byte order of
// their archive path, spelled the way `tar -czf out -C <root> .` spells them, with the mode
// normalised to 0755 or 0644. Anything that is not a regular file or a directory is refused, which
// also keeps the writer from ever creating or following a link.

import fs from "node:fs";
import path from "node:path";

export type TreeEntry = {
  /** Archive path: `./` for the root, `./<rel>` for files, `./<rel>/` for directories. */
  path: string;
  type: "file" | "dir";
  mode: number;
  /** Absolute path on disk, used to read the content of a file. */
  abs: string;
};

export type WalkOptions = { platform?: NodeJS.Platform };

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArchiveError";
  }
}

const EXEC_BITS = 0o111;

/** True when the file starts with `#!`; the only exec signal a platform without mode bits has. */
function startsWithShebang(file: string): boolean {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(2);
    const read = fs.readSync(fd, head, 0, 2, 0);
    return read === 2 && head[0] === 0x23 && head[1] === 0x21;
  } finally {
    fs.closeSync(fd);
  }
}

function fileMode(abs: string, mode: number, platform: NodeJS.Platform): number {
  if ((mode & EXEC_BITS) !== 0) return 0o755;
  if (platform === "win32" && startsWithShebang(abs)) return 0o755;
  return 0o644;
}

function visit(dir: string, rel: string, platform: NodeJS.Platform, out: TreeEntry[]): void {
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const relPath = rel === "" ? name : `${rel}/${name}`;
    const stat = fs.lstatSync(abs);
    if (stat.isDirectory()) {
      out.push({ path: `./${relPath}/`, type: "dir", mode: 0o755, abs });
      visit(abs, relPath, platform, out);
    } else if (stat.isFile()) {
      out.push({
        path: `./${relPath}`,
        type: "file",
        mode: fileMode(abs, stat.mode, platform),
        abs,
      });
    } else {
      throw new ArchiveError(`cannot archive '${relPath}': not a regular file or directory`);
    }
  }
}

/** List `root` and everything below it in byte order of the archive path, the root first. */
export function walkTree(root: string, opts: WalkOptions = {}): TreeEntry[] {
  const platform = opts.platform ?? process.platform;
  const entries: TreeEntry[] = [{ path: "./", type: "dir", mode: 0o755, abs: root }];
  visit(root, "", platform, entries);
  // Compare UTF-8 bytes, not UTF-16 code units: `<` would order astral characters differently.
  return entries.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
}

/**
 * `lstat` of `file`, or undefined when nothing is there: a missing entry, and a path through a file, which names nothing (the
 * system's ENOTDIR). Any other failure is raised.
 */
export function lstatIfPresent(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

/**
 * The first segment of `rel`, from `root` down, that is a symbolic link or a junction, or undefined. Every segment is
 * `lstat`ed: a link on the way to a file is never followed, so the file beneath it is never read (spec 0320 R11). The walk
 * stops at the first segment that is missing or is not a directory, since nothing can lie beneath it.
 */
export function linkedPrefix(root: string, rel: string): string | undefined {
  const segments = rel.split("/");
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const prefix = segments.slice(0, depth).join("/");
    const stat = lstatIfPresent(path.join(root, prefix));
    if (stat === undefined) return undefined;
    if (stat.isSymbolicLink()) return prefix;
    if (depth < segments.length && !stat.isDirectory()) return undefined;
  }
  return undefined;
}

/**
 * The entries of an archive of an explicit list of files (spec 0332 R10): the root, each directory above a listed file, and
 * the files, in byte order of their archive path, spelled and moded as `walkTree` does. `rels` are repository-relative
 * POSIX paths beneath `root`; nothing else under `root` is listed. A listed path that is absent, a link or another
 * non-regular entry, and a path that leaves `root`, are refused before anything is listed.
 */
export function fileEntries(
  root: string,
  rels: readonly string[],
  opts: WalkOptions = {},
): TreeEntry[] {
  const platform = opts.platform ?? process.platform;
  const files = new Map<string, TreeEntry>();
  const dirs = new Set<string>();
  for (const rel of new Set(rels)) {
    const segments = rel.split("/");
    if (rel === "" || rel.includes("\\") || segments.some((part) => part === "" || part === "..")) {
      throw new ArchiveError(`cannot archive '${rel}': not a clean relative path`);
    }
    const link = linkedPrefix(root, rel);
    if (link !== undefined) {
      throw new ArchiveError(`cannot archive '${rel}': ${link} is a link, which is not followed`);
    }
    const abs = path.join(root, ...segments);
    const stat = lstatIfPresent(abs);
    if (stat === undefined || !stat.isFile()) {
      throw new ArchiveError(`cannot archive '${rel}': not a regular file`);
    }
    files.set(`./${rel}`, {
      path: `./${rel}`,
      type: "file",
      mode: fileMode(abs, stat.mode, platform),
      abs,
    });
    for (let depth = 1; depth < segments.length; depth += 1) {
      dirs.add(segments.slice(0, depth).join("/"));
    }
  }
  const entries: TreeEntry[] = [{ path: "./", type: "dir", mode: 0o755, abs: root }];
  for (const dir of dirs) {
    entries.push({ path: `./${dir}/`, type: "dir", mode: 0o755, abs: path.join(root, dir) });
  }
  entries.push(...files.values());
  return entries.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
}
