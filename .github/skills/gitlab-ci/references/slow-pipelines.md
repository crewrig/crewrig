# Slow pipeline reference

How to shorten a GitLab pipeline that passes but takes too long. Measure first: a faster
job that does not hold the end of the pipeline changes nothing for the person who waits.

## Read the timings

```bash
glab api --paginate "projects/:fullpath/pipelines/<pipeline-id>/jobs" |
  jq -r '.[] | select(.finished_at)
    | [.finished_at, .queued_duration, .duration, .name] | @tsv' | sort
```

The columns are the end time, the seconds spent waiting for a runner, the seconds spent running
and the job name. The list leaves out retried jobs, and a child pipeline has its own list under
its own pipeline ID. Read several pipelines and use the median, because one can be an outlier.
When the waiting column is the large one, the problem is runner capacity, not speed: see
`runners-and-executors.md`.

## Find the job that blocks the end

Start from the job that finished last and walk back: among the jobs its `needs:` names, take
the one that finished last. A job without `needs:` waits for every job of the earlier stages, so
take the last of those. Repeat until a job waits for nothing. This chain is the critical path. In
the pipeline graph, group the jobs by **Job dependencies** to see the same dependencies.

Only a gain on this path shortens the pipeline, and only until the second-longest chain becomes
the longest. Compute both chains before you promise a figure.

## Wait and cost are two numbers

- **Wait** is the length of the critical path. **Cost** is the sum of the durations of all jobs.
- The job with the most minutes, often a `parallel:` one, can be off the critical path: shortening
  it lowers the cost and leaves the wait as it is. Splitting a job does the opposite.
- Compute minutes are the job duration in seconds divided by 60, times the cost factor of the
  runner. The time a job spends pending does not count. A larger machine has a larger factor, so
  it must shorten the job by more than that ratio to cost less.

Say which of the two the target is about.

## Count the fixed cost before splitting

Every job pays again for the image pull, the clone, the cache restore and the dependency install.
Read that part from the section markers of the raw job log:

```bash
glab api "projects/:fullpath/jobs/<job-id>/trace" |
  grep -a -o 'section_[a-z]*:[0-9]*:[A-Za-z0-9_.-]*' |
  awk -F: '$1 == "section_start" {s[$3] = $2} $1 == "section_end" {print $2 - s[$3] "s " $3}'
```

`prepare_executor`, `get_sources` and `restore_cache` are fixed cost. The dependency install is
hidden inside `step_script`, with the real work. To time it, print a section of your own around it
in `before_script`, and read the log again:

```yaml
before_script:
  - printf '\e[0Ksection_start:%d:install\r\e[0KInstall\n' "$(date +%s)"
  - npm ci
  - printf '\e[0Ksection_end:%d:install\r\e[0K\n' "$(date +%s)"
```

With a fixed part `F` and a divisible part `W`, `n` jobs take `F + W/n` each at best and cost
`n*F + W`. When `F` is close to `W/n`, another split gives little: reduce `F` first
(`caching-and-artifacts.md`) or merge small jobs that repeat the same setup.

## Compare two versions on the same machine

Two pipelines with the same `tags:` can land on machines of different speed: GitLab says that the
machine type and the processor of its hosted Linux runners can change. Run the old and the new
version in one job, alternating, several times, and compare the medians. When that is not
possible, print the processor in both jobs (`lscpu` on Linux) and look at a job that the change
does not touch: if it became faster by the same ratio, the gain comes from the machine.

## Rank, then stop

List the candidates by the seconds they remove from the critical path, largest first, and mark
which figures are measured and which are estimates. Look first for work that needs no new job: a
suite that two jobs both run, a stage order that no input justifies and `needs:` can relax, a test
that waits for real time. Stop when the target is met or when the next gain costs more than it
gives.
