// setup-retired-agents.test.ts — a retired `library` agent is not installed, and an installed copy that CrewRig wrote is
// backed up and removed (spec 0256 requirement 48, issue #2375). Every case but the last two groups drives the real `tiers`
// step with each CLI's own homes, so it fails without the call in steps-tiers.ts or the filter of the tier installs.
// The copies are what the real build emits for a source of the retired name. The home is a temporary directory.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { newPlacementLog } from "../lib/setup/install-record.ts";
import { retireInstalledAgents, type RetireCtx } from "../lib/setup/retired-agents.ts";
import {
  at,
  backupDirs,
  compiled,
  DESCRIPTORS,
  has,
  NAME,
  POSIX,
  read,
  rigFor,
  said,
} from "./setup-retired-agents-fixtures.ts";
import { sandbox, useSandbox } from "./setup-flow-fixtures.ts";
import { put, sink, treeOf } from "./setup-home-link-fixtures.ts";

useSandbox();

for (const real of DESCRIPTORS) {
  const { cli, agents, skill, flat, older, stage, setup, backups, assertRemovedLine, assertKept } =
    rigFor(real);
  const copilot = cli === "copilot";

  describe(`retired library agent, ${cli}`, () => {
    for (const [state, edit] of [
      ["unedited", ""],
      ["edited", "My note: é\r\n"],
    ] as const) {
      test(`an ${state} copy is backed up byte for byte and removed; a stale tier does not replace it`, async () => {
        const text = compiled(cli) + edit;
        put(at(flat), text);
        put(at(skill), "the skill\n");
        stage("library", NAME, compiled(cli));

        const r = await setup();

        assert.equal(r.status, 0, r.err);
        assert.equal(has(flat), false);
        assert.deepEqual(backups(), { [`${NAME}.md`]: text });
        assertRemovedLine(r, flat);
        assert.equal(read(skill), "the skill\n");
      });
    }

    test("a stale library tier that still holds the agent is not installed; its neighbour is", async () => {
      stage("library", NAME, compiled(cli));
      stage("library", "keeper", "keeper\n");

      const r = await setup();

      assert.equal(r.status, 0, r.err);
      assert.equal(read(`${agents}/keeper.md`), "keeper\n");
      assert.equal(has(flat), false);
      assert.doesNotMatch(r.out, /Installed agent: library\/harness-curator/);
      assert.deepEqual(said(r), []);
    });

    for (const tier of ["community", "org"]) {
      test(`the ${tier} tier's agent of that name is installed, and kept with no line`, async () => {
        stage(tier, NAME, compiled(cli));

        const r = await setup("yes");

        assertKept(r, flat, compiled(cli));
        assert.deepEqual(said(r), []);
      });

      test(`a copy stays, with no line, when the ${tier} tier holds the name but is declined`, async () => {
        stage(tier, NAME, "theirs\n");
        put(at(flat), compiled(cli));

        const r = await setup();

        assertKept(r, flat, compiled(cli));
        assert.deepEqual(said(r), []);
      });
    }

    test("a copy that the install record lists stays, with no line", async () => {
      put(at(flat), compiled(cli));
      const source = `artifacts/org/agents/${NAME}/AGENT.md`;
      const placement = { kind: "path", type: "file", path: flat, source, sha256: "0".repeat(64) };
      const record = { version: 1, cli, placements: [placement] };
      put(at(`.crewrig/install-records/${cli}.json`), JSON.stringify(record));

      const r = await setup();

      assertKept(r, flat, compiled(cli));
      assert.deepEqual(said(r), []);
    });

    test("a damaged install record does not keep the copy and prints no record warning", async () => {
      put(at(flat), compiled(cli));
      put(at(`.crewrig/install-records/${cli}.json`), "not json");

      const r = await setup();

      assert.equal(has(flat), false, r.err);
      assertRemovedLine(r, flat);
      assert.doesNotMatch(r.err, /install record/);
    });

    test("a home with no copy gets no line, and a second run says nothing", async () => {
      const none = await setup();
      put(at(flat), compiled(cli));
      const first = await setup();
      const second = await setup();

      assert.deepEqual(said(none), []);
      assertRemovedLine(first, flat);
      assert.deepEqual(said(second), []);
      assert.equal(Object.keys(backups()).length, 1);
    });

    const head = "---\nname: x\n---\n";
    const foreign: [string, string][] = [
      ["a file without provenance", `---\nname: ${NAME}\n---\nmine\n`],
      ["a marker without canonical", `${head}<!-- crewrig-provenance: package="x" -->\n`],
      ["a marker below the body", `${head}text\n<!-- crewrig-provenance: canonical="u" -->\n`],
    ];
    for (const [what, text] of foreign) {
      test(`${what} is left with one warning`, async () => {
        put(at(flat), text);

        const r = await setup();

        assertKept(r, flat, text);
        assert.equal(said(r).length, 1, r.err);
        assert.ok(r.err.includes(`WARNING: ~/${flat} holds no CrewRig copy`), r.err);
      });
    }

    test("a symbolic link at the agent's path is left with one warning", POSIX, async () => {
      put(at("mine/agent.md"), compiled(cli));
      fs.mkdirSync(at(agents), { recursive: true });
      fs.symlinkSync(at("mine/agent.md"), at(flat));

      const r = await setup();

      assertKept(r, "mine/agent.md", compiled(cli));
      assert.ok(fs.lstatSync(at(flat)).isSymbolicLink());
      assert.equal(said(r).length, 1, r.err);
    });

    test("an agents directory reached through a link is not touched", POSIX, async () => {
      put(at(`mine/${NAME}.md`), compiled(cli));
      put(at(`mine/${NAME}/AGENT.md`), compiled(cli));
      fs.mkdirSync(path.dirname(at(agents)), { recursive: true });
      fs.symlinkSync(at("mine"), at(agents), "dir");
      const before = treeOf(at("mine"));

      const r = await setup();

      assert.equal(r.status, 0, r.err);
      assert.deepEqual(treeOf(at("mine")), before);
      assert.equal(has(".crewrig/backups"), false);
      assert.match(r.err, /is a symbolic link to/);
    });

    test("a backup that cannot be made exits 1 and removes nothing", async () => {
      put(at(flat), compiled(cli));
      put(at(older), compiled(cli));
      put(at(".crewrig/backups"), "a file where the directory belongs\n");

      const r = await setup();

      assert.equal(r.status, 1);
      assert.match(r.err, /cannot back up .*harness-curator\.md/);
      assert.equal(read(flat), compiled(cli));
      assert.equal(read(older), compiled(cli));
    });

    if (copilot) {
      test("the older directory layout is not looked at", async () => {
        put(at(older), compiled(cli));

        const r = await setup();

        assertKept(r, older, compiled(cli));
        assert.deepEqual(said(r), []);
      });
      return;
    }

    test("the older layout is backed up and removed", async () => {
      put(at(older), compiled(cli));

      const r = await setup();

      assert.equal(r.status, 0, r.err);
      assert.equal(has(`${agents}/${NAME}`), false);
      assert.deepEqual(backups(), { "AGENT.md": compiled(cli) });
      assertRemovedLine(r, `${agents}/${NAME}`);
    });

    test("both layouts at once are backed up, each in a directory of its own, and removed", async () => {
      put(at(flat), compiled(cli));
      put(at(older), `${compiled(cli)}older\n`);

      const r = await setup();

      assert.deepEqual(fs.readdirSync(at(agents)), [], r.err);
      const want = [{ [`${NAME}.md`]: compiled(cli) }, { "AGENT.md": `${compiled(cli)}older\n` }];
      assert.deepEqual(backupDirs(cli), want);
    });

    test("when the second copy cannot be backed up, the first is not removed", async (t) => {
      put(at(flat), compiled(cli));
      put(at(older), compiled(cli));
      const copy = fs.copyFileSync;
      t.mock.method(fs, "copyFileSync", (...args: Parameters<typeof copy>) => {
        if (String(args[0]).endsWith("AGENT.md")) throw new Error("disk full");
        copy(...args);
      });

      const r = await setup();

      assert.equal(r.status, 1);
      assert.equal(read(flat), compiled(cli));
      assert.equal(read(older), compiled(cli));
    });

    for (const [what, files] of [
      ["a directory with another entry", { "AGENT.md": compiled, "notes.md": () => "mine\n" }],
      ["a directory whose AGENT.md has no provenance", { "AGENT.md": () => "mine\n" }],
    ] as const) {
      test(`${what} is left with one warning`, async () => {
        for (const [file, text] of Object.entries(files))
          put(at(`${agents}/${NAME}/${file}`), text(cli));
        const before = treeOf(at(agents));

        const r = await setup();

        assert.equal(r.status, 0, r.err);
        assert.deepEqual(treeOf(at(agents)), before);
        assert.equal(has(".crewrig/backups"), false);
        assert.equal(said(r).length, 1, r.err);
        assert.ok(r.err.includes(`WARNING: ~/${agents}/${NAME} holds no CrewRig copy`), r.err);
      });
    }
  });
}

