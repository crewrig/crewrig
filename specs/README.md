# `/specs/` — Specifications

This directory holds every specification produced by the SPECS stage of
the lifecycle defined in
[ADR-0010](../docs/adr/0010-spec-plan-review-lifecycle.md).

A spec is the normative WHAT of a ticket: what a user-facing change
must achieve, written down before any plan is drafted and any code is
written. The HOW (steps, blast radius, alternatives) lives in the plan
artifact attached to the logbook issue (format defined in issue #169);
the realization lives on a feature branch.

## Layout

```text
specs/
├── README.md                              # this file
├── _template.md                           # copy-ready template for new specs
├── 0001-spec-format-self.md               # worked example: spec for issue #167
└── <NNNN>-<slug>.md                       # one spec per ticket
    <NNNN>-<slug>.delta-<NN>.md            # legacy delta-spec, read-only (ADR-0029)
```

- Spec file format, frontmatter schema, mandatory body sections, and
  the rules for amending a spec in place live in
  [`docs/spec-format.md`](../docs/spec-format.md).
- Lifecycle contract (SPECS → PLAN → DEV → REVIEW), finding
  classification, complexity tiers, and interaction modes live in
  [ADR-0010](../docs/adr/0010-spec-plan-review-lifecycle.md).

## Two-PR flow

A new spec ships in a **dedicated spec PR**, separately from the
implementation PR that realizes it. The spec-branch is named
`spec/<NNNN>-<slug>`, carries exactly one new spec file under `/specs/`,
and MUST merge to `main` before the implementation branch
(`feat/<NNNN>-<slug>` and siblings) is cut. The two PRs are
independent — each closes its own related issue, and the
implementation-PR does not auto-close the spec-PR. A change to a merged
spec is not a spec PR: it is an in-place amendment in the implementation
PR, with a `version` bump and a trace on the logbook issue (ADR-0029). The
normative contract — branch naming, one-file rule, ordering, independence,
and the amendment rule — lives in
[`AGENTS.md#spec-pr-workflow`](../AGENTS.md#spec-pr-workflow); the
classification and routing of `spec`-class loop findings live in
[ADR-0010](../docs/adr/0010-spec-plan-review-lifecycle.md).

## Creating a new spec

1. Pick the next free id by inspecting filenames in this directory.
   Ids are monotonic, zero-padded to four digits, never reused.
2. Copy `_template.md` to `<NNNN>-<your-slug>.md`.
3. Fill in the frontmatter and the five mandatory body sections.
4. Open the spec PR against `main` following the
   [Spec-PR workflow](../AGENTS.md#spec-pr-workflow) in `AGENTS.md`.
