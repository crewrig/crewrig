---
id: "0005"
slug: retroactive-routing-engine
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 172
version: 6.0.0
---

# Automatic retroactive routing engine

## Intent

The orchestrator gains a deterministic, autonomous procedure for routing
classified REVIEW findings back into the upstream stage that owns them, so
REVIEW becomes a looping stage that terminates only on a clean pass and
never silently strands findings or requires user gating between
iterations (outside FULL / INTERMEDIATE mode).

## Requirements

1. The orchestrator (the team-lead role) SHALL act as the routing engine
   for the REVIEW loop; the engine is **doc-only** — a documented
   procedure the orchestrator follows — and SHALL NOT be implemented as
   an executable script in this spec.
2. Every reviewer finding (PR-reviewer, plan-reviewer, spec-reviewer)
   SHALL carry exactly one `class:` field whose value is `tech`, `arch`,
   or `spec`.
3. A finding emitted without a `class:` field SHALL be returned to the
   reviewer for retagging before the routing engine consumes it; the
   engine SHALL NOT default an untagged finding to `tech`.
4. Upon receiving a REVIEW verdict that contains at least one blocking
   finding, the orchestrator SHALL select the most upstream class
   present (`spec` > `arch` > `tech`) and route the entire iteration to
   the corresponding stage per the routing matrix:

   | Class | Loop target | Re-spawn sequence |
   |---|---|---|
   | `tech` | DEV | whoever wrote the change (`developer` for code, the orchestrator for documentation, CI definitions or `trivial` work), plus `tester` if test surface touched |
   | `arch` | PLAN | `architect` (PLAN-author) → on revalidation, DEV team re-runs from start |
   | `spec` | SPECS | the orchestrator amends with the `spec-author` skill in amend mode, inside the implementation PR under review → PATCH: DEV team re-runs; MINOR or MAJOR: PLAN re-runs (`architect`), then DEV team re-runs |

5. Mixing loop targets within a single iteration SHALL be prohibited;
   findings of lower-precedence classes from the same pass SHALL be
   re-tagged onto the next iteration's verdict by the next reviewer
   spawned cold (the engine does not silently drop them, but it does
   not parallelise multi-class routing either).
6. In a `spec`-class loop the orchestrator SHALL amend with the `spec-author` skill in **amend mode**
   only, which amends the spec in place in the implementation pull
   request under review, with no spec-PR (spec 0003 R11;
   `docs/spec-format.md` → *Amending a spec*). Re-authoring a
   fundamentally broken spec (status transition to `superseded`) is out
   of scope for the loop and SHALL be handled as a new ticket.
7. The iteration counter SHALL be persisted as a GitHub label `iter:N`
   on the implementation-PR, for every class, including `spec`-class
   iterations that amend a merged spec in place (or, for a new spec not
   yet merged, on its spec-PR). The orchestrator SHALL increment the label atomically
   at the start of every new iteration via `gh pr edit --add-label`.
8. The lifecycle SHALL terminate at MERGE iff a REVIEW pass produces
   verdict APPROVE with **zero blocking** findings of any class, CI is
   green on the head to merge, and **every non-blocking finding** in the
   pass has been disposed as **fix**, **ledger** or **dismiss** under
   requirement 10. That head SHALL be the revision the pass examined, or
   one whose later commits all have an accepted reading under requirement
   16. Non-blocking findings loop-routed by the user in FULL mode count as
   blocking for this purpose.
9. The loop SHALL halt after **5 iterations** (configurable via the
   spec frontmatter `max-iterations`, default 5) without termination;
   on halt, the orchestrator SHALL post a structured summary comment
   on the logbook issue and SHALL page the user regardless of mode
   (including AUTO).
