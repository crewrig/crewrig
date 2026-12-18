---
id: "0264"
slug: windows-timing-budget-calibration
status: implemented
complexity: small
interaction-mode: MINIMAL
related-issue: 1509
version: 2.2.0
---

# Windows timing-budget calibration

*Row W of the `large`-tier ticket #1231. It amends, by reference, the
budget rule carried by `specs/0243-usage-capture-hooks-typescript.md` (requirement 15),
`specs/0247-mempalace-transcript-hook-typescript.md` (requirement 19),
`specs/0248-worktree-git-guard-typescript.md` (requirement 33),
`specs/0240-runtime-foundations-shared-ts-modules.md` (requirements 13-14),
`specs/0258-skill-extension-bundled-scripts-typescript.md` (requirement 18) and
`specs/0261-e2e-harness-probes-typescript.md` (requirement 20). Parent requirement:
`specs/0215-shell-to-typescript-migration.md` requirement 15.*

## Intent

A maintainer whose pull request has nothing to do with the hooks no longer sees its
`windows-latest` jobs go red, and its seven sibling jobs cancelled, because one spawn
out of ten met a slow shared runner. The same checks still fail, and name the script,
the case, the budget and the measured time, when a change makes a hook slower for
real: a regression moves the whole distribution of runs, a stalled runner moves one
sample. Wall-clock bounds in the Windows-run tests follow the same distinction, and a
job time limit states what it guards against.

<!-- markdownlint-disable MD029 -->

## Requirements

### Verdict of the timing harness

