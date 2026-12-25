// setup-placeholder-fixtures.ts — the texts and helpers of the placeholder warning suites (spec 0256 requirement 47):
// setup-placeholder-warning, setup-placeholder-cases and setup-placeholder-tables (not a test file itself). The sandbox
// is that of setup-steps-rules-fixtures.ts, and a run is the rules steps and the summary of the real descriptors.
// The organization and tools files of a test are written by the test: the sandbox copies the real config/, which a
// fork edits. The shipped templates and sample teams are read only by the upstream tests (feedback_repo).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import type { Cli, Spawner } from "../lib/setup/context.ts";
import { lfText } from "../lib/setup/placeholder-warning.ts";
import { DESCRIPTORS, setup, type SetupOptions } from "./setup-rules-refresh-fixtures.ts";
import { PICKS, box, type RulesRun } from "./setup-steps-rules-fixtures.ts";

export const REAL = path.resolve(import.meta.dirname, "..", "..");
export const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];
export const STEPS = ["rules-existing", "rules-shared", "rules-selection", "summary"] as const;
export const ORG_PLACEHOLDER = "You assist members of **[Organization Name]**.";
export const TOOLS_PLACEHOLDER = "[Replace with your organization's tooling preferences.]";

/** The `/init-team` invocation of each CLI, as identityInvocation builds it. */
export const INVOCATION: Readonly<Record<Cli, string>> = {
  claude: "claude /init-team",
  gemini: "gemini /init-team",
  copilot: 'copilot -i "/init-team"',
  antigravity: 'agy -i "/init-team" --new-project',
};

export const UNFILLED_ORG = [
  "# Organization Context",
  "",
  ORG_PLACEHOLDER,
  "",
  "## Company Overview",
  "",
  "**[Organization Name]** builds and maintains digital products with a focus on",
  "reliability and user experience.",
  "",
].join("\n");
export const FILLED_ORG =
  "# Organization Context\n\nYou assist members of **Acme**.\n\n## Company Overview\n\n" +
  "**Acme** builds and maintains digital products.\n";
export const SENTENCE_ORG = `${FILLED_ORG}\nNever write [Organization Name] in a public post; use the brand line.\n`;
/** A filled organization file whose name and [Replace with] lines are done, and which keeps one template bullet. */
export const BULLET_ORG = [
  "# Organization Context",
  "",
  "You assist members of **Acme**.",
  "",
  "## Company Overview",
  "",
  "**Acme** builds and maintains digital products with a focus on reliability.",
  "",
  "## Governance Norms",
  "",
  "- [Rule 1]",
  "- Every change goes through review.",
  "",
].join("\n");
/** A filled organization file of the adopter: its own checkboxes, bullets and Markdown links, and no placeholder. */
export const OWN_LISTS_ORG = [
  "# Organization Context",
  "",
  "You assist members of **Acme**.",
  "",
  "## Runbook",
  "",
  "- [ ] Read the runbook",
  "- [x] Rotate the keys",
  "- See [the handbook](https://example.com/handbook) for the glossary.",
  "- [Acme values](values.md) come first.",
  "",
].join("\n");
export const FILLED_TOOLS = "# Tools\n\nPrefer the Acme wiki over ad-hoc notes.\n";
export const OWN_TEAM = "# Team MYTEAM\n\nBranch prefixes: feat/ and fix/.\nIssue keys: MYT-.\n";

/** The shipped text of a file of the checkout (read by the upstream tests only). */
export const real = (rel: string): string => fs.readFileSync(path.join(REAL, rel), "utf8");
export const toCrlf = (text: string): string => text.replace(/\n/g, "\r\n");
export const digest = (text: string): string =>
  createHash("sha256").update(lfText(text), "utf8").digest("hex");

/** Upstream means `feedback_repo` in crewrig.config.toml is the canonical repository; a fork owns its edits. */
export function isUpstream(): boolean {
  const match = /^feedback_repo\s*=\s*"([^"]*)"/m.exec(real("crewrig.config.toml"));
  return match?.[1] === "https://github.com/crewrig/crewrig";
}
export const upstream = isUpstream();
export const realTest = upstream ? test : test.skip;

/** The spawner of the summary: `claude mcp list` is its only command, and no claude runs in a test. */
export const SPAWN: Spawner = (argv) => {
  assert.deepEqual(argv, ["claude", "mcp", "list"]);
  return { status: 0, stdout: "", stderr: "" };
};

export function writeAt(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Write a file of the sandbox repository. */
export function place(rel: string, text: string): void {
  writeAt(path.join(box.repo, rel), text);
}

/** What each test needs in the sandbox beyond the rules sandbox: the summary's MemPalace pin and the adopter's team. */
export function prepareSandbox(): void {
  const pin = path.join("scripts", "lib", "mempalace-pin.json");
  writeAt(path.join(box.repo, pin), real(pin));
  place("config/teams/MYTEAM.md", OWN_TEAM);
}

/** The catalogue answers with `team` picked, the others as PICKS gives them. */
export function picksFor(team: string): string[] {
  return PICKS.map((answer) =>
    answer.startsWith("catalogue.team=") ? `catalogue.team=${team}` : answer,
  );
}

/** One run of the rules steps and the summary of `cli` (refresh), with `team` picked. */
export function install(
  cli: Cli,
  team: string,
  options: Pick<SetupOptions, "argv" | "org"> = {},
): Promise<RulesRun> {
  return setup(cli, "refresh", { ...options, steps: STEPS, picks: picksFor(team), spawn: SPAWN });
}

export function destOf(cli: Cli, src: string): string {
  const found = DESCRIPTORS[cli].rules.shared.find((candidate) => candidate.src === src);
  assert.ok(found, `${cli}: no shared rule from ${src}`);
  return found.dest;
}

export const teamDest = (cli: Cli): string => DESCRIPTORS[cli].rules.selections.team.dest;

/** The two lines the summary prints for an organization or tools file that holds a placeholder. */
export function placeholderWarning(dest: string, line: string, fill: string): string {
  return (
    `  WARNING: ${dest} still holds the CrewRig placeholder "${line}"; every session loads it as your ` +
    "organization's rules.\n" +
    `           Fill in ${fill}, then run this setup again and answer refresh.\n`
  );
}

/** The two lines the summary prints for a team file that is a shipped sample team. */
export function sampleWarning(cli: Cli, dest: string, name: string, teams: string): string {
  return (
    `  WARNING: ${dest} is the CrewRig sample team ${name}, not one of your teams; every session ` +
    "follows its branch prefixes, issue keys and contacts.\n" +
    `           Describe your team in ${teams} (${INVOCATION[cli]}), then run this setup again, ` +
    "answer refresh and pick it, or pick no team.\n"
  );
}

export const warningCount = (err: string): number =>
  err.split("\n").filter((line) => line.startsWith("  WARNING:")).length;

export const orgFillPath = (): string => path.join(box.repo, "config", "ORGANIZATION.md");
export const toolsFillPath = (): string => path.join(box.repo, "config", "TOOLS.md");
export const teamsDirPath = (): string => path.join(box.repo, "config", "teams");
