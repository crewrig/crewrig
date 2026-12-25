---
id: "0003"
slug: spec-pr-workflow
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 170
version: 2.1.0
---

# Spec-PR workflow and branching convention

## Intent

Contributors gain a dedicated branching and pull-request convention that
lets a specification be qualified and merged on its own, independently of
any implementation, so the SPECS stage of the ADR-0010 lifecycle produces
an auditable artifact on `main` before the PLAN and DEV stages start.

## Requirements

1. Every non-trivial ticket SHALL be qualified by a dedicated **spec-PR**
   whose head branch is named `spec/<NNNN>-<slug>` where `<NNNN>-<slug>`
   matches the spec file's frontmatter `id` and `slug`.
2. The spec-PR head branch SHALL contain exactly one new file under
   `/specs/` (a new spec per `docs/spec-format.md`) and SHALL NOT contain
   any other change. A spec-PR SHALL NOT add a delta-spec (requirement 14).
3. The spec-PR SHALL be merged to `main` before any implementation branch
   for the same ticket is cut.
4. The implementation branch SHALL be cut from `main` after the spec-PR
   merges and SHALL be named with the prefix matching the work type
   (`feat/<NNNN>-<slug>`, `fix/...`, `docs/...`, `refactor/...`).
5. The spec-PR and the implementation-PR SHALL remain independent: the
   implementation-PR MUST NOT auto-close the spec-PR, and the spec-PR
   MUST close on its own merge via its own `Closes #<related-issue>`
   directive when appropriate, preserving an auditable history.
6. When the retroactive REVIEW loop produces one or more `spec`-class
   findings (per ADR-0010 → *Routing matrix*), each finding SHALL be
   resolved by an in-place amendment of the spec inside the
   implementation-PR under review (requirement 11). No separate spec-PR
   SHALL be opened for it.
7. AGENTS.md SHALL declare the spec-PR workflow in a dedicated section
   and SHALL amend the *Branching Strategy* section to reference it.
8. `/specs/README.md` SHALL include a contributor-facing pointer to the
   two-PR flow.
9. A helper script or `Taskfile.yml` target MAY be provided to cut a
   `spec/<NNNN>-<slug>` branch and scaffold the spec-PR body from
   `_template.md`; if provided it SHALL be optional, not gating.
10. Worktree isolation per AGENTS.md → *Worktree Isolation* SHALL apply
    to both the spec-branch and the implementation-branch.
11. A change to the contract of a merged spec SHALL amend that spec in
    place, in the pull request that carries the change: the requirements,
    scenarios and out-of-scope items are edited directly, the `version` is
    bumped per SemVer, and the amendment is traced in the ticket's logbook
    issue (`docs/spec-format.md` → *Amending a spec*). The spec records what
    is true now; the git history and the logbook record why.
12. Requirement ids SHALL never be reused or renumbered. A removed
    requirement SHALL stay in its spec as a tombstone line, in the
    numbering style of that spec, that names the issue which removed it,
    so that every reference to the id keeps resolving.
13. An amendment that changes a shared contract (ADR-0024 criteria) SHALL
    pass the shared-contract gate before the REVIEW pass that reads it.
    In FULL, INTERMEDIATE and MINIMAL the gate is a `user-validate`
    artifact gate on the spec diff; in AUTO the merge-authorisation request
    names the amended spec and its requirement ids. The author declares
    the contract change in the trace, and the reviewer MAY challenge the
    declaration with a `class: spec` finding. An amendment that changes no
    shared contract is covered by the PR review.
14. No pull request SHALL add a delta-spec file (`<NNNN>-<slug>.delta-<NN>.md`).
    The spec linter rejects a delta-spec absent from the base branch
    (spec 0009 R11).
15. Legacy delta-spec files merged before ADR-0029 SHALL stay readable by
    the tooling until they are folded into their base spec. An amendment
    to a spec that still has legacy delta-spec files SHALL fold them into
    the base first, in the same pull request (fold-on-touch, spec 0009 R14).
16. In a spec written before ADR-0029, an instruction to change a spec
    through a delta or a delta-spec SHALL be read as an in-place amendment
    of that spec under requirements 11 to 13.

## Scenarios

### Happy path — single qualification cycle

Given a non-trivial ticket #N with no pre-existing spec
When the orchestrator runs the `spec-author` skill at step 0
Then the skill writes `specs/<NNNN>-<slug>.md` on a new branch
  `spec/<NNNN>-<slug>` cut from `main`
And a spec-PR is opened from that branch to `main`
And the spec-PR review is APPROVE with zero findings of any class
And the spec-PR is merged to `main`
And only then is the implementation branch `feat/<NNNN>-<slug>` cut
  from `main` to carry the code change.

### Happy path — `spec`-class loop iteration

Given a merged spec `<NNNN>-<slug>` on `main`
And a REVIEW pass on the implementation-PR surfaces a `spec`-class
  finding (per ADR-0010 → *Routing matrix*)
When the spec is amended in place on the implementation branch: its
  requirements are edited, its `version` is bumped, and the trace is
  posted on the logbook issue
Then the amendment is committed to the implementation branch
And no delta-spec file, delta-spec branch or separate spec-PR is created
And the next REVIEW pass reads the amended spec with the implementation
  in the same pull request.

### Failure path — implementation branch cut prematurely

Given a non-trivial ticket #N whose spec-PR is open but not yet merged
When an agent attempts to open `feat/<NNNN>-<slug>` against `main`
Then the workflow detects the ordering violation
And the implementation-PR is rejected with a `class: tech` finding
  citing AGENTS.md → *Spec-PR workflow*
And the agent SHALL not retry until the spec-PR is merged on `main`.

### Failure path — a pull request adds a delta-spec

Given a pull request that adds `specs/<NNNN>-<slug>.delta-<NN>.md`, a
  file absent from `main`
When the spec linter runs in CI
Then the run exits non-zero with a finding naming the delta-spec file
  (spec 0009 R11)
And the author amends the base spec in place instead, with the version
  bump of requirement 11.

## Out of scope

- The `spec-author` skill itself — already implemented in issue #168.
- The build/install integration for the spec-author skill across CLIs
  — tracked in issue #174.
- The retroactive routing engine that detects `spec`-class findings and
  re-invokes the skill — tracked in issue #172.
- The plan format and plan-review protocol — tracked in issue #169.
- The spec linter — tracked in issue #178.
- Enforcement at the GitHub branch-protection layer (e.g., blocking a
  `feat/<NNNN>-<slug>` PR via required-status-check). This spec defines
  the convention; protocol-level enforcement may come later as a
  separate ticket once the convention has run in practice.
- Multi-spec PRs (one PR carrying two unrelated specs). Each spec-PR
  carries exactly one new spec.
- Folding the 204 legacy delta-spec files into their base specs. That is a
  follow-up ticket, batched per spec family; requirement 15 keeps the
  legacy files readable until then.

## Open questions

(none — all interview questions were resolved at SPECS time.)
