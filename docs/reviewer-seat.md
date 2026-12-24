# Reviewer seat

<!-- crewrig-doc: section=lifecycle nav_order=20 published=true title="Reviewer seat" -->

This document is the normative contract for the **reviewer seat**: the
mechanism that makes a reader following a ticket through its review
iterations see one continuous reviewer per review surface instead of a
succession of strangers. It operationalises
[`specs/0166-stable-reviewer-seat.md`](../specs/0166-stable-reviewer-seat.md)
and binds three review surfaces (`specs`, `plan`, `review`), two reviewer
roles (`pr-reviewer`, `architect`), and the orchestrator that instantiates
them.

**The contract lives here, once.** Every protocol document and every
reviewer source points at the section below that its own reader needs;
none paraphrases it. That is deliberate rather than tidy. Several
documents in this repository claimed that `AGENTS.md` → *Retroactive
review loop* held a condensed copy of the routing matrix; it never did,
and the claim had been copied from document to document until spec 0166's
implementation repointed every instance at the section that actually holds
the matrix. That is what duplicated normative prose does to a rule set of
this size. A future editor tempted to inline the rules below into the
documents that point here should read that sentence twice.

Worked examples use `gh` because GitHub is this project's forge; the
equivalent `glab` or `tea` invocation is the contract on a forge that is
not GitHub. Every obligation below is dischargeable with the forge's own
command-line tool and a self-contained instantiation brief, identically on
Claude Code, Gemini CLI, GitHub Copilot CLI, and Antigravity CLI. No
obligation depends on a message bus, a surviving process, a shared memory
service, or a primitive exclusive to one command-line assistant. Where a
coordination bus exists its use is a convenience and never a precondition.

## Seat identity

Every review pass in the lifecycle is attributed to exactly one
**reviewer seat**. A seat is keyed on the pair (the ticket's logbook issue
number, the review surface), where the surface is exactly one of:

| Surface | Artifact reviewed | Occupied by |
|---|---|---|
| `specs` | the spec pull request that introduces a new spec; an amendment is reviewed as part of its implementation pull request, on the `review` surface | per `docs/agent-team-protocol/templates.md` → *Spec-reviewer obligation* |
| `plan` | the plan comment on the logbook issue | per `docs/plan-review-protocol.md` → *Review rule*; at `standard` the first review may be skipped (see *Vacant seat*) |
| `review` | the implementation pull request | per `docs/retroactive-loop.md` → *REVIEW launch trigger* |

A ticket holds at most one live seat per surface. Which role occupies
which surface is settled by the documents named in the third column and
is not this contract's to change.

A seat key is a single text token, `<surface>/<ticket>`, optionally
suffixed `#<generation>` when the seat has a predecessor (see *Retirement
and generation*). A key with no suffix denotes generation 1 — `review/970`
and `review/970#1` are the same seat.

**A seat is not a surviving agent process.** Each pass of a seat is a
freshly instantiated agent holding no session state from any earlier pass.
The seat's continuity rests entirely on durable artifacts the forge
already holds, which is why the seat line below is load-bearing rather
than decorative.

## The seat line, and where it goes

Every verdict a seat posts carries its seat key on a line of its own, in
the exact form:

```text
seat: <surface>/<ticket>[#<generation>]
```

The line is placed as the first line of the verdict body after the
verdict line. It is **purely additive**: each surface's existing
verdict-header conventions remain unchanged, and no convention is
relaxed to make room for it.

"After the verdict line" resolves differently per **verdict transport**,
so it is resolved once, here, rather than independently in each reviewer
source:

- **`plan` surface.** Immediately after the `### Verdict: …` line that
  [`docs/plan-format.md`](plan-format.md) → *Header conventions*
  mandates.
- **A pull-request surface posted as a formal review** (`gh pr review`,
  the distinct-identities rung of
  [`artifacts/core/skills/pr-reviewer/SKILL.md`](../artifacts/core/skills/pr-reviewer/SKILL.md)
  → *Post the review*). The review body carries no verdict line — the
  event itself is the verdict — so the seat line is the **first body
  line**.
