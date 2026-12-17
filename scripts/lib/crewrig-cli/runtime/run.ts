// run.ts — the entry's dispatch of a family command (spec 0319 R1 to R4). `runFamily` refuses what args.ts refuses,
// before any module runs, and otherwise runs the subcommand in its worker through child.ts. It resolves to 0, 1 or 2.

import { isJsonStdout, parseFamilyArguments } from "./args.ts";
import type { FamilyName } from "./families.ts";
import { runExtensionChild } from "./extension.ts";
import { runHistoryChild } from "./history.ts";
import { runMachineChild } from "./machine.ts";
import { runMempalaceChild } from "./mempalace.ts";
import { runUsageChild } from "./usage.ts";
import { createWriter } from "./writer.ts";

export interface FamilyDeps {
  readonly env: NodeJS.ProcessEnv;
  /** The raw sinks of the two streams; the writers of R8 escape every line before it reaches them. */
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** Run `family` with `rest` (the subcommand and its arguments). */
export async function runFamily(
  family: FamilyName,
  rest: readonly string[],
  deps: FamilyDeps,
): Promise<0 | 1 | 2> {
  const stderr = createWriter(deps.err, "text");
  const parsed = parseFamilyArguments(family, rest);
  if (!parsed.ok) {
    stderr.write(`${parsed.message}\n`);
    return 2;
  }
  // R8: the classification is per stream and per invocation (a `--json` flag can make the output a document).
  const shape = parsed.verb ?? parsed.subcommand;
  const stdout = createWriter(deps.out, isJsonStdout(shape, parsed.given) ? "json" : "text");
  const child = { env: deps.env, stdout, stderr };
  switch (family) {
    case "mempalace":
      return runMempalaceChild(parsed.subcommand, parsed.args, child);
    case "history":
      return runHistoryChild(parsed.subcommand, parsed.args, child);
    case "machine":
      return runMachineChild(parsed.subcommand, parsed.args, child);
    case "usage":
      return runUsageChild(parsed.subcommand, parsed.args, child);
    case "extension":
      return runExtensionChild(parsed.subcommand, parsed.args, child);
  }
}
