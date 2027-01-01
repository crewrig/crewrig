# Specification format

<!-- crewrig-doc: section=reference nav_order=20 published=true title="Specification format" -->

This document defines the normative file format for the SPECS stage of
the lifecycle introduced in
[ADR-0010](adr/0010-spec-plan-review-lifecycle.md). It is the contract
that every spec under `/specs/` SHALL satisfy and that downstream
tooling (the `spec-author` skill in issue #168, the routing engine in
issue #172, the future spec linter) will rely on.

A spec exists only for a change that alters behaviour observable by a CrewRig user
or adopter, or a contract shared across components or CLIs (ADR-0024). Component
content changes, bundled scripts implementing an existing contract, eval cases and
bug fixes restoring documented behaviour have no spec: the issue is the contract.

The format is intentionally minimal: YAML frontmatter for machine-read
fields, Markdown body for human-read content, a fixed set of mandatory
sections so a reviewer always knows where to look.

## Frontmatter schema

Every spec file SHALL open with a YAML frontmatter block delimited by
`---` lines. Fields are listed below with their type, cardinality, and
constraints. Unknown fields are tolerated by the format but SHOULD NOT
be introduced without first amending this document.

| Field | Type | Required | Constraint |
|---|---|---|---|
| `id` | string | yes | `<NNNN>` zero-padded to four digits, monotonic, allocated by the ticket creator. Must match the filename prefix. |
| `slug` | string | yes | kebab-case, ASCII, no leading/trailing hyphen. Must match the filename slug. |
| `status` | enum | yes | One of `draft`, `approved`, `implemented`, `archived`, `superseded`. |
| `complexity` | enum | yes | One of `trivial`, `small`, `standard`, `large`. Must match an ADR-0010 complexity tier. |
| `interaction-mode` | enum | from `approved` onward | One of `FULL`, `INTERMEDIATE`, `MINIMAL`, `AUTO`. Must match an ADR-0010 interaction mode. MAY be omitted in `draft`, in which case the value defaults to `INTERMEDIATE`; SHALL be present explicitly once the spec reaches `approved`. |
| `related-issue` | integer | yes | The GitHub issue number this spec qualifies (the logbook anchor, per `AGENTS.md` → *Logbook Issues → Rule A*). |
| `version` | semver | yes | Starts at `1.0.0` on the initial spec. Every content change bumps it per SemVer, in the same change (*Amending a spec*). |
| `max-iterations` | integer | no | Overrides the ADR-0010 default of 5. Bounded `[1, 20]` inclusive. Omit to inherit the default. |
| `superseded-by` | string | conditional | Required when `status: superseded`, prohibited otherwise. Value is the `id` of the spec that supersedes this one. |
| `unsecured-id` | boolean | no | **Absent by default, and carries meaning only when present and `true`.** Marks a spec whose `id` was allocated locally but never secured on the reference repository — the fallback of `specs/0112-spec-id-reservation.md` requirement 9, reached when the author is offline or contributing from a fork. `scripts/reserve-spec-id.ts` emits this exact line on stdout on its exit-3 path, so the author pastes rather than composes it. `scripts/check-spec-id-reserved.ts` reports the condition at pull-request time: blocking for a pull request from the reference repository, non-blocking for one from a fork. The mark SHALL be removed in the same act that secures the id (requirement 10) — a merged spec never carries it. Never back-filled onto an existing spec. |

### Worked frontmatter

```yaml
---
id: "0042"
slug: build-dryrun-flag
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 421
version: 1.0.0
---
```

## Mandatory body sections

A spec body SHALL contain the following five sections, in this order,
each introduced by a level-2 heading. Sections MAY be empty in a draft
but MUST be present (a future linter relies on header presence to
validate format conformance).

### 1. `## Intent`

One paragraph, plain prose, that captures the user-facing WHAT in a
single breath. The intent answers "what would a user notice if this
spec were realized?". HOW words (`by`, `via`, `using`, technology
names, library choices) are forbidden here; they belong in the plan
artifact defined in issue #169.

### 2. `## Requirements`

