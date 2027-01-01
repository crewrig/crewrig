// extension.ts — the `extension` family (spec 0321 R9, internal; spec 0319 R3, R4). The parent side starts a subcommand's
// worker through child.ts, as the other families do. The worker side parses the arguments again (the worker is a process
// of its own) and turns them into the request that the flow of scripts/lib/crewrig-cli/extension/index.ts runs. The
// family never emits a code of 10 to 14: child.ts reports any other code of a child as 1. The flow is imported inside
// the worker, as worker.ts imports each family: the parent side, and every launcher entry, loads this module for its
// parent half only and must not pull the install graph of the flow into its process.

import { parseFamilyArguments } from "./args.ts";
import { type FamilyChild, runChild, type WorkerRun } from "./child.ts";
import { EXTENSION_CLIS, type ExtensionCli, type SubcommandSpec } from "./families.ts";
import type { ExtensionRequest } from "../extension/index.ts";

/** Parent side: run one subcommand in its worker and resolve to the launcher code of the step (0319 R3, R4). */
export function runExtensionChild(
  sub: SubcommandSpec,
  args: readonly string[],
  child: FamilyChild,
): Promise<0 | 1 | 2> {
  return runChild({
    step: `extension ${sub.name}`,
    argv: ["extension", sub.name, ...args],
    env: child.env,
    stdin: sub.stdin,
    cwd: process.cwd(),
    stdout: child.stdout,
    stderr: child.stderr,
  });
}

/** Worker side: parse what the family accepts, then run the flow of one subcommand and resolve to its code (0, 1 or 2). */
export async function runExtensionModule(
  subcommand: string,
  args: readonly string[],
  run: WorkerRun,
): Promise<number> {
  const parsed = parseFamilyArguments("extension", [subcommand, ...args]);
  if (!parsed.ok) {
    run.io.err(parsed.message);
    return 2;
  }
  const request = requestOf(parsed.subcommand.name, parsed.args);
  if (request === undefined) {
    run.io.err("crewrig extension: the arguments are not a request the family takes.");
    return 2;
  }
  // The working directory of the command is the organization directory (spec 0334 R3); the assistants start from the version root, as before.
  const orgDir = process.cwd();
  process.chdir(run.versionRoot);
  return (await import("../extension/index.ts")).runExtension(request, { ...run, orgDir });
}

/**
 * The request of the arguments that the parser accepted. For `install` the names come first, then `--cli <value>` pairs and
 * `--allow-hooks`, in any order (families.ts); undefined when a value is not one of the assistants, which the parser has already refused.
 */
function requestOf(subcommand: string, args: readonly string[]): ExtensionRequest | undefined {
  if (subcommand === "list") return { subcommand: "list" };
  const names: string[] = [];
  let index = 0;
  while (index < args.length && !(args[index] ?? "").startsWith("-")) {
    names.push(args[index] ?? "");
    index += 1;
  }
  const clis: ExtensionCli[] = [];
  let allowHooks = false;
  while (index < args.length) {
    if (args[index] === "--allow-hooks") {
      allowHooks = true;
      index += 1;
      continue;
    }
    const cli = EXTENSION_CLIS.find((name) => name === args[index + 1]);
    if (args[index] !== "--cli" || cli === undefined) return undefined;
    clis.push(cli);
    index += 2;
  }
  return { subcommand: "install", names, clis, allowHooks };
}
