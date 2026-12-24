// setup-rules-refresh-fixtures.ts — the helpers of the refresh suites (spec 0256 R46), on the four real descriptors
// restricted to their rules steps (not a test file itself). The sandbox is that of setup-steps-rules-fixtures.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { antigravityDescriptor } from "../lib/setup/cli-antigravity.ts";
import { claudeDescriptor } from "../lib/setup/cli-claude.ts";
import { copilotDescriptor } from "../lib/setup/cli-copilot.ts";
import { geminiDescriptor } from "../lib/setup/cli-gemini.ts";
import type { Cli, OrgRoots } from "../lib/setup/context.ts";
import type { SetupDescriptor, StepId } from "../lib/setup/descriptor.ts";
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
    [`rules-action=${action}`, ...VALIDATION, ...PICKS],
    "",
    options.argv ?? [],
    options.org,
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
