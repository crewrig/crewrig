---
id: "0328"
slug: push-dedupe-and-ci-tiers
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2526
version: 1.1.0
---

# Push dedupe and CI tiers

## Intent

A maintainer merging to `main` notices that a push whose tree the merge queue already ran green does not repeat the heavy jobs, that every run carries one tier (draft, ready, queue, push or full) that says how much it runs, that a draft pull request runs less than a ready one, and that the merge queue and release branches always run everything. Any failure to prove the case runs the full set. The behaviour is unchanged by this document: it is the part of the staged-workflows specification that covers the push dedupe, the tier output with the queue-protected bases, and what each tier runs, and the budget that keeps projecting the worst case. Split from spec 0287 by issue #2526; requirement ids kept their numbers.

## Requirements

<!-- markdownlint-disable-next-line MD029 -->
34. **R34 (push dedupe: `push-dedupe` and the skip of a push whose tree the merge queue ran).** Basis: ADR-0030 decision 8, issue #2424. **The job.** `ci/capabilities` SHALL gain a capability `push-dedupe` (group `gate`, `portability: specific` with an `exception` for engine `github-actions`, `pull-request` and `push` triggers on `main` and `release/**`, no `paths:`, no `ci-job` action, no `cancel-on-failure` step, no `needs`), run by a new top-level job `push-dedupe` of `.github/workflows/build.yml`, hosted there for the reason of spec 0327 R21 and spec 0327 R22 (its output is consumed by the caller), with `permissions: contents: read` and `actions: read`, its own `run:` step that runs a script under `scripts/`, and the single condition `if: ${{ github.event_name == 'push' }}`. That condition is true for a push to `main` and for a push to `release/**` on purpose: the wiring test of spec 0309 R6(c) evaluates a push to a `release/` ref too and would read a ref-dependent `if:` as a skipped job, so the script, not the condition, decides by ref. `push-dedupe` is a top-level job of its own, and not a step of `pr-scope`, because `pr-scope` (spec 0327 R22) must fail when it cannot compute, the opposite of the fail-open below, and because making `gate` need `pr-scope` would delay the whole Linux chain by about 23 s on every pull-request run (`pr-scope` starts about 8 s after the run start and takes about 15 s); a skipped `push-dedupe` costs about a second on a pull-request or `merge_group` run. **The decision.** On a push to `refs/heads/main` the script SHALL look for a run of the workflow `Build & Validate` (`build.yml`) whose event is `merge_group`, whose conclusion is `success` and whose head commit has a tree SHA equal to the tree SHA of the pushed commit (`git rev-parse HEAD^{tree}`; the run object carries it as `head_commit.tree_id`). The tree SHA is the identity, never the commit SHA. For any ref other than `main` the script SHALL return not-deduplicated without any API call. The number of runs examined is bounded (the PLAN fixes it); a match beyond the bound is a miss. **The outputs.** `deduped` (`true` or `false`) and `run-id` (the id of the matching `merge_group` run, empty otherwise), written once, as the last act of the script. The job summary names the run id and the tree SHA when deduplicated and the reason when not. **Fail open.** An API error, a missing run, a tree mismatch, a non-success queue run, a run of another workflow or event, an unreadable tree, a crash of the script, a failure of the `push-dedupe` job itself, and any ref other than `main` (a push to `release/**` is always a full run) SHALL all mean that every job runs. The script SHALL exit 0 on every error with `deduped=false` and write the cause to the log, and the job SHALL NOT use `continue-on-error`. **The skip condition.** The `gate` caller job SHALL be declared with `needs: [push-dedupe]` and exactly `if: ${{ !cancelled() && (needs.push-dedupe.result != 'success' || needs.push-dedupe.outputs.deduped != 'true') }}`; the `windows` caller job carries the same operand, ANDed, in the condition of spec 0327 R23. A skip therefore needs both a successful `push-dedupe` and `deduped` equal to `true`; any other result or output runs the job. `modules`, `governance`, `extensions` and `integration` SHALL each keep `needs: [gate]` (plus `pr-scope`, spec 0329 R39) and SHALL each carry this explicit condition, which the reuse operand of spec 0329 R39 extends for `modules` and `extensions` only (every later reference in this spec to the condition of the four Linux callers means these texts): `if: ${{ !cancelled() && needs.gate.result == 'success' }}`. It equals the implicit `success()` over their direct `needs` on `pull_request`, `merge_group`, `workflow_dispatch`, a push to `release/**` and a push that is not deduplicated (a failed or skipped `gate` skips the group, so fail-fast is kept for `gate`; `ratchet` and `lint-typescript` stop the groups through `cancel-on-failure`, spec 0287 R4); on a deduplicated push `gate` is skipped and so are they, which `ci-result` permits (verdict rule below); and a failure of `push-dedupe` itself no longer reaches them (fail open). The condition SHALL NOT be removed as redundant: a job without a status function is also skipped when any ancestor, direct or not, was skipped, and `push-dedupe` is skipped on every event but `push`, so without the explicit condition the four callers would be skipped on every `pull_request` and `merge_group` run although `gate` ran, and `ci-result` would fail. `pr-scope` carries no `if:` and no `needs`; `ratchet` and `lint-typescript` need `pr-scope` and carry the predicate of spec 0327 R28, which is true on every push; all three SHALL keep running on a deduplicated push (cheap, and they keep two required contexts real). No job other than `gate`, `windows` and `ci-result` SHALL `needs` `push-dedupe`. On `pull_request`, `merge_group` and `workflow_dispatch` runs `push-dedupe` is skipped and every job runs as before; on a push to `release/**` it returns `deduped=false` and every job runs. **The verdict.** `ci-result` SHALL `needs` `push-dedupe`. On a `push`, a skip of `gate`, `modules`, `governance`, `extensions`, `integration` or `windows` is permitted only when `push-dedupe` succeeded with `deduped` equal to `true` and a non-empty `run-id`, and never unconditionally (spec 0327 R32; the `SKIP_RULES` table of `scripts/ci-result.ts` carries that row for each of the six jobs, beside the rules of a pull request). `push-dedupe` itself SHALL have succeeded on a push, and a skip of it is permitted only on an event other than `push`. A run that was deduplicated SHALL cite the run id of the `merge_group` run in the job summary of `ci-result`. `ci-result` reads the decision and never recomputes it (as in spec 0327 R28). **Scope.** `.gitlab-ci.yml` SHALL gain no `push-dedupe` job (spec 0327 R26: a GitHub-only run condition, as `pr-scope`). The daily exhaustive run (`changeset-coverage.yml`), the `merge_group` concurrency and the other workflows that run on a push are not changed. Wherever spec 0287 R2, spec 0287 R3 and spec 0326 R11 name the top-level jobs of `build.yml`, `push-dedupe` is one of them. The CI time budget check (`ci/ci-budget.yml`, issue #2421), which projects each tier's critical path from the `needs` graph of `build.yml`, SHALL keep projecting after R34: the evaluation context it applies to the conditions of `gate` and `windows` for a pull-request, draft, ready or queue run names `push-dedupe` as `skipped`, and its queue projection is unchanged. Acceptance: (a) offline cases of the script yield the stated outputs and cause: tree match; tree mismatch; a `merge_group` run of the same tree that failed or was cancelled; no run; a run of the same tree whose event is not `merge_group` or whose workflow is not `build.yml`; an API error; an unreadable tree; a `release/` ref, which makes no API call; (b) a committed truth table, written by hand and evaluated against the `if:` text extracted from `build.yml` (as in spec 0327 R24), pins the `gate` condition and the dedupe operand of the `windows` condition over `needs.push-dedupe.result` (`success`, `failure`, `skipped`) and `needs.push-dedupe.outputs.deduped` (`true`, `false`, absent), the single skipping row being `success`, `true`; (c) a truth table of the verdict of `ci-result` over `push` rows (a skipped caller with and without a successful `push-dedupe`, with `deduped` `false` and with an empty `run-id`; a failed `push-dedupe`; a skipped `push-dedupe` on a push) and the citation of the run id; (d) a committed truth table, written by hand, evaluates the condition of the four Linux callers over the result of `gate` in {`success`, `failure`, `skipped`, `cancelled`} and over `cancelled()` true and false: the only skipping rows are those where `cancelled()` is true or the `gate` result is not `success`, and the run row (all `success`, not cancelled) runs; no probe of the GitHub skip propagation is run in CI, and the wiring test of spec 0326 R9 asserts the exact text of all four conditions; (e) the wiring test of spec 0326 R9 fails a mutation (`needs` added to `push-dedupe`, the `if:` of `push-dedupe` made ref-dependent, the `gate` condition without its `result` clause, the dedupe operand added to `ratchet`, `lint-typescript`, `pr-scope` or a Linux caller, the Linux condition without `!cancelled()` or without its `gate` `result` operand, the `if:` removed from a Linux caller, a job other than `gate`, `windows` and `ci-result` that needs `push-dedupe`, `push-dedupe` missing from the `needs` of `ci-result`, `continue-on-error` on `push-dedupe`) and spec 0309 R6(c) accepts the dedupe conditions only as its dedupe clause says; (f) the report of the implementation pull request records the run ids of one deduplicated push and one full push of `main` after the merge, or, failing that, a throwaway branch run.

