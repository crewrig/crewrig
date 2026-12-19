# CI time budget

<!-- crewrig-doc: section=reference nav_order=180 published=true title="CI time budget" -->

`ci/ci-budget.yml` holds the time budget of the CI pipeline (spec 0147 R1 and R40 to R47; ADR-0030 decision 11). `task ci:ci-budget`, which runs `scripts/ci-budget-check.ts`, reads it on every change and fails when a value is exceeded. This page describes the two kinds of value in the file: the tier budgets, and the per-class job maxima (`per_class_jobs`).

## Tier budgets

`tiers.draft`, `tiers.ready` and `tiers.queue` each hold `critical_path_s` and `runner_minutes`. The check projects both from the committed needs graph of `build.yml` and its reusable workflows: the critical path on the p90 durations of `ci/ci-durations.json` (with a 19 s start per job), and the runner-minutes on the p50 durations. It fails when a projection is over its value.

`slo_p90_s`, `slo_target_s` and `per_merged_pr_runner_minutes` are validated and carried with their reasons. This check compares only `critical_path_s` and `runner_minutes`.

Every value carries `value`, a one-line `reason` and the `issue` that set it.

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
