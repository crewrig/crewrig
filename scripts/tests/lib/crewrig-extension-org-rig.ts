// crewrig-extension-org-rig.ts — the fixture of the organization install and listing suites (spec 0334 R1 to R11). It adds to
// crewrig-extension-rig.ts: an organization directory (configuration, declarations, lock, extension directories), artifacts written
// by the release archive writer and put in the per-user cache or served by a stand-in `gh`, and stateful stand-ins of the four
// assistants, whose `plugin list --json` reflects what was installed. No network, no forge and no assistant is used.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";

import { runExtension } from "../../lib/crewrig-cli/extension/index.ts";
import type { ExtensionCli } from "../../lib/crewrig-cli/runtime/families.ts";
import { writeArchive } from "../../lib/packaging/tar-writer.ts";
import { makeRig, type Outcome, type Rig } from "./crewrig-extension-rig.ts";
import { REPO } from "./build-fixture-tree.ts";
import { emptyForge, release, type FakeForge } from "./fake-publication-forge.ts";
import { CONFIG_TOML } from "./author-rig.ts";

export const WINDOWS = process.platform === "win32";
export const ALL_CLIS: readonly ExtensionCli[] = ["gemini", "claude", "copilot", "antigravity"];
export const PLACE = { forge: "github", host: "github.com", repository: "acme/extensions" };

/** The stateful stand-in of the four assistants: state.json holds their plugin lists, knobs.json what is refused. */
const ASSISTANT_SOURCE = `const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const root = path.dirname(process.argv[1]);
const tool = process.argv[2];
const args = process.argv.slice(3);
const home = process.env.HOME || process.env.USERPROFILE;
const read = (name, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(root, name), "utf8")); } catch { return fallback; }
};
let stdin = "";
try { if (args[1] !== "list") stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(path.join(root, "calls.jsonl"), JSON.stringify({ tool, argv: args, stdin }) + "\\n");
const knobs = read("knobs.json", {});
const line = [tool, ...args].join(" ");
if ((knobs.fail || []).some((text) => line.includes(text))) process.exit(1);
const state = read("state.json", { claude: [], copilot: [], markets: [] });
const save = () => fs.writeFileSync(path.join(root, "state.json"), JSON.stringify(state));
if (args[0] === "plugin" && args[1] === "list") {
  if ((knobs.unreadable || []).includes(tool)) process.stdout.write("not json");
  else process.stdout.write(JSON.stringify(state[tool] || []));
} else if (tool === "claude" && args[0] === "plugin" && (args[1] === "install" || args[1] === "update")) {
  if (!state.claude.some((e) => e.id === args[2])) state.claude.push({ id: args[2] });
  save();
} else if (tool === "copilot" && args[1] === "marketplace") {
  if (state.markets.includes(args[3])) process.exit(1);
  state.markets.push(args[3]);
  save();
} else if (tool === "copilot" && args[1] === "install") {
  const name = args[2].split("@")[0];
  state.copilot = state.copilot.filter((e) => e.name !== name);
  state.copilot.push({ name, source: "live", installedFrom: path.join(home, ".crewrig", "copilot-marketplace", name) });
  save();
} else if (tool === "agy" && args[1] === "install") {
  const placement = path.join(home, ".gemini", "config", "plugins", path.basename(args[2]));
  fs.rmSync(placement, { recursive: true, force: true });
  fs.cpSync(args[2], placement, { recursive: true });
}
`;

