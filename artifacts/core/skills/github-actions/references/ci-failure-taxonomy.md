# CI failure diagnosis and taxonomy

How to go from a red, flaky or stuck GitHub Actions run to one justified fix, then the
failure categories. An agent whose own instructions are stricter, such as `ci-debugger`,
which edits no file, keeps them.

## Contents

- Find the evidence
- The four steps
- After the diagnosis
- When the log does not settle the cause
- Categories: runner capacity, cache miss / corruption, secret scope, permission denial,
  action version mismatch, network flake, syntax / schema error, concurrency conflict

<!-- crewrig-repo-only:start -->
In CrewRig and its forks, a `check-ci-parity` or `gitlab-ci-check` job whose log holds a
`DRIFT:` or `FAILED:` line reports drift between the CI definitions: follow
`docs/runbooks/ci-drift-check.md` instead of this file.
<!-- crewrig-repo-only:end -->

## Find the evidence

Start from what the user gives: a run URL (`gh run view <id> --log-failed`), a log
excerpt, a workflow path with a description of the failure or, as a last resort, a
screenshot whose error text you extract first.

When the user gives none of these, look for the run yourself:

```bash
gh run list --branch <current-branch> --limit 10
gh run view <id> --log-failed
```

Take the latest run that failed, was cancelled or is stuck. Ask one question, "What is the
run URL or the failing log excerpt?", only when you find no such run or when several fit.
Do not name a cause before you have evidence.

## The four steps

Write all four, in this order, even when the cause looks obvious, because a skipped step
hides a wrong guess.

1. **Symptom.** What the user observes, plus the literal error string. Do not interpret
   it yet.
2. **Hypothesis.** Name one of the categories below verbatim before the specific cause.
   Naming the category first stops you from matching the last failure you saw, and the
   name stays searchable in logbook issues.
3. **Evidence.** Quote the exact lines of the log, workflow or external configuration that
   support the hypothesis. When the log does not show something, say so: missing evidence
   is weaker evidence.
4. **Fix.** Read `ci-fix-anti-patterns.md`, next to this file, then give the single correct
   fix. When several exist, list them with their trade-offs and pick a default.

```text
Symptom: job `deploy-staging` failed at step "Configure AWS credentials":
  Not authorized to perform sts:AssumeRoleWithWebIdentity
Hypothesis: category = Permission denial. The role trust policy does not match
  the `sub` claim of this run.
Evidence: the policy allows `repo:acme/web:ref:refs/heads/main`; the run is on
  `refs/heads/release/2026-05` (workflow line 42, role-to-assume).
Fix: add the release branch pattern to the trust policy, with a pattern-matching
  condition, then rerun the job.
```

