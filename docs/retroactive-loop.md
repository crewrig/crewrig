# Retroactive review loop

<!-- crewrig-doc: section=lifecycle nav_order=10 published=true title="Retroactive review loop" -->

This document is the normative reference for the **retroactive routing
engine** that closes the REVIEW stage of the lifecycle introduced in
[ADR-0010](adr/0010-spec-plan-review-lifecycle.md) — specifically
*Stage definitions → REVIEW*. It operationalises the requirements of
[`specs/0005-retroactive-routing-engine.md`](../specs/0005-retroactive-routing-engine.md)
and the contract layered on top by `AGENTS.md` → *Retroactive review
loop*. Every section below traces back to one of spec 0005's
requirements R1..R14.

## Finding classes and routing

Every REVIEW finding SHALL be tagged with exactly one class. Class drives the loop target.

| Finding class | Loop target | Re-spawn | Spec-PR impact |
|---|---|---|---|
| `tech` | DEV | whoever wrote the change (`developer` for code, the orchestrator for documentation, CI definitions or `trivial` work), plus `tester` if the touched surface includes test code | none |
| `arch` | PLAN | architect → the DEV team of the change | none |
| `spec` | SPECS (amended in place) | the orchestrator, with the `spec-author` skill in amend mode → the DEV team of the change; architect re-runs on MINOR or MAJOR | none: the amendment rides the implementation PR (ADR-0029) |

Rules:

- A `tech` finding describing a foldable bug is also tracked as a folded item — see *Folded bugs*.
- The loop SHALL NOT change the logbook issue (Rule A still holds).

