// crewrig-setup-install-record.test.ts — re-running `setup` is the per-component install and removal of fork mode
// (spec 0315 delta-04 R25; the check of the row `component-install-unlink` of docs/distribution-parity-matrix.md, R28).
//
// The template launcher runs `setup` twice from a version root extracted from an archive built from the manifest
// alone (scripts/tests/lib/org-rig.ts), on Linux and on windows-latest. Between the two runs the organization adds a
// community skill, edits an organization skill, deletes a community skill, its `AGENTS.org.md` and one server of
// `mcp-servers.org.json`. The second run installs the new skill, replaces the edited one, leaves the unchanged one
// byte-identical, removes each deleted placement with one line, and its record lists exactly what remains; a
// `library` skill, `init-team` and the operator's own files are untouched. A first run, a damaged record and a
// placement the operator changed are the three other scenarios of R25.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  CLI_NAMES,
  IGNORE_TEXT,
  SKILL_MD,
  answerArgs,
  newWorld,
  treeDigest,
  type CliName,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

/** Where each CLI installs a skill, relative to the home. */
const SKILLS: Readonly<Record<CliName, string>> = {
  claude: ".claude/skills",
  gemini: ".gemini/skills",
  copilot: ".copilot/skills",
  antigravity: ".gemini/config/skills",
};

const manifest = (names: readonly string[]): string =>
  JSON.stringify({
    mcpServers: Object.fromEntries(
      names.map((n) => [n, { command: `${n}-mcp`, args: ["--stdio"] }]),
    ),
  });

const FIRST = {
  "artifacts/community/skills/acme-gone/SKILL.md": SKILL_MD("acme-gone"),
  "artifacts/community/skills/acme-kept/SKILL.md": SKILL_MD("acme-kept"),
  "artifacts/org/skills/acme-edited/SKILL.md": SKILL_MD("acme-edited"),
  "AGENTS.org.md": "# Acme organization rules\n\nShip carefully.\n",
  "mcp-servers.org.json": manifest(["acme-old", "acme-docs"]),
};

const BOTH_TIERS = answerArgs({ "overlay.community": "yes", "overlay.org": "yes" });
/** The second run keeps the rule files in place, so the removal of the organization-rules file is the record's. */
const RERUN = answerArgs({
  "overlay.community": "yes",
  "overlay.org": "yes",
  "rules-action": "keep",
});

interface RecordedPlacement {
  kind: string;
  path?: string;
  file?: string;
  key?: string;
  name?: string;
  source: string;
  sourceEntry?: string;
}

const at = (world: World, rel: string): string => path.join(world.rig.home, ...rel.split("/"));

function record(world: World, cli: CliName): RecordedPlacement[] {
  const file = at(world, `.crewrig/install-records/${cli}.json`);
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { placements: RecordedPlacement[] })
    .placements;
}

const keyOf = (p: RecordedPlacement): string =>
  p.kind === "path" ? `path ${p.path}` : `entry ${p.file} ${p.key} ${p.name}`;

const shown = (p: RecordedPlacement): string =>
  p.kind === "path" ? `~/${p.path}` : `~/${p.file} .${p.key}.${p.name}`;

function only(
  list: RecordedPlacement[],
  test: (p: RecordedPlacement) => boolean,
  what: string,
): RecordedPlacement {
  const found = list.filter(test);
  assert.equal(
    found.length,
    1,
    `exactly one recorded placement for ${what}: ${JSON.stringify(list)}`,
  );
  return found[0] as RecordedPlacement;
}

/** The servers the CLI's own configuration holds after the run (Claude Code: `~/.claude.json`, kept by the stub). */
function serverNames(world: World, cli: CliName): string[] {
  const file = {
    claude: ".claude.json",
    gemini: ".gemini/settings.json",
    copilot: ".copilot/mcp-config.json",
    antigravity: ".gemini/config/mcp_config.json",
  }[cli];
  const doc = JSON.parse(fs.readFileSync(at(world, file), "utf8")) as { mcpServers?: object };
  return Object.keys(doc.mcpServers ?? {});
}

