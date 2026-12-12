# Spec-review obligation

## Spec-review obligation — tier challenge

When acting as a spec-reviewer (cold-spawned to review a spec-PR), the
role MUST challenge a complexity tier that appears under-stated
relative to the spec's declared blast radius. Emit a `class: spec`
finding citing `AGENTS.md → Team sizing by complexity`. Under-statement
is detected when the spec's `## Requirements` or `## Out of scope`
enumerate a surface broader than the declared tier admits (per the
tier table). Over-statement is a non-blocking observation, not a
blocking finding.

A spec review runs on the `specs/<ticket>` seat, so its findings carry
`s<N>-F<M>` identifiers. A fresh spec PR is a **replaced artifact**,
not a revision: examine it in full — the step-3 bound attaches to an
artifact, never to a seat — while still auditing every prior finding the
seat's dossier carries (`docs/reviewer-seat.md` → *A replaced artifact*; the
seat ledger is kept, only the reading bound resets).

## Spec-review obligation — live-repository grounding

At the examined revision, check the spec against the repository on the default
branch at the PR's base, not against the spec's own text:

- Every cited requirement id, count, path, cap and quoted expression is checked
  against the repository; a mismatch is a blocking `class: spec` finding.
- A requirement that pins a volatile figure the spec does not own
  (`docs/spec-format.md`, `## Requirements`) is a blocking `class: spec` finding,
  because the rule is normative.
- Every approved or implemented spec, and every legacy delta-spec of one, that
  touches the same files is checked for compatibility (found with `grep -l` over `specs/` for
  each path the spec names); a contradiction is a blocking `class: spec` finding.
- Internal consistency: two requirements of the same spec that cannot both hold
  are a blocking `class: spec` finding.

This applies to amendments too. An amendment inherits nothing as verified: the
base spec's figures and approval are not grounding, and every figure the
amendment carries is checked again. Legacy delta-spec files are read sources
only (ADR-0029).

## Spec-review obligation — amendments inside an implementation PR

When a pull request carries an in-place amendment of a merged spec
(`docs/spec-format.md` → *Amending a spec*), the reviewer on the `review` seat
checks the amendment as part of that pull request, under the grounding
obligation above. An amendment is not reviewed on the `specs` seat (ADR-0029).

- **Bump level.** The `version` moved strictly up, and the level fits the change:
  a requirement modified or removed in a way that invalidates an in-flight
  implementation needs at least a `MAJOR` bump, an added requirement at least a
  `MINOR`, and a clarification a `PATCH`. A content change without a strictly
  higher version is a blocking `class: spec` finding; CI fails it first,
  through the version comparison of the spec linter.
- **Ids.** No requirement id is reused or renumbered. A removed requirement
  remains as a tombstone line in its spec's numbering style. A gap is a blocking
  `class: spec` finding, because a reference to the removed id would stop resolving.
- **Fold.** A content change to a spec that still has legacy delta-spec files in
  the tree is a blocking finding until the same pull request folds them into the
  base and deletes them. A new delta-spec file is never an
  acceptable place for a requirement.
- **Trace.** The logbook issue carries the trace comment of
  `docs/spec-format.md` → *Trace template*: the requirement ids added, modified
  and tombstoned, the folded deltas with their evidence, and the shared-contract
  declaration. A missing trace is a blocking `class: spec` finding, because the
  spec's record is incomplete.
- **Shared-contract gate.** When the trace declares `Shared contract: yes`, the
  gate of `docs/spec-format.md` → *Shared-contract gate* must have passed before
  this pass: the reviewer checks the gate record (the `user-validate` reference,
  or the AUTO merge-request naming the amended spec and its ids). Without it the
  pass waits for the gate; time spent waiting consumes no pass
  (`docs/retroactive-loop.md` → *Pass cap*). A `Shared contract: no` declaration
  may be challenged with a `class: spec` finding.