**Termination.** The lifecycle terminates at MERGE iff a REVIEW pass verdict is APPROVE AND the pass surfaces no blocking finding AND CI is green on the head commit reviewed (ADR-0024, amending ADR-0010). Non-blocking findings are recorded in the findings ledger (#961) or a follow-up issue and never trigger another pass on their own.

**Pass cap.** REVIEW runs at most **2 passes** at `trivial`/`small` and **3** at `standard`. Beyond the cap the coordinator decides: merge with ledger entries, or escalate. A fix pass is scoped to the change since the last reviewed revision (`docs/reviewer-seat.md` → *Bounded scope from the second pass*). The max-iteration guardrail below remains the outer bound.

The REVIEW pass that reads an in-place amendment made for a `spec` finding counts toward the cap, like any fix pass. Time spent waiting on the shared-contract gate (`docs/spec-format.md` → *Shared-contract gate*) consumes no pass. Before ADR-0029 a `spec` finding was fixed outside the cap, in its own spec-PR; that exemption no longer exists.

**Max-iteration guardrail.** The loop halts after **5 iterations** (configurable in the spec frontmatter, default 5) without termination. On halt, the orchestrator posts a structured summary on the logbook issue and pages the user regardless of mode (including AUTO).

Definitions of each class, canonical and borderline examples, and the disambiguation rule (escalate upstream on tie) live in ADR-0010 → *Finding classification taxonomy*. The routing engine itself lands in issue #172.

## Deferred-findings ledger

Non-blocking findings MAY be routed to a persistent findings ledger rather than into the retroactive routing loop (see *Non-blocking conditional routing* below).

**Turnover-shaped findings — an inbound cause.** A finding a seated pass raises on a surface unchanged since that seat last examined it, carrying no statement of which condition returned that surface to scope ([`docs/reviewer-seat.md`](reviewer-seat.md) → *A finding on an unchanged surface*), SHALL be treated as non-blocking and routed here; the iteration SHALL NOT be routed to an upstream stage on its account. In INTERMEDIATE, MINIMAL and AUTO the orchestrator applies this disposition directly, as *Non-blocking conditional routing* below already requires. In FULL it is the disposition the orchestrator **presents** in that same section's per-finding triage: the user's `loop` / `ledger` / `dismiss` choice, and *Termination* condition 4's treatment of a FULL-mode loop-routed finding, are unchanged — spec 0166 R20 forbids the seat contract from removing that gate.

**Ledger shape and ownership.** The project maintains exactly one findings ledger: a pinned GitHub issue titled `📋 Findings ledger — deferred non-blocking findings` carrying the `deferred-findings-ledger` label. It serves as the single sink for all ledger-routed findings and SHALL never be closed. Each entry records the source PR number, source ticket number, finding class, a one-line summary, date routed, and the routing actor.

**Not reused for seat ledgers.** This project ledger is not reused as a reviewer-seat ledger. It is one project-wide, never-closed sink for non-blocking deferred findings across tickets, written by append. The seat ledger ([`docs/reviewer-seat.md`](reviewer-seat.md) → *Seat ledger*) is per ticket and per surface, holds blocking findings too, and is edited in place. A seat finding with status `ledger` carries the entry of this ledger in its `<ref>`, so the *Journalling* line and the seat line stay consistent.

**Journalling.** The orchestrator SHALL journal every ledger-route disposition on the active logbook issue (one line per finding: finding ref, disposition `ledger`, actor).

**Drain protocol.** The project maintainer triggers a drain pass by posting a `DRAIN` comment on the ledger issue. Each open entry is evaluated as:

- **Promote**: Finding is material; open a new ticket to address it.
- **Accept**: Finding is noted but not actionable; close entry with rationale.
- **Carry**: Finding is still relevant but not urgent; leave open.

The maintainer is the sole decision-maker for each disposition.

**Growth guardrail.** To prevent unbounded growth:

- The orchestrator posts a warning on the logbook issue when open entries exceed **10**.
- The orchestrator pages the user and blocks all further ledger-route operations when open entries exceed **20**, until a DRAIN comment is posted and at least one entry is disposed.

## Doc-only engine

The engine is **a documented procedure the orchestrator (the
`team-lead` role) follows**, not an executable script (spec 0005 R1).
Until friction on the first ten real REVIEW loops justifies otherwise,
no helper binary, no parser, no review-comment crawler ships with this
spec — the orchestrator reads the verdict, applies the rules below,
and acts. A scripted variant is a candidate follow-up tracked in
`specs/0005-retroactive-routing-engine.md` → *Out of scope*; pre-empting
it would encode guesses about a routing surface no live run has
exercised end-to-end.

The reading audience is the orchestrator. Reviewers (`architect`,
`pr-reviewer`) need only the *Class tagging discipline* section below;
`developer` and `tester` need only the *Routing matrix* row that names them.

## REVIEW launch trigger

The REVIEW stage begins the moment the implementation PR exists on the
remote. The orchestrator SHALL:

1. Apply the `iter:1` label to the implementation PR (per *Iteration
   counter — GitHub label*).
2. **Immediately** instantiate the `review/<ticket>` seat with a
   references-only brief — no pause, no prompt, no user acknowledgement
   requested. The brief's contents, and the seat's obligations, are
   defined in [`docs/reviewer-seat.md`](reviewer-seat.md); the
   `iter:1`-before-instantiation ordering above is unchanged.

The spawn sequence is mode-conditional:

| Mode | Action |
|---|---|
| **INTERMEDIATE** | Apply `iter:1` label; spawn `pr-reviewer` immediately. |
| **MINIMAL** | Apply `iter:1` label; spawn `pr-reviewer` immediately. |
| **AUTO** | Apply `iter:1` label; spawn `pr-reviewer` immediately. |
| **FULL** | Post the non-blocking start-of-iteration notification on the logbook issue (per `AGENTS.md` → *Interaction modes*); apply `iter:1` label; spawn `pr-reviewer` immediately. The notification does NOT block spawning. |

**Process violation.** Pausing after PR creation and waiting for user
input before spawning the reviewer is a process violation in
INTERMEDIATE, MINIMAL, and AUTO modes. The REVIEW loop in those modes
is fully autonomous from the moment the PR exists — no user gate fires
until the max-iteration guardrail (see *Max-iteration guardrail*) or the
final merge-authorization request (carve-outs:
[`interaction-modes.md`](interaction-modes.md) → *User-gate definition*).

**Self-healing backstop.** Step 1 above is an orchestrator obligation,
not a suggestion — but if it is ever missed and the `pr-reviewer` seat
is spawned before the `iter:1` label lands, the `pr-reviewer` skill's
own Preflight step notices the missing `iter:N` label and applies
`iter:1` itself before minting any finding identifier
(`artifacts/core/skills/pr-reviewer/SKILL.md` → *Preflight: CI status and
iteration label*, run through `scripts/iter-label.ts`). This is a second line of defense, not a relaxation of
step 1: the orchestrator SHALL still apply the label before spawning.
The two surfaces stay in lockstep per the *Routing matrix* convention
below.

## Routing matrix

The matrix below is the engine's authoritative reference. It is also
restated in condensed form in
[ADR-0010](adr/0010-spec-plan-review-lifecycle.md) → *Routing matrix*
for cross-section navigability; the duplication is intentional, and
the two surfaces SHALL stay in lockstep when either is amended.

| Class | Loop target | Re-spawn sequence | Spec-PR impact |
|---|---|---|---|
| `tech` | DEV | whoever wrote the change (`developer` for code, the orchestrator for documentation, CI definitions or `trivial` work), plus `tester` if the touched surface includes test code | none |
| `arch` | PLAN | `architect` (PLAN-author) → on revalidation, DEV team re-runs from start of the matching template (per `AGENTS.md` → *Standard Team Templates*) | none |
| `spec` | SPECS (amended in place) | the orchestrator, with the `spec-author` skill in amend mode, inside the implementation PR under review → PATCH: DEV team re-runs; MINOR or MAJOR: PLAN re-runs (fresh `architect`), then DEV team re-runs | none: no spec-PR; the amendment is committed to the implementation branch (spec 0003 → *Amendment rule*) |

An `arch` finding at REVIEW on a `standard` ticket whose plan review was
skipped (`docs/plan-review-protocol.md` → *Conditional review*) routes back
to PLAN like any other, and the revised plan is then cold-reviewed: the
orchestrator passes `--prior-review` or runs the review directly. This is
the rollback signal of spec 0277.

The re-spawn columns are minimums. Every re-spawn SHALL apply the
`security` rule from `AGENTS.md` → *Standard Team Templates →
Security rule* if the touched surface qualifies; the engine does not
override the rule, it inherits it.

**Amendment baseline reset.** When a `spec`-class finding is resolved by a
MINOR or MAJOR in-place amendment (`docs/spec-format.md` → *Amending a spec*),
the return to the PLAN stage initiates a fresh planning baseline against the
amended specification: the PLAN-revision counter resets to zero for that
subsequent iteration (per [`docs/plan-review-protocol.md`](plan-review-protocol.md)
→ *PLAN-loop cap*). A PATCH amendment returns to the DEV stage and does not reset
the counter.

## Class tagging discipline

Every reviewer finding SHALL carry exactly one `class:` field whose
value is one of `tech`, `arch`, or `spec` (spec 0005 R2). The tag is
the only signal the engine reads — without it, routing is undefined.

**Untagged-finding round-trip.** A REVIEW verdict that contains at
least one finding without a `class:` field is *malformed*. The
orchestrator SHALL NOT consume it. Instead (spec 0005 R3):

1. Post a comment on the relevant PR (implementation-PR for `tech` /
   `arch` candidates, spec-PR for `spec` candidates) explicitly
   requesting retagging, naming each unlabeled finding by its index.
2. Re-issue the verdict **from the same seat** (a fresh agent holding no
   session state, per [`docs/reviewer-seat.md`](reviewer-seat.md) →
   *Retagged verdicts*) with the retag instruction. The retag opens no
   new dossier entry, and the corrected verdict replaces the malformed
   one in the dossier.
3. **Do NOT increment the iteration counter for this pass.** A
   malformed verdict does not count as an iteration consumed against
   the max-iteration guardrail (R9). The engine refuses to penalise
   the implementation team for the reviewer's protocol violation.

The orchestrator SHALL NOT default an untagged finding to `tech` — a
silent default would conceal a reviewer defect and would drift the
loop target away from the most upstream class present.

## Routing precedence

A single REVIEW pass MAY surface findings of multiple classes. The
engine SHALL pick the **most upstream class present** and route the
entire iteration to the corresponding stage (spec 0005 R4):

```text
precedence:  spec  >  arch  >  tech
```

Findings of lower-precedence classes from the same pass SHALL NOT be
silently dropped — they SHALL be re-tagged onto the next iteration's
verdict by **the same seat's next pass** (spec 0005 R5; the seat is
defined in [`docs/reviewer-seat.md`](reviewer-seat.md)). The precedence
order above is unchanged. The engine does not parallelise multi-class
routing within a single iteration; parallelising would fan out the team
and require synchronizing N upstream re-spawns against a single PR,
which the spec-PR workflow
(spec 0003) and the plan-review protocol (spec 0004) explicitly
forbid by their one-artifact-per-stage discipline.

