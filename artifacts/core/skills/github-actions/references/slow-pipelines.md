# Slow pipeline reference

How to shorten a GitHub Actions run that passes but takes too long. Measure first: a faster
job that does not hold the end of the run changes nothing for the person who waits.

## Read the timings

```bash
gh api --paginate "repos/{owner}/{repo}/actions/runs/<run-id>/jobs" \
  --jq '.jobs[] | select(.conclusion != "skipped" and .completed_at)
    | [.completed_at, (.started_at|fromdate)-(.created_at|fromdate),
       (.completed_at|fromdate)-(.started_at|fromdate), .name] | @tsv' | sort
```

The columns are the end time, the seconds spent waiting to start, the seconds spent running
and the job name. Read several runs and use the median, because one run can be an outlier.
When the waiting column is the large one, the problem is runner capacity, not speed: see the
runner capacity category of `ci-failure-taxonomy.md`.

## Find the job that blocks the end

Start from the job that finished last and walk back: among the jobs its `needs:` names, take
the one that finished last, and repeat until a job has no `needs:`. This chain is the critical
path. The graph on the run page draws the same dependencies.

Only a gain on this path shortens the run, and only until the second-longest chain becomes the
longest. Compute both chains before you promise a figure.

## Wait and cost are two numbers

- **Wait** is the length of the critical path. **Cost** is the sum of the durations of all jobs.
- The job with the most minutes, often a matrix, can be off the critical path: shortening it
  lowers the cost and leaves the wait as it is. Splitting a job does the opposite.
- On a private repository, the billable time of each job on a GitHub-hosted runner is rounded
  up to the next minute, so many short jobs cost more than their durations suggest. Self-hosted
  runners, and standard runners in public repositories, are free; larger runners are always billed.

Say which of the two the target is about.

## Count the fixed cost before splitting

Every job pays again for checkout, toolchain setup and dependency install. Read that part from
the step timings:

```bash
gh run view <run-id> --json jobs --jq '.jobs[] | select(.name == "<job>") | .steps[]
  | select(.conclusion != "skipped")
  | "\((.completedAt|fromdate)-(.startedAt|fromdate))s \(.name)"'
```

With a fixed part `F` and a divisible part `W`, `n` jobs take `F + W/n` each at best and cost
`n*F + W`. When `F` is close to `W/n`, another split gives little: reduce `F` first (`caching.md`)
or merge small jobs that repeat the same setup.

## Compare two versions on the same machine

Two runs with the same label can land on machines of different speed. Run the old and the new
version in one job, alternating, several times, and compare the medians. When that is not
possible, print the processor in both runs (`lscpu` on Linux) and look at a job that the change
does not touch: if it became faster by the same ratio, the gain comes from the machine.

## Rank, then stop

List the candidates by the seconds they remove from the critical path, largest first, and mark
which figures are measured and which are estimates. Look first for work that needs no new job: a
suite that two jobs both run, a `needs:` that no input justifies, a test that waits for real
time. Stop when the target is met or when the next gain costs more than it gives.
