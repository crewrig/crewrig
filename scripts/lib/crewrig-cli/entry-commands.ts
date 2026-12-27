// entry-commands.ts — the `init` command and the families, as the framework entry point runs them (spec 0314 R21, spec 0319,
// spec 0321). scripts/crewrig-cli.ts calls these functions, and so does the test thread (scripts/tests/lib/cli-thread-worker.mjs),
// so a fault in the argument parsing or in the wiring turns the same test red in both. The scaffold and the family runner load
// their own modules when their command runs, so a command that does not use them does not pay for them.

import { parseInitArguments } from "./args.ts";
import { parseGitlabHosts } from "./forge.ts";
import { originReader } from "./origin.ts";
import { familyNamed } from "./runtime/families.ts";
import type { FamilyDeps } from "./runtime/run.ts";

/** What `init` needs from the process that runs it: the working directory, the version root, the environment, the platform. */
export interface InitCommandRequest {
  readonly cwd: string;
  /** The root of the pinned version, which holds the config/ templates. */
  readonly templateRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** Where the message of a refused argument goes (a line on the standard error). */
  readonly err: (message: string) => void;
}

/**
 * `init <arguments>` (spec 0314 R21): the arguments are parsed with the GitLab hosts of CREWRIG_GITLAB_HOSTS, a refused
 * line exits 2, and an accepted one runs the scaffold. `rest` is the command line after `init`.
 */
export async function runInitCommand(
  rest: readonly string[],
  request: InitCommandRequest,
): Promise<number> {
  const gitlabHosts = parseGitlabHosts(request.env.CREWRIG_GITLAB_HOSTS);
  const parsed = parseInitArguments(rest, gitlabHosts);
  if (!parsed.ok) {
    request.err(parsed.message);
    return 2;
  }
  const { runInit } = await import("./scaffold.ts");
  return runInit({
    cwd: request.cwd,
    templateRoot: request.templateRoot,
    feedbackRepo: parsed.feedbackRepo,
    ci: parsed.ci,
    origin: originReader(request.cwd),
    gitlabHosts,
    env: request.env,
    platform: request.platform,
  });
}

/**
 * A family command (spec 0319, spec 0321): `command` is its first argument. Resolves to undefined, and runs nothing, when
 * `command` names no family, so the caller decides what else it is.
 */
export async function runFamilyCommand(
  command: string,
  rest: readonly string[],
  deps: FamilyDeps,
): Promise<number | undefined> {
  const family = familyNamed(command);
  if (family === undefined) return undefined;
  const { runFamily } = await import("./runtime/run.ts");
  return runFamily(family, rest, deps);
}
