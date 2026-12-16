// context.ts — the contexts the installer modules take, built from the run of the family (spec 0321 R6, R11). The modules
// read only what these carry: the run's environment, the output lines, and an entry file under the running version root,
// so that their repository is the running version and no other tree is read as source.

import path from "node:path";

import type { EntryInput } from "../../extension/entry-ctx.ts";
import type { Io } from "../../extension/types.ts";
import { homeOf } from "../../install/ctx.ts";
import type { InstallCtx } from "../../install/ctx.ts";
import type { ExtensionRun } from "./index.ts";

/** The modules' output channels over the run's: one line per call, the parent's writers escape it (spec 0319 R8). */
export function ioOf(run: ExtensionRun): Io {
  return {
    out: (line: string) => run.io.out(line),
    err: (line: string) => run.io.err(line),
    errRaw: (text: string) => {
      for (const line of text.split("\n")) if (line !== "") run.io.err(line);
    },
  };
}

/** The context of the Gemini CLI copy step: the run's environment, its home and the running version as repository. */
export function installCtxOf(run: ExtensionRun): InstallCtx {
  return {
    io: ioOf(run),
    env: run.env,
    platform: process.platform,
    home: homeOf(run.env, process.platform),
    repoDir: run.versionRoot,
  };
}

/** The input of the plugin installers: the argument of one extension, the entry file under the running version root. */
export function entryInputOf(
  run: ExtensionRun,
  argv: readonly string[],
  yaml: unknown,
): EntryInput {
  return {
    argv,
    env: run.env,
    platform: process.platform,
    entryFile: path.join(run.versionRoot, "scripts", "crewrig-cli.ts"),
    io: ioOf(run),
    yaml,
  };
}
