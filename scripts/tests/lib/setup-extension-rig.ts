// setup-extension-rig.ts — the world of the organization extension suites of `setup` (spec 0335). It is the launcher world of runtime-rig.ts on the
// extension archive (the full manifest, with the trees of the core and library extensions), an organization clone with its required files,
// declarations, a lock and the releases of its extensions served by the gh stand-in of crewrig-extension-org-rig.ts. The four assistants
// that the flow places copies in are stand-ins: `claude`, `copilot` and `agy` answer their plugin commands from a state file, so that their
// plugin lists follow what was installed, and pass every other command to the toolchain's own stub, so that the steps of setup keep their
// answers. Gemini CLI is a folder, with no stand-in. No network, no login and no real assistant runs: the PATH of a run holds the stubs and
// the toolchain only.

import fs from "node:fs";
import path from "node:path";

import { CONFIG_TOML } from "./author-rig.ts";
import { extensionArchive } from "./launcher-rig.ts";
import type { Rig, TestServer } from "./launcher-rig.ts";
import { answerArgs } from "./org-rig.ts";
import {
  PLACE,
  artifact,
  declare,
  ghServing,
  publish,
  type Artifact,
  type OrgRig,
} from "./crewrig-extension-org-rig.ts";
import { newRuntimeWorld, type RuntimeWorld } from "./runtime-rig.ts";
import { REPO } from "./build-fixture-tree.ts";

export { PLACE };

/** The stand-in of one assistant's plugin commands; every other command goes to `fallback`, the toolchain's own stub. */
function statefulSource(fallback: string): string {
  return `const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const cp = process.getBuiltinModule("node:child_process");
const tool = process.argv[2];
const args = process.argv.slice(3);
const root = path.dirname(process.argv[1]);
const stateFile = path.join(root, "plugins-state.json");
const home = process.env.HOME || process.env.USERPROFILE;
const read = () => {
  try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return { claude: [], copilot: [], markets: [] }; }
};
const state = read();
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const delegate = () => {
  const run = cp.spawnSync(process.execPath, [${JSON.stringify(fallback)}, tool, ...args], { stdio: "inherit", env: process.env });
  process.exit(run.status === null ? 1 : run.status);
};
const plugin = args[0] === "plugin";
// STAND_IN_REFUSE names a plugin subcommand (as "uninstall") that this stand-in refuses: a test of the refusal of a removal.
if (plugin && process.env.STAND_IN_REFUSE && args.includes(process.env.STAND_IN_REFUSE)) {
  console.log("refused by the stand-in");
  process.exit(1);
}
if (tool === "claude" && plugin) {
  if (args[1] === "marketplace" && args[2] === "add") {
    if (!state.markets.includes(args[3])) state.markets.push(args[3]);
    save();
  } else if (args[1] === "list") {
    process.stdout.write(JSON.stringify(state.claude));
  } else if (args[1] === "install") {
    if (!state.claude.some((e) => e.id === args[2])) state.claude.push({ id: args[2], version: "1.0.0", scope: "user", enabled: true });
    save();
    console.log("Successfully installed plugin: " + args[2]);
  } else if (args[1] === "update") {
    if (!state.claude.some((e) => e.id === args[2])) process.exit(1);
    save();
  } else if (args[1] === "uninstall") {
    if (!state.claude.some((e) => e.id === args[2])) {
      console.log('Failed to uninstall plugin "' + args[2] + '": Plugin "' + args[2] + '" not found in installed plugins');
      process.exit(1);
    }
    state.claude = state.claude.filter((e) => e.id !== args[2]);
    save();
    console.log("Successfully uninstalled plugin: " + args[2]);
  }
  process.exit(0);
} else if (tool === "copilot" && plugin) {
  if (args[1] === "marketplace" && args[2] === "add") {
    if (state.markets.includes(args[3])) { console.log('Marketplace "x" already registered'); process.exit(1); }
    state.markets.push(args[3]);
    save();
  } else if (args[1] === "list") {
    process.stdout.write(JSON.stringify(state.copilot));
  } else if (args[1] === "install") {
    const [name, market] = args[2].split("@");
    state.copilot = state.copilot.filter((e) => e.name !== name);
    state.copilot.push({ name, marketplace: market, version: "1.0.0", enabled: true, source: "live", installedFrom: path.join(home, ".crewrig", "copilot-marketplace", name) });
    save();
  } else if (args[1] === "uninstall") {
    const entry = state.copilot.find((e) => e.name === args[2].split("@")[0]);
    if (entry === undefined) { console.log("Plugin is not installed"); process.exit(1); }
    entry.enabled = false;
    save();
    console.log("Plugin disabled. It is still on disk - nothing was removed.");
  }
  process.exit(0);
} else if (tool === "copilot") {
  process.exit(0);
} else if (tool === "agy" && plugin) {
  const plugins = path.join(home, ".gemini", "config", "plugins");
  if (args[1] === "install") {
    const placed = path.join(plugins, path.basename(args[2]));
    fs.rmSync(placed, { recursive: true, force: true });
    fs.mkdirSync(plugins, { recursive: true });
    fs.cpSync(args[2], placed, { recursive: true });
    console.log("Installed to " + placed);
  } else if (args[1] === "list") {
    const rows = fs.existsSync(plugins) ? fs.readdirSync(plugins) : [];
    const listed = rows.filter((name) => fs.existsSync(path.join(plugins, name, "plugin.json"))).map((name) => ({
      name, enabled: true, source: "antigravity", path: path.join(plugins, name),
    }));
    process.stdout.write(JSON.stringify(listed));
  } else if (args[1] === "uninstall") {
    const placed = path.join(plugins, args[2]);
    if (!fs.existsSync(placed)) { console.log('Error: plugin "' + args[2] + '" is not installed'); process.exit(1); }
    fs.rmSync(placed, { recursive: true, force: true });
  }
  process.exit(0);
} else {
  delegate();
}
`;
}

