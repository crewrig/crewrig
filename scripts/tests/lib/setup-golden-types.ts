// setup-golden-types.ts — the data contract of the golden matrix of the four setup entry points
// (spec 0256 requirement 7, plan v2 steps A4-A6). A case is DATA: the harness (setup-golden-regen.ts)
// runs it on a leg, and the cell modules (setup-golden-cases-*.ts) export `cases`.
import type { Leg, SetupSandbox, SetupSandboxOptions } from "./setup-sandbox.ts";
import type { StubOptions } from "./setup-stubs.ts";

export type Cli = "claude" | "gemini" | "copilot" | "antigravity";
export const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];

/** The four stored files of a case, by their name without the `.golden` suffix. */
export const GOLDEN_FILES = ["status", "stdout", "stderr", "tree.json"] as const;
export type GoldenName = (typeof GOLDEN_FILES)[number];
export type GoldenText = Readonly<Record<GoldenName, string>>;

export interface GoldenCase {
  /** Kebab-case, unique per cli; the golden fixtures live in fixtures/setup-golden/<cli>/<id>/. */
  readonly id: string;
  readonly cli: Cli;
  /** The property this cell pins and the spec or plan row it serves (one sentence). */
  readonly note: string;
  /** Extra command-line arguments (`--link` and so on); `--answer` is for the TypeScript leg only. */
  readonly args?: readonly string[];
  /** Piped standard input; omitted means a closed standard input. */
  readonly stdin?: string;
  /** Extra environment; an undefined value removes the variable. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly sandbox?: SetupSandboxOptions;
  /** Stub behaviour: the fzf answer table (header substring -> option or CANCEL), servers, probe mode... */
  readonly stubs?: StubOptions;
  /** Real tools to expose on the sandbox PATH in addition to the stubs (at least `jq` and `git`). */
  readonly tools?: readonly string[];
  /** Pre-existing state to create in the sandbox home or repo before the run. */
  readonly seed?: (sb: SetupSandbox) => void;
  /** Legs the cell runs on; default every available leg. */
  readonly legs?: readonly Leg[];
  /**
   * Opt-in tagged deviations (setup-golden-deviations.ts) honoured for this cell on the `ts` leg
   * only, besides the always-on ones; a tag a cell did not list is never applied to it.
   */
  readonly deviations?: readonly string[];
  /**
   * The setup's own `setTimeout` delay of this many ms is waited out on a moved clock (skip-clock.ts): the ts leg runs
   * with `--import skip-clock.ts?ms=<this>`, in compare and regeneration alike. Opted in by the four `ensure-http-rc1`
   * cells only, whose readiness loop of the daemon install waits out its 300 ms step for 15 s.
   */
  readonly skipClockMs?: number;
  /** Set when the cell is the shell baseline only: the reason (a deviation letter of requirement 44 of spec 0256). */
  readonly shellOnly?: string;
}
