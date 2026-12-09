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
`s<N>-F<M>` identifiers. A fresh delta-spec PR is a **replaced artifact**,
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
- Every approved or implemented spec, and every delta of one, that touches the
  same files is checked for compatibility (found with `grep -l` over `specs/` for
  each path the spec names); a contradiction is a blocking `class: spec` finding.
- Internal consistency: two requirements of the same spec that cannot both hold
  are a blocking `class: spec` finding.

This applies to delta-specs too. A delta inherits nothing as verified: its
parent's figures and approval are not grounding, and every carried-over figure
is checked again.
