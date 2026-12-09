---
id: "0277"
slug: conditional-plan-review
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2169
version: 1.1.0
---

# Conditional plan review

## ADDED

Context: ADR-0024 (`docs/adr/0024-scope-specs-to-product-behaviour-and-end-review-on.md`) lets a ticket of the no-spec kind carry its contract in the issue checklist. Spec 0277 assumes a spec file on every ticket, so a spec-less ticket cannot run `scripts/check-plan-review.ts`. This delta adds the spec-less path of the script and leaves the spec-path behaviour byte-for-byte unchanged. The spec-less plan header and the plan's location belong to spec 0004 and ship in `specs/0004-plan-format-and-review.delta-01.md`.

- **R24 (no-network tests).** The issue reader of the `--issue` form SHALL be injectable in `scripts/lib/governance/plan-review-gate.ts`, so that no test touches the network. No CI fixture job is added for the `--issue` form: R20 (author-side tool, network-free CI) is unchanged.
- **R25 (rejected alternatives, rationale).** The following were considered and rejected. A `--tier <tier>` override flag reintroduces the author judgement that this spec removes. Deriving the tier from the plan text lets the plan's author set the gate that judges the plan. A `complexity:<tier>` issue label is not used: no such label exists in the repository and nothing creates or applies one, so it would add a second tier source with no owner. An `--issue-body <file>` input adds a second copy of the contract that can diverge from the issue, while REVIEW re-runs the script against the issue itself (R13); fetching the issue keeps one source of truth.

Out of scope (added by this delta):

- A forge other than GitHub for `--issue`. The script runs `gh`; on a GitLab or Gitea checkout the fetch fails and the script exits 2 with `unreadable issue: #<N>` (fail loud, never a decision). Extending the fetch to `glab` or `tea` through `scripts/lib/forge-assignment.ts` is a later delta.
- The plan header and plan location of a spec-less ticket (spec 0004 delta-01).
- Any change to the spec-path behaviour or output.

Scenario: spec-less standard plan skips the review

- **Given** issue #900 has no spec, its body has the line `complexity: standard`, and its body cites no shared-contract path
- **And** a plan of one component whose `### Steps` cite no shared-contract path
- **When** `check-plan-review.ts --issue 900 plan.md` runs
- **Then** stdout is `plan-review: skipped`, the first `reason:` line is `reason: contract=issue #900`, and the exit code is 0

Scenario: large tier from the body line

- **Given** an injected issue whose body has the line `complexity: large`
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` with a tier reason

Scenario: small tier from the body line

- **Given** an injected issue whose body has the line `complexity: small`
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: not-applicable` and the exit code is 0

Scenario: missing or unknown tier fails closed

- **Given** an injected issue whose body has no `complexity:` line, or a `complexity:` line with an unknown value
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` with the reason `fail-closed: unknown-tier`

Scenario: `--issue` with two positionals is a usage error

- **Given** `--issue 900` and two positional arguments on the same command line
- **When** the script runs
- **Then** it exits 2 with a usage message and prints no decision line

Scenario: bad `--issue` value is a usage error

- **Given** `--issue` with no value, with `0`, with `-3` or with `abc`
- **When** the script runs
- **Then** it exits 2 with a usage message

Scenario: failed issue fetch is an unreadable input

- **Given** the injected issue reader fails (issue absent, forge unreachable, `gh` absent)
- **When** the script runs with `--issue 900`
- **Then** it exits 2 and stderr is `unreadable issue: #900`

Scenario: shared-contract path in the issue body forces review

- **Given** an issue body that cites `docs/plan-format.md` in backticks, the line `complexity: standard`, and a clean plan of one component
- **When** the script runs with `--issue`
- **Then** the decision is `plan-review: required` and a `reason:` line lists `docs/plan-format.md` as a shared-contract hit

## MODIFIED

