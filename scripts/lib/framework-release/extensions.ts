// extensions.ts — stage the `core` and `library` extensions as ready-to-run trees under dist/extensions (spec 0321
// R8, R12). A tree holds the files that the installer modules read from an extension (R8). Each entry point that an
// MCP server launches is bundled with its runtime dependencies by esbuild, so the tree runs with Node.js alone (R12).
//
// esbuild is a devDependency of the build host and is imported only when a tree declares an entry point: a caller that
// stages no bundle never loads it. The bundle is built with `absWorkingDir` set to the extension's directory, so the
// module comments that the bundler writes name paths relative to it and no repository path (spec 0318 R5).
//
// Every check runs before anything is written: a missing source, a tsconfig.json that does not map an entry point, or an
// installed @modelcontextprotocol/sdk that differs from package-lock.json fails the release with nothing staged.

import fs from "node:fs";
import path from "node:path";

export class ExtensionsError extends Error {}

/** The directory of the staged trees, relative to the repository root (git-ignored output, `dist/`). */
export const EXTENSIONS_DIR = "dist/extensions";

const TIERS = ["core", "library"] as const;
const SDK = "@modelcontextprotocol/sdk";
const ROOT_PREFIX = "${extensionRoot}/";

/** The content directories the installers read, with the location they use when extension.json names none. */
const LOCATIONS = [
  ["commands", "commands/"],
  ["skills", "skills/"],
  ["agents", "agents/"],
] as const;

type Json = Record<string, unknown>;

/** A launched file and the TypeScript source that the tsconfig.json of its extension maps it from. */
export interface EntryPoint {
  /** Relative to the extension directory, for example `dist/index.js`. */
  readonly entry: string;
  /** Relative to the extension directory, for example `src/index.ts`. */
  readonly source: string;
}

/** A first-party file that the bundler read: its path relative to the extension directory, and its absolute path. */
export interface BundleInput {
  readonly path: string;
  readonly abs: string;
}

/** A bundled entry point: its archive path, and the first-party inputs fed into it (spec 0318 R5). */
export interface StagedBundle {
  readonly bundle: string;
  readonly inputs: readonly BundleInput[];
}

interface Plan {
  readonly tier: string;
  readonly name: string;
  readonly where: string;
  readonly dir: string;
  readonly manifest: Json;
  readonly entries: readonly EntryPoint[];
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A repository-relative POSIX path that stays beneath its root, or undefined. */
function clean(p: string): string | undefined {
  if (p.includes("\\")) return undefined;
  const posix = path.posix.normalize(p).replace(/\/+$/, "");
  if (posix === "" || posix === ".." || posix.startsWith("../") || posix.startsWith("/")) {
    return undefined;
  }
  return posix;
}

function readJsonObject(file: string, what: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ExtensionsError(`cannot read ${what}: ${reason}`);
  }
  if (!isObject(value)) throw new ExtensionsError(`${what} is not a JSON object`);
  return value;
}

/** The entry point that an `${extensionRoot}/` path names, mapped to its source by the tsconfig (`outDir` to `rootDir`). */
function sourceOf(where: string, entry: string, tsconfig: Json): EntryPoint {
  const options = isObject(tsconfig["compilerOptions"]) ? tsconfig["compilerOptions"] : {};
  const outDir = typeof options["outDir"] === "string" ? clean(options["outDir"]) : undefined;
  const rootDir = typeof options["rootDir"] === "string" ? clean(options["rootDir"]) : undefined;
  if (outDir === undefined || rootDir === undefined) {
    throw new ExtensionsError(
      `${where}: tsconfig.json must name outDir and rootDir to map ${entry}`,
    );
  }
  const launched = clean(entry);
  if (launched === undefined) throw new ExtensionsError(`${where}: ${entry} is not a clean path`);
  let inner: string | undefined;
  if (outDir === ".") inner = launched;
  else if (launched.startsWith(`${outDir}/`)) inner = launched.slice(outDir.length + 1);
  if (inner === undefined || !inner.endsWith(".js")) {
    throw new ExtensionsError(`${where}: ${entry} is not a .js file beneath outDir ${outDir}`);
  }
  const source = clean(path.posix.join(rootDir, `${inner.slice(0, -3)}.ts`));
  if (source === undefined)
    throw new ExtensionsError(`${where}: ${entry} maps outside the extension`);
  return { entry: launched, source };
}

