// setup-mcp-copilot-rig.ts — the temporary home and repository, the seams and `go()` that the Copilot `mcp`
// step suites share (setup-mcp-copilot-step.test.ts, setup-mcp-copilot-legacy-seqthink.test.ts). Importing this
// module registers the per-test setup and teardown; `root`, `home`, `repo` and `python` are live bindings.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

import type { SpawnResult, Spawner } from "../../lib/setup/context.ts";
import type { FlowDeps, FlowState } from "../../lib/setup/descriptor.ts";
import type { EnsureHttpDeps } from "../../lib/setup/ensure-http.ts";
import { runSetup } from "../../lib/setup/flow.ts";
import { run as mcpStep } from "../../lib/setup/mcp-copilot-step.ts";
import { descriptor } from "../setup-flow-fixtures.ts";
import { plantSystemctl } from "./service-bin-stub.ts";
import { normalize } from "./setup-golden-tree.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const realRepo = path.resolve(here, "..", "..", "..");
const golden = path.join(here, "..", "fixtures", "setup-golden", "copilot");
export const posix = process.platform !== "win32";
const PIN = { min: "3.12.0", maxExclusive: "3.13" };
export const OPERATOR = JSON.stringify(
  { mcpServers: { "operator-tool": { command: "node", args: ["__CREWRIG_REPO_DIR__/op.js"] } } },
  null,
  2,
);
export const ORG = JSON.stringify({
  mcpServers: {
    "org-stdio": { transport: "stdio", command: "org-bin", args: ["--x"] },
    "org-remote": { transport: "http", url: "https://mcp.example.test/mcp" },
    "operator-tool": { transport: "stdio", command: "org-wins" },
  },
});

export let root: string;
export let home: string;
export let repo: string;
export let python: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "setup-mcp-copilot-")));
  home = path.join(root, "home");
  repo = path.join(root, "repo");
  python = path.join(home, ".local/share/pipx/venvs/mempalace/bin/python");
  const copy = (rel: string): void => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.copyFileSync(path.join(realRepo, rel), path.join(repo, rel));
  };
  copy("config/copilot/mcp-config.json.template");
  copy("config/systemd/mempalace-chroma-server.service");
  fs.mkdirSync(path.join(repo, "scripts/lib"), { recursive: true });
  fs.writeFileSync(path.join(repo, "scripts/tls-exec.ts"), "#!/bin/sh\n");
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, "#!/bin/sh\n");
  // `rules-existing` creates `~/.copilot/instructions` before the MCP step runs.
  fs.mkdirSync(path.join(home, ".copilot", "instructions"), { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

export const target = (): string => path.join(home, ".copilot", "mcp-config.json");
export const seed = (rel: string, body: string): void => {
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.writeFileSync(path.join(home, rel), body);
};
const norm = (text: string): string => normalize(text, { root, repo, home });

/** The golden block the step prints: from `Configuring` to the end of the section. */
export function block(
  cell: string,
  until: string | undefined = "Installing library skills",
): string {
  const text = fs.readFileSync(path.join(golden, cell, "stdout.golden"), "utf8");
  const from = text.indexOf("Configuring");
  const to = until === undefined ? text.length : text.indexOf(until);
  return text.slice(from, to);
}
const ok = (stdout = ""): SpawnResult => ({ status: 0, stdout, stderr: "" });
export const spawn: Spawner = (argv) => ok(argv.includes("-c") ? "3.12.0\n" : "");

export interface Opts {
  readonly ensure?: Partial<EnsureHttpDeps>;
  readonly noPython?: boolean;
  readonly noChroma?: boolean;
  readonly argv?: readonly string[];
  readonly events?: string[];
}

function ensureDeps(o: Opts): EnsureHttpDeps {
  return {
    readToken: () => {
      o.events?.push(fs.existsSync(target()) ? "stdio-written" : "stdio-missing");
      return "T".repeat(48);
    },
    probeAccepts: async () => true,
    installDaemon: async () => ({ ok: true, lines: [] }),
    backup: () => undefined,
    register: () => undefined,
    arrangement: () => "stdio",
    present: (cli) => cli !== "gemini",
    ...o.ensure,
  };
}

export async function go(o: Opts = {}) {
  if (o.noChroma !== true) {
    const chroma = path.join(path.dirname(python), "chroma");
    fs.writeFileSync(chroma, "#!/bin/sh\n");
    fs.chmodSync(chroma, 0o755);
  }
  const stdin = new PassThrough();
  stdin.end();
  const out: string[] = [];
  const err: string[] = [];
  let state: FlowState | undefined;
  const deps: FlowDeps = {
    argv: [...(o.argv ?? [])],
    stdin,
    stdout: { write: (t) => out.push(t) },
    stderr: { write: (t) => err.push(t) },
    env: {
      HOME: home,
      CREWRIG_TEST_SERVICE_PLATFORM: "linux",
      CREWRIG_TEST_SERVICE_BIN_DIR: plantSystemctl(path.join(root, "bin")),
    },
    platform: process.platform,
    home,
    repoDir: repo,
    spawn,
    steps: {
      mcp: async (env) => {
        state = env.state;
        await mcpStep(env);
      },
    },
    seams: {
      detect: { detect: () => (o.noPython === true ? undefined : python) },
      offer: { pin: () => PIN },
      chroma: { health: async () => true, now: () => 0, sleep: async () => undefined },
      ensureHttp: ensureDeps(o),
    },
  };
  const status = await runSetup(descriptor(["mcp"], "copilot"), deps);
  return { status, out: norm(out.join("")), err: err.join(""), state };
}

export const entries = (): Record<string, unknown> =>
  (JSON.parse(fs.readFileSync(target(), "utf8")) as { mcpServers: Record<string, unknown> })
    .mcpServers;
