// place-agy.ts — the placement of an organization copy in Antigravity CLI (spec 0334 R10). `agy plugin install` replaces the whole folder it
// installs into (probed, P8), so the previous copy is moved aside first and put back when the install, or the token resolution after it,
// fails. The tokens of the installed copy are then resolved as the installer of spec 0255 does (antigravity-tokens.ts).

import fs from "node:fs";

import type { Outcome } from "../../author/extensions/forge-tools.ts";
import { resolveTokens } from "../../../install/antigravity-tokens.ts";
import { runTool, type ToolEnv } from "../../../install/spawn.ts";
import type { Built } from "./build.ts";

export interface AgyPlaced {
  readonly registration: string;
  readonly checkable: boolean;
  readonly notes: readonly string[];
}

/** Install the built copy through `agy plugin install`, keeping the previous folder until the install and the token resolution succeed. */
export function placeAgy(built: Built, tool: ToolEnv, home: string): Outcome<AgyPlaced> {
  const { final } = built;
  const failed = (message: string): Outcome<AgyPlaced> => ({
    ok: false,
    message: `${built.name} ${built.version}: ${message}`,
  });
  let aside: string | undefined;
  if (fs.existsSync(final)) {
    aside = `${final}.previous-${process.pid}`;
    fs.rmSync(aside, { recursive: true, force: true });
    fs.renameSync(final, aside);
  }
  const undo = (message: string): Outcome<AgyPlaced> => {
    fs.rmSync(final, { recursive: true, force: true });
    const notes: string[] = [];
    if (aside !== undefined) {
      try {
        fs.renameSync(aside, final);
      } catch {
        notes.push(`the previous copy of ${built.name} could not be put back at ${final}`);
      }
    }
    return failed(`${message}${notes.length > 0 ? `; ${notes.join("; ")}` : ""}`);
  };
  const status = runTool(tool, ["agy", "plugin", "install", built.copyDir], {
    allowSpaces: true,
    stdin: "ignore",
  });
  if (status !== 0) return undo("agy plugin install was refused");
  if (!resolveTokens(built.copyDir, home, tool.io))
    return undo("the tokens of the installed copy could not be resolved");
  if (!fs.existsSync(final)) return undo("agy does not hold the copy after the install");
  if (aside !== undefined) fs.rmSync(aside, { recursive: true, force: true });
  return { ok: true, value: { registration: built.name, checkable: true, notes: [] } };
}
