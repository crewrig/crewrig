# CI time budget

<!-- crewrig-doc: section=reference nav_order=180 published=true title="CI time budget" -->

`ci/ci-budget.yml` holds the time budget of the CI pipeline (spec 0147 R1 and R40 to R47; ADR-0030 decision 11). `task ci:ci-budget`, which runs `scripts/ci-budget-check.ts`, reads it on every change and fails when a value is exceeded. This page describes the two kinds of value in the file: the tier budgets, and the per-class job maxima (`per_class_jobs`).

## Tier budgets

`tiers.draft`, `tiers.ready` and `tiers.queue` each hold `critical_path_s` and `runner_minutes`. The check projects both from the committed needs graph of `build.yml` and its reusable workflows. The critical path is the p50 chain of the jobs plus the root sum of squares of their spreads (p90 minus p50, from `ci/ci-durations.json`), with a 19 s start per job; the runner-minutes are the sum of the p50 durations. It fails when a projection is over its value. The model is spec 0147 R43.

`slo_p90_s`, `slo_target_s` and `per_merged_pr_runner_minutes` are validated and carried with their reasons. This check compares only `critical_path_s` and `runner_minutes`. The [weekly SLO report](#weekly-slo-report) measures `slo_p90_s` and `per_merged_pr_runner_minutes` on real runs.

Every value carries `value`, a one-line `reason` and the `issue` that set it.

## The ready tier and the reuse delta

The `ready` budget stays the worst case: the full ready set, which runs whenever the ready run cannot reuse a draft result. The check projects that set and nothing else for `ready`.

When `gh pr ready` follows a green draft run of the same head SHA, base commit, merge-ref tree and selection, the ready run reuses that result (spec 0329 R38 to R40, ADR-0030 amendment of 2026-12-20): `ratchet`, `lint-typescript`, `modules` and `extensions` skip, and only `pr-scope`, `gate / paths-plan`, three delta jobs, `ci-result` and the Windows jobs that the selection picks start. The delta jobs are `governance / checks` (for `lint-specs`), `governance / check-spec-id-reserved` and `integration / skill-evals-attestation` (spec 0329 R39, issue #2639): the draft run relaxes two of these checks, and the third reads the remote. They run on every reused ready run, and `ci-result` fails when one of them is not green. The run cites the draft run id. A fork and any doubt run the full set.

The architect measured the two ends on a scratch copy, before the three delta jobs were added. These add about 76 s of runner time (medians of 60 green runs since 2026-12-24: 52 s, 10 s and 14 s), and `governance / checks` ends about 91 s after the run starts. They are not budget values and no file holds them as limits:

| Ready run | Critical path | Runner-minutes |
| --- | --- | --- |
| Worst case of the delta (the selected Windows heads run) | 299 s | 15.13 |
| Empty delta (no Windows head selected) | 68 s | 0.48 |

The four Linux callers need `[gate, pr-scope]`, so the end-time skew of `pr-scope` can lengthen the path to them (median 4 s, maximum 19 s in 15 of 24 runs); the model of the critical path does not see it. Lowering the `ready` budget to the delta is a later option, not part of this change.

## Before a ticket that speeds up the CI

Run the trial of the durations refresh first. It takes about two minutes and writes nothing:

```sh
GH_TOKEN="$(gh auth token)" task ci:ci-durations-refresh -- --check-only
```

It shows whether the refresh can measure every job, which jobs have already drifted from `ci/ci-durations.json`, and which have too few samples. The figure of a job comes from its newest 20 green samples, so a speed-up shows in full in the budget check only after 20 green runs of that job. Plan for that delay: until then the final figures are projections.

## Weekly SLO report

The `ci-durations-refresh` workflow writes the measured SLOs to its job summary, every Monday and on each manual dispatch (spec 0147 R48). The step runs whatever the result of the refresh step. It reads the `build.yml` runs of the last 7 days; to read another window, run it locally with a token:

```sh
GH_TOKEN="$(gh auth token)" task ci:ci-durations-refresh -- --slo-report --since 2026-12-22 --until 2026-12-27T12:45:00Z
```

| Row or line | What it holds |
| --- | --- |
| `draft`, `ready` (full set), `ready` (draft result reused), `queue` | Completed runs (passed and failed), failed runs, p50 and p90 of the wall time, p90 SLO of the tier. |
| Runner-minutes per merged pull request | The runner-minutes of every run read, over the pull requests merged in the same span, against `per_merged_pr_runner_minutes`. |

- A run takes its outcome class from [`ci-run-outcomes`](ci-run-outcomes.md). Superseded runs and manual cancellations enter no percentile.
- A p90 above its SLO, or a mean above the budget, prints a `::warning::`. The job stays green (owner decision of 2026-12-27, #2642).
- A read that still fails after its retries fails the job, and the scheduled-failure alert reports it.
- The report reads at most 500 runs, so that one weekly run leaves room in the 1,000 requests per hour of the workflow token. A busy week holds more: the report then covers a shorter span, and says which.
- Only the latest attempt of a re-run is counted.

## Per-class job maxima

`per_class_jobs` bounds the number of jobs that a change to one file of a class starts. A class is a kind of file, such as a lockfile, a workflow or documentation prose. Each entry names one tracked file of its class as the `reference`.

| Field | Meaning |
| --- | --- |
| `class` | Name of the class. Unique and non-empty. |
| `reference` | One tracked repository file, given as a repository-relative path with no leading `/` and no `..`. |
| `draft` | Most jobs that a pull request changing only the reference starts under the draft tier. Integer, 1 or more. |
| `ready` | The same under the ready tier. Integer, 1 or more. |
| `reason` | One line: what the class is, the measurement, and the end value the owner set. |
| `issue` | Number of the issue that set the values. Integer, 1 or more. |

The list may be empty. An entry that breaks one of these rules fails the check, and the message names the entry.

### How a count is made

For each entry the check builds a synthetic pull request whose only changed file is the `reference`. It takes the path selection of that change from `planAll` in `scripts/lib/ci-paths-gate/plan.ts`, the same decision the pull-request pipeline takes, and the `spec-only` output that `scripts/ci-pr-scope.ts` gives it. It then counts the jobs that would start under the draft tier and under the ready tier. The count includes the orchestration jobs. A job's duration plays no part, so a count needs no measurement.

The counts are printed beside their maxima in the table and in the job summary. The `--json` output has the same rows in its `classes` array.

A count moves when a capability's `paths:` in `ci/capabilities/` change, when a `needs:` or an `if:` of a workflow changes, or when a file is added to or removed from the set that a capability selects. Those are the changes the maxima guard.

### Outcomes

- A count over its maximum fails the check. The message names the class, the tier, the count and the maximum. The usual cause is a widened trigger: a capability that now selects a whole directory of documentation starts the jobs of the documentation class for every documentation change.
- A count equal to its maximum passes.
- A count under its maximum passes with a `WARN` line that names the count the maximum can be lowered to. The warning never fails the check.
- A `reference` that git does not track fails the check, and the message names the class and the reference. That class gets no row.

### Raising a maximum

A maximum is raised only by a reviewed edit of `ci/ci-budget.yml` in the pull request that raises the count, with a `reason` that states why (spec 0147 R41 and ADR-0030 decision 11). No label, bot or override flag raises a maximum.

### Lowering a maximum

Lowering needs no review beyond the one-line `reason` that every value carries. Set the maximum to the count that the warning names, and update `reason` and `issue` to say which change lowered it.

### Re-measuring after a sibling merge

A merged sibling change can move the counts of several classes. After you rebase on `main`, run `task ci:ci-budget`, or `node scripts/ci-budget-check.ts`, and read the per-class table:

- A new failure is a count that rose. Fix the change that raised it, or raise the maximum in a reviewed edit with its reason.
- A new warning is a count that fell. The maximum may be lowered to the value the warning names.

### Fixing an untracked reference

When a reference is renamed, moved or deleted, the check fails with `is not tracked by git`. In the same pull request as the rename, point `reference` at a tracked file of the same class, and keep the `reason` accurate.

## Related

- `scripts/ci-budget-check.ts`: the method, the output and the exit codes, in its header comment.
- `scripts/lib/ci-budget/classes.ts`: the per-class count.
- Spec 0147, requirements 41 to 47.
