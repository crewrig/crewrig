// setup-rules-refresh-fixtures.ts — the helpers of the refresh suites (spec 0256 R46), on the four real descriptors
// restricted to their rules steps (not a test file itself). The sandbox is that of setup-steps-rules-fixtures.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { antigravityDescriptor } from "../lib/setup/cli-antigravity.ts";
import { claudeDescriptor } from "../lib/setup/cli-claude.ts";
import { copilotDescriptor } from "../lib/setup/cli-copilot.ts";
import { geminiDescriptor } from "../lib/setup/cli-gemini.ts";
import type { Cli, OrgRoots, Spawner } from "../lib/setup/context.ts";
import type { SetupDescriptor, StepId } from "../lib/setup/descriptor.ts";
import { recordFile, writeRecord } from "../lib/setup/install-record-file.ts";
import { distributionTargets } from "../lib/setup/steps-distribution.ts";
import { put } from "./setup-home-link-fixtures.ts";
import { PICKS, VALIDATION, box, runRules, type RulesRun } from "./setup-steps-rules-fixtures.ts";

const REAL_ROOT = path.resolve(import.meta.dirname, "..", "..");

export const DESCRIPTORS: Readonly<Record<Cli, SetupDescriptor>> = {
  claude: claudeDescriptor,
  gemini: geminiDescriptor,
  copilot: copilotDescriptor,
  antigravity: antigravityDescriptor,
};

export const POSIX = {
  skip: process.platform === "win32" ? "symbolic links and modes are POSIX" : false,
};

export const rulesDir = (cli: Cli): string => path.join(box.home, DESCRIPTORS[cli].homes.rulesDir);
export const rule = (cli: Cli, name: string): string => path.join(rulesDir(cli), name);
export const readRule = (cli: Cli, name: string): string =>
  fs.readFileSync(rule(cli, name), "utf8");

/** The installed names of the soul, profile, organization and team files of `cli`. */
export function names(cli: Cli) {
  const { rules } = DESCRIPTORS[cli];
  const shared = (src: string): string => {
    const found = rules.shared.find((r) => r.src === src);
    assert.ok(found, `${cli}: no shared rule from ${src}`);
    return found.dest;
  };
  return {
    soul: shared("config/SOUL.md"),
    organization: shared("config/ORGANIZATION.md"),
    profile: rules.profile.file.dest,
    team: rules.selections.team.dest,
  };
}

/** A file of the user's own that matches the rules pattern of `cli` under a name CrewRig does not install. */
export const OWN: Readonly<Record<Cli, string>> = {
  claude: "99-mine.md",
  gemini: "99_MINE.md",
  copilot: "99-mine.instructions.md",
  antigravity: "99_MINE.md",
};

export interface SetupOptions {
  readonly steps?: readonly StepId[];
  readonly argv?: readonly string[];
  readonly org?: OrgRoots;
  /** The spawner of the run (the summary step runs `claude mcp list` through it); the flow's own when absent. */
  readonly spawn?: Spawner;
  /** The `catalogue.*` answers in place of PICKS (every pick of the run, so a question is not asked). */
  readonly picks?: readonly string[];
}

/** One run of the rules steps of `cli`; `action` answers `rules-action` when files exist. */
export function setup(
  cli: Cli,
  action: "keep" | "refresh" = "refresh",
  options: SetupOptions = {},
): Promise<RulesRun> {
  const steps = options.steps ?? ["rules-existing", "rules-shared", "rules-selection"];
  return runRules(
    { ...DESCRIPTORS[cli], steps },
    [`rules-action=${action}`, ...VALIDATION, ...(options.picks ?? PICKS)],
    "",
    options.argv ?? [],
    options.org,
    options.spawn,
  );
}

export async function installed(cli: Cli, argv: readonly string[] = []): Promise<void> {
  const first = await setup(cli, "refresh", { argv });
  assert.equal(first.status, 0, first.err);
}

export const backupRoot = (cli: Cli): string => path.join(box.home, ".crewrig", "backups", cli);

/** The backup directories of `cli`, in name order; none when nothing was ever backed up. */
export function backupDirs(cli: Cli): string[] {
  const root = backupRoot(cli);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .sort()
    .map((name) => path.join(root, name));
}

/** The base names of every backed-up entry of `cli`. */
export const backedUp = (cli: Cli): string[] =>
  backupDirs(cli)
    .flatMap((dir) => fs.readdirSync(dir))
    .sort();

/** The one copy of `name` among the backups of `cli`. */
export function copyOf(cli: Cli, name: string): string {
  const found = backupDirs(cli)
    .map((dir) => path.join(dir, name))
    .filter((file) => fs.readdirSync(path.dirname(file)).includes(name));
  assert.equal(found.length, 1, `${cli}: one copy of ${name}, got ${found.join(", ")}`);
  return found[0] as string;
}

export const recordFileOf = (cli: Cli): string =>
  path.join(box.home, ".crewrig", "rule-digests", `${cli}.json`);

/** An organization directory with the two files a two-root run requires, and the distribution skills of `cli`. */
export function orgRootsFor(cli: Cli): OrgRoots {
  const dir = path.join(box.root, "org");
  const staging = path.join(box.root, "staging");
  put(path.join(dir, "config", "ORGANIZATION.md"), "# ORGANIZATION.md\n");
  put(path.join(dir, "config", "TOOLS.md"), "# TOOLS.md\n");
  fs.mkdirSync(staging, { recursive: true });
  for (const target of distributionTargets(cli, REAL_ROOT, box.home)) {
    fs.cpSync(target.src, path.join(box.repo, path.relative(REAL_ROOT, target.src)), {
      recursive: true,
    });
  }
  return { dir, staging };
}

export const digestOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/** The record placement of an organization policy of claude, `acme-policy.md` by default, with the digest of `text`. */
export const policyPlacement = (name = "acme-policy.md", text = "# policy\n") => ({
  kind: "path" as const,
  path: `.claude/rules/${name}`,
  source: `artifacts/org/policies/${name}`,
  type: "file" as const,
  sha256: digestOf(text),
});

/** The install record of claude as the previous version wrote it for the policy: its placement, with the digest of its bytes. */
export function recordPolicy(): void {
  writeRecord(box.home, "claude", [policyPlacement()]);
}

/** The install record of claude as given, whatever its entries: a damaged or a hostile one. */
export function writeRawRecord(text: string): void {
  fs.mkdirSync(path.dirname(recordFile(box.home, "claude")), { recursive: true });
  fs.writeFileSync(recordFile(box.home, "claude"), text);
}

/** Forget the digest record of claude, as a previous version without it left the home. */
export const forgetDigests = (): void => fs.rmSync(recordFileOf("claude"), { force: true });

/** The `Left in place` line of a run's output, or nothing: the existing-files listing names a policy before the refresh. */
export const leftInPlace = (out: string): string =>
  out
    .split("\n")
    .filter((l) => l.includes("Left in place"))
    .join("\n");