/**
 * The entry points of an extension: each file that the `command` or an `args` member of an `mcpServers` member names
 * beneath `${extensionRoot}` (spec 0321 R12). The `main` of package.json is not read. `tsconfig` is read only when an
 * entry point exists.
 */
export function entryPoints(where: string, manifest: Json, tsconfig: () => Json): EntryPoint[] {
  const names = new Set<string>();
  const servers = manifest["mcpServers"];
  if (isObject(servers)) {
    for (const server of Object.values(servers)) {
      if (!isObject(server)) continue;
      const args = Array.isArray(server["args"]) ? (server["args"] as unknown[]) : [];
      for (const word of [server["command"], ...args]) {
        if (typeof word === "string" && word.startsWith(ROOT_PREFIX)) {
          names.add(word.slice(ROOT_PREFIX.length));
        }
      }
    }
  }
  if (names.size === 0) return [];
  const config = tsconfig();
  return [...names].sort().map((entry) => sourceOf(where, entry, config));
}

/** The location of a content directory: extension.json's `<subject>.location`, else the installers' default. */
function locationOf(manifest: Json, subject: string, dflt: string): string | undefined {
  const section = manifest[subject];
  const declared = isObject(section) && typeof section["location"] === "string";
  const value = declared ? (section["location"] as string) : dflt;
  return clean(value);
}

function plan(root: string, tier: string, name: string): Plan {
  const dir = path.join(root, "extensions", tier, name);
  const where = `${tier}/${name}`;
  const manifestFile = path.join(dir, "extension.json");
  if (!fs.existsSync(manifestFile)) throw new ExtensionsError(`${where} has no extension.json`);
  const manifest = readJsonObject(manifestFile, `${where}/extension.json`);
  const entries = entryPoints(where, manifest, () =>
    readJsonObject(path.join(dir, "tsconfig.json"), `${where}/tsconfig.json`),
  );
  for (const entry of entries) {
    if (!fs.existsSync(path.join(dir, entry.source))) {
      throw new ExtensionsError(
        `${where}: entry point ${entry.entry} has no source ${entry.source}`,
      );
    }
  }
  return { tier, name, where, dir, manifest, entries };
}

/** The extension directories of every tier, in name order. A tier directory that is absent or empty contributes none. */
function plans(root: string): Plan[] {
  const out: Plan[] = [];
  for (const tier of TIERS) {
    const tierDir = path.join(root, "extensions", tier);
    if (!fs.existsSync(tierDir)) continue;
    const names = fs
      .readdirSync(tierDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const name of names) out.push(plan(root, tier, name));
  }
  return out;
}

/** The version of @modelcontextprotocol/sdk that package-lock.json pins (the bundles are built from it). */
export function lockedSdkVersion(root: string): string {
  const lock = readJsonObject(path.join(root, "package-lock.json"), "package-lock.json");
  const packages = isObject(lock["packages"]) ? lock["packages"] : {};
  const pinned = packages[`node_modules/${SDK}`];
  const version = isObject(pinned) ? pinned["version"] : undefined;
  if (typeof version !== "string") {
    throw new ExtensionsError(`package-lock.json does not pin node_modules/${SDK}`);
  }
  return version;
}

/** @throws ExtensionsError when the installed SDK differs from the version that package-lock.json pins. */
export function checkSdkLock(root: string): void {
  const locked = lockedSdkVersion(root);
  const pkg = readJsonObject(
    path.join(root, "node_modules", SDK, "package.json"),
    `installed ${SDK} package.json`,
  );
  if (pkg["version"] !== locked) {
    throw new ExtensionsError(
      `installed ${SDK} ${String(pkg["version"])} differs from package-lock.json ${locked}; run npm ci`,
    );
  }
}

