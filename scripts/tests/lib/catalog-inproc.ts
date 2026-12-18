// catalog-inproc.ts — an in-process rig for `crewrig catalog`: `runCatalog` is called directly on an organization
// directory and a pinned version root built in a temporary directory, so a test can wrap `fs.openSync`, `fs.lstatSync`,
// `fs.mkdirSync` and the like on the default `node:fs` object (the production code calls `fs.xxx` through it) and
// create the interleaving of a race on every run. Every wrapper is restored by `withPatches`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCatalog } from "../../lib/crewrig-cli/catalog.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CATALOG_DIRS = ["teams", "expertise", "level"] as const;

/** A fresh organization directory and pinned version root holding the same three catalogs, plus a spare directory. */
export interface Roots {
  readonly org: string;
  readonly ver: string;
  /** An empty directory outside `org` that a swapped link can point at. */
  readonly outside: string;
}

export function makeRoots(): Roots {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-inproc-")),
  );
  process.once("exit", () => fs.rmSync(base, { recursive: true, force: true }));
  const roots = {
    org: path.join(base, "org"),
    ver: path.join(base, "version"),
    outside: path.join(base, "outside"),
  };
  for (const root of [roots.org, roots.ver])
    for (const catalog of CATALOG_DIRS)
      fs.cpSync(path.join(REPO, "config", catalog), path.join(root, "config", catalog), {
        recursive: true,
      });
  fs.mkdirSync(roots.outside);
  return roots;
}

export const orgPath = (roots: Roots, rel: string): string =>
  path.join(roots.org, "config", ...rel.split("/"));
export const verPath = (roots: Roots, rel: string): string =>
  path.join(roots.ver, "config", ...rel.split("/"));
/** The names in `<org>/config/<catalog>`, sorted. */
export const namesIn = (dir: string): string[] => fs.readdirSync(dir).sort();

export interface InProc {
  readonly code: 0 | 1 | 2;
  readonly out: readonly string[];
  readonly err: readonly string[];
  /** Every line, stdout then stderr, as one string. */
  readonly text: string;
}

/** `runCatalog` with captured output. `onOut` sees each stdout line the moment it is printed. */
export function runIn(
  roots: Roots,
  subcommand: "status" | "adopt",
  options: { overwrite?: readonly string[]; onOut?: (line: string) => void } = {},
): InProc {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCatalog({
    orgDir: roots.org,
    versionRoot: roots.ver,
    subcommand,
    overwrite: options.overwrite ?? [],
    io: {
      out: (line) => {
        out.push(line);
        options.onOut?.(line);
      },
      err: (line) => err.push(line),
      errRaw: (text) => err.push(text),
    },
  });
  return { code, out, err, text: [...out, ...err].join("\n") };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: never[]) => unknown;
type Patchable =
  | "openSync"
  | "lstatSync"
  | "mkdirSync"
  | "linkSync"
  | "renameSync"
  | "writeFileSync"
  | "writeSync"
  | "fchmodSync";

/** Run `body` with each named `fs` function replaced by `wrap(original)`, and restore every one in a finally. */
export function withPatches<T>(
  patches: Partial<Record<Patchable, (original: AnyFn) => AnyFn>>,
  body: () => T,
): T {
  const target = fs as unknown as Record<string, AnyFn>;
  const originals: [string, AnyFn][] = [];
  try {
    for (const [name, wrap] of Object.entries(patches)) {
      const original = target[name]!;
      originals.push([name, original]);
      target[name] = wrap(original);
    }
    return body();
  } finally {
    for (const [name, original] of originals) target[name] = original;
  }
}

/** True when `p` is a temporary file of `publishTemp` for entry `file` in `dir`: `<dir>/.<file>.tmp-<12 hex>`. */
export function isTempOf(p: unknown, dir: string, file: string): boolean {
  if (typeof p !== "string") return false;
  return (
    path.resolve(path.dirname(p)) === path.resolve(dir) &&
    path.basename(p).startsWith(`.${file}.tmp-`)
  );
}

/** An ENOENT as `fs.lstatSync` raises it. */
export function enoent(p: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`ENOENT: no such file or directory, lstat '${p}'`), {
    code: "ENOENT",
  });
}

/** An error as a file system without hard links raises it from `fs.linkSync`. */
export function noLinkError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: operation not permitted, link`), { code });
}

/** True when `p` is the path `<org>/config/<catalog>/<file>`. */
export const isEntry = (p: unknown, roots: Roots, catalog: string, file: string): boolean =>
  typeof p === "string" && path.resolve(p) === path.join(roots.org, "config", catalog, file);

/**
 * Swap `dir` for a link: the directory is renamed to `movedTo`, and a symbolic link named `dir` points at `linkTo`. With
 * `linkTo === movedTo` the link leads to the very directory that was moved (outside the organization directory).
 */
export function swapDirForLink(dir: string, movedTo: string, linkTo: string): void {
  fs.renameSync(dir, movedTo);
  fs.symlinkSync(linkTo, dir, "dir");
}

/** The names of `dir` that are not temporary files of the catalog writer (`.<file>.tmp-<hex>`). */
export const entriesIn = (dir: string): string[] =>
  fs
    .readdirSync(dir)
    .filter((name) => !/^\..*\.tmp-[0-9a-f]{12}$/.test(name))
    .sort();
