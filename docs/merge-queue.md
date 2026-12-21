<!-- Extracted from AGENTS.md. Cross-references to other sections refer to AGENTS.md. -->

# Merge queue

<!-- crewrig-doc: published=false -->

Reader: an agent about to hand a pull request to the merge queue, or
diagnosing one the queue ejected. The rules live in `AGENTS.md` → *Branching
Strategy*; this page holds the procedure (ADR-0030, issue #2422).

## Scope

A base is **queue-protected** when it is listed in
`ci/queue-protected-bases.txt` (today `main`). Every other base, `release/**`
included, keeps the up-to-date merge precondition (up to date with its own base
branch) and `gh pr merge`.

The list and the queue rule change together. The list is the CI-tier selector,
not the queue switch: emptying it does not disable the queue, and disabling the
queue does not empty it.

## Precondition

The PR is ready (not a draft), `ci-result` is green on its ready head, and it
has no merge conflict. The agent does not rebase merely because `main`
advanced: the queue tests the merge result. It rebases only on a conflict
GitHub reports or to fix an ejection, and regenerates generated outputs with
their builder, never by hand-merging them.

## Before you ask

1. `gh pr view <N> --json isDraft,mergeable,headRefOid` gives `false`,
   `MERGEABLE` and the head SHA to ask about.
2. The last `pull_request` run of that SHA after `gh pr ready` is green. Let
   the draft run of that SHA finish green before `gh pr ready`: the
   concurrency group of the pull request cancels an in-flight draft run, and
   the ready run then finds nothing to reuse and runs the full ready set.
3. `task ci:ci-budget` and `task ci:pre-ready` pass.
4. `task ci:queue-only` passes: it runs each Linux capability the queue adds
   over the ready run of this changeset. Off Linux, run
   `task ci:queue-only -- --linux`: it runs them in a disposable Ubuntu 24.04
   Linux container (native `arm64` on Apple silicon, so nothing is emulated), on
   the merge result of `HEAD` and the target. The Windows capabilities and the
   ones reported `skipped` are covered only by the queue. Every skip is printed
   with an explicit reason, never silently. Seven jobs have no task, only the
   queue covers them: `usage-checks`, `repo-checks` and `integration-units`
   (grouped, their member capabilities have tasks), `pr-scope`, `ci-result` and
   `push-dedupe`, which read GitHub Actions context only, and, until #2506,
   `runtime-foundations`, whose task would widen its `paths:` through the
   wildcard `scripts/*.ts` and breach the `script-entry` budget class. See
   *Before an enqueue* in
   [`pre-push-guard.md`](pre-push-guard.md).

## Why `gh pr merge` cannot be used

On a queue base, `gh` 2.108.0 sends the `enablePullRequestAutoMerge` mutation.
`--auto` changes nothing, `-d` is rejected, and `--admin` bypasses the queue:
it is forbidden. `allow_auto_merge` is off on purpose, and auto-merge would
lose the `expectedHeadOid` guard below.

## Enqueue

```sh
gh api graphql -f query='mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}){mergeQueueEntry{position state}}}' -f id=<PR node id> -f oid=<authorised head SHA>
```

- The PR node id: `gh pr view <N> --json id --jq .id`.
- `oid` is the head SHA the owner authorised. GitHub refuses the enqueue if the
  head moved, so a new commit needs a new ask unless a standing authorisation
  applies. Never pass `jump`.

## Who enqueues

The session that holds the owner's authorisation (the coordinator in a team
run), using the SHA the authoring agent reported. The authoring agent reports
"enqueue-ready" with the head SHA and stops. A denial is retried once by the
same session, then goes to the user, never to a sibling or worker
(`docs/solo-merge-classifier-workaround.md`).

## Ejection diagnosis

An ejection is a real defect unless proven otherwise.

1. Read the reason (a `merge_group` run's branch is
   `gh-readonly-queue/main/pr-<N>-...`):

   ```sh
   gh api graphql -f query='query($n:Int!){repository(owner:"crewrig",name:"crewrig"){pullRequest(number:$n){timelineItems(itemTypes:[REMOVED_FROM_MERGE_QUEUE_EVENT],last:5){nodes{... on RemovedFromMergeQueueEvent{reason createdAt}}}}}}' -F n=<N>
   ```

2. List the failed steps:

   ```sh
   gh api repos/crewrig/crewrig/actions/runs/<id>/attempts/<n>/jobs --jq '.jobs[]|. as $j|.steps[]?|select(.conclusion=="failure")|"\($j.name) :: \(.name)"'
   ```

3. Read a failed job's log: `gh run view <id> --attempt <n> --log --job <job id>`.
   A run whose jobs are all `cancelled` is still an internal failure: look for
   the first job that failed or hung.

