// worker.ts — the child side of a family command (spec 0319 R3, R8). It runs ONE subcommand's module with raw io; the
// parent's writer escapes what the module prints, so no module changes for the terminal rule. It ends through
// process.exitCode and never process.exit(): a pipe stdout is written asynchronously, and exit() can drop the last
// lines before the parent reads them. The module is imported inside the try, so a failure to load it prints a message
// and not a stack trace.

import path from "node:path";
import { commandCode } from "../exit.ts";

const [family, subcommand, ...args] = process.argv.slice(2);
const versionRoot = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const io = {
  out: (line: string): void => void process.stdout.write(`${line}\n`),
  err: (line: string): void => void process.stderr.write(`${line}\n`),
};

/** The module of one family's subcommand; a family the worker does not serve is refused with exit code 2. */
async function runModule(
  name: string | undefined,
  sub: string,
  rest: readonly string[],
): Promise<number> {
  const run = { versionRoot, env: process.env, io };
  switch (name) {
    case "mempalace":
      return (await import("./mempalace.ts")).runMempalaceModule(sub, rest, run);
    case "history":
      return (await import("./history.ts")).runHistoryModule(sub, rest, run);
    case "machine":
      return (await import("./machine.ts")).runMachineModule(sub, rest, run);
    case "usage":
      return (await import("./usage.ts")).runUsageModule(sub, rest, run);
    case "extension":
      return (await import("./extension.ts")).runExtensionModule(sub, rest, run);
    default:
      io.err("crewrig: the worker has no such step.");
      return 2;
  }
}

async function main(): Promise<number> {
  try {
    if (subcommand === undefined) {
      io.err("crewrig: the worker has no such step.");
      return 2;
    }
    return commandCode(await runModule(family, subcommand, args));
  } catch (error) {
    io.err(
      `crewrig ${family} ${subcommand}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

void main().then((code) => {
  process.exitCode = code;
});