<!-- markdownlint-disable-next-line MD029 -->
35. **R35 (the `tier` output and the queue-protected bases).** Basis: ADR-0030 decisions 1 and 2, issue #2423. **The output.** `pr-scope` (spec 0327 R22) SHALL expose, next to `spec-only`, a second output `tier`, one of `draft`, `ready`, `queue`, `push` and `full`, written once, as the last act of the `scope` step (the two step groups of spec 0329 R38 run after that step and read `tier` from it). It is `draft` for a `pull_request` whose draft flag is true (on the events `opened`, `synchronize`, `reopened` and `converted_to_draft`); `ready` for a `pull_request` whose draft flag is false (`ready_for_review` included); `queue` for `merge_group`; `push` for a push to `main`; and `full` for a push to `release/**`, for `workflow_dispatch`, for a `pull_request` whose base branch is not in the list below, and for any detection error or unexpected value (fail-open, as spec 0327 R24). The base-branch test applies to every pull request, so a draft pull request to a base outside the list is `full`. A consumer that reads an absent or empty `tier` (a failed `pr-scope`) or a value outside the five SHALL treat it as `full`. **The list.** A committed file, `ci/queue-protected-bases.txt`, holds the queue-protected bases, one branch name per line, blank lines and lines starting with `#` ignored; it holds `main` initially (the merge queue and `ci-result` are live on `main-protected`, issue #2419). An empty list, and a list that cannot be read, make `ready` behave as `full` (hard ordering, ADR-0030 decision 2); `release/**` is never in the list. A base SHALL be listed only while `ci-result` is a required context of the ruleset that guards it (spec 0287 R5); how the repository checks that is an open question below, and no agent changes a ruleset. **Independence.** `tier` and `spec-only` are computed independently: a spec-only pull request keeps skipping Windows at the tiers where Windows runs (spec 0327 R23), and `queue` runs everything whatever `spec-only` holds. The failure of the changed-file list (spec 0327 R22) still fails the job and leaves `tier` unset, which reads as `full`. Acceptance: (a) a committed truth table of the classification over event (`pull_request` draft and ready, `merge_group`, push to `main`, push to `release/**`, `workflow_dispatch`), base in the list, base outside the list, empty list, unreadable list and a detection error, each row naming its expected `tier`; (b) offline cases of the list reader (comments, blank lines, an empty file, a missing file, surrounding whitespace); (c) the wiring test pins the file path, that `pr-scope` exposes both outputs, and that the file is non-empty only together with the recorded evidence of the open question.

