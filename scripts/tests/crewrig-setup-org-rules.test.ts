// crewrig-setup-org-rules.test.ts — `AGENTS.org.md` reaches every CLI in a two-root run (spec 0315 delta-04 R20,
// R26; the check of the row `agents-org` of docs/distribution-parity-matrix.md, R28).
//
// The template launcher runs `setup` from a version root extracted from an archive built from the manifest alone
// (scripts/tests/lib/org-rig.ts), on Linux and on windows-latest. Each CLI receives the organization's rules at its
// destination of R20, Claude Code at a rule file of its rules home, read from the organization directory and never
// from the version root; an organization without the file gets no rules file and the line of R17 that names it.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, newWorld, type CliName } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const RULES = "# Acme organization rules\n\nAlways cite the Acme handbook.\n";

/** Where each CLI loads the organization rules from, relative to the home (spec 0315 R20). */
const DESTINATIONS: Readonly<Record<CliName, string>> = {
  claude: ".claude/rules/66-org-rules.md",
  gemini: ".gemini/66_ORG_RULES.md",
  copilot: ".copilot/instructions/66-org-rules.instructions.md",
  antigravity: ".gemini/antigravity-cli/66_ORG_RULES.md",
};

describe("R20: the organization rules reach each of the four CLIs", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: AGENTS.org.md is installed at ${DESTINATIONS[cli]}, the organization directory unchanged`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: { "AGENTS.org.md": RULES }, gitignore: IGNORE_TEXT });
      const before = snapshot(dir);

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const placed = path.join(world.rig.home, DESTINATIONS[cli]);
      assert.equal(fs.readFileSync(placed, "utf8"), RULES, `${cli} receives the rules`);
      assert.doesNotMatch(run.out, /absent organization overlays[^\n]*AGENTS\.org\.md/);
      assert.deepEqual(snapshot(dir), before, "nothing is written in the organization directory");
    });
  }
});

describe("R17, R26: an organization without AGENTS.org.md gets no rules file, and says so", () => {
  test("claude: no 66 rule file, exit 0, the absent line names AGENTS.org.md", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.existsSync(path.join(world.rig.home, DESTINATIONS.claude)), false);
    assert.match(
      run.out,
      /absent organization overlays, nothing is deployed for them: [^\n]*AGENTS\.org\.md/,
    );
  });
});
