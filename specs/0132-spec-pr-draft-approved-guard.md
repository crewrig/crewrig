---
id: "0132"
slug: spec-pr-draft-approved-guard
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 766
version: 1.2.0
---

# Pre-merge guard for spec-PR draft→approved flip

## Intent

A contributor — human or agent — attempting to merge a spec-PR whose spec still carries `status: draft` is mechanically blocked at the moment of the merge, before the pull request merges. This prevents the omission from landing on `main` and failing the repository's global CI, turning a retrospective CI failure into an immediate local refusal.

## Requirements

1. A new script `scripts/merge-spec-pr.sh` SHALL be introduced to serve as the exclusive merge mechanism for spec-PRs on every base. It reads the pull request once and routes by its base: a queue-protected base (a base listed in `ci/queue-protected-bases.txt`, today `main`) is enqueued, and any other base delegates to `gh pr merge --squash` (R3). When `gh` cannot read the pull request the script SHALL refuse. The script authorises nothing: who may run it stays governed by the user gate (`docs/interaction-modes.md`).
2. The script SHALL read the spec file on the current branch. If the spec's frontmatter carries `status: draft`, the script SHALL refuse to proceed, exit non-zero, and output a human-readable failure message instructing the author to commit the `draft` → `approved` flip before merging. On either route, a pull request that is still a draft SHALL also be refused, with an error naming the readiness step for the pull request.
3. If the spec does not carry `status: draft` and the pull request is ready, the script SHALL, on a base that is not queue-protected (`release/**` included), delegate the merge to `gh pr merge --squash` (passing through any additional flags). On a queue-protected base it SHALL enqueue the pull request with the GraphQL `enqueuePullRequest` mutation bound to an expected head SHA, and print the queue position. On that route it SHALL NOT fall back to `gh pr merge`, `--admin` or auto-merge, SHALL accept only `--repo`/`-R` and `--match-head-commit` and refuse every other argument, and SHALL use the `--match-head-commit` value as the expected head SHA, or the head SHA read from the pull request (printed) when the flag is absent. On a `spec/` branch it SHALL also refuse when the local HEAD differs from the pull request head. When GitHub refuses the enqueue (head moved), on a GraphQL error, or on a null queue entry, the script SHALL exit non-zero with the reason. A missing `ci/queue-protected-bases.txt` means no queue-protected base; an unreadable one (a `release/` line) SHALL be refused.
4. `docs/spec-format.md` → *Merge mechanic* SHALL be amended to mandate the use of `node scripts/merge-spec-pr.ts` in place of bare `gh pr merge --squash`, on every base. The queue run still rejects a spec carrying `status: draft`, as a second line behind the script's guard of R2.
5. The contradiction identified in issue #849 SHALL be resolved by amending `docs/interaction-modes.md` → *User-gate definition* → *Narrow discharge carve-out*. The amendment SHALL state that the lifecycle-metadata transition (`status` and `interaction-mode`) mandated by `docs/spec-format.md` is explicitly NOT a content change, and therefore does NOT forfeit the merge-authorization discharge.

## Scenarios

**Scenario:** a spec-PR carrying status: draft is refused at merge time

```text
Given a spec-PR branch where the spec file still carries status: draft
When  the author runs scripts/merge-spec-pr.sh
Then  the script exits non-zero
And   it prints an error message instructing the author to flip the status
And   the PR is not merged
```

**Scenario:** a spec-PR on a queue-protected base is enqueued through the script

```text
Given a ready spec-PR targeting a queue-protected base
And   its spec carries status: approved
When  the author runs node scripts/merge-spec-pr.ts
Then  the script enqueues the spec-PR bound to the head SHA
And   it prints the queue position and the head SHA
And   it does not call gh pr merge
And   the queue run still rejects the spec-PR if its spec carries status: draft
```

**Scenario:** a draft pull request is refused on both routes

```text
Given a spec-PR that is still a draft pull request, on a queue-protected base or not
When  the author runs node scripts/merge-spec-pr.ts
Then  the script exits non-zero with an error naming the readiness step
And   nothing is enqueued and gh pr merge is not called
```

**Scenario:** the queue route accepts no fallback or foreign flag

```text
Given a ready spec-PR targeting a queue-protected base
When  the author runs node scripts/merge-spec-pr.ts --admin (or --auto, or any flag other than --repo, -R, --match-head-commit)
Then  the script exits non-zero and names the refused flag
And   nothing is enqueued and gh pr merge is not called
```

**Scenario:** the head moved after it was read

```text
Given a ready spec-PR on a queue-protected base
And   the script is given --match-head-commit with a SHA that is no longer the pull request head
When  GitHub refuses the enqueue on the expected head SHA
Then  the script exits 1 with the reason and does not fall back to gh pr merge
```

**Scenario:** a pull request that gh cannot read is refused

```text
Given gh cannot read the pull request
When  the author runs node scripts/merge-spec-pr.ts
Then  the script refuses and exits non-zero
```

**Scenario:** a spec-PR carrying status: approved merges successfully

```text
Given a spec-PR branch where the spec file carries status: approved, on a base that is not queue-protected
When  the author runs scripts/merge-spec-pr.sh
Then  the script delegates to gh pr merge --squash
And   the PR merges successfully if gh succeeds
```

## Out of scope

- Retroactive changes to previously merged specs that were merged with `status: draft` (this was already handled by spec 0109).
- Modifying the CI `lint-specs` behaviour (this was handled by spec 0109).
- Automatically performing the `draft` → `approved` commit within the script. The script is a guard, not an authoring tool; the author retains responsibility for creating the explicit status-flip commit prior to merge.

## Open questions

- None.
