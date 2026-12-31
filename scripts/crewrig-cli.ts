// crewrig-cli.ts — the framework entry point that the organization launcher runs from a verified version
// (spec 0314 R5, R6, R10, R14; spec 0315 R1 to R12, R1 and R49). The launcher passes `<command> [arguments...]`
// verbatim; this file dispatches `init`, `build`, `setup`, `update` and `catalog`, and the `mempalace`, `history`,
// `machine` and `usage` families of spec 0319, the internal `extension` family of spec 0321, and refuses any other
// command with exit 2, never with a launcher code (10 to 14). The command modules live under scripts/lib/crewrig-cli/
// and the setup and build modules they reuse under scripts/lib/setup/ and scripts/lib/build-components/. The `author`
// family (spec 0320 R1, 0315 R55) runs its six subcommands here, each module parsing its own arguments.
//
// The first import strips the CrewRig environment that the commands must not read (spec 0315 R12): it runs before
// any other module of this file is evaluated. `init` keeps CREWRIG_GITLAB_HOSTS, which it parses once below (spec 0314 R21).

import path from "node:path";
import "./lib/crewrig-cli/env.ts";
import {
  parseCatalogArguments,
  parseCommandArguments,
  type CommandName,
} from "./lib/crewrig-cli/command-args.ts";
import { commandCode, runEntry } from "./lib/crewrig-cli/exit.ts";
import { checkOrgDir } from "./lib/crewrig-cli/org-dir.ts";
import { runFamilyCommand, runInitCommand } from "./lib/crewrig-cli/entry-commands.ts";

/** The root of the pinned version: this file sits in its scripts/ directory. */
const VERSION_ROOT = path.resolve(import.meta.dirname, "..");

const COMMANDS =
  "init, build, setup, update, catalog, author, components, mempalace, history, machine, usage, extension";

/** The subcommands of the `author` family (spec 0320 R1, spec 0332 R13, spec 0333 R1): `format`, `check`, `evals`, `promote`, `pack`, `lock` and `publish`. */
const AUTHOR_SUBCOMMANDS = ["format", "check", "evals", "promote", "pack", "lock", "publish"];

const io = {
  out: (line: string) => void process.stdout.write(`${line}\n`),
  err: (line: string) => void process.stderr.write(`${line}\n`),
  errRaw: (text: string) => void process.stderr.write(text),
};

function isOrgCommand(command: string): command is CommandName {
  return command === "build" || command === "setup" || command === "update";
}

