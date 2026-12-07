---
id: "0277"
slug: conditional-plan-review
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2169
version: 1.1.0
---

# Conditional plan review

## ADDED

Context: ADR-0024 (`docs/adr/0024-scope-specs-to-product-behaviour-and-end-review-on.md`) lets a ticket of the no-spec kind carry its contract in the issue checklist. Spec 0277 assumes a spec file on every ticket, so a spec-less ticket has neither a plan header shape nor a way to run `scripts/check-plan-review.ts`. This delta adds the spec-less path and leaves the spec-path behaviour byte-for-byte unchanged.

- **R24 (spec-less plan header).** `docs/plan-format.md` → *Header conventions* SHALL gain two spec-less variants beside the spec variants: initial `## PLAN — issue #<N> (no spec, ADR-0024)` and revision `## PLAN v<N+1> — issue #<N> (no spec, ADR-0024) — revision after <trigger>`. Review headers SHALL be unchanged. The *Tier-conditioned mandatory set* SHALL read the tier from the spec frontmatter when a spec exists, otherwise from the issue (label or body line, R2 below). A plan with a spec SHALL keep the spec header; the spec-less header is for a ticket with no spec file only.
- **R25 (no-network tests).** The issue reader of the `--issue` form SHALL be injectable in `scripts/lib/governance/plan-review-gate.ts`, so that no test touches the network. No CI fixture job is added for the `--issue` form: R20 (author-side tool, network-free CI) is unchanged.
- **R26 (rejected alternatives, rationale).** The following were considered and rejected. A `--tier <tier>` override flag reintroduces the author judgement that this spec removes. Deriving the tier from the plan text lets the plan's author set the gate that judges the plan. An `--issue-body <file>` input makes the contract source a caller-supplied file instead of the issue itself, so the recorded output could not be re-run by REVIEW against the same source (R13).

Scenario: spec-less standard plan skips the review

- **Given** issue #900 has no spec, carries the label `complexity:standard`, and its body cites no shared-contract path
- **And** a plan of one component whose `### Steps` cite no shared-contract path
- **When** `check-plan-review.ts --issue 900 plan.md` runs
- **Then** stdout is `plan-review: skipped`, the first `reason:` line is `reason: contract=issue #900`, and the exit code is 0

Scenario: tier from the label

- **Given** an injected issue with the label `complexity:large`
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` with a tier reason

Scenario: tier from the body line

- **Given** an injected issue with no `complexity:` label and a body line `complexity: small`
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: not-applicable` and the exit code is 0

Scenario: missing, unknown or conflicting tier fails closed

- **Given** an injected issue with no tier label and no tier body line, or an unknown tier value, or two labels `complexity:standard` and `complexity:large`
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` with the reason `fail-closed: unknown-tier`

Scenario: both contract sources is a usage error

- **Given** a spec path and `--issue 900` on the same command line
- **When** the script runs
- **Then** it exits 2 with a usage message and prints no decision line

Scenario: bad `--issue` value is a usage error

- **Given** `--issue` with no value, with `0`, with `-3` or with `abc`
- **When** the script runs
- **Then** it exits 2 with a usage message

Scenario: failed issue fetch is an unreadable input

- **Given** the injected issue reader fails (issue absent, forge unreachable)
- **When** the script runs with `--issue 900`
- **Then** it exits 2 and stderr is `unreadable issue: #900`

Scenario: shared-contract path in the issue body forces review

- **Given** an issue body that cites `docs/plan-format.md` in backticks, tier `standard`, and a clean plan of one component
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` and a `reason:` line lists `docs/plan-format.md` as a shared-contract hit

## MODIFIED

Requirement 1 gains a second command form. Original R1 (first sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 1. **R1 (command).** `scripts/check-plan-review.ts` SHALL read the spec file path as an argument, and the plan comment body from a file path argument or from stdin.

Replacement (the remainder of R1 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 1. **R1 (command).** `scripts/check-plan-review.ts` SHALL accept exactly one contract source, in one of two forms: `<spec-path> [<plan-path>|-] [--prior-review]` (unchanged) or `--issue <N> [<plan-path>|-] [--prior-review]`. With `--issue`, the single optional positional is the plan path, and `-` or its absence reads the plan comment body from stdin. Passing both a spec path and `--issue`, or `--issue` with a missing or non-positive-integer value, SHALL be a usage error (exit 2). With `--issue`, the script SHALL fetch the issue with `gh issue view <N> --json body,labels` (forge access is CLI-only, `artifacts/core/rules/60-tools.md` → *Forge Access*); a failed fetch SHALL be an unreadable input: exit 2 with `unreadable issue: #<N>` on stderr.

