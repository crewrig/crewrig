<!-- Extracted from AGENTS.md. Cross-references to other sections refer to AGENTS.md. -->

# Interaction modes

<!-- crewrig-doc: published=false -->

## Modes and Rules

The lifecycle runs in one of four modes. Mode controls *user gating*, not stage execution — every mode runs all four stages, except that SPECS is skipped for issue-only tickets of the no-spec kind (ADR-0024; see `docs/spec-pr-workflow.md`).

| Mode | SPECS | PLAN | REVIEW loop |
|---|---|---|---|
| **FULL** | user interactive + validation | user interactive + validation | user notified at each iteration |
| **INTERMEDIATE** | user interactive + validation | user interactive + validation | autonomous |
| **MINIMAL** | user interactive + validation | autonomous | autonomous |
| **AUTO** | LLM-authored, no user gate | autonomous | autonomous |

Rules:

- Default mode is **INTERMEDIATE**.
- The REVIEW loop ends on a pass with no blocking finding, capped at 2 passes (`trivial`/`small`) or 3 (`standard`); a non-blocking finding is fixed in the pull request by default and is not a gate (ADR-0024; [`retroactive-loop.md`](retroactive-loop.md) → *Non-blocking conditional routing*).
- In FULL mode, the orchestrator MUST post a notification on the logbook issue at the start and end of every REVIEW iteration. "Notify" is non-blocking; it does not gate the next iteration.

The mode-driven engine — argument parsing, gate enforcement, user notification surface — lands in #173.

## User-gate definition

A **user gate** is defined narrowly as one of two actions:

1. An **artifact-validation gate** — presenting a spec, a plan, or a set
   of REVIEW findings to the user for a validation decision — realised
   through the `user-validate` skill. The skill dispatches to the
   configured backend; the default-floor (`internal`) backend realizes the
   gate as a call to `AskUserQuestion` (or the equivalent interactive
   prompt exposed by the host CLI), while an opt-in backend such as
   `plannotator` realizes it as a rich browser review. Agents invoke the
   skill; they do NOT call `AskUserQuestion` directly to realise such a
   gate.
2. The pre-merge authorization request mandated by *Branching
   Strategy* — the explicit "may I merge?" question the agent MUST
   ask JUST BEFORE every merge: `gh pr merge` on a base without a queue,
   the enqueue on a queue-protected base, where the answer binds to the
   head SHA asked about (`expectedHeadOid`); a new commit needs a new ask
   unless a standing authorisation applies (a same-SHA re-enqueue follows
   [`merge-queue.md`](merge-queue.md) → *Re-enqueue rule*). This is a distinct
   action-authorization, NOT an artifact-validation gate, and is NOT
   realised through the `user-validate` skill.

Both gates **block** agent execution until the user responds. Nothing
else does. **A prose question or status message directed at the user is
NOT a gate, even when it ends with `?`. The host CLI's text-output
guidance biases toward prose communication; that bias does NOT override
this contract. Every INTERMEDIATE or FULL mode artifact-validation gate
SHALL NOT be realised as a bare prose question — it MUST be realised
through the `user-validate` skill.**

The following outputs are explicitly **NOT** user gates and
SHALL NOT pause the agent:

- Logbook comments (per *Logbook Issues → Rule B*) — informational.
- Progress messages and intermediate `SendMessage` traffic between
  teammates — coordination, not consent.
- Idle notifications, status pings, and harness-level events —
  observational.
- ADR drafts, plan comments, review verdicts posted to a PR or issue
  — artifacts of stage execution, audited asynchronously.

The mode table above governs only the two gating actions. Whether the
agent posts ADRs, plan comments, or REVIEW iteration notices in a
given mode is fixed by the lifecycle contract (ADR-0010), independent
of mode.

**Shared-contract amendment gate.** An in-place amendment that changes a shared
contract (ADR-0024 criteria) is gated before the REVIEW pass that reads it
(`docs/spec-format.md` → *Shared-contract gate*; spec 0003 R13). In `FULL`,
`INTERMEDIATE` and `MINIMAL` the gate is a `user-validate` artifact gate on the
spec diff, naming the amended spec and its requirement ids. In `AUTO` no
artifact gate runs, and the merge-authorization request names the amended spec
and its requirement ids instead. The gate does not replace the merge-authorization
gate of the implementation-PR that carries the amendment.

