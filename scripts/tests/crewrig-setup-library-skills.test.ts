// crewrig-setup-library-skills.test.ts — the library tier reaches the home of each CLI, compiled for it (spec 0318 R6
// row `library-skills`, R9; ticket #2235).
//
// The template launcher runs `setup --cli <name>` from an organization directory, with the version root extracted
// from an archive built from manifest.txt alone (scripts/tests/lib/org-rig.ts). Every expectation is computed from
// the ARCHIVE's own `dist/library` tree under the extracted version root, never from the CrewRig checkout. The
// organization has no overlay, no extension and no hook (R9). Each bundled script is started from its installed
// location with `--help`; no script of the archive is stubbed. Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import {
  NO_TYPELESS_WARNING,
  runNode,
  trackRigs,
  trackServers,
  treeList,
} from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, type CliName, type World } from "./lib/org-rig.ts";
import { guardRunEnv, isolatedWorld } from "./lib/mode-b-stubs.ts";

const rigs = trackRigs();
const servers = trackServers();

const SKILLS = ["harness-report", "harness-curator", "user-validate", "org-authoring"] as const;
const AGENT = "harness-curator";

/** The directory of the compiled tree of each CLI in the archive's `dist/library`. */
const COMPILED: Readonly<Record<CliName, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".github",
  antigravity: ".agents",
};

/** Where each CLI reads its user-level skills and agents, relative to the home. */
const SKILLS_HOME: Readonly<Record<CliName, string>> = {
  claude: ".claude/skills",
  gemini: ".gemini/skills",
  copilot: ".copilot/skills",
  antigravity: ".gemini/config/skills",
};
const AGENTS_HOME: Readonly<Record<CliName, string>> = {
  claude: ".claude/agents",
  gemini: ".gemini/agents",
  copilot: ".copilot/agents",
  antigravity: ".gemini/config/agents",
};

/** The one script that needs a checkout (owned by #2581): not started here. */
const OWNED_ELSEWHERE = new Set(["harness-curator/scripts/schedule-curator.ts"]);

const seg = (rel: string): string[] => rel.split("/");

/** Files (not directories) under `root`, as `/`-separated paths relative to it, in byte order. */
function filesUnder(root: string): string[] {
  return treeList(root).filter((entry) => !entry.endsWith("/") && !entry.endsWith("@"));
}

function compiledRoot(world: World, cli: CliName): string {
  return path.join(world.versionRoot(), "dist", "library", ...seg(COMPILED[cli]));
}

describe("library-skills: each CLI receives the three library skills with the archive's file set", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 0, harness-report, harness-curator, user-validate and org-authoring hold the files of the archive's dist/library tree`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      for (const skill of SKILLS) {
        const expectedRoot = path.join(compiledRoot(world, cli), "skills", skill);
        const expected = filesUnder(expectedRoot);
        assert.ok(expected.includes("SKILL.md"), `the archive holds ${skill}/SKILL.md for ${cli}`);
        const installedRoot = path.join(world.rig.home, ...seg(SKILLS_HOME[cli]), skill);
        assert.deepEqual(filesUnder(installedRoot), expected, `${skill}: the installed file set`);
        for (const file of expected) {
          assert.ok(
            fs
              .readFileSync(path.join(expectedRoot, ...seg(file)))
              .equals(fs.readFileSync(path.join(installedRoot, ...seg(file)))),
            `${skill}/${file}: the bytes of the archive`,
          );
        }
      }
    });
  }
});

describe("library-skills: each CLI receives the agent harness-curator compiled for it", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: ${AGENT} is installed under ${AGENTS_HOME[cli]} with the bytes of the archive's compiled agent`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const compiled = path.join(compiledRoot(world, cli), "agents", `${AGENT}.md`);
      assert.ok(fs.existsSync(compiled), `the archive holds the agent compiled for ${cli}`);
      const agents = path.join(world.rig.home, ...seg(AGENTS_HOME[cli]));
      const placed = fs.existsSync(agents)
        ? fs.readdirSync(agents).filter((name) => name.startsWith(AGENT))
        : [];
      assert.equal(placed.length, 1, `the home holds the agent ${AGENT} under ${AGENTS_HOME[cli]}`);
      assert.ok(
        fs.readFileSync(compiled).equals(fs.readFileSync(path.join(agents, placed[0] ?? ""))),
        "the installed agent is the archive's compiled agent",
      );
    });
  }
});

describe("library-skills: a bundled script of each skill starts from its installed location", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: every .ts script of the three skills exits 0 with --help (schedule-curator.ts aside)`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const cwd = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-skill-cwd-"));

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const skillsRoot = path.join(world.rig.home, ...seg(SKILLS_HOME[cli]));
      const scripts = SKILLS.flatMap((skill) =>
        filesUnder(path.join(skillsRoot, skill))
          .filter((file) => file.startsWith("scripts/") && file.endsWith(".ts"))
          .map((file) => `${skill}/${file}`),
      ).filter((rel) => !OWNED_ELSEWHERE.has(rel));
      for (const skill of SKILLS)
        assert.ok(
          scripts.some((rel) => rel.startsWith(`${skill}/`)),
          `${skill} bundles a script`,
        );
      try {
        for (const rel of scripts) {
          const result = await runNode(world.rig, path.join(skillsRoot, ...seg(rel)), ["--help"], {
            cwd,
            env: guardRunEnv(world.rig, world.env()),
            nodeArgs: [NO_TYPELESS_WARNING],
          });
          assert.equal(result.code, 0, `${cli} ${rel} --help: ${result.out}`);
        }
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });
  }
});

describe("R9: an organization with no overlay, no extension and no hook gets the library tier and no error", () => {
  test("claude: the bare organization installs the skills and the run reports no error", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    for (const absent of ["AGENTS.org.md", "extensions", "artifacts/org/hooks"])
      assert.equal(fs.existsSync(path.join(dir, absent)), false, `${absent} is absent`);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stderr, /error/i);
    for (const skill of SKILLS)
      assert.ok(fs.existsSync(path.join(world.rig.home, ".claude", "skills", skill, "SKILL.md")));
  });
});
