// install-record-leftovers.ts — the leftovers of a removal that did not finish (spec 0315 delta-04 R25; security pass of
// PR #2280, S1-S4). A removal sets a placement aside under a `.crewrig-removing-<12 hex>` name and records that name in
// the install record before the rename (install-record-remove.ts, `noteAside`), so an aside is an ordinary recorded path
// placement and R25 holds for it unchanged: only a recorded placement is ever removed, digest-gated, and one that cannot
// be removed safely is named in one line.
//   - `removeRecordedAside` removes a recorded aside under that digest rule and never renames it, so an aside whose
//     removal keeps failing keeps its name run after run (S4). A link on its path or a changed digest is named, never
//     followed or deleted. An unreadable entry inside it is a failed removal, not a throw (S2).
//   - `unrecordedLeftovers` names every leftover the record does not list (S3) and touches none of them: no deletion,
//     no digest, no link followed. A directory it cannot read is skipped (S2).
// The directory restore that puts a changed placement back without replacing what stands there (S1) is in
// install-record-remove.ts. Neither function here throws: setup names a leftover in one line and the run goes on.

import fs from "node:fs";
import path from "node:path";

import { guardedPath, same } from "./install-record-remove.ts";
import { pathDigest } from "./tree-digest.ts";
import type { Removal } from "./install-record-remove.ts";
import type { Placement } from "./install-record.ts";
import { ASIDE_NAME } from "./install-record-shapes.ts";

/**
 * Remove the recorded aside `p` under HOME when, and only when, what stands at its path is what was set aside. `gone`
 * when nothing stands there, `unsafe` through a link, `changed` when the digest differs, `failed` when the digest or the
 * deletion throws (the aside stays where it is, under the same name). It never renames what it finds.
 */
export function removeRecordedAside(home: string, p: Placement & { kind: "path" }): Removal {
  try {
    const abs = guardedPath(home, p.path);
    if (abs === undefined) return "unsafe";
    const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (stat === undefined) return "gone";
    if (stat.isSymbolicLink()) return "unsafe";
    if (!same(pathDigest(abs), p)) return "changed";
    fs.rmSync(abs, { recursive: true, force: true });
    return "removed";
  } catch {
    return "failed";
  }
}

/**
 * The set-aside names in the HOME-relative directories `dirs` that the record does not list: `recorded` holds the paths
 * of its path placements. Each directory is read where no link or non-directory segment lies on its way; one that cannot
 * be read is skipped. Nothing is deleted, digested or followed here.
 */
export function unrecordedLeftovers(
  home: string,
  dirs: Iterable<string>,
  recorded: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const dir of new Set(dirs)) {
    const probe = guardedPath(home, path.posix.join(dir, "x"));
    if (probe === undefined) continue;
    let names: string[];
    try {
      names = fs.readdirSync(path.dirname(probe)).sort();
    } catch {
      continue;
    }
    for (const name of names.filter((n) => ASIDE_NAME.test(n))) {
      const rel = path.posix.join(dir, name);
      if (!recorded.has(rel)) out.push(rel);
    }
  }
  return out;
}
