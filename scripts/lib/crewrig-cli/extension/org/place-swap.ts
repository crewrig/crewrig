// place-swap.ts — the replacement of one installed copy by the built one (spec 0334 R10). The new copy is copied beside the old one, the old one is
// renamed aside and the new one renamed into place, so that a failure at any step leaves the previous copy where it was. The previous copy is
// removed only once the whole placement has succeeded; until then `restoreDir` puts it back.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The state of one replacement: where the previous copy was moved aside, if there was one, and the copy's place. */
export interface Swap {
  readonly final: string;
  readonly previous: string | undefined;
}

function suffixed(file: string, word: string): string {
  return `${file}.${word}-${crypto.randomBytes(6).toString("hex")}`;
}

/** Put a copy of `staged` at `final`, keeping the previous copy aside. Throws when the new copy cannot be put in place. */
export function replaceDir(staged: string, final: string): Swap {
  fs.mkdirSync(path.dirname(final), { recursive: true });
  const incoming = suffixed(final, "incoming");
  fs.cpSync(staged, incoming, { recursive: true, errorOnExist: true, force: false });
  let previous: string | undefined;
  try {
    if (fs.existsSync(final)) {
      previous = suffixed(final, "previous");
      fs.renameSync(final, previous);
    }
    fs.renameSync(incoming, final);
  } catch (error) {
    fs.rmSync(incoming, { recursive: true, force: true });
    if (previous !== undefined && !fs.existsSync(final)) fs.renameSync(previous, final);
    throw error;
  }
  return { final, previous };
}

/** Put the previous copy back and remove the new one (a failed placement). Returns false when the previous copy could not be restored. */
export function restoreDir(swap: Swap): boolean {
  try {
    fs.rmSync(swap.final, { recursive: true, force: true });
    if (swap.previous !== undefined) fs.renameSync(swap.previous, swap.final);
    return true;
  } catch {
    return false;
  }
}

/** Remove the previous copy once the placement has succeeded. */
export function commitDir(swap: Swap): void {
  if (swap.previous !== undefined) fs.rmSync(swap.previous, { recursive: true, force: true });
}
