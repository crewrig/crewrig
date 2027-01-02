// build-fixture-tree.ts — a throwaway repository root a TypeScript build can run in
// (spec 0250 R4, R26, scenario 21).
//
// `loadDependency` (scripts/lib/require-dependency.ts) anchors on the nearest ancestor
// holding a `.git` entry (scripts/lib/paths.ts), reads that root's `package.json` for
// the declared dependencies, and refuses a package whose real path is not inside that
// root's OWN `node_modules`. A tree that builds more than `--list-output-dirs` therefore
// carries three things, all REAL: a `.git` directory, the root `package.json`, and a
// copy (never a link) of the production closure of `js-yaml`. The closure is COMPUTED
// from `package-lock.json` (`productionClosure`); no package name is written here.
//
// API (small on purpose):
//   createFixtureTree(options?)  -> FixtureTree
//   FixtureTree.write / read / exists / remove   files under the root, `/`-separated
//   FixtureTree.artifact / mapping / config      sugar for `artifacts/`, `model-mappings/`,
//                                                `crewrig.config.toml`
//   FixtureTree.run(args, options?)              the entry in this tree, as a child process
//   productionClosure()                          top-level package names, sorted
//   conventionsFragment() / seedConventionsFragment(root)
//                                                the repo's subagent conventions block (spec 0306)
// Every tree is removed when the importing test file finishes (an `after` hook registered
// on import); `dispose()` removes one earlier. `scripts/tests/` is not copied (the build
// never reads it, and it is the bulk of `scripts/`).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { assertIsolatedHome } from "./real-account-guard.ts";

/** The repository this helper lives in. */
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The guard state recorded by the committed `model-mappings/claude.yml`. Tests that observe the
 * guard derive their expectation from it, so the one-step rollback of spec 0291 R4 (state back
 * to `withheld`) needs no test edit.
 */
export function claudeGuardState(): "withheld" | "directed" {
  const text = fs.readFileSync(path.join(REPO, "model-mappings", "claude.yml"), "utf8");
  const found = /^guard:[\s\S]*?^ {2}state: (withheld|directed)$/m.exec(text);
  if (found?.[1] !== "withheld" && found?.[1] !== "directed")
    throw new Error("model-mappings/claude.yml records no guard state");
  return found[1];
}

/** The conventions block's source, relative to a repository root (spec 0306 R1). */
export const FRAGMENT_REL = "artifacts/core/fragments/subagent-conventions.md";

/** The repository's fragment, verbatim. Throws a readable error when the file is missing. */
export function conventionsFragment(repo: string = REPO): string {
  const file = path.join(repo, ...FRAGMENT_REL.split("/"));
  if (!fs.existsSync(file)) throw new Error(`${FRAGMENT_REL} is missing (spec 0306 R1)`);
  return fs.readFileSync(file, "utf8");
}

/**
 * Copy the repository's fragment into a tree that builds outside `createFixtureTree`
 * (the build reads it for every agent it emits, spec 0306 R10). Bytes are copied, never rewritten.
 */
export function seedConventionsFragment(root: string): void {
  const target = path.join(root, ...FRAGMENT_REL.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, conventionsFragment());
}

/**
 * Give a root the `package.json` the build reads for the marker's `package` field (spec 0316 R2).
 * An existing manifest is kept (its `dependencies` may be staged by the caller): only `name` is merged in.
 */
export function seedPackageJson(root: string): void {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, "package.json");
  const manifest: Record<string, unknown> = fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>)
    : {};
  manifest.name = "crewrig";
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

interface LockEntry {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
interface Lockfile {
  packages: Record<string, LockEntry>;
}

/** Where npm placed `dep` when required from the package at `from` (node_modules walk-up). */
function locate(packages: Lockfile["packages"], from: string, dep: string): string | undefined {
  let base = from;
  for (;;) {
    const candidate = base === "" ? `node_modules/${dep}` : `${base}/node_modules/${dep}`;
    if (packages[candidate] !== undefined) return candidate;
    if (base === "") return undefined;
    const cut = base.lastIndexOf("/node_modules/");
    base = cut === -1 ? "" : base.slice(0, cut);
  }
}

/**
 * The top-level package names the root `dependencies` need at run time: the lockfile's
 * root entry, closed over `dependencies`, `optionalDependencies` and `peerDependencies`
 * (the edges `npm ci --omit=dev` follows). Sorted, one name per top-level directory of
 * `node_modules` (a nested package travels inside its parent's directory).
 */
export function productionClosure(repo: string = REPO): string[] {
  const lock = JSON.parse(
    fs.readFileSync(path.join(repo, "package-lock.json"), "utf8"),
  ) as Lockfile;
  const root = lock.packages[""];
  const queue: [string, string][] = Object.keys(root?.dependencies ?? {}).map((d) => ["", d]);
  const seen = new Set<string>();
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const location = locate(lock.packages, item[0], item[1]);
    if (location === undefined || seen.has(location)) continue;
    seen.add(location);
    const entry = lock.packages[location];
    const edges = {
      ...entry?.dependencies,
      ...entry?.optionalDependencies,
      ...entry?.peerDependencies,
    };
    for (const next of Object.keys(edges)) queue.push([location, next]);
  }
  const top = [...seen].map((loc) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(loc)?.[1] ?? loc);
  return [...new Set(top)].sort();
}

/** What a child run of the entry returned. */
export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  /** Extra environment; a `undefined` value removes the variable. `REPO_DIR` is NOT inherited. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Working directory; default: the tree root. */
  readonly cwd?: string;
  /** The file to run, relative to the root; default `scripts/build-components.ts`. */
  readonly entry?: string;
  /** Node.js flags placed before the entry; none by default (the entry must be silent without any, R3). */
  readonly nodeFlags?: readonly string[];
}

