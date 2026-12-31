// resolve.ts — where a relative module specifier of an organization extension lands (spec 0332 R11). Both lookups work on the
// lookup set of the extension directory (`Lookup`, the files and directories beneath it with their exact letter case, node_modules
// left out), never on the disk, so the result does not depend on the case rules of the host. Nothing outside the extension is
// reached: a target that leaves the directory is not found.
//
// ESM (`import`, `export ... from`, `import()`) uses the exact file: a query and a fragment are dropped, percent-encoding is
// decoded, and no extension is guessed, as Node.js does for ES modules. CommonJS (`require`, `require.resolve`, a createRequire
// loader) tries the exact file, then `.js`, `.json` and `.node`, then the directory through the `main` of its package.json and
// then `index.js`, `index.json` and `index.node`, as Node.js does for CommonJS.

import path from "node:path";

/** The files and the directories beneath an extension directory; `""` is the directory itself. */
export interface Lookup {
  readonly files: ReadonlySet<string>;
  readonly dirs: ReadonlySet<string>;
}

export type Resolved =
  | { readonly ok: true; readonly rel: string; readonly extra?: string }
  | { readonly ok: false; readonly reason: string };

/** Whether a specifier is relative: `.`, `..`, or starting with `./` or `../`, as Node.js reads it. */
export function isRelative(spec: string): boolean {
  return spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../");
}

/** The path of `spec` relative to the directory of `from`, normalised; undefined when it leaves the extension. */
function joined(from: string, spec: string): string | undefined {
  const base = path.posix.dirname(from);
  const rel = path.posix.normalize(path.posix.join(base, spec));
  if (rel === ".") return "";
  if (rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel)) return undefined;
  return rel;
}

function outside(spec: string): Resolved {
  return { ok: false, reason: `${spec} leaves the extension directory` };
}

/** The `import`, `export ... from` and `import()` lookup: the exact file, with no extension guessed (Node.js ES modules). */
export function esmTarget(from: string, spec: string, lookup: Lookup): Resolved {
  const withoutQuery = spec.replace(/[?#].*$/s, "");
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    return { ok: false, reason: `${spec} is not a valid percent-encoded path` };
  }
  const rel = joined(from, decoded);
  if (rel === undefined) return outside(spec);
  if (lookup.files.has(rel)) return { ok: true, rel };
  if (lookup.dirs.has(rel)) {
    return { ok: false, reason: `${spec} names a directory; an ES module import names a file` };
  }
  return { ok: false, reason: `${spec} is not a file of the extension` };
}

/** The first of `candidates` (relative paths) that is a file of the extension. */
function firstFile(candidates: readonly string[], lookup: Lookup): string | undefined {
  return candidates.find((candidate) => lookup.files.has(candidate));
}

/** The extension suffixes that CommonJS tries before it reads a directory (Node.js). */
const SUFFIXES = ["", ".js", ".json", ".node"] as const;
const INDEXES = ["index.js", "index.json", "index.node"] as const;

/**
 * The `main` of the package.json of a directory, read from the extension, as a path beneath the extension: `./lib/` and `lib`
 * name the same directory, and a `main` that leaves the extension names none.
 */
function mainOf(
  dirRel: string,
  lookup: Lookup,
  readText: (rel: string) => string | undefined,
): string | undefined {
  const pkg = path.posix.join(dirRel, "package.json");
  if (!lookup.files.has(pkg)) return undefined;
  const text = readText(pkg);
  if (text === undefined) return undefined;
  try {
    const main = (JSON.parse(text) as { main?: unknown }).main;
    if (typeof main !== "string" || main === "") return undefined;
    const rel = path.posix.normalize(path.posix.join(dirRel, main)).replace(/\/+$/, "");
    if (rel === "" || rel === ".." || rel.startsWith("../") || path.posix.isAbsolute(rel)) {
      return undefined;
    }
    return rel;
  } catch {
    return undefined;
  }
}

/**
 * Whether Node.js reads a request as a directory (Module._findPath): one that ends in a slash, or that ends in `.` or `..` as a
 * path segment (`.`, `..`, `x/.`, `x/..`). Such a request never names a file.
 */
export function namesDirectory(spec: string): boolean {
  if (spec.endsWith("/")) return true;
  if (!spec.endsWith(".")) return false;
  return spec === "." || spec === ".." || spec.endsWith("/.") || spec.endsWith("/..");
}

/** The request without its trailing slashes; `.` for a request that is only slashes. */
function bareOf(spec: string): string {
  return spec.endsWith("/") ? spec.replace(/\/+$/, "") || "." : spec;
}

/** Whether a relative `import.meta.resolve` names a directory of the extension: Node.js resolves it without a file check. */
export function namesDirectoryOfExtension(from: string, spec: string, lookup: Lookup): boolean {
  const rel = joined(from, bareOf(spec));
  return rel !== undefined && lookup.dirs.has(rel);
}

/**
 * The CommonJS lookup (`require`, `require.resolve`, a createRequire loader), as Node.js runs it. A specifier with a trailing
 * slash names a directory and no file. A file is the exact name, then the suffixes. A directory is its package.json `main`
 * (the file, with the suffixes, else the main directory's index), then the directory's own index. `readText` reads a file of the
 * extension, by its relative path.
 */
export function cjsTarget(
  from: string,
  spec: string,
  lookup: Lookup,
  readText: (rel: string) => string | undefined,
): Resolved {
  const rel = joined(from, bareOf(spec));
  if (rel === undefined) return outside(spec);
  const file =
    namesDirectory(spec) || rel === ""
      ? undefined
      : firstFile(
          SUFFIXES.map((suffix) => `${rel}${suffix}`),
          lookup,
        );
  if (file !== undefined) return { ok: true, rel: file };
  if (!lookup.dirs.has(rel)) return { ok: false, reason: `${spec} is not a file of the extension` };
  const manifest = path.posix.join(rel, "package.json");
  const pkg = lookup.files.has(manifest) ? manifest : undefined;
  const extra = pkg === undefined ? {} : { extra: pkg };
  const main = mainOf(rel, lookup, readText);
  if (main !== undefined) {
    const found =
      firstFile(
        SUFFIXES.map((suffix) => `${main}${suffix}`),
        lookup,
      ) ??
      firstFile(
        INDEXES.map((name) => path.posix.join(main, name)),
        lookup,
      );
    if (found !== undefined) return { ok: true, rel: found, ...extra };
  }
  const index = firstFile(
    INDEXES.map((name) => path.posix.join(rel, name)),
    lookup,
  );
  if (index !== undefined) return { ok: true, rel: index, ...extra };
  return {
    ok: false,
    reason: `${spec} names a directory with no main or index file in the extension`,
  };
}
