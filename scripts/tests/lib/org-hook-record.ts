// org-hook-record.ts — the fixtures of the tests of the hook placements of the install record (spec 0324 R17): a
// throwaway HOME and organization directory, one hook file per CLI that holds an operator entry and a framework entry,
// and the `install-record` step run in process. The entries of the hook files are written here by hand, in the shape
// of the framework's own files under hooks/, and never taken from the code under test.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Spawner } from "../../lib/setup/context.ts";
import type { StepEnv } from "../../lib/setup/descriptor.ts";
import { newPlacementLog, noteHook, notePath } from "../../lib/setup/install-record.ts";
import type { PlacementLog } from "../../lib/setup/install-record.ts";
import { installRecordSteps } from "../../lib/setup/steps-install-record.ts";
import { CONFIG_TOML, type CliName } from "./org-rig.ts";
import { removeTmp } from "./org-hook-smoke.ts";

type Json = Record<string, unknown>;

/** The key of CONFIG_TOML's `https://github.com/acme/crewrig-config` (spec 0324 R14; `shasum -a 256` of its identity). */
export const KEY = "o-github.com_acme_crewrig-config-b9dbbc04";
export const OTHER_KEY = "o-github.com_acme_config-4a2dcc53";

const made: string[] = [];
process.once("exit", () => made.forEach(removeTmp));

/** A temporary directory by its real path, removed at the end of the process with the bounded retry of Windows. */
export function tempDir(): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-hookrec-")));
  made.push(dir);
  return dir;
}

export const under = (root: string, rel: string): string => path.join(root, ...rel.split("/"));

export function put(root: string, rel: string, text: string): string {
  const file = under(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/** The file each CLI loads the organization hooks from, and the native event of a hook that every CLI takes. */
export const HOOK_FILE: Readonly<Record<CliName, string>> = {
  claude: ".claude/settings.json",
  gemini: ".gemini/settings.json",
  copilot: ".copilot/hooks/crewrig-org-hooks.json",
  antigravity: ".gemini/config/hooks.json",
};
export const NATIVE: Readonly<Record<CliName, { neutral: string; event: string }>> = {
  claude: { neutral: "pre-tool", event: "PreToolUse" },
  gemini: { neutral: "pre-tool", event: "BeforeTool" },
  copilot: { neutral: "session-end", event: "sessionEnd" },
  antigravity: { neutral: "pre-tool", event: "PreToolUse" },
};

/** The runner's command line for the hook `name`, in the quoting of macOS and Linux. */
export function commandOf(home: string, cli: CliName, name: string, key = KEY): string {
  const dir = `${home.replaceAll("\\", "/")}/.crewrig/org-hooks/${key}/${cli}/${name}`;
  const digest = "ab".repeat(32);
  return `node "/opt/crewrig/hooks/org-hook-runner.cjs" ${cli} ${NATIVE[cli].neutral} "${dir}" ${digest} allow`;
}

/** The hook file of `cli`: an operator entry, a framework entry, and the entry of each hook in `ours`. */
export function hookDoc(cli: CliName, ours: readonly { name: string; command: string }[]): Json {
  const { event } = NATIVE[cli];
  const guard = 'node "/opt/crewrig/hooks/worktree-git-guard.ts"';
  const operator = { type: "command", command: "/usr/local/bin/mine --check", timeout: 7 };
  if (cli === "antigravity")
    return {
      mine: { PreToolUse: [{ matcher: "*", hooks: [operator] }], Stop: [operator] },
      "crewrig-worktree-git-guard": {
        PreToolUse: [
          { matcher: "run_command", hooks: [{ type: "command", command: guard, timeout: 5 }] },
        ],
      },
      ...Object.fromEntries(
        ours.map(({ name, command }) => [
          `crewrig-org-${name}`,
          {
            PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command, timeout: 25 }] }],
          },
        ]),
      ),
    };
  if (cli === "copilot")
    return {
      version: 1,
      hooks: {
        [event]: [
          { type: "command", command: operator.command, timeoutSec: 7 },
          ...ours.map(({ command }) => ({ type: "command", command, timeoutSec: 25 })),
        ],
      },
    };
  return {
    permissions: { deny: ["Bash(rm -rf *)"] },
    hooks: {
      [event]: [
        { matcher: "Edit", hooks: [operator] },
        { matcher: "Bash", hooks: [{ type: "command", command: guard }] },
        ...ours.map(({ command }) => ({ hooks: [{ type: "command", command, timeout: 25 }] })),
      ],
      Notification: [{ hooks: [operator] }],
    },
  };
}

