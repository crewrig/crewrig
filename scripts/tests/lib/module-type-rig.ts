// module-type-rig.ts — the archive, the rigs and the servers of the module-type matrix (crewrig-module-type*.test.ts):
// one world per layout, served from the test's own archive (spec 0315 R11, R14). Shared by the three groups.

import { serveArchive, trackRigs, trackServers, type Archive } from "./launcher-rig.ts";
import { ANCESTORS, makeCell, type Ancestor, type Cell } from "./archive-hooks.ts";
import { archiveOfVersion, makeWorld, type World } from "./org-rig.ts";

export const rigs = trackRigs();
export const servers = trackServers();

export const SKILL = "artifacts/org/skills/acme-skill/SKILL.md";

export const LAYOUTS: { name: string; archive: Archive; rooted: boolean }[] = [
  { name: "the real archive", archive: archiveOfVersion("1.0.0-test.1"), rooted: true },
  {
    name: "the archive whose root package.json declares commonjs",
    archive: archiveOfVersion("1.0.0-cjs", {
      replace: { "package.json": '{"name": "crewrig", "type": "commonjs"}\n' },
    }),
    rooted: false,
  },
];

/** A world that serves `archive`, and a cell of it under each ancestor type. */
export async function worldFor(
  archive: Archive,
): Promise<{ world: World; cells: Map<Ancestor, Cell> }> {
  const rig = rigs.make();
  const server = await servers.start();
  serveArchive(server, archive);
  const world = makeWorld(rig, server, archive);
  const cells = new Map(ANCESTORS.map((ancestor) => [ancestor, makeCell(rig, archive, ancestor)]));
  return { world, cells };
}