/** `build`, `setup` and `update` (spec 0315 R1 to R12): options first, then the organization directory, then the work. */
async function runOrganizationCommand(
  command: CommandName,
  rest: readonly string[],
): Promise<number> {
  const parsed = parseCommandArguments(command, rest);
  if (!parsed.ok) {
    io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(process.cwd(), command, parsed.orgDir);
  if (!org.ok) {
    io.err(org.message);
    return 1;
  }
  const common = { orgDir: org.dir, io, env: process.env, platform: process.platform };
  if (command === "build") {
    const { runBuild } = await import("./lib/crewrig-cli/build.ts");
    return commandCode(await runBuild({ ...common, versionRoot: VERSION_ROOT }));
  }
  if (parsed.cli === undefined) {
    io.err(`crewrig ${command}: --cli is required.`);
    return 2;
  }
  if (command === "setup") {
    const { runSetupCommand } = await import("./lib/crewrig-cli/setup.ts");
    return commandCode(
      await runSetupCommand({
        ...common,
        versionRoot: VERSION_ROOT,
        cli: parsed.cli,
        answers: parsed.answers,
      }),
    );
  }
  const { runUpdate } = await import("./lib/crewrig-cli/update.ts");
  return commandCode(runUpdate({ ...common, cli: parsed.cli, answers: parsed.answers }));
}

/** `catalog status` and `catalog adopt` (spec 0315 R49): the subcommand and options, then the organization directory. */
async function runCatalogCommand(rest: readonly string[]): Promise<number> {
  const parsed = parseCatalogArguments(rest);
  if (!parsed.ok) {
    io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(process.cwd(), "catalog", parsed.orgDir);
  if (!org.ok) {
    io.err(org.message);
    return 1;
  }
  const { runCatalog } = await import("./lib/crewrig-cli/catalog.ts");
  return runCatalog({
    orgDir: org.dir,
    versionRoot: VERSION_ROOT,
    subcommand: parsed.subcommand,
    overwrite: parsed.overwrite,
    io,
  });
}

/** `components` (spec 0331 R11): the list of the organization directory, written to CREWRIG-COMPONENTS.md. */
async function runComponentsCommand(rest: readonly string[]): Promise<number> {
  const { runComponents } = await import("./lib/crewrig-cli/components/list.ts");
  return commandCode(
    await runComponents({
      argv: rest,
      cwd: process.cwd(),
      versionRoot: VERSION_ROOT,
      io,
      env: process.env,
      platform: process.platform,
    }),
  );
}

/**
 * `author format|check|evals|promote|pack|lock|publish` (spec 0320 R1, spec 0332 R13, spec 0333 R1): the subcommand names the module, which parses the rest and checks the
 * organization directory itself. An absent or unknown subcommand is a usage error that names the four (exit 2); the unknown
 * one is not echoed, since a message never echoes an argument.
 */
async function runAuthorCommand(rest: readonly string[]): Promise<number> {
  const [subcommand, ...argv] = rest;
  if (subcommand === undefined || !AUTHOR_SUBCOMMANDS.includes(subcommand)) {
    io.err(
      `crewrig author: ${subcommand === undefined ? "a subcommand is required" : "unknown subcommand"}. Accepted: ${AUTHOR_SUBCOMMANDS.join(", ")}.`,
    );
    return 2;
  }
  const request = { argv, cwd: process.cwd(), versionRoot: VERSION_ROOT, io };
  if (subcommand === "format") {
    const { runAuthorFormat } = await import("./lib/crewrig-cli/author/format.ts");
    return commandCode(runAuthorFormat(request));
  }
  if (subcommand === "check") {
    const { runAuthorCheck } = await import("./lib/crewrig-cli/author/check.ts");
    return commandCode(await runAuthorCheck(request));
  }
  if (subcommand === "evals") {
    const { runAuthorEvals } = await import("./lib/crewrig-cli/author/evals.ts");
    return commandCode(await runAuthorEvals(request));
  }
  if (subcommand === "pack") {
    const { runAuthorPack } = await import("./lib/crewrig-cli/author/pack.ts");
    return commandCode(await runAuthorPack(request));
  }
  if (subcommand === "lock") {
    const { runAuthorLock } = await import("./lib/crewrig-cli/author/lock.ts");
    return commandCode(await runAuthorLock(request));
  }
  if (subcommand === "publish") {
    const { runAuthorPublish } = await import("./lib/crewrig-cli/author/publish.ts");
    return commandCode(await runAuthorPublish(request));
  }
  const { runAuthorPromote } = await import("./lib/crewrig-cli/author/promote.ts");
  return commandCode(await runAuthorPromote(request));
}

async function dispatch(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) {
    console.error(`usage: node crewrig <command> [arguments...] (commands: ${COMMANDS})`);
    return 2;
  }
  if (isOrgCommand(command)) return runOrganizationCommand(command, rest);
  if (command === "catalog") return runCatalogCommand(rest);
  if (command === "author") return runAuthorCommand(rest);
  if (command === "components") return runComponentsCommand(rest);
  const family = await runFamilyCommand(command, rest, {
    env: process.env,
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
  });
  if (family !== undefined) return family;
  if (command !== "init") {
    console.error(`crewrig: unknown command ${JSON.stringify(command)} (commands: ${COMMANDS})`);
    return 2;
  }
  return runInitCommand(rest, {
    cwd: process.cwd(),
    templateRoot: VERSION_ROOT,
    env: process.env,
    platform: process.platform,
    err: (message) => console.error(message),
  });
}

runEntry(() => dispatch(process.argv.slice(2)));
