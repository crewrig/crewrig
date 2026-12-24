---
id: "0064"
slug: sync-upstream-deletion
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 474
version: 2.0.0
---

# sync-from-upstream.sh strict-directory deletion

## Intent

When the sync script mirrors a strict directory from upstream, files that were
deleted in upstream but still exist in the adopter's working tree are silently
left behind as orphans. Adopters discover the gap only by manual inspection or
when a later sync or build fails unexpectedly. The script should leave the
working tree identical to the upstream state for every strict directory it
processes, including removing files that upstream has deleted, and it should
never destroy content that exists nowhere else without saying so.

## Requirements

**R1.** For each strict directory entry processed during the sync, after all
upstream files have been restored from `FETCH_HEAD`, the script SHALL enumerate
every file tracked under that directory in the adopter's working tree.

**R2.** For each such tracked file that does NOT resolve to an object at
`FETCH_HEAD` AND is not covered by an excluded child pathspec of that entry,
the script SHALL delete the file from the working tree, except where R8, R10,
R11 or R13 states another outcome.

**R3.** For each file deleted under R2, the script SHALL emit
`Removed (upstream-deleted): <path>` to stdout, consistent with the existing
output convention.

**R4.** Excluded child paths nested under a strict directory SHALL NOT be
deleted by the R2 mechanism; they are org-owned and their presence in the
working tree is intentional.

**R5.** The dirty-detection phase SHALL NOT abort the sync on the sole basis
that a strict directory contains locally tracked files absent from `FETCH_HEAD`.
It aborts on such a file only when R8 or R11 says so.

**R6.** The sync script's regression-test suite SHALL be extended with at least
one test case covering R2–R3 (orphan deleted from a strict directory) and at
least one test case covering R4 (excluded child preserved despite being absent
from upstream).

**R7.** For R8 to R13, an *orphan* is a file that R1 enumerates and R2 selects,
that is present in the working tree and that is not a preserved organization
output (spec 0204). Its content is the content of the working-tree file. An
orphan is:

- *behind* when its content equals a version that `FETCH_HEAD` history holds at
  that path;
- *edited* when that history holds the path and no version equals the content,
  whether the change is uncommitted, staged or committed;
- *never shipped* when that history does not hold the path. It is then
  *committed* when its content equals the version of the adopter's `HEAD` at
  that path, and *uncommitted* otherwise.

A file absent from the working tree is not an orphan, so that a second sync
after an uncommitted one does not abort.

**R8.** An edited orphan SHALL abort the sync before any write when a `strict`
entry governs it. The message SHALL name each such file, say that upstream
removed it, and state how to keep the edit and how to accept the removal. Under
a `regenerable` entry the file SHALL be deleted and the output SHALL be
`Removed (upstream-deleted, held a local edit): <path>` in place of the line of
R3.

**R9.** The sync SHALL classify every orphan before its first write, and SHALL
report each file at most once even when two nested entries govern it.

**R10.** Under both policies, an uncommitted never-shipped orphan SHALL be kept,
SHALL NOT abort the sync, and SHALL be reported on stdout with a line that
starts with `Preserved (not in upstream, uncommitted` and ends with its path. A
committed one is deleted under R2. When the clone is shallow, its history may
not hold a path upstream did ship: such a path counts as never shipped, so an
uncommitted edit is kept and reported, never deleted.

**R11.** A *collision* is a local path, tracked or not, that occupies the place
of an upstream member with the other type. Excluded paths are never collisions.

- *A local file where upstream has a directory.* When the file is edited, or
  uncommitted and never shipped (an untracked file included), a `strict` entry
  SHALL abort the sync before any write, and a `regenerable` entry SHALL replace
  the file and report `Replaced (path taken upstream, held a local edit):
  <path>`. In every other case the restore replaces the file.
- *A local directory where upstream has a file.* A `strict` entry SHALL abort
  the sync before any write, even when every file in the directory is only
  behind: this is a known limit. A `regenerable` entry SHALL replace the
  directory and report with the same `Replaced` line each file in it that is
  edited, or uncommitted and never shipped. When another manifest entry lies at
  or under that directory, the rule of a `strict` entry applies instead.

The abort message SHALL name each path, say that upstream needs its place, and
state a remedy after which the sync succeeds. A collision SHALL NOT also be
reported by R8 or in the list of locally modified files.

**R12.** When the listing of the upstream files of a directory entry fails or is
empty, the sync SHALL stop with an error and a non-zero status before any write.

**R13.** When an orphan and an upstream file are the same file on disk, because
their paths differ only by case on a case-insensitive file system, the sync
SHALL NOT delete it, and the rules of the upstream file SHALL apply.

## Scenarios

**Scenario:** Orphaned file removed from strict directory

Given a strict directory manifest entry (e.g. `scripts`) that contains a file
in the adopter's working tree (`scripts/old-file.sh`)
When the upstream state at `FETCH_HEAD` no longer contains `scripts/old-file.sh`
Then the file is deleted from the working tree, `Removed (upstream-deleted):
scripts/old-file.sh` is printed to stdout, and the sync exits 0.

---

**Scenario:** Excluded child preserved

Given a strict directory entry with an excluded child (e.g. `specs` with
`specs/org` excluded)
When the adopter's working tree contains a file under `specs/org/` that does
not exist in `FETCH_HEAD`
Then the file is NOT deleted, no `Removed` line is printed for it, and the
sync exits 0.

---

**Scenario:** No orphaned files — behavior unchanged

Given a strict directory entry where every locally tracked file still exists
in `FETCH_HEAD`
When the sync runs
Then no `Removed` line is printed and the working tree is identical to the
outcome of the existing implementation.

---

**Scenario:** Dirty-detection does not abort on upstream-deleted file

Given a strict directory entry that contains a locally tracked file absent
from `FETCH_HEAD`
When the sync runs
Then the dirty-detection phase does NOT abort the sync; the apply phase deletes
the file and exits 0.

---

**Scenario:** Edited file removed upstream, strict directory

Given a strict directory entry that contains a tracked file upstream shipped and
later removed
And the adopter edited that file, committed or not
When the sync runs
Then it exits 1 before any write, names the file as removed upstream, and the
edit is intact.

---

**Scenario:** Edited file removed upstream, regenerable directory

Given the same file under a `regenerable` directory entry
When the sync runs
Then the file is deleted, `Removed (upstream-deleted, held a local edit): <path>`
is printed, and the sync exits 0.

---

**Scenario:** Uncommitted file upstream never shipped

Given a directory entry that contains a staged file upstream never shipped, or a
committed one with an uncommitted change
When the sync runs
Then the file is kept, a `Preserved` line names it, and the sync exits 0.

---

**Scenario:** Upstream needs the place of an uncommitted file

Given an untracked file `scripts/a` under a strict entry `scripts`
And upstream ships `scripts/a/n.sh`
When the sync runs
Then it exits 1 before any write and names `scripts/a`.

---

**Scenario:** Run from a subdirectory

Given a clean adopter and a shell in a subdirectory of the repository
When the sync runs
Then it exits non-zero with an error, and no file is deleted.

## Out of scope

- Adopt-on-edit directory cleanup: the `reconcile_dir` function's handling of
  files present locally but absent from upstream is intentional (org-owned
  files are never overwritten or deleted under adopt-on-edit policy) and is not
  changed by this spec.
- Strict blob manifest entries that are absent from `FETCH_HEAD` at the manifest
  level: the existing "Warning: skipping manifest entry absent from upstream"
  behavior is unchanged.
- Untracked files (not in the git index) under strict directories: only
  index-tracked files are considered by R1. R11 is the one exception.

## Open questions

*None.*
