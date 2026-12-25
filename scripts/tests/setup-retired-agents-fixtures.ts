// setup-retired-agents-fixtures.ts — the earlier release's copies and the per-CLI run of the tiers step that
// setup-retired-agents.test.ts drives (not a test file). The copies are what the real build emits for a source of the
// retired name; the home is the temporary directory of `useSandbox`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { claudeDescriptor } from "../lib/setup/cli-claude.ts";
import { antigravityDescriptor } from "../lib/setup/cli-antigravity.ts";
import { copilotDescriptor } from "../lib/setup/cli-copilot.ts";
import { geminiDescriptor } from "../lib/setup/cli-gemini.ts";
import type { SetupDescriptor } from "../lib/setup/descriptor.ts";
import { tierSteps } from "../lib/setup/steps-tiers.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { baseEnv, copyFromWorktree } from "./lib/build-sandbox.ts";
import { run, sandbox, type Run } from "./setup-flow-fixtures.ts";
import { put } from "./setup-home-link-fixtures.ts";

export const NAME = "harness-curator";
export const DESCRIPTORS = [
  claudeDescriptor,
  geminiDescriptor,
  copilotDescriptor,
  antigravityDescriptor,
];
export const ROOTS = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".github",
  antigravity: ".agents",
};
export const POSIX = {
  skip: process.platform === "win32" && "symbolic links need a privilege on Windows",
};

const SOURCE = `---
name: ${NAME}
description: "Triage harness friction."
type: agent
metadata:
  provenance:
    canonical: "\${CANONICAL_REPO}"
    feedback: "\${CANONICAL_REPO}"
    version: "1.3.0"
---

# Harness curator
`;

let built: Record<string, string> | undefined;

/** The agent as an earlier release compiled it for `cli`: one build of a throwaway tree per process. */
export function compiled(cli: keyof typeof ROOTS): string {
  if (built === undefined) {
    const tree = createFixtureTree();
    try {
      tree.artifact(`library/agents/${NAME}/AGENT.md`, SOURCE);
      copyFromWorktree(tree, ["crewrig.config.toml", "model-mappings"]);
      const result = tree.run(["--target", "all"], { env: baseEnv() });
      assert.equal(result.status, 0, result.stderr);
      built = {};
      for (const [id, root] of Object.entries(ROOTS))
        built[id] = tree.read(`dist/library/${root}/agents/${NAME}.md`);
    } finally {
      tree.dispose();
    }
  }
  return built[cli] ?? "";
}

export const at = (rel: string): string => path.join(sandbox.tmp, rel);
export const read = (rel: string): string => fs.readFileSync(at(rel), "utf8");
export const has = (rel: string): boolean => fs.existsSync(at(rel));
/** The lines of a run that the retirement may print. */
export const said = (r: Run): string[] =>
  (r.out + r.err)
    .split("\n")
    .filter((l) => /Retired agent|retired agent|WARNING|Backed up/.test(l));
/** The files of each backup directory of `cli`'s runs, in the order of their stamps (the first call's directory first). */
export const backupDirs = (cli: string): Record<string, string>[] => {
  const root = `.crewrig/backups/${cli}`;
  return fs
    .readdirSync(at(root))
    .sort()
    .map((stamp) =>
      Object.fromEntries(
        fs.readdirSync(at(`${root}/${stamp}`)).map((f) => [f, read(`${root}/${stamp}/${f}`)]),
      ),
    );
};

/** The paths, the run and the assertions of one CLI. */
export function rigFor(real: SetupDescriptor) {
  const cli = real.cli;
  const agents = real.homes.agentsDir ?? "";
  const skill = `${real.homes.skillsDir ?? ""}/${NAME}/SKILL.md`;
  const flat = `${agents}/${NAME}.md`;
  const older = `${agents}/${NAME}/AGENT.md`;

  const stage = (tier: string, name: string, text: string): void =>
    put(at(`dist/${tier}/${ROOTS[cli]}/agents/${name}.md`), text);
  /** One run of the real tier step; the library skill keeps every CLI's tier "built". */
  const setup = (overlay = "no"): Promise<Run> => {
    put(at(`dist/library/${ROOTS[cli]}/skills/s/SKILL.md`), "---\nname: s\n---\n");
    const argv = ["community", "org"].flatMap((t) => ["--answer", `overlay.${t}=${overlay}`]);
    return run({ ...real, steps: ["tiers"] }, tierSteps, { argv });
  };
  /** The files of the one backup directory of the run. */
  const backups = (): Record<string, string> => {
    const dirs = backupDirs(cli);
    assert.equal(dirs.length, 1, `one backup directory: ${dirs.length}`);
    return dirs[0] ?? {};
  };
  const assertRemovedLine = (r: Run, shown: string): void => {
    const lines = r.out.split("\n").filter((l) => l.includes(`removed: ~/${shown}. `));
    assert.equal(lines.length, 1, r.out);
    assert.match(lines[0] ?? "", /The skill harness-curator stays\./);
    assert.match(lines[0] ?? "", /restore it from the backup under another name/);
  };
  /** The run left `rel` as it was and copied nothing. */
  const assertKept = (r: Run, rel: string, text: string): void => {
    assert.equal(r.status, 0, r.err);
    assert.equal(read(rel), text);
    assert.equal(has(".crewrig/backups"), false);
  };

  return { cli, agents, skill, flat, older, stage, setup, backups, assertRemovedLine, assertKept };
}