Requirement 1 gains a second command form. Original R1 (first sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 1. **R1 (command).** `scripts/check-plan-review.ts` SHALL read the spec file path as an argument, and the plan comment body from a file path argument or from stdin.

Replacement (the remainder of R1 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 1. **R1 (command).** `scripts/check-plan-review.ts` SHALL accept exactly one contract source, in one of two forms: `<spec-path> [<plan-path>|-] [--prior-review]` (unchanged) or `--issue <N> [<plan-path>|-] [--prior-review]`. With `--issue`, at most one positional is accepted and it is the plan path; `-` or its absence reads the plan body from stdin. Passing `--issue` with two positionals, or with a missing or non-positive-integer value, SHALL be a usage error (exit 2). A spec path passed with `--issue` is read as the plan path, so naming a spec as the plan is caught by the plan-structure checks of R3, never as a silent skip. With `--issue`, the script SHALL fetch the issue body with `gh issue view <N> --json body` (forge access is CLI-only, `artifacts/core/rules/60-tools.md` → *Forge Access*; other forges are out of scope); a failed fetch SHALL be an unreadable input: exit 2 with `unreadable issue: #<N>` on stderr.

Requirement 2 gains a tier source. Original R2 (first sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 2. **R2 (tier gate).** The tier SHALL be read from the spec frontmatter `complexity`.

Replacement (the remainder of R2 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 2. **R2 (tier gate).** The tier SHALL be read from the spec frontmatter `complexity`; with `--issue`, from the first line of the issue body matching `complexity: <tier>` (the key/value shape of spec frontmatter, optional surrounding quotes, case-sensitive key at the start of a line). An absent or unknown tier SHALL yield `fail-closed: unknown-tier` and `required` (R3 unchanged).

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

Requirement 13 extends the REVIEW re-run to the spec-less form. Original R13 (third sentence):

<!-- markdownlint-disable-next-line MD029 -->
> 13. **R13 (skip record).** The REVIEW pass SHALL also re-run the script on the posted plan comment and spec, and a mismatch between its output and the recorded output SHALL be a `class: tech` finding.

Replacement (the remainder of R13 is unchanged):

<!-- markdownlint-disable-next-line MD029 -->
> 13. **R13 (skip record).** The REVIEW pass SHALL also re-run the script on the posted plan comment and the contract source the recorded output names (the spec, or `--issue <N>` when the first `reason:` line is `contract=issue #<N>`), and a mismatch between its output and the recorded output SHALL be a `class: tech` finding. An issue edited after PLAN can produce such a mismatch; the finding then routes the plan back to PLAN to re-run the script on the edited contract, which is the intended outcome, since the contract changed.

Requirement 15 widens its scope for this delta. Original R15 (opening):

<!-- markdownlint-disable-next-line MD029 -->
> 15. **R15 (docs).** The following SHALL be updated in the same diff: `docs/plan-review-protocol.md` (the *Review rule* and a new *Conditional review* section carrying R1 to R14), `docs/plan-format.md` (R5), ...

Replacement scope for this delta (the original list stays as shipped): the same diff as the implementation of this delta SHALL update `docs/plan-review-protocol.md` (command form), `docs/plan-format.md` (the tier source of the *Tier-conditioned mandatory set*: spec frontmatter, else the issue body line of R2), the *Conditional plan review* subsection of `docs/agent-team-protocol/orchestrator.md` (command form only) and the `desc` of the `check-plan-review` task in `taskfiles/governance.yml`.

Requirement 18 gains unit tests. Original R18 (opening):

<!-- markdownlint-disable-next-line MD029 -->
> 18. **R18 (fixtures and tests).** Committed fixtures under `scripts/tests/fixtures/plan-review/` and a unit test `scripts/tests/check-plan-review.test.ts` SHALL cover, each asserting decision line and exit code: ...

Replacement scope for this delta (the original list stays): `scripts/tests/check-plan-review.test.ts` SHALL also cover, with an injected issue reader and each case asserting decision line and exit code, the eight scenarios above: spec-less standard skip with the `contract=issue #<N>` reason; large tier from the body line; small tier from the body line; missing or unknown tier, `required` fail-closed; `--issue` with two positionals, exit 2; bad `--issue` value, exit 2; failed fetch, exit 2; shared-contract hit from an issue-body path, `required`.

## REMOVED

(none)
