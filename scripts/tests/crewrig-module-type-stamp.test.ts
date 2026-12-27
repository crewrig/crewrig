// crewrig-module-type-stamp.test.ts — the build stamps every provenance marker with the framework's name under every
// module type of the ancestors (spec 0315 R11, R6). The layouts and the matrix are in crewrig-module-type.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { type Archive } from "./lib/launcher-rig.ts";
import { ANCESTORS, MODULE_TYPE_NOISE, type Ancestor, type Cell } from "./lib/archive-hooks.ts";
import { SKILL_MD, runEntryOf, type World } from "./lib/org-rig.ts";

import { SKILL, LAYOUTS, worldFor } from "./lib/module-type-rig.ts";

/** The `package` value of every provenance marker under `dir`: the YAML field and the comment form of the line marker. */
function packagesIn(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const text = fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8");
    for (const match of text.matchAll(/\bpackage(?:: "|=")([^"]*)"/g)) found.push(match[1] ?? "");
  }
  return found;
}

describe("R11, R6: build stamps every marker with the framework's name under every ancestor", () => {
  let built: { world: World; cells: Map<Ancestor, Cell> };
  before(async () => {
    built = await worldFor(LAYOUTS[0]?.archive as Archive);
  });

  for (const ancestor of ANCESTORS) {
    test(`build under a ${ancestor} ancestor writes package="crewrig" in every marker, the organization's own skill included`, async () => {
      const { world, cells } = built;
      const dir = world.makeOrg({ files: { [SKILL]: SKILL_MD("acme-skill") } });

      const run = await runEntryOf(world, (cells.get(ancestor) as Cell).root, dir, ["build"]);

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(run.out, MODULE_TYPE_NOISE);
      const packages = packagesIn(path.join(dir, "dist"));
      assert.ok(packages.length > 0, "the organization's skill carries a marker");
      assert.deepEqual([...new Set(packages)], ["crewrig"]);
    });
  }
});
