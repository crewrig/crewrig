// org-checkout-steps.ts — runs the Copilot CLI or Antigravity `mcp` step of a checkout setup over a scratch repository
// whose `mcp-servers.org.json` holds the given text, with the seams of setup-mcp-copilot-step.test.ts and
// setup-mcp-agy-step.test.ts (python, the daemon contract and Chroma are stand-ins). Returns what the step printed on
// each stream and the `mcpServers` it wrote. Not a test file; POSIX only (the step tests of both CLIs skip Windows).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import type { SpawnResult, Spawner } from "../../lib/setup/context.ts";
import type { FlowDeps } from "../../lib/setup/descriptor.ts";
import type { EnsureHttpDeps } from "../../lib/setup/ensure-http.ts";
import { runSetup } from "../../lib/setup/flow.ts";
import * as agy from "../../lib/setup/mcp-agy-step.ts";
import * as copilot from "../../lib/setup/mcp-copilot-step.ts";
import { descriptor } from "../setup-flow-fixtures.ts";
import { plantSystemctl } from "./service-bin-stub.ts";

const REAL = path.resolve(import.meta.dirname, "..", "..", "..");
const ok = (stdout = ""): SpawnResult => ({ status: 0, stdout, stderr: "" });
const spawn: Spawner = (argv) => ok(argv.includes("-c") ? "3.6.0\n" : "");

export interface StepRun {
  readonly out: string[];
  readonly err: string;
  readonly servers: Record<string, unknown>;
}

export async function runCheckoutStep(
  cli: "copilot" | "antigravity",
  manifest: string,
): Promise<StepRun> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-checkout-step-")));
  try {
    const home = path.join(root, "home");
    const repo = path.join(root, "repo");
    const python = path.join(home, ".local/share/pipx/venvs/mempalace/bin/python");
    const copy = (rel: string): void => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.copyFileSync(path.join(REAL, rel), path.join(repo, rel));
    };
    copy("config/systemd/mempalace-chroma-server.service");
    if (cli === "copilot") copy("config/copilot/mcp-config.json.template");
    fs.mkdirSync(path.join(repo, "scripts/lib"), { recursive: true });
    fs.writeFileSync(path.join(repo, "scripts/tls-exec.ts"), "#!/bin/sh\n");
    fs.mkdirSync(path.dirname(python), { recursive: true });
    fs.writeFileSync(python, "#!/bin/sh\n");
    fs.writeFileSync(path.join(path.dirname(python), "chroma"), "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(path.join(home, ".copilot", "instructions"), { recursive: true });
    fs.writeFileSync(path.join(repo, "mcp-servers.org.json"), manifest);

    const stdin = new PassThrough();
    stdin.end();
    const out: string[] = [];
    const err: string[] = [];
    const ensure: EnsureHttpDeps = {
      readToken: () => "T".repeat(48),
      probeAccepts: async () => true,
      installDaemon: async () => ({ ok: true, lines: [] }),
      backup: () => undefined,
      register: () => undefined,
      arrangement: () => "stdio",
      present: (c) => c !== "gemini",
    };
    const deps: FlowDeps = {
      argv: ["--answer", "install-seqthink=yes"],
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
      steps:
        cli === "copilot" ? { mcp: copilot.run } : { "mcp-prepare": agy.prepare, mcp: agy.run },
      seams: {
        detect: { detect: () => python },
        offer: { pin: () => ({ min: "3.6.0", maxExclusive: "3.7" }) },
        chroma: { health: async () => true, now: () => 0, sleep: async () => undefined },
        ensureHttp: ensure,
      },
    };
    await runSetup(descriptor(cli === "copilot" ? ["mcp"] : ["mcp-prepare", "mcp"], cli), deps);
    const target =
      cli === "copilot"
        ? path.join(home, ".copilot", "mcp-config.json")
        : path.join(home, ".gemini", "config", "mcp_config.json");
    const doc = JSON.parse(fs.readFileSync(target, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    return { out: out.join("").split("\n"), err: err.join(""), servers: doc.mcpServers };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
