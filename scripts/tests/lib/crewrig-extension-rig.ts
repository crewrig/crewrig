// crewrig-extension-rig.ts — the fixture of the `extension` family's tests (spec 0321 R1 to R13), on POSIX and on Windows. An
// archive tree is built in its own temporary directory: `dist/extensions/<tier>/<name>` from the fixture list, the four
// extension descriptors and the vendored js-yaml copied from the checkout's sources and node_modules (never from its dist/).
// The rig's root holds a fresh HOME, the stub directory (the only PATH entry) and one Node.js recorder, stub.cjs, behind a
// `#!/bin/sh` launcher on POSIX or a `.cmd` launcher on Windows (the pattern of runtime-rig.ts:103-118 and
// org-toolchain.ts:76-86). Each stub appends its argv as one JSON line to calls.jsonl and answers from its spec. runFlow
// calls runExtension in process with captured output, so no `task`, no network and no checkout dist/ is involved.
// hermetic-env.ts is not used: it is POSIX only.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";

import { REPO } from "./build-fixture-tree.ts";
import { findOnPath } from "../../lib/mempalace-python.ts";
import { runExtension } from "../../lib/crewrig-cli/extension/index.ts";
import type { ExtensionRequest } from "../../lib/crewrig-cli/extension/index.ts";
import type { ExtensionCli } from "../../lib/crewrig-cli/runtime/families.ts";

/** One extension of the fixture archive: `mcp` is `present` (declares dist/index.js and holds it), `missing` or `none`. */
export interface FixtureExtension {
  readonly name: string;
  readonly tier?: "core" | "library";
  readonly version?: string;
  readonly mcp?: "present" | "missing" | "none";
}

export interface ArchiveOptions {
  /** False: the archive holds no `dist/extensions` (spec 0321 R4). */
  readonly withDist?: boolean;
  /** Tiers to create empty, besides those the extensions name (`library` absent unless listed here or named). */
  readonly emptyTiers?: readonly ("core" | "library")[];
}

export interface RigOptions extends ArchiveOptions {
  /** The name of the HOME directory under the rig's root. A name with a space tests a home such as `C:\Users\John Doe`. */
  readonly homeName?: string;
}

export interface Rig {
  /** The archive root: `dist/extensions`, `scripts/lib` descriptors and `dist/vendor` beneath it. */
  readonly archive: string;
  /** The rig's own temporary root: the HOME, the stub directory, the recorder, its specs and the call records. */
  readonly root: string;
  /** The stub directory, the only PATH entry a run sees. */
  readonly bin: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface StubSpec {
  readonly status?: number;
  /** A file whose bytes the stub prints on standard output. */
  readonly stdoutFile?: string;
  /** Antigravity CLI: copy the render (the third argument) into `<home>/.gemini/config/plugins/<basename>`, as `agy` does. */
  readonly agyCopy?: boolean;
}

export interface Outcome {
  readonly status: 0 | 1 | 2;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

const DESCRIPTORS = [
  "extension-targets.json",
  "extension-generated-class.json",
  "extension-legacy-shape.json",
  "extension-percli-keys.json",
] as const;

/** The programs the flow looks up by name: a run must never find one of them outside the rig (spec 0321 R7). */
const PROGRAMS: readonly string[] = ["claude", "copilot", "gemini", "agy", "task"];

const PATHEXT = ".COM;.EXE;.BAT;.CMD";

/** The Node.js recorder of every stub: one JSON line per call, then the spec's answer. */
const STUB_SOURCE = `// recording stub of one assistant CLI of the extension family's tests: appends {tool, argv} to calls.jsonl beside it, then
// answers from specs/<tool>.json: the bytes of stdoutFile on standard output, the Antigravity copy, and the exit status.
const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const root = path.dirname(process.argv[1]);
const tool = process.argv[2];
const args = process.argv.slice(3);
fs.appendFileSync(path.join(root, "calls.jsonl"), JSON.stringify({ tool, argv: args }) + "\\n");
const spec = JSON.parse(fs.readFileSync(path.join(root, "specs", tool + ".json"), "utf8"));
if (spec.stdoutFile !== undefined) process.stdout.write(fs.readFileSync(spec.stdoutFile));
if (spec.agyCopy === true) {
  const home = process.env.HOME || process.env.USERPROFILE;
  const placement = path.join(home, ".gemini", "config", "plugins", path.basename(args[2]));
  fs.mkdirSync(placement, { recursive: true });
  fs.cpSync(args[2], placement, { recursive: true });
}
process.exitCode = spec.status ?? 0;
`;

const created = new Set<string>();
after(() => created.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

function writeFile(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function tempDir(prefix: string): string {
  // The native spelling: on Windows the JavaScript one may keep the 8.3 short name (RUNNER~1).
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), prefix)),
  );
  created.add(dir);
  return dir;
}

function manifestOf(ext: FixtureExtension): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    name: ext.name,
    version: ext.version ?? "1.0.0",
    description: `Fixture extension ${ext.name} of the extension-family tests.`,
    provenance: { canonical: "https://github.com/crewrig/crewrig" },
    claude: { author: { name: "crewrig contributors" } },
  };
  if (ext.mcp !== "none") {
    doc["mcpServers"] = { default: { command: "node", args: ["${extensionRoot}/dist/index.js"] } };
  }
  return doc;
}

