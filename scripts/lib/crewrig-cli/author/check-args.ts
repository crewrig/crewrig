// check-args.ts — the arguments of `author check` (spec 0320 R1, R11). They are decided before any I/O: an unknown option,
// a missing or repeated option value, and a value that starts with `-` are refused with code 2 and write nothing. A
// message never echoes an argument; a component name is checked later, against the organization's components.

export interface CheckArguments {
  /** The component names given, in order; none means every component. */
  readonly names: readonly string[];
  readonly strict: boolean;
  readonly json: boolean;
  /** The value of `--base`, when given. */
  readonly base: string | undefined;
  /** The value of `--org-dir`, when given. */
  readonly orgDir: string | undefined;
}

export type CheckParse =
  | ({ readonly ok: true } & CheckArguments)
  | { readonly ok: false; readonly message: string };

const USAGE =
  "usage: node crewrig author check [<name>...] [--strict] [--json] [--base <ref>] [--org-dir <path>]";

function refuse(reason: string): CheckParse {
  return { ok: false, message: `crewrig author check: ${reason} ${USAGE}` };
}

/** Parse the arguments that follow `author check`. */
export function parseCheckArguments(argv: readonly string[]): CheckParse {
  const names: string[] = [];
  let strict = false;
  let json = false;
  let base: string | undefined;
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--strict" || arg === "--json") {
      if (arg === "--strict" ? strict : json) return refuse(`${arg} is given twice.`);
      if (arg === "--strict") strict = true;
      else json = true;
    } else if (arg === "--base" || arg === "--org-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        return refuse(`${arg} needs a value.`);
      }
      if (arg === "--base" ? base !== undefined : orgDir !== undefined) {
        return refuse(`${arg} is given twice.`);
      }
      if (arg === "--base") base = value;
      else orgDir = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      return refuse("unknown option.");
    } else {
      names.push(arg);
    }
  }
  return { ok: true, names, strict, json, base, orgDir };
}
