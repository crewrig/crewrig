// args.ts — the refusals of a family command (spec 0319 R2, R4). Every refusal is exit code 2 and is decided before a
// module runs, so it writes nothing. Each message lists what the family accepts and never echoes an argument the
// table does not hold (the precedent of command-args.ts). A subcommand with verbs is checked against the closed set of
// the verb that runs (families.ts); the arguments the module reads are returned with the verb's token first.

import {
  FAMILIES,
  type ArgumentShape,
  type FamilyName,
  type OptionSpec,
  type OutputShape,
  type SubcommandSpec,
  type VerbSpec,
} from "./families.ts";

export type FamilyArguments =
  | {
      readonly ok: true;
      /** The subcommand of the table. */
      readonly subcommand: SubcommandSpec;
      /** The verb that runs, when the subcommand has verbs (`usage task set`). */
      readonly verb: VerbSpec | undefined;
      /**
       * The arguments of the module that runs, in its order: the verb's module token first when the subcommand has
       * verbs, then the positional arguments and the options as given.
       */
      readonly args: readonly string[];
      /** The options given, each once, in the order given. */
      readonly given: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

type Checked =
  | { readonly ok: true; readonly given: readonly string[] }
  | { readonly ok: false; readonly message: string };

const refuse = (message: string): FamilyArguments => ({ ok: false, message });

const problem = (message: string): Checked => ({ ok: false, message });

/** Whether the standard output of a command is JSON lines or a JSON document, as the table states it (R8). */
export function isJsonStdout(shape: OutputShape, given: readonly string[]): boolean {
  return shape.stdoutJson || (shape.jsonFlag !== undefined && given.includes(shape.jsonFlag));
}

/** An option as the message names it: its token, and the values it takes when they are closed. */
function optionLabel(option: OptionSpec): string {
  return option.values === undefined ? option.name : `${option.name} (${option.values.join(", ")})`;
}

/** The positional arguments and the options a shape accepts, as the message states them. */
function acceptedOf(shape: ArgumentShape): string {
  const parts: string[] = [];
  for (const positional of shape.positionals ?? []) {
    const label = positional.variadic === true ? `${positional.label}...` : positional.label;
    const values =
      positional.values === undefined ? label : `${label} (${positional.values.join(", ")})`;
    parts.push(positional.alone === undefined ? values : `${values} or ${positional.alone}`);
  }
  if (shape.options.length > 0) {
    const names = shape.options.map(optionLabel).join(", ");
    parts.push(
      shape.maxOptions < shape.options.length ? `${names} (at most ${shape.maxOptions})` : names,
    );
  }
  return parts.length === 0 ? "none" : parts.join("; ");
}

/**
 * Check the arguments of one shape: its positional arguments first, each against its closed values and check, then each
 * option at most once, a value that is not another option, and the value checks of the table, all before a module runs.
 */
function checkShape(where: string, shape: ArgumentShape, rest: readonly string[]): Checked {
  const accepted = acceptedOf(shape);
  let index = 0;
  for (const positional of shape.positionals ?? []) {
    // The operands of a positional: one token, or every token up to the first option when it is variadic.
    const operands: string[] = [];
    let token = rest[index];
    while (token !== undefined && !token.startsWith("-")) {
      if (positional.values !== undefined && !positional.values.includes(token)) {
        return problem(`${where}: ${positional.label} not accepted. Accepted: ${accepted}.`);
      }
      const reason = positional.check?.(token);
      if (reason !== undefined) return problem(`${where}: ${reason}`);
      operands.push(token);
      index += 1;
      if (positional.variadic !== true) break;
      token = rest[index];
    }
    if (operands.length === 0) {
      return problem(`${where}: ${positional.label} is required. Accepted: ${accepted}.`);
    }
    if (
      positional.alone !== undefined &&
      operands.length > 1 &&
      operands.includes(positional.alone)
    ) {
      return problem(
        `${where}: ${positional.alone} stands alone and takes no other ${positional.label}. Accepted: ${accepted}.`,
      );
    }
  }
  const given: string[] = [];
  const valuePairs = new Set<string>();
  for (; index < rest.length; index += 1) {
    const arg = rest[index] ?? "";
    const option = shape.options.find((candidate) => candidate.name === arg);
    if (option === undefined) {
      const kind = arg.startsWith("-") ? "option" : "argument";
      return problem(`${where}: ${kind} not accepted. Accepted: ${accepted}.`);
    }
    if (option.repeatable !== true && given.includes(arg)) {
      return problem(`${where}: ${arg} is given twice. Accepted: ${accepted}.`);
    }
    if (given.length >= shape.maxOptions) {
      return problem(
        `${where}: at most ${shape.maxOptions} of the options may be given. Accepted: ${accepted}.`,
      );
    }
    given.push(arg);
    if (option.takesValue) {
      // A value is the token that follows, unless that token is an option: a project name may begin with a dash.
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return problem(`${where}: ${arg} needs a value.`);
      }
      if (option.values !== undefined && !option.values.includes(value)) {
        return problem(
          `${where}: ${arg} value not accepted. Accepted: ${option.values.join(", ")}.`,
        );
      }
      const reason = option.check?.(value);
      if (reason !== undefined) return problem(`${where}: ${reason}`);
      // A repeatable option may come again with another value; the same pair twice is a mistake, not a choice.
      const pair = JSON.stringify([arg, value]);
      if (valuePairs.has(pair)) {
        return problem(
          `${where}: ${arg} is given twice with the same value. Accepted: ${accepted}.`,
        );
      }
      valuePairs.add(pair);
      index += 1;
    }
  }
  const oneOf = shape.requiresOneOf;
  if (oneOf !== undefined && !given.some((option) => oneOf.includes(option))) {
    return problem(`${where}: one of ${oneOf.join(", ")} is required. Accepted: ${accepted}.`);
  }
  return { ok: true, given };
}

