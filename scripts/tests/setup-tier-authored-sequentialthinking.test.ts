// setup-tier-authored-sequentialthinking.test.ts — `sequentialthinking` is no longer a framework-reserved name
// (issue #2551): an organization tier may declare it in `mcp-servers/sequentialthinking.json`, the preflight
// accepts it, the install writes it as declared on every CLI, and the removal of an earlier CrewRig entry
// (legacy-seqthink.ts) never touches a tier declaration.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import type { Cli } from "../lib/setup/context.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import { FRAMEWORK, JSON_CONFIGS, preflight, rig } from "./lib/tier-authored-security-rig.ts";

const PKG = "@modelcontextprotocol/server-sequential-thinking";
const DECLARATION = `{"command":"npx","args":["-y","${PKG}"]}`;

describe("a tier declaration named sequentialthinking", () => {
  test("is accepted by the preflight", () => {
    const alone = rig({ "artifacts/community/mcp-servers/sequentialthinking.json": DECLARATION });
    assert.deepEqual(preflight(alone.org), { status: 0, err: [] });
  });

  for (const cli of Object.keys(JSON_CONFIGS) as Cli[]) {
    test(`${cli}: is installed as declared, with no removal line and no framework warning`, () => {
      const config = JSON_CONFIGS[cli] ?? "";
      const r = rig(
        { "artifacts/community/mcp-servers/sequentialthinking.json": DECLARATION },
        { [config]: FRAMEWORK },
      );

      installAuthoredTypes({ ctx: r.ctx, cli, tier: "community" });

      const servers = (
        JSON.parse(fs.readFileSync(path.join(r.home, config), "utf8")) as {
          mcpServers: Record<string, { command?: string; args?: string[] }>;
        }
      ).mcpServers;
      assert.equal(servers["sequentialthinking"]?.command, "npx");
      assert.deepEqual(servers["sequentialthinking"]?.args, ["-y", PKG]);
      assert.deepEqual(servers["mempalace"], { command: "framework" });
      assert.doesNotMatch(r.out.join("\n"), /framework-managed|removed the entry/);
    });
  }
});
