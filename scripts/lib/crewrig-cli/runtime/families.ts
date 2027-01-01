// families.ts — the closed table of the command families of spec 0319 (R1, R2). A family accepts exactly the subcommands
// of its table, each with its closed option set; args.ts refuses the rest before a module runs. Only SERVED families and
// subcommands are listed: a row of a later PR is added when its behaviour is. The R2 task forms are in
// scripts/lib/runtime-command.ts (the messages that name them), not here.
//
// A subcommand either takes its options and positional arguments directly, or has verbs: the argument that follows the
// subcommand selects one verb, and each verb has its own closed option set (`usage task set|show|clear`, where the usage
// text of each verb lists different options). A verb marked `implicit` runs when no verb is typed; its `name` is then
// empty when the verb cannot be typed at all (`usage dashboard` with no verb is the page, and `page` is not a verb).

import { escapeLine, LINE_AND_ORDER_CONTROL } from "./writer.ts";
import { USAGE_SUBCOMMANDS } from "./usage-table.ts";

export type FamilyName = "mempalace" | "history" | "machine" | "usage" | "extension";

/** The assistants of `extension install --cli` (spec 0321 R9): the names of `setup --cli`. */
export const EXTENSION_CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;
export type ExtensionCli = (typeof EXTENSION_CLIS)[number];

export interface OptionSpec {
  /** The exact option token, for example `--restore-backup`. */
  readonly name: string;
  /** Whether the option takes the following token as its value. */
  readonly takesValue: boolean;
  /** For an option that takes a value: the problem with it, or undefined when it is accepted (checked before a module runs). */
  readonly check?: (value: string) => string | undefined;
  /** For an option that takes a value: the closed values it accepts, listed by the message; any other value is refused. */
  readonly values?: readonly string[];
  /** Whether the option may be given again, each time with another value; an identical repeat is refused (`--cli`). */
  readonly repeatable?: boolean;
}

/** A positional argument, given before the options (`history import <cli>`, `usage prune <cli> <YYYY-MM>`). */
export interface PositionalSpec {
  /** The placeholder that the messages name, for example `<cli>`. */
  readonly label: string;
  /** The values it accepts, in the order the messages list them; absent when any value is accepted. */
  readonly values?: readonly string[];
  /** The problem with the value, or undefined when it is accepted (checked before a module runs). */
  readonly check?: (value: string) => string | undefined;
  /**
   * Whether it takes one or more operands, every token up to the first option (`extension install <name>...`). Absent,
   * it takes exactly one.
   */
  readonly variadic?: boolean;
  /** A value that stands alone: when given, no other operand of this positional may be given (`install all`). */
  readonly alone?: string;
}

/** What a subcommand or a verb takes: its positional arguments and its options. */
export interface ArgumentShape {
  /** How many of `options` may be given at once (`repair`: one of two). */
  readonly maxOptions: number;
  readonly options: readonly OptionSpec[];
  readonly positionals?: readonly PositionalSpec[];
  /**
   * At least one of these options must be given: the forms that a module with no bare run requires (`usage price`
   * needs a selector or one of its modes). Refused with exit code 2 before a module runs.
   */
  readonly requiresOneOf?: readonly string[];
}

/** Whether a subcommand or a verb writes its standard output as JSON lines (R8). */
export interface OutputShape {
  /** Every line of standard output is a JSON line (`usage query`, `usage price`). */
  readonly stdoutJson: boolean;
  /** Standard output is a JSON document only when this option is given (`usage inventory --json`). */
  readonly jsonFlag?: string;
}

/** One verb of a subcommand (`usage task set`); its arguments are the module's, the verb token first. */
export interface VerbSpec extends ArgumentShape, OutputShape {
  /** The verb as typed; empty for the implicit verb that cannot be typed (the page of `usage dashboard`). */
  readonly name: string;
  /** The token the module reads first (`set`, `page`, `list`). */
  readonly module: string;
  /** The verb that runs when none of the typed verbs is given; its arguments then start at the first option. */
  readonly implicit?: boolean;
}

