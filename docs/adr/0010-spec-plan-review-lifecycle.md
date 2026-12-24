# ADR 0010 — SPECS → PLAN → DEV → REVIEW lifecycle

<!-- crewrig-doc: section=architecture-adr nav_order=100 published=true title="ADR 0010 — SPECS to PLAN to DEV to REVIEW lifecycle" -->

**Status:** Accepted (issue #166, parent EPIC #165); amended by [ADR-0020](0020-risk-proportional-ceremony.md), [ADR-0024](0024-scope-specs-to-product-behaviour-and-end-review-on.md), [ADR-0029](0029-retire-delta-specs-amend-specs-in-place.md) (delta-specs retired) and [ADR-0031](0031-ship-a-subagent-only-for-model-routing-a-boundary.md) (team sizing)

## Context

Today, every ticket on CrewRig follows a single contract: the
orchestrator reads the issue, spawns one of the three team templates
defined in `AGENTS.md` → *Agent Team Protocol*, and lets the team drive
straight to a PR. The contract has no explicit *qualification* phase
(what does the user actually want?) and no explicit *planning* phase
(how do we intend to get there?). Both happen implicitly, in the
orchestrator's head, between reading the issue and issuing the first
`TaskCreate`.

Two failure modes recur with enough regularity to be considered
structural rather than incidental:

1. **User drift.** The user's evoked intent and the team's first
   implementation diverge, often subtly. Drift is caught — when caught
   at all — at PR review, by which point the artifacts (branch,
   commits, tests, logbook entries) are sunk cost. The corrective loop
   is expensive: rewind to design, re-spawn the team, re-open the PR
   or close-and-reopen, and reconcile the logbook.
2. **Tech-finding-was-actually-spec-gap.** A reviewer surfaces a
   "technical" finding (`pr-reviewer` flags a behavior, a missing
   guard, an inconsistent error path). The team fixes it locally; one
   or two iterations later the same finding resurfaces in a different
   shape. Root cause: the underlying specification never decided the
   point, so every fix is locally correct but globally arbitrary, and
   reviewers keep snagging on the absence of a normative answer.

Both modes share a structural cause: there is no place in the current
contract where the *what* (specification) and the *how* (plan) are
written down, reviewed, and merged independently of the code that
realizes them. Adding those two artifacts — and a routing rule that
sends review findings back to the correct layer — is what this ADR
defines.

Inspiration: [GitHub spec-kit][spec-kit] (Specify → Plan → Tasks →
Implement) and [OpenSpec][openspec] (Markdown specs with delta-style
proposals). Neither is adopted wholesale; both are referenced as prior
art for the staging discipline and the filesystem-first artifact model.

[spec-kit]: https://github.com/github/spec-kit
[openspec]: https://github.com/Fission-AI/OpenSpec

## Decision

CrewRig adopts a **four-stage lifecycle** for every non-trivial
ticket, with an optional pre-SPECS convergence stage:

```text
[IDEA] ──▶  SPECS  ──▶  PLAN  ──▶  DEV  ──▶  REVIEW ──▶  MERGE
 (opt.)                                          │
                                                 └── loops back on findings
```

The IDEA stage is optional and explicitly triggered (see *Stage definitions →
IDEA*). Tickets that do not require convergence proceed directly to SPECS.

- **SPECS**, **PLAN**, and **DEV** are *linear* stages: each runs
  once per iteration of the lifecycle, in order.
- **REVIEW** is a *looping* stage. Findings produced by REVIEW are
  classified (`tech` / `arch` / `spec`) and routed back to the
  corresponding upstream stage. The lifecycle terminates only when a
  REVIEW pass has no blocking finding (amended by ADR-0024; was zero findings across all three classes).

The contract is mode-driven (FULL / INTERMEDIATE / MINIMAL / AUTO,
see *Interaction modes* below): the same four stages run for every
mode, but the user-gating between stages differs.

This ADR defines the **contract**. The artifact formats, the skills,
and the routing engine land in dedicated tickets:

| Concern | Ticket |
|---|---|
| Spec file format and `/specs/` layout | #167 |
| `spec-author` skill + agent | #168 |
| Plan format and plan-review protocol | #169 |
| Dedicated spec-PR workflow | #170 |
| Retroactive routing engine | #172 |
| Interaction modes + complexity tiers (engine) | #173 |
| Multi-CLI build/install of `spec-author` | #174 |
| Migration of in-flight tickets | #175 |

## Stage definitions and transition rules

> **Amended by [ADR-0029](0029-retire-delta-specs-amend-specs-in-place.md):**
> delta-specs are retired. A spec change after merge is an in-place amendment
> with a `version` bump, traced in the logbook issue, shipped in the PR that
> carries the implementation. Every "delta" mention below (rule 3, the `spec`
> routing row, the `large`-tier row) is read accordingly; the initial spec-PR
> for a new spec is unchanged.
>
> **Amended by ADR-0024:** SPECS (and its spec-PR) applies only when a change alters
> user- or adopter-observable behaviour or a contract shared across components or CLIs.
> Skill/agent/command content, model or tools within the existing vocabulary,
> skill-bundled scripts implementing an existing contract, `evals/evals.json` cases
> and bug fixes restoring documented behaviour are issue-driven: the issue checklist
> is the contract and the plan goes in the PR body.

| Stage | Produces | Artifact location | Entry criteria | Exit criteria |
|---|---|---|---|---|
| **IDEA** *(optional)* | A converged intent + one or more SPECS issues | Session issue on the forge (labeled `idea-session`; closed with `idea-resolved` or `idea-no-consensus`) | Explicit `idea` skill invocation with `--mode` and `--issue` | Session issue closed with a terminal label (R14 of spec 0066) |
| **SPECS** | A specification (the WHAT) | Spec file under `/specs/<spec-id>/` (format defined in #167) | A ticket exists with a user-evoked intent (may originate from a resolved IDEA session) | Spec PR is merged on `main` (mode-dependent: see *Interaction modes*) |
| **PLAN** | A plan (the HOW: steps, blast radius, alternatives) | Comment on the logbook issue (format defined in #169) | A merged spec on `main` for this ticket | Plan is approved on the logbook issue (mode-dependent) |
| **DEV** | Implementation diff | Feature branch in a dedicated worktree (per `AGENTS.md` → *Worktree Isolation*) | An approved plan on the logbook | A PR is opened and CI is green |
| **REVIEW** | A verdict + zero or more findings | PR comment (`pr-reviewer` verdict format, per `AGENTS.md`) | An open PR with green CI | Verdict is APPROVE with no blocking finding (ADR-0024) |

### IDEA

**Purpose.** The IDEA stage is an optional convergence layer positioned before
SPECS. It is designed for situations where multiple competing, overlapping, or
complementary proposals exist for a problem and must be resolved into a single
intent before a spec can be written. Tickets that begin with a single clear
intent MAY skip IDEA and proceed directly to SPECS.

**Entry trigger.** IDEA is entered only when the `idea` skill is explicitly
invoked with both `--mode=<governance-mode>` and `--issue=<parent-issue-number>`.
There is no automatic entry condition; the stage is never triggered by the
lifecycle engine.

**Governance modes.** Three modes are supported:

- `solo` — a single named owner; the session closes when the owner casts
  `VOTE: APPROVE`.
- `unanimity` — a declared set of owners; the session closes when every owner
  has cast `VOTE: APPROVE`.
- `vote` — a named voter set and a quorum threshold (integer percentage, e.g.
  `60`); the session closes when the threshold is reached among cast non-ABSTAIN
  votes.

The declared governance mode and all its parameters are immutable for the
lifetime of the session.

**Exit — resolved path.** When the declared governance threshold is met, the
skill posts a closing comment naming the winning proposal and vote tally, creates
one or more SPECS issues pre-populated with the winning proposal as the intent
statement, and closes the session issue with the label `idea-resolved`. Each
created SPECS issue cross-references the IDEA session issue.

**Exit — no-consensus path.** The session owner may close the session at any time
without reaching the governance threshold by adding the label `idea-no-consensus`
and posting a mandatory closure comment. No SPECS issue is created; the parent
issue remains open for a future attempt.

**Relationship to SPECS.** IDEA feeds SPECS; it does not replace it. A resolved
IDEA session produces one or more SPECS issues, each of which enters the SPECS
stage independently. The SPECS contract defined in this ADR is unchanged.

Normative transition rules:

1. SPECS, PLAN, and DEV SHALL NOT be skipped on first entry, even in
   AUTO mode. AUTO mode collapses the *gating* between stages, not
   the stages themselves.
2. REVIEW SHALL run after every DEV iteration, including iterations
   triggered by the loop.
3. A SPECS or PLAN stage that produces no normative change MUST still
   emit an artifact (an "unchanged" note in the spec amendment trace, or a
   one-line plan confirmation; amended by ADR-0029, was an "unchanged" delta spec) so the audit trail records that the stage ran. At the
   `trivial` tier, that one-line plan confirmation IS a sufficient
   PLAN artifact (R2 of spec 0138).
4. The lifecycle MUST be anchored to a logbook (per `AGENTS.md` →
   *Logbook Issues*). Stage transitions are journalled there.

## Finding classification taxonomy

Every REVIEW finding SHALL be tagged with exactly one of three
classes. Class drives the loop target (see *Routing matrix*); it is
not a severity scale.

### `tech` — implementation defect

The intent and design are correct; the realization is wrong.

A foldable `tech` finding is also tracked under spec 0286 (see
`docs/logbook-issues.md` → *Rule D*); routing is unchanged.

- **Canonical example.** The spec says "retry transient HTTP errors
  up to 3 times with exponential backoff". The code retries once,
  with no backoff. Fix: rewrite the retry block in DEV. No design
  change, no spec change.
- **Borderline.** The code retries 3 times but the backoff multiplier
  is 1.5 instead of 2.0. Still `tech` if the spec mandates the
  multiplier; escalates to `spec` if the spec is silent and the
  multiplier was an implementation choice.

### `arch` — design defect

The spec is correct; the chosen design cannot realize it cleanly, or
realizes it at a cost the plan did not acknowledge.

- **Canonical example.** The spec mandates "exactly-once delivery
  across restarts". The plan picked an in-memory queue. REVIEW
  observes that an in-memory queue cannot satisfy the spec under
  restart. Fix: re-do PLAN with a persistent queue option;
  re-implement in DEV.
- **Borderline.** The spec mandates "low-latency reads". The plan
  picked a synchronous fan-out. REVIEW observes p99 doubles under
  load. `arch` if low-latency is normative; `spec` if "low-latency"
  was never quantified and the spec needs to define the SLO before a
  design can be chosen.

### `spec` — specification gap

Neither the design nor the implementation is wrong against the spec;
the spec itself fails to decide a point that REVIEW now cares about.

- **Canonical example.** REVIEW asks "what happens when the input is
  empty?". The spec says nothing. The code returns `null`; the test
  expects an empty list; reasonable people disagree. Fix: amend the
  spec in place in the PR under review (amended by ADR-0029; was a
  delta-spec PR per #170), then re-do PLAN and DEV.
- **Borderline.** The spec lists "log every state transition" but
  does not specify log level. REVIEW flags a noisy `INFO`. `spec`
  if log level is normative for downstream consumers; `tech` if the
  team's logging conventions already settle it via another normative
  document.

**Disambiguation rule.** When uncertain between two adjacent classes,
escalate to the higher (more upstream) one. `tech` < `arch` < `spec`.
A misrouted `tech` finding wastes one team-respawn; a misrouted
`spec` finding wastes the entire downstream cycle.

## Routing matrix

| Finding class | Loop target | Re-spawn | Spec-PR impact |
|---|---|---|---|
| `tech` | DEV | whoever wrote the change (`developer` for code, the orchestrator for documentation, CI definitions or `trivial` work), plus `tester` if the touched surface includes test code | none |
| `arch` | PLAN | architect → the DEV team of the change | none |
| `spec` | SPECS | the orchestrator, with the `spec-author` skill in amend mode → architect → the DEV team of the change | in-place spec amendment in the PR under review (ADR-0029; was a new delta-spec PR per #170) |

Normative rules:

1. A single REVIEW pass MAY produce findings of multiple classes. The
   routing engine (#172) SHALL pick the most upstream class present
   (`spec` > `arch` > `tech`) and route the entire pass to that
   stage. Mixing loop targets within a single iteration is
   prohibited.
2. Re-spawn columns are minimums. The orchestrator MAY add roles
   (e.g. `security` per the trigger surface defined in `AGENTS.md` →
   *Agent Team Protocol*).
3. A `spec`-class loop SHALL amend the original spec in place, in the PR
   under review, with a SemVer `version` bump and a trace in the logbook
   issue, and SHALL NOT produce a delta-spec PR (amended by
   [ADR-0029](0029-retire-delta-specs-amend-specs-in-place.md); this rule
   formerly required a delta-spec PR and held merged spec content
   immutable, with deltas chained via the format defined in #167).
   Lifecycle metadata (`status`, `superseded-by`) is exempt and transitions
   per `docs/spec-format.md` → *Recording a status transition*.
4. The loop SHALL NOT modify the logbook issue's identity. Every
   iteration appends to the same logbook (per `AGENTS.md` → *Logbook
   Issues*, Rule A).

## Interaction modes

Mode controls *user gating*, not stage execution. Every mode runs all
four stages.

| Mode | SPECS | PLAN | REVIEW loop |
|---|---|---|---|
| **FULL** | user interactive + validation | user interactive + validation | user notified at each iteration |
| **INTERMEDIATE** | user interactive + validation | user interactive + validation | autonomous |
| **MINIMAL** | user interactive + validation | autonomous | autonomous |
| **AUTO** | LLM-authored, no user gate | autonomous | autonomous |

Normative rules:

1. The default mode is **INTERMEDIATE**.
2. Mode SHALL be declared in the spec frontmatter (field name and
   schema defined in #167). The orchestrator SHALL read the mode at
   ticket pickup and SHALL NOT change it mid-lifecycle without
   re-entering SPECS.
3. In FULL mode, the orchestrator MUST notify the user at the start
   and end of every REVIEW iteration. "Notify" means a single
   structured message on the logbook issue; it does NOT mean blocking
   for user approval (that would collapse FULL into a synchronous
   step-through, which is not the intent).
4. In AUTO mode, SPECS is authored by the `spec-author` skill (#168)
   with no user interaction. The user can audit after the fact via
   the merged spec PR.

## Complexity tiers and team sizing

The spec SHALL declare a complexity tier. The tier drives team
composition for the DEV stage. The spec reviewer (whoever approves
the spec PR) validates the tier.

| Tier | Team for DEV | PLAN-revision cap | Notes |
|---|---|---|---|
| **trivial** | orchestrator inline + `pr-reviewer` | 1 | On a tracked issue, the user sets or confirms this tier ([ADR-0031](0031-ship-a-subagent-only-for-model-routing-a-boundary.md)). No worktree when the *Pre-Edit Guard* exemption applies. No separate logbook (the issue itself suffices). Reserved for single-file edits with no test surface. Cold plan review: not applicable (unchanged). |
| **small** | `developer` (code) + `pr-logbook` + `pr-reviewer`; the orchestrator writes documentation and CI definitions | 1 | Worktree required. No architect. No tester unless the change carries a test surface. Cold plan review: not applicable (unchanged). |
| **standard** | Templates 1 / 2 / 3 from `AGENTS.md` → *Agent Team Protocol* | 2 | Current default. Cold plan review: conditional, decided by `scripts/check-plan-review.ts` (spec 0277). |
| **large** | `architect`-led decomposition into sub-specs, then one standard team per sub-spec | 5 | Each sub-spec gets its own spec PR (each amended in place per ADR-0029; was chained via the delta mechanism). Cold plan review: always. |

Normative rules:

1. The tier SHALL be defendable by the spec content. A "trivial" spec
   that requires more than one file edit fails review.
2. Tier escalation during a lifecycle (e.g. small → standard
   discovered mid-DEV) SHALL be treated as an `arch` finding and
   routed through the PLAN loop with an updated team.
3. Tier de-escalation (standard → small) is prohibited mid-lifecycle.
   The cost of running the larger team is already sunk.
4. The PLAN-revision cap column above is the single source of truth
   for those numbers; `docs/plan-review-protocol.md` defines the halt
   semantics applied when a ticket's cap would be exceeded (R3–R4 of
   spec 0138).
5. Whether the cold plan review runs at each tier is stated in the Notes
   column; the conditional rule is defined in
   `docs/plan-review-protocol.md` → *Conditional review*. The cap column
   stays the single source of truth for revision numbers.

These clauses bound the plan's size and the loop's length; they remove no item from the reviewer's checklist at any tier.

## REVIEW loop termination

> **Amended by [ADR-0024](0024-scope-specs-to-product-behaviour-and-end-review-on.md):**
> termination needs no *blocking* finding, not zero findings; review passes are
> capped at 2 (`trivial`/`small`) and 3 (`standard`). The SPECS stage and
> spec-PR apply only to product-behaviour or shared-contract changes.
> Items 2 and 3 below are refined by its addendum of 2026-12-24 (issue #2602).

The lifecycle terminates at MERGE when, and only when, the following
holds simultaneously:

1. A REVIEW pass completes with verdict APPROVE.
2. The same pass surfaces no blocking finding of any class (`tech`,
   `arch`, `spec`); non-blocking findings go to the ledger (ADR-0024).
3. CI is green on the head commit reviewed.

Non-termination requires a re-loop per the routing matrix.

**Max-iteration guardrail.** The loop SHALL halt after **5
iterations** (configurable per ticket via the spec frontmatter,
default 5) without termination. On halt:

- The orchestrator SHALL post a structured summary on the logbook
  issue listing every iteration's finding class and current spec /
  plan / branch state.
- The orchestrator SHALL page the user regardless of mode (even
  AUTO).
- The lifecycle pauses at the stage of the next scheduled loop; the
  user decides whether to continue, pivot, or abort.

The guardrail exists to bound runaway autonomous loops in AUTO and
MINIMAL modes. It is not a quality target — most lifecycles SHOULD
terminate in 1–2 iterations.

## Consequences

### Easier

- **User drift is caught at SPECS, not PR.** A misaligned spec costs
  one PR (cheap); a misaligned PR costs a worktree, a team, and a
  logbook (expensive).
- **Review findings have a known destination.** The routing matrix
  removes "where do I put this fix?" from every reviewer's head.
- **Trivial tickets stop paying the team-spawn tax.** The trivial
  tier is a first-class option, not a hack.
- **AUTO mode becomes safe to expose.** The combination of
  classification + termination criterion + max-iteration guardrail
  gives the user a single audit surface (the logbook) for fully
  autonomous runs.

### Harder

- **Every non-trivial ticket gains one extra PR** (the spec PR) and
  one extra structured artifact (the plan comment). The marginal
  cost is real and is the price of buying the two failure modes
  back.
- **Spec-PR / impl-PR ordering** must be respected. Out-of-order
  merges (impl before spec) break the audit chain. Tooling per #170
  enforces this; agents must learn the new ordering.
- **Finding classification is a judgment call.** Agents and humans
  will disagree on borderline cases. The disambiguation rule
  (escalate upstream) protects correctness at the cost of occasional
  over-routing.

### Parity implications (Claude / Gemini / Copilot)

The lifecycle contract is CLI-agnostic — it lives in `AGENTS.md` and
this ADR, both of which are loaded by every CLI. Three downstream
items carry parity load, tracked in their own tickets:

- The `spec-author` skill (#168) ships through `community-config/`
  and is compiled to all three CLIs by `scripts/build-components.sh`
  (#174). No CLI-specific gap is anticipated.
- The retroactive routing engine (#172) is orchestrator-side logic.
  Claude Code's single implicit session team makes it directly
  expressible via its two confirmed-present coordination primitives —
  delegation via `Agent` (with an explicit `subagent_type`) and
  coordination via `SendMessage`. `TaskCreate` tracking is used only
  when the harness exposes it; see `docs/cli-matrix.md` → *Parity
  gaps* for the confirmed-absent status recorded against issue #1267
  rather than re-asserting unconditional availability here. Gemini
  CLI's sequential-spawn parity (per `AGENTS.md` → *On CLIs with no
  multi-agent coordination surface*) requires loop bookkeeping in the
  orchestrator's conversation state. Copilot CLI parity will be
  assessed in #172.
- The interaction-mode notification surface (#173) reuses the
  logbook issue, which is GitHub-side and therefore CLI-agnostic.

`docs/cli-matrix.md` SHALL be updated as each of #168 / #172 / #173
lands, not as part of this ADR. This PR does not touch the *CLI Matrix
Maintenance* trigger surface defined in `AGENTS.md` (no edits under
`.claude/`, `.gemini/`, `community-config/`, `extensions/`, the
CLI-specific hooks, the `config/` trees, `scripts/build-components.sh`,
the CLI-prefixed scripts, the `claude.yml` / `gemini.yml` workflows,
or the top-level CLI entry-point files), so the obligation to update
the matrix in lockstep does not apply here.

## Appendix — three worked examples

These examples define expected artifacts so downstream tickets
(#167, #169, #172, #173) can use them as fixtures.

### Example 1 — Trivial change

**Ticket.** "Fix typo in `README.md` line 42: `recieve` → `receive`."

| Stage | Artifact | Content |
|---|---|---|
| SPECS | Spec id `2026-T-0001-readme-typo` | Single-line WHAT: "Fix spelling of 'receive' in README.md." Tier: `trivial`. Mode: INTERMEDIATE. |
| PLAN | One-line confirmation on the ticket issue | "No design decisions beyond the spec; proceeding to DEV." |
| DEV | Inline edit by orchestrator | One-line diff. |
| REVIEW | Cold `pr-reviewer` | Expected classes: none. |

Expected iterations: 1. No team beyond the reviewer. Logbook is the ticket itself.

### Example 2 — Standard change

**Ticket.** "Add a `--dry-run` flag to `scripts/build-components.sh`."

| Stage | Artifact | Content |
|---|---|---|
| SPECS | Spec id `2026-S-0042-build-dryrun` | WHAT: flag semantics, exit codes, output format. Tier: `standard`. Mode: INTERMEDIATE. |
| PLAN | Logbook comment, plan section | Steps: locate write sites, gate behind flag, add tests. Blast radius: build script + its tests. Alternatives: env var (rejected). |
| DEV | Feature branch via worktree | Template 1 from `AGENTS.md` (architect → developer → tester → pr-logbook → pr-reviewer). |
| REVIEW | PR comment | Expected classes: `tech` (one or two iterations likely); `arch` possible if dry-run interacts with side-effects discovered late. |

Expected iterations: 1–2. Standard team composition.

### Example 3 — Large change

**Ticket.** "Introduce a credential-vault abstraction shared by the
e2e judge backends and the auth-bundle scripts."

| Stage | Artifact | Content |
|---|---|---|
| SPECS | Parent spec id `2026-L-0007-cred-vault` + delta specs per sub-area | WHAT: vault contract, threat model, migration plan for existing credential stores. Tier: `large`. Mode: FULL (user requested visibility). |
| PLAN | Logbook comment | Decomposition: 3 sub-specs (vault core; judge migration; auth-bundle migration). Sequencing: vault core first; migrations in parallel. |
| DEV | Three feature branches, one per sub-spec, each with its own team | `architect`-led decomposition (per the *large* tier row). |
| REVIEW | One PR review per sub-spec PR | Expected classes: all three plausible. `spec` findings on the vault core are likely to cascade to the migration sub-specs. |

Expected iterations: 2–4 across the family. Each sub-spec PR runs the
loop independently; cross-PR findings escalate to a `spec` loop on
the parent.