The disambiguation rule on a tie at SPECS time (`arch` vs `spec`,
`tech` vs `arch`) — escalate upstream — lives in ADR-0010 →
*Finding classification taxonomy*. The engine inherits it; it does
not redefine it.

## Spec-class loop — amend in place

In a `spec`-class iteration the orchestrator SHALL amend the spec with the
`spec-author` skill in **amend mode** (spec 0005 R6). The base spec is amended in place, in the implementation-PR
under review (`docs/spec-format.md` → *Amending a spec*; spec 0003 R6 and R11;
ADR-0029). No delta-spec file, delta branch or separate spec-PR is created. The
next REVIEW pass reads the amended spec together with the implementation. The
bump level sets the next step: `PATCH` returns to DEV; `MINOR` or `MAJOR` returns
to PLAN with the baseline reset of *Amendment baseline reset* above.

Re-authoring a fundamentally broken spec — status transition to
`superseded` — is **out of the loop**. It is a new-ticket path:
abandon the implementation-PR, open a fresh ticket whose SPECS stage
authors a replacement spec (frontmatter `superseded-by: <new-id>` on
the old, `superseded` on its status line). The loop owns in-place
amendments; it does not own full re-authoring.

## Spec-PR ordering guard

When an implementation branch (`feat/<NNNN>-<slug>` and siblings) is
opened against `main` while the corresponding spec-PR is still open,
the REVIEW pass on that implementation-PR SHALL emit a `class: tech`
finding citing [`docs/spec-pr-workflow.md`](spec-pr-workflow.md) →
*Ordering rule* (and
[`specs/0003-spec-pr-workflow.md`](../specs/0003-spec-pr-workflow.md) →
*Ordering rule*), and the implementation-PR SHALL NOT be retried until
the spec-PR is merged on `main`.