- **A pull-request surface posted as a shared-identity plain comment**
  (`gh pr comment`, the same ladder's shared-identity rung). That body
  opens with `## Verdict: …`, so the seat line goes immediately after it.
- **A pull-request surface recorded on the logbook issue** — the same
  ladder's posting-denied rung, where the reviewer returns the verdict and
  the orchestrator records it. The body still opens with `## Verdict: …`,
  so the seat line again goes immediately after it. The surface stays
  `review` or `specs`: the seat key names the artifact reviewed, never the
  place the verdict happened to land.

## Seat dossier

A seat's dossier consists of exactly three kinds of content and nothing
else:

1. Every verdict that seat has posted on its surface, in order.
2. The identifier and the recorded disposition of every finding those
   verdicts raised.
3. The revision identifier of the artifact each of those verdicts
   examined — the head commit for a pull-request surface, the plan
   revision ordinal for the `plan` surface.

**The dossier is held only in artifacts the forge already carries** — the
seat's own verdict comments on the spec pull request, on the logbook
issue, or on the implementation pull request. No new file, no new store,
and no memory service is introduced to hold it.

From the second pass a seat reads its dossier through its **seat ledger**
(*Seat ledger* below), not by re-reading every verdict; the verdicts remain
the authoritative record.

That prohibition scopes to the **dossier**: the store of a seat's prior
verdicts, their findings, and their dispositions. This page holds no
dossier content — no verdict, no finding identifier, no disposition — so
it is not a store the prohibition bars. It states the rules a seat
follows; the record a seat accumulates stays on the forge.

### Reconstructing a dossier

The dossier is reconstructible from the forge alone. The seat line is
what makes the existing artifacts enumerable, so an orchestrator session
that did not spawn the earlier passes can still assemble the dossier.

**The seat ledger is the first read path** (*Seat ledger* below); the
verdict query that follows is the **fallback**, and the rebuild source when
the ledger is missing or disagrees with the verdicts.

**The three admissible locations are not partitioned by surface.** A
`review`- or `specs`-surface verdict can land on the logbook issue as
readily as on the pull request, so the logbook issue is queried on **every**
surface — not only on `plan`:

```bash
# The seat line in the exact form required above. Defined once and used by
# every query below: a copy per query is a copy that can drift out of step.
SEAT='(?m)^seat: (specs|plan|review)/[0-9]+(#[0-9]+)?[ \t]*\r?$'

# every surface — the logbook issue (guarded against unset SEAT)
gh issue view <ticket> --json comments \
  --jq "[.comments[] | select(.body | test(\"${SEAT:-(?m)^seat: (specs|plan|review)/[0-9]+(#[0-9]+)?[ \\t]*\\r?$}\"))]"

# a pull-request surface, additionally — both PR transports.
# Mind the accessor: the reviews endpoint returns a top-level array, so
# `.comments[]` errors against it.
gh pr view <pr> --json comments \
  --jq "[.comments[] | select(.body | test(\"${SEAT:-(?m)^seat: (specs|plan|review)/[0-9]+(#[0-9]+)?[ \\t]*\\r?$}\"))]"
gh api repos/<owner>/<repo>/pulls/<pr>/reviews \
  --jq "[.[] | select(.body | test(\"${SEAT:-(?m)^seat: (specs|plan|review)/[0-9]+(#[0-9]+)?[ \\t]*\\r?$}\"))]"
```

The queries above use `gh`. On GitLab or Gitea, read the same three
locations through `glab api` or `tea api` (merge-request notes and issue
notes on GitLab; issue comments and pull-request reviews on Gitea) and apply
the same `SEAT` filter to each body. The per-forge commands are in
[`artifacts/core/skills/pr-reviewer/references/forge-commands.md`](../artifacts/core/skills/pr-reviewer/references/forge-commands.md).

**The filter belongs on every query, not just the first.** It is what makes
the void annotation below drop a verdict out of the dossier without anyone
having to remember a rule — so a query that omits it returns voided
verdicts and the discriminator degrades to advice on exactly the two
locations where a `review`- or `specs`-surface verdict normally lands.

**Query a subset and the seat reads as falsely vacant.** A verdict posted
as a formal review does not appear among a pull request's comments; one
posted as a shared-identity plain comment does not appear among its
reviews; and one the reviewer was refused permission to post at all
reaches the forge only through the logbook issue — the posting-denied rung
of
[`artifacts/core/skills/pr-reviewer/SKILL.md`](../artifacts/core/skills/pr-reviewer/SKILL.md)
→ *Post the review* returns the verdict to the orchestrator, which records
it there. That rung is a shipped path, not a hypothetical one: a seat that
skips the logbook issue on a pull-request surface reads an empty dossier
and declares itself vacant for no reason — see *Vacant seat*.

### What counts as a dossier entry

Two rules below declare that a posted verdict is **not** a dossier entry:
a pass discarded for a non-conforming brief (*Instantiating a seated
pass*) and the malformed verdict that a retag replaces (*Retagged
verdicts*). In both cases the verdict is **already public** when that
judgement is made — a reviewer posts its verdict as its own last step, and
only then does the orchestrator judge the brief or the tagging. So the
discrimination has to be carried on the forge. Orchestrator bookkeeping
cannot carry it, because the next pass is a fresh agent that reads nothing
else.

**A dossier entry is a verdict whose seat line is in the exact form
required above.** When the orchestrator voids a verdict it annotates that
verdict's seat line with the cause, which takes the line out of that form
and so out of the enumeration:

```text
seat: specs/970 — VOID (discarded: brief carried authoring context)
```

That is one `gh` call against an artifact the forge already holds, so no
new store appears and the void status is visible to a human reading the
verdict.

**The recipe tolerates trailing whitespace; the rule still says exact
form.** That asymmetry is deliberate. The two ways of failing this match
are not equally costly: a void annotation that fails to match is the whole
point, whereas a *valid* verdict whose seat line picked up a stray space or
a `\r` would silently drop its seat's entire dossier and present as a false
vacancy. So the pattern absorbs trailing blanks and an optional carriage
return, and nothing else — an annotation still begins with a visible
character and is still excluded.

Where the orchestrator cannot edit the artifact — a distinct posting
identity, or a permission refusal — the record described under
*Prior-finding disposition* names the voided verdict instead, and a
reconstructing pass consults it before counting passes. Either way the
discriminator is a forge artifact.

**A voided pass leaves the ledger too.** In the same step that voids a
verdict, the orchestrator removes that pass's findings from the seat ledger.

**Voiding is not a generation.** A void verdict does not open a successor
seat: the seat is unchanged and one of its passes is void. Generations
replace a seat (*Retirement and generation*); they do not invalidate a
single pass, and overloading them for that would make a seat key stop
denoting a seat.

**Pass ordinal on the `specs` surface.** On the `specs` surface, finding
identifiers `s<N>-F<M>` key `<N>` to the seat's pass ordinal. When a
single review pass emits multiple dossier comments (such as a primary
verdict followed by an addendum or continuation comment on the same
pass), those entries belong to that single pass and SHALL NOT inflate the
pass ordinal for subsequent passes.

## Seat ledger

Each seat `<surface>/<ticket>[#<generation>]` keeps exactly one **ledger
comment** on the logbook issue, edited in place with
`gh api -X PATCH repos/<owner>/<repo>/issues/comments/<id>`. It is
discoverable by the same style of query as the seat line. Its shape:

```text
ledger: <surface>/<ticket>[#<generation>]
examined: <revision>
rev: <n>
- <id> | <class> | <blocking> | <status> | <revision> | <ref>
```

- `examined:` is the plan ordinal (or the head commit on a pull-request
  surface); `rev:` is a counter incremented on every edit.
- One finding per following line. `<id>` is the per-surface identifier
  unchanged (`v<N>-F<M>`, `s<N>-F<M>`, `i<N>-F<M>`, with sub-finding
  suffixes); `<class>` is `tech`, `arch` or `spec`; `<blocking>` is `yes` or
  `no`; `<status>` is `open`, `addressed`, `superseded`, `withdrawn` or
  `ledger`; `<revision>` is the revision the finding was raised against;
  `<ref>` is free text with no `|` (the addressing commit or revision, the
  withdrawal reason, or for `ledger` the project ledger entry). Any other
  line is malformed.
- Each generation owns its own ledger (the marker carries `#<generation>`).
  A replaced artifact resets the reading bound, not the ledger.

**Reading.** From pass 2 a seat reads its ledger plus the diff since the
revision named by `examined:`, instead of the comment history. Verdict
comments keep being posted with their `seat:` line as the immutable audit
trail; a ledger line is never the only record of a verdict's findings.

**Verdicts are authoritative.** Before relying on the ledger, the pass
cross-checks it against its own verdicts (those carrying its seat line and
not voided). If the ledger disagrees (a finding missing or a status
regressed, as after a failed PATCH or a verdict not yet applied), the pass
rebuilds the ledger from the verdicts and records the mismatch in its
verdict. The pass also verifies `examined:` against the revision named in
its own latest non-void verdict; on mismatch it uses the **earlier** of the
two revisions and records the cause. A reading pass holds no remembered
`rev:` and compares none.

**Rebuilding.** A rebuild recovers each finding (id, class, blocking,
revision) as `open` from the verdicts; dispositions (`addressed`,
`superseded`, `withdrawn`, `ledger`) are an explicit input taken from
*Prior-finding disposition* on the `specs` and `review` surfaces and from the
plan's `### Finding traceability` table on the `plan` surface. A rebuilt
ledger starts at `rev: 1`.

**Writers.** The seat pass reports its new findings in its verdict; the
orchestrator applies them, and the dispositions of *Prior-finding
disposition*, to the ledger. No other actor edits it. The model is a single
writer (the orchestrator) with sequential passes per seat; concurrent
writers are unsupported, as the forge offers no compare-and-swap. After each
PATCH the writer re-reads the comment and verifies `rev:` and content; a
detected `rev:` regress triggers the rebuild above. `rev:` is a detection
aid, not a lock.

**Not the project ledger.** The seat ledger is distinct from the project's
deferred-findings ledger ([`docs/retroactive-loop.md`](retroactive-loop.md)
→ *Ledger shape and ownership*), which is project-wide, append-written and
never closed. A seat finding with status `ledger` carries the project ledger
entry in `<ref>`, consistent with the *Journalling* line.

## Instantiating a seated pass

The brief that instantiates a seated pass carries **references only**:

- the seat key;
- the identifier of the artifact under review;
- the revision identifier the seat last examined;
- the location of the seat's prior verdicts;
- the location of the seat's ledger comment (by reference only);
- the location of the disposition record described under *Prior-finding
  disposition*.

It carries no diff, no summary, no assessment, no rationale, and no other
content that originates in the authoring session. It SHALL NOT characterize,
summarize, or interpret the contents, status, or relationships of the
referenced records (e.g. asserting whether prior comments supersede each
other or what a prior finding concluded). A seated pass retrieves every
artifact it reads itself, from the forge's own command-line tool. Standing
working rules are not brief content either: a `pr-reviewer` pass reads its
waiting and output hygiene rules in the `pr-reviewer` skill it loads.

**The cold-start independence guarantee is unchanged**
([`artifacts/core/agents/pr-reviewer/AGENT.md`](../artifacts/core/agents/pr-reviewer/AGENT.md)
→ *Cold start contract*). A seated pass reading its own prior verdicts,
and reading the durable public record of the artifact under review, does
not count as authoring context: both are public artifacts a third party
can read. What the contract still closes is the channel through which the
orchestrator — which does hold the authoring session's context — could
paraphrase the record into the brief.

**A pass whose brief breaches the references-only rule is discarded.**
Its verdict is not consumed, it is not entered in the dossier, and it
does not increment the iteration counter. The orchestrator re-instantiates
the pass with a conforming brief.

**The orchestrator SHALL run `scripts/check-seat-brief.ts` on every
seated-pass brief before the spawn, and SHALL NOT spawn on a non-zero exit**
(`task check-seat-brief -- <file>`, or the brief on stdin;
`--template <specs|plan|review>` prints a conforming skeleton). The linter
checks form only: it accepts a closed set of `key: value` lines, each value
exactly one reference, and reports one `BREACH <rule>` line per violation
with rules `unknown-key`, `missing-key`, `duplicate-key`, `value-length`,
`value-pattern`, `non-kv-line`, `diff-content` and `vocabulary`; a fenced
block yields one `diff-content` report, not one per line. It cannot prove a
brief is semantically clean, so a conforming result is necessary, not
sufficient, and the orchestrator remains responsible for intent. Voiding a
discarded pass per *What counts as a dossier entry* is unchanged.

The brief may also carry the optional keys `forge` (`github|gitlab|gitea`)
and `repo` (a repository path); each is one reference like the others. They
carry no host: the host comes from the checkout's remote, and a repository on
a host no remote names takes the forge URL as `artifact`.

The discarded verdict is normally already posted by the time the brief is
judged, so the orchestrator voids it on the forge per *What counts as a
dossier entry*. Left unvoided it is byte-indistinguishable from a consumed
verdict, and a later pass would count it as one — inflating the `specs`
pass ordinal and auditing findings this rule says must not be consumed.

## Session Bootstrap for a seated pass

A seated pass is a subagent: its brief is supplied by another agent. It runs
no step of the memory sweep and makes no memory call before reading its
dossier from the forge, per [`AGENTS.md`](../AGENTS.md) → *Session Bootstrap*
and
[`artifacts/core/rules/60-memory.md`](../artifacts/core/rules/60-memory.md)
→ *Memory Activation Protocol*. Its brief carries neither the `handoff_key`
nor the handoff drawer id, and a later audit records no finding for that
absence.

The `task-handoff` drawer carries the *authoring session's* own progress
notes. Handing that content to a seated pass would breach exactly what
*Instantiating a seated pass* above closes: the references-only brief and the
cold-start independence guarantee, both of which forbid authoring-session
context from reaching the pass by any channel.

## Prior-finding disposition

Before a seat's pass N+1 (for N ≥ 1), the disposition of every finding in
that seat's dossier is recorded durably — one line per finding
identifier — as exactly one of:

- `addressed`, naming the commit or revision that addressed it;
- `superseded`;
- `withdrawn`, with a stated reason;
- `ledger`, naming the ledger entry — the disposition a non-blocking
  finding routed to the deferred-findings ledger carries, per
  [`docs/retroactive-loop.md`](retroactive-loop.md) → *Journalling*.

The orchestrator makes that record on the artifact under review or in the
logbook journal entry for the iteration, and the instantiation brief names
its location. A `ledger`-disposed finding's record is the journal line
[`docs/retroactive-loop.md`](retroactive-loop.md) → *Journalling* already
mandates; no second record is required for it.

**On the `plan` surface there is nothing new to write.** The revised
plan's existing finding traceability table
([`docs/plan-format.md`](plan-format.md) → *Optional sections*)
discharges this requirement, and no second record is required there.

## Finding identifiers

Every finding a seated pass emits carries a reviewer-minted identifier
that is unique and stable for the life of the seat and that names the pass
that raised it:

| Surface | Format | `<N>` is |
|---|---|---|
| `review` | `i<N>-F<M>` | the iteration ordinal the `iter:N` label carried when the pass ran |
| `specs` | `s<N>-F<M>` | the seat's pass ordinal, counted monotonically across every artifact of that surface |
| `plan` | `v<N>-F<M>` | unchanged — see below |

The `plan` surface keeps the `v<N>-F<M>` scheme
[`docs/plan-review-protocol.md`](plan-review-protocol.md) → *Reviewer-minted
identifiers* already mandates. This contract does not redefine it.

The `specs` ordinal counts passes, not artifacts: a ticket whose spec pull
request is reviewed once and then twice more after two revisions has emitted
`s1-*`, `s2-*` and `s3-*` from one seat. Those passes are enumerable by a third
party because
[`docs/logbook-issues.md`](logbook-issues.md) already requires the logbook
to record each stage artifact, and because the instantiation brief names
the locations of the prior verdicts — a seat never performs a forge-wide
search to find its own record.

**The `review` seat's `<M>` counts findings, not pull requests, within a
given `<N>`.** `<N>` tracks the `iter:N` label ordinal exactly as the table
above states, and only that label's advance moves it. A ticket can still
present a seat with more than one implementation pull request under the
same `<N>` — a second pull request of the ticket, whose `iter:N` label
restarts at 1, or a replacement pull request opened without a new DEV-loop
iteration, for example after a branch had to be recreated — and on that
second pull request `<M>` continues from the seat's last-minted value for
that `<N>` rather than resetting to 1. A seat that minted `i1-F1`..`i1-F5`
on the first pull request continues at `i1-F6` on the second; it never
re-mints `i1-F1`. This is the same uniqueness the identifier format above
already promises ("unique and stable for the life of the seat"), stated
explicitly for the case a single pull request cannot make visible on its
own: the seat's dossier (*Seat dossier*, reconstructed per *Reconstructing
a dossier*) spans every pull request the seat has reviewed, so a pass
opening on the second pull request enumerates the first pull request's
identifiers before minting its own. When that enumeration cannot be
completed — the first pull request's verdicts are unreachable — the pass
does not guess a continuation value for `<M>`: the existing *Vacant seat*
rule governs, unchanged, and the pass declares the seat vacant rather than
silently restarting at `<N>-F1` or fabricating one.

