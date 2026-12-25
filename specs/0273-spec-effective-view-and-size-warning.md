---
id: "0273"
slug: spec-effective-view-and-size-warning
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 1730
version: 3.0.0
---

# Spec effective view and spec size warning

## Intent

The effective-view part of this spec (a `task spec:view` command that printed a base spec and its deltas as one document, requirements 1 to 7) is retired: ADR-0029 retired delta-specs, so a spec is now one self-contained file, and the view and its workflow are deleted by issue #2321. What remains in force is the size warning: the spec linter warns, without failing, when a change creates a spec file above 40 KB or makes one above it larger, and `docs/spec-format.md` explains what to do then (requirements 8 to 11). It is work package WP4b of the epic #1724 (sections 3, 4 and 6).

## Requirements

Sizes are bytes as reported by `wc -c`.

1. **R1 — removed** (see #2321).
2. **R2 — removed** (see #2321).
3. **R3 — removed** (see #2321).
4. **R4 — removed** (see #2321).
5. **R5 — removed** (see #2321).
6. **R6 — removed** (see #2321).
7. **R7 — removed** (see #2321).
8. The spec linter (`scripts/lib/spec-linter.js`) SHALL emit a line beginning
   `[WARN]` for each spec or delta file it visits that is larger than 40960
   bytes and larger than its base copy, naming the file, its size and the size of
   the base copy in bytes. The base copy is read at the merge-base (spec 0009
   R15). A file with no base copy, a renamed one included, counts as new: its
   base size is 0. This holds in a full scan and in a path-scoped run (files
   passed as arguments). When there is no merge-base to read (no git work tree, a
   base branch that does not resolve, no common history), the linter SHALL emit
   no size warning and SHALL print one line saying that the size check did not
   run. A file outside the work tree is not part of the change and draws neither
   line. Neither line SHALL change the exit code or the error count.
9. An oversized file that the change leaves unchanged or makes smaller SHALL draw
   no warning, whatever its age: its size is accepted.
10. The warning text SHALL point to `docs/spec-format.md` → *Splitting an
    oversized spec*.
11. `docs/spec-format.md` SHALL have a section *Splitting an oversized spec*,
    stating that: the warning asks, when a change is specified, whether the added
    text states a behaviour of its own; if it does, that text is its own spec,
    linked from the parent by an Out of scope or Requirements line, and if it
    does not, the amendment goes ahead with nothing to justify; an amendment that
    resolves a `spec`-class finding always stays in place; a spec is not split
    for its size alone; a split keeps each moved requirement id as a tombstone
    that names its new home. The *Spec linter* section SHALL list the size
    warning.
12. The change SHALL include automated tests for requirements 8 to 10 (in the
    existing spec-linter and script test locations), the spec linter, the
    markdown-link check, the typecheck, the formatter and the test suite SHALL
    pass, and `docs/cli-matrix.md` SHALL be consulted per `AGENTS.md`.

## Scenarios

**Scenario:** A new oversized spec warns but passes

Given a change that adds a spec file of 40961 bytes that otherwise lints clean
When  `task spec:lint` runs, on the whole tree or on that file
Then  a `[WARN]` line names the file, its size and a base size of 0, and the exit code is 0

**Scenario:** An oversized spec grows

Given a spec file above 40960 bytes on the base branch
When  the change adds text to it and `task spec:lint` runs
Then  a `[WARN]` line names the file with both sizes, and the exit code is unchanged

**Scenario:** An oversized spec that the change does not enlarge

Given a spec file above 40960 bytes on the base branch, untouched or made smaller by the change
When  `task spec:lint` runs
Then  no size warning names it

**Scenario:** Exactly 40 KB

Given a new spec file of exactly 40960 bytes
When  `task spec:lint` runs
Then  no size warning is emitted

**Scenario:** No base to compare with

Given a spec file of 40961 bytes in a directory that is not a git work tree
When  `task spec:lint` runs
Then  no size warning is emitted, one line says that the size check did not run, and the exit code is 0

## Out of scope

- Splitting or shrinking any existing spec.
- Making the size warning a failure, or a configurable threshold.
- Slimming `docs/cli-matrix*` and the other work packages of epic #1724 (WP4a, WP4c and the rest).

## Open questions

- Decision (AUTO): the threshold is 40960 bytes, the epic's proposal, and a file of exactly 40960 bytes does not warn. Issue #2369 kept the figure and made the warning compare with the base copy.
