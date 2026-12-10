// crewrig-setup-community.test.ts — the community tier and the authored types of a tier, end to end (spec 0315
// delta-04 R18, R19, R26; plan of issue #2234, steps 13 to 16).
//
// The template launcher runs unmodified against an archive built from manifest.txt alone, with the isolation of
// org-rig.ts (a PATH of node, git and stub claude/agy, a temporary HOME, an answer for every question). The
// organization directory holds a skill, an agent, a command, a policy, an MCP declaration and a theme under
// `artifacts/community/`, and a policy under `artifacts/org/`. Each CLI must receive every type at its fork-mode
// destination, or print one line naming the type, the CLI and the reason (R26).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { snapshot, trackRigs, trackServers, treeList } from "./lib/launcher-rig.ts";
import {
  AGENT_MD,
  CLI_NAMES,
  IGNORE_TEXT,
  SKILL_MD,
  answerArgs,
  newWorld,
  type CliName,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const COMMAND_MD = (name: string): string =>
  `---\nname: ${name}\ndescription: "An organization command that the end-to-end tests install."\ntype: command\nmetadata:\n  provenance:\n    canonical: "\${CANONICAL_REPO}"\n    feedback: "\${FEEDBACK_REPO}"\n    version: "1.0.0"\n---\n\nRun ${name}.\n`;

const COMMUNITY = {
  "artifacts/community/skills/acme-community-skill/SKILL.md": SKILL_MD("acme-community-skill"),
  "artifacts/community/agents/acme-community-agent/AGENT.md": AGENT_MD("acme-community-agent"),
  "artifacts/community/commands/acme-command.md": COMMAND_MD("acme-command"),
  "artifacts/community/policies/acme-policy.md": "# Acme policy\n\nBe careful.\n",
  "artifacts/community/mcp-servers/acme-mcp.json": '{"command":"node","args":["acme.js"]}\n',
  "artifacts/community/themes/acme-theme.json": '{"name":"acme","type":"custom"}\n',
  "artifacts/org/policies/acme-org-policy.md": "# Acme org policy\n",
};

/** The role and lifecycle skills and agents that spec 0288 delta-04 R34 keeps out of every tier an archive serves. */
const EXCLUDED = [
  "architect",
  "ci-configurator",
  "ci-debugger",
  "ci-parity",
  "developer",
  "doc-writer",
  "github-actions",
  "gitlab-ci",
  "idea",
  "pr-logbook",
  "pr-reviewer",
  "security",
  "spec-author",
  "tester",
];

const BOTH_TIERS = answerArgs({ "overlay.community": "yes", "overlay.org": "yes" });

function exists(world: World, rel: string): boolean {
  return fs.existsSync(path.join(world.rig.home, ...rel.split("/")));
}

function jsonAt(world: World, rel: string): Record<string, Record<string, unknown>> {
  return JSON.parse(
    fs.readFileSync(path.join(world.rig.home, ...rel.split("/")), "utf8"),
  ) as Record<string, Record<string, unknown>>;
}

/** What each CLI must hold after the run, and the gap lines it must print (R19, R26). */
const EXPECTED: Readonly<
  Record<CliName, { files: string[]; json: [string, string, string][]; gaps: string[] }>
> = {
  claude: {
    files: [
      ".claude/skills/acme-community-skill/SKILL.md",
      ".claude/agents/acme-community-agent.md",
      ".claude/skills/acme-command/SKILL.md",
      ".claude/rules/acme-policy.md",
      ".claude/rules/acme-org-policy.md",
    ],
    json: [],
    gaps: ["Not installed for Claude Code: community/themes (1)"],
  },
  gemini: {
    files: [
      ".gemini/skills/acme-community-skill/SKILL.md",
      ".gemini/commands/acme-command.toml",
      ".gemini/policies/acme-policy.md",
      ".gemini/policies/acme-org-policy.md",
    ],
    json: [
      [".gemini/settings.json", "mcpServers", "acme-mcp"],
      [".gemini/settings.json", "themes", "acme-theme"],
    ],
    gaps: [],
  },
  copilot: {
    files: [
      ".copilot/skills/acme-community-skill/SKILL.md",
      ".copilot/skills/acme-command/SKILL.md",
    ],
    json: [[".copilot/mcp-config.json", "mcpServers", "acme-mcp"]],
    gaps: [
      "Not installed for Copilot CLI: community/agents (1)",
      "Not installed for Copilot CLI: community/policies (1)",
      "Not installed for Copilot CLI: org/policies (1)",
      "Not installed for Copilot CLI: community/themes (1)",
    ],
  },
  antigravity: {
    files: [
      ".gemini/config/skills/acme-community-skill/SKILL.md",
      ".gemini/config/skills/acme-command/SKILL.md",
      ".gemini/antigravity-cli/rules/acme-policy.md",
      ".gemini/antigravity-cli/rules/acme-org-policy.md",
    ],
    json: [[".gemini/antigravity-cli/settings.json", "mcpServers", "acme-mcp"]],
    gaps: ["Not installed for Antigravity CLI: community/themes (1)"],
  },
};

describe("R18, R19, R26: each CLI installs the community tier and the authored types of both tiers", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: every type reaches its fork-mode destination or prints its gap line`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: COMMUNITY, gitignore: IGNORE_TEXT });
      const orgBefore = snapshot(dir);

      const run = await world.run(dir, "setup", ["--cli", cli, ...BOTH_TIERS]);

      assert.equal(run.code, 0, run.out);
      const expected = EXPECTED[cli];
      for (const rel of expected.files) assert.ok(exists(world, rel), `${cli}: ${rel}\n${run.out}`);
      for (const [file, key, name] of expected.json)
        assert.ok(
          jsonAt(world, file)[key]?.[name] !== undefined,
          `${cli}: ${file} .${key}.${name}`,
        );
      const gaps = run.out
        .split("\n")
        .filter((line) => line.includes("Not installed for "))
        .map((line) => line.trim().split(" — ")[0]);
      assert.deepEqual(gaps.sort(), [...expected.gaps].sort(), `${cli}: exactly the gaps of R26`);
      if (cli === "claude")
        assert.ok(
          world.tools
            .calls("claude")
            .some((args) => args.join(" ").startsWith("mcp add --scope user acme-mcp -- node")),
          "the community MCP declaration is registered with claude mcp add",
        );
      assert.doesNotMatch(
        run.out,
        /Tier '(community|org)'[^\n]*scripts\//,
        "a tier line names no framework path",
      );
      assert.deepEqual(snapshot(dir), orgBefore, "the organization directory is unchanged");
    });
  }
});

describe("R17, R19: a malformed authored type stops setup before any write (security pass S4)", () => {
  test("an invalid MCP declaration next to a valid policy: exit 1, the file named, the home unchanged", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        "artifacts/org/policies/acme-policy.md": "# Acme\n",
        "artifacts/org/mcp-servers/broken.json": "{nope",
      },
      gitignore: IGNORE_TEXT,
    });
    const home = (): string[] =>
      snapshot(world.rig.home).filter(
        (line) => line !== ".crewrig/" && !line.startsWith(".crewrig/versions/"),
      );
    const before = home();

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /artifacts\/org\/mcp-servers\/broken\.json: not valid JSON/);
    assert.deepEqual(home(), before, "nothing of the home outside the version cache changed");
  });
});

describe("R18: the community tier is the organization's own", () => {
  test("build compiles dist/community, the archive holds no tier of the organization, no R34 name is installed", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMMUNITY, gitignore: IGNORE_TEXT });

    const build = await world.run(dir, "build");
    const setup = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);

    assert.equal(build.code, 0, build.out);
    assert.equal(setup.code, 0, setup.out);
    assert.ok(
      fs.existsSync(
        path.join(dir, "dist", "community", ".claude", "skills", "acme-command", "SKILL.md"),
      ),
      "dist/community holds the compiled command",
    );
    for (const tier of ["community", "org"])
      assert.equal(
        fs.existsSync(path.join(world.versionRoot(), "artifacts", tier)),
        false,
        `the archive ships no artifacts/${tier}`,
      );
    const installed = treeList(world.rig.home).filter(
      (entry) => !entry.startsWith(".crewrig/versions/"),
    );
    for (const name of EXCLUDED)
      assert.ok(
        !installed.some((entry) =>
          entry.split("/").some((seg) => seg === name || seg === `${name}.md`),
        ),
        `${name} is installed by no tier`,
      );
  });

  test("a declined community tier installs none of its components", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMMUNITY, gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /'community' install skipped\./);
    assert.equal(exists(world, ".claude/skills/acme-community-skill"), false);
    assert.equal(exists(world, ".claude/rules/acme-policy.md"), false);
    assert.ok(exists(world, ".claude/rules/acme-org-policy.md"), "the org tier is still installed");
  });

  test("an organization with no component in either tier says so, and nothing is offered", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const build = await world.run(dir, "build");
    const setup = await world.setup(dir, "gemini");

    assert.equal(build.code, 0, build.out);
    assert.match(build.out, /defines no component \(artifacts\/org and artifacts\/community/);
    assert.equal(setup.code, 0, setup.out);
    assert.doesNotMatch(setup.out, /Install '(community|org)' components/);
  });
});