<!-- markdownlint-disable-next-line MD029 -->
36. **R36 (what each tier runs).** Basis: ADR-0030 decision 1, issue #2423. **Draft.** Runs the gate stage and the Linux jobs, `ratchet` and `lint-typescript` included, that the selection of spec 0327 R28 picks, and no Windows job (spec 0327 R23). **Ready.** Runs the draft set and those of the six ready-set Windows jobs of spec 0330 R33 (the five lane heads and `windows-service-task`) whose members the selection picks (predicate `W` of spec 0327 R28), and skips the five queue-only successors; when the reuse of spec 0329 R38 applies, a ready run starts only `pr-scope`, `gate / paths-plan`, the three delta jobs of spec 0329 R39, `ci-result` and the Windows ready-set jobs the selection picks. **Queue and push.** Run everything unfiltered, as before (a deduplicated push excepted, R34). **Full.** Runs `ratchet`, `lint-typescript` and every Windows job unfiltered (their predicates and `GATE_FORCE` read the tier); the other Linux capabilities follow the path selection of spec 0327 R28 on every pull request, a pull request to `release/**` included, bounded by the unfiltered push of spec 0309 R6 (spec 0147 R10, coverage population 4). **The successors.** The five queue-only successors of spec 0330 R33 SHALL be skipped exactly when the event is `pull_request`, `inputs.tier` of `_ci-windows.yml` is `ready` and the run is not cancelled, and run in every other case, an empty tier included; a tier of `ready` on any other event cannot occur, but the condition there is that the successor runs. The `tier` operand SHALL be guarded by the pull-request event (`github.event_name` of a called workflow is the caller's, spec 0287 R7), because the offline push check of spec 0309 R6(c) cannot know an input on a push and accepts an `inputs.*` condition only if it is true whatever the value; the guard is not redundant and SHALL NOT be removed. The successors keep the `!cancelled()` status function of spec 0327 R28 and their condition adds no other operand, because a job without a status function is skipped when any ancestor was skipped, directly or not (the trap proven on issue #2424). The lane heads and `windows-service-task` carry the `tier` operand of `W` only (spec 0327 R28); the queue-only successors carry no selection operand. At `ready` the `windows` caller reports success when at least one ready-set job runs, as the skipped successors do not fail it; when the selection of spec 0327 R28 picks no ready-set job, all eleven jobs of `_ci-windows.yml` skip and the caller reports `skipped`, which `ci-result` permits under the selection rule of spec 0327 R32 (and only there). **The budget check.** The evaluation contexts that `scripts/ci-budget-check.ts` applies to the `if:` conditions for the draft and ready tiers (spec 0147, ticket #2421) SHALL name `pr-scope` as `success` with the `tier` output of that tier, and `push-dedupe` as `skipped`, as R34 states for `gate` and `windows`, so draft and ready are checked tiers; the contexts carry no reuse, that is `reuse` is the empty string in the `pr-scope` outputs of both, so the ready projection stays the worst case of R41; the per-tier figures stay in `ci/ci-budget.yml`. **GitLab.** None (spec 0327 R26). Acceptance: (a) the committed hand-written truth table of the `windows` condition (spec 0327 R24) with its `tier` column; (b) a committed truth table of the successor condition over the event (`pull_request`, `merge_group`, `push`, `workflow_dispatch`), `inputs.tier` in {`draft`, `ready`, `queue`, `push`, `full`, empty} and `!cancelled()` true and false, the only skipping rows being `pull_request` with `ready` and a cancelled run (a `ready` tier on another event included as a row that runs); (c) wiring assertions on the texts of the five conditions (the exact texts live in the wiring test, not in this spec) and that `checkJobConditions` of spec 0309 R6(c) reports no finding on them; (d) the first real pull-request run of each tier is part of the verification and its run ids go in the pull request body: a draft run showing zero Windows jobs with `ci-result` green; a ready run, for a change that touches Windows paths, showing the ready-set Windows jobs the selection picks started, the five successors skipped and `ci-result` green; a ready run of a change that is not spec-only and selects no ready-set Windows job (for example a change to `ci/ci-budget.yml` and prose), showing all eleven Windows jobs and the `windows` caller skipped and `ci-result` green (evidence: ready run 50815152566 of pull request #2523, issue #2522, red on `ci-result` before the rule, and the table of `scripts/tests/ci-result.test.ts`; at the split of issue #2526 no pull-request run had shown the green skipped case, because #2523 edits `scripts/ci-result.ts` and so selects Windows capabilities: its green ready run 50821174415 shows the success path with the six ready-set jobs, and ready run 50831239050 of pull request #2524 shows two of them selected and the five successors skipped, `ci-result` green); and, for `full`, a `workflow_dispatch` run or a run of a throwaway branch. An offline evaluator of the `needs` graph models direct `needs` only, so any change of `needs` or `if:` needs such a real run as evidence.

