# Integration inertness check (spec 0288 R39)

<!-- crewrig-doc: published=false -->

Each integration of `release/1822-distribution` into `main` (R29) must add or
change nothing a fork-mode adopter runs.
`scripts/check-integration-inertness.ts` enforces it;
`.github/workflows/integration-inertness.yml` runs it on the integration pull
request (against the merge result, before the merge) and again on `main` after
the landing.
The page also covers the CI cost section of that report and the owner bypass
of the merge queue that merging an integration needs.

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

### CI cost section

The report on #1822, a pass or a finding, carries a `### CI cost` section. For
each tier that `task ci:ci-budget` checks (draft, ready, queue) it gives the
critical path (s) and the runner-minutes before the integration and after it,
with the delta, the tier budget and an `over budget` mark. "Before" is the base,
which defaults to the first parent of the integration (`HEAD^1`). The figures
are the `--json` output of `scripts/ci-budget-check.ts`, run with `BASE_REF` set
to the base; the check computes nothing itself.

The section is informative only: the verdict and the exit code never depend on
it. An over-budget pull request is blocked by the `ci-budget` check, not by
this one. When the figures cannot be obtained (the program fails or prints no
JSON, its base is not available, the run times out after 120 s, or `--head` is
not the checked-out HEAD) the section reads `not available (<reason>)`.
`CREWRIG_CI_BUDGET_SCRIPT` overrides the script path (tests).

## Merging an integration (owner bypass of the queue)

ADR-0030 decision 12 allows a one-off owner bypass of the queue with a `full`
PR run. A pull request into `main` is never `full` (`scripts/ci-pr-scope.ts`),
so that phrase is read here as the `push` run of `release/1822-distribution`.
`main` is queue-protected (ruleset `main-protected`, id 16466901, whose rules
include `merge_queue`; verified with
`gh api repos/crewrig/crewrig/rulesets/16466901`, no bypass actor today) with
the squash method. An integration, which spec 0288 R29 merges with a merge
commit, cannot go through the queue, so it is merged by the one-off bypass. The
bypass changes one thing: the integration lands without passing through the
queue, so neither the queue nor its required checks are satisfied by the merge
itself, and the green `full` run on the exact commit stands in as the evidence.
The ruleset is restored and verified identical (before/after diff) right after
the merge; owner act only, never `--admin`. The before/after-diff requirement is
the owner's decision on #2426 (SPECS gate,
https://github.com/crewrig/crewrig/issues/2426#issuecomment-7884447110), not
part of ADR-0030 decision 12.

Requirements:

1. A `full` run is green on the exact commit that merges. The `full` tier is
   selected by a `push` to `release/1822-distribution` or by
   `workflow_dispatch` (see `scripts/ci-pr-scope.ts`). The exact commit is the
   pull request head SHA. R29 (c) makes the branch 0 commits behind `main`, so
   its tree equals the merge result. If `main` moves, sync again, rerun `full`
   on the new head and re-check.
2. The R39 check of this page has run on the integration pull request with no
   open finding (R29 (e)), and the owner has read its CI cost section.
3. The owner's formal permission is asked immediately before the merge (R29).
4. Before the bypass the owner saves the ruleset
   (`gh api repos/crewrig/crewrig/rulesets/16466901 > before.json`). Right
   after the merge the ruleset is restored and verified identical: save it
   again (`after.json`) and diff both, the diff being empty. Compare after
   normalising with `jq -S`; ignore `updated_at` if it differs, and say so.
5. The bypass is an owner act only: an agent never performs it and never
   changes the ruleset, and `gh pr merge --admin` stays forbidden
   (`docs/merge-queue.md`).

The owner chooses the mechanism of the bypass and records it on the
integration pull request.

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
- The CI cost figures are the model's projection (the critical path as the p50
  chain plus the root sum of squares of the spreads, p50 runner-minutes, both
  from `ci/ci-durations.json`, spec 0147 R43), not measured run times, and the
  "before" and "after" projections use the durations file of their own commit.
  The critical path follows the model of spec 0147 4.0.0 (issue #2444) without
  a change of the check.
