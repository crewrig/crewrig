# Replay scripts of the issue #2466 PLAN

<!-- crewrig-doc: published=false -->

These scripts produce every figure of the PLAN of issue #2466 and of its
[appendix](../appendix.md). They import the repository's own selection code instead of
reimplementing it:

- `planAll` of `scripts/lib/ci-paths-gate/plan.ts`;
- `loadGraph` and `project` of `scripts/lib/ci-budget/graph.ts`;
- `classify` of `scripts/ci-pr-scope.ts`;
- the #2431 edge rule of `scripts/lib/test-select/`.

They are evidence for a plan, not CI. No task or workflow runs them.

## Inputs

- **Committed** (`data/`, small):
  - `refs.txt`: one reference file per class (A1);
  - `failure-rows.json`: the failed jobs and steps of Build & Validate since 2026-11-13 (A6);
  - `run-pr-all.txt`: run id to pull request number.
- **Fetched** into the cache directory `REPLAY_CACHE` (default `$TMPDIR/crewrig-2466-replay`), never
  committed:
  - `jobs/<run>.json`: the jobs of each cancelled or failed run;
  - `prfiles/<n>.txt`: the files of each pull request;
  - `steps/<run>.json`: the step timings of the 10 latest green `merge_group` runs.
- **The repository itself:** `origin/main` (fetch it first), `ci/capabilities/`,
  `.github/workflows/` and `ci/ci-durations.json` at the checked-out commit.

## Commands

Run every command from the repository root on Node.js 24 or later. `n` stands for
`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON`, and `P` for
`docs/test-selection/2466-plan/replay`.

```sh
git fetch origin
n $P/fetch.ts failures            # gh: runs, jobs, PR numbers and files; rewrites data/failure-rows.json and data/run-pr-all.txt
npx oxfmt $P/data               # keep the rewritten data in the repository format
n $P/fetch.ts steps               # gh: step timings of the 10 latest green merge_group runs
n $P/checks-cost.ts               # A0: the cost of governance / checks (65 s p50, 84 s p90)
n $P/replay.ts --variant before --n 200 [--json out.json]            # A5, today
PROPOSAL_STAGE=3 n $P/replay.ts --variant after --n 200             # A5, stages 1 to 4
n $P/replay.ts --variant target --n 200                              # A5, the hand-set target
PROPOSAL_STAGE=3 n $P/replay.ts --variant after --files docs/merge-queue.md   # one diff
n $P/matrix.ts                    # A1, the per-class matrix
n $P/inventory.ts                 # A2, the capability inventory (JSON)
n $P/reads-audit.ts --dir docs    # A3, the literal reads of docs/ per closure
PROPOSAL_STAGE=3 n $P/critpath.ts # A4, the worst-case critical path per tier; CHECKS_P90=<s> for the sensitivity run
PROPOSAL_STAGE=3 n $P/safety.ts   # A6, the failed steps kept or moved to the queue
```

`BUDGET_PLACEMENT=gate-job|paths-plan|checks` (default `gate-job`, the v3 baseline) places
`ci-budget` at stage 3 for `replay.ts`, `critpath.ts`, `safety.ts` and `matrix.ts` (A4).

`fetch.ts failures` reads every run listed by `gh run list --workflow "Build & Validate" --status
cancelled|failure --created ">=2026-11-13"`. A failing run usually ends as `cancelled`, because of
`cancel-on-failure`, so the cancelled runs are read too. The jobs come from `gh api
repos/crewrig/crewrig/actions/runs/<id>/attempts/<n>/jobs`, and the pull request from `gh pr list
--head <branch> --state all`, else `gh api repos/crewrig/crewrig/commits/<sha>/pulls`. An HTTP 500
body is skipped. `safety.ts` takes a PR's files from its squash commit on `origin/main`, else from
`prfiles/` (filled by `fetch.ts failures` through `gh api --paginate
repos/crewrig/crewrig/pulls/<n>/files`).

## Files

| File | Role |
|---|---|
| `lib.ts` | paths, cache directory, `git`, the durations and the squash merges |
| `classes.ts` | the file classes of A1 (first match wins) |
| `proposal.ts` | the model of the PLAN: reference and workflow transforms per stage, the cost of `checks` |
| `target.ts` | the hand-set target job sets (not replayed) |
| `replay.ts` | the replay over merged PRs, or one diff with `--files` |
| `matrix.ts`, `inventory.ts`, `reads-audit.ts`, `critpath.ts`, `safety.ts`, `checks-cost.ts` | the A1 to A6 tables |
| `fetch.ts` | the re-fetch of the GitHub inputs |
| `js-yaml-dump.d.ts` | adds `dump` to the ambient js-yaml types |