## Prior-finding audit

From its second pass onward, a seated pass opens its verdict with a
**prior-finding audit** stating, per dossier finding identifier, whether
the pass accepts the recorded disposition. A prior finding the pass judges
unaddressed prevents an approving verdict on that pass.

The audit carries the same obligation
[`docs/plan-review-protocol.md`](plan-review-protocol.md) → *Prior-finding
traceability audit* already places on the `plan` surface; that section's
shape is not restated here.

## Bounded scope from the second pass

From its second pass onward on the same artifact, the mandatory reading of
a seated pass is bounded to:

1. the change to the artifact since the revision the seat last examined;
2. the disposition record described under *Prior-finding disposition*;
3. the continuous-integration state of the artifact's current head, which
   is **never waived** — the bound is a reading bound, not a licence to
   skip the preflight;
4. every surface the change in (1) reaches — a surface the change newly
   touches, a surface a prior finding's remedy touches, and a surface
   whose invariant the change depends on even when that surface's own text
   is unchanged.

A seated pass is not obliged to re-examine a surface unchanged since it
last examined that surface. **The bound removes re-examination only.** It
removes no item from the reviewer's checklist for the surfaces that are in
scope: a surface inside the bound is reviewed to the same standard as on a
first pass.

A fix pass is cheap by construction: it reads only the change since the last
examined revision. Passes are capped at 2 (`trivial`/`small`) or 3
(`standard`), and non-blocking findings never trigger one
([`docs/retroactive-loop.md`](retroactive-loop.md) → *Termination*, ADR-0024).

