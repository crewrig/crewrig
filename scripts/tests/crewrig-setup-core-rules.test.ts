// crewrig-setup-core-rules.test.ts — the core rules, the system-context store and the Claude profiles reach the
// home in a two-root run (spec 0318 R6 row `core-rules`, R9; ticket #2235).
//
// The template launcher runs `setup --cli <name>` from an organization directory, with the version root extracted
// from an archive built from manifest.txt alone (scripts/tests/lib/org-rig.ts). Every expectation is computed from
// the ARCHIVE's own extracted bytes under the version root, never from the CrewRig checkout. The organization has no
// overlay, no extension and no hook (R9): each check passes with those inputs absent. Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, type CliName, type World } from "./lib/org-rig.ts";
import { isolatedWorld } from "./lib/mode-b-stubs.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

const CANONICAL = "https://github.com/crewrig/crewrig";

/** The deployed name of a core rule file per CLI, relative to the home (spec 0315 R20 destinations). */
const RULE_HOME: Readonly<Record<CliName, (file: string) => string>> = {
  claude: (file) => `.claude/rules/${file}`,
  gemini: (file) => `.gemini/${file.replace(/-/g, "_").replace(/\.md$/, "").toUpperCase()}.md`,
  copilot: (file) => `.copilot/instructions/${file.replace(/\.md$/, "")}.instructions.md`,
  antigravity: (file) =>
    `.gemini/antigravity-cli/${file.replace(/-/g, "_").replace(/\.md$/, "").toUpperCase()}.md`,
};

const home = (world: World, rel: string): string => path.join(world.rig.home, ...rel.split("/"));

/** The files directly under `<version root>/<rel>`, sorted. */
function archiveFiles(world: World, rel: string): string[] {
  const dir = path.join(world.versionRoot(), ...rel.split("/"));
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

/** The text after the authored provenance comment (`<!-- ... -->`) that opens a source. */
function afterAuthoredBlock(text: string): string {
  const end = text.indexOf("-->");
  return end < 0 ? text : text.slice(end + 3).replace(/^\r?\n/, "");
}

describe("core-rules: each CLI receives every core rule, stamped with the organization configuration", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: exit 0, every file of artifacts/core/rules is in the home, marked, with no placeholder left`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const rules = archiveFiles(world, "artifacts/core/rules");
      assert.ok(rules.length > 0, "the archive holds core rules");
      for (const file of rules) {
        const source = fs.readFileSync(
          path.join(world.versionRoot(), "artifacts", "core", "rules", file),
          "utf8",
        );
        const placed = home(world, RULE_HOME[cli](file));
        assert.ok(fs.existsSync(placed), `${file} is installed at ${RULE_HOME[cli](file)}`);
        const text = fs.readFileSync(placed, "utf8");
        assert.match(
          text.split("\n")[0] ?? "",
          new RegExp(
            `^<!-- crewrig-provenance: package="crewrig" version="[^"]+" canonical="${CANONICAL}" feedback="${CANONICAL}" -->$`,
          ),
          `${file}: the first line is the stamped marker with the configured repository`,
        );
        assert.doesNotMatch(text, /\$\{/, `${file}: no placeholder is left`);
        assert.ok(
          text.replace(/\r\n/g, "\n").endsWith(afterAuthoredBlock(source).replace(/\r\n/g, "\n")),
          `${file}: the body is the archive's body`,
        );
      }
    });
  }
});

describe("core-rules: the system-context store holds the archive's files, marker aside, byte for byte", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: ~/.crewrig/system-context/ has every file of artifacts/core/system-context, nothing more; each file starts with the stamped marker line (spec 0316 R11) and every other byte is the archive's`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const expected = archiveFiles(world, "artifacts/core/system-context");
      assert.ok(expected.length > 0, "the archive holds system-context files");
      const store = home(world, ".crewrig/system-context");
      assert.deepEqual(
        fs.readdirSync(store).sort(),
        expected,
        "the store has the archive's file set",
      );
      for (const file of expected) {
        const source = fs.readFileSync(
          path.join(world.versionRoot(), "artifacts", "core", "system-context", file),
          "utf8",
        );
        const text = fs.readFileSync(path.join(store, file), "utf8");
        // Spec 0316 R11 stamps the store: the authored block becomes the one-line marker, every other byte is the
        // archive's. A copy of the whole file would leave the authored `${CANONICAL_REPO}` placeholders in the home.
        assert.match(
          text.split("\n")[0] ?? "",
          /^<!-- crewrig-provenance: package="crewrig" /,
          file,
        );
        assert.doesNotMatch(text, /\$\{/, `${file}: no placeholder is left`);
        assert.equal(
          text.slice(text.indexOf("\n") + 1).replace(/^\r?\n+/, ""),
          afterAuthoredBlock(source).replace(/^(\r?\n)+/, ""),
          `${file}: every byte after the marker is the archive's`,
        );
      }
    });
  }
});

describe("core-rules: the Claude Code profiles are installed where the CLI is pointed at them", () => {
  test("claude: ~/.crewrig/claude-profiles/ holds every file of artifacts/core/claude-profiles, byte for byte", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    const expected = archiveFiles(world, "artifacts/core/claude-profiles");
    assert.deepEqual(expected, ["coordinator.settings.json", "worker.settings.json"]);
    const target = home(world, ".crewrig/claude-profiles");
    assert.deepEqual(fs.readdirSync(target).sort(), expected);
    for (const file of expected) {
      const source = fs.readFileSync(
        path.join(world.versionRoot(), "artifacts", "core", "claude-profiles", file),
      );
      assert.ok(source.equals(fs.readFileSync(path.join(target, file))), `${file} byte for byte`);
      JSON.parse(source.toString("utf8"));
    }
  });

  for (const cli of ["gemini", "copilot", "antigravity"] as const) {
    test(`${cli}: no Claude profile is installed`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      assert.equal(fs.existsSync(home(world, ".crewrig/claude-profiles")), false);
    });
  }
});

describe("R9: an organization with no overlay, no extension and no hook gets the core files and no error", () => {
  test("claude: the bare organization installs rules, store and profiles and the run reports no error", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    for (const absent of ["AGENTS.org.md", "extensions", "artifacts/org/hooks"])
      assert.equal(fs.existsSync(path.join(dir, absent)), false, `${absent} is absent`);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stderr, /error/i);
    for (const file of archiveFiles(world, "artifacts/core/rules"))
      assert.ok(fs.existsSync(home(world, RULE_HOME.claude(file))), file);
    assert.ok(fs.existsSync(home(world, ".crewrig/system-context")));
    assert.ok(fs.existsSync(home(world, ".crewrig/claude-profiles/worker.settings.json")));
  });
});