1. **R1 — removed** (see #2140).
2. **R2 — removed** (see #2140).
3. **R3 — removed** (see #2140).
4. **Visibility of runs over the budget.** Every run over the budget SHALL be printed as
   `timing-budget: <script>[ [case <label>]] exceeded <M> ms: measured <t> ms (run <i>/<N>)`.
   When the step passes, each such line SHALL carry the trailing label `tolerated`. When the
   step fails on condition (a) of requirement 22, those lines SHALL carry no label; when N
   is 5 or more, the harness SHALL also print the median line of requirement 25 (below 5
   runs, condition (a) is "any run over the budget" and no median line is printed). When the
   step fails only on an exit status (condition (c)), the over-budget lines carry no label
   either. The success line SHALL keep its min, median, max and second-worst run, so a slow
   runner and an intermittent slowdown stay visible without failing the job.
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

### Calibration of the budgets

6. **Recalibration rule.** A budget SHALL be derived from at least 5 green
   `windows-latest` runs of its step as `max(3 x S, 300 ms)` rounded up to the next 50 ms,
   where S is the largest second-worst run over those runs. A budget MAY be lowered or
   raised by that rule on the evidence recorded in the pull request that changes it (a
   table of the observed distribution: runs, median of the medians, worst single run,
   largest second-worst run), and SHALL NOT exceed the initial value its carrier spec
   states (750 ms, 2000 ms and the other initial values stay hard caps).
7. **No value changes here.** This spec's implementation SHALL change no budget value
   in any workflow. The observed distribution it is based on, 12 green push runs of
   *Build and Validate* on `release/1231-ts-migration` on 2026-10-15 and 2026-10-16, is
   recorded in *Evidence* below; every budget stays below its carrier's cap, and the
   tightest observed ratio of worst run to budget is 0.79 (mempalace case a, 237.9 ms
   against 300 ms, a budget at the 300 ms floor). The rule of requirement 6 applies from
   the next recalibration onward.
8. **Amendment by reference.** From the merge of this spec, the following clauses of the
   carriers are replaced, and nothing else in them changes:
   - spec 0243 requirement 15: "A run that exceeds a budget SHALL fail its job" is
     replaced by requirements 22 to 25 and 4; "the rule that follows may only lower them" and the
     recalibration sentence `max(3 x the largest observed run, 300 ms)` rounded up to the
     next 50 ms "when that is lower than the initial value" are replaced by requirement 6;
   - spec 0247 requirement 19 as reworded: "A run that exceeds a budget SHALL
     fail its job" is replaced by requirements 22 to 25 and 4; "which the rule below may only lower"
     and the recalibration sentence "when that value is lower" are replaced by requirement 6;
   - spec 0248 requirement 33: "a run that exceeds it fails its job" is replaced by
     requirements 22 to 25 and 4; the recalibration sentence "when that is lower" is replaced by
     requirement 6;
   - spec 0258 requirement 18: "A run over its budget SHALL fail the job" is replaced by
     requirements 22 to 25 and 4; "never lowered again by a later run" and the formula
     `max(5 x the largest observed run, 750 ms)` are replaced by requirement 6, with the
     2000 ms initial value as the cap;
   - spec 0240 requirement 13: "fail the build ... when the measured time exceeds that
     budget" is replaced by requirements 22 to 25 and 4.

   The carrier clauses are therefore replaced by the median verdict: the step fails when
   the median of its runs is over the budget or any exit status is wrong, not when one run
   is over.

   The initial values, the per-job budgets and the naming of script, case, budget and
   measured time on failure stay with the carriers. Spec 0261 requirement 20's "generous
   bound" remains a hang guard and is not a budget of this spec.
9. **Documentation.** The header comment and the usage line of
   `scripts/check-timing-budget.ts`, and any document under `docs/` that states the
   verdict rule (the implementation SHALL search `docs/` for "tolerate", "ceiling",
   "second-worst" and "re-measured"), SHALL describe the verdict of
   requirements 22 to 25 and 4 and the recalibration of requirement 6; the
   usage line SHALL no longer list `--tolerate`. No hook budget value changes, so the
   expected diff to `docs/cli-matrix.md` is empty and the implementation PR SHALL say so.
   The carrier specs stay as merged: requirement 8 is the amendment, and no carrier spec
   file is edited.

### Wall-clock bounds in tests

10. **Shared helper.** A shared test helper `scripts/tests/lib/bounded-wall-clock.ts`
    SHALL export `bestOf(attempts, measure)`, default `attempts` 3, which passes when any
    attempt meets the bound and otherwise fails with the message of every attempt. The
    `measure` callback SHALL be free of side effects that a repeat would corrupt: it
    builds its own state or cleans up after itself, so attempts are independent. A
    stall of the runner hits one attempt; a regression hits all of them.
11. **Upper bounds only.** Only an upper bound on elapsed time SHALL go through
    `bestOf`. A lower bound (a timeout that must not fire early) SHALL stay strict and
    single-shot; where an existing assertion combines a lower and an upper bound, it
    SHALL be split into two assertions, the lower one outside `bestOf`.
12. **Targeted tests.** The following single-sample upper bounds SHALL go through
    `bestOf`, each keeping its present bound: `scripts/tests/service-probe.test.ts`
    `timeoutMs + 800` and the slow-drip bound of 1100 ms;
    `scripts/tests/mempalace-transcript-daemon.test.ts` upper bound of 9000 ms;
    `scripts/tests/mempalace-transcript-stop-summary.test.ts` 500 ms on a 50 MB tail; `scripts/tests/service-windows.test.ts` 5000 ms state read,
    the owner's bound of 2026-10-09. `BOUND_MS` in
    `scripts/tests/lib/windows-e2e-run.ts` SHALL be 30 000 ms; an entry passes only when its
    elapsed time is strictly below it. It is a hang guard, not a budget: only a hang or a
    pathological slowdown fails it. The bound is checked once the entry returns; an entry
    that never returns is stopped by the job's `timeout-minutes` (requirement 15), not by
    `BOUND_MS`. The implementation PR SHALL record next to it the per-entry maximum of
    requirement 21.
13. **Hang detection unharmed.** For a test whose guarded failure is "no timeout at all"
    (a call that never returns), the three attempts SHALL still end: each attempt keeps
    its own abort, so `bestOf` cannot turn a hang into a pass.
14. **Out of scope bounds.** The wall-clock bounds of the `service-exec` and
    `worktree-claim` tests that are skipped on `win32` SHALL NOT change.

### Job time limits

15. **Rule.** EVERY job that runs on `windows-latest` in the workflow files (`.github/workflows/_ci-windows.yml` since spec 0287)
    SHALL declare `timeout-minutes`, because GitHub offers no shared default and a
    composite-action step cannot carry one. The value SHALL be
    `max(10, ceil(3 x W / 60))` minutes, where W is the longest green duration
    (`started_at` to `completed_at`, in seconds) of that job over at least 20 green runs
    of `build.yml`. A grouped Windows job (spec 0047 R1, spec 0283 R5) has no run
    history of its own when it is created, so its W is provisional: the sum of the
    maxima of its member capabilities minus 30 seconds for each job it absorbed (the
    runner start and checkout paid once instead of per member, so a group of n members
    absorbed n - 1 jobs: `windows-governance`, with 3 members, takes 528 s minus 60 s,
    W = 468 s, and 24 minutes), and the value follows
    the same formula, so `timeout-minutes` is `max(10, ceil(3 x W / 60))`. The workflow
    SHALL carry a comment next to that `timeout-minutes` stating what the limit guards
    against (a hung step in any member) and that W is provisional. The first
    recalibration after 20 green runs of the grouped job replaces the provisional W by
    the measured one under the rule above. A job that is not grouped keeps its calibrated
    value until that recalibration, except the five queue-only lane successors, which
    requirement 26 governs: `windows-service-task` keeps 16 minutes, because its restart
    legs now run concurrently and its maximum of 383 s was measured before that change.
16. **Recorded durations.** The implementation PR SHALL record in its description, for
    each `windows-latest` job, the worst green duration (W of requirement
    15) and the limit; the comment next to each `timeout-minutes` of `_ci-windows.yml`
    carries the same figures.

### Proof

17. **Windows proof.** The implementation PR SHALL show, on `windows-latest`, one green
    run of every job that runs `scripts/check-timing-budget.ts` with the new harness
    (the capabilities `windows-node-floor-guard`, `windows-usage-capture`, `windows-worktree-git-guard`,
    `windows-mempalace-transcript`, `windows-extension-hooks`) and one green run of
    the test suites of requirement 12, each with the tolerated runs of the step visible
    in the log. Linux and macOS jobs stay green.

### Job-limit guard and CI surfaces

18. **Timeout presence test.** A test SHALL fail when any job of
    workflow file under `.github/workflows/` (`_ci-windows.yml` since spec 0287) that runs
    on `windows-latest` lacks `timeout-minutes`,
    or sets a `timeout-minutes` below the floor of 10. The limit values are re-derived
    by requirement 15 at the next recalibration; the test checks presence and the floor,
    not the derived value; the formula of a grouped job is checked by
    `scripts/tests/ci-windows-job-shape.test.ts` against the W its comment records, and
    the same test checks the derived value of the five lane successors (requirement 26).
19. **CI line ratchet.** The implementation PR SHALL bump the pin of the CI line ratchet
    in `scripts/tests/ci-shrink-report.test.ts` (`PIN`) by exactly the number of lines
    the PR adds to the ratcheted CI surfaces, SHALL keep the total at or under the floor
    that test declares, and SHALL state the reason for the bump in the PR body.
20. **GitLab parity unaffected.** The Windows jobs are `portability: specific`
    (GitHub-only), so the job limits do not change any GitLab surface, and the
    implementation PR SHALL say so.

### Per-entry timing line

21. **Per-entry timing line.** For every spawned entry checked through `check()` in
    `scripts/tests/lib/windows-e2e-run.ts`, the harness SHALL print exactly one log
    line naming the leg, the entry and its elapsed milliseconds, on a pass as well as
    on a failure (including a failure of the time bound), so that the per-entry
    maximum is observable in the job log. A run with no checked entry prints no such
    line.

### Median verdict

22. **Median verdict.** Over the N measured run times of one timing step,
    `scripts/check-timing-budget.ts` SHALL fail the step when (a) the median of the N run
    times is greater than the budget, or (c) any run's exit status differs from
    `--expect-exit`, and SHALL pass it otherwise. The median is the middle value for an odd
    N and the mean of the two middle values for an even N. When N is below 5, condition (a)
    SHALL instead be "any run is greater than the budget", so a short step stays strict: a
    median over two to four runs would hide a slow start in one of them. Condition (c) is
    strict on every run, whatever the timings. When N is 5 or more, a single run, or a
    minority of runs, over the budget SHALL NOT by itself fail the step.
23. **Hang bound kept.** Every spawn SHALL keep the wall-clock kill limit
    `max(10 s, 5 x the budget)`. A run killed by that limit has no exit status, so it fails
    condition (c) of requirement 22 and prints the exit-status line
    `timing-budget: <script>[ [case <label>]] exited null, expected <code> (run <i>/<N>)`;
    since the limit is above the budget, it also prints the unlabelled per-run line of
    requirement 4, so together they name the script, the case when there
    is one, the budget and the run index. A hang therefore still fails the step, and costs
    one bounded run.
24. **Option removed.** The harness SHALL NOT accept `--tolerate`. Passing it SHALL be a
    usage error with exit code 2 and a usage line, like any unknown option. A caller that
    wants a strict step passes nothing: with the median verdict, a step with every run over
    the budget, or most of them, fails.
25. **Median failure line.** When N is 5 or more and the step fails on the median, the
    harness SHALL print one more line,
    `timing-budget: <script>[ [case <label>]] median <m> ms over <N> runs exceeds the <M> ms budget`,
    after the per-run lines of requirement 4.
26. **Limit of the merge-queue lane successors.** `windows-crewrig-launcher`, `windows-crewrig-launcher-b`,
    `windows-crewrig-launcher-c`, `windows-crewrig-author` and `windows-crewrig-extension` SHALL declare
    `timeout-minutes` equal to `max(10, ceil((W + 300) / 60))`, where W is the longest green duration of the job
    (the measurement of requirement 15) and 300 s is one network stall (a `git fetch` timeout of 300 013 ms was
    measured on 2026-12-18). The three launcher shards run the same kind of suites and SHALL share one value,
    computed from the largest of their W. The factor 3 of requirement 15 does not apply to these jobs: it would
    reach or pass the 30-minute status-check timeout of the merge queue, and a limit at or above that timeout
    guards nothing against a hang of a job that starts with the group, since the entry is ejected before the limit fires. The limit bounds a hung step on a healthy runner; the queue timeout runs from the start of the group, and a successor starts after its lane predecessor. The comment next to each limit SHALL
    record W, its window and the 300 s, and a test SHALL check the formula and that the limit stays under 30
    minutes.

<!-- markdownlint-enable MD029 -->

## Scenarios

**Scenario:** A wrong exit status in one run fails the job

Given a step that expects exit status 1
When one of the 10 runs exits 0 and every run is within budget
Then the step exits 1 and names the run

**Scenario:** A real slowdown is caught

Given a hook that has become 1.5 times slower than its budget on every run
When the step runs
Then the second-worst run is over the budget as well and the step exits 1

**Scenario:** A stalled attempt does not fail a wall-clock test

Given a measurement wrapped in `bestOf` with a bound of 950 ms and three attempts
When the first attempt takes 1326 ms and the second takes 160 ms
Then `bestOf` passes, and does not run the third attempt

**Scenario:** A slowdown on every attempt fails a wall-clock test

Given a measurement wrapped in `bestOf` with a bound of 950 ms and three attempts
When every attempt takes more than 950 ms
Then `bestOf` fails and its message lists the time of each attempt

**Scenario:** A lower bound is not softened

Given the timeout test of `service-probe.test.ts` for a 150 ms timeout
When the probe returns after 100 ms
Then the test fails on its lower bound, whatever the upper-bound attempts did

**Scenario:** A job without a limit is caught

Given a `windows-latest` job of a workflow file with no `timeout-minutes`
When the test of requirement 18 runs
Then it fails and names the job

**Scenario:** A limit below the floor is caught

Given a `windows-latest` job with `timeout-minutes: 5`
When the test of requirement 18 runs
Then it fails and names the job

**Scenario:** A hung lane successor is stopped at its limit

Given `windows-crewrig-launcher-b` with `timeout-minutes: 16`, and a step of its job that never returns
When the job runs past 16 minutes
Then the job fails at 16 minutes, not at the 45 minutes of the former limit, and its limit is under the merge queue's 30-minute status-check timeout

**Scenario:** An entry slower than the old bound passes

Given an entry checked through `check()` that takes 10 019 ms and whose assertions hold
When `check()` runs
Then no failure is recorded for the time bound, and the timing line of requirement 21
shows 10 019 ms.

**Scenario:** An entry slower than the bound is still reported

Given an entry checked through `check()` that returns after 30 001 ms
When `check()` runs
Then a failure is recorded naming the leg, stating that the run reached or exceeded the
30 000 ms bound, and carrying the run's diagnostic, and the timing line of requirement
21 shows 30 001 ms.

**Scenario:** A green run prints one timing line per checked entry

Given a green run of the three legs (`direct`, `cmd`, `pwsh`)
When the job log is read
Then each leg shows one timing line per entry it checked through `check()`, each with
the leg, the entry and its milliseconds.

**Scenario:** One spike among ten runs passes

Given a step with a 550 ms budget, 10 runs, nine runs near 200 ms and one run of 4669.6 ms
When the step runs
Then it exits 0, the 4669.6 ms run is printed with the label `tolerated`, and the success
line shows min, median, max and second-worst.

**Scenario:** Two spikes among ten runs pass

Given a step with a 550 ms budget, 10 runs, eight runs near 180 ms, one run of 4669.6 ms
and one run of 2008.0 ms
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

## Out of scope

- Changing the behaviour of any hook, or any budget value (requirement 7), or any initial
  value or cap of a carrier spec.
- Raising the budgets by a factor, or deriving a budget from a baseline kept across CI
  runs (see *Rejected alternatives*).
- Retrying a failed job or step in CI.
- Surfacing the root failing job under cancel-on-failure (#1742).
- Changing any N, or the calibration rule of requirement 6.
- Root-causing the `windows-service-task` hang beyond the bound of requirement 15.
- Wall-clock tests that do not run on `windows-latest`, including the `service-exec` and
  `worktree-claim` bounds that are skipped on `win32`.
- Adding a `timeout-minutes` to a job that does not run on `windows-latest`, and any change
  to the limits of such jobs.
- Other flaky tests and CI failures: #1599, #1545, #1601, #1611, J2 (#1343) and J4 (#1344).
  Issue #1494 is closed as obsolete.

## Open questions

- None. The caps and the values kept are fixed by requirements 6 and 7.

## Evidence

Failures on `windows-latest` with no hook change in the diff:

- Run 37954448293 (pull request #1505, 2026-10-09). Attempt 1 failed the statusline shim
  step, 681.0 ms against 550 ms (run 4 of 10); attempt 2 failed the slow-path step,
  1195.0 ms against 1000 ms (run 1 of 10). Same head, hook-unrelated pull request. Each
  failure ran the cancel-on-failure action and left about seven sibling jobs
  `cancelled`.
- Run 38006409617, job 114076112415: `service-probe.test.ts`, "the timeout is the caller's
  parameter and bounds a silent server", `1326 ms for 150` against the bound
  `timeoutMs + 800`. The rerun passed on the same head.

Observed distribution, step by step (n runs of the step, each of 10 spawns; "median" is
the median of the step medians, in ms):

| Job, script and case | Budget | n | Median (low to high) | Worst single run |
|---|---:|---:|---|---:|
| windows-usage-capture, `usage-capture.ts` fast | 400 | 11 | 85 (65 to 106) | 117.7 |
| windows-usage-capture, `usage-capture.ts` slow | 1000 | 11 | 165 (126 to 207) | 394.2 |
| windows-usage-capture, `antigravity-statusline-shim.ts` | 550 | 11 | 154 (120 to 189) | 199.8 |
| windows-mempalace-transcript, case a-posttooluse-direct | 300 | 10 | 95 (73 to 123) | 237.9 |
| windows-mempalace-transcript, case b-legacy-disabled | 300 | 10 | 84 (67 to 97) | 128.0 |
| windows-mempalace-transcript, case c-stop-50mb-transcript | 550 | 10 | 186 (147 to 208) | 299.3 |
| windows-mempalace-transcript, case d-nothing-listening | 550 | 10 | 188 (147 to 227) | 237.3 |
| windows-worktree-git-guard, fast | 750 | 11 | 88 (60 to 108) | 119.4 |
| windows-worktree-git-guard, slow (refused and allowed) | 2000 | 22 | 214 (139 to 269) | 320.9 |
| windows-node-floor-guard | 750 | 11 | 48 (38 to 59) | 94.1 |
| windows-extension-hooks, three cases | 750 | 11 each | 82 to 83 (59 to 111) | 136.3 |

The two red outliers of run 37954448293 are 4.4 and 7.2 times the median of their step: a
heavy tail of single runs, not a shift of the distribution. No green run of the table
comes within 0.79 of its budget.

Job limits of requirement 26, from the jobs API on 2026-12-18, over green jobs of at least
100 s (not gate-skipped): `main` push and `merge_group` runs 2026-12-18 09:26-21:49 UTC, and
`pull_request` runs 2026-12-17 09:34 to 2026-12-18 21:33 UTC as a cross-check. W is the
combined maximum of the job, and the three launcher shards take the largest, 619 s:

| Job | Runs | n | Median (s) | p95 (s) | Max (s) | Limit (min) |
|---|---|---:|---:|---:|---:|---:|
| `windows-crewrig-launcher` | `main`, `merge_group` | 18 | 355 | 467 | 467 | 16 |
| `windows-crewrig-launcher` | `pull_request` | 46 | 323 | 435 | 449 | 16 |
| `windows-crewrig-launcher-b` | `main`, `merge_group` | 19 | 396 | 619 | 619 | 16 |
| `windows-crewrig-launcher-b` | `pull_request` | 46 | 391 | 480 | 553 | 16 |
| `windows-crewrig-launcher-c` | `main`, `merge_group` | 19 | 336 | 506 | 506 | 16 |
| `windows-crewrig-launcher-c` | `pull_request` | 46 | 338 | 408 | 507 | 16 |
| `windows-crewrig-author` | `main`, `merge_group` | 19 | 373 | 485 | 485 | 14 |
| `windows-crewrig-author` | `pull_request` | 43 | 357 | 411 | 420 | 14 |
| `windows-crewrig-extension` | `main`, `merge_group` | 10 | 114 | 142 | 142 | 10 |
| `windows-crewrig-extension` | `pull_request` | 29 | 110 | 143 | 154 | 10 |

Run 50393454060 (`merge_group`, pull request #2452, 2026-12-18) failed `modules / node-24-0-floor`
on `git fetch` with `Connection timed out after 300013 milliseconds`: a healthy runner lost 300 s
on one network call, the allowance of requirement 26. Job 155460977439 (run 50388187969) had a step
that never reported and held its runner for 2211 s (37 minutes), and its 45-minute guard was still 8 minutes away when
it was reaped; no suite could be named from the logs.

## Rejected alternatives

- **Median-only verdict below 5 runs.** It hides a slow start in one run of three or four,
  so a step of fewer than 5 runs stays strict (requirement 22). From 5 runs the median
  verdict is the rule (requirement 22).
- **A percentile against a baseline kept across CI runs** (an artifact or a cache). The
  stored baseline drifts and becomes the flaky component, and the first run of a pull
  request has nothing to compare with.
- **Retry the whole step once.** It doubles Windows minutes on every red, a retry samples
  the same heavy-tailed distribution, and "passes on the second try" masks regressions.
  The in-step rule of requirement 22 carries the same information without a second
  job start.
- **Raise every budget (for example by 2 times).** The red cases were 1.2 times over; to
  absorb an outlier 7 times the median a budget would sit at 10 times the median and stop
  catching a regression of 3 to 4 times.
- **Keep "only lower" and rerun red jobs by hand** (`gh run rerun`). That is the status
  quo; each red cancels about seven sibling jobs through cancel-on-failure.
- **A fake monotonic clock in the wall-clock tests.** It removes the flake but stops
  proving that the real timer fires in real time, which is what the probe test exists to
  show. `bestOf` keeps the real clock.
- **One delta-spec per carrier.** The rule lives in six specs; one delta each would be as
  many one-file spec-PRs for a single rule, and the carriers would keep drifting apart.
  Requirement 8 amends them by reference instead, and the carrier files stay as merged.