## Iteration counter — GitHub label

The iteration counter SHALL be persisted as a GitHub label `iter:N`
on the PR (spec 0005 R7). The label is the engine's source of truth
for "what iteration are we on" — no shadow counter in memory, no
parsing of comment timestamps, no spreadsheet.

**Which PR carries the label.** The label lives on the PR whose
content the iteration is reshaping:

- `tech`, `arch` and `spec` iterations → label on the **implementation-PR**
  (`feat/<NNNN>-<slug>` or sibling). An in-place amendment is part of that PR,
  so a `spec` finding increments `iter:N` like any other (spec 0003 R11;
  ADR-0029). No spec-PR exists to carry the label.

**Increment mechanism.** Atomic via the GitHub label API:

```sh
gh pr edit <pr-number> --add-label "iter:<N>" --remove-label "iter:<N-1>"
```

Run the command at the **start of every new iteration**, after a
verdict has been validated as well-formed (untagged-finding round-
trips do NOT increment, see *Class tagging discipline* above). The
command is idempotent against repeated invocation on the same N and
cross-session-safe by virtue of being a GitHub primitive — two
sibling orchestrators racing the same PR converge on the same label
state without coordinating through MemPalace.

**Initial label.** The `iter:1` label SHALL be applied to the PR
**before** the first reviewer is spawned — between PR creation and
reviewer launch, not after the first verdict is consumed (see
*REVIEW launch trigger* for the exact step ordering). PRs that never
need a second pass therefore carry exactly one `iter:N` label on
merge — a useful searchable signal for ticket-difficulty
retrospectives.

