# ADR-0030: Tier the pull-request CI by lifecycle behind a merge queue, with an enforced CI time budget

<!-- crewrig-doc: section=architecture-adr nav_order=300 published=true title="ADR 0030 — Tier the pull-request CI by lifecycle behind a merge queue, with an enforced CI time budget" -->

## Status

Accepted

Accepted on 2026-12-18 (RFC on #2416). Issue #2416, epic #2413. The user approved the RFC at a user gate on 2026-12-18 with no annotation, which accepts the recommended answers of its section 13; they are recorded below as decisions. The full evidence and arithmetic are in the [RFC comment on #2416](https://github.com/crewrig/crewrig/issues/2416#issuecomment-7842481999). Supersedes one point of [ADR-0021](0021-task-is-the-ci-contract.md) (the note that records the executing account as `maintain`) and amends nothing else in an accepted ADR here; the ADR-0021, ADR-0024 and ADR-0026 edits are listed under *Implementation and spec amendments*.

## Context

- The Windows floor is 44 runner-minutes over 5 lanes, about 8m50 per run whatever the packing (#2413; spec 0287 R29/R30), so spec 0147 R1 (critical path under two minutes) is unattainable and has never been enforced.
- Run 50287586393 (`main` push) took 11m37 over 62 jobs and 99 runner-minutes; the critical path is `windows-tooling` → `windows-crewrig-launcher`, about 11m15 (#2413).
- PR p90 rose from 6m20 (W47) to 14m40 (W51), and one run holds up to 19 of the 20 concurrent slots (#2413; spec 0287 R30), so parallel agents queue behind each other. The 20-slot cap and the ban on self-hosted runners are fixed (#2321).
- The ruleset `main-protected` (16466901) requires only `ratchet` and `lint-typescript`, has no merge-queue rule and no bypass actor. GitHub does not enforce "full suite green before merge" today; the agent rule in `AGENTS.md` does.
- Skipping Windows on a PR without a queue behind it is option C of #2321, recorded there as out of scope because it is a coverage change.

## Decision

The pull-request CI is tiered by lifecycle behind a GitHub merge queue, and a CI time budget is enforced as code. The invariant: **before any merge into `main`, the full unfiltered set runs on the exact merge result.** Draft and ready tiers never weaken it, because a draft cannot merge and the queue run is required through `ci-result`.

1. **Tiers.** Detected by a `tier` output of `pr-scope`; any error or unexpected value selects `full` (fail-open, as spec 0287 R24).

   | Tier | Trigger | Runs |
   |---|---|---|
   | `draft` | `pull_request`, `draft == true` | gate, `ratchet`, `lint-typescript`, impacted Linux; no Windows |
   | `ready` | `pull_request`, `draft == false` | draft set plus the five Windows lane heads and `windows-service-task` (about 16 runner-minutes, about 4 min) |
   | `queue` | `merge_group` | everything, unfiltered: today's `main` push set (spec 0309 R6), Windows successors included |
   | `push` | `push` to `main` | dedupe, otherwise everything |
   | `full` | `push` to `release/**`, `workflow_dispatch`, a PR whose base has no queue rule, a tier-detection error | everything, as today |

   Spec-only PRs keep skipping Windows at `ready` (spec 0287 R23) but run the full queue set; spec-PRs gain no queue fast path.

2. **Hard ordering.** No tier skips Windows on a non-draft PR before the queue and `ci-result` are enforced on the base. Tiering reads a committed list of queue-protected bases; an empty list means `ready` = `full`. `release/**` stays `full`: `release-protected` gets no queue.

3. **`ci-result`.** A new required aggregate job of `build.yml` with `needs` on every caller and `if: always()`. It fails when a needed job concluded `failure` or `cancelled`, or when a job its tier selects was skipped, and it reports on `pull_request`, `merge_group` and `push`. It is required on `main-protected` next to `ratchet` and `lint-typescript`.

4. **Merge-queue settings** on `main-protected`: squash, build concurrency 1 (one full run holds 19 to 20 slots), groups of up to 4, all-green grouping, 30 min status-check timeout.

5. **Ruleset ownership.** The repository owner (gfourny-sfeir) is a repository admin and applies the ruleset change (#2419) by hand, after explicit authorisation, in this order: add `ci-result`, then add the queue rule. No agent edits a ruleset or branch protection; the principle of spec 0287 R5 stands, and the ticket carries the exact change. ADR-0021's note recording the executing account as `maintain` is superseded on this point; ADR-0021 itself is not edited here beyond its planned fourth amendment.

6. **Precondition and gate.** On `main` only, the queue replaces the `AGENTS.md` up-to-date precondition. The new precondition: the PR is ready, its ready-tier run is green and it has no merge conflict; the agent enqueues it and does not rebase merely because `main` advanced; a conflict or a red queue run ejects the PR, which is then rebased, fixed and re-enqueued. `release/**` keeps the current precondition word for word. **Enqueueing is the gated act**: the "may I merge?" ask fires just before the enqueue, bound to the head SHA. One same-SHA re-enqueue after an ejection is covered by the original authorisation; any new commit needs a fresh ask unless a standing authorisation covers the ticket. ADR-0026's conditions become: no blocking finding, `ci-result` green on the ready head, queue run green (enforced by GitHub).

7. **Lifecycle.** Implementation PRs open as drafts; REVIEW passes and their fix pushes run at the draft tier. When the REVIEW loop ends, the agent runs `ci:pre-ready` (#2414) and `gh pr ready`, which starts the ready run; a Windows failure there is a normal fix pass and counts toward the pass cap.

8. **Push dedupe.** On `push` to `main`, `push-dedupe` skips every caller job, and `ci-result` reports success citing the run id, when a `Build & Validate` run with event `merge_group`, conclusion `success` and the same tree SHA (`git rev-parse HEAD^{tree}`) exists. Otherwise everything runs. The daily exhaustive run is unchanged. Spec 0309 R6 reads "unfiltered on the push, or on a green `merge_group` run of the same tree".

9. **SLOs.** Per-tier p90 SLOs replace spec 0147 R1, measured weekly on completed runs, with superseded runs excluded and cancel-on-failure counted as failed (needs #2414; the weekly measurement was closed not planned by owner decision on 2026-12-21, see #2425 below):

   | Tier | SLO at adoption | Target | Tightened when |
   |---|---|---|---|
   | Draft | 4 min | 3 min | #2415 lands and four consecutive weeks meet 3 min |
   | Ready | 7 min | 6 min | launcher suites profiled (#2428), or `crewrig-launcher-ts*` rebalanced off the modules lane |
   | Queue | 13 min | 12 min | the Windows-lane rebalance (#2427) lands |

10. **Runner-minute budgets** (worst case per run): draft 55, ready 71 (never above today's median PR run), queue 100 (measured 99.3, held flat). Per merged PR, weekly mean: 240.

11. **Budget as code.** `ci/ci-durations.json` holds the p90 green duration per job (seeded from the last 20 green runs). `ci/ci-budget.yml` holds, per tier, the critical-path and runner-minute budgets, the per-merged-PR budget and the SLOs, each with a one-line `reason` and the issue that set it. `scripts/ci-budget-check.ts`, run as task `ci:ci-budget` in the gate stage with no `paths:` filter and on both engines, projects each tier's critical path from the committed `needs` graph plus recorded durations and fails over budget; it prints a per-tier delta against the merge-base in the job summary. A budget is raised only by a reviewed edit of `ci/ci-budget.yml` in the same PR, with its `reason`; no label, bot or override flag exists, and pr-reviewer treats an unexplained budget edit as a blocking `arch` finding. A weekly scheduled job refreshes the durations file by PR when a job drifts by more than 15 % or 30 s, and computes the measured p90 per tier over 7 days; a breached SLO or per-merged-PR budget opens or updates one issue through `ci:alert-scheduled-failure` (spec 0284). (The measured p90 per tier and its alert, #2425, were closed not planned by owner decision on 2026-12-21; the durations refresh stays.) The PR-time check warns, and does not fail, when `measured_at` is older than 30 days.

12. **Release integrations.** The budget check runs on an integration PR like on any PR. The inertness report (spec 0288 R39) gains the per-tier critical-path and runner-minute delta from `ci:ci-budget`. A future integration into `main` (merge commit, not squash) uses a one-off owner bypass of the queue with a `full` PR run.

Spec-PRs run the full queue set (about 12 min to land); there is no fast path.

## Consequences

- Positive: the pre-merge set grows, because the post-merge filter-gap window of ADR-0021's second amendment closes (the queue set is unfiltered, a superset of today's). About 99 runner-minutes and 11.6 min of near-full slot occupation are saved per merge by dedupe. Draft pushes and review fix passes no longer pay for Windows. Removing the up-to-date rebase should lower the 3.41 runs per branch. The time budget becomes enforceable and a cost increase, such as the 6 min that #2402 added unflagged, shows in a diff.
- Negative: the ruleset depends on the owner, and an agent cannot repair a mis-set queue. Spec-PRs take about 12 min to land. Windows successor failures (launcher, author, extension) surface at the queue, where an ejection costs the entries behind, until #2428 brings them under the ready budget. Only the 13 min queue figure is plausible today and only after #2427; the 4 and 7 min figures hold only when few Linux jobs are selected. Agent behaviour (draft first, enqueue as the gated act) must change in step with the ruleset. Several assumptions need checking at implementation: skipped-versus-required semantics, `gh pr merge` on a queue with `allow_auto_merge: false`, fast-forward of `main` to the queue commit, and queue availability on this plan.
- Neutral: GitLab is unaffected, tiers and dedupe being GitHub run conditions like `pr-scope` (spec 0287 R26); `ci-budget` is the only addition GitLab receives, and the parity gap is recorded in the ADR-0021 amendment. The daily exhaustive run, the side workflows on `push` and the CLI matrix are unchanged.

## Alternatives considered

- Status quo (full suite on every PR push, nothing enforced): rejected, because p90 is 14m40 and rising, a merged PR costs about 341 runner-minutes, and spec 0147 R1 stays dead text.
- Status quo plus enforcing the 2-minute R1: rejected, because the Windows floor alone is 8m50.
- Path or import-closure filtering on Windows without a queue (option C of #2321): rejected as the main mechanism, because it shrinks the pre-merge set; a Windows regression lands and is found at the next unfiltered push or, if push is filtered too, never within a bounded time, since the exhaustive run is Linux only. It remains a possible ready-tier refinement behind the queue, where it no longer changes the pre-merge set.
- Larger hosted runners: rejected, because they need a paid plan (the Team plan is NOGO, #2321) and do not reduce runner-minutes per PR, the binding constraint.
- Lane rebalance only: rejected as the answer, because it cannot go below 8m50 and leaves runner-minutes unchanged; adopted as #2427, a prerequisite of the 12 min queue target.
- Two tiers (PR = gate and impacted Linux; queue = everything): rejected for now, because every Windows failure becomes a queue ejection that costs the entries behind it, where a ready failure costs one PR. The budget can move to it if the heads prove reliable.
- Optimistic merge with auto-revert of a red `main`: rejected, because `main` is red between merge and revert while other agents branch from it, and it changes the pre-merge set (#2321 constraint).
- Workstation attestations: rejected, because they prove identity, not execution (spec 0290 R38).
- Self-hosted Windows runner: rejected, because the repository is public (untrusted fork code) and there is no spillover (#2321).

## Implementation and spec amendments

Tickets (all part of epic #2413):

| Ticket | Title | Depends on |
|---|---|---|
| #2419 | Enable the merge queue and require `ci-result` on `main-protected` (owner, by hand) | #2420 merged |
| #2420 | Add the `ci-result` aggregate and the `merge_group` trigger | none |
| #2421 | Add the CI time budget as code | none (parallel with #2420) |
| #2422 | Retire the up-to-date precondition on `main` and gate the enqueue | #2419 |
| #2423 | Tier Build & Validate by PR lifecycle | #2419, #2420, #2422 |
| #2424 | Skip the `main` push when the merge queue ran the same tree | #2419, #2420 |
| #2425 (closed not planned, owner decision 2026-12-21) | Add a weekly per-tier p90 SLO alert | #2414, #2421, #2423 |
| #2426 | Report the critical-path delta in the R39 inertness check | #2421 |
| #2427 | Rebalance the Windows lanes and launcher shards | gates the 12 min queue target |
| #2428 | Profile the launcher suites | gates the 6 min ready target and moving successors to ready |

This ADR's pull request carries the ADR only and edits no spec. **Spec 0147 R1 (two-minute critical path) stays the normative text until #2421 merges**, when #2421 amends it in place. Each later amendment ships in place, with a SemVer `version` bump and a logbook trace ([ADR-0029](0029-retire-delta-specs-amend-specs-in-place.md); `docs/spec-format.md`, *Amending a spec*, rule 4), in the implementation PR that realises it. Expected bump levels: MAJOR for 0147 R1 and for the 0287 R5 change; MINOR for additive requirements.

- spec 0147 R1 becomes per-tier SLOs and runner-minute budgets, with new budget-check requirements (#2421, MAJOR for R1, the new requirements MINOR; the alert, #2425, MINOR; #2425 was closed not planned by owner decision on 2026-12-21);
- spec 0287 R1, R4, R5 and R21 (#2420, MAJOR because of R5); R22 to R26 and R30 (#2423, MINOR where additive, confirmed at amendment);
- spec 0309 R6, the dedupe clause (#2424, MINOR);
- spec 0288 R39, the critical-path delta (#2426, MINOR);
- ADR-0021 fourth amendment covering tiers, `merge_group`, dedupe and the GitLab gap (#2423);
- ADR-0026 conditions, `AGENTS.md` and `docs/interaction-modes.md` (#2422);
- ADR-0024 note: "CI green on the reviewed head" reads as the tier run of that head (#2422 or #2423).

Specs 0279 and 0283 belong to sibling tickets #2414 and #2415 and are only referenced.

## Amendment (2026-12-18): typical-run runner-minute budget, p50 and p90 stored

Issue #2421, [spec 0147](../../specs/0147-ci-execution-speed.md) 3.0.0 (R1, R39, R40, R43). The user decided this at the PLAN stage of #2421. Decisions 1 to 11 above keep their text; where they differ, this amendment is the current reading, and no budget value changes.

- **Decision 10.** The runner-minute budget is a typical-run budget, the sum of per-job medians (p50), not a worst case per run. On the 63 jobs of the seed of 2026-12-18 the sum of p50 is 92.43 min against the unchanged queue budget of 100; the sum of p90 is 115.87 min on the committed `ci/ci-durations.json`, which would have failed it on day one.
- **Decision 11, storage.** `ci/ci-durations.json` stores both p50 and p90 per job. The runner-minute check sums p50; the critical path is projected from p90 plus 19 s per job.
- **Decision 11, queue critical path.** The initial queue `critical_path_s` is 930 s: the seeded projection of 908 s (830 s before the `ci-result` aggregate of #2420 and the Windows lane rebalance of #2427 entered the graph) rounded up to 30 s. It sits above the 780 s of the 13 min adoption SLO because the projection sums per-job p90s along the path, which overstates it once #2427 lengthened the Windows needs chains. It is to be tightened by 2027-01-15, after the launcher profile of #2428 and the model fix of #2444 (owner decision of 2026-12-18).
- **Decision 11, drift rule.** The weekly refresh opens its PR when a job drifts by more than 15 % and more than 30 s, not "15 % or 30 s".

## Amendment (2026-12-19): path-filtered required contexts and Windows ready set

Issue #2475, slice 2 of #2466 (owner decisions O3 and O4 of #2466, and O-2475-1 and O-2475-2 of #2475, all 2026-12-19), [spec 0287](../../specs/0287-staged-reusable-workflows.md) 4.4.0 (R4, R25, R26, R28, R32, R34, R36). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. The rows of the decision 1 table stay as written.

- **Decision 1, tier `ready`, Windows (O4).** The five Windows lane heads and `windows-service-task` run at `ready` only when the pull request changes a file that one of their capabilities' `paths:` names (the selection of spec 0287 R28, published by `pr-scope`). This is the "ready-tier refinement behind the queue" that *Alternatives considered* left open: the `merge_group` run still runs every Windows job unfiltered, so the pre-merge set is unchanged. `draft`, `queue`, `push` and `full` are unchanged.
- **Decision 1, tiers `draft` and `ready`, required contexts (O3, O-2475-2).** `ratchet` and `lint-typescript` run at `draft` and `ready` only when the change touches their `paths:`; a skipped required context passes the merge box, and the queue run executes both. They never skip at `full`, so a pull request to `release/**` (no queue) always runs them, and never on `merge_group`, `push` or `workflow_dispatch`.
- **Decision 1, critical path (O-2475-1).** `ratchet` and `lint-typescript` need `pr-scope` (the source of the selection) and leave the `needs` of the four Linux callers, which keep `needs: [gate]`. A failure of either still fails the run: its `cancel-on-failure` step cancels the run, and `ci-result` fails on the cancelled or failed result. This keeps the draft and ready critical path at its measured 689 s instead of 711 s.

## Amendment (2026-12-19, #2476): the budget check runs in `governance / checks`

Issue #2476, slice 3 of #2466 (owner decisions O5, O7 and O8 of #2466, 2026-12-19), [spec 0147](../../specs/0147-ci-execution-speed.md) 3.3.0 (R42, R45, R47) and [spec 0287](../../specs/0287-staged-reusable-workflows.md) 4.5.0 (R1, R3, R4, R9, R28, R30, R37). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. No budget value changes.

- **Decision 11, placement (O8).** `ci:ci-budget` runs as a member of the grouped job `governance / checks`, not in the gate stage. It keeps no `paths:` filter and runs with the runtime path gate off, on both engines; on GitLab its stage becomes `governance`. The gate stage now holds only `paths-plan`. `paths-plan` fails open (`continue-on-error`, spec 0287 R28), so it cannot host a check that must fail closed.
- **Decision 11, run condition.** The check runs whenever the `governance` caller runs: on every pull request, every `merge_group` run and every push that decision 8 does not deduplicate. A run cancelled by another failing check (`ratchet`, `lint-typescript` or a sibling member of `checks`) cancels the check with it. A budget breach in such a run surfaces once that failure is fixed; the cancelled run cannot merge, because `ci-result` fails.
- **Decision 11, cost.** Against a gate-stage job of its own (the PLAN baseline of #2466), the move saves one job on every pull request: a documentation-prose change starts 5 jobs at `draft` and `ready` instead of 6. The per-class maxima of spec 0147 R47 record the counts measured after the move, bounded by owner decision O1 of #2466.

## Amendment (2026-12-20): the ready run reuses a green draft result

Issue #2492, [spec 0287](../../specs/0287-staged-reusable-workflows.md) 4.7.0 (R38 to R41). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. The rows of the decision 1 table stay as written, and the budget values do not change (owner decision, option B: the `ready` tier of `ci/ci-budget.yml` stays the worst case, see [`docs/ci-budget.md`](../ci-budget.md)).

- **Decision 1, tier `ready`: reuse (the delta run).** `gh pr ready` starts a `pull_request` run on the head of the draft run that just went green. At `ready` the Linux set equals the draft set, so that run repeats the draft run. The `pr-scope` job now takes the draft result in its place when a green draft run of the same workflow file, in this repository, has the same head SHA, the same merge-ref tree and the same `selected` list. The tree is not taken on the draft run's word. The `ci-draft-evidence` annotation that the draft run's `pr-scope` wrote is self-written, so it proves nothing about the tree by itself (the security review found that proof circular) and is only a consistency check. The lookup binds the candidate's tree to a value GitHub wrote: the merge commit of the candidate comes from the entries of its `referenced_workflows` whose ref is `refs/pull/<this pull request>/merge` (all agree on one sha, and each path is this repository's `build.yml` ending `@<sha>`), its `tree.sha` is read through the Git commits API, and it must equal this run's tree. The `pull_requests[]` of the candidate must also name this pull request and this base ref (it is empty for a closed pull request, which is a miss). With the tree equal, the candidate ran the same workflow files, so the selection it wrote was produced by the same code. The six Linux jobs (`ratchet`, `lint-typescript`, `modules`, `governance`, `extensions`, `integration`) then skip, and `ci-result` accepts those skips and cites the draft run id. The ready run still starts `pr-scope`, `gate / paths-plan`, `ci-result` and the Windows jobs the selection picks; when no Windows head is selected, only the first three. `merge_group` is unchanged and still runs the full unfiltered set on the merge result, so the invariant of the Decision section holds.
- **Decision 1, the refusals.** Reuse is refused, and the ready run runs its full set, in every doubtful case: no matching run, a red, cancelled or in-flight draft run, another head, tree or selection, a fork, another workflow file or event, a missing or doubled evidence annotation, an API error or timeout, an empty or `all` selection, a candidate whose merge-commit tree differs from this run's, or whose `referenced_workflows` or `pull_requests[]` does not match this pull request and base, and the bounds of the lookup exceeded (at most 10 requests: the listing plus, per examined run, the commit, the jobs and the annotations; 3 s per request, 6 s overall). Spec 0287 R40 lists 21 refusal items. Two refusals exist because the draft run relaxes a check that the ready run exists to enforce: a changed file under `specs/` (the spec linter tolerates a spec still `status: draft` at `draft`), and a selection that names `skill-evals-attestation` (a stale attestation is only a warning at `draft`). A pull request that changes a spec therefore never reuses, which is intended: its flip from `draft` to approved is what the ready run must check. A future draft-relaxed check joins the refusal list in the same change, and a wiring guard fails otherwise.
- **Decision 1, critical path (O-2475-1, restated).** The four Linux callers now need `[gate, pr-scope]`, where the amendment of 2026-12-19 left them at `needs: [gate]`, so that the reuse decision gates them. On the newest 24 green runs the end of `pr-scope` falls after `paths-plan` in 15 runs, by a median of 4 s and a maximum of 19 s. That skew can lengthen the path to the Linux callers at `draft` and `ready` alike. The budget model (672 s) is unchanged and does not see it, because it sums p90 durations along the path and not end-time skew. On a miss the lookup adds up to its 6 s deadline on top. The owner accepts this cost; the implementation pull request reports the measured skew.
- **Decision 6, precondition.** A ready run that reused a draft result is the agent's green ready run: its `ci-result` is green and names the draft run id, and the reused jobs are covered by that run. The agent lets the draft run finish green before `gh pr ready`: the concurrency group of the pull request cancels an in-flight draft run, and the ready run then finds no green draft run and runs the full set.
- **Decision 6 and the ejection argument, narrowed.** The argument that makes the ready tier safe to thin is that the queue catches what it misses, at the cost of an ejection. For a reused result, that holds for every check the queue also runs, so a wrong accept of those checks (a runner image, a registry, a flaky green that a second run would not repeat) is caught on the merge result. It does not hold for five pull-request-only checks, which never run in the queue: `check-skill-versions`, `grep-anti-patterns`, `check-spec-id-reserved`, `audit` and `skill-evals-attestation`. For those five, a wrong accept is not caught later. Their safety under reuse rests on the identical tree, bound to the GitHub-recorded merge commit of the candidate as above, and on the two refusals above.
- **Accepted and open.** The residual of the binding: a same-repository author with push access can already edit `build.yml` in a pull request, so reuse adds no capability they lack; the checkout of `pr-scope` uses `persist-credentials: false`. The two draft-relaxed checks are the only ones known today. A draft run re-run after the ready run started can change which run is the newest candidate; the race is documented and accepted. The first post-merge pull request whose selection names no Windows head, and so shows the empty delta, is recorded on a follow-up issue.

## Amendment (2026-12-21, #2444): the critical path is the p50 chain plus the root sum of squares of the spreads

Issue #2444, [spec 0147](../../specs/0147-ci-execution-speed.md) 4.0.0 (R40, R43). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. The budget values change only by lowering, under the R41 rule, as recorded in `ci/ci-budget.yml`.

- **Decision 11, critical path (R43).** The projected critical path is the p50 chain of the jobs plus the root sum of squares of their spreads (p90 minus p50), with a 19 s start per job. It replaces the sum of the p90 durations plus 19 s per job. The queue tighten-by date of 2027-01-15 of the amendment of 2026-12-18 is discharged by this change, and the `critical_path_s` values of the three tiers are set from the new model.
- **Decision 11, why.** The mean pairwise correlation of job durations within a run is between -0.00 and -0.01 on 147 runs of `build.yml` on `main` (the back-test of #2444), so the spreads add in quadrature. The former model grew linearly with the number of jobs on a chain of equal real run time.
- **No new decision.** The command line, the table, the `--json` shape, the exit codes and the runner-minute projection of the check are unchanged, and `ci/ci-durations.json` is not touched.

## Amendment (2026-12-21, #2466): the O1 end values of the code and artifact classes are accepted

Issue #2466, [spec 0147](../../specs/0147-ci-execution-speed.md) 4.1.0 (R47). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. Decision 11 bounds the per-class maxima by owner decision O1 of #2466. For the code and artifact classes the owner replaced those maxima by the measured counts on 2026-12-21: grouping was declined in #2487, tier placement of the artifact-reading suites breaks the draft/ready reuse of [spec 0287](../../specs/0287-staged-reusable-workflows.md) R38 and moves real defects into queue ejections (R43, rejected alternative 6), and the import closure has no authority on any tier (spec 0325 R17). The values stay in `ci/ci-budget.yml`, which only lowers them. **No new decision.**

## Amendment (2026-12-27, #2642): the weekly job reports the measured SLOs

Issue #2642, [spec 0147](../../specs/0147-ci-execution-speed.md) 4.2.0 (R1, R48). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading.

- **Decision 9, measurement.** The weekly durations job reports the p50 and p90 of each tier and the runner-minutes per merged pull request. A breach prints a warning and fails nothing. The alert of #2425 stays not planned.
- **Decision 11, weekly job.** The weekly job computes the measured p90 per tier over 7 days again. A breached SLO or per-merged-PR budget opens and updates no issue.

## Amendment (2026-12-27, #2639): a reused ready run runs the draft-relaxed checks itself

Issue #2639, [spec 0329](../../specs/0329-draft-evidence-and-reuse.md) 2.0.0 (R38 to R40). Decisions 1 to 12 keep their text; where they differ, this amendment is the current reading. It replaces the two refusals of the amendment of 2026-12-20.

- **Decision 1, the refusals.** A changed file under `specs/` and a selection that names `skill-evals-attestation` no longer refuse the reuse. They were 112 of the 129 lookups between 2026-12-21 and 2026-12-27, and only 10 reused. An unreadable list of changed files still refuses, as does every other doubtful case.
- **Decision 1, the delta.** Every reused ready run runs three checks itself: `lint-specs` (in `governance / checks`), `check-spec-id-reserved` and `skill-evals-attestation`. The callers `governance` and `integration` run with a constant reduced selection instead of being skipped, so these are the same jobs as in the full set. No job, lane or job name is added.
- **Why the delta is constant.** A delta that depends on the change needs an output of the pull request's own code to say what is due, and an error there accepts a relaxed result. A constant removes that input for about 76 s of runner time per reused run.
- **Why a third check.** `check-spec-id-reserved` does not read the draft flag, but it reads the reservation refs of the remote, passes when it cannot read them, and never runs in the merge queue. The refusal on `specs/` made it run again at `ready`; the delta keeps that.
- **The verdict.** `ci-result` reads the result of each delta job, which the callee exports from the `jobs` context of GitHub. Failed, cancelled, skipped or absent is red. It also refuses any `reuse` value outside its closed set.
- **Accepted.** A pull request that changes `specs/` or `artifacts/` no longer samples its Linux jobs a second time at `ready`. The merge queue runs them on the merge result, except the pull-request-only checks, which the delta runs or which depend only on the tree and the base commit. The lookup now compares both: the parents of the draft run's merge commit must be the base commit and the head of the ready run.
