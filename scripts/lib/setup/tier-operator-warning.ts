// tier-operator-warning.ts — the R11 warning of a tier MCP declaration that replaces an entry the operator added
// (spec 0315 R33, spec 0091 R11). tier-authored.ts passes the hook this module builds to `mergeJsonEntry`, which calls
// it once per replaced entry.

import type { Cli } from "./context.ts";
import { isCrewrigEntry } from "./install-record-crewrig.ts";
import { overrideBackupLine, overrideOrgWarning } from "./org-mcp-fold.ts";
import type { TierCtx } from "./tier-install.ts";

/**
 * The `onReplace` hook of the tier MCP declaration written to `configFile` under `key`. An entry crewrig wrote, on this
 * run or an earlier one, is replaced without a warning. The backup named is the `.bak` that `mergeJsonEntry` keeps
 * beside the config: a copy of what the config held before the run.
 */
export function operatorWarning(
  ctx: TierCtx,
  cli: Cli,
  configFile: string,
  key: string,
): (name: string) => void {
  return (name) => {
    if (isCrewrigEntry(ctx, cli, configFile, key, name)) return;
    ctx.io.out(overrideOrgWarning(name));
    ctx.io.out(overrideBackupLine(`${configFile}.bak`));
  };
}
