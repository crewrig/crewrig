---
id: "0264"
slug: windows-timing-budget-calibration
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2140
version: 2.0.0
---

# Windows timing-budget calibration

*Delta-03 of `specs/0264-windows-timing-budget-calibration.md`, raised by issue #2140
(two isolated spikes failed the `windows-mempalace-transcript` step and the cancel-on-failure
action then cancelled 84 jobs). Delta-01 (issue #1776) and delta-02 (issue #2066) exist on
`main`; this delta builds on them. It replaces the verdict of the parent (requirements 1 to
3, as modified by delta-01 requirement 3), modifies requirements 4, 5, 8 and 9, and removes
the `--tolerate` option. Requirements 6 and 7 (calibration, no value change), 10 to 17,
delta-01 requirements 15, 16 and 18 to 20 and delta-02 requirement 21 are unchanged. The
version is MAJOR because the contract of the verdict breaks: a caller that passes
`--tolerate` now gets a usage error.*

## ADDED

<!-- markdownlint-disable MD029 -->

### Requirements

22. **Median verdict.** Over the N measured run times of one timing step,
    `scripts/check-timing-budget.ts` SHALL fail the step when (a) the median of the N run
    times is greater than the budget, or (c) any run's exit status differs from
    `--expect-exit`, and SHALL pass it otherwise. The median is the middle value for an odd
    N and the mean of the two middle values for an even N. When N is below 5, condition (a)
    SHALL instead be "any run is greater than the budget", so a short step stays strict as
    under the parent's default (K = 0 below 5 runs): a median over two to four runs would
    hide a slow start in one of them. Condition (c) is unchanged: the exit status stays
    strict on every run, whatever the timings. When N is 5 or more, a single run, or a
    minority of runs, over the budget SHALL NOT by itself fail the step.
23. **Hang bound kept.** Every spawn SHALL keep the wall-clock kill limit
    `max(10 s, 5 x the budget)`. A run killed by that limit has no exit status, so it fails
    condition (c) of requirement 22 and prints the exit-status line
    `timing-budget: <script>[ [case <label>]] exited null, expected <code> (run <i>/<N>)`;
    since the limit is above the budget, it also prints the unlabelled per-run line of
    requirement 4 (as modified below), so together they name the script, the case when there
    is one, the budget and the run index. A hang therefore still fails the step, and costs
    one bounded run.
24. **Option removed.** The harness SHALL NOT accept `--tolerate`. Passing it SHALL be a
    usage error with exit code 2 and a usage line, like any unknown option. A caller that
    wants a strict step passes nothing: with the median verdict, a step with every run over
    the budget, or most of them, fails.
25. **Median failure line.** When N is 5 or more and the step fails on the median, the
    harness SHALL print one more line,
    `timing-budget: <script>[ [case <label>]] median <m> ms over <N> runs exceeds the <M> ms budget`,
    after the per-run lines of requirement 4 (as modified below).

### Scenarios

**Scenario:** One spike among ten runs passes

Given a step with a 550 ms budget, 10 runs, nine runs near 200 ms and one run of 4669.6 ms
When the step runs
Then it exits 0, the 4669.6 ms run is printed with the label `tolerated`, and the success
line shows min, median, max and second-worst.

**Scenario:** Two spikes among ten runs pass

Given a step with a 550 ms budget, 10 runs, eight runs near 180 ms, one run of 4669.6 ms
and one run of 2008.0 ms (the numbers of run 45231507922, case `c-stop-50mb-transcript`)
When the step runs
Then it exits 0, both spike runs are printed with the label `tolerated`, and no
re-measurement happens.

**Scenario:** A uniform slowdown fails

Given a step with a 550 ms budget and 10 runs, every run taking 825 ms (1.5 x the budget)
When the step runs
Then it exits 1, every run is printed without a label, and the median line of requirement 25
is printed.

**Scenario:** A partial regression over half the runs fails

Given a step with a 550 ms budget and 10 runs, where 6 runs take 700 ms and 4 take 200 ms
When the step runs
Then the median is 700 ms, the step exits 1, and the six runs over the budget and the
median line are printed.

**Scenario:** A wrong exit status on one run fails whatever the timings

Given a step that expects exit status 0 and whose 10 runs are all within the budget
When one run exits with status 1
Then the step exits 1 and names the run.

**Scenario:** A hung run is killed and fails

Given a hook that never exits on one run
When that run reaches the wall-clock limit of `max(10 s, 5 x budget)`
Then the run is killed, the step exits 1, and the exit-status line and the unlabelled
per-run line of requirement 4 name the script, the case, the budget and the run index.

**Scenario:** `--tolerate` is a usage error

Given the option `--tolerate 1` on the command line, with otherwise valid options
When the harness starts
Then it exits 2 with a usage line and runs nothing.

**Scenario:** A short step is strict

Given a step with `--runs 4` and a 550 ms budget
When three runs take 200 ms and one run takes 600 ms
Then the step exits 1 and the 600 ms run is printed without a label.

## MODIFIED

### Requirements 1, 2 and 3 (verdict rule, tolerance option, ceiling)

Original of requirement 1:

> 1. **Verdict rule.** Over the N runs of one timing step, `scripts/check-timing-budget.ts`
>    SHALL fail the step when any of the following holds, and SHALL pass it otherwise:
>    (a) more than K runs took longer than the budget; (b) any run took longer than the
>    ceiling of requirement 3; (c) any run's exit status differs from `--expect-exit`.
>    Condition (c) is unchanged by this spec: the exit status stays strict on every run.

Original of requirement 2:

> 2. **Tolerance option.** The harness SHALL accept a new optional `--tolerate <K>` option,
>    a non-negative integer. Without it, K SHALL be 1 when N is at least 5 and 0 when N is
>    below 5. [...]

Original of requirement 3, as modified by delta-01:

> 3. **Ceiling.** The ceiling SHALL be three times the budget. A run over the ceiling SHALL
>    be re-measured ONCE immediately, the confirmation run: [...] The harness SHALL bound
>    every run, the confirmation run included, with a wall-clock limit of
>    `max(10 s, 5 x budget)` [...]

Replacement: requirements 1 to 3 are replaced as a whole by requirements 22 to 25 above.
The count K, the `--tolerate` option, the default K rule, the K-at-or-above-N notice, the
three-times ceiling, the confirmation run and its `ceiling run re-measured` line, and the
`CEILING_FACTOR` concept cease to exist. The wall-clock kill limit of delta-01 requirement 3
moves to requirement 23 and applies to the single measured run of each index. References to
"requirement 1(a)", "1(b)", "1(c)" elsewhere in the parent and in delta-01 are read as
requirement 22 (a) and (c); "1(b)" has no counterpart.

### Requirement 4 (visibility of tolerated runs)

Original:

> 4. **Visibility of tolerated runs.** Every run over the budget SHALL be printed. A run
>    the verdict tolerated SHALL carry the label `tolerated`; a run that fails the step
>    SHALL be printed exactly as before this spec:
>    `timing-budget: <script>[ [case <label>]] exceeded <M> ms: measured <t> ms (run <i>/<N>)`.
>    The success line SHALL keep its min, median and max and SHALL add the second-worst
>    run, so a slow runner stays visible without failing the job.

Replacement:

4. **Visibility of runs over the budget.** Every run over the budget SHALL be printed as
   `timing-budget: <script>[ [case <label>]] exceeded <M> ms: measured <t> ms (run <i>/<N>)`.
   When the step passes, each such line SHALL carry the trailing label `tolerated`. When the
   step fails on condition (a) of requirement 22, those lines SHALL carry no label; when N
   is 5 or more, the harness SHALL also print the median line of requirement 25 (below 5
   runs, condition (a) is "any run over the budget" and no median line is printed). When the step fails only on an exit status (condition
   (c)), the over-budget lines carry no label either. The success line SHALL keep its min,
   median, max and second-worst run, so a slow runner and an intermittent slowdown stay
   visible without failing the job.

### Requirement 5 (real regressions still fail)

Original:

> 5. **Real regressions still fail.** A change that slows a hook shifts the whole
>    distribution, so the second-worst run crosses the budget as well and the step fails.
>    The harness test SHALL prove this with a distribution in which every run is 1.5 times
>    the budget.

Replacement:

5. **Real regressions still fail.** A change that slows a hook shifts the whole
   distribution and moves its median, so the median crosses the budget and the step fails;
   a stalled runner moves a few samples and does not. The harness test
   (`scripts/tests/check-timing-budget.test.ts`) SHALL prove, with injected timings through
   the existing injectable runner and clock, deterministically and without sleeping:
   (1) one spike far over the budget (4669.6 ms among nine runs near 200 ms, budget
   550 ms) passes; (2) two spikes (4669.6 ms and 2008.0 ms among eight runs near 180 ms)
   pass; (3) a distribution in which every run is 1.5 times the budget fails; (4) a
   partial regression in which 6 of 10 runs exceed the budget fails; (5) a wrong exit
   status on any single run fails whatever the timings; (6) a killed (hung) run fails;
   (7) a 4-run step with one run over the budget fails; (8) a 5-run step with one run over
   the budget passes.
   A test SHALL also prove that `--tolerate` is a usage error with exit code 2.

### Requirement 8 (amendment by reference)

Requirement 8 stays valid as written, with one reading change: wherever it replaces a
carrier clause of the form "a run over the budget fails" by "requirements 1 to 4", it
replaces it by requirements 22 to 25 and requirement 4 as modified here. The carrier
clauses it names (specs 0243 requirement 15, 0247 requirement 19, 0248 requirement 33,
0240 requirement 13, 0258 requirement 18) are therefore replaced by the median verdict:
the step fails when the median of its runs is over the budget or any exit status is wrong,
not when one run is over. The recalibration replacements (requirement 6) are untouched.

### Requirement 9 (documentation)

Original:

> 9. **Documentation.** The harness header comment, the usage line it prints and any
>    document that states the budget rule SHALL describe the verdict of requirements 1 to
>    4 and the recalibration of requirement 6. [...]

Replacement:

9. **Documentation.** The header comment and the usage line of
   `scripts/check-timing-budget.ts`, and any document under `docs/` that states the
   verdict rule (the implementation SHALL search `docs/` for "tolerate", "ceiling",
   "second-worst" and "re-measured"), SHALL describe the verdict of
   requirements 22 to 25 and 4 as modified here and the recalibration of requirement 6; the
   usage line SHALL no longer list `--tolerate`. No hook budget value changes, so the
   expected diff to `docs/cli-matrix.md` is empty and the implementation PR SHALL say so.
   The carrier specs stay as merged: requirement 8, read as modified here, is the
   amendment, and no carrier spec file is edited.

### Requirement 17 (Windows proof), reading only

The proof requirement is unchanged; "the tolerated runs of the step visible in the log" now
refers to the `tolerated` label of requirement 4 as modified here.

## REMOVED

- Requirement 1 (verdict rule), requirement 2 (tolerance option) and requirement 3
  (ceiling, with its delta-01 confirmation run), quoted above, replaced by requirements 22
  to 25.
- The scenarios of the parent and of delta-01 that exercise the removed mechanisms: "One
  slow spawn among ten does not fail the job", "Two runs over budget fail the job", "A run
  over three times the budget fails the job", "`--tolerate 0` restores the strict verdict",
  "A short step is strict by default", "A malformed tolerance is a usage error", "A
  tolerance at or above the run count is announced", "A one-off stall on the ceiling run
  does not fail the step", "A stall that reproduces still fails", "A confirmation run with a
  different exit status fails", "A confirmation run that hangs is killed and fails", "A
  confirmed outlier still counts toward the tolerance". Their intent survives in the
  scenarios above where it still applies. The scenarios "A wrong exit status in one run
  fails the job" and "A real slowdown is caught" of the parent stay valid.

## Rationale

Evidence. Run 45231507922 (pull request #2135), job `windows-mempalace-transcript`, case
`c-stop-50mb-transcript`, budget 550 ms, 10 runs: run 2 measured 4669.6 ms then 199.9 ms on
re-measure; run 7 measured 2008.0 ms then 156.3 ms. Under delta-01 requirement 3 a
confirmed outlier still counts as one run over the budget toward K (default 1), so two
isolated spikes failed the step, and cancel-on-failure cancelled 84 jobs. The per-run
ceiling, one re-measure and a K-count verdict sample per run, so k independent spikes
fail it, on a shared hosted runner where spikes are independent of the hook.

Choice. A median verdict is robust to up to 4 spikes at N = 10 (the median is the mean of
ranks 5 and 6) and fails as soon as a regression pushes more than half the runs over the
budget. At exactly 5 of 10 runs slowed, the outcome depends on the magnitude: the median is
the mean of one slow and one fast run, so 5 runs at 700 ms and 5 at 200 ms (median 450 ms)
pass a 550 ms budget. The budget already
carries 3x headroom over the green second-worst run (requirement 6), so a median over the
budget is a real shift. Calibration (requirement 6) and every budget value are unchanged;
Issue 1509 calibrated them and this delta changes the verdict only.

Reversal of a parent decision. The parent rejected a *Median-only verdict* because "it
ignores a regression that touches only the tail of a hook that runs on every tool call, and
hides a slow start in one run of three". This delta reverses that decision for N of 5 or
more, on the evidence of #1776 and #2140: on shared hosted runners the tail is dominated by
runner spikes independent of the hook, and the per-run mechanisms layered on top (K, the
ceiling, the re-measure) failed twice on spikes and never on a regression. The second
objection still holds and is kept: below 5 runs the verdict stays strict (requirement 22).
The first objection is the accepted trade-off below.

Rejected alternatives.

- **(A) Keep the ceiling and the re-measure, stop counting confirmed outliers toward K.**
  It still fails when a spike lands between the budget and the ceiling together with one
  more spike, and keeps a three-mechanism verdict.
- **(B) A higher quantile such as p75 or p80 (rank 8 of 10).** It tolerates only 2 spikes at
  N = 10, so a third spike fails again; the median tolerates up to 4.
- **(C) Raise N or the budgets.** That is a recalibration problem, not a verdict problem,
  and costs more Windows minutes.
- **(D) Exempt the Windows lane from the hard timing gates.** It loses the only Windows
  regression signal.
- **(E) Retry the whole step.** Already rejected by the parent (*Rejected alternatives*).

Accepted trade-off. For 5 runs or more, an intermittent regression that slows fewer than
half the runs no longer fails the step. The success line's max and second-worst, and the
`tolerated` lines, keep it visible in the log.

<!-- markdownlint-enable MD029 -->

## Out of scope

- Surfacing the root failing job under cancel-on-failure (#1742).
- Changing any budget value, any N, or the calibration rule of requirement 6.
- The e2e harness `BOUND_MS` (delta-02) and the job time limits (delta-01 requirements 15,
  16, 18 to 20).

## Open questions

- None.
