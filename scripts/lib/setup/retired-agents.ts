// retired-agents.ts — the `library` agents this framework retired (spec 0256 R48, issue #2375) and what setup does with a
// copy that an earlier release installed. Setup does not install a retired agent: `withoutRetiredAgents` drops its file
// from the `library` tier in the agents loops of tier-install.ts and antigravity-tier.ts. Once per run, after the tiers
// step, `retireInstalledAgents` looks for an installed copy: a copy CrewRig wrote is backed up before anything is
// removed (the plain copies in one backUpFiles call, each older directory in a call of its own). The skill of the same
// name is never touched.
//
// A copy is CrewRig's when it carries provenance: `metadata.provenance.canonical` in the frontmatter (Claude Code, Copilot
// CLI, Antigravity CLI), or the `crewrig-provenance` HTML comment on the line after the frontmatter that the Gemini build
// writes (emit-agents.ts, provenance-marker.ts). The older directory layout `<name>/AGENT.md` is removed only when it holds
// that one file. An agent of the same name in the community or organization tier, or recorded by the install record or
// this run, is left without a line. Anything else is left with one warning. Layer 1: node built-ins and repository
// modules only.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import { isProvenanceCarryingText } from "../provenance-carrying.ts";
import type { SetupCtx } from "./context.ts";
import { backUpFiles } from "./home-backup.ts";
import { skipLinkedDir } from "./home-link-guard.ts";
import { foldKey, homeRelative } from "./install-record.ts";
import { readRecord } from "./install-record-file.ts";
import { tierRoot } from "./org-roots.ts";
import { failClosed } from "./steps.ts";
import { stagingRoot } from "./tier-build.ts";

/** The `library` agents this framework no longer ships, by name: the tier stages each as `<name>.md`. */
export const RETIRED_LIBRARY_AGENTS: readonly string[] = ["harness-curator"];

/** The tiers an organization or a community agent of a retired name would come from (their agent is not retired). */
const OVERLAY_OWNERS: readonly string[] = ["community", "org"];

/** What the retirement reads of the run: the home, the CLI, the output, the tier roots and this run's placements. */
export type RetireCtx = Pick<SetupCtx, "home" | "cli" | "io" | "repoDir" | "org" | "placements">;

/** The staged file names of `tier` that setup installs: the `library` tier drops its retired agents, other tiers keep all. */
export function withoutRetiredAgents(tier: string, files: readonly string[]): string[] {
  if (tier !== "library") return [...files];
  const retired = new Set(RETIRED_LIBRARY_AGENTS.map((name) => `${name}.md`));
  return files.filter((file) => !retired.has(file));
}

/** The Gemini marker, trimmed: an HTML comment `crewrig-provenance: ...`, as markerLine writes it (provenance-marker.ts). */
const GEMINI_MARKER = /^<!--\s*crewrig-provenance:(.*)-->$/;
/** A non-empty `canonical="..."` member of that marker. */
const CANONICAL = /(?:^|\s)canonical="[^"\s][^"]*"/;

/** True when `text` carries CrewRig provenance: the YAML carrier, or the Gemini marker on the line after the frontmatter. */
function carriesProvenance(text: string): boolean {
  if (isProvenanceCarryingText(text)) return true;
  const lines = text.split(/\r?\n/);
  const close = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (close < 0) return false;
  const first = lines.slice(close + 1).find((line) => line.trim() !== "") ?? "";
  const match = GEMINI_MARKER.exec(first.trim());
  return match !== null && CANONICAL.test(match[1] ?? "");
}

/** The lstat of `abs`, or undefined when nothing stands there. A link is reported as a link, never followed. */
function entryAt(abs: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(abs);
  } catch {
    return undefined;
  }
}

/** Whether a compiled tier of this run holds the agent `name` for the CLI (its staged `agents/<name>.md`). */
function heldByOverlay(ctx: RetireCtx, name: string): boolean {
  return OVERLAY_OWNERS.some((tier) => {
    const staged = path.join(
      stagingRoot(tierRoot(ctx, tier), ctx.cli, tier),
      "agents",
      `${name}.md`,
    );
    return entryAt(staged)?.isFile() === true;
  });
}

