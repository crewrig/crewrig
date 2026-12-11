---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 1.13.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Gives the entry point the author commands of work package WP15 (issue #2237, spec 0320). Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11.

Evidence. R1 fixes the list of commands the entry serves and refuses any other with code 2; R12 fixes what each command may write; R10 and R27 (delta-04) fix the archive content and its closure test; R13 fixes the surfaces. The package of spec 0320 adds the command family `author` (`format`, `check`, `evals`, `promote`) and the subcommand `usage price`, a generated format reference in the archive and the modules those commands load. Spec 0288 delta-03 R35 (b) says the entry's accepted list grows only through a sub-spec, and (d) that each new command is a public surface. This delta is the amendment of 0315 that 0320 announces: it states no behaviour of the commands, which 0320 owns.

Cumulative effect: R1, R10 and R12 are read with the additions below, by addition and not by an in-place edit, so that the parallel deltas of other packages (WP13, WP14) that also extend R1 do not conflict at rebase. This delta is expected to merge after delta-11 and delta-12 (the requirement numbers R48 onward and the version `1.13.0` are renumbered at rebase if they land otherwise). Every other requirement and scenario of the parent and of delta-01 to delta-10 is unchanged. The `small` tier covers only the implementation of this delta, which is carried by the pull requests of spec 0320 (its R19) and edits the rows of ADR-0022 and the matrix named below.

## ADDED

**R48 (the author commands are served by the entry).** R1 SHALL read as serving, in addition to `init`, `build`, `setup` and `update`, the command `author` with the subcommands `format`, `check`, `evals` and `promote`, and the command `usage` with the subcommand `price` (spec 0320 R1); the refusal of R1 for any other command, and its message listing the commands, are unchanged and the list SHALL name the new ones. R2 to R4 apply to them as 0320 R1 states: `--org-dir` at most once, the organization directory check of R4 first, the codes `0`, `1` and `2` of R3, and never a code from 10 to 14. A subcommand that an implementation pull request of 0320 has not yet shipped SHALL NOT be in the accepted list (0320 R19). The `usage` family is shared with WP14: the first of the two packages to merge adds its dispatch entry and the other reuses it.

**R49 (what the author commands write).** R12 SHALL read as admitting, besides `dist/` and the `.gitignore` for `build`, only these writes in the organization directory, and only by these commands: `author promote` the move of one component between `artifacts/community/` and `artifacts/org/` (0320 R15), `author evals` files beneath `dist/evals/` (0320 R13). `author format`, `author check` and `usage price` SHALL write nothing there; `usage price` MAY write the user-level price store that fork mode writes. `setup` and `update` are unchanged: they write nothing in the organization directory.

**R50 (archive content).** R10 SHALL read as also requiring the archive to contain the generated format reference at `dist/reference/organization-format.md` (0320 R4), the library skill `org-authoring` in both its source and its compiled forms (the `artifacts/library` entry and `dist/library` already shipped by delta-04 R27 cover them), and every module the commands of R48 load, listed in `scripts/lib/framework-release/manifest.txt` file by file or as the tree the closure enters. The archive-closure test of R10 SHALL run each subcommand of R48 from an archive built from the manifest alone and fail on any missing file. The archive SHALL still ship nothing beneath `artifacts/org/` or `artifacts/community/` (R18), and the assertion by name of R27 that no excluded role or lifecycle skill or agent is shipped SHALL still pass with the new skill.

**R51 (surfaces and documents).** The implementation pull requests of 0320 SHALL update in place, with one dated change-log line each, the rows of the *Public surfaces* table of `docs/adr/0022-distribution-model.md` for surface 2 (the commands `author` and `usage price` with their options, and the exit codes of R48) and surface 4 (`dist/evals/` as an output of `author evals`, and `artifacts/org/` and `artifacts/community/` as the subject of the checks and the promotion); SHALL add to the README of the template `templates/org-repo/` one short table of the author commands, each marked optional; and SHALL state in `docs/layers.md` how the two tiers are read by them. The matrix rows of 0320 R18 flip in the pull requests that cover them; the row `model-prices-org` flips citing R23 of delta-04 and 0320 R14, as R28 of delta-04 said.

**Scenario:** The entry serves an author subcommand and refuses a missing one

```text
Given an entry built from a release that ships `author format` and not yet `author promote`
When  the user runs `node crewrig author format`, then `node crewrig author promote skill s`
Then  the first exits 0, the second exits 2 with the message of R1 listing the commands that exist, and no code from 10 to 14 occurs.
```

**Scenario:** `author check` leaves the directory untouched

```text
Given a clone that is a git work tree whose `git status --porcelain` is empty
When  the user runs `node crewrig author check` and `node crewrig author format`
Then  the status is still empty, and `dist/` was not created.
```

**Scenario:** The archive holds what the author commands load

```text
Given an archive built from the manifest alone
When  the closure test runs `author format`, `author check`, `author evals --mock`, `author promote --dry-run` and `usage price --cross-check`
Then  each runs, and removing one listed module or the generated reference makes the test fail naming it.
```

**Scenario:** An author command in an organization directory with no component

```text
Given an organization directory whose tiers hold only `.gitkeep`
When  the user runs `node crewrig author check`
Then  the exit code is 0 and the message says the organization defines no component.
```

## MODIFIED

(none)

## REMOVED

(none)

Out of scope, for this delta: the behaviour of every author command, which spec 0320 owns; the other `usage` subcommands (WP14, issue #2236); organization hooks (WP11) and the CI scaffold.

Open questions: none. The ordering with delta-11 and delta-12 is a rebase matter, recorded above.
