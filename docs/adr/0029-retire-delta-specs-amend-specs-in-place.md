# ADR-0029: Retire delta-specs: amend specs in place

<!-- crewrig-doc: section=architecture-adr nav_order=290 published=true title="ADR 0029 — Retire delta-specs: amend specs in place" -->

## Status

Accepted

Issue #2323. Reverses the delta mechanism of [ADR-0010](0010-spec-plan-review-lifecycle.md) (rule 3 and the `spec` routing row) and of [spec 0003](../../specs/0003-spec-pr-workflow.md). The initial spec-PR for a new spec, scoped by [ADR-0024](0024-scope-specs-to-product-behaviour-and-end-review-on.md), is unchanged.

## Context

`specs/` holds 514 files, 204 of them delta-specs (40 %), with chains of 8 deltas on spec 0290, 7 on 0262 and 6 each on 0292 and 0215. Each delta runs a full SPECS stage (`spec-author` in delta mode, a cold `pr-reviewer` seat on the spec-PR, CI) followed by a PLAN re-run, and the ordering rule makes the implementation wait for that spec-PR to merge, so one `spec`-class finding costs one extra PR round trip. The contract of a spec is the original plus the union of every merged delta, so no single file states the current truth and a reader replays N files to rebuild it. ADR-0010 rule 3 forbade editing a merged spec and routed every `spec`-class finding to a new delta-spec PR; that cost now exceeds what it returns.

## Decision

Delta-specs are retired: a spec stays the single, self-contained source of truth for the behaviour it describes. A contract change is traced in the ticket's logbook issue (spec, old and new `version`, requirement ids added, modified or tombstoned, why), then the base spec is amended in place in the PR that carries the implementation, with a SemVer `version` bump; a `spec`-class REVIEW finding is resolved the same way, in the PR under review, with no new spec-PR. Requirement ids are never reused or renumbered: a removed requirement stays as a tombstone (`R7. — removed (see #NNNN).`, in the numbering style of its spec, per *Amending a spec* in `docs/spec-format.md`) so existing references keep resolving. An amendment that changes a shared contract (ADR-0024 criteria) keeps an explicit user gate per the active interaction mode; any other amendment is covered by the PR review. Fold-on-touch applies to legacy deltas: a content change to a spec that still has deltas first folds them into the base and deletes them in the same PR, and the amendment then bumps the folded `version`. The fold needs every file of the id to carry the same `status`; a delta whose status lags its evidence is flipped first on that evidence (related issue closed as completed, behaviour present on the default branch), and the base never takes the lowest status, because a status regression is prohibited. When that evidence fails, the case is escalated to the user in every mode, who either confirms the content is abandoned (the fold drops it as a removal and tombstones its requirement ids) or keeps the amendment waiting. The 204 legacy deltas stay readable by the existing tooling until a follow-up ticket consolidates them per spec family.

## Consequences

- Positive: one file states the current contract of a spec; a `spec`-class finding no longer costs a spec-PR, a cold review seat and a PLAN re-run, and the implementation no longer waits for a separate merge.
- Negative: the REVIEW pass that follows an in-place amendment counts toward the pass cap (2 at `trivial` and `small`, 3 at `standard`), like any fix pass, because a `spec` finding used to be fixed outside the cap; a ticket with such a finding reaches the coordinator decision sooner. Time spent waiting on the shared-contract user gate consumes no pass. Fold-on-touch also adds work to the first amendment of a spec that still has deltas, and a spec whose delta content never shipped waits on a user decision.
- Neutral: the 204 legacy deltas remain until the consolidation ticket, so tooling keeps a legacy read path and the spec linter rejects new `*.delta-NN.md` files while still accepting edits and deletions of existing ones; ADR-0010 is amended in place by notes that point here.

## Alternatives considered

- Keep delta-specs, relying on a generated effective view (`task spec:view`): rejected, because readers still replay N files and the spec-PR round trip remains.
- Let amendments stack on unfolded legacy deltas: rejected, because two sources of truth would coexist with no precedence rule (the version is read from the highest delta); fold-on-touch leaves one file per touched spec.
- Give the folded base the lowest status of its files: rejected, because it regresses an `implemented` base, which `docs/spec-format.md` prohibits.
- Exempt the REVIEW pass after an amendment from the pass cap: rejected, because it would hide in the implementation PR the cost the separate spec-PR used to show, and the existing coordinator decision beyond the cap already covers the exceptional case.

## Amendment (2026-12-25, #2333): a base less advanced than its deltas

The *Decision* asks every file of the id to carry the same `status`, which no flip can reach when requirements of the base itself have not shipped while some deltas are `implemented`. In that case the folded spec keeps the status of the base, and the trace records the status and the evidence of each delta; the case is not escalated to the user. The status line of the base does not change, so no status regresses, and the rejection of "the lowest status of its files" stands: an `implemented` base is never lowered. The rule is in `docs/spec-format.md` → *Fold status rule*.
