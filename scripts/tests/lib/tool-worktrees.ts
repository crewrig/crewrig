// tool-worktrees.ts — the layout of tool-created worktrees for the guard and
// claim-tool suites (spec 0248 R6, R16; #2566).
//
// On top of a fixture (`makeFixture`, which holds `.worktrees/<ticket>`):
//  - `unmarked`: a linked worktree outside `.worktrees/`, made before the marker
//    `.crewrig/core-paths.txt` is committed, so its tree does not hold it;
//  - `marked`: a linked worktree outside `.worktrees/`, made after the marker.
// Both are clean. Every path is physical (symlinks resolved).

import fs from "node:fs";
import path from "node:path";

import { makeFixture, type Fixture } from "./worktree-fixtures.ts";

export interface ToolLayout {
  readonly fx: Fixture;
  readonly unmarked: string;
  readonly marked: string;
}

/** The fixture with an unmarked and a marked tool-created worktree (ticket 771 by default). */
export function toolLayout(ticket = "771"): ToolLayout {
  const fx = makeFixture({ ticket });
  const tools = path.join(fx.root, "tools");
  fs.mkdirSync(tools);
  const unmarked = path.join(tools, "unmarked");
  fx.git(["worktree", "add", "-q", "-b", "tool-unmarked", unmarked], fx.main);
  fs.mkdirSync(path.join(fx.main, ".crewrig"));
  fs.writeFileSync(path.join(fx.main, ".crewrig", "core-paths.txt"), "sub/\n");
  fx.git(["add", "-A"], fx.main);
  fx.git(["commit", "-q", "-m", "add the marker"], fx.main);
  const marked = path.join(tools, "marked");
  fx.git(["worktree", "add", "-q", "-b", "tool-marked", marked], fx.main);
  return { fx, unmarked, marked };
}