## Termination

The lifecycle terminates at MERGE iff all four conditions hold on
the same REVIEW pass (spec 0005 R8, as amended by spec 0162):

1. APPROVE is recognized on the `review` surface through exactly one
   of the three transports of the posting-identity fallback ladder in
   [`artifacts/core/skills/pr-reviewer/SKILL.md`](../artifacts/core/skills/pr-reviewer/SKILL.md)
   → *Post the review*, with the seat-line placement each transport
   carries per [`docs/reviewer-seat.md`](reviewer-seat.md) → *The seat
   line, and where it goes*: a formal review posted via
   `gh pr review <number> --approve` (distinct-identities rung), where
   the APPROVE review event itself is the verdict and no verdict text
   line is present or required; a plain pull-request comment
   (`gh pr comment`, shared-identity rung) whose body opens with a
   `## Verdict: APPROVE` line (level-2 heading); or a verdict recorded
   on the logbook issue (posting-denied rung), whose body likewise
   opens with a `## Verdict: APPROVE` line (level-2 heading).
2. The pass surfaces **zero blocking** findings of any class.
3. CI is **green** on the head commit reviewed. The engine SHALL
   query `gh pr checks <pr-number>` and confirm every required
   check is `pass`; pending or failing checks block termination
   regardless of the verdict text.
4. Every non-blocking finding in the pass has been disposed as **ledger** or **dismiss** (FULL: per user triage; others: auto-ledger). Non-blocking findings loop-routed by the user in FULL mode count as blocking for this purpose.

All four are necessary. An APPROVE with one blocking finding is one finding away
from termination. An APPROVE with zero blocking findings and red CI is a
reviewer who skipped the CI-status section of `pr-reviewer` →
*Preflight*; the engine SHALL flag this as a protocol violation and
re-instantiate the **same seat**. A seat's bounded reading
([`docs/reviewer-seat.md`](reviewer-seat.md) → *Bounded scope from the
second pass*) never waives this: the continuous-integration state of the
current head is inside the bound on every pass, whatever else the pass is
excused from re-examining.

## Max-iteration guardrail

The loop SHALL halt after **5 iterations** without termination (spec
0005 R9). The default is configurable per ticket via the spec
frontmatter `max-iterations` field (`docs/spec-format.md` →
*Frontmatter schema*); the engine reads the value at SPECS time and
caches it for the duration of the lifecycle.

On halt, the orchestrator SHALL:

1. Post a structured summary comment on the logbook issue. The
   summary lists, per iteration: the class routed, the role(s)
   re-spawned, the verdict outcome, and the carry-over findings (if
   any).
2. **Page the user regardless of mode** — including AUTO. The
   guardrail is the one place where AUTO breaks its
   no-user-round-trip contract: five autonomous iterations without
   convergence is the engine's signal that the ticket has crossed
   from "automation-tractable" to "needs human judgment", and the
   user is the only role that can decide the next move (abandon,
   re-scope, lift the cap, etc.).

The summary also lists the folded items (see *Folded bugs*) with their status.

The guardrail SHALL NOT auto-increment past the cap. The orchestrator
stops the loop; the user resumes it (or terminates it) explicitly.

## Non-blocking conditional routing

Reviewer findings carry an implicit *blocking* / *non-blocking*
classification: blocking findings prevent merge, non-blocking
findings are observations the reviewer surfaces without gating the
verdict. The engine routes non-blocking findings conditionally on
the lifecycle's interaction mode (spec 0005 R10):

