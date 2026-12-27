// crewrig-module-type.test.ts — the framework archive works under every module type of the directories above it, for
// the commands and the hook items, under the real archive and the commonjs-rooted one (spec 0315 R11, R14; spec 0243
// R40). The other groups of this matrix are in crewrig-module-type-stamp.test.ts and crewrig-module-type-home.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { copyTemplate, pinOf, type Archive } from "./lib/launcher-rig.ts";
import {
  ANCESTORS,
  HOOK_ITEMS,
  MODULE_TYPE_NOISE,
  type Ancestor,
  type Cell,
} from "./lib/archive-hooks.ts";
import { IGNORE_TEXT, answerArgs, runEntryOf, withUpstream, type World } from "./lib/org-rig.ts";

import { LAYOUTS, worldFor } from "./lib/module-type-rig.ts";

interface Command {
  readonly name: string;
  /** Run the command from the cell's version directory; returns the exit code and the output. */
  run(world: World, cell: Cell, archive: Archive): Promise<{ code: number | null; out: string }>;
}

const FEEDBACK = "https://github.com/acme/crewrig-config";

const COMMANDS: readonly Command[] = [
  {
    name: "init",
    async run(world, cell, archive) {
      const dir = copyTemplate(world.rig, pinOf(archive));
      const run = await runEntryOf(world, cell.root, dir, ["init", "--feedback-repo", FEEDBACK]);
      return {
        code:
          run.code === 0 && fs.existsSync(path.join(dir, "crewrig.config.toml"))
            ? 0
            : (run.code ?? 1),
        out: run.out,
      };
    },
  },
  {
    name: "build",
    async run(world, cell) {
      const dir = world.makeOrg();
      const run = await runEntryOf(world, cell.root, dir, ["build"]);
      return { code: run.code, out: run.out };
    },
  },
  {
    name: "setup --cli claude",
    async run(world, cell) {
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const run = await runEntryOf(world, cell.root, dir, [
        "setup",
        "--cli",
        "claude",
        ...answerArgs({}),
      ]);
      const wrote = fs.existsSync(path.join(world.rig.home, ".claude", "settings.json"));
      return { code: run.code === 0 && !wrote ? 1 : run.code, out: run.out };
    },
  },
  {
    name: "update --cli claude",
    async run(world, cell) {
      const { clone } = withUpstream(world.rig, world.makeOrg({ gitignore: IGNORE_TEXT }));
      const run = await runEntryOf(world, cell.root, clone, [
        "update",
        "--cli",
        "claude",
        ...answerArgs({}),
      ]);
      return { code: run.code, out: run.out };
    },
  },
];

/** The cell with a fresh HOME, so that the runs of two items never see each other's files. */
const fresh = (world: World, cell: Cell): Cell => ({
  ...cell,
  home: world.rig.newDir("hook-home"),
});

for (const layout of LAYOUTS) {
  describe(`R11: ${layout.name}`, () => {
    let built: { world: World; cells: Map<Ancestor, Cell> };
    before(async () => {
      built = await worldFor(layout.archive);
    });

    for (const command of COMMANDS) {
      for (const ancestor of ANCESTORS) {
        const mustFail = !layout.rooted;
        const verdict = mustFail
          ? "fails (the root scopes the ECMAScript files as commonjs)"
          : "works";
        test(`${command.name} under a ${ancestor} ancestor ${verdict}`, async () => {
          const { world, cells } = built;

          const result = await command.run(world, cells.get(ancestor) as Cell, layout.archive);

          if (mustFail) {
            assert.notEqual(result.code, 0, `the matrix cannot fail: ${result.out}`);
            return;
          }
          assert.equal(result.code, 0, result.out);
          if (layout.rooted) assert.doesNotMatch(result.out, MODULE_TYPE_NOISE);
        });
      }
    }

    for (const item of HOOK_ITEMS) {
      for (const ancestor of ANCESTORS) {
        const mustFail = !layout.rooted && item.reachesEsm;
        test(`${item.name} under a ${ancestor} ancestor ${mustFail ? "fails to do its work" : "does its work"}`, async () => {
          const observation = item.observe(fresh(built.world, built.cells.get(ancestor) as Cell));

          if (mustFail) assert.ok(!observation.good, `the matrix cannot fail: ${item.name}`);
          else {
            assert.ok(observation.good, observation.why);
            if (layout.rooted)
              assert.ok(!observation.noisy, "a module-type message reached a stream");
          }
        });
      }
    }
  });
}
