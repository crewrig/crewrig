// setup-tier-mcp-operator-override.test.ts — a tier MCP declaration that replaces an entry the operator added warns
// (spec 0315 R33, spec 0091 R11; issue #2284). `crewrig setup --cli <cli>` runs as a real child process of the
// two-root launcher rig. The org ships `artifacts/org/mcp-servers/github.json` while the CLI's MCP file already holds
// an operator `github` entry: the run prints the R11 warning and the backup line, the org entry wins, the `.bak`
// holds the operator's entry and the declaration's values are not printed. An entry crewrig wrote on the previous run
// is replaced silently. The record never takes a new placement at the legacy Antigravity pair (R47): it is carried
// over from the previous record only.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { overrideOrgWarning } from "../lib/setup/org-mcp-fold.ts";
import type { Placement } from "../lib/setup/install-record.ts";
import { readRecord, writeRecord } from "../lib/setup/install-record-file.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT, answerArgs, newWorld, type World } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const SRC = "artifacts/org/mcp-servers/github.json";
const ORG_ENTRY = { command: "org-github-cmd", args: ["--org-secret-arg"] };
const OPERATOR = { command: "operator-github-cmd" };
const FILES = [
  { cli: "gemini", file: ".gemini/settings.json" },
  { cli: "copilot", file: ".copilot/mcp-config.json" },
  { cli: "antigravity", file: ".gemini/config/mcp_config.json" },
] as const;
const BOTH = answerArgs({ "overlay.community": "yes", "overlay.org": "yes" });
const RERUN = answerArgs({
  "overlay.community": "yes",
  "overlay.org": "yes",
  "rules-action": "keep",
});

const at = (world: World, rel: string): string => path.join(world.rig.home, ...rel.split("/"));
const servers_ = (world: World, rel: string): Record<string, unknown> =>
  (
    JSON.parse(fs.readFileSync(at(world, rel), "utf8")) as {
      mcpServers?: Record<string, unknown>;
    }
  ).mcpServers ?? {};
const org = (world: World): string =>
  world.makeOrg({
    files: { [SRC]: `${JSON.stringify(ORG_ENTRY)}\n` },
    gitignore: IGNORE_TEXT,
  });

describe("R11: a tier MCP declaration that replaces an operator entry warns and keeps the entry in the backup", () => {
  for (const { cli, file } of FILES) {
    test(`${cli}: the operator's github entry is replaced with the warning, the backup line and a .bak`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = org(world);
      fs.mkdirSync(path.dirname(at(world, file)), { recursive: true });
      fs.writeFileSync(at(world, file), JSON.stringify({ mcpServers: { github: OPERATOR } }));

      const run = await world.run(dir, "setup", ["--cli", cli, ...BOTH]);

      assert.equal(run.code, 0, run.out);
      const lines = run.out.split("\n");
      const warn = lines.indexOf(overrideOrgWarning("github"));
      assert.notEqual(warn, -1, `the exact warning line is printed:\n${run.out}`);
      assert.equal(
        lines.filter((l) => l.includes("WARNING: org-declared MCP server 'github'")).length,
        1,
      );
      const backup = lines[warn + 1] ?? "";
      assert.ok(
        backup.startsWith("           The prior entry is preserved in the timestamped backup: ") &&
          backup.endsWith(`${path.join(...file.split("/"))}.bak`),
        `the backup line names the .bak path: ${backup}`,
      );
      assert.deepEqual(
        servers_(world, file)["github"],
        // Copilot CLI's entry carries its own `type`; the org's command and arguments are what must win.
        cli === "copilot" ? { ...ORG_ENTRY, type: "stdio" } : ORG_ENTRY,
        "the org entry wins",
      );
      // The .bak is the file as the run found it before the tier merge: earlier steps may have added their own servers.
      const kept = JSON.parse(fs.readFileSync(`${at(world, file)}.bak`, "utf8")) as {
        mcpServers: Record<string, unknown>;
      };
      assert.deepEqual(kept.mcpServers["github"], OPERATOR, "the .bak holds the operator entry");
      assert.doesNotMatch(
        run.out,
        /org-github-cmd|org-secret-arg/,
        "no declaration value is printed",
      );
    });

    test(`${cli}: an entry crewrig wrote on the previous run is replaced without a warning`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = org(world);
      const first = await world.run(dir, "setup", ["--cli", cli, ...BOTH]);
      assert.equal(first.code, 0, first.out);
      assert.doesNotMatch(first.out, /WARNING: org-declared MCP server 'github'/);
      fs.writeFileSync(path.join(dir, SRC), `${JSON.stringify({ command: "org-v2" })}\n`);

      const second = await world.run(dir, "setup", ["--cli", cli, ...RERUN]);

      assert.equal(second.code, 0, second.out);
      assert.doesNotMatch(second.out, /WARNING: org-declared MCP server 'github'/);
    });
  }
});

describe("R47: the install record never takes a new placement at the legacy Antigravity pair", () => {
  const LEGACY = ".gemini/antigravity-cli/settings.json";
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "legacy-record-")));
  after(() => fs.rmSync(home, { recursive: true, force: true }));
  const legacy: Placement = {
    kind: "entry",
    type: "entry",
    file: LEGACY,
    key: "mcpServers",
    name: "github",
    source: SRC,
    sha256: "b".repeat(64),
  } as Placement;
  const quiet = { err: () => undefined };

  test("a legacy placement with no matching previous placement is not written", () => {
    const h = fs.mkdtempSync(path.join(home, "new-"));

    writeRecord(h, "antigravity", [legacy], []);

    assert.deepEqual(readRecord(h, "antigravity", quiet), []);
  });

  test("the same legacy placement present in previous is carried over", () => {
    const h = fs.mkdtempSync(path.join(home, "carried-"));

    writeRecord(h, "antigravity", [legacy], [legacy]);

    assert.deepEqual(readRecord(h, "antigravity", quiet), [legacy]);
  });
});
