// crewrig-module-type-home.test.ts — the launcher's version directory under a hostile package.json in the home (spec
// 0315 R11): build, setup and the hooks behave as without it. The layouts are in crewrig-module-type.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { serveArchive, type Archive } from "./lib/launcher-rig.ts";
import { HOOK_ITEMS, MODULE_TYPE_NOISE, type Cell } from "./lib/archive-hooks.ts";
import { IGNORE_TEXT, makeWorld } from "./lib/org-rig.ts";
import { namesHook } from "./lib/org-toolchain.ts";

import { rigs, servers, LAYOUTS } from "./lib/module-type-rig.ts";

describe("R11: the launcher's version directory under a hostile package.json in the home", () => {
  for (const ancestor of ["commonjs", "module", "typeless"] as const) {
    test(`with a ${ancestor} package.json in ~, ~/.crewrig and ~/.crewrig/versions, build and a hook behave as without`, async () => {
      const archive = LAYOUTS[0]?.archive as Archive;
      const rig = rigs.make();
      const server = await servers.start();
      serveArchive(server, archive);
      const world = makeWorld(rig, server, archive);
      const versions = path.join(rig.home, ".crewrig", "versions");
      fs.mkdirSync(versions, { recursive: true });
      const text = ancestor === "typeless" ? '{"name":"hostile"}\n' : `{"type":"${ancestor}"}\n`;
      for (const dir of [rig.home, path.join(rig.home, ".crewrig"), versions]) {
        fs.writeFileSync(path.join(dir, "package.json"), text);
      }
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const build = await world.run(dir, "build");
      const setup = await world.setup(dir, "claude");

      assert.equal(build.code, 0, build.out);
      assert.equal(setup.code, 0, setup.out);
      assert.doesNotMatch(build.out + setup.out, MODULE_TYPE_NOISE);
      const hook = path.join(world.versionRoot(), "hooks", "usage-capture.ts");
      assert.ok(fs.existsSync(hook));
      const wired = fs.readFileSync(path.join(rig.home, ".claude", "settings.json"), "utf8");
      assert.ok(
        namesHook(wired, path.basename(world.versionRoot()), "usage-capture.ts"),
        "the wired hook names the cached version",
      );
      const cell: Cell = {
        rig,
        root: world.versionRoot(),
        ancestor,
        home: rig.newDir("hook-home"),
      };
      for (const item of HOOK_ITEMS.slice(0, 4)) {
        const observation = item.observe(cell);
        assert.ok(observation.good && !observation.noisy, `${item.name}: ${observation.why}`);
      }
    });
  }
});
