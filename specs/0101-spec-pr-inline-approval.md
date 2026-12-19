---
id: "0101"
slug: spec-pr-inline-approval
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 610
version: 2.0.0
---

# Record a spec's `draft` → `approved` transition in its own spec-PR

## Intent

A contributor who has just secured approval to merge a specification pull
request should see that specification land on `main` already carrying its
`approved` status, rather than land as a `draft` and then require a second,
metadata-only pull request to flip it to `approved`. Today the format
contract treats every status transition — including the very first one,
`draft` → `approved` — as an edit made to an already-merged spec, which
forces that first transition to become a separate follow-up pull request:
a single spec-approval event then costs two pull requests, two merge
authorizations, and two worktrees. That second pull request records a
decision that was already made, because the merge-authorization request
that every interaction mode fires before a spec-PR merges is itself the
approval event. This spec closes the gap so that the `draft` → `approved`
transition is recorded together with the spec-PR it approves, a merged
specification is never at once merged and still `draft`, and no second
pull request is needed to record a spec's approval.

## Requirements

1. `docs/spec-format.md` SHALL be amended so that its *Recording a status
   transition* section distinguishes the `draft` → `approved` transition
   from every other status transition, and states that the
   `draft` → `approved` transition is recorded together with the spec-PR
   that introduces the spec, not as an edit to an already-merged spec.
2. The amended *Recording a status transition* section SHALL state that
   when a spec-PR is merged to `main`, the merged spec file carries
   `status: approved` at the moment it lands on `main`, so a merged
   specification is never simultaneously merged and still `draft`.
3. The amended *Recording a status transition* section SHALL state that a
   separate, post-merge, metadata-only pull request SHALL NOT be required
   to carry out the `draft` → `approved` transition.
4. The `draft` → `approved` rule SHALL apply in all four interaction
   modes — `FULL`, `INTERMEDIATE`, `MINIMAL`, and `AUTO` — in the sense
   that every mode has a real approval event whose grant the recorded
   `approved` status reflects; which user gate constitutes that approval
   event, however, is mode-dependent. In `FULL`, `INTERMEDIATE`, and
   `MINIMAL` the approval event is the SPECS-stage content-approval gate,
   and that same content-approval — because the spec content it approves
   becomes a one-file spec-PR that merges unchanged — discharges the
   merge-authorization request for that spec-PR, so no second
   merge-authorization ask is fired. In `AUTO`, where no SPECS-stage
   content gate runs, the approval event is the merge-authorization
   request, which still fires and remains the sole approval event. The
   rule is thus mode-independent in effect — no mode lacks a real
   approval decision to record — while the gate that constitutes the
   approval event differs by mode.
5. The amended section SHALL require that the `draft` → `approved`
   transition be recorded only after the approval event has been secured
   — where "the approval event" is whichever gate constitutes it under
   Requirement 4 (the SPECS-stage content-approval gate in
   `FULL`, `INTERMEDIATE`, and `MINIMAL`; the merge-authorization request
   in `AUTO`) — so that a spec's recorded `approved` status always
   reflects an approval decision that has actually been made and never
   one presumed ahead of that approval.
6. The `draft` → `approved` transition recorded in the spec-PR SHALL stay
   metadata-only in the sense the *Recording a status transition* section
   already defines: it SHALL set `status` to `approved` and, when
   `interaction-mode` was omitted while the spec was `draft`, SHALL set
   `interaction-mode` to the mode the spec was qualified under (as the
   frontmatter schema already requires of any `approved` spec), and it
   SHALL NOT alter the spec's normative body content, `id`, `slug`, or
   `version`.
7. The *Lifecycle states* table's `approved` row SHALL be made consistent
   with the amended rule: it SHALL NOT retain or introduce any wording
   implying that the `draft` → `approved` transition requires a separate
   post-merge pull request, and its accompanying-artifact entry SHALL make
   explicit that the merged spec-PR's own commit carries the `approved`
   status.
8. The amendment SHALL leave every status transition other than
   `draft` → `approved` — in particular `approved` → `implemented`,
   `→ superseded`, and `→ archived` — recorded as a post-merge
   metadata-only edit, because each of those is triggered by a genuinely
   later, separate event and cannot be folded into the spec-PR that
   introduces the spec.
9. `docs/interaction-modes.md` → *User-gate definition* SHALL state
   that a SPECS-stage content-approval — the content-approval user
   gate (the `AskUserQuestion` / `user-validate` validation of a spec's
   content) — of spec content that becomes a one-file spec-PR (per the
   Spec-PR workflow *one-file rule*: exactly one new file, no other edits)
   merging that content unchanged SHALL discharge the pre-merge
   merge-authorization gate for that spec-PR. The orchestrator SHALL NOT
   fire a second merge-authorization request for such a spec-PR, because
   the artifact merged to `main` is the identical, unchanged artifact the
   content-approval already approved.
