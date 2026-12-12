// history.ts — the `history` family (spec 0319 R2, rows history-import and transcript-pruning). The parent side starts a
// subcommand's worker through child.ts. The worker side calls the modules that the task forms call (the importers and
// the prune of scripts/import-<cli>-history.ts and scripts/prune-transcripts.ts, which the archive does not ship), with
// the modules' own repository root (R3). `import` inherits the standard input for its two questions (R2): the prompter
// reads it as the task form does, and an end of input is never consent. Transcripts are read from the home of the user
// and their fixed layout, never from an argument (R7).

import { homedir } from "node:os";
import { runChild, type FamilyChild, type WorkerRun } from "./child.ts";
import type { SubcommandSpec } from "./families.ts";

/** Parent side: run one subcommand in its worker and resolve to the launcher code of the step (R3, R4). */
export function runHistoryChild(
  sub: SubcommandSpec,
  args: readonly string[],
  child: FamilyChild,
): Promise<0 | 1 | 2> {
  return runChild({
    step: `history ${sub.name}`,
    argv: ["history", sub.name, ...args],
    env: child.env,
    stdin: sub.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
  });
}

/** Worker side: run the module of one subcommand and resolve to its code. */
export async function runHistoryModule(
  subcommand: string,
  args: readonly string[],
  run: WorkerRun,
): Promise<number> {
  const { env, io } = run;
  switch (subcommand) {
    case "import": {
      const [cli = ""] = args;
      const { SOURCES } = await import("../../history-import/sources.ts");
      const descriptor = Object.hasOwn(SOURCES, cli) ? SOURCES[cli] : undefined;
      if (descriptor === undefined) {
        io.err("crewrig history import: no importer exists for the source that was given.");
        return 2;
      }
      const { runImport } = await import("../../history-import/flow.ts");
      const { createPrompter } = await import("../../history-import/prompt.ts");
      const { detectInterpreter } = await import("../../history-import/detect.ts");
      return runImport(descriptor, {
        env,
        home: homedir(),
        io,
        prompter: createPrompter(process.stdin, process.stdout),
        detectInterpreter: () => detectInterpreter(env),
      });
    }
    case "prune": {
      const { runPrune, realDeps, realIo, REPO_ROOT } =
        await import("../../history-import/prune-run.ts");
      const { installSpecFor } = await import("../../history-import/pin.ts");
      return runPrune(args, env, homedir(), realIo, realDeps(installSpecFor(REPO_ROOT)));
    }
    default:
      io.err("crewrig history: the subcommand has no module.");
      return 2;
  }
}