/** Write the stand-ins of claude, copilot and agy into `bin`, each a wrapper that starts the one script with its tool's name. */
export function writeAssistantStandIns(bin: string, fallback: string): void {
  fs.mkdirSync(bin, { recursive: true });
  const script = path.join(bin, "plugins-stand-in.cjs");
  fs.writeFileSync(script, statefulSource(fallback));
  for (const name of ["claude", "copilot", "agy"]) {
    if (process.platform === "win32") {
      fs.writeFileSync(
        path.join(bin, `${name}.cmd`),
        `@"${process.execPath}" "${script}" ${name} %*\r\n`,
      );
      continue;
    }
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${script}' ${name} "$@"\n`);
    fs.chmodSync(file, 0o755);
  }
}

export interface ExtensionSpec {
  readonly name: string;
  readonly version?: string;
  readonly files?: Record<string, string>;
  readonly manifest?: Record<string, unknown>;
}

export interface ExtensionWorld {
  readonly runtime: RuntimeWorld;
  /** The organization clone: the directory `node <org>/crewrig` runs in. */
  readonly org: string;
  /** The rig as an organization rig: the publication and the artifacts are written through it. */
  readonly orgRig: OrgRig;
  /** The artifacts as published, by name. */
  readonly items: ReadonlyMap<string, Artifact>;
  /** The stand-ins directory, first on PATH. */
  readonly bin: string;
  /** The environment of a run: the stand-ins first, the gh stand-in's preload, and the world's own variables. */
  env(extra?: Record<string, string | undefined>): Record<string, string | undefined>;
  /** `node <org>/crewrig setup --cli <cli>` with every question answered except those in `extra` (spec 0256 answers). */
  setup(
    cli: string,
    extra?: readonly string[],
    options?: { readonly stdin?: string; readonly env?: Record<string, string | undefined> },
  ): ReturnType<RuntimeWorld["run"]>;
  /** `node <org>/crewrig <args>` with the run environment. */
  run(
    args: readonly string[],
    options?: { readonly stdin?: string; readonly env?: Record<string, string | undefined> },
  ): ReturnType<RuntimeWorld["run"]>;
}

/**
 * A launcher world whose organization publishes `specs`: the declarations name `PLACE`, `forced` holds what the declarations force, and the
 * lock holds each artifact, whose release the gh stand-in serves (no cache unless `cache` is true).
 */
export async function extensionWorld(
  rigs: { make(): Rig },
  servers: { start(): Promise<TestServer> },
  specs: readonly ExtensionSpec[],
  options: { readonly forced?: readonly string[]; readonly cache?: boolean } = {},
): Promise<ExtensionWorld> {
  const runtime = await newRuntimeWorld(rigs, servers, { archive: await extensionArchive() });
  await runtime.cache();
  const org = runtime.org;
  fs.writeFileSync(path.join(org, "crewrig.config.toml"), CONFIG_TOML);
  for (const [from, to] of [
    ["config/ORGANIZATION.md.template", "config/ORGANIZATION.md"],
    ["config/TOOLS.md.template", "config/TOOLS.md"],
  ] as const) {
    fs.mkdirSync(path.join(org, "config"), { recursive: true });
    fs.copyFileSync(path.join(REPO, from), path.join(org, to));
  }
  const bin = path.join(runtime.rig.root, "stand-ins");
  // The toolchain's own stub answers the commands the stand-ins do not own: it sits in the first PATH directory that holds it.
  const fallback = (runtime.env().PATH ?? "")
    .split(path.delimiter)
    .map((dir) => path.join(dir, "stub.js"))
    .find((file) => fs.existsSync(file));
  if (fallback === undefined) throw new Error("the toolchain stub is not on the PATH of the world");
  writeAssistantStandIns(bin, fallback);
  const gh: Record<string, string> = {};
  const rigLike = { ...runtime.rig, bin, env: gh, org } as unknown as OrgRig;
  const made = specs.map((spec) =>
    artifact(rigLike, spec.name, {
      version: spec.version ?? "1.0.0",
      files: spec.files ?? {},
      ...(spec.manifest === undefined ? {} : { manifest: spec.manifest }),
    }),
  );
  ghServing(rigLike, made);
  declare(org, options.forced === undefined ? {} : { forced: [...options.forced] });
  publish(rigLike, made, options.cache ?? false);
  const items = new Map(made.map((item) => [item.name, item] as const));
  const base = (): string => `${bin}${path.delimiter}${runtime.env().PATH ?? ""}`;
  const env = (
    extra: Record<string, string | undefined> = {},
  ): Record<string, string | undefined> => ({
    ...runtime.env({ ...gh, PATH: base(), ...extra }),
  });
  const run = (
    args: readonly string[],
    opts: { readonly stdin?: string; readonly env?: Record<string, string | undefined> } = {},
  ) =>
    runtime.run(args, {
      cwd: org,
      env: env(opts.env),
      ...(opts.stdin === undefined ? {} : { stdin: opts.stdin }),
    });
  return {
    runtime,
    org,
    orgRig: rigLike,
    items,
    bin,
    env,
    setup: (cli, extra = [], opts = {}) =>
      run(["setup", "--cli", cli, ...answerArgs({}), ...extra], opts),
    run,
  };
}