The bound attaches to an **artifact**, never to a seat. On the seat's
first pass, and on any pass of a fresh generation, nothing is bounded.

### A finding on an unchanged surface

A seated pass may raise a finding on a surface unchanged since it last
examined that surface, and then states which condition of (4) above
returned that surface to scope.

A finding on an unchanged surface that carries no such statement is
non-blocking and is routed to the deferred-findings ledger
([`docs/retroactive-loop.md`](retroactive-loop.md) → *Deferred-findings
ledger*); the iteration is not routed to an upstream stage on its account.

**How the orchestrator applies that disposition depends on the mode, and
no gate moves.** In INTERMEDIATE, MINIMAL and AUTO the orchestrator
applies the disposition directly, as
[`docs/retroactive-loop.md`](retroactive-loop.md) → *Non-blocking
conditional routing* already requires ("route every non-blocking finding
to the **ledger** by default. No user gate SHALL fire"). In FULL it is the
disposition the orchestrator **presents** in that same section's
per-finding triage; the user's `loop` / `ledger` / `dismiss` choice, and
*Termination* condition 4's treatment of a FULL-mode loop-routed finding,
are unchanged. Spec 0166 R20 forbids this contract from removing that
gate.

### A replaced artifact

When the artifact a seat reviews is replaced rather than revised — a fresh
spec pull request on the `specs` surface — the seat examines the new
artifact **in full**, and its dossier still carries every prior finding
for the audit above. A replaced artifact resets the reading bound; it does
not reset the dossier or the ledger.

## Vacant seat

A seat is **vacant** when its dossier cannot be reconstructed: no ledger
and no verdicts exist, they carry no seat line because the ticket predates
this contract, or the forge is unreachable.

A first plan review at plan version `v2` or later, after a skipped `v1`
(`docs/plan-review-protocol.md` → *Conditional review*), is also a vacant
seat: no verdict exists to reconstruct. Its stated cause is "skipped, no
prior review", which is not an error, and the pass runs as a full
examination of the whole plan.

A seat with no ledger but with verdicts carrying its seat line is **not**
vacant: the ledger is rebuilt once from the verdicts (*Seat ledger*).

A pass on a vacant seat runs as a full examination of the whole artifact,
and its verdict records the vacancy **and its cause**. A widened scope is
never silent — a reader must be able to tell a full examination that was
owed from one that happened because a query came back empty.

A ticket whose review loop is already running when this contract lands
resolves through this path. Verdicts already posted are not back-filled
with seat lines.

## Retirement and generation

The orchestrator may retire a seat and open a successor at the next
generation number, and records the retirement **and its cause** on the
logbook issue. The successor:

- inherits the retired seat's dossier for the prior-finding audit, and opens
  its own ledger (marker `ledger: <surface>/<ticket>#<generation>`);
- examines the artifact in full on its first pass.

A retired seat posts no further verdict.

## Retagged verdicts

A verdict returned for retagging — malformed per
[`docs/retroactive-loop.md`](retroactive-loop.md) → *Class tagging
discipline* — is re-issued **from the same seat**. It opens no new dossier
entry, and its corrected form replaces the malformed one in the dossier.
The existing rule that a retag round-trip does not increment the
iteration counter is unchanged.

"Replaces" is an operation on the forge, not on the orchestrator's memory:
the malformed verdict is voided per *What counts as a dossier entry* and
the re-issue carries a seat line in the required form. Otherwise both
remain enumerable and a later pass cannot tell which one it must audit.

## What this contract does not change

The following are outside this contract by construction, and an edit here
that touched one of them would be a defect rather than an improvement:

- Every user gate, and the interaction-mode gating contract
  ([`docs/interaction-modes.md`](interaction-modes.md)).
- The iteration-counter primitive, the routing precedence, the
  termination conditions (blocking-only per ADR-0024), the review pass cap, and the max-iteration guardrail
  ([`docs/retroactive-loop.md`](retroactive-loop.md)).
- The per-tier PLAN-loop cap
  ([`docs/plan-review-protocol.md`](plan-review-protocol.md)).
- Which role occupies which review surface, and the composition of the
  teams that produce the artifact under review
  ([`docs/agent-team-protocol/templates.md`](agent-team-protocol/templates.md#team-sizing-by-complexity)).
- Reviewer memory that spans tickets. A seat is scoped to one ticket and
  one surface; nothing accumulates across tickets.

## Nothing mechanical observes this

There is no continuous-integration check for the seat line, the finding
identifiers, or the prior-finding audit, and none is planned here:
spec 0166 → *Out of scope* rules one out by name, mirroring the doc-only
posture of
[`specs/0005-retroactive-routing-engine.md`](../specs/0005-retroactive-routing-engine.md)
R1. A green pipeline says nothing about whether a pass emitted a seat
line, bounded its reading, or opened with an audit.

The consequence is worth stating plainly rather than discovering later:
the first live seated loops are the only detector this contract has, and a
scripted variant becomes a candidate follow-up once friction on real loops
justifies it.

## Cross-references

- Spec 0166 — [`specs/0166-stable-reviewer-seat.md`](../specs/0166-stable-reviewer-seat.md).
- Retroactive review loop — [`docs/retroactive-loop.md`](retroactive-loop.md).
- Plan review protocol — [`docs/plan-review-protocol.md`](plan-review-protocol.md) and plan format — [`docs/plan-format.md`](plan-format.md).
- Agent Team Protocol — [`docs/agent-team-protocol.md`](agent-team-protocol.md).
- Reviewer sources — [`artifacts/core/agents/pr-reviewer/AGENT.md`](../artifacts/core/agents/pr-reviewer/AGENT.md), [`artifacts/core/skills/pr-reviewer/SKILL.md`](../artifacts/core/skills/pr-reviewer/SKILL.md), [`artifacts/core/skills/architect/SKILL.md`](../artifacts/core/skills/architect/SKILL.md), [`artifacts/core/skills/spec-author/SKILL.md`](../artifacts/core/skills/spec-author/SKILL.md).
- Session Bootstrap — [`AGENTS.md`](../AGENTS.md) → *Session Bootstrap*.