export interface FixtureTree {
  /** Absolute path of the root (its physical path: symbolic links in the temporary directory resolved). */
  readonly root: string;
  /** Absolute path of `rel`. */
  resolve(rel: string): string;
  /** Write a file (parents created); `mode` is applied with `chmod` when given. Returns the path. */
  write(rel: string, content: string | Uint8Array, mode?: number): string;
  read(rel: string): string;
  exists(rel: string): boolean;
  /** Remove a file or directory tree under the root. */
  remove(rel: string): void;
  /** `write("artifacts/" + rel, ...)`. */
  artifact(rel: string, content: string | Uint8Array, mode?: number): string;
  /** `write("model-mappings/" + rel, ...)`. */
  mapping(rel: string, content: string): string;
  /** Write `crewrig.config.toml`. */
  config(toml: string): string;
  /** Run the entry here: `node <flags> <root>/scripts/build-components.ts <args>`. */
  run(args: readonly string[], options?: RunOptions): RunResult;
  /** Remove the whole tree now. */
  dispose(): void;
}

export interface FixtureTreeOptions {
  /**
   * `"full"` (default): `.git`, `package.json` and the closure. `"no-packages"`: `.git` and
   * `package.json`, no `node_modules` (the missing-dependency case). `"none"`: `scripts/` only
   * (what `--list-output-dirs` and the floor diagnostic need).
   */
  readonly deps?: "full" | "no-packages" | "none";
  /**
   * `true` (default): the repository's conventions fragment is seeded, so any agent the tree
   * builds gets the block (spec 0306). `false`: no fragment, for the missing-fragment cases.
   * Seeding is skipped while the repository itself holds no fragment, so a suite stays
   * runnable before the fragment exists; the build then fails on its own R10 check.
   */
  readonly fragment?: boolean;
}

/**
 * Teardown options (spec 0258 R40): Node retries `rmSync` on `EPERM`, `EBUSY`, `ENOTEMPTY`, `EMFILE`
 * and `ENFILE`, so a directory still held for a moment by the previous step (the "rename with a held
 * handle" test of the Windows install proof) does not fail the job; 10 tries 100 ms apart.
 */
export const REMOVE_OPTIONS = {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 100,
};

const live = new Set<string>();
after(() => {
  for (const dir of live) fs.rmSync(dir, REMOVE_OPTIONS);
  live.clear();
});

function copyScripts(root: string): void {
  const source = path.join(REPO, "scripts");
  const tests = path.join(source, "tests");
  fs.cpSync(source, path.join(root, "scripts"), {
    recursive: true,
    filter: (entry) => entry !== tests,
  });
}

function copyClosure(root: string): void {
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
  for (const name of productionClosure()) {
    const from = path.join(REPO, "node_modules", name);
    if (!fs.existsSync(from)) throw new Error(`${from} is missing: run the setup dependency step`);
    fs.cpSync(from, path.join(root, "node_modules", name), {
      recursive: true,
      dereference: true,
    });
  }
}

/** Create a throwaway root (`scripts/` copy, plus `.git`, `package.json`, closure by default). */
export function createFixtureTree(options: FixtureTreeOptions = {}): FixtureTree {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "build-fixture-")));
  live.add(root);
  copyScripts(root);
  const deps = options.deps ?? "full";
  if (deps !== "none") {
    fs.mkdirSync(path.join(root, ".git"));
    fs.copyFileSync(path.join(REPO, "package.json"), path.join(root, "package.json"));
    if (deps === "full") copyClosure(root);
  }
  const resolve = (rel: string): string => path.join(root, ...rel.split("/"));
  const write = (rel: string, content: string | Uint8Array, mode?: number): string => {
    const file = resolve(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    if (mode !== undefined) fs.chmodSync(file, mode);
    return file;
  };
  if ((options.fragment ?? true) && fs.existsSync(path.join(REPO, ...FRAGMENT_REL.split("/"))))
    seedConventionsFragment(root);
  let home: string | undefined;
  return {
    root,
    resolve,
    write,
    read: (rel) => fs.readFileSync(resolve(rel), "utf8"),
    exists: (rel) => fs.existsSync(resolve(rel)),
    remove: (rel) => fs.rmSync(resolve(rel), REMOVE_OPTIONS),
    artifact: (rel, content, mode) => write(`artifacts/${rel}`, content, mode),
    mapping: (rel, content) => write(`model-mappings/${rel}`, content),
    config: (toml) => write("crewrig.config.toml", toml),
    run(args, run = {}) {
      // A home of the tree's own: an entry started with the account's would write the account's real configuration.
      if (home === undefined) {
        home = fs.mkdtempSync(path.join(os.tmpdir(), "build-fixture-home-"));
        live.add(home);
      }
      const env: Record<string, string | undefined> = {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        REPO_DIR: undefined,
      };
      for (const [key, value] of Object.entries(run.env ?? {})) env[key] = value;
      const childEnv = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
      assertIsolatedHome(childEnv);
      const entry = resolve(run.entry ?? "scripts/build-components.ts");
      const res = spawnSync(process.execPath, [...(run.nodeFlags ?? []), entry, ...args], {
        cwd: run.cwd ?? root,
        env: childEnv,
        encoding: "utf8",
      });
      return { status: res.status, stdout: res.stdout, stderr: res.stderr };
    },
    dispose() {
      fs.rmSync(root, REMOVE_OPTIONS);
      live.delete(root);
    },
  };
}