async function freshOrg(world: World): Promise<string> {
  // The stub `claude` keeps its user-scope servers in ~/.claude.json, which the record reads back.
  fs.mkdirSync(path.join(world.rig.root, "stub-state"), { recursive: true });
  fs.writeFileSync(path.join(world.rig.root, "stub-state", "claude-json"), "");
  return world.makeOrg({ files: FIRST, gitignore: IGNORE_TEXT });
}

describe("R25: re-running setup installs, replaces and removes the organization's components", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: added, edited and deleted components; library, init-team and operator files untouched`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = await freshOrg(world);
      const first = await world.run(dir, "setup", ["--cli", cli, ...BOTH_TIERS]);
      assert.equal(first.code, 0, first.out);
      assert.doesNotMatch(first.out, /Removed: /, "a first run removes nothing");
      const before = record(world, cli);
      const gone = only(
        before,
        (p) => p.source === "artifacts/community/skills/acme-gone",
        "acme-gone",
      );
      const rules = only(before, (p) => p.source === "AGENTS.org.md", "AGENTS.org.md");
      const old = only(before, (p) => p.sourceEntry === "acme-old", "the acme-old server");
      only(before, (p) => p.sourceEntry === "acme-docs", "the acme-docs server");

      const skills = SKILLS[cli];
      const kept = at(world, `${skills}/acme-kept`);
      const untouched = [`${skills}/harness-report`, `${skills}/init-team`].map((rel) =>
        at(world, rel),
      );
      fs.mkdirSync(at(world, `${skills}/operator-own`));
      fs.writeFileSync(at(world, `${skills}/operator-own/SKILL.md`), "mine\n");
      fs.writeFileSync(at(world, `${skills}/operator-note.md`), "mine too\n");
      const digests = [kept, ...untouched, at(world, `${skills}/operator-own`)].map(treeDigest);
      fs.rmSync(path.join(dir, "artifacts/community/skills/acme-gone"), { recursive: true });
      fs.rmSync(path.join(dir, "AGENTS.org.md"));
      fs.writeFileSync(path.join(dir, "mcp-servers.org.json"), manifest(["acme-docs"]));
      fs.appendFileSync(path.join(dir, "artifacts/org/skills/acme-edited/SKILL.md"), "Edited.\n");
      fs.mkdirSync(path.join(dir, "artifacts/community/skills/acme-new"));
      fs.writeFileSync(
        path.join(dir, "artifacts/community/skills/acme-new/SKILL.md"),
        SKILL_MD("acme-new"),
      );

      const second = await world.run(dir, "setup", ["--cli", cli, ...RERUN]);

      assert.equal(second.code, 0, second.out);
      assert.ok(
        fs.existsSync(at(world, `${skills}/acme-new/SKILL.md`)),
        "the added skill is installed",
      );
      assert.match(
        fs.readFileSync(at(world, `${skills}/acme-edited/SKILL.md`), "utf8"),
        /Edited\./,
      );
      for (const p of [gone, rules, old]) {
        const lines = second.out
          .split("\n")
          .filter((line) => line.includes(`Removed: ${shown(p)} `));
        assert.equal(lines.length, 1, `one line names the removal of ${shown(p)}\n${second.out}`);
      }
      assert.equal(
        fs.existsSync(at(world, gone.path ?? "")),
        false,
        "the deleted skill's copy is removed",
      );
      assert.equal(
        fs.existsSync(at(world, rules.path ?? "")),
        false,
        "the organization-rules file is removed",
      );
      assert.deepEqual(
        serverNames(world, cli)
          .filter((n) => n.startsWith("acme-"))
          .sort(),
        ["acme-docs"],
      );
      assert.deepEqual(
        [kept, ...untouched, at(world, `${skills}/operator-own`)].map(treeDigest),
        digests,
        "the unchanged skill, the library skill, init-team and the operator's skill are byte-identical",
      );
      assert.equal(fs.readFileSync(at(world, `${skills}/operator-note.md`), "utf8"), "mine too\n");
      const after = record(world, cli).map(keyOf).sort();
      const removed = new Set([gone, rules, old].map(keyOf));
      const added = only(
        record(world, cli),
        (p) => p.source === "artifacts/community/skills/acme-new",
        "acme-new",
      );
      const expected = [...before.map(keyOf).filter((k) => !removed.has(k)), keyOf(added)].sort();
      assert.deepEqual(after, expected, "the record lists exactly the placements that remain");
    });
  }
});

describe("R25: a first run, a damaged record, a placement the operator changed", () => {
  test("no record: nothing removed, a record written; a damaged record: one line, nothing removed, a new record", async () => {
    const world = await newWorld(rigs, servers);
    const dir = await freshOrg(world);
    const recordFile = at(world, ".crewrig/install-records/gemini.json");

    const first = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);
    assert.equal(first.code, 0, first.out);
    assert.doesNotMatch(first.out, /Removed: |install record/);
    const placed = record(world, "gemini");
    assert.ok(placed.length >= 5, JSON.stringify(placed));

    fs.writeFileSync(recordFile, "{ not json");
    fs.rmSync(path.join(dir, "artifacts/community/skills/acme-gone"), { recursive: true });
    const second = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(second.code, 0, second.out);
    const lines = second.out
      .split("\n")
      .filter((line) => line.includes(path.join(".crewrig", "install-records", "gemini.json")));
    assert.equal(lines.length, 1, second.out);
    assert.match(lines[0] ?? "", /unreadable or not of the expected shape; it is treated as empty/);
    assert.doesNotMatch(second.out, /Removed: /);
    assert.ok(fs.existsSync(at(world, ".gemini/skills/acme-gone/SKILL.md")), "nothing is removed");
    assert.ok(record(world, "gemini").length > 0, "a new record is written");
  });

  test("a recorded placement changed by the operator stays, named in one line, and stays in the record", async () => {
    const world = await newWorld(rigs, servers);
    const dir = await freshOrg(world);
    const first = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);
    assert.equal(first.code, 0, first.out);
    const changed = at(world, ".claude/skills/acme-gone/SKILL.md");
    fs.appendFileSync(changed, "My own note.\n");
    fs.rmSync(path.join(dir, "artifacts/community/skills/acme-gone"), { recursive: true });

    const second = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);

    assert.equal(second.code, 0, second.out);
    assert.match(fs.readFileSync(changed, "utf8"), /My own note\./);
    const lines = second.out
      .split("\n")
      .filter((line) => line.includes("~/.claude/skills/acme-gone"));
    assert.equal(lines.length, 1, second.out);
    assert.match(
      lines[0] ?? "",
      /Left in place: .* it changed since setup wrote it, so setup does not remove it$/,
    );
    only(
      record(world, "claude"),
      (p) => p.path === ".claude/skills/acme-gone",
      "the changed skill",
    );
  });
});

describe("R25, R17: the source a placement came from, and a name that folds onto a framework one", () => {
  test("a skill whose name differs from its folder stays installed while a declined tier still holds it (S3)", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { "artifacts/community/skills/acme-dir/SKILL.md": SKILL_MD("acme-named") },
      gitignore: IGNORE_TEXT,
    });
    const first = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);
    assert.equal(first.code, 0, first.out);
    only(
      record(world, "claude"),
      (p) => p.source === "artifacts/community/skills/acme-dir",
      "acme-dir",
    );

    const declined = answerArgs({ "overlay.community": "no", "overlay.org": "yes" });
    const second = await world.run(dir, "setup", ["--cli", "claude", ...declined]);

    assert.equal(second.code, 0, second.out);
    assert.doesNotMatch(second.out, /Removed: /);
    assert.ok(fs.existsSync(at(world, ".claude/skills/acme-named/SKILL.md")), "still installed");
    only(record(world, "claude"), (p) => p.path === ".claude/skills/acme-named", "acme-named");
  });

  test("a component named Init-team is refused before any write (S1)", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { "artifacts/org/skills/team/SKILL.md": SKILL_MD("Init-team") },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.out,
      /artifacts\/org\/skills\/team: the skill name 'Init-team' is the framework's 'init-team'/,
    );
    assert.equal(fs.existsSync(at(world, ".gemini")), false, "nothing is installed");
  });
});
