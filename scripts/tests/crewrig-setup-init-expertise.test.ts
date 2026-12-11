// crewrig-setup-init-expertise.test.ts — `init-expertise` is a distribution skill (spec 0318 R1, R7; spec 0315
// delta-11 R48; spec 0310 delta-03 R19).
//
// The template launcher runs unmodified against an archive built from the PRODUCTION manifest.txt, so the
// manifest entry is under test. For each CLI, `setup` installs `init-expertise` next to `init-team`, names it in the
// announcement line, never records it in the install record and never removes it; an archive that lacks it makes
// `setup` stop with the message of a missing distribution skill and install nothing of it. Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { resolveManifest } from "../lib/framework-release/manifest.ts";
import {
  REPO,
  testManifestRecords,
  trackRigs,
  trackServers,
  treeList,
} from "./lib/launcher-rig.ts";
import {
  CLI_NAMES,
  IGNORE_TEXT,
  SKILL_MD,
  answerArgs,
  archiveOfVersion,
  newWorld,
  treeDigest,
  type CliName,
  type World,
} from "./lib/org-rig.ts";
import { readTarGz } from "./lib/tar-reader.ts";

const rigs = trackRigs();
const servers = trackServers();

/** Where each CLI reads its user-level skills, relative to the home (Gemini CLI: a skill directory, not a command). */
const SKILLS: Readonly<Record<CliName, string>> = {
  claude: ".claude/skills",
  copilot: ".copilot/skills",
  gemini: ".gemini/skills",
  antigravity: ".gemini/config/skills",
};

/** The four compiled directories the archive carries (spec 0318 R1), one per CLI source tree. */
const COMPILED = [
  ".claude/skills/init-expertise",
  ".gemini/skills/init-expertise",
  ".github/skills/init-expertise",
  ".agents/skills/init-expertise",
] as const;

const ORG_SKILL = "artifacts/org/skills/acme-skill/SKILL.md";

const at = (world: World, rel: string): string =>
  path.join(world.rig.home, ...rel.split("/"));

/** Home paths outside the version cache that mention `needle`. */
function homeMatches(world: World, needle: string): string[] {
  return treeList(world.rig.home).filter(
    (entry) =>
      !entry.startsWith(".crewrig/versions/") && entry.includes(needle),
  );
}

/** The home as the user's tools see it: no cached versions, no timestamped settings backups. */
function userHome(world: World): string[] {
  return treeList(world.rig.home).filter(
    (entry) =>
      !entry.startsWith(".crewrig/versions/") && !/\.bak\.\d/.test(entry),
  );
}

