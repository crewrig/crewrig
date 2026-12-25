// placeholder-warning.ts — the warning about shipped content that is not the adopter's own (spec 0256 requirement 47,
// deviation 44(v)). The last action of the summary step: for the organization file, the tools file and the team file
// installed in the CLI's rules directory, it prints a warning on standard error when the file still holds a line that
// CrewRig ships as a placeholder, or the whole content of a sample team. It changes no file, no exit status and no
// question. Layer 1: node built-ins and repository modules only.
//
// The installed file is what is read, so a checkout, `--link`, an organization run and a home kept as it is give one
// result. The tables below are data: the framework test (requirement 47 (f)) fails when a shipped placeholder line or a
// sample team is not in them. The sample table is keyed by digest and append-only, so a sample copied from an older
// version stays detected.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { SetupCtx } from "./context.ts";
import type { RuleFile, SetupDescriptor } from "./descriptor.ts";
import { sourceRoot } from "./org-roots.ts";
import { identityInvocation } from "./prerequisites.ts";

/** The source file of the organization rules (its template `config/ORGANIZATION.md.template` is copied by `init`). */
export const ORGANIZATION_SRC = "config/ORGANIZATION.md";
/** The source file of the tools rules (its template `config/TOOLS.md.template` is copied by `init`). */
export const TOOLS_SRC = "config/TOOLS.md";

/**
 * The whole lines that CrewRig ships or has shipped as placeholders, keyed by source file (the file and its template
 * together): each line outside HTML comments that holds a `[...]` placeholder in a commit of `git log -- <file>`. The
 * `[TASK:...]` tags that earlier versions of config/TOOLS.md carried are framework content, not placeholders, and are
 * left out. Append-only, as SAMPLE_TEAMS is: a line that is reworded or removed keeps its entry, so a copy of an older
 * version stays detected. The lines under each `Former spellings` comment are the former spellings of commit add51fa8.
 */
export const PLACEHOLDER_LINES: Readonly<Record<string, readonly string[]>> = {
  [ORGANIZATION_SRC]: [
    "You assist members of **[Organization Name]**.",
    "**[Organization Name]** builds and maintains digital products with a focus on",
    "# [REQUIRED] Replace with your organization's actual name.",
    "# You are [Organization Name].",
    "[Replace with a concise description of your organization.]",
    "- [Value or principle 1]",
    "- [Value or principle 2]",
    "- [Value or principle 3]",
    "- [Objective 1]",
    "- [Objective 2]",
    "- [Asset 1]",
    "- [Asset 2]",
    "[Replace with your organization's governance norms.]",
    "- [Rule 1]",
    "- [Rule 2]",
    "- [Rule 3]",
    "[Replace with your organization's regulatory context, or state that none applies.]",
    // Former spellings (add51fa8, reworded by 8abe70ed).
    "# [REQUIRED] Replace with your organisation's actual name.",
    "[Replace with a concise description of your organisation.]",
    "[Replace with your organisation's governance norms.]",
    "[Replace with your organisation's regulatory context, or state that none applies.]",
  ],
  [TOOLS_SRC]: [
    "[Replace with your organization's tooling preferences.]",
    "[Replace with your organization's MCP server declarations, or state that none apply.]",
    "[Replace with your organization's workflow preferences.]",
    // Former spellings (add51fa8, reworded by 8abe70ed).
    "[Replace with your organisation's tooling preferences.]",
    "[Replace with your organisation's MCP server declarations, or state that none apply.]",
    "[Replace with your organisation's workflow preferences.]",
  ],
};

/**
 * The sample teams that CrewRig ships or has shipped: the SHA-256 of each one's content (CRLF read as LF), mapped to the
 * team's name. Append-only: when a sample changes, its older digest stays here, so two versions of one team coexist.
 */
