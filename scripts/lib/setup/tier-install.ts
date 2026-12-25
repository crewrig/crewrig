// tier-install.ts — `install_tier_to_home` (Claude, Gemini), `install_tier_skills_to_home`
// (Copilot) and the overlay-tier loop of the four setup-*-interactive.sh scripts (spec 0256
// requirement 24, plan v2 step B2b.5). Twin of those functions: messages are the shell's, byte
// for byte. Skills are replaced (`rm -rf` then copy) under `<cli home>/skills/<name>/`; Claude
// agents land as `agents/<name>.md` (a directory of that name is removed first), Gemini and Copilot
// agents as flat `agents/<file>.md` (Copilot: `~/.copilot/agents/<name>.md`, the compiled file name,
// probed on Copilot CLI, docs/cli-matrix/rows/32.md; no shell twin, the shell skipped them); Copilot
// installs the whole skill directory. The `library` tier installs automatically, the
// `community` and `org` tiers behind `overlay.community` / `overlay.org` and only when their built
// tier directory exists. Antigravity reuses `runOverlayTiers` with its own installer. In a two-root run the
// tiers are those of the organization directory and each also installs its authored types (tier-authored.ts).

import fs from "node:fs";
import path from "node:path";

import type { Cli, SetupCtx } from "./context.ts";
import { noteTierPlacement } from "./install-record.ts";
import { overlayTiersOf, tierRoot } from "./org-roots.ts";
import { installDir, isRealDirectory, placeMasked } from "./files.ts";
import type { FilesCtx } from "./files.ts";
import { skipLinkedDir } from "./home-link-guard.ts";
import type { PromptSession } from "./prompt.ts";
import { withoutRetiredAgents } from "./retired-agents.ts";
import { installAuthoredTypes, tierDefinesComponent } from "./tier-authored.ts";
import { ensureTierBuilt, isDirectory, stagingGate, stagingRoot } from "./tier-build.ts";
import type { BuildCtx, TierBuildDeps } from "./tier-build.ts";

/** What the tier install reads from the run; `placements` collects the organization placements (spec 0315 R25). */
export type TierCtx = FilesCtx &
  BuildCtx &
  Pick<SetupCtx, "placements"> & { readonly home: string };

/** The Claude, Gemini and Copilot installers; Antigravity has its own (antigravity-tier.ts). */
export type TierCli = Exclude<Cli, "antigravity">;

/** The overlay tiers, in the order they are offered. */
export const OVERLAY_TIERS: readonly string[] = ["community", "org"];

/** Names under `dir` the shell's `*` glob matches (no hidden names), in code-unit order. */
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

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** `rm -rf dest; cp -R src dest` for one skill directory, the copy masked (spec 0255 delta-05 R35). */
function replaceDirectory(src: string, dest: string): void {
  fs.rmSync(dest, { recursive: true, force: true });
  placeMasked(src, dest, (staged) =>
    fs.cpSync(src, staged, { recursive: true, verbatimSymlinks: true }),
  );
}

/** `~/.claude`, `~/.gemini`, `~/.copilot`: the displayed (literal tilde) home of a CLI whose skills or agents live in it. */
const TILDE_HOME: Readonly<Record<TierCli, string>> = {
  claude: "~/.claude",
  gemini: "~/.gemini",
  copilot: "~/.copilot",
};

/**
 * The line of a tier whose compiled tree is absent. A checkout names the build to run; a two-root run names no path
 * of the framework repository, since its compile already ran and a tier may hold authored types alone (spec 0315 R19).
 */
export function notBuiltLine(
  ctx: Pick<TierCtx, "org">,
  tier: string,
  staging: string,
  target: "" | "copilot",
): string {
  if (ctx.org !== undefined) return `  Tier '${tier}' compiled no skill or agent for this CLI.`;
  if (target === "copilot")
    return `  Tier '${tier}' has no built skills (no ${staging}) — run 'node scripts/build-components.ts --target copilot' first.`;
  return `  Tier '${tier}' not built (no ${staging}) — run 'node scripts/build-components.ts' first.`;
}

function installSkillsAndAgents(ctx: TierCtx, cli: "claude" | "gemini", tier: string): void {
  const staging = stagingRoot(tierRoot(ctx, tier), cli, tier);
  const homeDir = path.join(ctx.home, cli === "claude" ? ".claude" : ".gemini");
  const tilde = TILDE_HOME[cli];
  if (!isDirectory(staging)) {
    ctx.io.out(notBuiltLine(ctx, tier, staging, ""));
    return;
  }
  const skillsStaging = path.join(staging, "skills");
  const skillsHome = path.join(homeDir, "skills");
  if (isDirectory(skillsStaging) && !skipLinkedDir(ctx, skillsHome)) {
    fs.mkdirSync(skillsHome, { recursive: true });
    for (const name of globNames(skillsStaging)) {
      if (!isDirectory(path.join(skillsStaging, name))) continue;
      replaceDirectory(path.join(skillsStaging, name), path.join(skillsHome, name));
      noteTierPlacement(ctx, tier, "skill", name, path.join(skillsHome, name));
      ctx.io.out(`  Installed skill: ${tier}/${name} -> ${tilde}/skills/${name}`);
    }
  }
  installAgents(ctx, cli, tier, path.join(staging, "agents"), path.join(homeDir, "agents"));
}

