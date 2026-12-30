// author-extension-rig.ts — the rig of the organization extension suites (spec 0332). The version root is an extraction of
// the archive built from manifest.txt alone, with a hand-written `core/hello-world` tree and no `library` tier (these lanes
// run no esbuild). Every command is `node <versionRoot>/scripts/crewrig-cli.ts author ...` in a real child process.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { stageVendored } from "../../lib/framework-release/vendor.ts";
import {
  NODE_FLAGS,
  REPO,
  childEnv,
  makeOrg,
  put,
  type Outcome,
  type Sandbox,
} from "./author-rig.ts";
import { manifestArchive } from "./launcher-rig.ts";
import { readTarGz } from "./tar-reader.ts";

let root: string | undefined;

/** The version root of the suite, built once per process and removed when it ends. */
export function versionRoot(): string {
  if (root !== undefined) return root;
  stageVendored(REPO);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-ext-version-")));
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const record of readTarGz(manifestArchive().file)) {
    if (record.type !== "file") continue;
    put(dir, record.path, record.data);
  }
  fs.rmSync(path.join(dir, "dist", "extensions"), { recursive: true, force: true });
  put(dir, "dist/extensions/core/hello-world/extension.json", json(manifestOf("hello-world")));
  root = dir;
  return dir;
}

/** Run `node crewrig author <args>` from the version root, in `org`. */
export function author(sb: Sandbox, org: string, args: readonly string[]): Outcome {
  const entry = path.join(versionRoot(), "scripts", "crewrig-cli.ts");
  const run = spawnSync(process.execPath, [...NODE_FLAGS, entry, "author", ...args], {
    cwd: org,
    env: childEnv(sb),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  });
  if (run.status === null) throw new Error(`no exit: ${String(run.signal)} ${run.error?.message}`);
  const { stdout, stderr, status } = run;
  return { code: status, stdout, stderr, out: `${stdout}${stderr}` };
}

export interface Found {
  readonly rule: string;
  readonly message: string;
  readonly file: string;
  readonly severity: "error" | "warning";
}

/** `author check --json <args>`: the exit code, the findings and the data. */
export function checkJson(sb: Sandbox, org: string, args: readonly string[] = []) {
  const run = author(sb, org, ["check", "--json", ...args]);
  const doc = JSON.parse(run.stdout) as {
    data: { extensions?: number; errors: number; warnings: number; notices: string[] };
    findings: Found[];
  };
  return { code: run.code, out: run.out, ...doc };
}

export const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export type Members = Record<string, unknown>;

/** A valid manifest whose one MCP server launches `dist/index.js`. An `undefined` member of `extra` removes it. */
export function manifestOf(name: string, extra: Members = {}): Members {
  return {
    name,
    version: "1.0.0",
    description: `The ${name} extension.`,
    mcpServers: { main: { command: "node", args: ["${extensionRoot}/dist/index.js"] } },
    ...extra,
  };
}

export interface ExtensionOptions {
  /** Members of the manifest (see `manifestOf`). */
  readonly manifest?: Members;
  /** Files relative to the extension directory; `dist/index.js` is written unless a value of `null` removes it. */
  readonly files?: Record<string, string | null>;
}

/** The files of the organization extension `name`, as `makeOrg` takes them. */
export function extension(name: string, options: ExtensionOptions = {}): Record<string, string> {
  const manifest = manifestOf(name, options.manifest);
  const files: Record<string, string | null> = {
    "extension.json": json(manifest),
    "package.json": json({ name, version: manifest["version"], type: "module" }),
    "dist/index.js": 'import fs from "node:fs";\nexport default fs;\n',
    ...options.files,
  };
  const out: Record<string, string> = {};
  for (const [rel, text] of Object.entries(files)) {
    if (text !== null) out[`extensions/org/${name}/${rel}`] = text;
  }
  return out;
}

export const DECLARATIONS = "extensions/org/crewrig-extensions.json";
export const LOCK = "extensions/org/crewrig-extensions.lock.json";

export function declarations(extra: Members = {}): Record<string, string> {
  const publication = { forge: "github", host: "github.com", repository: "acme/extensions" };
  return { [DECLARATIONS]: json({ schemaVersion: 1, publication, ...extra }) };
}

/** A well-formed lock entry for `name` at `version`. */
export function entry(name: string, version = "1.0.0", extra: Members = {}): Members {
  return {
    version,
    tag: `${name}-v${version}`,
    asset: `${name}-${version}.tgz`,
    sha256: "a".repeat(64),
    ...extra,
  };
}

export function lockOf(extensions: Members, extra: Members = {}): Record<string, string> {
  return { [LOCK]: json({ schemaVersion: 1, extensions, ...extra }) };
}

/** An organization directory with declarations and the given file maps. */
export function organization(sb: Sandbox, ...maps: Record<string, string>[]): string {
  return makeOrg(sb, Object.assign({}, declarations(), ...maps) as Record<string, string>);
}

export const artifactPath = (org: string, file: string): string =>
  path.join(org, "dist", "extensions", file);

/** The paths of the file records of an artifact, in archive order, directories left out. */
export function packedFiles(org: string, file: string): string[] {
  return readTarGz(artifactPath(org, file))
    .filter((record) => record.type === "file")
    .map((record) => record.path);
}
