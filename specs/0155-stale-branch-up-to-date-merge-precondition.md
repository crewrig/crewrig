---
id: "0155"
slug: stale-branch-up-to-date-merge-precondition
status: approved
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 934
version: 2.0.1
---

# Stale Branch Up-to-Date Merge Precondition Protocol

## Intent

Eliminate post-merge contract drift and broken `main` builds by mandating that every feature branch be updated onto the current tip of its base branch and verified clean before merging. On a queue-protected base the merge queue tests the merge result itself, so there the precondition is the queue precondition and a rebase is not required merely because the base advanced (ADR-0030, decision 6).

## Requirements

1. **Up-to-date merge precondition.** `AGENTS.md` → `## Branching Strategy`, `docs/post-merge-flow.md` and `docs/agent-team-protocol/worktree-isolation.md` (whose pre-push rebase rule follows the same scoping) SHALL state that, for a merge into a base that is **not queue-protected** (a base absent from `ci/queue-protected-bases.txt`, `release/**` included), an agent MUST verify a feature branch is up to date with its own base branch (0 commits behind `origin/<base>`: on `release/**`, the release branch, never a merge of `main` into it; `git fetch origin <base>`, `git rebase origin/<base>` or `gh pr update-branch`) before executing `gh pr merge`. On a **queue-protected base** (today `main`) that precondition SHALL NOT apply; the same documents SHALL state the merge-queue precondition instead: the pull request is ready, `ci-result` is green on its ready head, and it has no merge conflict. The agent enqueues the pull request, and SHALL NOT rebase merely because the base advanced. The procedure lives in `docs/merge-queue.md`, which the documents link to.
2. **Re-validation after update.** Where the branch update is required (a non-queue base, or on a queue-protected base after a merge conflict or an ejection from the queue), and the base has advanced since the feature branch's base commit, the agent SHALL update the branch, re-run test suites (`scripts/tests/test-*.sh` and linters), and confirm all checks pass on the updated state prior to merging or enqueuing.
3. **AGENTS.md budget constraint.** Updating `AGENTS.md` summary clauses SHALL maintain file size strictly under 22,000 bytes. The live size limit is the one enforced by the size checker (`scripts/check-agents-size.ts`); this figure is the original budget, not a second limit.

## Scenarios

### Scenario 1: Feature branch is up-to-date at merge time

- **GIVEN** a feature branch, targeting a base that is not queue-protected, whose base commit equals that base's current tip
- **WHEN** the agent prepares to execute `gh pr merge`
- **THEN** the precondition check passes and the merge proceeds without requiring a rebase.

### Scenario 2: The base has advanced during feature branch execution (non-queue base)

- **GIVEN** a feature branch, targeting a base that is not queue-protected, created before new commits landed on that base
- **WHEN** the agent prepares to execute `gh pr merge`
- **THEN** the agent fetches the base, rebases the branch onto the updated base, executes test suites on the rebased tree, and proceeds to merge only after all checks pass.

### Scenario 3: `main` has advanced and the base is queue-protected

- **GIVEN** a ready feature branch targeting a queue-protected base (`main`), with `ci-result` green on its ready head and no merge conflict, created before new commits landed on that base
- **WHEN** the agent prepares to merge it
- **THEN** the agent does not rebase or update the branch, and enqueues it for the merge queue; it updates the branch only if a merge conflict is reported or after an ejection from the queue.

### Scenario 4: Pull request into a release branch

- **GIVEN** a feature branch targeting `release/**` (not queue-protected)
- **WHEN** `main` has advanced but the release branch has not
- **THEN** no update is required and the merge proceeds.
- **WHEN** the release branch has advanced since the feature branch's base commit
- **THEN** the agent updates the branch onto the release branch (never merging `main` into it), re-runs the test suites, and proceeds to merge only after all checks pass.

## Out of scope

- Modifying remote GitHub repository rulesets or requiring GitHub admin API write permissions.

## Open questions

- None.
