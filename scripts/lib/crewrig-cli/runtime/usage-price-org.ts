// usage-price-org.ts — the organization table of `usage price` in the launcher form (spec 0320 R14; spec 0315 R16, R17,
// R23; spec 0319 R3, R9). The worker takes `--org-dir <path>` out of the arguments (the working directory when it is
// absent), reads `model-prices.org.json` of that directory through the reader that `build` and `setup` share
// (org-overlay-read.ts), and gives the module the result as internal flags: the checked file and its SHA-256, or
// `--org-table-absent`. Nothing else of the directory is read, and nothing is written there. The refresh modes name no
// table and read none, so a malformed table does not block them. Every failure here ends with code 1 before the module runs.

import fs from "node:fs";
import path from "node:path";
import { readOrgPrices } from "../../setup/org-overlay-read.ts";

/** The modes of `usage price` that fetch and name no table (spec 0209 R5, spec 0320 R14). */
const NO_TABLE_MODES: readonly string[] = ["--refresh-pricelist", "--refresh-fx"];

/** The message of an absent table: one line on standard error, because standard output is JSON lines (spec 0319 R8). */
export const ABSENT_TABLE_LINE =
  "crewrig usage price: absent organization overlay model-prices.org.json; nothing was taken from it, the pinned price list alone is used.";

export type PriceOrgPlan =
  | {
      readonly ok: true;
      /** The arguments of the module: the user's, without `--org-dir`, and the internal flags that carry the table. */
      readonly args: readonly string[];
      /** Whether the directory has no table, so the absent line is due. */
      readonly absent: boolean;
    }
  | { readonly ok: false; readonly lines: readonly string[] };

/**
 * Take the organization directory out of `args` (`--org-dir` at most once, its value present: the family checked both
 * before the worker runs), check that it is a directory, and read its price list unless the mode names none.
 */
export function priceOrgArguments(args: readonly string[], cwd: string): PriceOrgPlan {
  const rest: string[] = [];
  let given: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--org-dir") {
      given = args[i + 1] ?? "";
      i += 1;
    } else {
      rest.push(arg);
    }
  }
  const dir = given === undefined ? cwd : path.resolve(cwd, given);
  const stat = given === "" ? undefined : fs.statSync(dir, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isDirectory()) {
    return {
      ok: false,
      lines: [
        `crewrig usage price: --org-dir names no directory: ${given === "" ? "(empty)" : dir}`,
      ],
    };
  }
  if (rest.some((arg) => NO_TABLE_MODES.includes(arg)))
    return { ok: true, args: rest, absent: false };
  const read = readOrgPrices(dir);
  if (read.kind === "malformed") {
    return { ok: false, lines: read.problems.map((problem) => `crewrig usage price: ${problem}`) };
  }
  if (read.kind === "absent")
    return { ok: true, args: [...rest, "--org-table-absent"], absent: true };
  return {
    ok: true,
    args: [...rest, "--org-table", read.file, "--org-table-sha256", read.sha256],
    absent: false,
  };
}
