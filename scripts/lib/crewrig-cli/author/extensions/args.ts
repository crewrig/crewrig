// args.ts — the arguments of `author pack` and `author lock` (spec 0332 R13). They are decided before any I/O: an unknown option, a
// missing or repeated `--org-dir` value, a value that starts with `-`, and `lock` without a name are refused with code 2 and write
// nothing. A message never echoes an argument; a name is checked later, against the organization's extensions.

export interface ExtensionArguments {
  /** The extension names given, in order, without repeats; `pack` with none packages every extension. */
  readonly names: readonly string[];
  /** The value of `--org-dir`, when given. */
  readonly orgDir: string | undefined;
}

export type ExtensionParse =
  | ({ readonly ok: true } & ExtensionArguments)
  | { readonly ok: false; readonly message: string };

const USAGE: Readonly<Record<"pack" | "lock" | "publish", string>> = {
  pack: "usage: node crewrig author pack [<name>...] [--org-dir <path>]",
  lock: "usage: node crewrig author lock <name>... [--org-dir <path>]",
  publish: "usage: node crewrig author publish [--dry-run | --propose] [--org-dir <path>]",
};

function refuse(
  command: "pack" | "lock" | "publish",
  reason: string,
): { readonly ok: false; readonly message: string } {
  return { ok: false, message: `crewrig author ${command}: ${reason} ${USAGE[command]}` };
}

/** Parse the arguments that follow `author pack` or `author lock`. */
export function parseExtensionArguments(
  command: "pack" | "lock",
  argv: readonly string[],
): ExtensionParse {
  const names: string[] = [];
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--org-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-"))
        return refuse(command, "--org-dir needs a value.");
      if (orgDir !== undefined) return refuse(command, "--org-dir is given twice.");
      orgDir = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      return refuse(command, "unknown option.");
    } else if (!names.includes(arg)) {
      names.push(arg);
    }
  }
  if (command === "lock" && names.length === 0) return refuse(command, "a name is required.");
  return { ok: true, names, orgDir };
}

export interface PublishArguments {
  /** `--dry-run`: the checks and the plan, with nothing written and no forge call that changes state (spec 0333 R7). */
  readonly dryRun: boolean;
  /** `--propose`: the lock is committed to the dedicated branch and a request is opened (spec 0333 R6). */
  readonly propose: boolean;
  /** The value of `--org-dir`, when given. */
  readonly orgDir: string | undefined;
}

export type PublishParse =
  | ({ readonly ok: true } & PublishArguments)
  | { readonly ok: false; readonly message: string };

/**
 * Parse the arguments that follow `author publish` (spec 0333 R1): the two options and `--org-dir`, each at most once. A name is
 * refused, and `--dry-run` with `--propose` is refused: a dry run proposes nothing, so the pair names no run.
 */
export function parsePublishArguments(argv: readonly string[]): PublishParse {
  let dryRun = false;
  let propose = false;
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--dry-run" || arg === "--propose") {
      if (arg === "--dry-run" ? dryRun : propose)
        return refuse("publish", `${arg} is given twice.`);
      if (arg === "--dry-run") dryRun = true;
      else propose = true;
    } else if (arg === "--org-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-"))
        return refuse("publish", "--org-dir needs a value.");
      if (orgDir !== undefined) return refuse("publish", "--org-dir is given twice.");
      orgDir = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      return refuse("publish", "unknown option.");
    } else {
      return refuse("publish", "takes no name.");
    }
  }
  if (dryRun && propose)
    return refuse("publish", "--dry-run and --propose cannot be given together.");
  return { ok: true, dryRun, propose, orgDir };
}
