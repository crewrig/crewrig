// families.ts — the closed table of the command families of spec 0319 (R1, R2). A family accepts exactly the subcommands
// of its table, each with its closed option set; args.ts refuses the rest before a module runs. Only SERVED families and
// subcommands are listed: a row of a later PR is added when its behaviour is. The R2 task forms are in
// scripts/lib/runtime-command.ts (the messages that name them), not here.

import { escapeLine, LINE_AND_ORDER_CONTROL } from "./writer.ts";

export type FamilyName = "mempalace" | "history" | "machine";

export interface OptionSpec {
  /** The exact option token, for example `--restore-backup`. */
  readonly name: string;
  /** Whether the option takes the following token as its value. */
  readonly takesValue: boolean;
  /** For an option that takes a value: the problem with it, or undefined when it is accepted (checked before a module runs). */
  readonly check?: (value: string) => string | undefined;
}

/** The one positional argument of a subcommand, given before its options (`history import <cli>`). */
export interface PositionalSpec {
  /** The placeholder that the messages name, for example `<cli>`. */
  readonly label: string;
  /** The values it accepts, in the order the messages list them. */
  readonly values: readonly string[];
}

export interface SubcommandSpec {
  readonly name: string;
  /** How many of `options` may be given at once (`repair`: one of two). */
  readonly maxOptions: number;
  readonly options: readonly OptionSpec[];
  readonly positional?: PositionalSpec;
  /** Whether the standard input is inherited (`history import`, which asks two questions on it). */
  readonly stdin: boolean;
  /** Whether the standard output is a JSON-lines stream (R8). */
  readonly stdoutJson: boolean;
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
        positional: { label: "<cli>", values: ["claude", "gemini", "copilot", "antigravity"] },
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
