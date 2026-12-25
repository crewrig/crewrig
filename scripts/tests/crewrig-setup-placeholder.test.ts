// crewrig-setup-placeholder.test.ts — the warning of spec 0256 requirement 47 through the launcher (`node crewrig setup`,
// spec 0315 R6) on an organization directory. The first run holds what `init` leaves (the two templates copied to
// config/, the catalogs, and the sample team NOVA that the default answers pick): it warns about the organization file,
// the tools file and the team, and exits 0. The second holds filled files and the adopter's own team: no warning.
// The first run reads the shipped templates and NOVA, so it runs upstream only (setup-placeholder-fixtures.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT, answerArgs, newWorld } from "./lib/org-rig.ts";
import { FILLED_ORG, FILLED_TOOLS, OWN_TEAM, realTest } from "./setup-placeholder-fixtures.ts";

const rigs = trackRigs();
const servers = trackServers();

describe("requirement 47 of spec 0256 through the launcher of spec 0315 R6", () => {
  realTest(
    "the files init leaves: exit 0, and a warning for the organization file, the tools file and NOVA",
    async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const result = await world.setup(dir, "claude");
      assert.equal(result.code, 0, result.out);
      // The directory may be spelled through a link on macOS, so only its tail is pinned.
      assert.match(
        result.stderr,
        /^ {2}WARNING: 20-organization\.md still holds the CrewRig placeholder "# \[REQUIRED\] Replace with your organization's actual name\."; every session loads it as your organization's rules\.\n {11}Fill in \S.*config[\\/]ORGANIZATION\.md, then run this setup again and answer refresh\.$/m,
      );
      assert.match(
        result.stderr,
        /^ {2}WARNING: 65-org-tools\.md still holds the CrewRig placeholder "\[Replace with your organization's tooling preferences\.\]"; every session loads it as your organization's rules\.\n {11}Fill in \S.*config[\\/]TOOLS\.md, then run this setup again and answer refresh\.$/m,
      );
      assert.match(
        result.stderr,
        /^ {2}WARNING: 50-team\.md is the CrewRig sample team NOVA, not one of your teams; every session follows its branch prefixes, issue keys and contacts\.\n {11}Describe your team in \S.*config[\\/]teams \(claude \/init-team\), then run this setup again, answer refresh and pick it, or pick no team\.$/m,
      );
      assert.equal(result.stderr.match(/^ {2}WARNING:/gm)?.length, 3, result.stderr);
      assert.ok(fs.existsSync(path.join(world.rig.home, ".claude", "rules", "20-organization.md")));
      assert.ok(fs.existsSync(path.join(world.rig.home, ".claude", "rules", "50-team.md")));
    },
  );

  test("filled organization and tools files and the adopter's own team: no warning", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      gitignore: IGNORE_TEXT,
      files: {
        "config/ORGANIZATION.md": FILLED_ORG,
        "config/TOOLS.md": FILLED_TOOLS,
        "config/teams/MYTEAM.md": OWN_TEAM,
      },
    });
    const result = await world.run(dir, "setup", [
      "--cli",
      "claude",
      ...answerArgs({ "catalogue.team": "MYTEAM" }),
    ]);
    assert.equal(result.code, 0, result.out);
    assert.doesNotMatch(result.stderr, /WARNING:/);
    assert.ok(fs.existsSync(path.join(world.rig.home, ".claude", "rules", "50-team.md")));
  });
});