function recordText(world: World, cli: CliName): string {
  const file = at(world, `.crewrig/install-records/${cli}.json`);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

describe("R1, delta-11 R48: the archive built from manifest.txt holds the four compiled directories", () => {
  test("the resolved manifest lists SKILL.md and the scaffold script of init-expertise for the four CLIs", () => {
    const paths = new Set(
      resolveManifest(REPO, testManifestRecords()).map((file) => file.path),
    );

    for (const dir of COMPILED) {
      assert.ok(
        paths.has(`${dir}/SKILL.md`),
        `${dir}/SKILL.md is in the manifest`,
      );
      assert.ok(
        paths.has(`${dir}/scripts/scaffold-config-file.ts`),
        `${dir}/scripts/scaffold-config-file.ts is in the manifest`,
      );
    }
  });

  test("the archive file that the launcher downloads holds them too", async () => {
    const world = await newWorld(rigs, servers);

    const entries = new Set(
      readTarGz(world.archive.file).map((record) => record.path),
    );

    for (const dir of COMPILED) {
      assert.ok(
        entries.has(`${dir}/SKILL.md`),
        `${dir}/SKILL.md is in the archive`,
      );
      assert.ok(
        entries.has(`${dir}/scripts/scaffold-config-file.ts`),
        `${dir} scaffold script`,
      );
    }
  });
});

describe("R48: each CLI installs init-expertise next to init-team", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 0, SKILL.md and the scaffold script are installed, the announcement names it, a second run changes nothing`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const first = await world.setup(dir, cli);
      const afterFirst = userHome(world);
      const second = await world.setup(dir, cli);

      assert.equal(first.code, 0, first.out);
      assert.equal(second.code, 0, second.out);
      for (const skill of ["init-team", "init-expertise"]) {
        assert.ok(
          fs.existsSync(at(world, `${SKILLS[cli]}/${skill}/SKILL.md`)),
          `${skill}/SKILL.md is installed for ${cli}`,
        );
        assert.ok(
          fs.existsSync(
            at(
              world,
              `${SKILLS[cli]}/${skill}/scripts/scaffold-config-file.ts`,
            ),
          ),
          `${skill} scaffold script is installed for ${cli}`,
        );
      }
      assert.match(
        first.stdout,
        /^Installing the organization setup skills \(.*init-expertise.*\)/m,
      );
      assert.deepEqual(
        userHome(world),
        afterFirst,
        "a second run changes nothing",
      );
    });
  }

  test("gemini receives init-expertise as a skill directory and not as a command", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "gemini");

    assert.equal(run.code, 0, run.out);
    assert.ok(
      fs.existsSync(at(world, ".gemini/skills/init-expertise/SKILL.md")),
    );
    assert.deepEqual(
      homeMatches(world, "init-expertise").filter((entry) =>
        entry.startsWith(".gemini/commands"),
      ),
      [],
      "no .gemini/commands entry for init-expertise",
    );
  });

  test("the installed copy is the bytes of the archive's compiled directory", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.equal(
      treeDigest(at(world, ".claude/skills/init-expertise")),
      treeDigest(
        path.join(world.versionRoot(), ".claude", "skills", "init-expertise"),
      ),
    );
  });
});

describe("R48: the install record neither lists nor removes init-expertise", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: not in the record after a run, and still installed after the organization skills are gone`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({
        files: { [ORG_SKILL]: SKILL_MD("acme-skill") },
        gitignore: IGNORE_TEXT,
      });

      const first = await world.setup(dir, cli);

      assert.equal(first.code, 0, first.out);
      assert.ok(
        recordText(world, cli).includes("acme-skill"),
        "the record lists the org skill",
      );
      assert.equal(
        recordText(world, cli).includes("init-expertise"),
        false,
        "not recorded",
      );

      fs.rmSync(path.join(dir, "artifacts", "org", "skills", "acme-skill"), {
        recursive: true,
      });
      const second = await world.run(dir, "setup", [
        "--cli",
        cli,
        ...answerArgs({ "rules-action": "keep" }),
      ]);

      assert.equal(second.code, 0, second.out);
      assert.equal(
        homeMatches(world, "acme-skill").some((entry) =>
          entry.endsWith("SKILL.md"),
        ),
        false,
        "the org skill was removed by the record",
      );
      assert.ok(
        fs.existsSync(at(world, `${SKILLS[cli]}/init-expertise/SKILL.md`)),
        "init-expertise survived the removal run",
      );
      assert.equal(recordText(world, cli).includes("init-expertise"), false);
    });
  }
});

describe("R48: a pinned version that lacks init-expertise stops cleanly", () => {
  const lacking = (): ReturnType<typeof archiveOfVersion> => {
    const remove = resolveManifest(REPO, testManifestRecords())
      .map((file) => file.path)
      .filter((p) => COMPILED.some((dir) => p.startsWith(`${dir}/`)));
    return archiveOfVersion("1.0.0-test.2", { remove });
  };

  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 1 with the missing-distribution-skill message, nothing of init-expertise installed`, async () => {
      const world = await newWorld(rigs, servers, lacking());
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /the pinned version lacks .*init-expertise/);
      assert.deepEqual(
        homeMatches(world, "init-expertise"),
        [],
        "nothing of init-expertise",
      );
      assert.equal(recordText(world, cli).includes("init-expertise"), false);
    });
  }
});
