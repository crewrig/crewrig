// command-args.ts — the options of `build`, `setup` and `update` (spec 0315 R2) and of `catalog` (spec 0315
// R49). The usage is decided before any I/O, and a message never echoes an argument, except a path token of
// `--overwrite`, which is escaped. Every refusal is code 2 (R3), and the caller writes nothing.

import { escapeControl } from "../escape-control.ts";
import { isCatalogueFileName } from "../setup/catalogue.ts";

export const CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type CliName = (typeof CLIS)[number];
export type CommandName = "build" | "setup" | "update";

/** The three catalogs of the organization directory, in the order `catalog status` prints them. */
export const CATALOGS = ["teams", "expertise", "level"] as const;
export type CatalogName = (typeof CATALOGS)[number];

export type CatalogSubcommand = "status" | "adopt";

export type CatalogArguments =
  | {
      readonly ok: true;
      readonly subcommand: CatalogSubcommand;
      readonly orgDir: string | undefined;
      readonly overwrite: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

export type CommandArguments =
  | {
      readonly ok: true;
      readonly orgDir: string | undefined;
      readonly cli: CliName | undefined;
      readonly answers: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

const CLI_LIST = CLIS.join(", ");

function refuse(command: CommandName, reason: string): CommandArguments {
  return { ok: false, message: `crewrig ${command}: ${reason}` };
}

/** Parse the options of `command` (`argv` holds the arguments after the command name). */
export function parseCommandArguments(
  command: CommandName,
  argv: readonly string[],
): CommandArguments {
  const takesCli = command !== "build";
  let orgDir: string | undefined;
  let cli: CliName | undefined;
  const answers: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--link") {
      return refuse(
        command,
        "--link is refused: a version directory is a cache, so setup copies its files.",
      );
    }
    if (arg === "--org-dir") {
      const value = valueAfter(argv, index);
      if (value === undefined) return refuse(command, "--org-dir needs a directory.");
      if (orgDir !== undefined) return refuse(command, "--org-dir is given twice.");
      orgDir = value;
      index += 1;
    } else if (takesCli && arg === "--cli") {
      const value = valueAfter(argv, index);
      if (value === undefined) return refuse(command, `--cli needs one of ${CLI_LIST}.`);
      if (cli !== undefined) return refuse(command, "--cli is given twice.");
      if (!(CLIS as readonly string[]).includes(value)) {
        return refuse(command, `--cli must be one of ${CLI_LIST}.`);
      }
      cli = value as CliName;
      index += 1;
    } else if (takesCli && arg === "--answer") {
      const value = valueAfter(argv, index);
      if (value === undefined) return refuse(command, "--answer needs <id>=<value>.");
      const at = value.indexOf("=");
      if (at <= 0) return refuse(command, "--answer needs <id>=<value> with a non-empty id.");
      answers.push(value);
      index += 1;
    } else {
      return refuse(command, "unknown option or argument. Usage: " + usage(command));
    }
  }
  if (takesCli && cli === undefined) {
    return refuse(command, `--cli is required; one of ${CLI_LIST}.`);
  }
  return { ok: true, orgDir, cli, answers };
}

/** The value that follows the option at `index`, when it is an argument and not another option. */
function valueAfter(argv: readonly string[], index: number): string | undefined {
  const value = argv[index + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}

export function usage(command: CommandName): string {
  if (command === "build") return "node crewrig build [--org-dir <path>]";
  return `node crewrig ${command} --cli <${CLIS.join("|")}> [--org-dir <path>] [--answer <id>=<value>]...`;
}

const CATALOG_USAGE =
  "usage: node crewrig catalog <status|adopt> [--org-dir <path>] [--overwrite <catalog>/<file>]...";

function refuseCatalog(reason: string): CatalogArguments {
  return { ok: false, message: `crewrig catalog: ${reason} ${CATALOG_USAGE}` };
}

/**
 * A value of `--overwrite`: one of the three catalogs, one slash, and one entry name that the picker accepts. An extra
 * segment, a backslash, a leading slash or a `..` cannot pass, since the name must be one `.md` file name with no separator.
 */
function isOverwriteValue(value: string): boolean {
  const parts = value.split("/");
  return (
    parts.length === 2 &&
    (CATALOGS as readonly string[]).includes(parts[0] ?? "") &&
    isCatalogueFileName(parts[1] ?? "")
  );
}

/** The result of parsing the arguments of `components`: the organization directory, or the refusal. */
export type ComponentsArguments =
  | { readonly ok: true; readonly orgDir: string | undefined }
  | { readonly ok: false; readonly message: string };

/** Parse the arguments after `components`: `--org-dir <path>`, at most once (spec 0331 R11). */
export function parseComponentsArguments(argv: readonly string[]): ComponentsArguments {
  const refuseComponents = (reason: string): ComponentsArguments => ({
    ok: false,
    message: `crewrig components: ${reason} Usage: node crewrig components [--org-dir <path>]`,
  });
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== "--org-dir") return refuseComponents("unknown option or argument.");
    const value = valueAfter(argv, index);
    if (value === undefined) return refuseComponents("--org-dir needs a directory.");
    if (orgDir !== undefined) return refuseComponents("--org-dir is given twice.");
    orgDir = value;
    index += 1;
  }
  return { ok: true, orgDir };
}

/** Parse the arguments after `catalog`: the subcommand first, then the options (spec 0315 R49). */
export function parseCatalogArguments(argv: readonly string[]): CatalogArguments {
  const [subcommand, ...rest] = argv;
  if (subcommand !== "status" && subcommand !== "adopt") {
    return refuseCatalog("needs a subcommand; the subcommands are status and adopt.");
  }
  let orgDir: string | undefined;
  const overwrite: string[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? "";
    if (arg === "--org-dir") {
      const value = valueAfter(rest, index);
      if (value === undefined) return refuseCatalog("--org-dir needs a directory.");
      if (orgDir !== undefined) return refuseCatalog("--org-dir is given twice.");
      orgDir = value;
      index += 1;
    } else if (arg === "--overwrite") {
      if (subcommand === "status") return refuseCatalog("--overwrite is for adopt only.");
      const value = valueAfter(rest, index);
      if (value === undefined) return refuseCatalog("--overwrite needs <catalog>/<file>.");
      if (!isOverwriteValue(value)) {
        return refuseCatalog(
          `--overwrite ${escapeControl(value)} is not <teams|expertise|level>/<file>.md.`,
        );
      }
      overwrite.push(value);
      index += 1;
    } else {
      return refuseCatalog("unknown option or argument.");
    }
  }
  return { ok: true, subcommand, orgDir, overwrite };
}