/**
 * The verb of a subcommand with verbs: the typed one when the first argument names it, else the implicit one (which
 * takes no verb token), else a refusal that lists the verbs. The verb's options are then checked as its own shape.
 */
function parseVerb(
  where: string,
  sub: SubcommandSpec,
  verbs: readonly VerbSpec[],
  rest: readonly string[],
): FamilyArguments {
  const first = rest[0];
  const typed = verbs.find((candidate) => candidate.name !== "" && candidate.name === first);
  const implicit = verbs.find((candidate) => candidate.implicit === true);
  const names = verbs
    .filter((candidate) => candidate.name !== "")
    .map((candidate) => candidate.name);
  const accepted =
    implicit !== undefined && implicit.name === ""
      ? `${names.join(", ")}, or no verb (${implicit.module})`
      : names.join(", ");
  let verb: VerbSpec;
  let operands: readonly string[];
  if (typed !== undefined) {
    verb = typed;
    operands = rest.slice(1);
  } else if (implicit !== undefined && (first === undefined || first.startsWith("-"))) {
    verb = implicit;
    operands = rest;
  } else {
    const kind = first === undefined || first.startsWith("-") ? "is required" : "not accepted";
    return refuse(`${where}: verb ${kind}. Accepted: ${accepted}.`);
  }
  const verbWhere = typed === undefined ? where : `${where} ${typed.name}`;
  const checked = checkShape(verbWhere, verb, operands);
  if (!checked.ok) return refuse(checked.message);
  return {
    ok: true,
    subcommand: sub,
    verb,
    args: [verb.module, ...operands],
    given: checked.given,
  };
}

/**
 * Check the arguments that follow the family name: `[subcommand, ...arguments]`. A subcommand without verbs is checked
 * against its own shape; with verbs, the verb is selected first (parseVerb).
 */
export function parseFamilyArguments(family: FamilyName, argv: readonly string[]): FamilyArguments {
  const spec = FAMILIES.find((candidate) => candidate.name === family);
  const head = `crewrig ${family}`;
  const served = (spec?.subcommands ?? []).map((sub) => sub.name).join(", ");
  const [name, ...rest] = argv;
  const sub = spec?.subcommands.find((candidate) => candidate.name === name);
  // `--org-dir` is refused everywhere except where the table of a subcommand lists it (`usage price`, spec 0320 R14).
  const acceptsOrgDir = sub?.options.some((option) => option.name === "--org-dir") === true;
  if (!acceptsOrgDir && argv.some((arg) => arg === "--org-dir" || arg.startsWith("--org-dir="))) {
    return refuse(
      `${head}: --org-dir is not accepted; these commands act on this machine, not on an organization directory.`,
    );
  }
  if (sub === undefined) {
    if (name === undefined)
      return refuse(`${head}: a subcommand is required. Accepted: ${served}.`);
    return refuse(`${head}: unknown subcommand. Accepted: ${served}.`);
  }
  const where = `${head} ${sub.name}`;
  if (sub.verbs !== undefined) return parseVerb(where, sub, sub.verbs, rest);
  const checked = checkShape(where, sub, rest);
  if (!checked.ok) return refuse(checked.message);
  return { ok: true, subcommand: sub, verb: undefined, args: rest, given: checked.given };
}