| Proven cause | Required proof | Action |
|---|---|---|
| Infrastructure | One of the signatures in *Infrastructure signatures* below, read where that section says (the job log for a network timeout, the annotations for the others), **and** the touch check below says "not touched". A bare `checks_timed_out` is not proof (30-minute timeout; Windows chains reach about 40; a PR hang looks the same), and a PR can exhaust a runner or edit `.github/**` and look like infrastructure | One same-SHA re-enqueue |
| Flake | The same test file:line failed within 14 days (linked) on a `main` run, or on a PR whose own diff does not touch that test (the same touch check, run against that PR), **and** the touch check says "not touched" for this PR | Open a flake issue, then one same-SHA re-enqueue |
| Conflict | Reported by GitHub | Rebase, regenerate outputs with their builder, fresh ask |
| Anything else, a queue-only job included | None | Real defect: fix, `task ci:pre-ready`, push, green ready run, fresh ask unless a standing authorisation applies. If you find no defect to fix (a bare timeout, like the first ejection of #2449), report the diagnosis to the owner, who may authorise a same-SHA re-enqueue |

**A narrowed read.** When the failed job's capability has a `wholeTreeReads` entry (`docs/test-selection/gap-declarations.json`) whose glob matches a file of the pull request, the diagnosis names that entry, and the fix that re-enqueues removes it (spec 0325 R16 (b)(iii)).

### Infrastructure signatures

GitHub records each failure in a different place, so a signature is proof only
when it is read where it is written. Match fragments case-insensitively, as
substrings: runner names, URLs, SHAs and durations change from run to run, so
never match a whole sentence. The ejection reason of step 1 only orients (the
`git fetch` timeouts below were ejected as `failed_checks`, the stuck runner as
`checks_timed_out`); it proves nothing. A signature that matches none of the
blocks below, or only in part, is "anything else": it goes to the owner.

**1. A `git fetch` timeout** (the `ci-job` deepening fetch before PR #2456; a
timeout of the checkout fetch would read the same, none seen yet).

- Read in: the **job log**. The annotations hold no network text, only `Process completed with exit code 128` for the git step (plus the `127` cascade and the cancel), and the failed step is `Run ./.github/actions/ci-job`, which `gh run view --log` prints as `UNKNOWN STEP`.
- Command: `gh run view <id> --attempt <n> --log --job <job id> | grep -i -B2 -A1 'timed out after'`
- Match: `Connection timed out after` on a `fatal: unable to access` line, the first failure of the job, directly followed by `exit code 128`.
- Seen in: run 50393454060 job 155478956176 (PR #2452, 300013 ms), run 50394961964 job 155484378693 (PR #2451, 300004 ms), run 50396780019 job 155489214524 (PR #2449, 300038 ms); spec 0264.

**2. A `ci-job` deepening fetch that gave up** (since PR #2456, ticket #2455: a 45 s watchdog,
3 attempts; `.github/actions/ci-job/action.yml`). No run has reached it yet:
the text comes from the action and `scripts/tests/ci-job-fetch.test.ts`.

- Read in: the **annotations** for the verdict, the **job log** for the cause.
- Command: `gh api repos/crewrig/crewrig/check-runs/<job id>/annotations --jq '.[]|select(.title=="ci-job")|"\(.annotation_level) \(.message)"'`
- Match: an error `deepening fetch of` ... `failed after 3 attempts (last exit <n>)`, preceded by warnings `deepening fetch attempt <k>/3 failed (exit <n>)`. Exit 143 is the watchdog killing a stalled attempt; exit 128 is git giving up.
- The annotation says that the fetch failed, not why. It is proof only when
  every attempt is a stall: exit 143, or a log line with a network failure
  (`Connection timed out`, or libcurl's `Operation too slow` from the
  `http.lowSpeed*` settings). Any other `fatal:` text (`not our ref`,
  `couldn't find remote ref`, an authentication or permission error) is a
  defect, not this signature.

**3. A lost runner.** GitHub writes one of these as a failure annotation on
the job when it loses a hosted runner (wording seen in public runs of other
repositories, none in this one yet): `lost communication with the server`
(the full sentence is "The hosted runner: `<runner name>` lost communication
with the server", so the name sits inside it) and `received a shutdown signal`.

- Read in: the **annotations** of the job.
- Command: `gh api repos/crewrig/crewrig/check-runs/<job id>/annotations --jq '.[]|select(.annotation_level=="failure")|.message'`
- Match: either fragment above, in a failure-level annotation of the job.
- **A job that only hung is not this signature.** Run 50388187969, job
  155460977439 (PR #2449, ejected `checks_timed_out`) carries no loss message:
  the job reads `cancelled`, its step `Run ./.github/actions/ci-job` is still
  `in_progress` with no `completed_at`, the log was never written (`gh api repos/crewrig/crewrig/actions/jobs/<job id>/logs` answers 404 `BlobNotFound`)
  and the only annotation is `The run was canceled by @<login>.`, the cancel
  that ended the run, not its cause. Three other jobs were also left
  mid-step: 155772120820 and 155270454417 were cancelled by something else (the
  first by `github-actions[bot]`, while a sibling job of its run had failed, the
  second by a concurrency cancel, `Canceling since a higher priority waiting
  request`), and 154360708721 ended with `The job has exceeded the maximum
  execution time of 21m0s` on a stuck test step. A lost runner and a hung suite
  leave the same trace, so the shape proves nothing.
  List the stuck step with
  `gh api repos/crewrig/crewrig/actions/jobs/<job id> --jq '[.steps[]|select(.status=="in_progress")|.name]'`
  and, when it names one, report the diagnosis to the owner, as for the first ejection of #2449.

**Not infrastructure.**

- A step that runs a test or a task. Run 50414314655, job 155548508800
  (PR #2457): the annotations read `Task 'ci:windows-chroma-trio' failed` and
  `exit status 1`, the log holds the `AssertionError` of
  `chroma-windows-pidfile.test.ts:59`, a real product defect (issue #2460). Even
  intermittent, it never matches a signature; the Flake row applies.
- The `cancel-on-failure` annotations (`Job '<x>' failed at step '<y>'`, `The run was canceled by @github-actions[bot]`) name the consequence. The cause is
  the first failed step.
- In a grouped job, when the setup fetch fails, each member step then fails
  with `exit code 127` (`task: command not found`). Read the first failure
  (`exit code 128`), not the cascade.

### Touch check

The test is touched unless all of these hold, per capability:

- The capability has `paths:`.
- In the ready run's `gate / paths-plan` log, the capability is not in
  `selected`, `shadow.decisions.<cap>` is `false` and `shadow.gaps.<cap>` is
  `0` (spec 0325 closure: spawned-script literals and `reads` fixtures
  included). A log with no JSON counts as touched.
- `git diff --name-only <merge-base>...<SHA>` lists neither the test nor its
  fixtures.

`failOpen` or `shadow.error` means touched.

## Re-enqueue rule

The authorisation covers one same-SHA re-enqueue when the table proves a
non-defect cause (ADR-0030 decision 6).

- Quote the proof in a PR comment.
- At most once per SHA; a second ejection goes to the owner.
- The re-enqueue's own run is never proof.
- A rebase gives a new SHA, so ask again.
- A group rebuilt after another entry's ejection is not yours.

## After the enqueue

- The Post-Merge Flow (`docs/post-merge-flow.md`) starts only once the PR state
  is `MERGED`.
- Report the `merge_group` run id and its `ci-result` conclusion.
- A PR dropped by the queue is reported to the user with its reason before the
  agent acts.

## Spec-PRs

Merge a spec-PR with `node scripts/merge-spec-pr.ts <pr> [--repo <owner/name>]
[--match-head-commit <sha>]`. It replaces the hand-written mutation of
*Enqueue* for spec-PRs. Run `task ci:lint-specs` first: it stays part of the
checks of *Before you ask*, which still apply on a queue base, as does the
ordinary precondition (ready PR, `ci-result` green on the ready head).

The script reads the PR once (`gh pr view --json
id,number,isDraft,baseRefName,headRefOid`) and picks the route from the base.
If `gh` cannot read the PR, it refuses (it fails closed). On both routes it
refuses a draft spec file and a draft PR; the PR refusal names the readiness
step.

- **Queue-protected base** (a base listed in `ci/queue-protected-bases.txt`,
  today `main`): it enqueues with the GraphQL `enqueuePullRequest` mutation and
  `expectedHeadOid`, then prints the queue position. There is no fallback to
  `gh pr merge`, `--admin` or auto-merge, and only `--repo`/`-R` and
  `--match-head-commit <sha>` are accepted. `--match-head-commit` is the head
  SHA the owner authorised and becomes `expectedHeadOid`; without it the
  script binds to the head it reads and prints that SHA. On a `spec/` branch
  it refuses when the local `HEAD` differs from the PR head. GitHub refuses
  the enqueue on a head mismatch.
- **Any other base** (`release/**`): unchanged, `gh pr merge --squash` with
  every argument passed through.

The script authorises nothing. Running it still needs the user gate: the
one-file spec-PR discharge, a standing authorisation or the just-before ask
(`docs/interaction-modes.md`).

## Remote branch cleanup

`gh pr merge -d` is rejected on a queue base. The owner enables auto-delete of
head branches in the repository settings. An agent never edits a repository
setting.

## Rollback note

The list `ci/queue-protected-bases.txt` and the queue rule change together. If
the owner disables the queue, they also revert the `AGENTS.md` bullet and empty
the list.

## Known gaps

- The Claude Code classifier may gate `gh api graphql`: an assumption to check
  at the first enqueue.
- The `governance-checks-ts` `paths:` omit `docs/agent-team-protocol/**` and
  `rules-split-ab` check `c8` detects only `gh pr merge` (#2463).
- The release precondition wording is tracked in #2464.
- `requires.yq`: in host mode, a capability that declares a non-default
  `requires.yq` different from the host `yq` is skipped `tool-version`.
  `--linux` carries every pinned `yq`, so it runs them.
