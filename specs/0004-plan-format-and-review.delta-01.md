---
id: "0004"
slug: plan-format-and-review
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2169
version: 1.1.0
---

# Plan format and plan-review protocol

## ADDED

Context: ADR-0024 (`docs/adr/0024-scope-specs-to-product-behaviour-and-end-review-on.md`, Decision 1) lets a ticket of the no-spec kind carry its contract in the issue checklist, with "the plan goes in the PR body", and keeps PLAN, DEV and REVIEW running. Spec 0004 R1 and R9 pin a plan header that cites a spec id, so a spec-less plan has no conforming header, and no live document states where its plan is posted (`docs/plan-format.md`, `docs/plan-review-protocol.md`, `docs/agent-team-protocol/*.md` and `docs/pr-format.md` say nothing about it). This delta adds the spec-less header, states the location, and names the tier source. Review headers (R6) are unchanged.

- **R12 (spec-less plan location).** The plan of a ticket of the no-spec kind SHALL be posted as a comment on the logbook issue, exactly as R1 requires for a ticket with a spec: the PLAN stage, the plan seat and the plan-review protocol all key on that comment. The PR body SHALL carry the plan again or link the logbook comment, as ADR-0024 states, so the reviewer of the PR finds it; the PR-body copy is a convenience and never replaces the logbook comment, and R9 append-only revisions are posted on the logbook issue, not edited in the PR body.
- **R13 (spec-less tier source).** The issue body of a ticket with no spec SHALL carry a line `complexity: <tier>`, set by whoever sizes the ticket. This delta owns that convention (who writes the line and where); spec 0277 delta-01 R2 owns how `scripts/check-plan-review.ts --issue <N>` parses it, and 0277 delta-01 R15 owns the matching wording of `docs/plan-format.md` → *Tier-conditioned mandatory set*. When the line is absent or its value is not a known tier, the tier SHALL be treated as unknown and the plan review SHALL be required (fail closed, as spec 0277 delta-01 R2 decides).
- **R14 (docs).** The same diff as the implementation of this delta SHALL update `docs/plan-format.md`: *Header conventions* gains two rows (the spec-less initial plan and the spec-less revision, with the `<NNNN>` legend extended to say a ticket with no spec writes `no spec, ADR-0024`); *Not a file — a comment* carries the R12 location rule (the logbook comment is the plan; the PR body carries it again or links it) and the R13 convention (the issue-body `complexity: <tier>` line); and the `trivial`-tier confirmation sentence in *Tier-conditioned mandatory set* that cites the *Initial plan* header accepts either initial form. The tier-source wording of *Tier-conditioned mandatory set* is left to spec 0277 delta-01 R15. The review header rows are unchanged.

Out of scope (added by this delta):

- Review headers (`## PLAN review ...`): they cite no spec and stay as they are.
- Any change to a parser of plan headers. The only one is `scripts/economy-snapshot.ts` (lines 78-80), which classifies a plan comment by the prefixes `## PLAN v<N>` and `## PLAN —` (followed by a space); both spec-less headers keep those prefixes, so it classifies them unchanged. The architect eval fixture `artifacts/core/skills/architect/evals/files/plan-draft.md` is not touched either.
- The `check-plan-review` command and its `--issue` form (spec 0277 delta-01).

Scenario: spec-less initial plan header

- **Given** issue #900 is of the no-spec kind (ADR-0024)
- **When** the PLAN stage posts its plan on the logbook issue
- **Then** the first line of the comment is `## PLAN — issue #900 (no spec, ADR-0024)`
- **And** the PR body carries the plan again or links that comment

Scenario: spec-less revision header

- **Given** a validated spec-less plan on issue #900
- **When** a DEV finding requires a revision
- **Then** the revision is a new logbook comment whose first line is `## PLAN v2 — issue #900 (no spec, ADR-0024) — revision after DEV finding`
- **And** the validated comment is not edited

Scenario: ticket with a spec keeps the spec header

- **Given** issue #901 has spec `0123`
- **When** the PLAN stage posts its plan
- **Then** the first line is `## PLAN — issue #901 (spec 0123)` and a revision uses `## PLAN v<N+1> — issue #901 (spec 0123) — revision after <trigger>`

Scenario: spec-less issue without a tier line

- **Given** issue #900 is of the no-spec kind and its body has no `complexity:` line
- **When** a tier-conditioned rule or `check-plan-review.ts --issue 900` evaluates it
- **Then** the tier is unknown and the plan review is required

## MODIFIED

Requirement 1 gains a spec-less header. Original R1:

<!-- markdownlint-disable-next-line MD029 -->
> 1. The PLAN stage SHALL emit exactly one artifact: a Markdown comment posted on the logbook issue (per *Logbook Issues → Rule A*) whose first line is the header `## PLAN — issue #<N> (spec <NNNN>)`.

Replacement:

<!-- markdownlint-disable-next-line MD029 -->
> 1. The PLAN stage SHALL emit exactly one artifact: a Markdown comment posted on the logbook issue (per *Logbook Issues → Rule A*) whose first line is the header `## PLAN — issue #<N> (spec <NNNN>)`, or, for a ticket with no spec (ADR-0024 no-spec kind), `## PLAN — issue #<N> (no spec, ADR-0024)`. Where the plan of a spec-less ticket lives is stated by R12.

Requirement 9 gains a spec-less revision header. Original R9 (header clause):

<!-- markdownlint-disable-next-line MD029 -->
> 9. Plan comments SHALL be append-only: once a plan is validated by the reviewer (in autonomous modes) or by the user (in FULL/INTERMEDIATE), any subsequent revision SHALL be posted as a new comment whose header is `## PLAN v<N+1> — issue #<N> (spec <NNNN>) — revision after <trigger>`, citing the trigger (DEV finding, user request, etc.); silent edits of the validated plan comment are prohibited.

Replacement (the remainder of R9 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 9. Plan comments SHALL be append-only: once a plan is validated by the reviewer (in autonomous modes) or by the user (in FULL/INTERMEDIATE), any subsequent revision SHALL be posted as a new comment whose header is `## PLAN v<N+1> — issue #<N> (spec <NNNN>) — revision after <trigger>`, or, for a ticket with no spec, `## PLAN v<N+1> — issue #<N> (no spec, ADR-0024) — revision after <trigger>`, citing the trigger (DEV finding, user request, etc.); silent edits of the validated plan comment are prohibited.

## REMOVED

(none)
