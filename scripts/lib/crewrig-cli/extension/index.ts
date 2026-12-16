// index.ts — the flow of the internal `extension` family (spec 0321 R1 to R9). THIS FILE IS A STUB: the plumbing of the family
// (runtime/families.ts, runtime/args.ts, runtime/env-policy.ts, runtime/extension.ts, run.ts, worker.ts) parses the
// request and calls runExtension; the flow that installs and lists the extensions replaces the body below and keeps the
// signature. The codes are 0, 1 and 2 only (0321 R7; 10 to 14 belong to the launcher).

import type { ExtensionCli } from "../runtime/families.ts";

/**
 * A request the parser has accepted. `names` is one or more extension names, or the single word `all` (spec 0321 R9).
 * `clis` holds the distinct `--cli` values in the order given; an empty list means every assistant present on the machine.
 */
export type ExtensionRequest =
  | {
      readonly subcommand: "install";
      readonly names: readonly string[];
      readonly clis: readonly ExtensionCli[];
    }
  | { readonly subcommand: "list" };

/** What the flow runs with: the root of the running version, the environment the family keeps, and the two sinks. */
export interface ExtensionRun {
  /** The root of the running version: the flow reads `<versionRoot>/dist/extensions` and writes nothing beneath it (0321 R12). */
  readonly versionRoot: string;
  /** The environment the family keeps: the closed base only, no CrewRig or MemPalace variable (0321 R7). */
  readonly env: NodeJS.ProcessEnv;
  /** One line per call on each stream; the parent's writers escape every line before it reaches the terminal (0319 R8). */
  readonly io: {
    readonly out: (line: string) => void;
    readonly err: (line: string) => void;
  };
}

/** Run one accepted request; resolves to 0 (success), 1 (failure) or 2 (usage error). The stub does nothing and succeeds. */
export function runExtension(request: ExtensionRequest, run: ExtensionRun): Promise<0 | 1 | 2> {
  void request;
  void run;
  return Promise.resolve(0);
}
