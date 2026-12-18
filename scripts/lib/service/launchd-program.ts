// launchd-program.ts — which program a launchd agent runs, as its property list names it and as
// launchd holds it (issue #2382). Pure text functions: nothing is spawned or written here. Each caller
// runs `launchctl print` and reads the plist through its own spawner (service/launchd.ts through
// exec.ts, setup/chroma-install.ts through the Spawner seam).

import { readFileSync } from "node:fs";

const PROGRAM_ARGUMENTS_RE = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/;
const PRINT_PROGRAM_RE = /^[ \t]*program = (.+?)[ \t]*$/m;
const PRINT_ARGUMENTS_OPEN_RE = /^[ \t]*arguments = \{[ \t]*$/;

/** `ProgramArguments[0]` of a property list, unescaped, or undefined when there is none. */
export function plistProgram(plist: string): string | undefined {
  const raw = PROGRAM_ARGUMENTS_RE.exec(plist)?.[1];
  if (raw === undefined || raw === "") return undefined;
  return raw.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

/** `ProgramArguments[0]` of the property list at `file`, or undefined when it cannot be read or names none. */
export function definitionProgramAt(file: string): string | undefined {
  try {
    return plistProgram(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** The program `launchctl print gui/<uid>/<label>` reports: its `program =` line, else the first `arguments` entry. */
export function heldProgram(printed: string): string | undefined {
  const program = PRINT_PROGRAM_RE.exec(printed)?.[1];
  if (program !== undefined) return program;
  const lines = printed.split("\n");
  const open = lines.findIndex((line) => PRINT_ARGUMENTS_OPEN_RE.test(line));
  const first = open === -1 ? undefined : lines[open + 1]?.trim();
  return first === undefined || first === "" || first === "}" ? undefined : first;
}

/**
 * Must a loaded agent be reloaded? `definition` is the program of the plist just written, `held` the
 * program launchd holds. Both known: they differ (drift). Held unknown: reload only when the definition's
 * program no longer exists. No definition to compare: keep the agent.
 */
export function loadedDefinitionIsStale(
  definition: string | undefined,
  held: string | undefined,
  programExists: (program: string) => boolean,
): boolean {
  if (definition === undefined) return false;
  if (held !== undefined) return held !== definition;
  return !programExists(definition);
}

/** The line printed after a stale agent was reloaded. */
export function reloadedLine(
  label: string,
  held: string | undefined,
  definition: string | undefined,
): string {
  return `  Reloaded stale launchd agent: ${label} (launchd held ${held ?? "an unknown program"}; the definition runs ${definition ?? "an unknown program"})`;
}

/**
 * `launchctl bootout` can return before launchd has dropped the job, and the `bootstrap` that follows
 * then fails (I/O error 5 or 37). Try `attempt` up to `attempts` times, pausing between tries.
 */
export function retryBootstrap(attempt: () => boolean, attempts = 3, pauseMs = 500): boolean {
  for (let i = 0; i < attempts; i += 1) {
    if (attempt()) return true;
    if (i < attempts - 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs);
  }
  return false;
}