<!-- markdownlint-disable-next-line MD029 -->
41. **R41 (budget: the worst case stays the model).** Basis: spec 0147 (R1, R43, R47), issue #2492. The `ready` tier of `ci/ci-budget.yml` SHALL keep projecting the worst case, the fallback that runs the full ready set, so no `per_class_jobs` maximum, no `budget_seconds`, no `critical_path_s`, no `runner_minutes` and no tier value moves with this requirement, and none is raised or lowered by it. The evaluation context of the ready tier (R36) carries `reuse` as the empty string. The new edge from `pr-scope` to the four Linux callers (spec 0329 R39) is part of the projected `needs` graph; the implementation pull request SHALL report that the projected critical path of `draft` and `ready` is unchanged, that is, `task ci:ci-budget` on the tree reports the same critical path for those tiers as the same task on the rebased base (672 s on aa21df4e2, the value at the time of writing), and, on its proof runs (spec 0329 R40), the measured duration of `pr-scope` at `ready` and the observed end-time skew of `pr-scope` after `gate / paths-plan` (spec 0287 R4). The per-class guard of spec 0147 R47 counts the worst case, so a reused run starting fewer jobs never makes it pass a class it would fail on the fallback. Whether the delta run is projected as well is an owner decision (Open questions); this spec amends no budget value and does not amend spec 0147. Acceptance: `ci-budget-check` on the tree reports the same figures per tier as on `main` before the change, and the report shows the new edge, the measured `pr-scope` duration and the observed skew.

