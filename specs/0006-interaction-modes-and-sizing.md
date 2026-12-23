---
id: "0006"
slug: interaction-modes-and-sizing
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 173
version: 4.0.0
---

# Interaction modes and complexity-based team sizing

## Intent

Contributors gain operational behavioral contracts for the four
interaction modes (FULL / INTERMEDIATE / MINIMAL / AUTO) and a
complexity-based team-sizing rule so the orchestrator can deterministically
pick the right user-gating profile and the right team composition from
each spec's frontmatter, independently and without re-deriving them at
ticket pickup.

## Requirements

1. The `interaction-mode` and `complexity` axes SHALL be treated as
   **independent**: every spec MAY declare any combination of mode and
   tier; the orchestrator SHALL NOT reject a spec on the basis of an
   unusual combination (e.g. `trivial` + `FULL` or `large` + `AUTO`).
2. `AGENTS.md` *Interaction modes* section SHALL be expanded to carry
   the behavioral contract for every (mode × stage) cell, naming
   precisely which actions trigger a user gate.
3. A **user gate** SHALL be defined narrowly as either (a) a call to
   `AskUserQuestion` or its CLI equivalent, or (b) the merge-
   authorization request that AGENTS.md → *Branching Strategy*
   mandates JUST BEFORE every merge. All other agent outputs
   (informational messages, logbook comments, idle notifications) are
   **not** user gates and SHALL NOT block agent execution.
4. `docs/agent-team-protocol/templates.md` SHALL carry the section "Team
   sizing by complexity" defining, for each tier, who does the work. At
   every tier a cold `pr-reviewer` SHALL review the pull request, and the
   orchestrator SHALL write specs, documentation and CI definitions with
   the matching skill:
   - **trivial** — the orchestrator may write everything inline; on a
     tracked issue the user sets or confirms this tier.
   - **small** — `developer` for code + `pr-logbook` + `pr-reviewer`; no
     `architect` (the spec is its own architectural input) and no
     `tester` unless the change carries a test surface.
   - **standard** — existing Templates 1 / 2 / 3 per `AGENTS.md` →
     *Standard Team Templates*; no change to those templates.
   - **large** — `architect`-led decomposition into one or more
     sub-specs before any `developer` spawn; each sub-spec is a
     separate ticket with its own SPECS-stage entry.
5. The orchestrator SHALL read the `complexity` and `interaction-mode`
   fields from the spec's frontmatter once at ticket pickup and SHALL
   NOT re-evaluate them mid-lifecycle; per ADR-0010, the mode is
   immutable once SPECS merges, and the tier can only change via an
   in-place amendment routed by the retroactive review loop (#172).
6. `community-config/skills/pr-reviewer/SKILL.md` SHALL be amended with
   an explicit obligation: when acting as **spec-reviewer**, the role
   MUST challenge a complexity tier that appears under-stated relative
   to the spec's blast radius, by emitting a `class: spec` finding
   citing the *Team sizing by complexity* section. The skill version
   SHALL be bumped PATCH per AGENTS.md → *Version Bump Convention*.
7. The `AGENTS.md` *Standard Team Templates* section SHALL gain a
   one-line cross-reference to *Team sizing by complexity*, but SHALL
   NOT duplicate the tier-to-composition table.
8. The DEV stage SHALL include an audit pass: doc-writer SHALL verify
   that the `complexity` fields already declared in the merged specs
   `0001` through `0005` are coherent with the new sizing rule. Any
   discordance SHALL be documented as a comment on this ticket's
   logbook (issue #173) WITHOUT editing the merged specs in this ticket
   (a correction is an in-place amendment, R9; ADR-0029).
9. A retroactive correction of a mis-tagged tier SHALL go through an
   in-place amendment, in the implementation pull request that carries
   it, per the spec-class routing path; it is NOT in scope
   for this ticket, only the audit and its journal are.
10. The REVIEW-stage user-gate contract SHALL be: in FULL mode the
    orchestrator SHALL fire a bounded AskUserQuestion to triage the
    non-blocking findings of a REVIEW pass (per spec 0005 R10, FULL
    branch), in addition to the per-iteration non-blocking notification;
    in INTERMEDIATE, MINIMAL, and AUTO modes the REVIEW loop SHALL fire
    no user gate. The AGENTS.md (mode x stage) matrix SHALL reflect this
    contract in its REVIEW row, and the bounded FULL triage
    AskUserQuestion SHALL be the sole exception to the prior "REVIEW
    fires no AskUserQuestion" reading of the FULL cell.

## Scenarios

### Happy path — orchestrator picks the right team from the spec

Given a non-trivial ticket whose spec declares `complexity: small` and
  `interaction-mode: INTERMEDIATE`
When the orchestrator picks up the ticket at DEV time
Then the orchestrator SHALL spawn `developer` + `pr-logbook` +
  `pr-reviewer` (small-tier composition per *Team sizing by
  complexity*)
And the orchestrator SHALL call `AskUserQuestion` to validate the PLAN
  before DEV starts and SHALL request user authorization before any
  merge (INTERMEDIATE-mode gates per *Interaction modes*)
And no other output (informational logbook comments, idle
  notifications) SHALL block agent execution.

### Happy path — unusual but legitimate mode/tier combination accepted

Given a spec declaring `complexity: trivial` and `interaction-mode: FULL`
When the orchestrator picks up the ticket
Then the orchestrator SHALL accept the combination (R1)
And SHALL handle the work inline, and SHALL spawn a cold `pr-reviewer`
  on its pull request
And SHALL still call `AskUserQuestion` at the FULL-mode gates that
  apply to inline work (intent confirmation before edit; merge
  authorization).

### Failure path — under-stated tier caught on an amendment

Given an implementation pull request amends a merged spec whose
  `complexity` is `trivial` and whose amended `## Requirements` list
  12 distinct file paths
When the spec-reviewer (the REVIEW pass of the implementation pull
  request, under the spec-review obligation of the `pr-reviewer` skill)
  reads the amended spec
Then the spec-reviewer SHALL post a `## Verdict: REQUEST CHANGES`
  with at least one finding tagged `class: spec` citing
  *Team sizing by complexity*
And the implementation pull request SHALL NOT be merged until the tier
  is corrected by an amendment to a level coherent with the declared
  blast radius (`small` or `standard`)
And the iteration counter on the implementation pull request SHALL be
  incremented per spec 0005 R7.

## Out of scope

- The `spec-author` skill activation logic that picks the interaction
  mode and the complexity tier at SPECS time — already shipped in
  issue #168. This spec consumes those fields; it does not author
  them.
- The retroactive routing engine that processes `class: spec` findings
  and re-spawns `spec-author` in amend mode — already shipped in
  issue #172. This spec emits the finding shape; it does not route.
- The plan format and plan-review protocol — already shipped in issue
  #169. The PLAN-stage tier challenge (post-SPECS) is implicitly
  covered by the existing plan-reviewer cold-spawn pattern; no new
  rule needed.
- Editing merged specs `0001` through `0005` to correct any
  discordant tier. This ticket does not edit them; corrections go
  through an in-place amendment in their own tickets if and when needed.
- A mechanical linter that enforces the (mode × stage) gate contract
  — tracked under the spec-linter follow-up #178 if the contract
  proves to need enforcement after the first ten real REVIEW cycles
  in mixed modes.
- Multi-CLI distribution of new skill or agent sources. This spec
  ships no new component; only one PATCH-bump on
  `community-config/skills/pr-reviewer/SKILL.md`.

## Open questions

(none — all interview questions were resolved at SPECS time.)
