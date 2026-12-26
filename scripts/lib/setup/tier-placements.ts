// tier-placements.ts — what a compiled tier tree places for each CLI, where each authored type of a tier is read from,
// and the answers of an overlay question (spec 0315 R6, R19; spec 0331 R2). The installers (tier-install.ts,
// antigravity-tier.ts, tier-authored.ts) and the component list (crewrig-cli/components/) call these functions, so a
// component that the list names is one that the installers place, and the reverse. Reads only: nothing here writes.

import fs from "node:fs";
import path from "node:path";

import type { Cli, SetupCtx } from "./context.ts";
import { withoutRetiredAgents } from "./retired-agents.ts";
import { overlayPath, tierRoot } from "./org-roots.ts";
import type { AuthoredRoute } from "./tier-authored-route.ts";
import { isDirectory, stagingRoot } from "./tier-build.ts";

/** The overlay tiers, in the order they are offered. */
export const OVERLAY_TIERS: readonly string[] = ["community", "org"];

/** Whether `candidate` is a regular file, following links (`stat`). */
export function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** Names under `dir` the shell's `*` glob matches (no hidden names), in code-unit order; none when `dir` is unreadable. */
export function globNames(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith("."))
      .sort();
  } catch {
    return [];
  }
}

/**
 * The skills a compiled skills staging places for `cli`: each directory of it, and for Copilot only those holding a
 * `SKILL.md`, since Copilot installs whole skill directories (tier-install.ts).
 */
export function compiledSkills(skillsStaging: string, cli: Cli): string[] {
  return globNames(skillsStaging).filter((name) => {
    const dir = path.join(skillsStaging, name);
    if (!isDirectory(dir)) return false;
    return cli !== "copilot" || isFile(path.join(dir, "SKILL.md"));
  });
}

/**
 * The agent files a compiled agents staging places: its `.md` entries that `isAgentFile` accepts, without the retired
 * library agents (retired-agents.ts). Claude, Gemini and Copilot accept a `stat` regular file; Antigravity an `lstat` one.
 */
export function compiledAgents(
  agentsStaging: string,
  tier: string,
  isAgentFile: (candidate: string) => boolean,
): string[] {
  return withoutRetiredAgents(tier, globNames(agentsStaging)).filter(
    (file) => file.endsWith(".md") && isAgentFile(path.join(agentsStaging, file)),
  );
}

/** Whether the overlay question of `tier` takes `yes` first: the organization's tier of a two-root run (spec 0315 R6, issue #2392). */
export function yesFirst(ctx: Pick<SetupCtx, "org">, tier: string): boolean {
  return ctx.org !== undefined && tier === "org";
}

/** The answers of the overlay question of `tier`, the default answer first. */
export function overlayOptions(ctx: Pick<SetupCtx, "org">, tier: string): string[] {
  return yesFirst(ctx, tier) ? ["yes", "no"] : ["no", "yes"];
}

/**
 * The directory an authored type of `tier` is read from for `cli`: the staging directory that a `place` route names
 * when it names one, else the tier's own `artifacts/<tier>/<type>` (tier-authored.ts).
 */
export function authoredSourceDir(
  ctx: Pick<SetupCtx, "repoDir" | "org">,
  cli: Cli,
  tier: string,
  type: string,
  route: AuthoredRoute,
): string {
  return route.kind === "place" && route.staged !== undefined
    ? path.join(stagingRoot(tierRoot(ctx, tier), cli, tier), route.staged)
    : overlayPath(ctx, `artifacts/${tier}/${type}`);
}