export interface OrgRig extends Rig {
  readonly org: string;
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** A stand-in of one assistant on the rig's PATH. */
export function assistant(rig: Rig, name: string): void {
  const script = path.join(rig.root, "assistant.cjs");
  write(script, ASSISTANT_SOURCE);
  if (WINDOWS) {
    write(path.join(rig.bin, `${name}.cmd`), `@"${process.execPath}" "${script}" ${name} %*\r\n`);
    return;
  }
  const file = path.join(rig.bin, name);
  write(file, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} ${name} "$@"\n`);
  fs.chmodSync(file, 0o755);
}

/** A rig with an organization directory holding the declarations, and the four assistants (or those named). */
export function makeOrgRig(
  options: {
    readonly clis?: readonly ExtensionCli[];
    readonly homeName?: string;
    readonly core?: readonly string[];
    readonly declarations?: Record<string, unknown> | null;
  } = {},
): OrgRig {
  const rig = makeRig(
    (options.core ?? []).map((name) => ({ name })),
    {
      emptyTiers: ["core"],
      ...(options.homeName === undefined ? {} : { homeName: options.homeName }),
    },
  );
  const acorn = path.join(rig.archive, "dist", "vendor", "acorn");
  fs.mkdirSync(acorn, { recursive: true });
  fs.copyFileSync(
    path.join(REPO, "node_modules", "acorn", "dist", "acorn.mjs"),
    path.join(acorn, "acorn.mjs"),
  );
  for (const cli of options.clis ?? ALL_CLIS) assistant(rig, cli === "antigravity" ? "agy" : cli);
  const org = path.join(rig.root, "org dir");
  write(path.join(org, "crewrig.config.toml"), CONFIG_TOML);
  if (options.declarations !== null) {
    declare(org, options.declarations ?? {});
  }
  return { ...rig, org };
}

export function declare(org: string, extra: Record<string, unknown> = {}): void {
  write(
    path.join(org, "extensions", "org", "crewrig-extensions.json"),
    json({ schemaVersion: 1, publication: PLACE, ...extra }),
  );
}

export const lockFile = (org: string): string =>
  path.join(org, "extensions", "org", "crewrig-extensions.lock.json");

export interface ArtifactSpec {
  readonly version?: string;
  /** Members merged into the manifest; `undefined` removes one. */
  readonly manifest?: Record<string, unknown>;
  /** Files beside extension.json and package.json. */
  readonly files?: Record<string, string>;
}

export interface Artifact {
  readonly name: string;
  readonly version: string;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly manifest: Record<string, unknown>;
}

/** An artifact as `author pack` writes it: the extension's tree through the release archive writer. */
export function artifact(rig: OrgRig, name: string, spec: ArtifactSpec = {}): Artifact {
  const version = spec.version ?? "1.0.0";
  const manifest: Record<string, unknown> = JSON.parse(
    JSON.stringify({
      name,
      version,
      description: `The ${name} extension.`,
      claude: { author: { name: "acme" } },
      mcpServers: { main: { command: "node", args: ["${extensionRoot}/dist/index.js"] } },
      ...spec.manifest,
    }),
  ) as Record<string, unknown>;
  const tree = fs.mkdtempSync(path.join(rig.root, "pack-"));
  write(path.join(tree, "extension.json"), json(manifest));
  write(path.join(tree, "package.json"), json({ name, version, type: "module" }));
  const files = { "dist/index.js": `// ${name} ${version}\n`, ...spec.files };
  for (const [rel, text] of Object.entries(files)) write(path.join(tree, rel), text);
  const out = path.join(rig.root, `${path.basename(tree)}.tgz`);
  writeArchive(tree, out);
  const bytes = fs.readFileSync(out);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { name, version, bytes, sha256, manifest };
}

export const cacheFile = (rig: Rig, sha256: string): string =>
  path.join(rig.home, ".crewrig", "org-extensions", "cache", `${sha256}.tgz`);

export const lockEntry = (item: Artifact): Record<string, string> => ({
  version: item.version,
  tag: `${item.name}-v${item.version}`,
  asset: `${item.name}-${item.version}.tgz`,
  sha256: item.sha256,
});

/** Lock the artifacts; each one gets its directory, and is put in the cache unless `cache` is false. */
export function publish(rig: OrgRig, items: readonly Artifact[], cache = true): void {
  const entries: Record<string, unknown> = {};
  for (const item of items) {
    entries[item.name] = lockEntry(item);
    write(
      path.join(rig.org, "extensions", "org", item.name, "extension.json"),
      json(item.manifest),
    );
    if (cache) {
      const file = cacheFile(rig, item.sha256);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, item.bytes);
    }
  }
  write(lockFile(rig.org), json({ schemaVersion: 1, extensions: entries }));
}

/** A `gh` on the rig's PATH that answers from the fake publication forge, holding the releases of `items`. */
export function ghServing(rig: Rig, items: readonly Artifact[]): () => FakeForge {
  const forge = emptyForge(
    items.map((item) =>
      release(`${item.name}-v${item.version}`, {
        [`${item.name}-${item.version}.tgz`]: item.bytes,
      }),
    ),
  );
  const stateFile = path.join(rig.root, "forge.json");
  write(stateFile, JSON.stringify(forge));
  const target = path.join(rig.bin, WINDOWS ? "gh.exe" : "gh");
  if (!WINDOWS) fs.symlinkSync(process.execPath, target);
  else {
    try {
      fs.linkSync(process.execPath, target);
    } catch {
      fs.copyFileSync(process.execPath, target);
    }
  }
  const preload = path.join(rig.root, "gh-preload.mjs");
  write(
    preload,
    `import fs from "node:fs";
import path from "node:path";
if (path.basename(process.argv0).replace(/\\.exe$/i, "") === "gh") {
  const args = process.argv.length > 1 ? [path.basename(process.argv[1]), ...process.argv.slice(2)] : [];
  const { answer } = await import(process.env.FAKE_FORGE_MODULE);
  const forge = JSON.parse(fs.readFileSync(process.env.FAKE_FORGE_STATE, "utf8"));
  const run = answer(forge, "gh", args);
  fs.writeFileSync(process.env.FAKE_FORGE_STATE, JSON.stringify(forge));
  fs.writeSync(1, run.stdout);
  fs.writeSync(2, run.stderr);
  process.exit(run.status);
}
`,
  );
  Object.assign(rig.env, {
    NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
    FAKE_FORGE_STATE: stateFile,
    FAKE_FORGE_MODULE: pathToFileURL(path.join(import.meta.dirname, "fake-publication-forge.ts"))
      .href,
  });
  return () => JSON.parse(fs.readFileSync(stateFile, "utf8")) as FakeForge;
}