export const textOf = (doc: Json): string => `${JSON.stringify(doc, null, 2)}\n`;

/** Read the hook file of `cli` under `home`. */
export const readHookFile = (home: string, cli: CliName): string =>
  fs.readFileSync(under(home, HOOK_FILE[cli]), "utf8");

export interface StepRun {
  /** Every line the step printed, on both streams. */
  readonly lines: readonly string[];
}

/** One `install-record` step of a two-root run for `cli`; `change` fills the log of the run first. */
export async function recordStep(
  home: string,
  orgDir: string,
  cli: CliName,
  change: (log: PlacementLog) => void = () => undefined,
): Promise<StepRun> {
  const lines: string[] = [];
  const io = { out: (l: string) => void lines.push(l), err: (l: string) => void lines.push(l) };
  const placements = newPlacementLog();
  change(placements);
  const ctx = {
    home,
    cli,
    io,
    platform: process.platform,
    env: {},
    org: { dir: orgDir, staging: orgDir, sources: new Map<string, string>() },
    placements,
  };
  const spawn: Spawner = () => ({ status: 0, stdout: "", stderr: "" });
  const step = installRecordSteps["install-record"];
  assert.ok(step !== undefined);
  await step({ ctx, spawn } as unknown as StepEnv);
  return { lines };
}

/** An organization directory whose tier `org` holds each hook of `names`. */
export function orgWith(...names: string[]): string {
  const org = tempDir();
  put(org, "crewrig.config.toml", CONFIG_TOML);
  for (const name of names) put(org, `artifacts/org/hooks/${name}/hook.json`, "{}\n");
  return org;
}

/** The source of the hook `name` of the tier `org`. */
export const sourceOf = (name: string): string => `artifacts/org/hooks/${name}`;
/** The copy of the hook `name`, relative to HOME. */
export const copyOf = (cli: CliName, name: string, key = KEY): string =>
  `.crewrig/org-hooks/${key}/${cli}/${name}`;

/** Note the copy and the entry of the hook `name` as the hook step does. */
export function noteBoth(
  log: PlacementLog,
  home: string,
  cli: CliName,
  name: string,
  key = KEY,
): void {
  const ctx = { home, placements: log };
  notePath(ctx, under(home, copyOf(cli, name, key)), sourceOf(name));
  noteHook(ctx, under(home, HOOK_FILE[cli]), {
    event: NATIVE[cli].event,
    key,
    name,
    source: sourceOf(name),
  });
}

/** A HOME where setup installed the hooks `names` for `cli`: the copies, the hook file and the record. */
export async function installed(
  cli: CliName,
  names: readonly string[],
  key = KEY,
): Promise<{ home: string; org: string }> {
  const home = tempDir();
  const org = orgWith(...names);
  for (const name of names) put(home, `${copyOf(cli, name, key)}/check.mjs`, `// ${name}\n`);
  const ours = names.map((name) => ({ name, command: commandOf(home, cli, name, key) }));
  put(home, HOOK_FILE[cli], textOf(hookDoc(cli, ours)));
  const { lines } = await recordStep(home, org, cli, (log) => {
    for (const name of names) noteBoth(log, home, cli, name, key);
  });
  assert.deepEqual(lines, [], "recording an installed hook prints nothing");
  return { home, org };
}