The four steps are the answer: no tutorial. When you are unsure, name the uncertainty and
ask the question that settles it ("Hypothesis A holds if the runner is GitHub-hosted,
hypothesis B if it is self-hosted. Which is it?"), because a confident wrong diagnosis
costs more than a question. When `ci-fix-anti-patterns.md` is missing, say so and do not
invent its content.

## After the diagnosis

Gather the evidence before the first edit. A message that only reports a failure is not a
request to fix it. Then:

- **Apply the fix** only when the user asked for one, or when the failure comes from the
  change you are working on. Give the four steps in your report; they need not be a message
  before the edit.
- **Stop at the diagnosis** otherwise: give the four steps, propose the fix and edit no file.
- **Ask for the user's agreement first**, in both cases, when a fix weakens a check, hides
  the failure or grants more permission than the failing step needs. Say what it costs and
  give the real fix. A request that names such a fix is not yet that agreement.

## When the log does not settle the cause

Read the log first: it is faster than a simulation and keeps the symptom in view. Then
check the workflow, and dry-run the job:

```bash
node <skill-dir>/scripts/lint-workflow.ts .github/workflows/<file>.yml
node <skill-dir>/scripts/simulate-job.ts .github/workflows/<file>.yml <job-id>
```

`simulate-job.ts` runs `act --dryrun`, so it needs `act` and a container runtime. It
validates the job and its event wiring and executes no step, so it cannot reproduce a
runtime failure, the behaviour of one matrix entry or a change of the hosted runner
image. Look for those in the log.

Where a fix below is written down in another reference of this skill, the category points
to that file by name instead of repeating it.

## Runner capacity

Symptoms: a job stays in `queued` for minutes, or a self-hosted job never starts.

A job waiting for a self-hosted runner is cancelled automatically after 24 hours in
the queue. Standard GitHub-hosted runners have a total concurrent-job limit per plan
(20 on Free, 40 on Pro, 60 on Team, 500 on Enterprise at the time of writing), and
macOS jobs have a lower cap inside that total (5 on Free, Pro and Team, 50 on
Enterprise). A queue that is long only when many workflows start together points at
those limits.

Typical fixes:

- Switch the affected job from a custom self-hosted label to a GitHub-hosted image
  when it has no host-specific dependency.
- For self-hosted fleets: open the runner list under the repository, organization or
  enterprise settings and look for `Offline` runners; check the runner service and
  the `_diag` logs on the machine; add runners or restart stuck ones. Also check
  that the labels in `runs-on:` match a registered runner that is online.
- For the hosted concurrency limit: stagger workflows, use larger runners (a higher
  limit applies) or ask GitHub Support to raise the limit.

The runner reference of this skill (`runners.md`) holds labels and groups.

## Cache miss / corruption

Symptoms: the restore step reports a miss and `steps.<id>.outputs.cache-hit` is not
`'true'`, a restored cache is inconsistent with the lockfile, restores are slow, or
the repository sits at its cache size limit (10 GB by default; GitHub evicts the least
recently accessed entries once it is exceeded, and any entry not accessed in over 7
days).

Typical fixes: the key construction, the numeric epoch that invalidates a poisoned
cache, the `restore-keys:` trade-off and the size and eviction limits are in
`caching.md`. In short, key on the hash of the **lockfile**, not the manifest. For an
oversized cache, split it per workspace and cache the package manager's download cache
rather than `node_modules`.

## Secret scope

Symptoms: `${{ secrets.X }}` is empty in a job, or a deploy step receives an empty
string. An unset secret evaluates to an empty string without an error.

Typical fixes:

- Confirm the secret exists at the scope the job reads: repository, environment or
  organization. An environment secret is only available to a job that declares
  `environment: <name>`.
- For forks: secrets are not passed to a workflow triggered from a forked repository,
  except `GITHUB_TOKEN`. Do not reach for `pull_request_target` to get them; move
  the work that needs a secret to a workflow a maintainer triggers.
- Never print a secret to "verify" it: the runner masks only the secret's literal
  value in log output. A secret that is split or otherwise altered (a substring,
  a reformatted value) is not recognised, and a secret written to a file that is
  uploaded as an artifact leaks through the artifact.

Scopes and masking are detailed in `secrets-and-vars.md`.

## Permission denial

Symptoms: a `403` on a `GITHUB_TOKEN` API call, `Resource not accessible by
integration`, or an OIDC `AssumeRoleWithWebIdentity` failure.

Typical fixes:

- A missing `GITHUB_TOKEN` scope: add it to the **job's** `permissions:` block, not the
  workflow's. The scope table and the replace-not-merge rule are in `permissions.md`.
- An OIDC trust failure: the cloud trust policy must match the `sub` claim the run
  actually presented, and the job needs `id-token: write`. Compare the claim of the
  failed run with the policy rather than assuming its format: a job that references an
  environment presents an `environment:<name>` subject in place of a branch one, and
  the subject format can be customised. A wildcard such as `release/*` needs a
  pattern-matching condition (`StringLike` on AWS), not an exact-match one. The trust
  policy snippets are in `secrets-and-vars.md`.
- A branch-protection violation: do not bypass it. Re-route the work through a pull
  request or a release process.

## Action version mismatch

Symptoms: a previously green workflow fails with an input the action no longer
supports, a deprecated input, or a runtime error from an action.

Typical fixes:

- Read the action's release notes for breaking changes, and pin to the last known-good
  commit SHA while you migrate.
- Follow the action's repository releases so the next bump is intentional, not a
  surprise.

The pinning rule, and why a SHA rather than a tag, are written in `generation-rules.md`;
`check-pinned-actions.ts` is its checker.

## Network flake

Symptoms: intermittent timeouts to `registry.npmjs.org`, `pypi.org` or `docker.io`,
DNS resolution failures, or a GitHub API rate limit.

Typical fixes:

- Add a retry around the network step (`nick-fields/retry@<sha>`, pinned like any
  third-party action, or a shell loop with `curl --retry`). Retries are **bounded**:
  at most 3 attempts with exponential backoff.
- For a rate limit on `GITHUB_TOKEN` (1,000 requests per hour per repository, 15,000
  for resources of a GitHub Enterprise Cloud account): make fewer calls, or use
  another credential whose limit you have checked. Do not loop in a tight retry.
- A flake that recurs more than twice a week is no longer a flake: reclassify it and
  fix the underlying instability.

## Syntax / schema error

Symptoms: the workflow fails to start, `Invalid workflow file`, an `actionlint`
complaint, or a YAML parse error.

Typical fixes:

- Run `actionlint` on the file; `lint-workflow.ts` of this skill wraps it.
- Watch for the classic YAML traps: a tab used as indentation, a multi-line scalar
  with unintended indentation, and an unquoted version such as `3.10` read as the
  float `3.1`.

## Concurrency conflict

Symptoms: a deploy job is cancelled mid-flight, two pull requests race on the same
environment, or an in-flight release is aborted by a newer commit.

A concurrency group holds at most one running and one pending run. By default a
newer run that arrives while one is pending cancels the pending one, even with
`cancel-in-progress: false`, so that setting alone does not queue every commit.

Typical fixes:

- Preview deploys and branch workflows: branch-scoped group with `cancel-in-progress:
  true`; the group patterns are in `generation-rules.md`.
- Production deploys: an environment-scoped group with `cancel-in-progress: false`.
  When every commit must deploy, a third arrival must not replace the pending run:
  use the `queue: max` option of `concurrency:` (it cannot be combined with
  `cancel-in-progress`) or serialise the releases in another way.
- For pull-request jobs that should not race their own follow-up commits, put the
  head reference in the group key. `github.head_ref` is defined only on
  `pull_request` and `pull_request_target` events, so write
  `${{ github.head_ref || github.run_id }}` (or `github.ref`) to avoid an empty group
  on other events.