| Mode | Non-blocking finding handling |
|---|---|
| **FULL** | The orchestrator SHALL present every non-blocking finding to the user. The user SHALL choose per finding: **loop** (routed into the retroactive loop via the blocking matrix), **ledger** (routed to the findings ledger), or **dismiss** (journalled in the logbook and left unactioned). |
| **INTERMEDIATE** | The orchestrator SHALL route every non-blocking finding to the **ledger** by default. No user gate SHALL fire. |
| **MINIMAL** | Same as INTERMEDIATE — the orchestrator SHALL route to the ledger by default; no user gate SHALL fire. |
| **AUTO** | Same as MINIMAL — the orchestrator SHALL route to the ledger by default; no user gate SHALL fire. |

On a bug-type issue, a non-blocking finding that meets the fold tests of
*Folded bugs* is folded rather than sent to the ledger; one that fails them
follows the table above unchanged.

The asymmetry reflects the lifecycle's gating philosophy: only FULL
keeps the user in the loop during REVIEW and gives the user the last
word on scope; every other mode delegates scope to the engine and
routes every signal through the matrix so that termination genuinely
means "no work left", not "no work the engine bothered to do".

## Folded bugs

Spec 0286; the rule and fold tests live in `docs/logbook-issues.md` → *Rule D*.

- **Findings.** A `tech` finding raised by a REVIEW pass keeps its route (loop
  to DEV; matrix, class set and precedence unchanged). When it describes a bug
  meeting the fold tests, the orchestrator also records it as a folded item
  cross-referencing the finding identifier, so one defect is traceable on both
  surfaces. Folding never changes the finding class, the logbook issue, or the
  stage a finding routes to.
- **Iterations.** Fixing a folded bug found before the first REVIEW pass
  consumes no iteration. One found by a REVIEW pass is fixed inside the
  iteration its finding already opened and counts under `iter:N`. The cap is
  neither raised nor reset by folding.

## Worked example — PR #183 iteration 2

The closest live fixture is the second iteration of PR #183 (the
plan-format ticket, issue #169), where the cold review surfaced three
non-blocking findings under `INTERMEDIATE` mode. Under the model as
amended for #288, INTERMEDIATE fires no REVIEW gate, so the engine
routes all three findings into the loop using the same precedence
matrix as blocking findings — none are presented to the user for a
keep-or-defer decision. Had the same findings surfaced under `FULL`,
the orchestrator would instead present them for a bounded per-pass
triage and route only the ones the user accepts (per the table above).

The fixture predates this spec's `iter:N` label convention — the
label was not applied retroactively — so readers should treat the
example as a *retrofit* ("had the engine existed, here is how it would
route today") rather than a literal record of label state.

- <https://github.com/crewrig/crewrig/pull/183>

## Cross-references

- Spec 0005 — [`specs/0005-retroactive-routing-engine.md`](../specs/0005-retroactive-routing-engine.md).
- ADR-0010 — [`docs/adr/0010-spec-plan-review-lifecycle.md`](adr/0010-spec-plan-review-lifecycle.md), specifically *Stage definitions → REVIEW* and *Finding classification taxonomy*.
- Plan format and review protocol — [`docs/plan-format.md`](plan-format.md) and `AGENTS.md` → *Plan review protocol*.
- Spec format and amendment rules — [`docs/spec-format.md`](spec-format.md).
- Spec-PR workflow — [`specs/0003-spec-pr-workflow.md`](../specs/0003-spec-pr-workflow.md) and `AGENTS.md` → *Spec-PR workflow*.
- Team Communication Rule 4 — `AGENTS.md` → *Agent Team Protocol → Team Communication*.
- Folded bugs — [`docs/logbook-issues.md`](logbook-issues.md) → *Rule D* and [`specs/0286-fold-bugs-into-originating-issue.md`](../specs/0286-fold-bugs-into-originating-issue.md).
- Reviewer seat contract — [`docs/reviewer-seat.md`](reviewer-seat.md) and [`specs/0166-stable-reviewer-seat.md`](../specs/0166-stable-reviewer-seat.md).