Numbered list. Each line is a normative statement using either `SHALL`
or `MUST`. Imperatives without a modal verb are forbidden ("the system
sends a notification" is not a requirement; "the system SHALL send a
notification" is). HOW words are forbidden inside a requirement line
for the same reason as in `## Intent`.

Each requirement SHOULD be independently testable. A requirement that
cannot be reduced to a scenario in `## Scenarios` is a smell — either
split it, or move the untestable part to `## Out of scope`.

A requirement SHALL NOT pin a point-in-time figure of a repository artifact the
spec does not own: a job count, the exact text of an `if:` condition, a size cap
or the length of a list. Such a figure goes stale as soon as the artifact
changes, and an amendment that copies it into the spec carries the drift forward. The requirement names the artifact that holds the figure as the source
of truth instead. For CI, that is the capability reference under
`ci/capabilities/` (see `docs/ci-reference-format.md`) or the wiring test that
derives its counts from that reference, `scripts/tests/ci-parity-ci-job.test.ts`.

### 3. `## Scenarios`

Each scenario uses the Given / When / Then form:

```text
**Scenario:** <short title>

Given <pre-condition>
When  <triggering action>
Then  <observable outcome>
```

A spec SHALL include at least one happy-path scenario and at least one
failure-path scenario. Scenarios are the bridge between the spec and
the regression tests that the `tester` agent will produce in DEV; if a
scenario cannot be turned into an automated check, escalate to the
plan stage for a manual-verification clause.

### 4. `## Out of scope`

Bullet list. Each bullet names a behavior, an integration, or a
boundary that this spec deliberately excludes. The spec reviewer
rejects implicit scope; if a behavior is not explicitly in
`## Requirements` and not explicitly excluded here, the spec is
under-specified and SHALL be sent back to the author.

This section MAY be empty only for a `trivial`-tier spec.

### 5. `## Open questions`

Bullet list. Captures unresolved questions at authoring time. The
section MAY be empty. If non-empty in a `status: approved` spec, the
reviewer SHALL require written closure on the logbook issue (per
`AGENTS.md` → *Logbook Issues*) before approval — questions left open
in an approved spec are pre-baked `spec`-class findings in the REVIEW
loop and waste a downstream iteration.

## Amending a spec

A spec is the single, self-contained statement of the behaviour it describes
(ADR-0029). When that behaviour changes, the spec is amended in place: the base
file `/specs/<NNNN>-<slug>.md` is edited in the pull request that carries the
change, and no delta-spec file is created. The git history and the logbook
issue record why; the spec records what is true now.

### What is a content change

A **content change** is any difference between a merged spec and its base copy
except the frontmatter `status` and `superseded-by` lines, which the lifecycle
table and *Recording a status transition* govern. `interaction-mode`,
`related-issue`, `complexity` and `version` are content like any other field:
changing one of them is an amendment.

The **base copy** is the file at the merge-base of the change and the base
branch, not at the tip of the base branch: commits the base branch gained and
the checkout does not contain are not part of the change (spec 0009 R15).

### The rules

1. **Edit the base spec.** Requirements, scenarios and out-of-scope items are
   changed directly in the spec file. The diff is the record of the change.
2. **Bump `version` in the same change.** The version is a SemVer string that
   increases strictly on every content change; the linter checks it
   (spec 0009 R12).
   - `PATCH`: a clarification, a wording fix, an editorial edit, or a scenario
     added without changing any requirement.
   - `MINOR`: an additive normative change, such as a new requirement or a new
     case that a requirement constrains.
   - `MAJOR`: a requirement modified or removed in a way that invalidates an
     in-flight implementation.
3. **Never reuse or renumber a requirement id.** A new requirement takes the
   next free number. A removed requirement keeps its number as a tombstone
   line, in the numbering style of its spec, that names the issue which removed
   it, so every reference to the id keeps resolving:
   - ordinal list: `7. **R7 — removed** (see #NNNN).`
   - label style: `R7. — removed (see #NNNN).`
   - bold label: `**R7.** — removed (see #NNNN).`

   A removed number that leaves a gap fails the linter (spec 0009 R13).
4. **Ship with the implementation.** A `MINOR` or `MAJOR` amendment is merged in
   the implementation pull request that realises it. A `PATCH` amendment MAY
   ship alone. An amendment never changes `status`: the implementation pull
   request records its own status transition (*Recording a status transition*).
5. **Trace it on the logbook issue.** Post one comment per amended spec on the
   ticket's logbook issue, using the template below.
6. **Pass the shared-contract gate** when the amendment changes a shared
   contract (see *Shared-contract gate*).
7. **Keep rationale short, dated and optional.** An amendment records its reason
   in the trace. It writes the reason in the spec only when a reader needs it to
   apply the requirement, outside the requirement's normative sentence. A
   measurement or a line reference names the commit or the date it was read at.
   Rationale that an earlier fold dropped is not restored: the git history and
   the logbook issue hold it.

### Spec-class findings

A `spec`-class REVIEW finding (ADR-0010 → *Routing matrix*) is resolved by an
in-place amendment inside the implementation pull request under review, under
the rules above. No spec-PR is opened for it. The bump level sets the next step:
`PATCH` returns to the DEV stage; `MINOR` and `MAJOR` return to the PLAN stage,
which starts a fresh iteration against the amended baseline and resets the plan
revision counter (`docs/plan-review-protocol.md`). The REVIEW pass that reads an
amendment counts toward the pass cap like any fix pass; time spent waiting on the
shared-contract gate does not (`docs/retroactive-loop.md` → *Pass cap*).

### Fold-on-touch

A content change to a spec that still has legacy delta-spec files SHALL fold
them into the base in the same pull request, and delete the delta files
(spec 0009 R14). The fold is an equivalence, not a redesign:

- each `## ADDED` item keeps the number its delta gave it;
- each `## MODIFIED` item replaces the quoted text in the base;
- each requirement that a `## REMOVED` section deletes becomes a tombstone in
  the base, never a gap;
- the folded base takes the `version` of the highest delta, so a fold that
  changes no meaning adds no bump of its own; a content change made together
  with the fold then bumps that version per its level.

#### Fold status rule

The base file sets the status of the fold. Before folding, each file of the id,
base or delta, whose status lags its evidence is flipped on that evidence, in its
own commit, with the `pr-logbook` skill's `flip-spec-status.ts`. If the base is
then still less advanced than a delta, because requirements of its own have not
shipped, the folded spec keeps the status of the base, which describes the whole
document, and the trace records the status and the evidence of each delta.

The evidence is the related issue closed as completed, plus the behaviour
present on the default branch: an implementing commit, or the shipped artifact
cited by path and line. The evidence is quoted in the trace comment. When a
delta's content has not shipped and the base is ahead of it, the fold, and so the
amendment, waits until it has.

`task spec:derive-status -- --branch HEAD --scope approved-deltas` lists the
evidence for every `approved` legacy delta: the related issue state and the
implementing commit when one is found, with a `Verdict` of `flip-implemented`
(issue closed as completed and an implementing change on the branch),
`confirm-abandoned` (issue closed as not planned or as a duplicate) or `no-evidence`. The scope is
report only; the flip stays a manual `flip-spec-status.ts` commit, and the
ambiguous cases still need a human reading of the shipped artifact.

Two cases are escalated to the user in every interaction mode: content that was
abandoned, and a delta that the base is ahead of and whose evidence cannot be
established. A base that is behind its deltas is not one of them. The user either
confirms that the content is abandoned, in which case the fold drops it as a
removal and tombstones its requirement ids, or keeps the amendment waiting. A
fold never lowers a status: apart from the flips, the status line of the base does
not change.

### Trace template

The logbook comment for each amended spec records:

```text
Amended: specs/<NNNN>-<slug>.md <old version> -> <new version> (PATCH|MINOR|MAJOR)
Requirements added: <ids, or none>
Requirements modified: <ids, or none>
Requirements tombstoned: <ids, or none>
Folded legacy delta-specs: <files, status and evidence, or none>
Shared contract: yes|no (gate: <user-validate reference, or the AUTO merge-request reference>)
Why: <one line, with the issue and the commit that motivated the change>
```

### Shared-contract gate

An amendment that changes a shared contract (the criteria of ADR-0024) passes
the gate before the REVIEW pass that reads it:

- In `FULL`, `INTERMEDIATE` and `MINIMAL`, a `user-validate` artifact gate on the
  spec diff, naming the amended spec and its requirement ids.
- In `AUTO`, the merge-authorisation request names the amended spec and its
  requirement ids. A standing merge authorisation covers the amendment only if
  it names the amendment (*User-gate definition* in `interaction-modes.md`).

The author declares `Shared contract: yes` or `no` in the trace. The reviewer
MAY challenge the declaration with a `class: spec` finding. An amendment that
changes no shared contract is covered by the pull request review.

### Legacy delta-specs

Before ADR-0029, a spec changed through delta-spec files,
`/specs/<NNNN>-<slug>.delta-<NN>.md`, each with the three H2 sections `## ADDED`,
`## MODIFIED` and `## REMOVED` (quote the original line, then show the
replacement). None is left on `main` since issue #2358. The rules below,
and the fold rules above, serve a branch or a fork that still carries some, where
they stay as read-only history until they are folded:

- No new delta-spec file is created. The linter rejects one that is absent from
  the base branch (spec 0009 R11).
- The linter still checks the three headings of a legacy delta (spec 0009 R6),
  and its frontmatter like any other spec.
- A legacy delta's `status` may be flipped on its evidence (*Fold status rule*).
- Requirement 15 of spec 0003 keeps them readable by the tooling until then.

While a spec still has legacy deltas, its cumulative version is the `version` of
its highest-numbered delta-spec, as before ADR-0029. The fold copies that version
into the base file, and the amendment then bumps it.

## Lifecycle states

The `status` field tracks where the spec sits in its own life. Each
transition has a single authority and an accompanying artifact; the
table below is the contract.

| `status` | Trigger | Authority | Accompanying artifact |
|---|---|---|---|
| `draft` | Spec file opened in the working branch | Spec author (human or `spec-author` skill) | Spec file in the worktree, no PR yet |
| `approved` | Spec PR merged on `main` | Spec reviewer (per the interaction mode declared in frontmatter) | Merged spec PR — its own (squash) commit already carries `status: approved`, so no separate status-transition PR is opened — plus a logbook comment recording the approval |
| `implemented` | Implementation PR for `related-issue` merged on `main` | Implementation team's `pr-logbook` | Merged implementation PR — its own (squash) commit already carries `status: implemented`, so no separate status-transition PR is opened — plus a logbook closure comment |
| `archived` | Related issue closed without implementation (`won't fix`, duplicate, abandoned) | Ticket closer | Logbook comment explaining the archival |
| `superseded` | A newer spec replaces this one (often when a `spec`-class change outgrows an amendment) | Author of the superseding spec | `superseded-by` field set; superseding spec exists with its own id |

A `status` regression (e.g. `approved` → `draft`) is prohibited; if a
spec must be re-opened, supersede it instead.

**Legacy delta-specs follow the same table.** A legacy delta-spec carries its own
`status`, and the rows above apply to it as to a non-delta spec. No new
delta-spec is created (ADR-0029), so the spec-PR rows apply only to legacy files
that already exist. A delta's status and its parent's are independent: neither
is derived from the other, and neither constrains the other. A legacy delta-spec
whose `related-issue` equals its parent's reaches `implemented` through the same
implementation PR as the parent.

### No spec on `main` is a draft

A spec file present on `main` — a non-delta spec or a delta-spec alike — SHALL
NOT carry `status: draft`. A spec reaches `main` only by its own merged
spec-PR, which is the trigger the table above assigns to `approved`; `draft` on
`main` therefore records a contradiction rather than a lagging value, and
leaves a reader unable to use `status` for the one question it exists to answer
— "merged and in force" or "proposed but never landed". The only permitted
path for `draft` is absence from the base branch: the spec-PR is still open, or
it closed without merging and the file never landed.

The rule is enforced mechanically rather than by recall. The spec linter
(`scripts/lib/spec-linter.js`, run as `task spec:lint` in CI) enforces status
invariants across all pull requests and on `main` (governed by
[`specs/0109-spec-status-invariant-on-main.md`](../specs/0109-spec-status-invariant-on-main.md)
and [`specs/0168-spec-status-transition-enforcement.md`](../specs/0168-spec-status-transition-enforcement.md)):

- **Spec PRs (`spec/<NNNN>-*` or introducing a new spec):** CI fails (`[FAIL]`)
  if an added or modified spec or delta-spec carries `status: draft`, naming
  the file. The spec must transition to `status: approved` (and declare
  `interaction-mode`) before merging to `main`. This is the CI counterpart of
  the refusal `scripts/merge-spec-pr.ts` applies locally, so a spec-PR merged
  by a direct `gh pr merge` or enqueue is still caught before the merge.
  A **Draft PR/MR** is tolerated: when `CREWRIG_PR_DRAFT` is exactly `true`,
  only this check is skipped, with a `[NOTICE]` (spec 0168 R7-R8). The
  PR must then be marked ready and merged on a run created after that
  transition; see
  [`spec-pr-workflow.md`](spec-pr-workflow.md) → *Draft-PR procedure*.
- **Implementation PRs (`(feat|fix|refactor|perf|chore)/<NNNN>-*`):** CI fails
  (`[FAIL]`) on every spec and delta-spec the branch's ticket implements that
  does not yet record `status: implemented`. See *The implementation-PR check*
  below for how the ticket is resolved and which branches are excluded.
- **Base branch status check:** The linter names every spec and delta-spec
  already present on the change's base branch that carries `status: draft`.

**Which build the violation fails, and which it only warns.** Being named and
being failed are two different things, decided by two different questions. A
change that **modifies** a named spec is failed by it (`[FAIL]`), because it can
record the correct status in the same edit. A change that does not — a pull
request touching no spec at all, say — gets the same spec named as a
**non-blocking** warning (`[WARN]`) and passes: a check a change has no power to
satisfy must not block it. The build that does fail in that case is the base
branch's own, where `HEAD` is the base and there is therefore no change to
charge the violation to. So **this `[WARN]` met on a pull request is a statement
about `main`, not about that pull request** (the size `[WARN]` of *Spec linter*
is the opposite: it is about the change under test). It is cleared by correcting
the named spec's status on the base branch, and nothing in the change under test
will make it go away. When the linter cannot determine which files the change
modifies, it reports every named spec as blocking and says so — an
indeterminate answer never becomes an exemption.
[`specs/0109-spec-status-invariant-on-main.md`](../specs/0109-spec-status-invariant-on-main.md)
is the contract.

#### The implementation-PR check

On a branch named `(feat|fix|refactor|perf|chore)/<NNNN>-*`, the linter first
resolves `<NNNN>` to a ticket number `T`, then checks every file that ticket
implements. It reads only the tree under test; it needs no forge access.

1. **Resolve the ticket.** When a non-delta spec with id `<NNNN>` exists in the
   tree, the branch is named after a spec id, and `T` is that spec's
   `related-issue`. Otherwise the branch is named after a ticket, and `T` is
   `<NNNN>` read as an integer. So `feat/0209-…` checks what spec 0209's
   ticket implements, and `feat/1392-…` checks what issue 1392 implements.
2. **Check the matched set.** Every spec and delta-spec whose `related-issue`
   equals `T` is checked. One recorded `draft` or `approved` fails the build,
   and each is named. One recorded `implemented`, `archived` or `superseded`
   never fails: the last two are terminal, and since a status cannot regress,
   demanding `implemented` of them would block every later branch of that
   ticket until someone recorded a false status. The matched set always
   contains spec `<NNNN>` itself when it exists, so spec 0168 Requirement 2 is
   widened, not replaced.
3. **No match is a notice, not a failure.** When no file in the tree has
   `related-issue` equal to `T`, the linter prints a non-blocking notice on
   stderr naming `T` and stating that no spec or delta-spec was checked for
   `status: implemented`. The exit status is unaffected. A `trivial` ticket or an
   issue-only ticket of the no-spec kind (ADR-0024)
   has no spec by design (ADR-0010 → *Complexity tiers*), so failing it would
   be wrong; staying silent would make a missing spec look like a checked one.
   The match is computed over the files being linted. CI lints the whole
   tree (`task spec:lint`), so the notice there is meaningful. A local run
   restricted to some files (`task spec:lint -- specs/<file>.md`) can print
   it even though a matching spec exists elsewhere.

**Sync branches are not implementation PRs.** A branch named
`chore/<NNNN>-sync-main*` — the form a sync of `main` into a release branch
takes — does not run this check, because its number names the epic, whose own
specs are legitimately not `implemented` until the release branch's final
merge. The exclusion covers that one name form only: `feat/1500-sync-main-…`
is an ordinary implementation branch and is checked, and every other check
still runs on a sync PR. A branch that does not match the implementation form
at all — a spec branch, the base branch's own build, a release branch's
final-merge head — does not run the check either.

[`specs/0109-spec-status-invariant-on-main.md`](../specs/0109-spec-status-invariant-on-main.md)
is the contract for delta-spec statuses and for this check.

### Recording a status transition

A spec's **normative content** — the body sections (`## Intent`,
`## Requirements`, `## Scenarios`, `## Out of scope`, `## Open questions`) and
the identifying frontmatter fields (`id`, `slug`) — changes only by amendment
(see *Amending a spec*), never by a metadata edit. The rule does **not** freeze the
lifecycle-tracking metadata: the `status` and `superseded-by` fields are
*expected* to change, since the table above defines transitions the spec
undergoes over its life.

