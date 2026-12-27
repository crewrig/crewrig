# CI run outcomes

<!-- crewrig-doc: section=reference nav_order=170 published=true title="CI run outcomes" -->

`scripts/ci-run-outcomes.ts` reads the runs of one workflow and reports, for
each outcome class, the number of runs, their share of the classified runs,
and their runner-minutes. It is a measurement tool: it reads GitHub Actions
through `gh api` JSON endpoints, writes nothing and gates nothing.

The conclusion of a run is not enough to measure failures. A run cancelled by
`cancel-on-failure` reads `cancelled`, and so do its jobs, but its composite
step `Run ./.github/actions/ci-job` reads `failure`. A count of runs with
conclusion `failure`, which is what `gh run list` filters on, misses these
runs. The tool reads the steps of every job and counts such a run as `failed`
(ticket #2414).

## Usage

```sh
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-run-outcomes.ts --since 2026-12-01 --limit 300
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--workflow` | `build.yml` | Workflow file name or numeric id. |
| `--event` | `pull_request` | Event of the runs to read. |
| `--since` | none | Runs created on or after this date. |
| `--until` | none | Runs created on or before this date. |
| `--limit` | `300` | Newest runs to read. A window cut by the limit says so. |
| `--repo` | from `origin` | `owner/name` of the repository to read. |
| `--concurrency` | `6` | Job listings in flight at once. |
| `--json` | off | One JSON document instead of the table. |
| `--strict` | off | Exit 3 when a gap remains (see below). |

`--since` and `--until` take `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SSZ`, both
inclusive. Every line of text output starts with the prefix `ci-run-outcomes:`
followed by a space.

Exit codes: `0` the report was printed; `1` an internal error, such as a
listing that failed after its retries or a 4xx answer from `gh`; `2` a usage
error; `3` `--strict` and at least one gap.

## Classes

The rules apply in this order; the first one that matches decides the class.

| Order | Class | Rule |
| --- | --- | --- |
| 1 | `pending` | The run status is not `completed`. Counted apart, in no rate. |
| 2 | `unknown` | The job listing of the run could not be read (a gap). Counted apart, in no rate. |
| 3 | `failed` | A job or a step has conclusion `failure` or `timed_out`, or the run itself concluded `failure`, `timed_out` or `startup_failure`. Whatever the run conclusion, except a replaced run whose only failing job is `ci-result` (class `superseded`). |
| 4 | `passed` | The run concluded `success`. |
| 5 | `superseded` | The run concluded `cancelled`, a newer run of the same workflow on the same head branch and head repository started after this run started and before this run's `updated_at`, and no job other than `ci-result` is failing. `ci-result` fails on the cancelled jobs it needs, so its failure alone says nothing about a replaced run. |
| 6 | `cancelled-other` | Any other `cancelled` run, such as a manual cancellation. |
| 7 | `unknown` | Any other conclusion, such as `skipped` or `action_required`. Counted apart, in no rate. |

A failing step of a `continue-on-error` job still makes a run `failed`. On
`build.yml`, `ci-result` fails on the cancelled jobs it needs, so a cancelled run
that reads as not replaced is `failed` when `ci-result` ran, a manual
cancellation included. A `superseded` run is recognised only from runs inside the
read window: a newer run created after `--until` is not read, so the run is not
`superseded`, and reads `failed` or `cancelled-other` by the rules above.

**Runner-minutes** of a run are the sum, over its jobs that have both a start
and an end, of the job duration in minutes, two decimals. A job with a start
before the year 2000 is a job that never started (GitHub's zero time) and
adds nothing.

## Reading the table

An excerpt of a read of 20 runs (the numbers vary with the window):

```text
ci-run-outcomes: class               runs       %    runner-min    % min
ci-run-outcomes: passed                16   80.0%        771.30    74.1%
ci-run-outcomes: failed                 3   15.0%        178.13    17.1%
```

- `runs` and `%` are over the classified runs. `classified` gives the total.
- `runner-min` and `% min` are over the classified runner-minutes.
- `pending` and `unknown` are reported apart and never enter a share.
- `window` gives the oldest and newest creation time of the runs read, and
  says `stopped by --limit` when the window was cut.

## Gaps and HTTP 502

GitHub answers the job listing of a large run (119 jobs in the case that
motivated this tool) with HTTP 502 at `per_page=100`, and intermittently at
`per_page=50`. The tool therefore:

1. reads the jobs of a completed run with `per_page=50`, then `per_page=25`
   from the third attempt;
2. makes up to four attempts on an HTTP 5xx answer or a network failure,
   waiting 1 s, 2 s and 4 s between attempts;
3. records a **gap** when the four attempts fail.

A 4xx answer, such as an authentication failure, is not retried: the read
fails with exit 1, because a gap there would hide a configuration error.

The report lists every gap under `GAPS`, with its run id, its attempts and its
last error (an example):

```text
ci-run-outcomes: GAPS: 1 run(s) with an unreadable job listing, not counted:
ci-run-outcomes:   run 48241331102  attempts 4  last error: gh: Server Error (HTTP 502)
ci-run-outcomes: complete: no
```

A gap is never counted in any class, so the rates describe the runs that were
read. `complete: no` says that the report does not cover every listed run.
`--strict` turns a gap into exit 3 for a script to act on.

## JSON output

`--json` prints one document with the same content as the table:

- `repo`, `workflow`, `event`, `since`, `until`, `limit`;
- `window`: `listed`, `oldest`, `newest`, `limitReached`;
- `classes`: one entry per outcome class with `runs`, `share`,
  `runnerMinutes`, `minuteShare`;
- `classified`, `runnerMinutes`, `pending`, `unknown`;
- `gaps`: `runId`, `attempts`, `lastError`;
- `complete`.
