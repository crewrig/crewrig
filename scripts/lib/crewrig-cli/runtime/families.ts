// families.ts — the closed table of the command families of spec 0319 (R1, R2). A family accepts exactly the subcommands
// of its table, each with its closed option set; args.ts refuses the rest before a module runs. Only SERVED families and
// subcommands are listed: a row of a later PR is added when its behaviour is. The R2 task forms are in
// scripts/lib/runtime-command.cjs (the messages that name them), not here.

export type FamilyName = "mempalace";

export interface OptionSpec {
  /** The exact option token, for example `--restore-backup`. */
  readonly name: string;
  /** Whether the option takes the following token as its value. */
  readonly takesValue: boolean;
}

export interface SubcommandSpec {
  readonly name: string;
  /** How many of `options` may be given at once (`repair`: one of two). */
  readonly maxOptions: number;
  readonly options: readonly OptionSpec[];
  /** Whether the standard input is inherited (only `history import`, a later PR, asks for it). */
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
];

/** The family a command name is, when the entry serves it; undefined for every other command. */
export function familyNamed(name: string | undefined): FamilyName | undefined {
  return FAMILIES.find((family) => family.name === name)?.name;
}