## Scenarios

**Scenario:** A push to main whose tree the merge queue ran skips the heavy jobs

Given a push to `main` and a `Build & Validate` run with event `merge_group`, conclusion `success` and a head commit whose tree SHA equals the pushed commit's tree SHA
When the run starts
Then `push-dedupe` succeeds with `deduped` `true` and that run's id, `gate` and `windows` are skipped, `modules`, `governance`, `extensions` and `integration` are skipped because their explicit condition reads `needs.gate.result` and `gate` is skipped, `ratchet`, `lint-typescript` and `pr-scope` run and succeed, and `ci-result` succeeds and cites the run id in its job summary.

**Scenario:** A tree mismatch runs everything

Given a push to `main` whose tree SHA differs from that of every green `merge_group` run, even when a green run exists for another commit
When `push-dedupe` completes
Then `deduped` is `false`, `gate`, `windows` and every Linux group run, and `ci-result` fails if one of them is skipped.

**Scenario:** The queue run did not succeed or is missing

Given a push to `main` whose tree matches a `merge_group` run that failed or was cancelled, or matches no run
When `push-dedupe` completes
Then `deduped` is `false` and every job runs.

**Scenario:** The lookup fails

Given the runs API returns an error, or the tree SHA cannot be read, or the `push-dedupe` job itself fails
When the conditions of `gate` and `windows` are evaluated
Then the script exits 0 with `deduped` `false` (or the job result is not `success`), every job runs, and the cause is in the log.

**Scenario:** A release push is always a full run

