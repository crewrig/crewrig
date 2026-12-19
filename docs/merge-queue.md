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
2. The last `pull_request` run of that SHA after `gh pr ready` is green.
3. `task ci:ci-budget` and `task ci:pre-ready` pass.
4. `task ci:<id>` passes for each non-Windows job the ready run skipped that
   has a task. Three jobs have no task, `usage-checks`, `repo-checks` and
   `integration-units`: only the queue covers them.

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
| Infrastructure | One of the two signatures below, read from the check-run annotations (`gh api repos/crewrig/crewrig/check-runs/<id>/annotations`), **and** the touch check below says "not touched". A bare `checks_timed_out` is not proof (30-minute timeout; Windows chains reach about 40; a PR hang looks the same), and a PR can exhaust a runner or edit `.github/**` and look like infrastructure | One same-SHA re-enqueue |
| Flake | The same test file:line failed within 14 days (linked) on a `main` run, or on a PR whose own diff does not touch that test (the same touch check, run against that PR), **and** the touch check says "not touched" for this PR | Open a flake issue, then one same-SHA re-enqueue |
| Conflict | Reported by GitHub | Rebase, regenerate outputs with their builder, fresh ask |
| Anything else, a queue-only job included | None | Real defect: fix, `task ci:pre-ready`, push, green ready run, fresh ask unless a standing authorisation applies. If you find no defect to fix (a bare timeout, like the first ejection of #2449), report the diagnosis to the owner, who may authorise a same-SHA re-enqueue |

### Infrastructure signatures

Match case-insensitively, as a substring, in the annotation message:

- A lost runner: the message states that the runner lost communication with
  the server, or received a shutdown signal (GitHub's wording is, to our
  knowledge, "The hosted runner lost communication with the server" and "The
  runner has received a shutdown signal"; the repository holds no log of the
  exact text, so match the sense, not the full sentence).
- A `git fetch` timeout: the failed step is a `git fetch` and the message says
  `Connection timed out after <n> milliseconds` (seen as 300013 ms, run
  50393454060; spec 0264).

A bare `checks_timed_out` matches neither.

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
