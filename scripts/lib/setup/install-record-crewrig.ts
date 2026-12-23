// install-record-crewrig.ts — whether a JSON entry is one crewrig wrote, on this run or an earlier one (spec 0315
// delta-07 R33). The R11 warning of a tier MCP declaration asks it before the declaration replaces an entry.

import type { Cli } from "./context.ts";
import { homeRelative, placementKey } from "./install-record.ts";
import type { NoteCtx } from "./install-record.ts";
import { readRecord } from "./install-record-file.ts";

/**
 * Whether the JSON entry `name` under `key` of `file` (absolute) is one crewrig wrote: a placement this run has
 * noted, or a placement of the record an earlier run wrote. Any other entry is the operator's. A record that is not
 * valid is read as empty here, silently: the install-record step names it once, at the end of the run.
 */
export function isCrewrigEntry(
  ctx: Pick<NoteCtx, "home" | "placements">,
  cli: Cli,
  file: string,
  key: string,
  name: string,
): boolean {
  const rel = homeRelative(ctx.home, file);
  if (rel === undefined) return false;
  // The source is not part of the key, so a placeholder stands in for it.
  const k = placementKey({ kind: "entry", file: rel, key, name, source: "" });
  if (ctx.placements?.noted.has(k)) return true;
  return readRecord(ctx.home, cli, { err: () => undefined }).some((p) => placementKey(p) === k);
}