// What only a two-root run has: the organization's compile under `org.staging`, and the run's own placements.
describe("retired library agent, two-root run", () => {
  const rel = `.claude/agents/${NAME}.md`;
  const retire = (more: Partial<RetireCtx>): string[] => {
    put(at(rel), compiled("claude"));
    const { io, out, err } = sink();
    const repoDir = at("framework");
    retireInstalledAgents(
      { home: sandbox.tmp, cli: "claude", io, repoDir, ...more },
      at(".claude/agents"),
    );
    return [...out, ...err];
  };

  test("the org tier compiled in the run's staging keeps the copy, with no line", () => {
    put(at(`staging/dist/org/.claude/agents/${NAME}.md`), "theirs\n");

    const lines = retire({ org: { dir: at("org"), staging: at("staging") } });

    assert.equal(has(rel), true);
    assert.deepEqual(lines, []);
  });

  test("a path this run placed or protected is kept, with no line", () => {
    const placements = newPlacementLog();
    placements.protectedPaths.add(rel);

    const lines = retire({ placements });

    assert.equal(has(rel), true);
    assert.deepEqual(lines, []);
  });
});

test("two retired names in the older layout: both copies are backed up, each in a directory of its own, and removed", () => {
  const names = [NAME, "second-retired"];
  const copy = (name: string): string => `${compiled("claude")}${name}\n`;
  for (const name of names) put(at(`.claude/agents/${name}/AGENT.md`), copy(name));
  const { io, out } = sink();
  const ctx = { home: sandbox.tmp, cli: "claude" as const, io, repoDir: at("framework") };
  retireInstalledAgents(ctx, at(".claude/agents"), names);
  const want = names.map((name) => ({ "AGENT.md": copy(name) }));
  assert.deepEqual(backupDirs("claude"), want);
  assert.equal(out.filter((line) => /removed: /.test(line)).length, 2);
});
