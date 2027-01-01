// index.ts — the flow of the internal `extension` family (spec 0321 R1 to R9; spec 0334 R3 to R11). The family's plumbing (runtime/families.ts,
// runtime/args.ts, runtime/env-policy.ts, runtime/extension.ts, run.ts, worker.ts) parses the request and calls runExtension. The flow reads
// the extensions of the running version and, in an organization directory, the organization's files; it then either installs them for the
// assistants present (install.ts) or lists them (list.ts). The codes are 0, 1 and 2 (0321 R7; 10 to 14 belong to the launcher). Code 2 is
// also a usage error of the flow: a consent that needs a terminal, which names the option that gives it (spec 0334 R11).

import { installFlow } from "./install.ts";
import { listFlow } from "./list.ts";
import type { ExtensionCli } from "../runtime/families.ts";
import { readTrees } from "./trees.ts";

/**
 * A request the parser has accepted. `names` is one or more extension names, or the single word `all` (spec 0321 R9).
 * `clis` holds the distinct `--cli` values in the order given; an empty list means every assistant present on the machine.
 */
export type ExtensionRequest =
  | {
      readonly subcommand: "install";
      readonly names: readonly string[];
      readonly clis: readonly ExtensionCli[];
      /** `--allow-hooks`: the hooks of organization extensions are consented to without a question (spec 0334 R11). */
      readonly allowHooks: boolean;
    }
  | { readonly subcommand: "list" };

/** What the flow runs with: the root of the running version, the environment the family keeps, and the two sinks. */
export interface ExtensionRun {
  /** The root of the running version: the flow reads `<versionRoot>/dist/extensions` and writes nothing beneath it (0321 R12). */
  readonly versionRoot: string;
  /** The working directory the command was run in: the organization directory of spec 0334 R3, checked by the flow before it is read. */
  readonly orgDir: string;
  /** The environment the family keeps: the closed base only, no CrewRig or MemPalace variable (0321 R7). */
  readonly env: NodeJS.ProcessEnv;
  /** One line per call on each stream; the parent's writers escape every line before it reaches the terminal (0319 R8). */
  readonly io: {
    readonly out: (line: string) => void;
    readonly err: (line: string) => void;
  };
}

/** Run one accepted request; resolves to 0 (success), 1 (failure) or 2 (usage error, never reached here). */
export async function runExtension(
  request: ExtensionRequest,
  run: ExtensionRun,
): Promise<0 | 1 | 2> {
  const read = readTrees(run.versionRoot);
  if (!read.ok) {
    run.io.err(read.message);
    return 1;
  }
  for (const line of read.trees.notices) run.io.out(line);
  if (request.subcommand === "list") return listFlow(read.trees, run);
  return installFlow(request, read.trees, run);
}
