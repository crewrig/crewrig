// context.ts — the types every module of the setup graph shares (spec 0256 requirement 3, plan v2
// step B1.10). It holds no logic: a module takes a `SetupCtx` (or the part of it it needs) and a
// small `Deps` object for everything that touches the machine, so unit tests run with no process
// spawned and no real home.

import type { Env, Io } from "../extension/types.ts";
import type { InstallCtx } from "../install/ctx.ts";
import type { PlacementLog } from "./install-record.ts";

export type { Env, Io, InstallCtx };

export type Cli = "claude" | "gemini" | "copilot" | "antigravity";
export const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];

/** What a captured child process returns; `status` is the exit status (127 when it cannot start). */
export interface SpawnResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface SpawnOptions {
  readonly cwd?: string;
  /** Overrides on top of the context environment; an `undefined` value removes the variable. */
  readonly env?: Env;
  /** Text written to the child's standard input; without it the child's standard input is ignored. */
  readonly input?: string;
  /** Let the child write to the parent's streams instead of capturing them (the stdout/stderr are then empty). */
  readonly inherit?: boolean;
}

/** Start `argv` (tool name first) with an argument array, never through a shell. */
export type Spawner = (argv: readonly string[], options?: SpawnOptions) => SpawnResult;

/**
 * The two-root run of `setup --cli` from an organization directory (spec 0315 R6): `dir` holds the
 * organization's files, `staging` the temporary compile of its components, outside `dir`.
 */
export interface OrgRoots {
  readonly dir: string;
  readonly staging: string;
  /**
   * Set when the run recompiled the `library` tier into `staging` with the organization mapping (spec 0315 R22):
   * that compile is installed instead of the version root's precompiled `dist/library`.
   */
  readonly library?: boolean;
  /**
   * Each compiled organization component's source in `dir`, keyed by `sourceKey` (install-record.ts): the install
   * record names it as the placement's source (spec 0315 R25).
   */
  readonly sources?: ReadonlyMap<string, string>;
  /**
   * The organization extensions the run offers for the selected assistant (spec 0335 R3), which the answers are checked against:
   * `unjudged` when the lock cannot be read, so the names cannot be judged and the fault is named by the step instead.
   */
  readonly extensions?: OfferedExtensions;
}

export interface OfferedExtensions {
  readonly names: readonly string[] | "unjudged";
}

/**
 * The floor guard passes of one run, each a guard file and `PATH` joined by a NUL: the flow creates it empty, so a
 * run starts the guard once per `PATH`. Only a pass is kept. A context without it asks the guard each time.
 */
export type FloorVerdicts = Set<string>;

/** What one setup run knows: the install context plus the CLI being set up and the link mode. */
export interface SetupCtx extends InstallCtx {
  readonly cli: Cli;
  /** `--link`: place files as links (through the link-or-copy module) instead of copies. */
  readonly link: boolean;
  /** Set for a run from an organization directory; the framework stays under `repoDir` (spec 0315 R6). */
  readonly org?: OrgRoots;
  /** Set with `org`: the organization placements of the run, which the install record lists (spec 0315 R25). */
  readonly placements?: PlacementLog;
  /** The floor guard passes of this run (`FloorVerdicts`), read by `spawnFloorGuard`. */
  readonly floorVerdicts?: FloorVerdicts;
}

/** Lines a module prints, in the order the shell printed them (`ctx.io.out` appends the line feed). */
export type Say = (line: string) => void;
