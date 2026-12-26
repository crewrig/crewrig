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
        if (skill === "harness-curator")
          assert.ok(
            expected.some((file) => file.startsWith("scripts/schedule/")),
            `${skill} ships the modules of the scheduled job`,
          );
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

/**
 * A copy of the retired agent as an earlier release installed it, with CrewRig provenance in the shape of its CLI: the
 * YAML carrier, or on Gemini CLI the HTML comment after the frontmatter (emit-agents.ts).
 */
function earlierCopy(cli: CliName): string {
  const head = `---\nname: ${AGENT}\ndescription: "An earlier copy."\ntype: agent\n`;
  const body = "\n# Harness curator\n\nAn earlier release's copy.\n";
  if (cli === "gemini")
    return `${head}---\n<!-- crewrig-provenance: package="crewrig" version="1.3.0" canonical="https://github.com/crewrig/crewrig" -->\n${body}`;
  return `${head}metadata:\n  provenance:\n    canonical: "https://github.com/crewrig/crewrig"\n    version: "1.3.0"\n---\n${body}`;
}

describe("library-skills: no retired agent is left under the agents home of each CLI (#2375)", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: after a setup no ${AGENT}* entry is under ${AGENTS_HOME[cli]}, and the copy an earlier release installed is backed up`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const agents = path.join(world.rig.home, ...seg(AGENTS_HOME[cli]));
      fs.mkdirSync(agents, { recursive: true });
      fs.writeFileSync(path.join(agents, `${AGENT}.md`), earlierCopy(cli));

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(
        fs.readdirSync(agents).filter((name) => name.startsWith(AGENT)),
        [],
        `no ${AGENT}* entry under ${AGENTS_HOME[cli]}`,
      );
      const backups = filesUnder(path.join(world.rig.home, ".crewrig", "backups", cli));
      assert.ok(
        backups.some((rel) => rel.endsWith(`/${AGENT}.md`)),
        `the earlier copy is backed up: ${backups.join(", ")}`,
      );
    });
  }
});

// The scheduled job names the path the skill was started by (spec 0323 R11): each CLI holds a copy of its own.
describe("library-skills: the installed skill directory is a real directory, not a symbolic link", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: every library skill directory under ${SKILLS_HOME[cli]}`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      for (const skill of SKILLS) {
        const installed = path.join(world.rig.home, ...seg(SKILLS_HOME[cli]), skill);
        assert.ok(fs.lstatSync(installed).isDirectory(), `${installed} is a real directory`);
      }
    });
  }
});

describe("library-skills: a bundled script of each skill starts from its installed location", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: every .ts script of the three skills exits 0 with --help (its schedule/ modules included)`, async () => {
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
      );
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
