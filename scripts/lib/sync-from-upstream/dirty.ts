// dirty.ts — the strict-policy refusals of the sync (spec 0253 R19-R21; shell lines "Dirty-core
// detection" through the nine-line refusal, specs 0059, 0129; spec 0064 R8, R11). Every block
// reads the OrphanPlan made before this check: nothing is listed or classified here again.

import { resolvesAtFetchHead, strictBlobIsDirty } from "./blobs.ts";
import { excludedChildrenOf, isUnderExcluded } from "./manifest.ts";
import { heldEdit, type OrphanPlan } from "./orphans.ts";
import { type Ctx, SyncExit } from "./types.ts";

/** Every locally modified file governed by a strict entry, in manifest order, first occurrence only. */
export function collectDirty(ctx: Ctx, plan: OrphanPlan): string[] {
  const dirty: string[] = [];
  for (const entry of ctx.entries) {
    if (entry.policy !== "strict") continue;
    const members = plan.members.get(entry.path);
    if (members !== undefined) {
      // Report the MEMBERS, never the directory entry (spec 0129 R1/R2); no early break (R3).
      // A collision has its own block and is never listed here (spec 0064 R11).
      const excluded = excludedChildrenOf(ctx.entries, entry.path);
      for (const member of members) {
        if (isUnderExcluded(excluded, member) || plan.collided.has(member)) continue;
        if (strictBlobIsDirty(ctx, member)) dirty.push(member);
      }
    } else if (resolvesAtFetchHead(entry.path) && strictBlobIsDirty(ctx, entry.path)) {
      // A phantom entry cannot be dirty; the apply loop owns its single warning.
      dirty.push(entry.path);
    }
  }
  return [...new Set(dirty)];
}

function modifiedBlock(dirty: readonly string[]): string[] {
  if (dirty.length === 0) return [];
  return [
    "Error: the following core-layer paths have local modifications:",
    ...dirty.map((path) => `  ${path}`),
    "Revert these changes before running sync, or promote them to overlay overrides.",
    "",
    "Restore ONLY the files listed above, one path at a time:",
    "  git checkout <your-ref> -- <path listed above>",
    "Never restore the containing directory. A directory-level checkout also",
    "reverts every file upstream added or changed in it, silently.",
  ];
}

function removedBlock(plan: OrphanPlan): string[] {
  const edited = plan.orphans
    .filter((orphan) => orphan.policy === "strict" && orphan.verdict === "edited")
    .map((orphan) => `  ${orphan.path}`);
  if (edited.length === 0) return [];
  return [
    "Error: the following core-layer files were removed upstream but hold local edits:",
    ...edited,
    "Nothing was changed. The sync would delete them, and upstream has no version left to restore.",
    "",
    "For each file listed above, one path at a time:",
    "  1. To keep your edit, copy the file outside the core-layer paths first.",
    "  2. Accept the removal: git rm -f -- <path listed above>",
    "Then run the sync again.",
  ];
}

function fileBlock(plan: OrphanPlan): string[] {
  const held = plan.fileCollisions
    .filter((file) => file.policy === "strict" && heldEdit(file.verdict))
    .map((file) => `  ${file.path}`);
  if (held.length === 0) return [];
  return [
    "Error: upstream now ships a directory where the following local files are:",
    ...held,
    "Nothing was changed. The sync would destroy them to make room.",
    "",
    "For each file listed above, move it outside the core-layer paths, or delete it.",
    "Then run the sync again.",
  ];
}

function dirBlock(plan: OrphanPlan): string[] {
  const dirs = plan.dirCollisions
    .filter((dir) => dir.policy === "strict")
    .map((dir) => `  ${dir.path}/`);
  if (dirs.length === 0) return [];
  return [
    "Error: upstream now ships a file where the following local directories are:",
    ...dirs,
    "Nothing was changed. The sync would destroy them to make room.",
    "",
    "For each directory listed above, move what you want to keep outside the core-layer paths,",
    "then delete the directory (git rm -r -f -- <path>, then rm -r for what git does not track).",
    "Commit the removal, then run the sync again.",
  ];
}

/** Refuse the sync (exit 1) before any write: the blocks that apply, each after a blank line. */
export function refuseIfDirty(ctx: Ctx, plan: OrphanPlan): void {
  const blocks = [
    modifiedBlock(collectDirty(ctx, plan)),
    removedBlock(plan),
    fileBlock(plan),
    dirBlock(plan),
  ].filter((block) => block.length > 0);
  if (blocks.length === 0) return;
  blocks.forEach((block, index) => {
    if (index > 0) ctx.err("");
    for (const line of block) ctx.err(line);
  });
  throw new SyncExit(1);
}
