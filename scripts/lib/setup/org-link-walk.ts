// org-link-walk.ts — the walk of the organization's directories for links that leave them (spec 0315 R16), which the
// preflight of `build` and `setup` runs before any write (org-preflight.ts). A hidden entry directly in a hooks home is
// not walked: spec 0324 R1 ignores it whatever its type, and nothing reads it.

import fs from "node:fs";
import path from "node:path";

import { isIgnoredHomeEntry } from "../org-hooks/manifest-files.ts";
import { ORGANIZATION_TIERS, OverlayLinkError, refuseEscapingLink } from "./org-roots.ts";

/** Whether `rel` is a hidden entry directly in the hooks home of a tier. */
function isIgnoredHookEntry(rel: string): boolean {
  const { dir, base } = path.parse(rel);
  const home = dir.split(path.sep).join("/");
  return (
    isIgnoredHomeEntry(base) &&
    ORGANIZATION_TIERS.some((tier) => home === `artifacts/${tier}/hooks`)
  );
}

/**
 * Walk a directory of the organization and refuse every link that leads out of it (spec 0315 R16). A link
 * that resolves inside is followed to the directory it names, so a file reached through two links is checked as well:
 * the compile reads through them. `visited` holds the physical form of each directory walked, so a link that loops back
 * ends the walk there.
 */
function walkTier(orgDir: string, dir: string, problems: string[], visited: Set<string>): void {
  const physical = fs.realpathSync.native(dir);
  if (visited.has(physical)) return;
  visited.add(physical);
  for (const name of fs.readdirSync(dir)) {
    const entry = path.join(dir, name);
    const rel = path.relative(orgDir, entry);
    if (isIgnoredHookEntry(rel)) continue;
    if (fs.lstatSync(entry).isSymbolicLink()) {
      try {
        refuseEscapingLink(orgDir, rel);
      } catch (error) {
        if (!(error instanceof OverlayLinkError)) throw error;
        // The check judges the native path; the message names it in posix form on every platform. On POSIX the
        // split changes nothing, so a backslash in a file name stays as it is.
        problems.push(new OverlayLinkError(rel.split(path.sep).join("/")).message);
        continue;
      }
    }
    if (fs.statSync(entry, { throwIfNoEntry: false })?.isDirectory() === true)
      walkTier(orgDir, entry, problems, visited);
  }
}

/** The problems of `entries`: an escaping entry is refused, and a directory is walked for escaping links beneath it. */
export function linkProblems(orgDir: string, entries: readonly string[]): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    const dir = path.join(orgDir, entry);
    try {
      refuseEscapingLink(orgDir, entry);
    } catch (error) {
      if (!(error instanceof OverlayLinkError)) throw error;
      problems.push(error.message);
      continue;
    }
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory())
      walkTier(orgDir, dir, problems, new Set());
  }
  return problems;
}