Those transitions divide into three kinds, recorded differently. The first,
`draft` → `approved`, is recorded **inside the spec-PR's own commit**, so the
spec lands on `main` already carrying `status: approved`. The second,
`approved` → `implemented`, is recorded **inside the implementation PR's own
commit**, so the spec carries `status: implemented` the moment its
implementation lands on `main`. Every **later** transition — `→ superseded`,
`→ archived` — is recorded **after** the spec has merged, by a metadata-only
edit to the merged spec's frontmatter. The three cases are defined in turn
below.

**Recording the initial `draft` → `approved` transition (in the spec-PR).**
Every interaction mode has a real approval event whose grant the recorded
`status: approved` reflects, but **which** user gate constitutes that event
is mode-dependent. In `FULL`, `INTERMEDIATE`, and `MINIMAL` the approval
event is the **SPECS-stage content-approval gate**; because the approved
spec content becomes a one-file spec-PR that merges unchanged, that same
content-approval discharges the spec-PR's merge-authorization request, which
is therefore not fired a second time (see
[`interaction-modes.md`](interaction-modes.md) → *User-gate definition*). In
`AUTO`, where no SPECS-stage content-approval gate runs, the approval event
is the **merge-authorization request**, which still fires unless a standing
authorisation covers the merge (same section), and remains the sole approval
event. The rule is thus mode-independent in effect — no mode
lacks a real approval decision to record — while the gate that constitutes
that decision differs by mode. The transition SHALL be recorded **only
after** that approval event has been secured; recording `status: approved`
ahead of it is a violation, because a recorded `approved` status must reflect
an approval decision that has actually been made, not one presumed before it.
The edit stays **metadata-only** in the sense the
next paragraph defines: it sets `status` to `approved` and, when
`interaction-mode` was omitted while the spec was `draft`, sets
`interaction-mode` to the mode the spec was qualified under (the frontmatter
schema requires it to be present once a spec is `approved`); it touches no
body line, no `id`, no `slug`, and no `version`. Recorded this way, the merged
spec-PR carries `status: approved` at the moment it lands on `main` — a merged
spec is never at once merged and still `draft` — and **no** separate,
post-merge, metadata-only pull request is required to record the approval.