**Narrow discharge carve-out.** A SPECS-stage content-approval — the
artifact-validation gate (realised through the `user-validate` skill) that
validates a spec's content — of spec content that becomes a
**one-file spec-PR** (per the Spec-PR workflow *one-file rule*: exactly one
new file, no other edits) merging that content **unchanged** discharges the
pre-merge merge-authorization gate for that spec-PR. The orchestrator SHALL
NOT fire a second merge-authorization request for such a spec-PR, because
the artifact merged to `main` is the identical, unchanged artifact the
content-approval already approved. The lifecycle-metadata transition
(`status: draft` to `status: approved` and `interaction-mode`) mandated by `docs/spec-format.md` is
explicitly NOT a content change (which covers the spec body and non-status frontmatter) and does NOT forfeit this
merge-authorization discharge. The same holds for the ready transition
(`gh pr ready`, `glab mr update --ready`; run `task ci:pre-ready` first, see
[`pre-push-guard.md`](pre-push-guard.md)) that follows the status flip: it is
lifecycle metadata, not a content change (`docs/spec-pr-workflow.md` →
*Draft-PR procedure*). This discharge is deliberately narrow —
it is not a general waiver of the gate. It does **not** apply in `AUTO`,
where no SPECS-stage content-approval gate runs to discharge it, so the
merge-authorization request there still fires and remains the sole approval
event. And the merge-authorization gate stays mandatory and separate for
every merge the carve-out does not cover — implementation-PRs (a shared-contract
amendment inside one included) and every non-spec-PR merge.

**Standing-authorisation carve-out.** A merge MAY proceed with no
just-before ask when the owner gave, in advance, an explicit **standing
merge authorisation** naming the tickets or batch it covers, for the current
run only. It is never implied, never carries to another run, and never covers
a ticket the owner did not name. Three conditions always apply, whether or
not the owner restates them: the latest review pass has no blocking finding
(for which head: [`retroactive-loop.md`](retroactive-loop.md) → *Termination*),
every required check is green, and the branch is up to date with `main`. On
a queue-protected base (`ci/queue-protected-bases.txt`, today `main`) the
three become exactly: no blocking finding in the latest review pass
(same head rule), `ci-result` green on the ready head, and the queue run green (forge-enforced);
`release/**` and every other base keep the three conditions above. The authorisation binds to the head SHA, and the
gated act is the enqueue; a same-SHA re-enqueue after an ejection follows
[`merge-queue.md`](merge-queue.md) → *Re-enqueue rule*, and a standing
authorisation MAY name re-enqueues after ejection. The owner MAY add
conditions, never remove one. The merge proceeds only when
every condition holds at merge time; if any is unmet, the just-before ask
applies to that merge. The coordinator relays the authorisation verbatim in
the worker brief, without widening or adding to it; the owner authored the
scope, so the relay is not permission laundering. A denied merge is retried
once, then escalated to the owner, never delegated. Without such an
authorisation the just-before rule applies unchanged in every mode, `AUTO`
included: `AUTO` never implies one. The rationale is recorded in
[ADR-0026](adr/0026-allow-a-standing-merge-authorisation-given-in-advance.md).

**Feedback-conforming revision carve-out.** This carve-out is scoped
explicitly to an **artifact-validation gate** (kind 1 above). When
such a gate returned feedback and the artifact is revised, and every
change in the revision is attributable to that gate's own feedback
with no other normative change, the same gate SHALL NOT fire again on
the revised artifact. When any change is not attributable to the
feedback, or attribution is uncertain, the gate SHALL fire again on
the full artifact — the conservative default (R6 of spec 0138). This
carve-out does **not** reach the pre-merge merge-authorization gate
(kind 2 above) — defined above as "a distinct action-authorization,
NOT an artifact-validation gate" — so the *Notes on the matrix* claim
that the gate is waived only by the two carve-outs (the one-file
spec-PR discharge and the standing authorisation) stays true, and
*Branching Strategy* in `AGENTS.md` is neither weakened nor touched.

These clauses bound the plan's size and the loop's length; they remove no item from the reviewer's checklist at any tier.

## Behavioral contract per (mode × stage) cell

Each cell below names precisely the user gates the orchestrator SHALL
fire while running that stage in that mode. "—" means no gate; the
stage runs autonomously and the user is informed (if at all) only via
non-blocking artifacts (logbook comments, PR/spec-PR diffs to audit
post hoc).

