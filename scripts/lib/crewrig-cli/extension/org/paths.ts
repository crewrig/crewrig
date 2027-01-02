// paths.ts — where the organization install keeps its own state, and where each assistant holds an installed copy (spec 0334 R2,
// R8, R9). Everything the flow keeps is under `<home>/.crewrig/org-extensions/`, outside the version root: the cache of verified
// artifacts, the staging of one run, the records of each assistant and the saved files. The copies the assistants load live in
// their own stores, except the two local marketplaces of the flow (Claude Code's and Copilot CLI's, which read the copy in place).

import path from "node:path";

import type { ExtensionCli } from "../../runtime/families.ts";
import { antigravityPlacementOf, claudeMarketHome, geminiPlacementOf } from "../assistants.ts";

/** The marketplace name of the flow in Claude Code and in Copilot CLI (spec 0321 R1; spec 0334 D1). */
export const ORG_MARKET = "crewrig-launcher";

/** The root of the organization install's own state under the home directory. */
export function orgRootOf(home: string): string {
  return path.join(home, ".crewrig", "org-extensions");
}

export const cacheDirOf = (home: string): string => path.join(orgRootOf(home), "cache");
export const stagingRootOf = (home: string): string => path.join(orgRootOf(home), "staging");
export const recordsDirOf = (home: string): string => path.join(orgRootOf(home), "records");
export const savedRootOf = (home: string): string => path.join(orgRootOf(home), "saved");

/** The local marketplace of the flow for Copilot CLI (spec 0334 D1): persistent, never removed by the flow. */
export function copilotMarketHomeOf(home: string): string {
  return path.join(home, ".crewrig", "copilot-marketplace");
}

/** The folder a copy of `name` occupies for `cli` once placed: the one the assistant loads from (spec 0334 R2, R8). */
export function finalOf(cli: ExtensionCli, home: string, name: string): string {
  switch (cli) {
    case "claude":
      return path.join(claudeMarketHome(home), name);
    case "copilot":
      return path.join(copilotMarketHomeOf(home), name);
    case "gemini":
      return geminiPlacementOf(home, name);
    case "antigravity":
      return antigravityPlacementOf(home, name);
  }
}

/** The local marketplace home of an assistant that reads its copy through one, or undefined for the others. */
export function marketHomeOf(cli: ExtensionCli, home: string): string | undefined {
  if (cli === "claude") return claudeMarketHome(home);
  if (cli === "copilot") return copilotMarketHomeOf(home);
  return undefined;
}