10. The "invariant across modes … not waivable" notes under the
    *Behavioral contract per (mode × stage) cell* matrix in
    `docs/interaction-modes.md` SHALL be reconciled with the R9 and R15
    carve-outs: they SHALL state that the merge-authorization gate is
    mandatory and un-waived for every merge the two carve-outs do not
    cover, admitting only (a) the R9 discharge of a one-file spec-PR and
    (b) the R15 standing authorisation under its R16 conditions. The
    reconciliation SHALL NOT present either carve-out, or both together,
    as a general waiver of the gate.
11. In `AUTO` mode the merge-authorization gate for a spec-PR
    SHALL still fire, because no SPECS-stage content-approval gate runs in
    `AUTO` and therefore nothing discharges it; in `AUTO` the
    merge-authorization request remains the sole approval event for the
    spec-PR.
12. The merge-authorization gate SHALL remain mandatory and
    separate for every pull request the R9 carve-out does not cover — in
    particular implementation-PRs, any spec amendment whose content changed
    after its own content-approval, and every non-spec-PR merge — because
    none of these merges an artifact that a prior content-approval has
    provably approved unchanged.
13. `AGENTS.md` → *Branching Strategy* SHALL carry a pointer
    only to the `docs/interaction-modes.md` → *User-gate definition*
    carve-outs, so a reader finds both the one-file spec-PR exception and
    the standing authorisation; the normative text lives in the `docs/`
    file.
14. `docs/spec-format.md` → *Recording the initial `draft` →
    `approved` transition* SHALL be kept coherent with the approval-event
    model of Requirement 4: its invariant that the
    transition is recorded only after the approval has been granted SHALL
    reference the approval event as whichever gate constitutes it per
    Requirement 4 — the SPECS-stage content-approval gate in `FULL`,
    `INTERMEDIATE`, and `MINIMAL`; the merge-authorization request in
    `AUTO` — rather than the merge-authorization request unconditionally,
    while preserving the invariant that a spec's `approved` status is never
    recorded ahead of a real approval decision. This requirement states
    the coherence (the WHAT) and SHALL NOT prescribe the exact
    `docs/spec-format.md` wording (the HOW, left to the implementation).
15. `docs/interaction-modes.md` → *User-gate definition* SHALL state
    that a merge, or on a queue-protected base the enqueue, MAY proceed with no just-before ask when the owner gave,
    in advance, an explicit **standing merge authorisation** naming the
    tickets or batch it covers, for the current run only. It SHALL never be
    implied, never carry to another run, and never cover a ticket the owner
    did not name.
16. Three minimum conditions SHALL always apply, whether or not the
    owner restates them. On a base that is not queue-protected (a base
    absent from `ci/queue-protected-bases.txt`, `release/**` included) they
    are: the latest review pass has no blocking finding, every required
    check is green, the branch is up to date with its base. On a
    queue-protected base (today `main`) they are: no blocking finding in the
    latest review pass, `ci-result` green on the ready head, and the queue
    run green (enforced by the forge, not by the agent). On a queue-protected
    base the authorisation binds to the head SHA it was given for: a new
    commit on the branch ends its coverage. The owner MAY add conditions,
    never remove one. The merge, or on a queue-protected base the enqueue,
    SHALL proceed only when every condition holds at that time; if any is
    unmet, the just-before ask applies to that merge or enqueue.
17. The coordinator SHALL relay the authorisation verbatim in the
    worker brief, without widening or adding to it; that relay is not
    permission laundering, because the owner authored the scope. A denied
    merge or enqueue SHALL be retried once, then escalated to the owner, never
    delegated.
18. Absent such an authorisation the just-before rule SHALL apply
    unchanged in every mode, `AUTO` included; `AUTO` SHALL NOT itself imply
    one. The normative text SHALL be tool-agnostic and name no
    orchestration tool.
