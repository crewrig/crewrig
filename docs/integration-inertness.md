# Integration inertness check (spec 0288 R39)

<!-- crewrig-doc: published=false -->

Each integration of `release/1822-distribution` into `main` (R29) must add or
change nothing a fork-mode adopter runs.
`scripts/check-integration-inertness.ts` enforces it;
`.github/workflows/integration-inertness.yml` runs it on the integration pull
request (against the merge result, before the merge) and again on `main` after
the landing.

## What counts as a finding

The check diffs the merge commit against its first parent (`HEAD^1..HEAD`),
deletions included, and reports a changed path when it is executable **and**
reaches a fork:

- **workflow** — a `.github/workflows/*` file that can fire on `main`, on a pull
  request to `main`, or on any other event (comments, releases, schedules,
  `workflow_call`, ...). Only `workflow_dispatch` and branch-filtered or
  tag-only `push` triggers are inert (the R26 prerelease workflow).
- **sync** — any non-documentation file under a path that
  `.crewrig/core-paths.txt` governs (any policy but `excluded`), i.e. a file
  `sync-from-upstream` copies into a fork.
- **adoption-guide** — an executable-class file named in
  `docs/adoption-guide.md`.

Executable classes: `scripts/**` and `hooks/**`, `taskfiles/**`, `.githooks/**`,
`docker/**`, `extensions/**`, `extension-skeleton/**`, `.gitlab-ci.yml`, the
root taskfile, `package.json`, lockfile, `*.sh`, workflows and local actions;
documentation, specs and test suites are inert. Anything governed by
`core-paths.txt` that is not inert counts for the sync surface. This is a
conservative path-class approximation; there is no per-file reachability
analysis, so a behaviour-neutral edit to a synced script
is still a finding until accepted.

## Reporting and acceptance

The job comments on epic #1822: a pass names the integration it checked, a
finding names each path. A finding is cleared by fixing it on the release
branch, or by the owner accepting it in a #1822 comment and recording one line
in `.crewrig/inertness-accepted.txt`:

```text
<path><TAB><blob sha, or "deleted"><TAB>https://github.com/<org>/<repo>/issues/1822#issuecomment-<id>
```

The line is bound to the blob, so any later edit of the file re-opens the
finding.

## Limits

- Blocking a merge needs the `integration-inertness` check set as required on
  the `main-protected` ruleset (an administrator action, not part of this
  change).
- "No further integration while a finding is open" rests on the post-merge run
  going red on `main`; no automation refuses to open the next integration pull
  request.
- The acceptance file is validated by the shape of its #1822 comment URL only
  and is read from the merge result, so the integration can edit it: nothing
  checks that the comment exists or that the owner wrote it.
- The workflow and the checker come from the merge result, so an integration
  can edit the check that judges it; running them from `main` would avoid that.
- Each `synchronize` of the integration pull request posts a new comment on
  #1822 instead of updating one in place.
- A `*` in a `branches` filter is treated as admitting `main`, a conservative
  false positive that only the acceptance file can absorb.