| Stage \ Mode | FULL | INTERMEDIATE | MINIMAL | AUTO |
|---|---|---|---|---|
| **SPECS** | `AskUserQuestion` per interview turn during `spec-author`; the SPECS-stage content-approval of the spec content discharges the resulting one-file spec-PR's merge-authorization gate (see *User-gate definition*), so no second ask fires for it. | `AskUserQuestion` per interview turn during `spec-author`; the SPECS-stage content-approval of the spec content discharges the resulting one-file spec-PR's merge-authorization gate (see *User-gate definition*), so no second ask fires for it. | `AskUserQuestion` per interview turn during `spec-author`; the SPECS-stage content-approval of the spec content discharges the resulting one-file spec-PR's merge-authorization gate (see *User-gate definition*), so no second ask fires for it. | No interview gate (spec authored autonomously); merge-authorization gate before merging the spec-PR — no SPECS-stage content-approval runs to discharge it. |
| **PLAN** | Validate the plan comment through the `user-validate` skill before DEV starts; the second `architect` cold-review, when the plan-review script requires it (`docs/plan-review-protocol.md` → *Conditional review*), remains autonomous. | Validate the plan comment through the `user-validate` skill before DEV starts; the second `architect` cold-review, when the plan-review script requires it (`docs/plan-review-protocol.md` → *Conditional review*), remains autonomous. | — (plan authored autonomously, cold-reviewed autonomously when the plan-review script requires it; DEV starts on APPROVE or a recorded skip without user prompt). | — (plan authored autonomously, cold-reviewed autonomously when the plan-review script requires it). |
| **DEV** | Merge-authorization gate before merging the implementation-PR. A shared-contract amendment inside it passes the *Shared-contract amendment gate* before the REVIEW pass that reads it. | Merge-authorization gate before merging the implementation-PR. A shared-contract amendment inside it passes the *Shared-contract amendment gate* before the REVIEW pass that reads it. | Merge-authorization gate before merging the implementation-PR. A shared-contract amendment inside it passes the *Shared-contract amendment gate* before the REVIEW pass that reads it. | Merge-authorization gate before merging the implementation-PR; a shared-contract amendment inside it is named in that request by spec and requirement ids. |
| **REVIEW** | Non-blocking notification posted on the logbook issue at the start and end of every iteration (per the FULL-mode rule above), **plus** a bounded triage of the non-blocking findings of each pass realised through the `user-validate` skill (spec 0006 R10 / spec 0005 R10 FULL branch). That triage is the sole REVIEW-loop gate. | — (loop runs autonomously; iteration count visible via the `iter:N` PR label). | — (loop runs autonomously). | — (loop runs autonomously; halt at max-iteration guardrail pages the user per *Retroactive review loop*). |

Notes on the matrix:

- The merge-authorization gate is **mandatory and un-waived for every
  merge the two carve-outs do not cover**: in every mode, including AUTO,
  the agent MUST ask the user before any merge or enqueue of an
  implementation-PR (a shared-contract amendment inside one included), or any
  other non-spec-PR — *Branching Strategy* is not
  waivable for those merges. Only two carve-outs, both defined under
  *User-gate definition*, admit a merge with no just-before ask: (a) a
  one-file spec-PR's discharge by a prior SPECS-stage content-approval of
  the identical, unchanged spec content, which does not apply in AUTO,
  where no content-approval runs to discharge it; and (b) the owner's
  explicit standing merge authorisation under its three always-applying
  conditions, which `AUTO` never implies. Neither carve-out, nor both
  together, is a general waiver of the gate.
- FULL-mode REVIEW notifications are non-blocking — posting them does
  not pause the loop. The one FULL-mode REVIEW gate is the bounded
  non-blocking-finding triage realised through the `user-validate` skill
  (spec 0006 R10), under which only FULL consults the user on optional
  findings; INTERMEDIATE, MINIMAL, and AUTO fire no REVIEW gate. The
  per-iteration notifications themselves are not gates.
- The max-iteration guardrail (*Retroactive review loop*) pages the
  user in **every** mode, including AUTO. That paging is a gate by
  exception — the loop has halted and the user must decide whether
  to relax the iteration cap, accept the partial work, or close the
  ticket. It is not part of the steady-state matrix above.