/** The flat `<file>.md` agents of one tier staging, each a masked copy in `agentsHome`, recorded for the tier. */
function installAgents(
  ctx: TierCtx,
  cli: TierCli,
  tier: string,
  agentsStaging: string,
  agentsHome: string,
): void {
  if (!isDirectory(agentsStaging) || skipLinkedDir(ctx, agentsHome)) return;
  fs.mkdirSync(agentsHome, { recursive: true });
  for (const file of withoutRetiredAgents(tier, globNames(agentsStaging))) {
    if (!file.endsWith(".md") || !isFile(path.join(agentsStaging, file))) continue;
    const dest = path.join(agentsHome, file);
    if (cli === "claude" && isDirectory(path.join(agentsHome, file.slice(0, -3)))) {
      fs.rmSync(path.join(agentsHome, file.slice(0, -3)), {
        recursive: true,
        force: true,
      });
    }
    if (isRealDirectory(dest)) throw new Error(`EISDIR: ${dest} is a directory`);
    const source = path.join(agentsStaging, file);
    placeMasked(source, dest, (staged) => fs.copyFileSync(source, staged));
    noteTierPlacement(ctx, tier, "agent", file.slice(0, -3), dest);
    const shown = cli === "claude" ? file.slice(0, -3) : file;
    ctx.io.out(`  Installed agent: ${tier}/${shown} -> ${TILDE_HOME[cli]}/agents/${file}`);
  }
}

/** A directory that holds at least one entry (a compiled Copilot skills or agents staging a build filled). */
function holdsEntries(dir: string): boolean {
  return isDirectory(dir) && fs.readdirSync(dir).length > 0;
}

/** The compiled Copilot staging of a tier: `dist/<tier>/.github` holds `skills/` and `agents/`. */
function copilotRoot(ctx: TierCtx, tier: string): string {
  return stagingRoot(tierRoot(ctx, tier), "copilot", tier);
}

function installCopilotSkillsAndAgents(ctx: TierCtx, tier: string): void {
  const skillsStaging = path.join(copilotRoot(ctx, tier), "skills");
  const agentsStaging = path.join(copilotRoot(ctx, tier), "agents");
  // A tier compiled with agents alone is installed too; the not-built line names the skills staging.
  if (!holdsEntries(skillsStaging) && !holdsEntries(agentsStaging)) {
    ctx.io.out(notBuiltLine(ctx, tier, skillsStaging, "copilot"));
    return;
  }
  const skillsHome = path.join(ctx.home, ".copilot", "skills");
  if (isDirectory(skillsStaging) && !skipLinkedDir(ctx, skillsHome)) {
    fs.mkdirSync(skillsHome, { recursive: true });
    for (const name of globNames(skillsStaging)) {
      if (!isDirectory(path.join(skillsStaging, name))) continue;
      if (!isFile(path.join(skillsStaging, name, "SKILL.md"))) continue;
      // The whole skill directory (scripts/, references/, assets/), read and execute bits kept, group
      // and other write bits dropped; a prior install is replaced, so a file removed from the source
      // does not linger (issue #1850).
      installDir(
        ctx,
        path.join(skillsStaging, name),
        path.join(skillsHome, name),
        `${tier}/${name} -> ~/.copilot/skills/${name}`,
      );
      noteTierPlacement(ctx, tier, "skill", name, path.join(skillsHome, name));
    }
  }
  installAgents(ctx, "copilot", tier, agentsStaging, path.join(ctx.home, ".copilot", "agents"));
}

export interface InstallTierOptions {
  readonly ctx: TierCtx;
  readonly cli: TierCli;
  readonly tier: string;
}

/** `install_tier_to_home <tier>` (Claude, Gemini) / `install_tier_skills_to_home <tier>` (Copilot). */
export function installTierToHome(options: InstallTierOptions): void {
  const { ctx, cli, tier } = options;
  if (cli === "copilot") installCopilotSkillsAndAgents(ctx, tier);
  else installSkillsAndAgents(ctx, cli, tier);
}

/**
 * Whether the overlay question of `tier` takes `yes` first: the organization's tier of a two-root run (spec 0315 R6,
 * issue #2392). The header and the options both read it, so they cannot disagree.
 */