Requirement 2 gains a tier source. Original R2 (first sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 2. **R2 (tier gate).** The tier SHALL be read from the spec frontmatter `complexity`.

Replacement (the remainder of R2 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 2. **R2 (tier gate).** The tier SHALL be read from the spec frontmatter `complexity`; with `--issue`, from the issue: first a label named exactly `complexity:<tier>`, otherwise the first body line matching `complexity: <tier>` (the key/value shape of spec frontmatter, optional surrounding quotes, case-sensitive key at the start of a line). An absent or unknown tier, or two different `complexity:<tier>` labels, SHALL yield `fail-closed: unknown-tier` and `required` (R3 unchanged).

Requirement 8 gains an issue-body input. Original R8 (second sentence):

> The shared-contract input set SHALL be fully mechanical: the union of `S` (the plan `### Steps` path tokens) and `Q` (the spec `## Requirements` path tokens), both defined in R6, regardless of the verb that introduces them.

Replacement (the remainder of R8 is unchanged):

> The shared-contract input set SHALL be fully mechanical: the union of `S` (the plan `### Steps` path tokens) and `Q`, both defined in R6, regardless of the verb that introduces them. `Q` is the path tokens of the spec `## Requirements` section; with `--issue`, `Q` is the path tokens (R6 extraction, unchanged) of the whole issue body.

Requirement 10 gains a contract-source line, additively. Original R10 (first sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 10. **R10 (reasons).** The `reason:` lines SHALL state the tier, the declared count, the derived count, the union count N with the threshold, and the matched shared-contract paths (or `none`).

Replacement (the remainder of R10 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 10. **R10 (reasons).** The `reason:` lines SHALL state the tier, the declared count, the derived count, the union count N with the threshold, and the matched shared-contract paths (or `none`). With `--issue`, the first `reason:` line SHALL be `reason: contract=issue #<N>`. The spec-path form SHALL print no such line, so its output stays byte-for-byte as before and existing fixtures and CI wiring stay valid.

Requirement 15 widens its scope for this delta. Original R15 (opening):

<!-- markdownlint-disable-next-line MD029 -->
> 15. **R15 (docs).** The following SHALL be updated in the same diff: `docs/plan-review-protocol.md` (the *Review rule* and a new *Conditional review* section carrying R1 to R14), `docs/plan-format.md` (R5), ...

Replacement scope for this delta (the original list stays as shipped): the same diff as the implementation of this delta SHALL update `docs/plan-review-protocol.md` (command form), `docs/plan-format.md` (R24), the *Conditional plan review* subsection of `docs/agent-team-protocol/orchestrator.md` (command form only) and the `desc` of the `check-plan-review` task in `taskfiles/governance.yml`.

Requirement 18 gains unit tests. Original R18 (opening):

<!-- markdownlint-disable-next-line MD029 -->
> 18. **R18 (fixtures and tests).** Committed fixtures under `scripts/tests/fixtures/plan-review/` and a unit test `scripts/tests/check-plan-review.test.ts` SHALL cover, each asserting decision line and exit code: ...

Replacement scope for this delta (the original list stays): `scripts/tests/check-plan-review.test.ts` SHALL also cover, with an injected issue reader and each case asserting decision line and exit code, the eight scenarios above: spec-less standard skip with the `contract=issue #<N>` reason; tier from label; tier from body line; missing tier, `required` fail-closed; both spec path and `--issue`, exit 2; bad `--issue` value, exit 2; failed fetch, exit 2; shared-contract hit from an issue-body path, `required`.

## REMOVED

(none)