Given a push to a `release/**` branch whose tree equals that of a green `merge_group` run
When `push-dedupe` runs
Then it returns `deduped` `false` without any API call and every job runs.

**Scenario:** A pull request and a merge-queue run are unchanged

Given a `pull_request` or a `merge_group` run
When the run starts
Then `push-dedupe` is skipped, `gate` and `windows` evaluate as before (spec 0327 R23 for `windows`), and every job runs as before.

**Scenario:** The verdict refuses a skip nothing justifies

Given a push to `main` on which `gate` is skipped while `push-dedupe` failed, or succeeded with `deduped` `false`, or reported an empty `run-id`
When `ci-result` evaluates its needs
Then it fails naming `gate`, and a skip of `windows` is refused on the same grounds.

**Scenario:** A caller other than `gate` and `windows` reads the dedupe output

Given a change that adds the dedupe operand to `ratchet`, or a second job that needs `push-dedupe`
When the wiring test runs
Then it fails naming the job.

**Scenario:** A draft pull request skips Windows

Given a draft pull request to `main` whose changed files include one under the `paths:` of `ratchet` and `lint-typescript`
When the `Build & Validate` run completes
Then `pr-scope` reports `tier` `draft`, the `windows` caller job is skipped and none of the `windows-*` jobs exists, `ratchet`, `lint-typescript`, the gate stage and the selected Linux jobs run and succeed, and `ci-result` succeeds.

**Scenario:** A ready pull request runs the ready set

Given a pull request to `main` that is not a draft and is not spec-only and changes a file under `scripts/`
When the run completes
Then `pr-scope` reports `tier` `ready`, the selected ready-set Windows jobs run, the five queue-only successors are skipped, the `windows` caller reports success and `ci-result` succeeds.

**Scenario:** A pull request to a base outside the list is full

Given a pull request, draft or not, whose base branch is not in `ci/queue-protected-bases.txt`
When `pr-scope` classifies it
Then `tier` is `full` and every Windows job runs.

**Scenario:** A failed scope job or an unknown tier runs everything

Given `pr-scope` fails, or exposes an empty or unexpected `tier`
When the `windows` condition and the successor conditions are evaluated
Then the Windows jobs, successors included, all run, and the failed `pr-scope` check stays visible.

**Scenario:** A spec-only pull request at ready still skips Windows

Given a non-draft pull request to `main` whose changed files are all under `specs/`
When the run completes
Then `tier` is `ready`, `spec-only` is `true`, the `windows` caller is skipped and `ci-result` succeeds.

**Scenario:** The queue run ignores spec-only

Given a `merge_group` run whose pull request changed only files under `specs/`
When the run starts
Then `tier` is `queue`, every capability runs unfiltered, Windows successors included, and no skip of `windows` is permitted by `ci-result`.

**Scenario:** A docs-only ready pull request runs no Windows job

Given a ready pull request to `main` that changes only `docs/merge-queue.md`
When the run completes
Then `windows` reports success with every Windows job skipped, `ratchet` and `lint-typescript` report skipped, and `ci-result` succeeds.

**Scenario:** A release pull request always runs the required contexts

Given a pull request to `release/x` that changes only a doc (tier `full`)
When the run completes
Then `ratchet`, `lint-typescript` and every Windows job run.

**Scenario:** The selection step of the scope job fails

Given the `npm ci` of `pr-scope` fails on a ready pull request
When the run completes
Then `pr-scope` succeeds with `selected` empty, and `ratchet`, `lint-typescript` and every ready-set Windows job run.

**Scenario:** A documentation-prose pull request starts five jobs

Given a draft or a ready pull request to `main` that changes only `docs/merge-queue.md`
When the run completes
Then exactly `pr-scope`, `gate / paths-plan`, `governance / checks`, `governance / changeset-coverage-test` and `ci-result` ran, the `docs-index` step of `checks` ran because its `paths:` name the file, `ratchet` and `lint-typescript` report skipped, and `ci-result` succeeds; a ready run that reuses the draft result (spec 0329 R38) starts only `pr-scope`, `gate / paths-plan`, the three delta jobs of spec 0329 R39 and `ci-result`.