/** The folded paths, relative to HOME, that the install record or this run's placements list. */
function listedPaths(ctx: RetireCtx): Set<string> {
  const out = new Set<string>();
  // A damaged record reads as empty; its line ("nothing is removed") is untrue here, so the sink drops it.
  for (const placement of readRecord(ctx.home, ctx.cli, { err: () => undefined })) {
    if (placement.kind === "path") out.add(foldKey(placement.path));
  }
  for (const placement of ctx.placements?.noted.values() ?? []) {
    if (placement.kind === "path") out.add(foldKey(placement.path));
  }
  for (const rel of ctx.placements?.protectedPaths ?? []) out.add(foldKey(rel));
  return out;
}

/** The file a removal of `abs` backs up, when `abs` is a CrewRig copy of the agent; undefined for anything else. */
function copyToBackUp(abs: string, dirLayout: boolean): string | undefined {
  const stat = entryAt(abs);
  if (!dirLayout) {
    if (stat?.isFile() !== true) return undefined;
    return carriesFile(abs) ? abs : undefined;
  }
  if (stat?.isDirectory() !== true) return undefined;
  const entries = listOf(abs);
  if (entries.length !== 1 || entries[0] !== "AGENT.md") return undefined;
  const file = path.join(abs, "AGENT.md");
  if (entryAt(file)?.isFile() !== true) return undefined;
  return carriesFile(file) ? file : undefined;
}

function carriesFile(file: string): boolean {
  try {
    return carriesProvenance(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
}

function listOf(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** A path the retirement looks at: the agent's file, or its older directory `<name>/` (`dirLayout`). */
interface Candidate {
  readonly name: string;
  readonly abs: string;
  readonly dirLayout: boolean;
}

/** A candidate that is a CrewRig copy: the file backed up before the removal, and the path as the output shows it. */
interface Removal extends Candidate {
  readonly backup: string;
  readonly shown: string;
}

/**
 * Retire the installed copies of the retired `library` agents `names` in `agentsDir` (the CLI's agents home). When no
 * retired agent stands there, nothing is printed and no link is named. Every copy is backed up before the first removal,
 * so a failed backup exits 1 (failClosed) with nothing removed. The plain `<name>.md` copies share one backUpFiles call;
 * each older `<name>/AGENT.md` has a call of its own, because all of them carry the name `AGENT.md` and two in one
 * backup directory would collide (COPYFILE_EXCL).
 */
export function retireInstalledAgents(
  ctx: RetireCtx,
  agentsDir: string,
  names: readonly string[] = RETIRED_LIBRARY_AGENTS,
): void {
  const candidates: Candidate[] = [];
  for (const name of names) {
    if (heldByOverlay(ctx, name)) continue;
    candidates.push({ name, abs: path.join(agentsDir, `${name}.md`), dirLayout: false });
    // The older layout `<name>/AGENT.md`: Copilot CLI never installed it.
    if (ctx.cli !== "copilot")
      candidates.push({ name, abs: path.join(agentsDir, name), dirLayout: true });
  }
  const present = candidates.filter((candidate) => entryAt(candidate.abs) !== undefined);
  if (present.length === 0) return;
  if (skipLinkedDir(ctx, agentsDir)) return;

  const listed = listedPaths(ctx);
  const removals: Removal[] = [];
  for (const candidate of present) {
    const rel = homeRelative(ctx.home, candidate.abs) ?? candidate.abs;
    if (listed.has(foldKey(rel))) continue;
    const shown = `~/${path.relative(ctx.home, candidate.abs).split(path.sep).join("/")}`;
    const backup = copyToBackUp(candidate.abs, candidate.dirLayout);
    if (backup === undefined) {
      ctx.io.err(
        `  WARNING: ${escapeControl(shown)} holds no CrewRig copy of the retired agent ${candidate.name} ` +
          "(no provenance, a link, or another file); left untouched: remove it by hand if you do not want it.",
      );
      continue;
    }
    removals.push({ ...candidate, backup, shown });
  }
  if (removals.length === 0) return;

  const plain = removals.filter((removal) => !removal.dirLayout);
  const dirs = removals.filter((removal) => removal.dirLayout);
  if (plain.length > 0)
    backUpFiles(
      ctx,
      plain.map((removal) => removal.backup),
    );
  for (const removal of dirs) backUpFiles(ctx, [removal.backup]);
  for (const removal of removals) {
    failClosed(ctx.io, `cannot remove ${escapeControl(removal.shown)}`, () =>
      fs.rmSync(removal.abs, { recursive: removal.dirLayout }),
    );
    ctx.io.out(
      `  Retired agent ${removal.name} removed: ${escapeControl(removal.shown)}. The skill ${removal.name} stays. ` +
        "To keep an edited copy, restore it from the backup under another name " +
        "(the next setup moves it again otherwise).",
    );
  }
}