function yesFirst(ctx: Pick<TierCtx, "org">, tier: string): boolean {
  return ctx.org !== undefined && tier === "org";
}

/**
 * The question header of an overlay tier, verbatim from each script. Copilot says `components` as Claude and Gemini
 * do: its tier installs agents to ~/.copilot/agents under the same opt-in as its skills.
 */
export function overlayHeader(ctx: Pick<TierCtx, "home" | "org">, cli: Cli, tier: string): string {
  const dest = {
    claude: "~/.claude/skills",
    gemini: "~/.gemini/skills",
    copilot: path.join(ctx.home, ".copilot", "skills"),
    antigravity: "~/.gemini/config/skills",
  }[cli];
  if (yesFirst(ctx, tier)) return `Install your organization's skills and agents to ${dest}?`;
  return `Install '${tier}' components to ${dest}? (opt-in)`;
}

/** The line printed when an overlay tier is declined. */
export function overlaySkipped(tier: string): string {
  return `  '${tier}' install skipped.`;
}

export interface OverlayOptions {
  readonly ctx: TierCtx;
  readonly session: PromptSession;
  readonly cli: Cli;
  /** The per-tier installer; required for Antigravity, defaults to `installTierToHome` otherwise. */
  readonly install?: (tier: string) => void;
}

/**
 * Whether the overlay loop offers `tier`: its built tier directory exists, or, in a two-root run, the organization
 * tier defines a component of any type (spec 0315 R18, R19), so a tier of authored types alone is offered too.
 */
export function offersTier(ctx: TierCtx, cli: Cli, tier: string): boolean {
  if (isDirectory(stagingGate(tierRoot(ctx, tier), cli, tier))) return true;
  if (cli === "copilot" && isDirectory(path.join(copilotRoot(ctx, tier), "agents"))) return true;
  return ctx.org !== undefined && tierDefinesComponent(ctx.org.dir, tier);
}

/**
 * The overlay loop: for `community` then `org`, only when `offersTier` holds, ask `overlay.<tier>`
 * (`no` then `yes`, or `yes` then `no` where `yesFirst` holds; a cancel aborts) and install on `yes`, else print
 * the skip line; a blank line follows each asked tier. In a two-root run the install of a tier also places its
 * authored types (R19).
 */
export async function runOverlayTiers(options: OverlayOptions): Promise<void> {
  const { ctx, session, cli } = options;
  const install =
    options.install ??
    ((tier: string): void => {
      if (cli === "antigravity") throw new Error("runOverlayTiers: Antigravity needs an installer");
      installTierToHome({ ctx, cli, tier });
    });
  // One backup of each JSON config for the whole run, whichever tier merges into it first.
  const backedUp = new Set<string>();
  for (const tier of overlayTiersOf(ctx, OVERLAY_TIERS)) {
    if (!offersTier(ctx, cli, tier)) continue;
    const answer = await session.choose({
      id: `overlay.${tier}`,
      header: overlayHeader(ctx, cli, tier),
      options: yesFirst(ctx, tier) ? ["yes", "no"] : ["no", "yes"],
      cancel: "abort",
    });
    ctx.placements?.tierAnswers.set(tier, answer === "yes");
    if (answer === "yes") {
      install(tier);
      installAuthoredTypes({ ctx, cli, tier, backedUp });
    } else ctx.io.out(overlaySkipped(tier));
    ctx.io.out("");
  }
}

export interface RunTierInstallOptions {
  readonly ctx: TierCtx;
  readonly session: PromptSession;
  readonly cli: TierCli;
  readonly deps?: TierBuildDeps;
}

/**
 * The whole artifact-install block of a Claude, Gemini or Copilot script: the blank line and the
 * `Installing library ...` announcement, the build of the library tier when absent, its install,
 * a blank line, then the overlay tiers. A failed build throws `SetupExit(1)`.
 */
export async function runTierInstall(options: RunTierInstallOptions): Promise<void> {
  const { ctx, session, cli } = options;
  if (cli === "copilot") {
    ctx.io.out(
      `Installing library skills to ${path.join(ctx.home, ".copilot", "skills")} (automatic)...`,
    );
  } else {
    ctx.io.out("");
    const skills = path.join(ctx.home, cli === "claude" ? ".claude" : ".gemini", "skills");
    ctx.io.out(`Installing library components to ${skills} (automatic)...`);
  }
  const library = stagingGate(tierRoot(ctx, "library"), cli, "library");
  await ensureTierBuilt(ctx, cli, library, options.deps);
  installTierToHome({ ctx, cli, tier: "library" });
  ctx.io.out("");
  await runOverlayTiers({ ctx, session, cli });
}