**Scenario:** A change outside the docs index skips its step

Given a pull request that changes only `scripts/check-agents-size.ts`
When `governance / checks` runs
Then its nine members without `paths:` run, and the `docs-index` step is skipped by its runtime path gate.

**Scenario:** The queue still runs everything after a reused ready run

Given a pull request whose ready run reused the draft result
When it is enqueued
Then the `merge_group` run executes the full unfiltered set on the merge result (R34, R36) and `reuse` is empty there.

**Scenario:** The budget keeps the worst case

Given the change is implemented
When `ci-budget-check` projects the `ready` tier
Then its context carries an empty `reuse`, the full ready set is projected, and no `per_class_jobs`, `budget_seconds`, `critical_path_s` or `runner_minutes` value differs from `main`.

## Out of scope

- Reverting the unfiltered push to `main` and release branches of #2034 and #2035.
- The daily exhaustive run (`changeset-coverage.yml`), the `merge_group` concurrency, the other workflows that run on a push, and any GitLab equivalent of `push-dedupe` (R34).
- Per-tier job counts, runner-minute figures and budgets: `ci/ci-budget.yml` and `scripts/ci-budget-check.ts` (spec 0147); the `ci:ci-budget` task itself belongs to #2421.
- A separate cancel of a ready run when the pull request returns to draft: a `converted_to_draft` event starts a run in the concurrency group of the pull request, which cancels the in-flight run, so the draft run supersedes the ready run with no further mechanism (and `ready_for_review` supersedes a draft run likewise).
- Any change to the tiers, the queue list, the `release/**` tier `full`, the `merge_group` run or the push dedupe (R34 to R36): the queue still runs the full unfiltered set on the merge result.
- A new job, a new tier or a change of any `per_class_jobs` maximum, `budget_seconds`, `critical_path_s` or `runner_minutes` value (R41); amending spec 0147 for a delta projection (Open questions).
- Writing the amendment of ADR-0030 (the implementation pull request carries it) and the plan.

## Open questions

- Enforcement of "the queue-protected list is non-empty only together with `ci-result` required" (R35). A ruleset cannot be read by an offline test and no agent may touch a ruleset (spec 0287 R5). Proposal for the owner: an offline structural assertion (the `ci-result` job shape of spec 0327 R32, its `SKIP_RULES` row for a draft `windows` skip, and the list file) plus one recorded evidence line, the live ruleset reading `ci-result` required, checked read-only by the owner or the orchestrator at PLAN with `gh api repos/crewrig/crewrig/rulesets/16466901`. Limits: the offline assertion proves the check can be required, not that it is; the evidence line is a point-in-time reading and is not re-checked by CI, so a later removal of `ci-result` from the ruleset is not detected. Owner to confirm or choose another form.
- `ci-result` needs the caller jobs only, so it cannot see that a ready-set Windows job was skipped inside a green `windows` caller. Is the wiring test plus the first real ready run (R36) enough, or should a later ticket read the jobs of the run through the API?
- Owner decision (#2492): does the budget project the reused ready run? Option B now: keep the worst case only (R41 as written) and document the delta in `docs/ci-budget.md`. Option A as a follow-up once the proof gives reuse-path durations (the `main` duration samples never run the lookup, so an A row would rest on guesses): a fourth projection row `ready-reuse` in `ci-budget-check`, additive in the `--json` shape that issue #2426 reads. A needs spec 0147 (R1 three tiers, R40, R43) and the out-of-scope line of this spec amended first (MINOR amendments) and adds budget values (a critical path and a runner-minute figure for that row) that only the owner sets. The plan's measured figures: worst case 299 s and 15.13 runner-minutes, empty delta 68 s and 0.48 runner-minutes, proposed 330 s and 17 min. The PLAN recommends B now. Until decided, R41 holds and spec 0147 is not amended.