10. Non-blocking findings SHALL be routed conditionally by mode:
    - **FULL** — The orchestrator SHALL present every non-blocking finding
      to the user. The user SHALL choose per finding: **loop** (the finding
      SHALL be routed into the retroactive loop via the blocking matrix per
      spec 0005 R4), **ledger** (the finding SHALL be routed to the findings
      ledger), or **dismiss** (the finding SHALL be journalled in the
      logbook and left unactioned).
    - **INTERMEDIATE / MINIMAL / AUTO** — No user gate SHALL fire. The
      orchestrator SHALL give each finding the disposition of the first
      test that applies; the coordinator of a run MAY overrule it:
      1. *Wrong* — the cited location does not show the stated defect on
         the current head, or its cited source says otherwise; a finding
         that cites no source SHALL be checked once for a repository rule or
         an observable wrong result that supports it, and counts as wrong
         with neither → **dismiss**.
      2. *Not about the change* — the cited line is neither added nor
         changed by the pull request nor in its body, and the defect
         already exists at the merge base → **ledger**.
      3. *Would widen the change* → **ledger**, when any of these holds:
         (a) the class is `arch`, or the fix needs a MINOR or MAJOR spec
         amendment; (b) the fix edits a file that is not in the diff,
         other than a test of a changed file, a generated output, a
         version field, or a document that repeats the corrected
         statement or that the change makes out of date; (c) with this
         fix, the fixes of the pass's non-blocking findings add more than
         **100 lines**, generated outputs excluded. The limit is
         provisional.
      4. Otherwise → **fix** in the same pull request.
    - On a bug-type issue, a finding that meets the fold tests of spec 0286
      R2 SHALL skip tests 2 and 3(b).
    - A non-blocking finding SHALL NOT open a review pass on its own.
11. `AGENTS.md` *Retroactive review loop* SHALL be updated to cite this
    spec, declare the doc-only engine form, link to the new procedural
    document, and state the iteration-counter label convention.
12. `AGENTS.md` Templates 1 / 2 / 3 SHALL note that REVIEW is a
    **looping** stage, not terminal, and reference the routing engine
    procedure.
13. The `architect`, `pr-reviewer`, `developer`, `tester`, and
    `spec-author` source files under `community-config/` SHALL be
    updated so each emits or accepts the `class:` field on findings
    where applicable; version bumps apply per AGENTS.md → *Version
    Bump Convention* on every modified source (PATCH for the wording
    change).
14. A new procedural document `docs/retroactive-loop.md` SHALL
    describe the engine end-to-end: routing matrix, iteration counter
    mechanics, termination check, max-iteration guardrail, untagged-
    finding handling, mode-conditional non-blocking routing, and a
    worked example referencing the second iteration of PR #183 (the
    plan-format ticket, where three non-blocking findings were routed
    via Rule 4 in INTERMEDIATE mode).
15. The orchestrator SHALL journal every disposition of a non-blocking
    finding on the active logbook issue, with the test that decided it
    (for a ledger route, R16 of spec 0162).
16. An approving verdict SHALL extend to a head later than the revision it
    examined only through a recorded reading of every commit added since
    and of any edit of the pull request body.
    - **Reader.** After an approving pass, whether or not the pass cap is
      reached, the reader SHALL be the ticket's orchestrator if it wrote
      none of those commits, else a subagent that wrote none. When the pass
      has a blocking finding, the next pass SHALL read them; when no pass
      remains and none is granted, the reader SHALL read the non-blocking
      fixes only, and a merge SHALL need the just-before ask even under a
      standing authorisation.
    - **Accepted causes.** The reader SHALL accept a commit only when CI is
      green on the new head and every hunk serves a non-blocking finding
      disposed as fix whose defect is gone; a generated output, version
      bump or spec status transition; a conflict resolution or base-branch
      merge; or a repair of a named failing check or merge-queue ejection.
      A repair of an intermittent failure SHALL name its cause and show, by
      a test or a trace and not by a rerun, that it fails before and is
      gone after. A body edit SHALL be accepted only when every statement
      it changes is true of the new head.
      Anything else SHALL need a review pass, and so SHALL a repair that
      exceeds the limit of requirement 10 test 3(c) or needs a MINOR or
      MAJOR spec amendment.
    - **Refusal.** A refused fix SHALL get one correction, then SHALL be
      reverted and its finding routed to the ledger. A refused repair
      or body edit SHALL go back to its writer. The reader SHALL NOT close a blocking finding.
    - **Record.** The reading SHALL leave one logbook line per finding or
      cause, and SHALL NOT mint a finding identifier, change `iter:N` or
      count toward a cap.

