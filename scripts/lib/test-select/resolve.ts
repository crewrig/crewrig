// resolve.ts — the file index and the resolution of edges to tracked files (spec 0325 R2). Pure: the
// index is built from a file list, nothing is read from disk here.
//
// A relative import (static, side-effect, dynamic with a literal) resolves to the file it names, exactly.
// A relative `require` probes Node's CommonJS order: the path, `.js`, `.json`, then `/index.js`. A literal
// that names a source file (R2(b), under scripts/, hooks/ or artifacts/**) resolves first as a repository
// path, then relative to the importing file, and by basename (every source file carrying it) only when
// neither resolves. A `*` (a template substitution) is a wildcard that stops at `/`, and a wildcard
// literal also matches by basename.

import path from "node:path";

/** The trees the literal edges (R2(b)) name files in. */
export const SOURCE_ROOTS = ["scripts/", "hooks/", "artifacts/"] as const;

/**
 * A template substitution whose expansion names this many files or more is a wide site (R3): it adds no edge and
 * needs a `loads` declaration of its own. Below it the expansion is an edge (R2(b)).
 */
export const WIDE_SITE_LIMIT = 50;

export interface FileIndex {
  /** Every tracked file, repository-relative and POSIX. */
  files: ReadonlySet<string>;
  /** The same files as a list, in the order given to indexFiles. */
  list: readonly string[];
  /** Source-tree files by basename. */
  byBase: ReadonlyMap<string, readonly string[]>;
}

/** True when a repository-relative path lies under one of the source trees of R2(b). */
export function inSourceTree(file: string): boolean {
  return SOURCE_ROOTS.some((root) => file.startsWith(root));
}

/** Indexes a file list (repository-relative, POSIX). */
export function indexFiles(list: readonly string[]): FileIndex {
  const files = new Set(list);
  const byBase = new Map<string, string[]>();
  for (const f of list) {
    if (!inSourceTree(f)) continue;
    const base = path.posix.basename(f);
    byBase.set(base, [...(byBase.get(base) ?? []), f]);
  }
  return { files, list, byBase };
}

/** `spec` resolved against the directory of `from`, normalised, repository-relative. */
export function joinFrom(from: string, spec: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
}

/** The file an ESM relative specifier names: the path itself, nothing probed. */
export function resolveEsm(index: FileIndex, from: string, spec: string): string | undefined {
  const target = joinFrom(from, spec);
  return index.files.has(target) ? target : undefined;
}

/** The file a CommonJS relative specifier names, with Node's probing order. */
export function resolveCjs(index: FileIndex, from: string, spec: string): string | undefined {
  const base = joinFrom(from, spec);
  // Suffix probes of one resolved path, not a spawn: concatenated so the wide-site rule (R3) reads no template.
  for (const c of [base, base + ".js", base + ".json", base + "/index.js"]) {
    if (index.files.has(c)) return c;
  }
  return undefined;
}

/** A literal as a regular expression: `*` is a run of characters inside one segment, the rest is text. */
function literalRegExp(glob: string): RegExp {
  const body = glob
    .split("*")
    .map((part) => part.replace(/[.^$+?()[\]{}|\\/]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${body}$`);
}

const sourceLists = new WeakMap<FileIndex, readonly string[]>();

/** The source-tree files of an index, computed once per index. */
function sourceList(index: FileIndex): readonly string[] {
  let hit = sourceLists.get(index);
  if (hit === undefined) {
    hit = index.list.filter(inSourceTree);
    sourceLists.set(index, hit);
  }
  return hit;
}

/** The source files a literal names: its repository path, then relative to `from`, then basename (R2(b)). */
export function resolveLiteral(index: FileIndex, from: string, literal: string): string[] {
  const repoPath = path.posix.normalize(literal.replace(/^\.\//, ""));
  const relPath = joinFrom(from, literal);
  const baseName = path.posix.basename(literal);
  if (!literal.includes("*")) {
    for (const c of [repoPath, relPath]) if (index.files.has(c) && inSourceTree(c)) return [c];
    return [...(index.byBase.get(baseName) ?? [])];
  }
  const pathRes = [literalRegExp(repoPath), literalRegExp(relPath)];
  const onPath = sourceList(index).filter((f) => pathRes.some((re) => re.test(f)));
  if (onPath.length > 0) return onPath;
  const baseRe = literalRegExp(baseName);
  return [...index.byBase.entries()]
    .filter(([base]) => baseRe.test(base))
    .flatMap(([, files]) => files);
}
