// Declarations of runtime-command.cjs (spec 0319 R11 b). Type-only: the archive does not ship this file.

/** The spelling to print for `task`: itself with a Taskfile.yml at `versionRoot`, else the launcher form. */
export function commandForm(task: string, versionRoot?: string): string;

/**
 * The R9 install route (`node crewrig setup --cli <name>`) in an archive, undefined in a checkout, whose output stays
 * as it was.
 */
export function installRoute(versionRoot?: string): string | undefined;

/** The version root of the running framework. */
export const RUNNING_VERSION_ROOT: string;

/** The R2 table, task form to launcher form. */
export const FORMS: ReadonlyMap<string, string>;