*Merge mechanic.* Strictly **after** the approval event has been secured
and strictly **before** running `node scripts/merge-spec-pr.ts`, on the spec-PR branch
(`spec/<NNNN>-<slug>`) edit the spec's frontmatter (`status: draft` →
`status: approved`, adding `interaction-mode` if it was omitted during
`draft`), create a **new commit** — not `git commit --amend` — then `git push`
and only then `node scripts/merge-spec-pr.ts`. A new commit rather than an amend
because the spec-PR squash-merges, so both routes collapse to the same single
commit on `main` carrying `status: approved`; a new commit needs only a plain
`git push`, whereas an amend would force `git push --force-with-lease` and
risk clobbering a concurrent reviewer or CI push on the shared branch. On a
queue-protected base the script enqueues the PR instead of merging it; see
[`merge-queue.md`](merge-queue.md) → *Spec-PRs*.

The spec-PR is opened as a Draft PR/MR; after the `git push`, run
`task ci:pre-ready` first (see [`pre-push-guard.md`](pre-push-guard.md)
→ *Before a pull request is ready*), then mark it ready
(`gh pr ready`, `glab mr update --ready`), wait for the run created by that
ready transition, and only then run `node scripts/merge-spec-pr.ts` (on every
base, including a queue-protected one; see [`merge-queue.md`](merge-queue.md) →
*Spec-PRs*), which refuses a PR still in draft. Details and per-forge caveats:
[`spec-pr-workflow.md`](spec-pr-workflow.md) → *Draft-PR procedure*.

