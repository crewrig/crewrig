# Runbook — Reconciling the CI drift check

<!-- crewrig-doc: published=false -->

For whoever changes the CI definitions or finds the drift check red, person or agent.
`ci/capabilities/` is the source of truth ([format](../ci-reference-format.md)). The GitLab
pipeline is generated from it, the GitHub Actions workflows are written by hand, and
`scripts/check-ci-parity.ts` compares the three. The check is offline: it runs no
pipeline and needs no secret or token.

## What you may change

**Apply only one reconciliation without asking: regenerating a stale `.gitlab-ci.yml`.** It
needs no judgement, because the generator derives the file from the reference:

    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/build-ci.ts
    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-ci-parity.ts

If the stale record is still there after that, it was misclassified: stop and classify it again.
Other records can remain; they stay proposals.

**Propose every other change and stop.** That covers the reference, an exception and a
hand-written job. Show the change as a diff or an exact description, say that you did not
apply it, and say what the contributor must decide.

Never edit `.gitlab-ci.yml` by hand to make the check pass: the next generation erases the edit.

## Run the check and classify

    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-ci-parity.ts > drift.log 2>&1
    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/classify-ci-drift.ts drift.log
    grep -E '^(OK:|FAILED:|Error:)' drift.log
    rm -f drift.log

The check exits non-zero on any problem and prints `OK:` only on a clean pass. The classifier
prints each record with its kind, its capability, its engine, an action (`auto` or
`propose`) and how to reconcile it. `classify-ci-drift.ts --kinds` defines the five kinds.
Name the kind before you propose anything, so that you do not reach for the nearest fix.

A record marked `unclassified` or `ambiguous` is yours to classify. Name the uncertainty and
the question that settles it ("Is the reference or the pipeline job the intended truth for
capability `<id>`?") rather than guess.

## Check that the list is complete

- The `FAILED: <n> CI parity violation(s)` line must give the same number as the classifier's
  `DRIFT:` records. If the numbers differ, or there are records with neither that line nor
  `OK:`, the check stopped early: say that the list may be partial. Handle what it shows under
  *What you may change*, and run the check again once a change is applied.
  Never present a partial list as complete.
- When the classifier exits `3` with an `Error:` line, the check stopped before a verdict.
  Report that line and what it blocks, and classify nothing.

## Report

For each divergence:

    Symptom:        <the harness line, verbatim>
    Classification: <one of the five kinds>
    Evidence:       <capability id and engine (github-actions, gitlab or reference)>
    Reconciliation: <what you applied, or the change you propose and did not apply>

After a regeneration, show the clean `OK:` line as proof.

## Change the GitLab pipeline on request

This is for a user who asked for a pipeline change, not a way to clear a red check. Edit the
capability in `ci/capabilities/`, run `scripts/build-ci.ts`, then confirm with
`scripts/check-ci-parity.ts`, which also compares the GitHub Actions workflows. The checks
of the `gitlab-ci` skill apply to the generated file too.

## Next step

A proposed change that the contributor accepts goes to the `developer` skill, and the pull
request to `pr-logbook`. A new pipeline or a failing run is not drift: use the
`github-actions` or `gitlab-ci` skill.
