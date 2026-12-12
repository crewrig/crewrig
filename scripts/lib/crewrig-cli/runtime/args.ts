// args.ts — the refusals of a family command (spec 0319 R2, R4). Every refusal is exit code 2 and is decided before a
// module runs, so it writes nothing. Each message lists what the family accepts and never echoes an argument the
// table does not hold (the precedent of command-args.ts).

import { FAMILIES, type FamilyName, type SubcommandSpec } from "./families.ts";

export type FamilyArguments =
  | { readonly ok: true; readonly subcommand: SubcommandSpec; readonly args: readonly string[] }
  | { readonly ok: false; readonly message: string };

const refuse = (message: string): FamilyArguments => ({ ok: false, message });

/** The options a subcommand accepts, as the message states them. */
function acceptedOf(sub: SubcommandSpec): string {
  if (sub.options.length === 0) return "none";
  const names = sub.options.map((option) => option.name).join(", ");
  return sub.maxOptions < sub.options.length ? `${names} (at most ${sub.maxOptions})` : names;
}

/** Check the arguments that follow the family name: `[subcommand, ...options]`. */
export function parseFamilyArguments(family: FamilyName, argv: readonly string[]): FamilyArguments {
  const spec = FAMILIES.find((candidate) => candidate.name === family);
  const head = `crewrig ${family}`;
  const served = (spec?.subcommands ?? []).map((sub) => sub.name).join(", ");
  if (argv.some((arg) => arg === "--org-dir" || arg.startsWith("--org-dir="))) {
    return refuse(
      `${head}: --org-dir is not accepted; these commands act on this machine, not on an organization directory.`,
    );
  }
  const [name, ...rest] = argv;
  if (name === undefined) return refuse(`${head}: a subcommand is required. Accepted: ${served}.`);
  const sub = spec?.subcommands.find((candidate) => candidate.name === name);
  if (sub === undefined) return refuse(`${head}: unknown subcommand. Accepted: ${served}.`);
  const where = `${head} ${sub.name}`;
  const accepted = acceptedOf(sub);
  const seen: string[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? "";
    const option = sub.options.find((candidate) => candidate.name === arg);
    if (option === undefined) {
      const kind = arg.startsWith("-") ? "option" : "argument";
      return refuse(`${where}: ${kind} not accepted. Accepted: ${accepted}.`);
    }
    if (seen.includes(arg))
      return refuse(`${where}: ${arg} is given twice. Accepted: ${accepted}.`);
    if (seen.length >= sub.maxOptions) {
      return refuse(
        `${where}: at most ${sub.maxOptions} of the options may be given. Accepted: ${accepted}.`,
      );
    }
    seen.push(arg);
    if (option.takesValue) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("-"))
        return refuse(`${where}: ${arg} needs a value.`);
      index += 1;
    }
  }
  return { ok: true, subcommand: sub, args: rest };
}