/** Build `dist/extensions/<tier>/<name>` for each fixture extension, plus the descriptors and the vendored YAML. */
export function buildArchive(
  extensions: readonly FixtureExtension[],
  opts: ArchiveOptions = {},
): string {
  const root = tempDir("crewrig-extension-archive-");
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  for (const file of DESCRIPTORS) {
    fs.mkdirSync(path.join(root, "scripts", "lib"), { recursive: true });
    fs.copyFileSync(
      path.join(REPO, "scripts", "lib", file),
      path.join(root, "scripts", "lib", file),
    );
  }
  const vendor = path.join(root, "dist", "vendor", "js-yaml");
  fs.mkdirSync(vendor, { recursive: true });
  fs.copyFileSync(
    path.join(REPO, "node_modules", "js-yaml", "dist", "js-yaml.mjs"),
    path.join(vendor, "js-yaml.mjs"),
  );
  fs.copyFileSync(
    path.join(REPO, "node_modules", "js-yaml", "LICENSE"),
    path.join(vendor, "LICENSE"),
  );
  if (opts.withDist === false) return root;
  const dist = path.join(root, "dist", "extensions");
  for (const tier of opts.emptyTiers ?? [])
    fs.mkdirSync(path.join(dist, tier), { recursive: true });
  for (const ext of extensions) {
    const dir = path.join(dist, ext.tier ?? "core", ext.name);
    writeFile(path.join(dir, "extension.json"), `${JSON.stringify(manifestOf(ext), null, 2)}\n`);
    writeFile(
      path.join(dir, "package.json"),
      `${JSON.stringify({ name: `${ext.name}-extension`, version: ext.version ?? "1.0.0", type: "module", main: "dist/index.js" }, null, 2)}\n`,
    );
    if (ext.mcp !== "missing" && ext.mcp !== "none") {
      writeFile(path.join(dir, "dist", "index.js"), `// fixture entry point of ${ext.name}\n`);
    }
  }
  return root;
}

/** The environment of a run: HOME and the stub PATH; on Windows the system variables that the shell and the lookup read. */
function envOf(home: string, bin: string, tmp: string): NodeJS.ProcessEnv {
  if (process.platform !== "win32") return { HOME: home, USERPROFILE: home, PATH: bin };
  const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";
  return {
    HOME: home,
    USERPROFILE: home,
    PATH: bin,
    SystemRoot: systemRoot,
    ComSpec: process.env["ComSpec"] ?? path.win32.join(systemRoot, "System32", "cmd.exe"),
    PATHEXT,
    TEMP: tmp,
    TMP: tmp,
  };
}

/** A rig with a fresh HOME, a stub-only PATH and the given archive. */
export function makeRig(extensions: readonly FixtureExtension[], opts: RigOptions = {}): Rig {
  const root = tempDir("crewrig-extension-rig-");
  const home = path.join(root, opts.homeName ?? "home");
  const bin = path.join(root, "bin");
  const tmp = path.join(root, "tmp");
  for (const dir of [home, bin, tmp]) fs.mkdirSync(dir, { recursive: true });
  writeFile(path.join(root, "stub.cjs"), STUB_SOURCE);
  return { archive: buildArchive(extensions, opts), root, bin, home, env: envOf(home, bin, tmp) };
}

/** A stub of one CLI: its spec, and its launcher in the stub directory (`#!/bin/sh` on POSIX, `.cmd` on Windows). */
export function stubCli(rig: Rig, name: string, spec: StubSpec = {}): string {
  writeFile(path.join(rig.root, "specs", `${name}.json`), `${JSON.stringify(spec)}\n`);
  const script = path.join(rig.root, "stub.cjs");
  if (process.platform === "win32") {
    const file = path.join(rig.bin, `${name}.cmd`);
    writeFile(file, `@"${process.execPath}" "${script}" ${name} %*\r\n`);
    return file;
  }
  const file = path.join(rig.bin, name);
  writeFile(file, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} ${name} "$@"\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

/** The argv lists a stub recorded, oldest first. */
export function callsOf(rig: Rig, name: string): string[][] {
  const file = path.join(rig.root, "calls.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { tool: string; argv: string[] })
    .filter((call) => call.tool === name)
    .map((call) => call.argv);
}

/** Throw unless every program the flow looks up resolves inside the rig's root (or nowhere). */
function assertStubOnly(rig: Rig): void {
  const inside = (file: string): boolean => {
    const rel = path.relative(rig.root, file);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  for (const name of PROGRAMS) {
    const found = findOnPath(name, rig.env, { platform: process.platform });
    if (found !== undefined && !inside(found)) {
      throw new Error(`REFUSING TO RUN: ${name} resolves to ${found}, outside the rig ${rig.root}`);
    }
  }
}

/** Run the flow in process over the rig's environment, with captured output. */
export async function runFlow(
  rig: Rig,
  request: ExtensionRequest,
  versionRoot: string = rig.archive,
): Promise<Outcome> {
  assertStubOnly(rig);
  const out: string[] = [];
  const err: string[] = [];
  const status = await runExtension(request, {
    versionRoot,
    orgDir: process.cwd(),
    env: rig.env,
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
  });
  return { status, out, err };
}

/** The accepted `install` request of the names and the `--cli` values (none: every present assistant). */
export function installRequest(
  names: readonly string[],
  clis: readonly ExtensionCli[] = [],
): ExtensionRequest {
  return { subcommand: "install", names, clis, allowHooks: false };
}

/** Every file and directory under `dir`, keyed by its relative path: a directory is `dir`, a file its SHA-256 digest. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(dir)) return out;
  const walk = (current: string, rel: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const next = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        out[next] = "dir";
        walk(full, next);
      } else if (entry.isSymbolicLink()) {
        out[next] = `link:${fs.readlinkSync(full)}`;
      } else {
        out[next] = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
      }
    }
  };
  walk(dir, "");
  return out;
}