## Scenarios

### Happy path — single tech iteration terminates

Given an implementation-PR for ticket #N with one blocking `class: tech`
  finding on a code change written by `developer`, and CI red
When the orchestrator reads the verdict comment
Then the orchestrator increments the PR label from `iter:1` to `iter:2`
And re-spawns the `developer` (and `tester` if the touched surface
  includes tests) with the finding text and remediation pointer
And on `developer` completion, re-spawns `pr-reviewer` cold
And the new verdict is APPROVE with zero findings and CI green
And the orchestrator stops the loop and asks the user for merge
  authorization per AGENTS.md → *Branching Strategy*.

### Happy path — spec-class loop amends the spec in place

Given a merged spec `<NNNN>-<slug>` on `main` and an implementation-PR
  whose REVIEW surfaces one blocking `class: spec` finding
When the orchestrator increments `iter:N+1` on the implementation-PR
And invokes the `spec-author` skill in amend mode against the
  finding, citing the parent spec id
Then the orchestrator edits `/specs/<NNNN>-<slug>.md` in place on the
  implementation branch and bumps its `version` per SemVer
And no delta-spec file, new branch or spec-PR is created
And the implementation-PR is re-routed through PLAN (architect) and
  DEV (developer / tester) on a MINOR or MAJOR bump, or through DEV on a
  PATCH bump
And the existing implementation-PR carries the amendment (spec 0003 R6).

### Happy path — a right finding is fixed after the approval

Given an AUTO ticket whose last allowed pass approves with one right
  non-blocking finding on a line the pull request changed
When the orchestrator applies the tests of requirement 10
Then the finding is fixed in the same pull request
And an agent that did not write the fix reads the added commit and records
  it as accepted on the logbook issue
And no review pass is opened, and the merge request names the new head

### Failure path — a fix is refused twice

Given a fix committed after an approving pass and refused once by its reader
When its correction is refused as well
Then the fix is reverted, the finding goes to the ledger, and no review
  pass is opened on its account

### Failure path — reviewer omits the class tag

Given a REVIEW verdict comment containing at least one finding without
  a `class:` field
When the orchestrator reads the verdict
Then the orchestrator SHALL NOT consume the verdict
And SHALL post a comment on the PR explicitly requesting retagging
  ("Finding N is missing the `class:` field — please re-tag per
  AGENTS.md → *Retroactive review loop*")
And SHALL re-spawn the reviewer cold (same role, fresh agent) with the
  retag instruction
And SHALL NOT increment the iteration counter for this pass — the
  malformed verdict does not count as an iteration consumed against
  the max-iteration guardrail.

## Out of scope

- The spec-PR mechanics themselves (branch naming and ordering for a new
  spec) — already shipped in spec 0003 (issue #170).
- The plan-review protocol and the `class:` taxonomy definitions —
  already shipped in spec 0004 (issue #169).
- The interaction-mode engine (argument parsing, gate enforcement,
  user-notification surface for FULL mode) — tracked in issue #173.
- A scripted automation that programmatically reads PR review
  comments, parses `class:` tags, and spawns roles. The engine is
  doc-only in this ticket; a script is a candidate follow-up if
  friction surfaces after the first ten real REVIEW loops run end-
  to-end.
- The `superseded` status transition for a fundamentally broken spec
  (full re-author rather than amendment). This is a new-ticket path
  outside the loop; the loop owns in-place amendments only.
- The complexity-tier selection logic at SPECS time — tracked in
  issue #173.
- The spec linter — tracked in issue #178.
- Multi-CLI distribution of any new skill or agent. This spec ships
  no skill or agent source; the engine lives in the orchestrator's
  documented behavior.

## Open questions

(none — all interview questions were resolved at SPECS time.)
