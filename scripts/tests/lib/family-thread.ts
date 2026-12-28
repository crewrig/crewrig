// family-thread.ts — the refusal tables of the runtime families, run in the warm thread (#2641). A family command of a table is
// answered as `world.run` answers it through the launcher: the launcher's safety check runs first, the environment is the
// world's with the call's own options, and the working directory is the organization directory. The launcher is not started,
// so a refused call starts no process, as it did before, and the refusal is the entry point's in both.
//
// What keeps the launcher: a case that is `spawned` (a case with an environment of its own is one, by its author's choice),
// and every command that is not a family (the entry point's own refusals: no command, an unknown command, `author`).

import { inThread, type ThreadOutcome } from "./cli-thread.ts";
import { assertLauncherRunIsSafe, type RuntimeWorld } from "./runtime-rig.ts";

/** The families whose refusal tables run in the thread (`mempalace`, `history`, `machine`, `usage`, `extension`). */
export const FAMILY_COMMANDS: ReadonlySet<string> = new Set([
  "mempalace",
  "history",
  "machine",
  "usage",
  "extension",
]);

/** The fields a refusal test reads of an answer, whichever path gave it. */
export interface RefusalAnswer {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly out: string;
}

/**
 * The answer to `args` in a refusal table. A family command runs in the warm thread unless `spawned` is set; anything else
 * goes through `world.run`, as before. `env` is merged over the world's environment in both paths.
 */
export async function refusalAnswer(
  world: RuntimeWorld,
  args: readonly string[],
  options: { env?: Record<string, string | undefined>; spawned?: boolean } = {},
): Promise<RefusalAnswer> {
  if (FAMILY_COMMANDS.has(args[0] ?? "") && options.spawned !== true) {
    const env = world.env(options.env);
    assertLauncherRunIsSafe(args, false, env);
    const answer: ThreadOutcome = inThread({
      kind: "family",
      versionRoot: world.versionRoot,
      cwd: world.org,
      argv: args,
      env,
    });
    return answer;
  }
  return world.run(args, options.env === undefined ? {} : { env: options.env });
}