export const SAMPLE_TEAMS: Readonly<Record<string, string>> = {
  cee4a7014e2f53909a9ca1e4c53f48ede1e7652e27c74dcb30526471db361339: "ATLAS",
  "47e9de9b16830a047030810a36b68f513d60de126cacfb926d54ca4c39a26773": "FORGE",
  fef5ad0cb5dee86ccbea4acfc6c430736579fd44ad9f6a2751cc907e038d5d61: "HORIZON",
  "5dbd0502ec5fb8f62df7b56d392367421b3e077fc18acd384b927e1844e5ff77": "NOVA",
  "66c43d577f16c5f73d295893bf97439f9dae41b78b903dc21f525f2d5265bd68": "SENTINEL",
};

/** What the warning reads: the HOME and CLI of the run, the repository, the organization roots and standard error. */
export type PlaceholderCtx = Pick<SetupCtx, "cli" | "home" | "repoDir" | "org" | "io">;

/** The text with each CRLF read as LF. */
export function lfText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** The first whole line of `text` that `source` ships as a placeholder, or undefined. */
export function placeholderLine(source: string, text: string): string | undefined {
  const table: readonly string[] = PLACEHOLDER_LINES[source] ?? [];
  return lfText(text)
    .split("\n")
    .find((line) => table.includes(line));
}

/** The name of the sample team whose whole content (CRLF read as LF) `text` is, or undefined. */
export function sampleTeamOf(text: string): string | undefined {
  const digest = createHash("sha256").update(lfText(text), "utf8").digest("hex");
  return Object.hasOwn(SAMPLE_TEAMS, digest) ? SAMPLE_TEAMS[digest] : undefined;
}

/** The text of an installed file, or undefined when it is absent, not a regular file or unreadable. */
function installedText(file: string): string | undefined {
  try {
    if (!fs.statSync(file).isFile()) return undefined;
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** The installed path of a rule of the descriptor, under the CLI's rules directory. */
function installedPath(ctx: PlaceholderCtx, descriptor: SetupDescriptor, rule: RuleFile): string {
  return path.join(ctx.home, descriptor.homes.rulesDir, rule.dest);
}

/** The two lines of an organization or tools file that still holds a shipped placeholder line. */
function placeholderWarning(
  ctx: PlaceholderCtx,
  descriptor: SetupDescriptor,
  src: string,
): string[] {
  const rule = descriptor.rules.shared.find((candidate) => candidate.src === src);
  if (rule === undefined) return [];
  const text = installedText(installedPath(ctx, descriptor, rule));
  if (text === undefined) return [];
  const line = placeholderLine(src, text);
  if (line === undefined) return [];
  const source = escapeControl(path.join(sourceRoot(ctx, src), src));
  return [
    `  WARNING: ${rule.dest} still holds the CrewRig placeholder "${line}"; every session loads it as your organization's rules.`,
    `           Fill in ${source}, then run this setup again and answer refresh.`,
  ];
}

/** The two lines of a team file that is the whole content of a shipped sample team. */
function sampleWarning(ctx: PlaceholderCtx, descriptor: SetupDescriptor): string[] {
  const rule = descriptor.rules.selections.team;
  const text = installedText(installedPath(ctx, descriptor, rule));
  if (text === undefined) return [];
  const name = sampleTeamOf(text);
  if (name === undefined) return [];
  const teams = escapeControl(path.join(sourceRoot(ctx, rule.src), rule.src));
  const invocation = identityInvocation(ctx.cli, "/init-team");
  return [
    `  WARNING: ${rule.dest} is the CrewRig sample team ${name}, not one of your teams; every session follows its branch prefixes, issue keys and contacts.`,
    `           Describe your team in ${teams} (${invocation}), then run this setup again, answer refresh and pick it, or pick no team.`,
  ];
}

/** Print one warning per installed file that holds shipped placeholder content, on standard error (requirement 47). */
export function warnPlaceholders(ctx: PlaceholderCtx, descriptor: SetupDescriptor): void {
  const lines = [
    ...placeholderWarning(ctx, descriptor, ORGANIZATION_SRC),
    ...placeholderWarning(ctx, descriptor, TOOLS_SRC),
    ...sampleWarning(ctx, descriptor),
  ];
  for (const line of lines) ctx.io.err(line);
}
