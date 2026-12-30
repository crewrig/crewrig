// vendor.ts — stage the vendored packages in the build output for the archive (spec 0315 step 6, plan v2-F2, v2-F3, v3-F4;
// spec 0332 R11, plan v2 step 2).
//
// The commands `build` and `setup` read YAML with js-yaml, and `author pack` and `author check` parse the launched files
// of an organization extension with acorn (spec 0332 R11). The archive ships both under `dist/vendor/<name>/`, so that a
// version root needs no `node_modules`. The staged copy is the ESM build of the installed package, checked against the
// version that `package-lock.json` pins; a mismatch fails the release build.
//
// Each file is written to a temporary name unique to this process, then renamed over the target, so two
// builds running at once never publish a torn copy (v3-F4). A target whose bytes already match is left
// alone, so a repeated build changes nothing.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export class VendorError extends Error {}

/** A package staged under `dist/vendor/<name>/`: the files it ships, each from the installed package to the staged name. */
export interface VendoredPackage {
  readonly name: string;
  readonly files: readonly { readonly from: string; readonly to: string }[];
}

/** js-yaml: the ESM build the commands import, and the license it is distributed under. */
export const JS_YAML: VendoredPackage = {
  name: "js-yaml",
  files: [
    { from: path.join("dist", "js-yaml.mjs"), to: "js-yaml.mjs" },
    { from: "LICENSE", to: "LICENSE" },
  ],
};

/** acorn (spec 0332 R11): the ESM build the organization commands parse with, and its license. */
export const ACORN: VendoredPackage = {
  name: "acorn",
  files: [
    { from: path.join("dist", "acorn.mjs"), to: "acorn.mjs" },
    { from: "LICENSE", to: "LICENSE" },
  ],
};

/** The directory of the staged js-yaml copy, relative to the repository root (git-ignored output, `dist/`). */
export const VENDOR_DIR = path.join("dist", "vendor", JS_YAML.name);

/** The directory of a staged package, relative to the root of the version. */
export function vendorDirOf(pkg: VendoredPackage): string {
  return path.join("dist", "vendor", pkg.name);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new VendorError(`cannot read ${path.basename(file)}: ${reason}`);
  }
}

/** The version of a package that package-lock.json pins. */
export function lockedVersion(root: string, name: string): string {
  const lock = readJson(path.join(root, "package-lock.json")) as {
    packages?: Record<string, { version?: unknown } | undefined>;
  };
  const version = lock.packages?.[`node_modules/${name}`]?.version;
  if (typeof version !== "string") {
    throw new VendorError(`package-lock.json does not pin node_modules/${name}`);
  }
  return version;
}

/** The version of js-yaml that package-lock.json pins. */
export function lockedJsYamlVersion(root: string): string {
  return lockedVersion(root, JS_YAML.name);
}

/** The installed package directory, which must match the locked version. */
function installedDir(root: string, name: string): string {
  const dir = path.join(root, "node_modules", name);
  const pkg = readJson(path.join(dir, "package.json")) as { version?: unknown };
  const locked = lockedVersion(root, name);
  if (pkg.version !== locked) {
    throw new VendorError(
      `installed ${name} ${String(pkg.version)} differs from package-lock.json ${locked}; run npm ci`,
    );
  }
  return dir;
}

/**
 * True when a rename failed because Windows refused to replace a file that a peer process has open or is
 * replacing (EPERM, EACCES or EBUSY). POSIX never refuses that replace, so this is always false there.
 */
export function isTransientReplaceError(
  error: unknown,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== "win32") return false;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

/** True when `target` is readable and holds exactly `bytes`; a read failure counts as no. */
function holdsBytes(target: string, bytes: Buffer): boolean {
  try {
    return fs.readFileSync(target).equals(bytes);
  } catch {
    return false;
  }
}

/**
 * Write `bytes` to `target` through a temporary file unique to this process, then rename it over the target.
 * Windows refuses that replace while a peer has the target open or is replacing it. Every publisher writes the
 * same locked bytes, so a peer's identical copy satisfies the contract; any other error, or a target that
 * does not hold `bytes`, still throws.
 */
function publish(target: string, bytes: Buffer): void {
  const temp = `${target}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, bytes, { flag: "wx" });
    try {
      fs.renameSync(temp, target);
    } catch (error) {
      if (!isTransientReplaceError(error) || !holdsBytes(target, bytes)) throw error;
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/**
 * Stage one package under `<root>/dist/vendor/<name>/`. Returns the staged file paths (relative to `root`) whose bytes were
 * written, so a caller can report them; a file already current is not in the list.
 * @throws VendorError when the installed package is absent or differs from the lock.
 */
export function stagePackage(root: string, pkg: VendoredPackage): string[] {
  const source = installedDir(root, pkg.name);
  const dir = vendorDirOf(pkg);
  const targetDir = path.join(root, dir);
  fs.mkdirSync(targetDir, { recursive: true });
  const written: string[] = [];
  for (const file of pkg.files) {
    const from = path.join(source, file.from);
    if (!fs.existsSync(from)) throw new VendorError(`${pkg.name} package lacks ${file.from}`);
    const bytes = fs.readFileSync(from);
    const target = path.join(targetDir, file.to);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(bytes)) continue;
    publish(target, bytes);
    written.push(path.join(dir, file.to));
  }
  return written;
}

/**
 * Stage js-yaml under `<root>/dist/vendor/js-yaml/`. Returns the staged file paths (relative to `root`)
 * whose bytes were written, so a caller can report them; a file already current is not in the list.
 * @throws VendorError when the installed package is absent or differs from the lock.
 */
export function stageJsYaml(root: string): string[] {
  return stagePackage(root, JS_YAML);
}

/**
 * Stage every vendored package of the archive: js-yaml, then acorn (spec 0332 R11). Each package is checked against the
 * lock before its own files are written, so a failure on acorn leaves js-yaml staged and the build fails.
 * @throws VendorError when an installed package is absent or differs from the lock.
 */
export function stageVendored(root: string): string[] {
  return [...stagePackage(root, JS_YAML), ...stagePackage(root, ACORN)];
}