export interface RunOptions {
  readonly clis?: readonly ExtensionCli[];
  /**
   * `--allow-code`. Absent, it is given when the run has no scripted terminal, so that a test of another behaviour is not a test of
   * consent; the consent tests pass it explicitly, with `false` for a run with no terminal and no flag (spec 0334 R11).
   */
  readonly allowCode?: boolean;
  /**
   * The answers of a terminal, one per question; absent: the run has no terminal. `null` ends the input instead of answering (Ctrl-D),
   * and every question after it finds the input closed. `INT` is Ctrl-C at the question, the byte the terminal sends (spec 0334 R11).
   */
  readonly answers?: readonly (string | null | "INT")[];
}

async function withStdin<T>(
  answers: readonly (string | null | "INT")[] | undefined,
  act: () => Promise<T>,
): Promise<T> {
  const stdin = Object.getOwnPropertyDescriptor(process, "stdin") as PropertyDescriptor;
  const original = process.stdout.write;
  const fake = Object.assign(new PassThrough(), { isTTY: answers !== undefined });
  Object.defineProperty(process, "stdin", { configurable: true, get: () => fake });
  const queue = [...(answers ?? [])];
  // The question is written to standard output, where the declarations are (spec 0334 R11). A write of the same question while
  // its answer is pending (a terminal redraws the line) is not a new question.
  let pending = false;
  if (answers !== undefined) {
    process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (String(chunk).includes("[y/N]") && !pending) {
        pending = true;
        const answer = queue.length > 0 ? queue.shift() : "";
        setImmediate(() => {
          pending = false;
          // Ctrl-C at the question reaches the process as SIGINT: the listener of the question is the one that sees it.
          if (answer === "INT") {
            process.emit("SIGINT");
            return;
          }
          if (fake.writableEnded) return;
          if (answer === null) fake.end();
          else fake.write(`${answer}\n`);
        });
        return true;
      }
      return (original as (...args: unknown[]) => boolean).call(process.stdout, chunk, ...rest);
    }) as typeof process.stdout.write;
  }
  try {
    return await act();
  } finally {
    process.stdout.write = original;
    Object.defineProperty(process, "stdin", stdin);
  }
}

/** Run the flow in process, in the organization directory, with a terminal only when `answers` is given. */
export async function runOrg(
  rig: OrgRig,
  request: { readonly names: readonly string[] } | "list",
  options: RunOptions = {},
  orgDir: string = rig.org,
): Promise<Outcome & { readonly text: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await withStdin(options.answers, () =>
    runExtension(
      request === "list"
        ? { subcommand: "list" }
        : {
            subcommand: "install",
            names: request.names,
            clis: options.clis ?? [],
            allowCode: options.allowCode ?? options.answers === undefined,
          },
      {
        versionRoot: rig.archive,
        orgDir,
        env: rig.env,
        io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      },
    ),
  );
  return { status, out, err, text: [...out, ...err].join("\n") };
}

export interface Call {
  readonly tool: string;
  readonly argv: readonly string[];
  readonly stdin: string;
}

export function calls(rig: Rig): Call[] {
  const file = path.join(rig.root, "calls.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Call);
}

/** The calls that change an assistant. */
export const writesOf = (rig: Rig): string[] =>
  calls(rig)
    .filter((call) => call.argv[1] !== "list")
    .map((call) => [call.tool, ...call.argv].join(" "));

export const knobs = (rig: Rig, value: { fail?: string[]; unreadable?: string[] }): void =>
  write(path.join(rig.root, "knobs.json"), JSON.stringify(value));

export const assistantState = (rig: Rig, value: Record<string, unknown>): void =>
  write(
    path.join(rig.root, "state.json"),
    JSON.stringify({ claude: [], copilot: [], markets: [], ...value }),
  );

/** The folder each assistant reads the installed copy of `name` from. */
export function copyDirOf(rig: Rig, cli: ExtensionCli, name: string): string {
  const rel = {
    gemini: [".gemini", "extensions"],
    claude: [".crewrig", "claude-marketplace"],
    copilot: [".crewrig", "copilot-marketplace"],
    antigravity: [".gemini", "config", "plugins"],
  }[cli];
  return path.join(rig.home, ...rel, name);
}

export const recordFile = (rig: Rig, cli: ExtensionCli): string =>
  path.join(rig.home, ".crewrig", "org-extensions", "records", `${cli}.json`);

export interface RecordDoc {
  readonly assistant: string;
  readonly extensions: Record<
    string,
    {
      readonly version: string;
      readonly artifactSha256: string;
      readonly publication: Record<string, string>;
      readonly locations: readonly { path: string; registration: string }[];
      readonly checkable: boolean;
      readonly files: Record<string, string>;
      readonly consent: {
        readonly required: boolean;
        readonly declared: {
          readonly hooks: readonly { event: string; command: string }[];
          readonly servers: readonly { kind: string; name: string; launch: string }[];
        };
      };
    }
  >;
}

export const recordOf = (rig: Rig, cli: ExtensionCli): RecordDoc =>
  JSON.parse(fs.readFileSync(recordFile(rig, cli), "utf8")) as RecordDoc;
