---
id: "0273"
slug: spec-effective-view-and-size-warning
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 1730
version: 2.0.0
---

# Spec effective view and spec size warning

## Intent

The effective-view part of this spec (a `task spec:view` command that printed a base spec and its deltas as one document, requirements 1 to 7) is retired: ADR-0029 retired delta-specs, so a spec is now one self-contained file, and the view and its workflow are deleted by issue #2321. What remains in force is the size warning: the spec linter warns, without failing, when a spec file exceeds 40 KB, and `docs/spec-format.md` explains how to split an oversized spec (requirements 8 to 11). It is work package WP4b of the epic #1724 (sections 3, 4 and 6).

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
   `[WARN]` for each spec or delta file it visits larger than 40960 bytes,
   naming the file and its size in bytes. This holds in every linter mode: full
   scan, path-scoped run (files passed as arguments) and base-branch checks. The warning SHALL NOT change the exit
   code or the error count: a run that passes without it still passes with it.
9. The warning SHALL apply to every visited file regardless of age, including the
   existing `specs/0263-setup-service-tests-typescript.md` and
   `specs/0265-build-checks-tests-typescript.md`, and SHALL NOT fail the run
   for them. This spec SHALL NOT edit, split or exempt those two files.
10. The warning text SHALL point to `docs/spec-format.md` → *Splitting an
    oversized spec*.
11. `docs/spec-format.md` SHALL gain a section *Splitting an oversized spec*,
    stating that: a spec above 40 KB is split into sub-specs, each its own spec
    with its own id and ticket, linked from the parent by an Out of scope or
    Requirements line; a delta is not a way to split, because a delta amends a
    spec and adds to its size, and deltas of a split spec still follow the
    cumulative rule. The *Spec linter* section SHALL list the size warning.
12. The change SHALL include automated tests for requirements 8 to 10 (in the
    existing spec-linter and script test locations), the spec linter, the
    markdown-link check, the typecheck, the formatter and the test suite SHALL
    pass, and `docs/cli-matrix.md` SHALL be consulted per `AGENTS.md`.

## Scenarios

**Scenario:** Oversized spec warns but passes

Given a spec file of 40961 bytes that otherwise lints clean
When  `task spec:lint` runs
Then  a `[WARN]` line names the file and its size, and the exit code is 0

**Scenario:** Existing oversized specs do not fail

Given specs 0263 and 0265 on the branch
When  `task spec:lint` runs
Then  each is named in a `[WARN]` line and the exit code is unchanged

**Scenario:** Path-scoped run warns

Given a spec file of 40961 bytes passed as an argument to the linter
When  `task spec:lint -- <file>` runs
Then  the `[WARN]` line is emitted and the exit code is 0

**Scenario:** Exactly 40 KB

Given a spec file of exactly 40960 bytes
When  `task spec:lint` runs
Then  no size warning is emitted

## Out of scope

- Splitting, shrinking or exempting specs 0263 and 0265, or any other existing spec.
- Making the size warning a failure, or a configurable threshold.
- Slimming `docs/cli-matrix*` and the other work packages of epic #1724 (WP4a, WP4c and the rest).

## Open questions

- Decision (AUTO): the threshold is 40960 bytes, the epic's proposal, and a file of exactly 40960 bytes does not warn.
