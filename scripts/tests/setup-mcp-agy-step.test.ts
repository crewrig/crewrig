// setup-mcp-agy-step.test.ts — the Antigravity `mcp-prepare` and `mcp` steps (spec 0256
// requirements 25-28, as amended) against fake seams in a temporary home and repository. The printed
// block is compared with the golden cells default-answers, operator-mcp-preserved,
// org-mcp-declared, ensure-http-rc1/rc2 and chroma-install-failure of the Antigravity matrix.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { runSetup } from "../lib/setup/flow.ts";
import { prepare } from "../lib/setup/mcp-agy-step.ts";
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
  target,
} from "./lib/setup-mcp-agy-rig.ts";
import { descriptor } from "./setup-flow-fixtures.ts";

describe("antigravity mcp steps", { skip: !posix }, () => {
  it("mcp-prepare prints the resolved path and creates the directory", async () => {
    const out: string[] = [];
    const stdin = new PassThrough();
    stdin.end();
    await runSetup(descriptor(["mcp-prepare"], "antigravity"), {
      argv: [],
      stdin,
      stdout: { write: (t) => out.push(t) },
      stderr: { write: () => undefined },
      env: { HOME: home },
      platform: process.platform,
      home,
      repoDir: repo,
      steps: { "mcp-prepare": prepare },
    });
    assert.equal(out.join(""), `Configuring ${target()}...\n`);
    assert.ok(fs.statSync(path.dirname(target())).isDirectory());
  });

  it("default answers: prints the golden block, writes the mempalace server only", async () => {
    const r = await go();
    assert.equal(r.status, 0);
    assert.equal(r.out, block("default-answers"));
    assert.equal(r.err, "");
    assert.deepEqual(Object.keys(entries()), ["mempalace"]);
    assert.deepEqual(entries()["mempalace"], {
      command: "node",
      args: [
        path.join(repo, "scripts/tls-exec.ts"),
        python,
        path.join(repo, "scripts/lib/mempalace-http-wrapper.py"),
      ],
    });
    assert.equal(r.state?.mempalaceInstalled, true);
    assert.equal(fs.statSync(target()).mode & 0o777, 0o600);
  });

  it("the write follows the Chroma install and precedes the registration; no question is asked", async () => {
    const events: string[] = [];
    const r = await go({ events });
    assert.deepEqual(events, ["stdio-written"]);
    const at = (text: string): number => r.out.indexOf(text);
    assert.ok(at("Enabled and started") < at("  mempalace MCP server configured."));
    assert.ok(at("  mempalace MCP server configured.") < at("Shared memory daemon"));
    assert.ok(!r.out.includes("install-seqthink"));
    assert.ok(!/sequential/i.test(r.out));
  });

  it("operator-mcp-preserved: the operator's server survives, the backup holds the original", async () => {
    seed(".gemini/config/mcp_config.json", `${OPERATOR}\n`);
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

  it("org-mcp-declared: the org servers fold in and the org wins", async () => {
    seed(".gemini/config/mcp_config.json", `${OPERATOR}\n`);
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
    const lines = block("ensure-http-rc1").split("\n");
    const from = lines.findIndex((l) => l.includes("installing and starting it (R18)")) + 1;
    const to = lines.findIndex((l) => l.includes("the daemon supervisor refused"));
    const r = await go({
      ensure: {
        probeAccepts: async () => false,
        installDaemon: async () => ({ ok: false, lines: lines.slice(from, to) }),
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
      },
    });
    assert.equal(r.status, 0);
    assert.equal(r.out, block("ensure-http-rc2"));
    assert.ok("mempalace" in entries());
  });

  it("chroma-install-failure: exit 1 after the install's ERROR line, nothing written", async () => {
    const r = await go({ noChroma: true });
    assert.equal(r.status, 1);
    assert.equal(r.out, `${block("chroma-install-failure", undefined)}\n`);
    assert.equal(fs.existsSync(target()), false);
  });

  it("MemPalace absent: an empty server list is written, nothing is ensured", async () => {
    const events: string[] = [];
    const r = await go({ noPython: true, events });
    assert.equal(r.status, 0);
    assert.deepEqual(events, []);
    assert.equal(r.state?.mempalaceInstalled, false);
    assert.deepEqual(Object.keys(entries()), []);
    assert.ok(r.out.includes("  MemPalace not found.\n"));
    assert.ok(r.out.endsWith("  Installed: mcp_config.json\n\n"));
  });
});