function copyContent(from: string, to: string, isDir: boolean): void {
  if (!fs.existsSync(from)) return;
  if (isDir) fs.cpSync(from, to, { recursive: true });
  else fs.copyFileSync(from, to);
}

/** The files of one tree that R8 lists, copied from the extension directory into `treeOut`. */
function copyTree(p: Plan, treeOut: string): void {
  fs.mkdirSync(treeOut, { recursive: true });
  copyContent(path.join(p.dir, "extension.json"), path.join(treeOut, "extension.json"), false);
  copyContent(path.join(p.dir, "package.json"), path.join(treeOut, "package.json"), false);
  const context = isObject(p.manifest["context"]) ? p.manifest["context"]["source"] : undefined;
  if (typeof context === "string" && context !== "") {
    const source = clean(context);
    if (source === undefined) throw new ExtensionsError(`${p.where}: context source is not clean`);
    copyContent(path.join(p.dir, source), path.join(treeOut, source), false);
  }
  for (const [subject, dflt] of LOCATIONS) {
    const dir = locationOf(p.manifest, subject, dflt);
    if (dir === undefined)
      throw new ExtensionsError(`${p.where}: ${subject} location is not clean`);
    copyContent(path.join(p.dir, dir), path.join(treeOut, dir), true);
  }
  if (Array.isArray(p.manifest["hooks"]) && p.manifest["hooks"].length > 0) {
    copyContent(path.join(p.dir, "hooks"), path.join(treeOut, "hooks"), true);
  }
}

type Bundler = typeof import("esbuild");

async function loadBundler(): Promise<Bundler> {
  try {
    return await import("esbuild");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ExtensionsError(`cannot load esbuild, a devDependency of the build host: ${reason}`);
  }
}

/** Bundle one entry point into `treeOut`, reporting the first-party inputs the bundler read. */
async function bundle(
  bundler: Bundler,
  p: Plan,
  treeOut: string,
  entry: EntryPoint,
): Promise<StagedBundle> {
  const outfile = path.join(treeOut, entry.entry);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  const result = await bundler.build({
    absWorkingDir: p.dir,
    entryPoints: [entry.source],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    legalComments: "eof",
    metafile: true,
    logLevel: "silent",
  });
  if (result.metafile === undefined)
    throw new ExtensionsError(`${p.where}: esbuild gave no metafile`);
  const inputs = Object.keys(result.metafile.inputs)
    .filter((key) => !key.split(/[\\/]/).includes("node_modules"))
    .sort()
    .map((key) => ({ path: key, abs: path.resolve(p.dir, key) }));
  return { bundle: `${EXTENSIONS_DIR}/${p.tier}/${p.name}/${entry.entry}`, inputs };
}

/**
 * Stage every extension of the `core` and `library` tiers under `outDir` (the archive's `dist/extensions`). The
 * previous content of `outDir` is replaced. Returns the bundles, in archive path order, with their first-party inputs.
 * @throws ExtensionsError on a missing source, an unmapped entry point, a lock mismatch or an unreadable manifest.
 */
export async function stageExtensions(root: string, outDir: string): Promise<StagedBundle[]> {
  const all = plans(root);
  const bundled = all.some((p) => p.entries.length > 0);
  // Both checks run before the first write, and esbuild is loaded only when a bundle is due.
  if (bundled) checkSdkLock(root);
  const bundler = bundled ? await loadBundler() : undefined;
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const bundles: StagedBundle[] = [];
  for (const p of all) {
    const treeOut = path.join(outDir, p.tier, p.name);
    copyTree(p, treeOut);
    for (const entry of p.entries) {
      if (bundler === undefined) throw new ExtensionsError(`${p.where}: no bundler loaded`);
      bundles.push(await bundle(bundler, p, treeOut, entry));
    }
  }
  return bundles.sort((a, b) => (a.bundle < b.bundle ? -1 : 1));
}
