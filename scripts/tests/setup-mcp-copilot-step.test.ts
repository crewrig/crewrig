// setup-mcp-copilot-step.test.ts — the Copilot `mcp` step (spec 0256 requirements 25-28, as amended)
// against fake seams in a temporary home and repository. The printed block and the sha256 of the
// written file are compared with the golden cells default-answers, operator-mcp-preserved,
// org-mcp-declared, ensure-http-rc0/1/2 and chroma-install-failure of the Copilot matrix.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { runSetup } from "../lib/setup/flow.ts";
import { run as mcpStep } from "../lib/setup/mcp-copilot-step.ts";
import {
  ORG,
  OPERATOR,
  block,
  entries,
  go,
  home,
  posix,
  python,
  repo,
  seed,
  spawn,
  target,
} from "./lib/setup-mcp-copilot-rig.ts";
import { descriptor } from "./setup-flow-fixtures.ts";

describe("copilot mcp step", { skip: !posix }, () => {
  it("default answers: prints the golden block and writes the golden file", async () => {
    const r = await go();
    assert.equal(r.status, 0);
    assert.equal(r.out, block("default-answers"));
    assert.equal(r.state?.mempalaceInstalled, true);
    assert.equal(r.state?.pythonBin, python);
    assert.equal(r.state?.mempalaceVersion, "3.12.0");
    assert.equal(r.err, "");
    assert.equal(fs.statSync(target()).mode & 0o777, 0o600);
  });

  it("writes the stdio entry BEFORE the HTTP registration is attempted", async () => {
    const events: string[] = [];
    await go({ events });
    assert.deepEqual(events, ["stdio-written"]);
    const mempalace = entries()["mempalace"] as { command: string; args: string[] };
    assert.equal(mempalace.command, "node");
    assert.deepEqual(mempalace.args, [
      path.join(repo, "scripts/tls-exec.ts"),
      python,
      path.join(repo, "scripts/lib/mempalace-http-wrapper.py"),
    ]);
  });

  it("operator-mcp-preserved: the operator's server survives, the backup holds the original", async () => {
    seed(".copilot/mcp-config.json", `${OPERATOR}\n`);
    const r = await go();
    assert.equal(r.out, block("operator-mcp-preserved"));
    const [backup] = fs.readdirSync(path.dirname(target())).filter((f) => f.includes(".bak."));
    assert.ok(backup !== undefined);
    assert.equal(
      fs.readFileSync(path.join(path.dirname(target()), backup), "utf8"),
      `${OPERATOR}\n`,
    );
    assert.ok("operator-tool" in entries());
  });

  it("org-mcp-declared: the org servers fold in, the org wins over the operator's entry", async () => {
    seed(".copilot/mcp-config.json", `${OPERATOR}\n`);
    fs.writeFileSync(path.join(repo, "mcp-servers.org.json"), `${ORG}\n`);
    const r = await go();
    assert.equal(r.out, block("org-mcp-declared"));
    assert.deepEqual(Object.keys(entries()).sort(), [
      "mempalace",
      "operator-tool",
      "org-remote",
      "org-stdio",
    ]);
  });

  it("ensure-http-rc1: only the stdio warning is printed, the entry stays, no throw", async () => {
    const r = await go({
      ensure: {
        probeAccepts: async () => false,
        installDaemon: async () => ({
          ok: false,
          lines: rcLines("ensure-http-rc1"),
        }),
      },
    });
    assert.equal(r.status, 0);
    assert.equal(r.out, block("ensure-http-rc1"));
    assert.equal(r.state?.mempalaceInstalled, true);
    assert.ok("mempalace" in entries());
  });

  it("ensure-http-rc2: only the lockout warning is printed, the entry stays, no throw", async () => {
    const r = await go({
      ensure: {
        readToken: () => {
          throw new Error("no token");
        },
        probeAccepts: async () => true,
      },
    });
    assert.equal(r.status, 0);
    assert.equal(r.out, block("ensure-http-rc2"));
    assert.equal(r.state?.mempalaceInstalled, true);
    assert.ok("mempalace" in entries());
  });

  it("ensure-http-rc0: the HTTP daemon line closes the section", async () => {
    const r = await go();
    assert.ok(r.out.includes("  MemPalace reaches shared memory through the HTTP daemon.\n\n"));
  });

  it("chroma-install-failure: exit 1 after the install's ERROR line, nothing written", async () => {
    const r = await go({ noChroma: true });
    assert.equal(r.status, 1);
    assert.equal(r.out, `${block("chroma-install-failure", undefined)}\n`);
    assert.equal(fs.existsSync(target()), false);
  });

  it("MemPalace absent: the template is written without mempalace, nothing is ensured", async () => {
    const events: string[] = [];
    const r = await go({ noPython: true, events });
    assert.equal(r.status, 0);
    assert.deepEqual(events, []);
    assert.equal(r.state?.mempalaceInstalled, false);
    assert.deepEqual(Object.keys(entries()), []);
    assert.match(
      r.out,
      /^Configuring ~\/\.copilot\/mcp-config\.json\.\.\.\n {2}MemPalace not found\.\n/,
    );
    assert.match(r.out, /\n {2}MemPalace install skipped\.|pipx not found/);
    assert.ok(r.out.includes("  Installed: mcp-config.json (mempalace omitted from mcpServers)\n"));
    assert.ok(r.out.endsWith("omitted from mcpServers)\n\n"));
  });

  it("an out-of-range MemPalace prints its two ERROR lines on stdout and exits 1", async () => {
    const min = "4.0.0";
    const max = "5";
    const strict = { pin: () => ({ min, maxExclusive: max }) };
    const stdin = new PassThrough();
    stdin.end();
    const out: string[] = [];
    const status = await runSetup(descriptor(["mcp"], "copilot"), {
      argv: [],
      stdin,
      stdout: { write: (t) => out.push(t) },
      stderr: { write: () => undefined },
      env: { HOME: home },
      platform: process.platform,
      home,
      repoDir: repo,
      spawn,
      steps: { mcp: mcpStep },
      seams: { detect: { detect: () => python }, offer: strict },
    });
    assert.equal(status, 1);
    assert.equal(
      out.join(""),
      "Configuring ~/.copilot/mcp-config.json...\n" +
        `  ERROR: MemPalace 3.12.0 is outside the supported range >=${min},<${max}.\n` +
        `         Install a supported version with: pipx install --force 'mempalace>=${min},<${max}'\n`,
    );
  });
});

/** The daemon-install lines the golden prints between the R18 notice and the R19 error. */
function rcLines(cell: string): string[] {
  const lines = block(cell).split("\n");
  const from = lines.findIndex((l) => l.includes("installing and starting it (R18)")) + 1;
  const to = lines.findIndex((l) => l.includes("the daemon supervisor refused"));
  return lines.slice(from, to);
}
