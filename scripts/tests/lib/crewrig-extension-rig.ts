// crewrig-extension-rig.ts — the fixture of the `extension` family's tests (spec 0321 R1 to R13). An archive tree is built
// in its own mkdtemp directory: `dist/extensions/<tier>/<name>` from the fixture list, the four extension descriptors and
// the vendored js-yaml copied from the checkout's sources and node_modules (never from its dist/). The HOME is fresh and
// the PATH is one directory of recording stubs for the four CLIs, plus node (hermetic-env.ts). runFlow calls runExtension
// in process with captured output, so no `task`, no network and no checkout dist/ is involved.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";

import { createHermeticEnv, writeStub } from "./hermetic-env.ts";
import type { HermeticEnv } from "./hermetic-env.ts";
import { REPO } from "./build-fixture-tree.ts";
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

export interface Rig {
  /** The archive root: `dist/extensions`, `scripts/lib` descriptors and `dist/vendor` beneath it. */
  readonly archive: string;
  readonly hermetic: HermeticEnv;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly callsDir: string;
}

export interface StubSpec {
  readonly status?: number;
  /** A file whose bytes the stub prints on standard output. */
  readonly stdoutFile?: string;
  /** Shell run before the exit; it sees the stub's `$@`. */
  readonly body?: string;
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

const live = new Set<HermeticEnv>();
after(() => live.forEach((h) => h.dispose()));

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

function writeFile(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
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
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-extension-archive-")),
  );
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

/** A rig with a fresh HOME, a stub-only PATH and the given archive. */
export function makeRig(extensions: readonly FixtureExtension[], opts: ArchiveOptions = {}): Rig {
  const hermetic = createHermeticEnv({ poisonPython: false });
  live.add(hermetic);
  const callsDir = path.join(hermetic.root, "calls");
  fs.mkdirSync(callsDir);
  return {
    archive: buildArchive(extensions, opts),
    hermetic,
    home: hermetic.home,
    env: { ...hermetic.env },
    callsDir,
  };
}

/** A recording stub of one CLI: appends its tab-joined argv as one line to `calls/<name>`, then runs `body` and exits. */
export function stubCli(rig: Rig, name: string, spec: StubSpec = {}): string {
  const log = path.join(rig.callsDir, name);
  const record = `{ a=''; for x in "$@"; do a="$a\t$x"; done; printf '%s\\n' "\${a#\t}"; } >> ${quote(log)}`;
  const emit = spec.stdoutFile === undefined ? "" : `cat ${quote(spec.stdoutFile)}\n`;
  return writeStub(
    rig.hermetic,
    name,
    `${record}\n${spec.body ?? ""}\n${emit}exit ${spec.status ?? 0}\n`,
  );
}

/** The body of an `agy` stub that keys the render by its name, as the real CLI does: the copy lands at the placement. */
export const AGY_COPY =
  'd="$HOME/.gemini/config/plugins/$(basename "$3")"; mkdir -p "$d"; cp -R "$3/." "$d/"';

/** The argv lists a stub recorded, oldest first. */
export function callsOf(rig: Rig, name: string): string[][] {
  const file = path.join(rig.callsDir, name);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split("\t"));
}

/** Run the flow in process over the rig's environment, with captured output. */
export async function runFlow(
  rig: Rig,
  request: ExtensionRequest,
  versionRoot: string = rig.archive,
): Promise<Outcome> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await runExtension(request, {
    versionRoot,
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
  return { subcommand: "install", names, clis };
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