export interface SubcommandSpec extends ArgumentShape, OutputShape {
  readonly name: string;
  /** The verbs of the subcommand; when present, the shape above is not used and each verb has its own. */
  readonly verbs?: readonly VerbSpec[];
  /** Whether the standard input is inherited (`history import`, which asks two questions on it). */
  readonly stdin: boolean;
}

export interface FamilySpec {
  readonly name: FamilyName;
  readonly subcommands: readonly SubcommandSpec[];
}

const bare = (name: string): SubcommandSpec => ({
  name,
  maxOptions: 0,
  options: [],
  stdin: false,
  stdoutJson: false,
});

/** The served families. `mempalace` holds the shared MemPalace daemon (spec 0319 R2, rows mempalace-operations). */
export const FAMILIES: readonly FamilySpec[] = [
  {
    name: "mempalace",
    subcommands: [
      bare("doctor"),
      bare("status"),
      bare("switch-http"),
      bare("rotate-token"),
      {
        name: "repair",
        maxOptions: 1,
        options: [
          { name: "--restore-backup", takesValue: false },
          { name: "--reset-none", takesValue: false },
        ],
        stdin: false,
        stdoutJson: false,
      },
      bare("stop"),
      bare("uninstall-daemon"),
    ],
  },
  {
    name: "history",
    subcommands: [
      {
        name: "import",
        maxOptions: 0,
        options: [],
        positionals: [{ label: "<cli>", values: ["claude", "gemini", "copilot", "antigravity"] }],
        stdin: true,
        stdoutJson: false,
      },
      {
        name: "prune",
        maxOptions: 4,
        options: [
          { name: "--days", takesValue: true, check: checkDays },
          { name: "--apply", takesValue: false },
          { name: "--project", takesValue: true, check: checkProject },
          { name: "--help", takesValue: false },
        ],
        stdin: false,
        stdoutJson: false,
      },
    ],
  },
  {
    name: "machine",
    subcommands: [
      bare("playwright-mcp"),
      {
        name: "doctor-shell",
        maxOptions: 1,
        options: [{ name: "--strict", takesValue: false }],
        stdin: false,
        stdoutJson: false,
      },
    ],
  },
  {
    name: "usage",
    subcommands: USAGE_SUBCOMMANDS,
  },
  // Internal (spec 0321 R9, spec 0319 R1): not in the ADR-0022 table, no SemVer promise. `install` takes one or more
  // extension names or the word all, then any number of `--cli` values; `list` takes nothing.
  {
    name: "extension",
    subcommands: [
      {
        name: "install",
        maxOptions: EXTENSION_CLIS.length + 1,
        options: [
          { name: "--cli", takesValue: true, values: EXTENSION_CLIS, repeatable: true },
          { name: "--allow-hooks", takesValue: false },
        ],
        positionals: [{ label: "<name>", variadic: true, alone: "all" }],
        // The standard input is inherited: the flow asks before it writes the hooks of an organization extension (spec 0334 R11).
        stdin: true,
        stdoutJson: false,
      },
      bare("list"),
    ],
  },
];

/** The family a command name is, when the entry serves it; undefined for every other command. */
export function familyNamed(name: string | undefined): FamilyName | undefined {
  return FAMILIES.find((family) => family.name === name)?.name;
}

/** `--days`: a positive integer (the module reads it as digits, and so does the family, before it runs). */
export function checkDays(value: string): string | undefined {
  const days = /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(days) && days >= 1 ? undefined : "--days must be a positive integer.";
}

/** The shared set of R8 (writer.ts): a `--project` value may hold none of its characters. */
const UNSAFE_NAME = LINE_AND_ORDER_CONTROL;

/**
 * `--project`: a non-empty name with no control, line-separator or bidirectional character, no path separator and no
 * `..`. The helper matches it for equality against a drawer's project, so these refusals are a guard, not a need of the
 * filter. The value is printed escaped, never raw.
 */
export function checkProject(value: string): string | undefined {
  if (value === "") return "--project needs a name, and the name is empty.";
  if (UNSAFE_NAME.test(value) || /[\\/]/.test(value) || value.includes("..")) {
    return `--project "${escapeLine(value)}" is not a project name: it holds a control, line-separator or bidirectional character, a path separator or "..".`;
  }
  return undefined;
}