19. `docs/agent-team-protocol/orchestrator.md` (*Batch merge approvals*,
    which says standing authorisation is out of scope and tracked in
    #1984) SHALL describe the pre-authorised path and point to
    `docs/interaction-modes.md` for the normative text. A short ADR SHALL
    record the decision and the rejected alternatives: a per-PR
    just-before permission and a batched just-before permission.

## Scenarios

**Scenario:** A spec-PR lands already approved with no follow-up pull request

```text
Given a spec-PR authored in INTERMEDIATE mode with `status: draft`
And   the merge-authorization gate for that spec-PR has been granted
When  the spec-PR is merged to `main` with its `draft` → `approved`
      transition recorded in the same commit
Then  the merged spec file on `main` carries `status: approved`
And   no separate post-merge status-transition pull request is opened for
      that transition
```

**Scenario:** In AUTO mode the spec-PR merge-authorization gate still
fires and is the approval event

```text
Given a spec-PR authored autonomously in AUTO mode with status draft
And   no SPECS-stage content-approval gate ran to discharge it, so the
      merge-authorization request still fires and is granted for that
      spec-PR
When  the spec-PR is merged to main
Then  the merged spec file carries status approved, recorded in the
      spec-PR's own commit, exactly as in the other three modes
And   no separate post-merge status-transition pull request is required
```

**Scenario:** Recording approval before the merge gate is a violation

```text
Given a spec-PR still awaiting its merge-authorization gate, with
      `status: draft`
When  an agent sets the spec's frontmatter to `status: approved` before
      that gate has been granted
Then  the change is a violation, because a recorded `approved` status must
      reflect an approval decision that has actually been made, not one
      presumed ahead of the authorization
```

**Scenario:** A content-approved one-file spec-PR merges with no second
merge-authorization ask

```text
Given a spec-PR authored in INTERMEDIATE mode that carries exactly one
      new spec file and no other edit (the Spec-PR workflow one-file rule)
And   the SPECS-stage content-approval gate has approved that spec content
When  the orchestrator moves to merge the spec-PR, whose merged content is
      identical to the approved content
Then  the prior content-approval discharges the merge-authorization gate
      for that spec-PR
And   the orchestrator does not fire a second merge-authorization ask, and
      the spec lands on main carrying status approved
```

**Scenario:** An implementation-PR still requires its own
merge-authorization ask

```text
Given an implementation-PR whose content was authored and reviewed after
      any PLAN-stage approval, not covered by a content-approval of its
      identical merged content
When  the orchestrator moves to merge that implementation-PR
Then  the merge-authorization gate fires as normal
And   the R9 spec-PR discharge does not apply, because no prior
      content-approval provably approved this PR's merged content unchanged
```

**Scenario:** A merge covered by a standing authorisation proceeds

```text
Given the owner authorised tickets A and B for this run on condition of no
      blocking finding, green checks and a branch up to date with its base
      (non-queue base; the queue-protected variant is the next scenario)
And   the coordinator relayed that text verbatim in the worker brief
When  the PR for ticket A meets all three conditions at merge time
Then  it merges with no just-before ask
```

**Scenario:** An enqueue covered by a standing authorisation proceeds on a queue-protected base

```text
Given the owner authorised ticket A for this run, and the PR for ticket A
      targets a queue-protected base (main)
And   the authorisation was given for head SHA S
When  the PR is ready, its latest review pass has no blocking finding, and
      ci-result is green on its ready head S
Then  the session that holds the authorisation enqueues the PR with no
      just-before ask
And   the queue run, enforced by the forge, is the third condition
```

**Scenario:** A new commit ends the authorisation's coverage on a queue-protected base

```text
Given a standing authorisation bound to head SHA S for a PR on a
      queue-protected base
When  a new commit moves the head of that PR to SHA T
Then  the authorisation does not apply to T
And   the coordinator asks the owner just before the enqueue
```

**Scenario:** An unmet condition restores the just-before ask

```text
Given a standing authorisation covering ticket A under the three conditions
      (on a non-queue base, up to date with its base)
When  the PR for ticket A is behind its base, or, on a queue-protected base,
      ci-result is not green on its ready head
Then  the authorisation does not apply and the coordinator asks the owner
      just before merging or enqueuing
```

**Scenario:** AUTO mode alone never authorises a merge

```text
Given a run in AUTO mode and no standing authorisation from the owner
When  a PR is ready to merge
Then  the just-before ask fires unchanged
```

**Scenario:** A denied authorised merge is retried once then escalated

```text
Given a merge, or an enqueue on a queue-protected base, covered by a
      standing authorisation is denied
When  the single retry is denied again
Then  the coordinator escalates to the owner and delegates the merge to no
      other agent
```

## Out of scope

- Any change to a status transition other than `draft` → `approved`. The
  `approved` → `implemented`, `→ superseded`, and `→ archived` transitions
  remain post-merge metadata-only edits, each triggered by a genuinely
  later, separate event (an implementation PR merging, a superseding spec
  landing, a ticket closed without implementation) that cannot be folded
  into the spec-PR that introduces the spec.
- Any change to the append-only rule that freezes a merged spec's
  normative content. The `draft` → `approved` fold is a lifecycle-metadata
  transition, not a normative-content edit; the immutability of
  `## Intent`, `## Requirements`, `## Scenarios`, `## Out of scope`,
  `## Open questions`, `id`, and `slug` after merge is untouched.
- Any change to the delta-spec convention. Corrections to a merged spec's
  normative content still chain through delta-spec files; nothing here lets
  a normative change ride along with the status flip.
- Any change to the `spec-author` skill's behavior of writing
  `status: draft` on first write. The spec is authored `draft` and stays
  `draft` throughout authoring and review; only the merge that approves it
  records `approved`.
- Any change to the *form* of the merge-authorization gate itself, or
  to the `interaction-mode` frontmatter semantics. This spec does
  alter *when* the merge-authorization gate fires for a one-file
  spec-PR — in `FULL`, `INTERMEDIATE`, and `MINIMAL` a prior
  SPECS-stage content-approval of the identical, unchanged spec content
  discharges it, so it is not fired a second time — but it leaves the
  gate's form unchanged, leaves it mandatory and un-discharged for every
  merge the carve-outs do not cover, and still sets `interaction-mode`
  at the `approved` transition only to satisfy the existing frontmatter
  schema.
- Any change to the spec-PR *one-file rule* or the *independence rule* in
  `docs/spec-pr-workflow.md`. The spec-PR still introduces exactly one spec
  file; recording the status in that same file adds no second file, and the
  independence of the spec-PR from its implementation-PR is unaffected.
- New tooling or automated enforcement — for example, a linter check that a
  merged spec-PR carries `status: approved`. This spec amends the written
  process contract only; whether tooling later enforces the rule is a
  separate concern.
- Any change to how the approval is recorded in the logbook. The logbook
  comment recording the approval (per the *Lifecycle states* table) is
  unchanged; only the spec file's own `status` metadata moves into the
  spec-PR.
- The broader framing under which any content-approval whose precise
  ask names an unchanged artifact would discharge the
  merge-authorization gate. That generalization was considered and
  rejected: only the one-file spec-PR case guarantees the merged
  artifact is provably identical to the approved one, so the discharge
  is deliberately limited to it and is not extended to
  implementation-PRs or any other non-spec-PR merge.
- Any CI check, linter rule, or git hook that enforces the discharge
  carve-out or the standing authorisation. This spec amends the written
  behavioral contract only; whether tooling later enforces them is a
  separate concern. The R9 discharge is likewise unchanged by the R15
  standing authorisation. Spec `0006` R3 defines the user gate as the
  request "JUST BEFORE every merge"; it needs **no reconciliation**: it
  names the gate, *when* it fires is owned by `docs/interaction-modes.md`
  (as already with R9), and `0006` is immutable.
- Any change to the Spec-PR workflow *one-file rule*, *ordering rule*,
  or *independence rule* in `docs/spec-pr-workflow.md` beyond
  referencing the one-file rule as the precondition that makes the
  merged spec-PR content provably identical to the approved content.
- Retroactive relabeling or re-processing of the already-merged
  spec-PRs that exhibited this friction during authoring — `#657`,
  `#659`, and `#661`. This spec changes the forward process only.
- Whether the normative carve-out text canonically lives in
  `AGENTS.md` § *Interaction modes* or in the extracted
  `docs/interaction-modes.md` (whose header records it as "Extracted
  from AGENTS.md"). That placement is a HOW detail for the PLAN and DEV
  stages; this spec requires only that the carve-out be normative in
  the `docs/` file and pointed to from `AGENTS.md`.
- Any amendment to specs 0026 or 0037. Both mention the
  merge-authorization gate's invariance only in their own *Out of
  scope* sections — non-normative historical scope boundaries, not
  requirements — and spec 0037's statement that `AUTO` keeps the
  pre-merge gate stays true under this spec. They are deliberately not
  amended, so a REVIEW pass SHALL NOT raise a spec-class finding on
  their unchanged invariance mentions.
- Any amendment to this spec's own `## Open questions` section. Its
  note that "the rule is mode-independent … the merge-authorization
  gate that constitutes the approval event is itself invariant across
  all four modes" records the authoring-time reasoning; Requirement 4 is
  the operative statement of the approval-event model.

## Open questions

None outstanding. Two decisions were resolved during authoring rather than
left open: (1) the rule is mode-independent — it was tempting to condition
it on solo-authorship or `AUTO`, but the merge-authorization gate that
constitutes the approval event is itself invariant across all four modes
(`AUTO` included), so no mode lacks a real approval event to record, and a
mode-conditional rule would have no coherent basis; (2) the obligation is a
`SHALL`, not a `MAY`, because a permissive rule would let the two-PR
overhead recur and would tolerate a merged-but-`draft` spec, a state the
*Lifecycle states* table already contradicts by triggering `approved` on
the merge itself.