No spec-PR is opened for an amendment (ADR-0029), so no delta spec-PR exists
either. A legacy delta's status flip is recorded in its fold commit (see *Fold
status rule* in *Amending a spec*), and the parent spec's `status` is not
touched by it.

**Recording the `approved` → `implemented` transition (in the implementation
PR).** The `implemented` transition is triggered by the merge of the
implementation PR for the spec's `related-issue` — a genuinely later, separate
event that cannot be folded into the spec-PR that introduces the spec, but
**can** be folded into the implementation PR itself. On the implementation
feature branch, before the implementation PR merges, edit the spec's
frontmatter (`status: approved` → `status: implemented`), create a **new
commit** — not `git commit --amend` — then `git push`. The implementation PR
squash-merges, so the transition rides the implementation PR's own squash
commit and the spec lands on `main` already carrying `status: implemented` at
the moment its implementation lands. The authority named in the table above
(the implementation team's `pr-logbook`) performs the edit; it touches nothing
else — no body line, no `id`, no `slug`, no `version`. A diff that alters any
normative content under cover of the status bump is a violation. No separate,
post-merge, metadata-only pull request is required to record the transition.

**Recording a post-merge transition (every other transition).** Every
transition other than `draft` → `approved` and `approved` → `implemented` —
`→ superseded`, `→ archived` — is triggered by a genuinely later, separate
event (a superseding spec landing, a ticket closed without implementation)
that cannot be folded into the spec-PR that introduces the spec, and so is
recorded **after** merge by a **metadata-only edit** to the merged spec's
frontmatter. The authority named in the table above changes the `status` field
(and sets `superseded-by` when moving to `superseded`) and touches nothing
else — no body line, no `id`, no `slug`, no `version`. A diff that alters any
normative content under cover of a status bump is a violation. A metadata-only
edit leaves `version` unchanged; a content change bumps it (see *Amending a
spec*).

This carve-out admits lifecycle metadata. A second, equally narrow carve-out
admits meaning-preserving editorial edits to body prose; it is defined next.

### Editorial edits

Alongside the lifecycle-metadata carve-out above, this format permits
**meaning-preserving editorial edits** — orthography and typo corrections — to
the body prose of a merged spec. An editorial edit may change the spelling or
surface form of a word but SHALL NOT alter meaning. Permitted: fixing a
misspelling, normalizing a British spelling to American, repairing a typo.

Forbidden, still: any change to the substance of a requirement, scenario,
intent, or out-of-scope item. Correcting the spelling of a word inside a
requirement is allowed; changing what that requirement obliges, permits, or
forbids is not. Substantive corrections are amendments (see *Amending a spec*):
they bump `version` and are traced on the logbook issue. A diff that alters
normative meaning under cover of an editorial fix is a violation, mirroring the
same guard on the lifecycle-metadata carve-out.

An editorial edit is still a content change. It bumps `version` by `PATCH` in
the same pull request, and the linter enforces the bump (spec 0009 R12).

This carve-out is deliberately narrow in the same spirit as the
lifecycle-metadata one: it admits surface-form corrections only, leaving every
normative guarantee of the merged spec untouched.

## Naming convention

Spec files live under the top-level `/specs/` directory. The naming
pattern is fixed:

- Original: `/specs/<NNNN>-<kebab-slug>.md`
- Legacy delta (read-only; no new file since ADR-0029): `/specs/<NNNN>-<kebab-slug>.delta-<NN>.md`

`<NNNN>` is the spec id, zero-padded to four digits, allocated
monotonically across the whole repository (not per-year, not
per-component). The ticket creator picks the next free number by
inspecting the existing `/specs/` directory before opening the spec
file. Collisions are resolved by the second author bumping to the next
free number; spec ids are cheap and never reused.

`<kebab-slug>` mirrors the `slug` frontmatter field. The filename slug
and the frontmatter slug SHALL match exactly.

`<NN>` (delta suffix) is zero-padded to two digits and unique within
its parent.

## Spec linter

The format is machine-checked by the spec linter (`scripts/lib/spec-linter.js`,
invoked via `task spec:lint` and enforced in CI on every pull request via the
`lint-specs` job). The linter enforces the following invariants:

- The file SHALL pass `markdownlint-cli` with the project's
  `.markdownlintrc` configuration (CI invocation: `markdownlint
  "**/*.md" --ignore node_modules --ignore extension-skeleton --ignore
  communication`). In particular: no MD018 traps (do not let a wrapped
  line start with `#NNN` at column 1 — write `issue #NNN` or reflow
  the sentence).
- The five mandatory body section headings SHALL be present and SHALL
  appear in the order defined above. Heading text SHALL match
  verbatim (case-sensitive, no trailing punctuation).
- The frontmatter SHALL parse as YAML and SHALL contain every required
  field listed in the schema table.
- For a legacy delta-spec (present on the base branch), the three delta section
  headings (`## ADDED`, `## MODIFIED`, `## REMOVED`) SHALL be present in that
  order, at H2 level. The H1 of a delta-spec file is the spec title; no
  intermediate H2 wrapper is allowed.
- Enum-valued fields SHALL contain a value from the listed set; any
  other value is a lint error.
- Status invariants are verified per the transition rules described above
  (governed by Spec 0109 and Spec 0168).
- When the base branch resolves, the amendment invariants of spec 0009
  R11-R14 are checked against it: a delta-spec absent from the base fails (no
  new delta-spec); a spec whose content changed needs a strictly higher
  `version`, the only exempt fields being `status` and `superseded-by`; every
  requirement number of the base stays present, a removed one as a tombstone
  line, the numbers being read as `N.`, `RN.` or `**RN.**`; and a content change
  to a spec with a legacy delta still in the tree fails until the delta is folded.
- A spec or delta file larger than 40960 bytes draws a `[WARN]` line when the
  change under test creates it or makes it larger than its base copy. The line
  names the file and both sizes, and never fails the run; see *Splitting an
  oversized spec* below. An oversized spec that the change leaves alone draws
  nothing. With no merge-base to compare with, one line says that the size check
  did not run.

## Splitting an oversized spec

The size warning (above 40 KB, 40960 bytes) asks one question while the change is
being specified: does the added text state a behaviour of its own?

- **Yes:** write it as its own spec, with its own id, and link to it from an Out
  of scope or Requirements line of the parent.
- **No:** the amendment goes ahead, and there is nothing to justify.

An amendment that resolves a `spec`-class finding always stays in place
(*Spec-class findings*), whatever the size. So does a fold: it moves text.

A spec is not split for its size alone, because agents read a spec by line range.
A split pays when unrelated changes keep amending the same spec, as they did with
spec 0287. It then follows the requirement groups, not byte counts, and each moved
requirement keeps its number in the parent as a tombstone that names its new home.
One ticket may order the whole split.

A legacy delta is folded into the base on the next content change to the spec
(*Fold-on-touch*).
