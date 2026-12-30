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

const USAGE: Readonly<Record<"pack" | "lock", string>> = {
  pack: "usage: node crewrig author pack [<name>...] [--org-dir <path>]",
  lock: "usage: node crewrig author lock <name>... [--org-dir <path>]",
};

function refuse(command: "pack" | "lock", reason: string): ExtensionParse {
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
