// org-hook-step.ts — the end of a two-root run in process, for the tests of the organization hooks at setup (spec 0324
// R9, R14 to R17): session recording when asked, then the `org-hooks` step, then the `install-record` step, on a
// temporary HOME and organization directory. The question is answered by the caller, so a test can act between what is
// shown and what is copied. The commands themselves are covered end to end by crewrig-setup-org-hooks.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { copilotDescriptor } from "../../lib/setup/cli-copilot.ts";
import type { SpawnResult } from "../../lib/setup/context.ts";
import type { StepEnv } from "../../lib/setup/descriptor.ts";
import { SetupExit } from "../../lib/setup/exit.ts";
import { newPlacementLog } from "../../lib/setup/install-record.ts";
import {
  mergeSessionRecordingHooks,
  renderSessionRecordingManifest,
} from "../../lib/setup/session-recording.ts";
import { installRecordSteps } from "../../lib/setup/steps-install-record.ts";
import { orgHooksSteps } from "../../lib/setup/steps-org-hooks.ts";
import { REPO } from "./launcher-rig.ts";
import { copyOf, HOOK_FILE, KEY, put, tempDir, under } from "./org-hook-record.ts";
import { CONFIG_TOML, HOOK_FILES, type CliName } from "./org-rig.ts";

/** An organization directory whose tier `org` holds the hooks of `files` (`HOOK_FILES`), and its configuration. */
export function orgOf(...files: Record<string, string>[]): string {
  const org = tempDir();
  put(org, "crewrig.config.toml", CONFIG_TOML);
  for (const [rel, text] of files.flatMap((held) => Object.entries(held))) put(org, rel, text);
  return org;
}

/** The files of the hook `name` of the tier `org`. */
export const hook = (
  name: string,
  event: "pre-tool" | "session-end" = "pre-tool",
): Record<string, string> => HOOK_FILES("org", name, event);

/** A version root that holds the runner and nothing else; its name shows in every command. */
export function versionRoot(name = "v1"): string {
  const root = path.join(tempDir(), name);
  put(root, "hooks/org-hook-runner.cjs", "// the runner\n");
  return root;
}

export interface EndOptions {
  readonly home: string;
  readonly org: string;
  readonly cli: CliName;
  /** The answer, or a function that gives it once the question is asked; `undefined` ends the run with code 2. */
  readonly answer?: string | (() => string);
  readonly root?: string;
  readonly tiers?: Readonly<Record<string, boolean>>;
  /** Accept session recording first, as the steps before this one do. */
  readonly transcripts?: boolean;
  readonly platform?: NodeJS.Platform;
  /** What the Node.js floor guard returns; above the floor by default. */
  readonly floor?: SpawnResult;
}

export interface EndRun {
  readonly code: number;
  /** Every line of both streams, in order. */
  readonly lines: readonly string[];
  readonly text: string;
  /** The header of the question, when it was asked. */
  readonly header: string | undefined;
}

const ROOT = versionRoot();

/** Run the end of a `setup`, from session recording to the install record. */
export async function endOfSetup(options: EndOptions): Promise<EndRun> {
  const { home, org, cli } = options;
  const lines: string[] = [];
  const say = (line: string): void => void lines.push(line);
  const io = { out: say, err: say, errRaw: say };
  const placements = newPlacementLog();
  for (const [tier, answer] of Object.entries(options.tiers ?? { org: true }))
    placements.tierAnswers.set(tier, answer);
  const ctx = {
    home,
    cli,
    io,
    platform: options.platform ?? process.platform,
    env: {},
    link: false,
    repoDir: options.root ?? ROOT,
    org: { dir: org, staging: org },
    placements,
  };
  const passed: SpawnResult = { status: 0, stdout: "", stderr: "" };
  if (options.transcripts === true && cli !== "antigravity") {
    const merge = { ctx: { ...ctx, repoDir: REPO }, cli };
    const manifestSrc = path.join(REPO, "hooks", `${cli}-transcript-hooks.json`);
    const rendered = renderSessionRecordingManifest({ ...merge, manifestSrc, spawn: () => passed });
    assert.ok(rendered !== null && rendered.transcriptWired, lines.join("\n"));
    // Copilot CLI loads every file of its hooks directory, so the framework's hooks have a file of their own there.
    const config = under(home, cli === "copilot" ? copilotDescriptor.hooks.file : HOOK_FILE[cli]);
    assert.ok(mergeSessionRecordingHooks({ ...merge, config, patched: rendered.manifest }).ok);
  }
  let header: string | undefined;
  const session = {
    choose: async (question: { id: string; header: string }) => {
      assert.equal(question.id, "overlay.hooks");
      header = question.header;
      if (options.answer === undefined) throw new SetupExit(2);
      return typeof options.answer === "string" ? options.answer : options.answer();
    },
  };
  const spawn = () => options.floor ?? passed;
  const env = { ctx, session, spawn } as unknown as StepEnv;
  let code = 0;
  try {
    await orgHooksSteps["org-hooks"]?.(env);
    await installRecordSteps["install-record"]?.(env);
  } catch (error) {
    if (!(error instanceof SetupExit)) throw error;
    code = error.status;
  }
  return { code, lines, text: lines.join("\n"), header };
}

/** The bytes of what setup keeps for the organization hooks of `cli`: the hook file, the record and every copy. */
export function kept(home: string, cli: CliName): Record<string, string> {
  const found: Record<string, string> = {};
  const read = (rel: string): void => {
    const file = under(home, rel);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return;
    if (stat.isDirectory()) for (const name of fs.readdirSync(file)) read(`${rel}/${name}`);
    else found[rel] = fs.readFileSync(file, "utf8");
  };
  for (const rel of [HOOK_FILE[cli], `.crewrig/install-records/${cli}.json`, ".crewrig/org-hooks"])
    read(rel);
  return found;
}

/** The command of every entry of `cli`'s hook file that runs the runner, with its event, in document order. */
export function wiredCommands(home: string, cli: CliName): { event: string; command: string }[] {
  const file = under(home, HOOK_FILE[cli]);
  if (!fs.existsSync(file)) return [];
  const found: { event: string; command: string }[] = [];
  const walk = (value: unknown, event: string): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "command" && typeof child === "string" && child.includes("org-hook-runner.cjs"))
        found.push({ event, command: child });
      else walk(child, Array.isArray(child) && key !== "hooks" ? key : event);
    }
  };
  walk(JSON.parse(fs.readFileSync(file, "utf8")), "");
  return found;
}

export const copyDir = (home: string, cli: CliName, name: string, key = KEY): string =>
  under(home, copyOf(cli, name, key));
