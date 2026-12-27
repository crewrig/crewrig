---
id: "0147"
slug: ci-execution-speed
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 906
version: 4.2.0
---

# CI execution speed

## Intent

The CI pipeline for pull requests and pushes is held to an enforced per-tier time budget (a p90 critical-path objective and a runner-minute budget for each of the draft, ready and queue tiers of a pull request), and the `check-components` job is no longer a single sequential monolith. A contributor sees a fast, parallel, changeset-aware pipeline in which only the checks relevant to their change run, repeated runs of unchanged work are served from cache, and heavy or non-blocking jobs can be triggered on demand.

## Requirements

1. The CI pipeline SHALL be held to a time budget per tier of the pull-request
   lifecycle, in two measures: a p90 service-level objective (SLO) on the
   critical-path wall-clock time of a run, and a runner-minute budget for a run.
   The runner-minute budget is a typical-run budget, measured as the sum of the
   per-job median durations, not a worst-case bound.
   The tiers are `draft` (a pull request that is a draft), `ready` (a pull
   request that is not a draft) and `queue` (the merge-queue run on the exact
   merge result, which runs the full unfiltered set). As of adoption (ADR-0030
   decisions 9 and 10) the values are:

   - `draft`: p90 SLO 4 minutes (target 3 minutes); runner-minute budget 55 per run.
   - `ready`: p90 SLO 7 minutes (target 6 minutes); runner-minute budget 71 per run.
   - `queue`: p90 SLO 13 minutes (target 12 minutes); runner-minute budget 100 per run.
   - Per merged pull request: a runner-minute budget of 240, as a weekly mean; the weekly
     report of requirement 48 measures it.

   The numeric values live in `ci/ci-budget.yml` (requirement 40). This
   requirement states the rule and the initial values as of adoption; once the
   file exists it is the authority, and a later value changes only through
   requirement 41. Until tier detection lands (issue #2423, which makes the
   `draft` and `ready` tiers distinguishable), every pull request runs the queue
   set, so only the `queue` budget is meaningful: the `draft` and `ready` budgets
   are declared in the file and are checked, by requirement 43, once tier
   detection lands. The SLO applies to completed runs; the weekly report of requirement
   48 measures it and warns on a breach (owner decision, 2026-12-27); no alert is raised
   for a breach.
2. The `check-components` job SHALL be decomposed into multiple focused jobs, each responsible for a single concern.
3. Each focused job SHALL run independently and in parallel with the other focused jobs.
4. A focused job SHALL run only when the changeset touches a path that the job's checks exercise; a changeset that touches no such path SHALL NOT trigger the job.
5. A tracked file whose mapping to a focused job cannot be determined SHALL NOT reach a mergeable state: the path-ownership check (requirements 11 to 18) SHALL fail the change with an actionable message. The pipeline SHALL NOT answer an undetermined mapping by running every focused check on the pull request. The fail-safe moves from run time to authoring time.
6. Repeated runs of unchanged work SHALL be served from a cache whose key is derived from the content of the impacted files and the relevant environment variables.
   A job that groups several capabilities as steps (spec 0047 R1) SHALL hold at most one
   capability that declares a cache, so one job never restores two cache keys; a
   capability that declares a cache and cannot share a job with another stays in a job of
   its own.
7. A cache hit SHALL NOT skip a check whose inputs changed.
8. Heavy or non-blocking jobs SHALL be triggerable manually.
9. The pipeline SHALL preserve the symmetry contract enforced by `check-ci-parity` (spec 0049): the GitHub Actions pipeline and the generated GitLab pipeline SHALL agree.
10. The optimization SHALL NOT remove, rename or unschedule any check currently performed, except the pull-request-time full-suite branch of the fail-safe that requirements 11 to 18 replace (requirement 23). It SHALL NOT narrow the set of files a check examines. Running a check on a file that no `paths:` set declares it exercises is redundancy, not coverage; the only narrowings of such redundancy are the ones stated in the *Coverage argument (requirement 10)* (populations 3 and 4), bounded by requirements 19, 21 and 23 and, for population 4, by the unfiltered merge-queue run.
11. The pipeline SHALL include a **path-ownership check** that runs on every
    change, on both engines, with no `paths:` filter, so that it can never be
    skipped by the very mechanism it polices. It SHALL complete in seconds,
    so that it adds nothing material to the per-tier critical path of
    requirement 1.
12. The path-ownership check SHALL evaluate **every tracked file**, not the
    files of a diff. It SHALL NOT depend on a base ref, a merge-base or any
    CI-provided revision variable.
13. The path-ownership check SHALL read ownership from the `paths:` sets
    declared in `ci/ci-capabilities.yml` at check time and SHALL NOT embed a
    copy of them. Ownership SHALL be decided with the semantics of the engines'
    own path filters, because those decide whether a job runs: a single `*`
    does not cross `/`, and `**/` matches any number of directory levels,
    including none. The shell semantics of `scripts/ci-changeset-coverage.sh`
    (bash `[[ == ]]`, where a single `*` crosses `/` and `**/` requires a
    slash) SHALL NOT decide ownership, so that a file is never "owned" by a
    job the engine would not trigger, and never "unowned" when it would. No
    existing glob owns a file under the shell semantics that the engines would
    not match; four root-level files that `**/*.md` reaches at the engines
    (`AGENTS.org.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `DEVELOPMENT.md`) are
    owned here although the shell script reports them unowned.
14. Files that no check exercises SHALL be declared in a dedicated exemption
    list, `ci/path-ownership-exemptions.txt`, one entry per line in the form
    `<glob><TAB><reason>`; blank lines and lines starting with `#` are
    ignored. The list is a plain text file in the style of
    `ci/test-wiring-exemptions.txt` (spec 0076) and SHALL NOT extend the
    schema of `ci/ci-capabilities.yml`.
15. The path-ownership check SHALL **fail** when a tracked file is neither
    owned nor exempt. Its message SHALL list each such file and name the two
    permitted remedies: add the file to the `paths:` of the capability whose
    checks exercise it, or add a reasoned entry to the exemption list.
16. The path-ownership check SHALL **fail** on a hygiene violation of the
    exemption list: an entry with an empty reason, or an entry whose glob
    matches no tracked file (a stale entry). An entry whose every match is
    also owned is redundant; the check SHALL report it without failing.
17. An exemption SHALL be used only for a file that no check exercises, or
    that a capability with no `paths:` filter exercises on every change (the
    reason then names that capability). An exemption SHALL NOT be used to
    silence a file that a capability with a `paths:` filter exercises; the
    file belongs in that capability's `paths:` instead. Approval of exemption
    entries is the ordinary pull-request review of the diff that adds them.
18. When no tracked file is unowned and the exemption list is clean, the
    path-ownership check SHALL exit zero and print the number of files
    evaluated, owned and exempt.
19. The change that introduces the path-ownership check SHALL make it pass on
    its own tree **with no baseline file and no ratchet**: every file that is
    unowned today (109 files on `main` at `1e6d886` once non-gated
    `paths:` on pull-request triggers count as ownership; see the measurement below) SHALL receive an
    owner or a reasoned exemption in that same change. Where a file is
    assigned to an owner, the owner SHALL be a capability whose checks
    actually exercise the file, not a nominal one.
20. The path-ownership check SHALL be declared as a capability in
    `ci/ci-capabilities.yml` and SHALL run identically on GitHub Actions and
    on the generated GitLab pipeline, preserving the symmetry contract of
    requirement 9.
21. `scripts/ci-changeset-coverage.sh` SHALL be retained, repurposed as
    an **exhaustive run**: it SHALL execute the commands of every
    changeset-gated capability regardless of what changed, and SHALL compute
    no diff and resolve no base ref. The run SHALL be declared with the neutral
    trigger kinds `scheduled` (daily, on the default branch `main`) and
    `manual` (requirement 8, for any branch including `release/**`), on both
    engines. It SHALL NOT run on the critical path of a pull request. The job
    that performs the exhaustive run SHALL have every tool and every dependency
    install those commands need (requirements 25 to 27 and 33 to 34), on both
    engines; a command that cannot start because its tool or dependency is
    missing is a failure of the run, not a skipped command.
22. A failure of the exhaustive run SHALL be visible as a failed
    pipeline on the ref it ran against; it SHALL NOT be reported only in a log.
    The repository-side definition of a schedule that the engines keep outside
    the pipeline file (for example a GitLab pipeline schedule) is an
    operational prerequisite of requirement 21 and SHALL be named in the plan.
23. No check performed on a pull request before this amendment SHALL be
    removed, renamed or made unreachable, with **one enumerated exception**: the
    pull-request-time full-suite branch of `changeset-coverage` (the
    fail-safe of the parent's requirement 5), which requirements 11 to 18
    replace. The regression test of the repurposed script
    (`scripts/tests/ci-changeset-coverage.test.ts`) SHALL stay on the pull
    request path. Every other check SHALL keep at least one trigger that runs
    it before merge (a `paths:` filter it is already gated by, or no filter at
    all). Every changeset-gated command SHALL be executed by the exhaustive run
    of requirement 21; a capability that is path-filtered but not gated
    keeps its present triggers and is not re-run by that run.
24. The exemption list is a core-layer path under `ci/`
    (`docs/layers.md`, strict sync). The implementation SHALL register it in
    `docs/layers.md` and `.crewrig/core-paths.txt` in the same change, and
    SHALL give an adopting organization an overlay exemption file under the
    carved-out `ci/org/` subtree, `ci/org/path-ownership-exemptions.txt`,
    read in addition to the core list with the same format and hygiene rules
    (requirements 14 to 17). The overlay file being absent SHALL NOT be an error.
25. The capability `changeset-coverage` SHALL declare in its `requires.tools` every
    tool of the gated union. The declaration is the contract: the job that runs the commands
    of every changeset-gated capability needs what every one of them needs (extends
    requirement 21).
26. The exhaustive run SHALL provision each tool of the gated union on **both
    engines**, so that no gated command runs against a missing tool:

    - On GitHub Actions, `.github/workflows/changeset-coverage.yml` SHALL gain an install
      step for each tool that `ubuntu-latest` does not provide. Today that is `task`, with the
      command already used by the `lint-specs` job of `build.yml`, and `tesseract`, with the
      command already used by the figure-labels job of `build.yml`. `yq` keeps its existing
      step. `jq` is preinstalled on `ubuntu-latest` and needs no step.
    - On GitLab CI, `.gitlab-ci.yml` SHALL be **regenerated** with
      `node scripts/build-ci.ts`, which installs each declared tool from the recipes of
      `scripts/lib/build-ci/tools.ts`. It SHALL NOT be edited by hand.
    - The two engines SHALL keep agreeing as required by requirement 9 of the parent
      (`check-ci-parity`).

27. A tool of the gated union SHALL NOT be satisfied by a silent skip. When an
    install step of requirement 26 fails, the exhaustive run SHALL fail at that step; the
    run SHALL NOT continue against the missing tool and report a pass because the check
    skipped itself. This amendment does not change `scripts/check-figure-labels.ts`; it removes
    the condition (tesseract absent) that triggers its skip in the exhaustive run.
28. A **coverage-tools guard** SHALL run on every pull request targeting `main` or
    `release/**` and every push to `main` and `release/**`, with **no `paths:` filter**, so
    that it cannot be skipped by the mechanism it polices (the reasoning of requirement 11). It SHALL fail when the gated union contains a tool that is absent from the
    `requires.tools` of `changeset-coverage` (requirement 25). It SHALL also fail when a changeset-gated capability's `requires.install` ranks above the performed install of `changeset-coverage` (requirements 33, 35 and 36). A tool that a runtime declared
    by `changeset-coverage` already provides is satisfied without a `requires.tools` entry:
    `python3` is provided by a `python@*` runtime, the analogous exemption `check-ci-parity` applies
    to the GitHub install step. A gated **command** that invokes `yq`, `jq`, `task` or
    `markdownlint` is covered transitively: validity rule 6 of `check-ci-parity` requires its
    own capability to declare the tool, and this requirement then requires `changeset-coverage`
    to declare it. A tool outside that probe list (for example `tesseract`) is covered only
    through the `requires.tools` of the capability that uses it, which is the contract of the
    reference. The guard
    SHALL NOT define a second, different notion of "invokes a tool".
29. The guard SHALL read `ci/ci-capabilities.yml` **at check time** and SHALL NOT
    embed a copy of the gated union, of the capability list, or of any command or tool list.
30. Each finding line of the guard SHALL name **the capability** and **the missing
    tool**, in the form
    `ci-changeset-coverage-tools: <capability-id> needs <tool> but changeset-coverage does not require it`
    (`<capability-id>` is the gated capability that declares the tool). The guard SHALL exit
    non-zero when it prints at least one finding, and SHALL exit zero and print the number of
    gated capabilities and tools evaluated when it prints none.
31. The guard SHALL be a new test file,
    `scripts/tests/ci-changeset-coverage-tools.test.ts`, run by the existing capability
    `changeset-coverage-test`. That capability already runs on every pull request to `main` or
    `release/**` and every push, is never path-filtered and is not changeset-gated
    (requirement 23), so **no new job and no new capability** is introduced, on
    either engine. The command is added to the `command` list of the capability in
    `ci/ci-capabilities.yml`, to the matching hand-written job `changeset-coverage-test` of
    `.github/workflows/build.yml` (one step per declared command, so that `check-ci-parity`
    keeps the engines in agreement, requirement 9 of the parent), and `.gitlab-ci.yml` SHALL be
    regenerated, not edited. The test SHALL include a fixture-driven case per scenario below,
    each built from a temporary copy of a reference document, never by mutating the real
    `ci/ci-capabilities.yml`.
32. The merge of the implementation pull request SHALL be preceded by a green
    `workflow_dispatch` run of the **Exhaustive Run** workflow on the implementation branch,
    linked in the pull request body. If that run reveals any failure other than the missing
    tools of requirements 25 and 26 (a pre-existing red check that the run had been masking),
    the implementer SHALL report it on the logbook issue and to the maintainers **before**
    widening the scope of the change to fix it. This amendment does not authorize fixes to
    unrelated checks.
33. The performed install of `changeset-coverage` SHALL rank at least as high as the gated
    install, because the job that runs every changeset-gated command needs every dependency those
    commands need (requirement 25 applied to installs). With the reference as it is today, it
    SHALL therefore be a full install (`ci` rank). When every gated capability declares
    `omit-dev`, `none` or no key, a lower performed install is permitted; this amendment does not
    require lowering it.
34. `changeset-coverage` SHALL express its full install as a `command:` entry, the way the
    reference format prescribes for a capability not migrated to `task ci:<id>`. It SHALL NOT gain
    a `requires.install` key. On `check-ci-parity`'s GitHub arm, an install step that matches no
    `command:` entry fails a hand-written job as a divergent business step (R3 of that check), and
    the `requires.install` key is defined for migrated capabilities only. Concretely:

    - In `ci/ci-capabilities.yml`, the first `command:` entry of `changeset-coverage` SHALL be
      `npm ci`, replacing `npm ci --omit=dev --workspaces=false`. The other entries stay as they
      are. This is the line the `ci-job` action and the GitLab generator emit for `install: ci`.
    - In `.github/workflows/changeset-coverage.yml`, the matching step of the
      `changeset-coverage` job SHALL run `npm ci`, and its name SHALL no longer say "production".
    - On GitLab CI, `.gitlab-ci.yml` SHALL be **regenerated** with `node scripts/build-ci.ts` and
      SHALL NOT be edited by hand.
    - The two engines SHALL keep agreeing as required by requirement 9 of the parent
      (`check-ci-parity`).

35. The coverage-tools guard of requirement 28 SHALL also fail when a changeset-gated
    capability's `requires.install` ranks higher than the performed install of
    `changeset-coverage`. It SHALL read both from `ci/ci-capabilities.yml` at check time
    (requirement 29) and SHALL embed no list of capabilities or install values taken from the
    reference. It SHALL recognise a provisioning line in `changeset-coverage`'s `command:` through
    the same value-to-line mapping that the GitLab generator uses (`installLines`), not through a
    second, hand-kept list of lines. A changeset-gated capability that omits `requires.install`
    ranks as `none` and never yields an install finding. A provisioning line inside a gated
    capability's own `command:` is run by the exhaustive run itself and SHALL NOT be counted as a
    requirement on `changeset-coverage`.
36. Each install finding line of the guard SHALL name **the capability**, **its
    `requires.install` value** and **the performed install**, in the form
    `ci-changeset-coverage-tools: <capability-id> needs requires.install <value> but changeset-coverage installs only <performed>`.
    `<performed>` is the `requires.install` value matching the performed install's provisioning
    line, or `none` when `changeset-coverage` performs no install. A `requires.install` value
    outside `ci`, `install`, `omit-dev` and `none` SHALL rank above every known value, so it always
    yields a finding of this form and the guard fails closed. Install findings follow tool findings
    and appear in reference order, one per capability. The exit-code contract of requirement 30 is
    unchanged: the guard exits non-zero when it prints at least one finding of either kind, and
    exits zero otherwise.
37. The install half of the guard SHALL be tested in the existing
    `scripts/tests/ci-changeset-coverage-tools.test.ts`, run by the existing capability
    `changeset-coverage-test`. **No new test file, job or capability** SHALL be introduced, on
    either engine. Each case SHALL build a temporary copy of a reference document and SHALL NOT
    mutate the real `ci/ci-capabilities.yml`. The test SHALL include one case per install scenario
    below, and at least these:

    - the real reference, after requirement 34, yields no install finding;
    - changing `changeset-coverage`'s first `command:` entry back to
      `npm ci --omit=dev --workspaces=false` yields exactly four install findings, in reference
      order, naming `path-ownership-selftest`, `host-safety-selftest`,
      `lint-typescript-selftest` (each `ci`) and `lint-specs-selftest` (`install`), each with
      `omit-dev` as the performed install;
    - appending `npm ci --omit=dev --workspaces=false` after `changeset-coverage`'s `npm ci` entry
      yields the same four findings, because the last provisioning line is the performed install;
    - removing every provisioning line from `changeset-coverage` names the same four capabilities
      with `none` as the performed install;
    - a gated capability with `install` is satisfied by a performed `ci`, and one with `ci` by a
      performed `install`, so the two values rank equal;
    - a gated capability whose `requires.install` key is removed yields no install finding, even
      when `changeset-coverage` performs no install;
    - when `changeset-coverage`'s `command:` holds no provisioning line, its own
      `requires.install` key is the performed install, so the guard keeps working after a future
      migration of that capability;
    - an unknown `requires.install` value on a gated capability yields a finding;
    - two different documents given to the guard yield different install results, which proves it
      reads the document it is given.

38. The merge of the implementation pull request SHALL be preceded by a green
    `workflow_dispatch` run of the **Exhaustive Run** workflow on the implementation branch,
    linked in the pull request body. If that run reveals a failure other than the missing
    dependencies of the four capabilities above, the implementer SHALL report it on the logbook
    issue #1825, and to the maintainers, **before** widening the change to fix it. This amendment does
    not authorize fixes to unrelated checks (the rule of requirement 32).
39. The repository SHALL record the measured duration of every CI job in
    `ci/ci-durations.json`. For each job id the file SHALL hold the p50 and the p90
    green duration in seconds, the sample size `n`, the ids of the runs the sample
    is drawn from and `measured_at`. A duration is `started_at` to `completed_at`
    of a green run of `build.yml` (the method of spec 0264 R15, with the p90 and
    the p50 in place of the maximum; spec 0264's W stays the basis of the
    timeouts). The sample of a job SHALL be its last 20 runs, among the runs of
    `build.yml` on `main` with event `push`, `merge_group` or `workflow_dispatch`
    only, in which the job ran with conclusion `success`. Runs of event
    `pull_request` SHALL NOT be sampled, because their path-filtered members bias
    the durations short. The p90 and the p50 SHALL be taken by nearest rank: the
    value of rank `ceil(q * n)` in ascending order, with `q` 0.9 and 0.5. When a
    job has fewer than 20 such runs, `n` records the count. A run whose jobs
    cannot be read (HTTP 5xx after retries) SHALL be reported and SHALL NOT be
    silently filled. The sampling, at seeding and at refresh, SHALL be bounded:
    it walks back through at most 60 qualifying runs of `build.yml`, newest first,
    to find up to 20 samples per job. A job that gets no sample inside that bound
    SHALL NOT be written as measured; it keeps its previous or provisional entry.
    A refresh SHALL drop a non-provisional entry whose job id is in no projected
    tier (a removed or renamed job); a provisional entry is kept until the job has
    real history. The first version of the file SHALL be seeded this way.
    A job that is new and has no run history SHALL declare a provisional value
    in the file, marked as provisional. A job without a value in the file SHALL
    fail the budget check of requirement 43.
40. The repository SHALL declare the time budget in `ci/ci-budget.yml`. For each
    tier (`draft`, `ready`, `queue`) it SHALL hold `critical_path_s` and
    `runner_minutes`; it SHALL also hold `per_merged_pr_runner_minutes` and the p90
    SLOs of requirement 1. Each value SHALL carry a one-line `reason` and the
    number of the issue that set it. The initial `runner_minutes` and
    `per_merged_pr_runner_minutes` are the values of requirement 1; the
    initial `critical_path_s` of `queue` is the seeded projection of requirement
    43, rounded up to the next 30 seconds
    (930 seconds on the seed of 2026-12-18, which already holds the `ci-result` aggregate and the rebalanced Windows lanes; the exact figure is set at seeding in the file). A
    `critical_path_s` above the p90 SLO of its tier SHALL carry a `reason` that
    says so plainly and names who or what lowers it. The initial
    `critical_path_s` of `draft` and `ready` is their SLO at adoption in seconds
    (240 and 420) until tier detection makes them checkable. The SLO values of
    requirement 1 stay unchanged.
41. A budget SHALL be raised only by a reviewed edit of `ci/ci-budget.yml` in the
    same pull request that raises the cost, with the `reason` of the new value.
    No label, bot or override flag SHALL raise a budget. The pr-reviewer guidance
    SHALL state that an edit of `ci/ci-budget.yml` that raises a budget with no
    stated reason is a blocking finding of class `arch`. A lowered budget needs
    no such reason beyond the one-line `reason` that every value carries.
42. A **budget check**, `scripts/ci-budget-check.ts`, run as the task
    `ci:ci-budget`, SHALL run on every change as a member of the job
    `governance / checks` (spec 0287 R37; issue #2476, owner decision O8 of
    #2466), with no `paths:` filter and with the runtime path gate off (so that
    it cannot be skipped by the mechanism that polices path-filtered work, the
    reasoning of requirement 11), on both engines: GitHub Actions and the
    generated GitLab pipeline, where its stage is `governance`. It SHALL be
    declared as a capability, preserving the symmetry contract of requirement 9.
    It runs whenever the `governance` caller runs (spec 0287 R34): on every
    pull request, every `merge_group` run and every push that spec 0287 R34
    does not deduplicate (a deduplicated push skips it with the stage, because
    the queue run of the same tree ran it). A run cancelled by a failing
    `ratchet`, `lint-typescript` or other check cancels it too, so a budget
    breach in that run is reported only once the cancelling failure is fixed;
    this is accepted, because a cancelled run cannot merge.
43. The budget check SHALL project the critical path of each tier from the
    committed `needs` graph (the caller jobs, the lanes of the reusable
    workflows they call and the stage boundary) and the durations of
    requirement 39, by the model "p50 chain plus the root sum of squares of the
    spreads". For each job that runs under the tier context it SHALL take a fixed
    start offset `o` of 19 seconds, the median `mu` (the p50 of the job) and the
    spread `s` (the p90 minus the p50 of the job, floored at 0 so that a p90 below the
    p50 counts as 0; a provisional entry is used the same way). A job that runs
    but has no entry in `ci/ci-durations.json` SHALL contribute the offset of 19
    seconds with a p50 and a spread of 0. A chain is a sequence of jobs along `needs` edges, with the skip
    semantics of the graph (a skipped job passes its start through, a caller job
    adds nothing and finishes when its last called job does, a called job also
    waits for the needs of its caller, an `if:` is evaluated under the tier
    context and every Linux group is selected). The figure of a chain is the sum
    over its jobs of `o + mu`, plus the square root of the sum over its jobs of
    `s` squared. For each job the projection SHALL keep every chain that reaches
    it and is not dominated, a chain being dominated when another chain reaching
    the job has a sum of `o + mu` and a sum of `s` squared that are both at least
    as large (two chains with the same two sums are kept once); the figure grows
    with both sums, so a dominated chain stays dominated after any extension. The projected critical path of a tier is the
    largest chain figure over all its jobs, rounded up to a whole second, so it is
    the largest figure over all chains of the graph and the order of `needs` does
    not matter. The figure SHALL NOT grow linearly with the number of
    jobs on a chain of equal real run time, and it SHALL NOT rise when a layout
    shortens the real path with the p50 and the p90 of every job held fixed.
    When the p50 equals the p90 for every job the figure SHALL equal the sum of
    the p90 durations plus 19 seconds a job.
    The budget check SHALL sum, for each tier, the p50 durations of
    the jobs the tier runs into a runner-minute figure, and it SHALL fail, naming the tier and the measure,
    when a projected critical path exceeds `critical_path_s` or a projected sum
    exceeds `runner_minutes`. It SHALL read `ci/ci-budget.yml` and
    `ci/ci-durations.json` at check time and SHALL embed no copy of a value.
    Projected runner-minutes are the sum of recorded p50 durations, a typical-run
    figure comparable with the runner-minutes of one measured run; they are a
    projection, not a measurement. The command line, the summary table, the
    `--json` shape and the exit codes of the budget check SHALL NOT change with
    the model, and the lane bounds of spec 0287 R42 and R43, which read the p90
    of each job, are not affected.
    A tier that the pipeline cannot yet distinguish (requirement 1) SHALL NOT
    be checked, and the check SHALL say that it skipped it and why.
44. The budget check SHALL print, in the job summary, the projected critical path
    and runner-minutes of each tier and their delta against the merge-base. When
    no merge-base is available, it SHALL print the projections with the delta
    marked not available and SHALL NOT fail for that reason. It SHALL warn, and
    SHALL NOT fail, when `measured_at` of a job it uses is older than 30 days.
45. The budget check SHALL itself stay cheap: it SHALL complete in under 10
    seconds on its job, excluding the install of its dependencies, so that it adds
    nothing material to the run time of `governance / checks`, the job that hosts
    it (requirement 42).
46. A scheduled job, run weekly, SHALL refresh `ci/ci-durations.json` by opening a
    pull request in either of two cases:
    - a job has drifted: its p90 moved from the recorded value by more than 15 %
      and by more than 30 seconds (both thresholds exceeded); the p90 drives this
      rule;
    - the oldest `measured_at` among the entries that the refresh can re-measure
      is more than 23 days old, so that the 30 day warning of requirement 44
      never fires on a stable job. Those are the non-provisional entries
      (requirement 39) of jobs that the refresh sampled; a provisional entry, or an
      entry that keeps its previous value because its job had no sample inside the
      bound of requirement 39, SHALL NOT, on its own, trigger or keep reopening
      the refresh pull request.

    When a refresh is triggered, in either case, the refresh pull request SHALL
    re-measure every job of the file (p50, p90, `n`, run ids and `measured_at`),
    not only the drifted ones. When neither case holds, the job SHALL open no pull
    request; when a refresh pull request is already open, it SHALL update that one
    instead of opening another. The refresh pull request is reviewed like any other
    change; the budget check of requirement 43 runs on it, so a refresh that pushes
    a tier over budget fails there and is resolved by requirement 41. When the
    refresh pull request cannot be opened or updated (for example because the forge
    refuses a pull request created with the workflow token), the scheduled run
    SHALL fail, after printing the branch and the compare URL, so that the
    scheduled-failure alert reports it; it SHALL NOT end green with the refresh
    silently undelivered. The weekly refresh is monitored by that scheduled-failure
    alert, the same alert the exhaustive run uses (spec 0284).
47. `ci/ci-budget.yml` SHALL hold a `per_class_jobs:` list that bounds the number
    of jobs a one-file change starts, and the budget check of requirement 42 SHALL
    enforce it.
    - Each entry SHALL have `class`, `reference` (one tracked repository file that
      stands for the class), `draft` and `ready` (the maximum number of jobs a pull
      request that changes only that file starts, under the draft and under the
      ready tier), `reason` (one line) and `issue` (a number). Raising a maximum
      SHALL follow requirement 41 (a reviewed edit of `ci/ci-budget.yml` in the same
      pull request, with its `reason`; ADR-0030 decision 11); lowering a maximum
      needs no review beyond the `reason`.
    - For each entry the budget check SHALL build a synthetic `pull_request`
      changeset holding only the reference file, run the real path selection (the
      paths-plan decision of specs 0283 and 0287, `planAll`) and count the jobs that
      would start under the draft and under the ready tier, with the same `needs`
      and `if:` model as requirement 43 (ready is draft plus the Windows lane heads
      that tier selects). The count SHALL include the orchestration jobs (`pr-scope`,
      `gate / paths-plan`, `ci-result`) and every job that is not skipped. The
      duration of a job plays no part in the count.
    - The budget check SHALL fail, naming the class, the count and the maximum,
      when a count exceeds its maximum, and SHALL fail when a reference file is not
      tracked by git. A count equal to its maximum SHALL pass. A count below its
      maximum SHALL pass with a warning that names the class and the count the
      maximum can be lowered to, so that headroom left by a slice that lowered the
      real count is not mistaken for a ceiling; the warning never fails the check.
    - The budget check SHALL print, in the job summary of requirement 44, each
      class's count beside its maximum, and SHALL still complete within the time
      bound of requirement 45.
    - On the tree of issue #2476 (slice 3 of #2466), the change SHALL record in
      each entry the count it measures there, at draft and at ready, and no
      entry SHALL rise above the value it held before. The class `docs-prose`
      SHALL count exactly 5 at both tiers (`pr-scope`, `gate / paths-plan`,
      `governance / checks`, `governance / changeset-coverage-test` and
      `ci-result`; spec 0287 R37). The owner maxima of decision O1 of #2466 are
      upper bounds: a class whose measured count is at or below its O1 maximum
      records that measured count, so it is never above O1, and a class still
      above it records its measured count until a later slice lowers it. The
      gap of each class still above its O1 maximum is addressed by issue #2477
      (next item).
    - On the tree of issue #2477 (slice 1b of #2466), the change SHALL record in
      each entry the count it measures there, at draft and at ready (the replayed
      value), and no entry SHALL rise above the value it held before. These
      replayed values replace the hand-set targets of the PLAN of #2466 (its
      appendix A1, `target.ts`). A class still above its O1 maximum records its
      measured count, with a `reason` that names what keeps it above. The
      reference of the class `workflow` becomes `.github/workflows/build.yml` and
      the reference of the class `taskfile` becomes `taskfiles/ci/modules.yml`.
      A change of reference SHALL record, in the same pull request, the count the
      new reference measures, with a `reason` that states the change of
      reference. When that count exceeds the maximum the class held, the change
      is a raise under the first item of this requirement (requirement 41) and
      needs the owner's decision before it merges.
    - On the tree of issue #2487 (the Linux and Windows pair verdicts of spec 0325 R16), the change SHALL record
      in each entry the count it measures there, at draft and at ready, and no existing maximum
      SHALL rise. The maxima of the classes `ci-capabilities`, `rules`, `skill-prose`,
      `agent-prose`, `skill-script`, `template`, `config` and `model-mapping` are lowered to the
      replayed counts. The classes still above their O1 maximum are not closed by grouping, which
      #2487 declined (its decision D1, option c); the remaining gap is settled by the owner decision
      of 2026-12-21 on #2466, recorded in the next item. Where the reference of a class undercounts its worst file, the
      change SHALL add one entry per such file, with a unique class name, a one-file `reference`, a
      `reason` that names the file, and maxima bounded at its replayed count: `taskfile-ci`,
      `ci-capabilities-extensions-other`, `workflow-governance-former-gate`, `agents-md-org`,
      `adr-0018`, `docs-prose-cli-matrix`, `config-plist-chroma`, `config-plist-mcp` and
      `template-crewrig`.
    - On the tree of the close-out of #2466 (owner decision of 2026-12-21), the change SHALL record in
      each entry the count it measures there, at draft and at ready, and no existing maximum SHALL
      rise. The classes `lockfile`, `shared-lib`, `script-entry`, `test`, `taskfile`, `rules`,
      `skill-script`, `skill-prose`, `agent-prose`, `extension`, `ci-capabilities`, `workflow`,
      `model-mapping`, `config`, `template` and `built-output` keep their measured counts as their end
      values, replacing the O1 maxima that assumed a grouping lever #2487 declined; tier placement of
      `golden-regen-*`, `setup-oracle` and the artifact-reading suites is not a lever (it breaks the
      draft/ready reuse of spec 0287 R38, and spec 0287 R43 rejected the queue-only placement), and
      selection by import closure has no authority on any tier (spec 0325 R17). The `reason` of each of
      these entries SHALL state the accepted end value, its holders and that owner decision, and no
      `reason` SHALL name a lever that no open issue owns. The classes `readme`, `agents-md` and `spec`
      are lowered to 5, 6 and 6 at both tiers, and the entry `agents-md-org` to 5 and 5, equal to their O1
      maxima, where the trigger that held the gap read no file of the class; a trigger whose read is real
      stays.

48. The weekly job of requirement 46 SHALL report in its job summary the measured
    SLOs of the `build.yml` runs created in the 7 days before it, whatever the
    result of the refresh.
    - The rows are `draft`, `ready` (full set), `ready` (draft result reused) and
      `queue`. A `merge_group` run is `queue`. A `pull_request` run is `draft` when
      its draft-evidence step ran and `ready` when its reuse lookup ran. A ready run
      is reused when the `ci-draft-reused` step of its `pr-scope` job succeeded. For
      a run whose `pr-scope` job has no such step, it is reused when its gate
      succeeded and its four Linux stage callers (`modules`, `governance`,
      `extensions`, `integration`) were all skipped. A `pull_request` run whose tier
      cannot be read SHALL be counted apart. A run of any other event counts only in
      the runner-minutes.
    - Each run SHALL take the class of `scripts/ci-run-outcomes.ts`: a run cancelled
      by `cancel-on-failure` is failed, and a superseded run is left out, including
      one whose only failed job is `ci-result`.
    - Each row SHALL give the number of completed runs (passed and failed), the
      number failed, the nearest-rank p50 and p90 of their wall time
      (`run_started_at` to `updated_at`) and the p90 SLO of `ci/ci-budget.yml` (both
      `ready` rows use the `ready` SLO). A row with no run SHALL say "no run" and
      SHALL give no duration.
    - The summary SHALL give the runner-minutes of every `build.yml` run it reads,
      whatever its event and outcome, divided by the pull requests merged in the
      same span, against `per_merged_pr_runner_minutes`. Only the latest attempt of
      a re-run is counted. With no merged pull request the summary SHALL say so and
      SHALL give no mean.
    - A p90 above its SLO, or a mean above that budget, SHALL print a `::warning::`
      and SHALL NOT fail the job. A read that still fails after its retries SHALL
      fail the job, and any figure the report prints then SHALL be marked
      incomplete.
    - The report SHALL read at most 500 runs, and the summary SHALL state the span
      it covers. When the window holds more runs, the report SHALL read the newest
      500, count the merged pull requests over the span they cover and say so in a
      line of the summary, without a warning.

### Rationale: per-class job-count guard (requirement 47)

The draft-tier run of pull request #2465, which changed only documentation,
started 43 jobs: a planner change had silently copied `docs/**` into 17 capability
triggers and nothing noticed. The guard counts the jobs a one-file change of each
file class starts, so that such a widening fails in CI instead of costing runs
quietly. The maxima only go down as the follow-up slices (#2473, #2475, #2476)
land. As with requirement 40, `ci/ci-budget.yml` is the authority for the values;
the spec states the rule. The owner's end values are recorded in issue #2466, not
here. The close-out of #2466 (owner decision of 2026-12-21) accepts the measured counts of the
code and artifact classes as their end values, because the lever that the O1 maxima assumed,
grouping, was declined in #2487 and the other two candidates are closed (spec 0287 R38 and R43,
spec 0325 R17).

The references of the classes `workflow` and `taskfile` were chosen before the
split of the gate stage by issue #2476. Since that split,
`.github/workflows/_ci-gate.yml` hosts only `paths-plan` and
`taskfiles/ci/gate.yml` hosts only three tasks, so a change to either no longer
stands for a change to its class. Issue #2477 moves each reference to the
most-changed file of its class on `main` since 2026-10-01:
`.github/workflows/build.yml`, changed by 143 of the 191 commits that touch a
workflow file, and `taskfiles/ci/modules.yml`, changed by 71 commits. A count
taken on the new reference measures a different file from the old one, which is
why the new count is recorded as it is and not held to the old maximum.

### Rationale: critical-path model (requirement 43)

The earlier model summed the p90 of every job along the longest chain, plus 19
seconds a job. The p90 of a sum of independent durations is below the sum of
their p90s, and the figure grew linearly with the number of jobs on the chain
for the same real run time. The back-test of issue #2444
(https://github.com/crewrig/crewrig/issues/2444#issuecomment-7909566019, 147
runs of `build.yml` on `main`) measured the mean pairwise correlation of job
durations within a run at -0.00, -0.00 and -0.01 over 496, 528 and 528 pairs, so
independence holds on this data. The chosen model adds the p50 parts and adds
the spreads in quadrature, which is the p90 offset of a sum of independent
durations, with no fitted constant and no change to `ci/ci-durations.json`.

Alternatives considered:

- **p50 sum plus a constant margin.** The constant is not identifiable: about
  100 seconds on the current layout against about 185 seconds on the layout
  before #2435. Rejected.
- **Measured p90 of the per-run path wall-clock.** It is a measurement, not a
  projection of the committed graph, so a pull request that adds a job would not
  move it before the next weekly refresh; it carries slot contention; and the
  draft and ready worst-case sets are never observed on a real run. Not adopted
  as the budget model. Requirement 48 reports the measured p90 per tier each
  week (owner decision of 2026-12-27), and no budget check reads it.
- **Monte Carlo or bootstrap.** Best calibrated (a mean gap of 2.5 % to the
  replay p90, against 4.0 % for the old model and 4.9 % for the chosen one), but
  the file holds p50, p90, `n` and run ids, not samples, so it needs a schema
  change (requirement 39, the refresh, the parser, the fixtures). Kept as the
  upgrade path if lane-level modelling is ever needed.

Back-test, on cells B0 (before #2435), B1 (after #2435), B2 (the `push-dedupe`
layout) and C (the current layout): the replay p90 of the critical path was 799,
975, 871 and 726 seconds (queue), against 762, 992, 806 and 736 for the old model
and 742, 963, 763 and 707 for the chosen one. None of the models is separable
from the others at these sample sizes; the structural property (no linear growth
with the chain) is the reason for the change. On the committed file of the
back-test, the queue figure moves from 785 to 745 seconds, and draft and ready
from 539 to 506. Runner-minutes and the lane bounds do not move.

Known blind spots, not normative. The model does not see that a stage ends when
the slowest of its parallel lanes ends: on the Windows stage of the current
layout the p90 is 700 seconds against 667 for its slowest lane (33 seconds, 5 %).
It assumes independent durations and a normal sum. Both are inside the 30 second
granularity of the budget values and the 50 to 100 second noise of the window;
no measured check covers them today. The weekly durations refresh
(requirement 46) keeps the inputs of the model current; nothing compares a
projection with measured runs, and the weekly per-tier alert that would have
done so was decided against by the owner on 2026-12-21.

The join is exact over the Pareto set of chains (those not dominated on the sum
of `o + mu` and the sum of `s` squared), and that set is small on the committed
graph.

### Rationale: path ownership (requirements 5, 10 and 11 to 24)

#### Why this amendment exists

Before this amendment, requirement 5 turned any changed file that fell outside
every changeset-gated `paths:` set into a full serial run of every
changeset-gated check (about 40 minutes). Measured on `main` at `1e6d886`
with the matching logic of `scripts/ci-changeset-coverage.sh` (the union of
the `paths:` of the `changeset-gated: true` capabilities, applied with bash
`[[ == ]]` glob semantics to the 1,496 tracked files), **191 files are
unmapped**, among them `package.json`, `package-lock.json`, `tsconfig.json`,
`renovate.json`, 50 top-level `scripts/*` files, 10 `hooks/*` files and 16
`.github/workflows/*` files. The TypeScript migration kept adding files in
those places, so the fail-safe fired on nearly every implementation pull
request and dominated the pipeline's critical path.

The fail-safe answered a question that is static: "does every file have a
declared owner?". It answered it at run time, per pull request, by paying for
the whole suite. This amendment answers it at authoring time, in seconds, and
makes the answer reviewable.

#### Vocabulary

- **Owner.** A capability of `ci/ci-capabilities.yml` with a `pull-request`
  trigger entry that declares a `paths:` set, because ownership means "a check
  runs on the pull request when this file changes". A file is *owned* when it
  matches at least one glob of at least one such set, whether or not the
  capability carries `changeset-gated: true`. A `paths:` set on a `push`-only
  trigger (for example a capability that deploys after merge, as `pages-deploy`
  did on `communication/**` until issue #2321 removed it) confers no ownership. A capability with no `paths:` filter runs on
  every change and declares ownership of nothing.
- **Exemption.** An entry of the exemption list (requirement 14) that declares
  a tracked file as deliberately having no owner.
- **Tracked file.** A path returned by `git ls-files` on the checked-out tree.

#### Measurement (current `main`)

Method: for each tracked file at `1e6d886` (1,496 files), test the glob sets
of `ci/ci-capabilities.yml`, under the shell glob semantics for the first row
(the present script) and the engine glob semantics for the other two
(requirement 13).

| Ownership definition | Unowned files |
|---|---|
| Union of `paths:` of `changeset-gated` capabilities only, shell glob semantics (the present fail-safe) | 191 |
| Same union, engine glob semantics (requirement 13) | 187 |
| Union of `paths:` of every capability with a `pull-request` trigger that declares them, engine glob semantics (this amendment) | 109 |

The 109 are not 109 decisions. 52 are generated copies of the skill trees
(`.agents/`, `.claude/`, `.gemini/`, `.github/` `skills/**`), 10 sit at the
repository root, 14 are `.github/workflows/*`, 13 are `config/*`, 7 are
`docker/e2e/*`, 5 are `ci/*` and 8 are miscellaneous. They collapse into
about fifteen globs. 78 of the 187 files are already owned by a non-gated
capability (for example `scripts/**` and `hooks/**` by `grep-anti-patterns`,
and `package.json` by the usage and release capabilities), which is why the
two figures differ. The release branch `release/1231-ts-migration` carried
194 files on 2026-09-30; the figure moves with every merge, so the
implementation SHALL re-measure rather than reuse a number from this spec.

#### Coverage argument (requirement 10)

Requirement 10 states that the optimization "SHALL NOT reduce the effective
coverage of the checks currently performed". This amendment reads *coverage* as
the set of checks that run and the files they examine, and *effective* as
what actually executes before merge. It does not read coverage as the
redundancy of running checks on files they do not exercise. The reading is
argued, not assumed, over the three populations of pull request:

1. **Every changed file is already owned by a gated capability.** The
   fail-safe is already a fast no-op (population 1 is today's, unchanged). After this amendment the pipeline behaves
   identically. No change.
2. **A changed file is new.** Today the fail-safe fires, the full suite runs,
   and the file stays unowned: the next pull request that touches it pays
   again. After this amendment the path-ownership check fails the pull request
   until the author declares the file's owner in the same change. This is a
   *stronger* guarantee than today's: ownership becomes a property of every
   merged tree instead of a cost paid on every touch.
3. **A changed file is unowned today but exists** (the 191). Today the
   whole suite runs. After this amendment only its declared owners run, plus
   every capability with no `paths:` filter (`lint-markdown`,
   `repository-scan`, `path-ownership` and the rest of the always-run set,
   which no longer includes `ratchet`, `lint-typescript` or the `windows-*`
   jobs; population 4). This is a **real narrowing** of pre-merge redundancy
   for those files, and this amendment states it as such.
4. **A capability that ran on every change gains `paths:`** (issue #2475: the
   A2 set of #2466, the required contexts `ratchet` and `lint-typescript`, and
   the Windows ready set; owner decisions O3 and O4 of #2466, O-2475-1 and
   O-2475-2 of #2475, 2026-12-19). On a pull request to a queue-protected base
   (spec 0287 R35) its check still executes before merge: the `merge_group`
   run selects every capability (tier `queue`), so the effective pre-merge
   coverage is unchanged and only the pull-request-time redundancy narrows.
   `ratchet`, `lint-typescript` and the Windows jobs skip only at the tiers
   `draft` and `ready`, so a pull request to `release/**` (no queue, tier
   `full`) still runs them. The other Linux capabilities of the set follow the
   path selection on every pull request, as every path-filtered capability
   does today; on `release/**` they are bounded by the unfiltered push of spec
   0309 R6 and by requirement 21. On GitLab, which cannot express the tiers
   (spec 0287 R26), `ratchet` and `lint-typescript` follow their `paths:` on
   every merge request (accepted gap, ADR-0021 amendment of 2026-12-19).

The narrowing is bounded by three things. First, requirement 19 requires each
assignment to name an owner that exercises the file, and the assignment is
reviewed in the implementation pull request. Second, requirement 21 keeps every
changeset-gated command running daily on `main` and on demand on any branch,
so a dependency that no `paths:` set declares (a check that reads a file
nobody listed) is caught on `main` within a day instead of never; today's
fail-safe cannot catch that case for an already owned file either, so the
blind spot is not new. The net does not re-run the path-filtered capabilities
that are not gated (`grep-anti-patterns`, `release-tests`, `usage-*`, ...);
they keep their pre-merge triggers, and a file owned only by one of them
(for example `scripts/**` by `grep-anti-patterns`) is netted for the gated
checks only. A scheduled run on `release/**` is not expressible in the
present trigger vocabulary and is left to a manual run there (see
*Out of scope*). Third, requirement 23 forbids removing or unscheduling any
check apart from its one enumerated exception. The residual risk is the
shift, for previously unowned files, of the safety net from before merge to
after merge, and it is accepted explicitly: it is the price of
removing a 40-minute serial run from the critical path of nearly every
implementation pull request.

### Rationale: exhaustive-run tool provisioning (requirements 25 to 32)

#### Why this amendment exists

The exhaustive run of requirement 21 (`.github/workflows/changeset-coverage.yml`,
capability `changeset-coverage` of `ci/ci-capabilities.yml`) has been red on `main` since
2026-10-21. The job never installs Task, while the changeset-gated capability
`cli-matrix-fresh` runs `task cli-matrix:check`, so the run dies with
`task: command not found`. Requirement 22 made the failure visible; nothing
prevents the next one.

The cause is structural. Every changeset-gated command is run by one job, so that job needs
the union of what those commands need. Today the union of `requires.tools` over the
changeset-gated capabilities is `jq, yq, task, tesseract`, and `changeset-coverage` declares
only `yq`:

| Tool | Needed by (changeset-gated) | Provisioned in the exhaustive run today |
|---|---|---|
| `yq` | many | yes (hand-written install step) |
| `jq` | `extension-render`, `extension-install`, `mempalace`, `e2e`, `setup`, `frontmatter` | GitHub: preinstalled on `ubuntu-latest`; GitLab: not declared, so not installed |
| `task` | `cli-matrix-fresh`, `check-taskfile-tree` | no |
| `tesseract` | `figure-labels` | no |

`tesseract` is the same class of gap in its quiet form: `scripts/check-figure-labels.ts`
prints `[SKIP] tesseract is not installed` and exits 0, so the exhaustive run reports green
while `figure-labels` checked nothing. A coverage run that skips silently is worse than one
that fails.

This amendment states the union rule, provisions the tools on both engines, and adds a mechanical
guard on the pull-request path so that a gated capability that gains a tool, or a gated
command that starts calling one, cannot reach `main` without the exhaustive run being told.
The command-level half of that guarantee already exists: validity rule 6 of `check-ci-parity`
fails a capability whose command invokes `yq`, `jq`, `task` or `markdownlint` without
declaring it. Combined with the union rule below, a gated command that invokes `task` forces
its own capability to declare `task`, which forces `changeset-coverage` to declare it.

#### Vocabulary

- **Gated union.** The set of tool names that appear in the `requires.tools` of at least one
  capability with `changeset-gated: true` in `ci/ci-capabilities.yml`, read at check time.
- **Coverage-tools guard.** The test introduced by requirement 28.

#### Alternatives considered

- **A runtime pre-check inside `scripts/lib/ci-changeset-coverage/entry.ts`** (before running
  the first command, verify that each required tool is on `PATH` and exit 2 with a clear
  message, as it already does for `yq`). **Rejected for this amendment, and not wanted in
  addition.** It runs only in the daily run, so it turns an obscure `command not found` into a
  clear one *after* `main` is already red; the guard turns it into a pull-request failure
  *before* merge. It also duplicates the reference's own `requires.tools` as a second
  hand-kept list. The `yq` pre-check that exists today is a historical artifact of the shell
  script and is left as is.
- **A new capability or job for the guard.** Rejected: `changeset-coverage-test` already has
  exactly the required triggers (every pull request and push, no filter) and the guard is a
  node test of the same family. A new job costs a runner on both engines for a seconds-long
  check.
- **A text assertion on `changeset-coverage.yml`** (fail when an install step is missing for a
  declared tool). **Not needed**: `check-ci-parity` already fails when a declared
  `requires.tools` entry (other than `jq`, `git`, `diff`) has no install step in the GitHub job
  attributed to the capability, and it attributes `changeset-coverage.yml`. Once requirement
  25 lands, the GitHub install steps of requirement 26 are mechanically enforced; the dispatch
  run of requirement 32 proves the run itself, not the presence of the steps.
- **Extending `check-ci-parity` with the union rule** (a new validity rule instead of a new
  test). Considered: it would keep one reader of the reference and reuse the existing
  fixtures. **Not chosen for this amendment**: `check-ci-parity` already hosts reference-validity
  rules (validity rule 6 is the same kind of consistency rule), so it is a legitimate home.
  A small dedicated test with its own fixtures keeps the regression scenarios readable and
  leaves the parity harness, which two other tickets edit, untouched. The implementer MAY
  revisit this in the plan if the harness turns out to be the cheaper home, since the
  observable contract (requirements 28 to 30) is unchanged.
- **A second, command-level rule** (a gated command invoking `task` must be matched by
  `changeset-coverage`). **Rejected**: validity rule 6 of `check-ci-parity` already ties every
  command to its capability's declared tools, so a second definition of "invokes a tool"
  would only add a grammar to maintain; the union rule closes the chain.

### Rationale: exhaustive-run dependency install (requirements 33 to 38)

#### Why this amendment exists

The exhaustive run of requirement 21 (`.github/workflows/changeset-coverage.yml`,
capability `changeset-coverage` of `ci/ci-capabilities.yml`) has failed on every scheduled run
since 2026-10-24 (runs 40076902710 to 42805822807; alert issue #1825).

The trigger is #1798 (slice 3, first pull request of #1780). It moved the dependency install of
migrated capabilities out of their `command:` list and into the declarative `requires.install`
field, whose values the `ci-job` action (`.github/actions/ci-job/action.yml`, input `install`) and
the GitLab generator (`installLines` in `scripts/lib/build-ci/tools.ts`) both turn into one
provisioning line:

| `requires.install` | Provisioning line |
|---|---|
| `ci` | `npm ci` |
| `install` | `npm install` |
| `omit-dev` | `npm ci --omit=dev --workspaces=false` |
| `none`, or omitted | none |

An omitted key means `none`, not the action's own `omit-dev` default: `docs/ci-reference-format.md`
says so, and `check-ci-parity` fails a `ci-job` step whose `install` input differs from the
reference value read that way. A capability not yet migrated to `task ci:<id>` keeps its
provisioning line as the first entry of its `command:` list and omits the key.

`scripts/ci-changeset-coverage.ts` runs only the `command:` entries of each changeset-gated
capability. A migrated capability's `command:` is the single entry `task ci:<id>`, so its
`requires.install` is never run. `changeset-coverage` itself runs
`npm ci --omit=dev --workspaces=false`, so the run has no dev dependencies (`semver`,
`typescript`, `oxlint`, `oxfmt`). Four changeset-gated capabilities need them:

| Capability | `requires.install` | Observed failure |
|---|---|---|
| `lint-specs-selftest` | `install` | 73 tests fail with `Missing dependency 'semver'` |
| `path-ownership-selftest` | `ci` | precondition `check-tool-binaries.ts tsc` not met |
| `host-safety-selftest` | `ci` | precondition `check-tool-binaries.ts tsc` not met |
| `lint-typescript-selftest` | `ci` | precondition `check-tool-binaries.ts tsc oxlint oxfmt` not met |

The other 39 changeset-gated capabilities declare `omit-dev` (29) or omit the key (10).

This is the regression class of #1770 (requirements 25 to 32) on a dimension the requirement 28 guard does not see.
The coverage-tools guard (`scripts/lib/ci-changeset-coverage/tools.ts`,
`scripts/tests/ci-changeset-coverage-tools.test.ts`) compares `requires.tools` only, so the
change to `requires.install` reached `main` without a pull-request failure. This amendment applies the
union rule of requirement 25 to dependency installs and extends the guard to enforce it.

#### Vocabulary

- **Install rank.** A total preorder over the values of `requires.install`:
  `none` < `omit-dev` < `install` = `ci`. `install` and `ci` share the top rank because both
  install the full dependency tree, dev dependencies included, from the same `package.json` and
  `package-lock.json`. `npm ci` provides every package `npm install` would, and also fails when the
  manifest and the lockfile disagree, so it is never weaker. An omitted key ranks as `none`.
- **Gated install.** The highest install rank among the `requires.install` values of the
  capabilities with `changeset-gated: true` in `ci/ci-capabilities.yml`, read at check time.
- **Performed install.** The install in effect when the coverage script starts. It is the
  **last** entry of `changeset-coverage`'s `command:` list that is exactly one of the provisioning
  lines in the table above, because a later install replaces the tree an earlier one produced.
  When that list holds no provisioning line, it is the `requires.install` of `changeset-coverage`
  (which runs before its commands), or `none` when that key is omitted.

#### Alternatives considered

- **Per-capability install inside `scripts/ci-changeset-coverage.ts`.** The script would run
  each gated capability's `requires.install` line before its commands. **Rejected.** It repeats
  npm installs (33 per run with today's reference, 32 of them an `npm ci` that first deletes
  `node_modules`), which lengthens the run and adds no coverage. One full install already satisfies every capability.
  An `omit-dev` install after a full one would also delete the dev dependencies that later
  capabilities need, so execution order would start to matter.
- **Install-only fix, without extending the guard.** Change `npm ci --omit=dev` to `npm ci` and
  stop there. **Rejected.** It repairs today's run, but the next gated capability that raises its
  `requires.install`, or the next edit that weakens `changeset-coverage`, breaks the scheduled
  run again with no pull-request failure. That is how #1798 broke it after #1770 had been fixed.
- **A `requires.install: ci` key on `changeset-coverage` instead of a `command:` entry.**
  **Rejected for this amendment.** The hand-written GitHub job would then have an `npm ci` step that
  matches no `command:` entry, so `check-ci-parity` would fail it. The reference format also
  reserves the key for migrated capabilities. Requirement 35 still reads the key, so a later
  migration of `changeset-coverage` to `task ci:changeset-coverage` keeps the guard valid.
- **Ranking `install` above `ci`, or apart from it.** **Rejected.** Both produce the full
  dependency tree from the lockfile. Ranking them apart would force `changeset-coverage` to run
  both commands, for nothing.

## Scenarios

**Scenario:** changeset touches one concern

Given a pull request that modifies only files exercised by a single focused job
When the pipeline runs
Then only that job (and any job whose path mapping covers the changed files) is scheduled
And the projected critical path and runner-minutes of its tier stay within the budgets of requirement 1
And no job whose paths are untouched is scheduled

**Scenario:** cache hit on unchanged work

Given a prior run that cached the output of a job keyed by the content of its inputs
When a new run presents identical input content
Then the job is served from cache and does not re-execute

**Scenario:** ambiguous path mapping

Given a changed file whose mapping to a focused job cannot be determined
When the pipeline evaluates the change
Then the path-ownership check fails
And the file is named with the two permitted remedies
And no full suite is started on the pull request

**Scenario:** cache key does not capture a real change

Given a change to an input file that the cache key does not reflect
When the pipeline evaluates the cache for that job
Then the job re-executes rather than serving stale output

**Scenario:** a new file is added without an owner

Given a pull request that adds `config/launchd/com.example.new.plist`, which
matches no `paths:` glob of any capability with a `pull-request` trigger and
no exemption
When the pipeline runs
Then the path-ownership check fails within seconds
And its message names `config/launchd/com.example.new.plist` and the two
remedies
(extend a capability's `paths:` or add a reasoned exemption)
And no full suite is started on the pull request

**Scenario:** the author declares the owner in the same pull request

Given the same pull request, amended to add a glob covering that file to the
`paths:` of the capability that exercises it
When the pipeline runs
Then the path-ownership check passes
And the owning capability's focused job runs on the pull request

**Scenario:** every file is owned or exempt

Given a tree in which every tracked file matches a `paths:` glob or an
exemption and the exemption list has no hygiene violation
When the path-ownership check runs
Then it exits zero
And it prints the count of files evaluated, owned and exempt

**Scenario:** an exemption has no reason

Given an entry `LICENSE<TAB>` with an empty reason
When the path-ownership check runs
Then it fails and names the entry

**Scenario:** an exemption has become stale

Given an entry whose glob matches no tracked file after a file was deleted
When the path-ownership check runs
Then it fails and names the entry

**Scenario:** an exemption silences a file a filtered capability exercises

Given a reviewer finds `scripts/foo.sh` exempted although a capability with a
`paths:` filter runs it
When the pull request is reviewed
Then the review rejects the entry and the file moves into that capability's
`paths:` (requirement 17)

**Scenario:** a single `*` does not own a nested file

Given a capability whose `paths:` holds `docs/*.md` and a tracked file
`docs/nested/page.md` that no other glob reaches
When the path-ownership check runs
Then the file counts as unowned
And the failure lists it with the two remedies, because the engines would not
trigger the job for that file

**Scenario:** a `**/` glob owns a root-level file

Given a capability whose `paths:` holds `**/package.json` and the tracked file
`package.json` at the repository root
When the path-ownership check runs
Then the file counts as owned, as the engines would trigger the job

**Scenario:** an adopter's own file is exempted in the overlay

Given an adopting organization's file `AGENTS.org.md` and an entry for it in
`ci/org/path-ownership-exemptions.txt`
When the path-ownership check runs
Then the file counts as exempt
And no edit to the upstream-owned `ci/path-ownership-exemptions.txt` is needed

**Scenario:** the exhaustive run catches an undeclared dependency

Given a changeset-gated check that reads a file no capability's `paths:` lists
And a change to that file that the focused jobs did not run the check on
When the daily exhaustive run executes on `main`
Then the check runs and fails
And the pipeline on `main` is visibly failed

**Scenario:** the exhaustive run is triggered manually

Given a maintainer on a `release/**` branch
When they trigger the exhaustive run by hand
Then every changeset-gated command runs without any diff or base-ref
resolution

**Scenario:** the retained regression test stays on the pull request path

Given a pull request that changes `scripts/ci-changeset-coverage.sh`
When the pipeline runs
Then `scripts/tests/ci-changeset-coverage.test.ts` runs before merge
And the full suite is not started by the pull request

**Scenario:** the exhaustive run provisions Task

Given `cli-matrix-fresh` is changeset-gated and runs `task cli-matrix:check`
And `changeset-coverage` declares `task` in `requires.tools`
When the Exhaustive Run is dispatched on the implementation branch
Then the run installs Task before the first gated command
And `task cli-matrix:check` runs and passes
And the run ends green

**Scenario:** the exhaustive run does not skip figure-labels silently

Given `figure-labels` is changeset-gated and requires `tesseract`
When the Exhaustive Run executes the `figure-labels` command
Then `tesseract` is installed
And the log does not contain `[SKIP] tesseract is not installed`

**Scenario:** the durations file covers every job

Given `ci/ci-durations.json` holds a p50 and a p90 green duration, `n`, run ids and `measured_at` for each job id
When the budget check runs
Then it reads those values and reports no missing job

**Scenario:** the sample excludes pull-request runs

Given a job that ran in 25 green runs of `build.yml` on `main` (events `push`, `merge_group`) and in pull-request runs
When the durations are measured
Then only the last 20 of those `main` runs are sampled
And the p90 is the value of rank 18 and the p50 the value of rank 10 in ascending order

**Scenario:** a job with no sample inside the bound

Given a job that did not run successfully in any of the newest 60 qualifying runs
When the durations are measured
Then the job is not written as measured
And it keeps its previous or provisional entry

**Scenario:** a run cannot be read

Given a run whose jobs return HTTP 5xx after retries
When the durations are measured
Then the run is reported
And its jobs are not filled with a value

**Scenario:** a new job has no recorded duration

Given a pull request that adds a job whose id has no entry in `ci/ci-durations.json`
When the budget check runs
Then it fails and names the job
And the remedy is a provisional entry for that job in the same pull request

**Scenario:** a budget is raised with a reason

Given a pull request whose jobs push the projected `queue` runner-minutes (the sum of p50 durations) above its budget
When the author raises `runner_minutes` of `queue` in `ci/ci-budget.yml` with a one-line `reason` and the issue number
Then the budget check passes against the new value
And no label, bot or flag was needed

**Scenario:** a budget is raised without a reason

Given a pull request that raises a value of `ci/ci-budget.yml` and leaves its `reason` unchanged
When pr-reviewer reviews the pull request
Then it reports a blocking finding of class `arch`

**Scenario:** a critical path above its SLO states its excess

Given the `critical_path_s` of a tier is above the p90 SLO of that tier
When a reviewer reads `ci/ci-budget.yml`
Then its `reason` says plainly that it exceeds the SLO
And it names who or what lowers it

**Scenario:** a chain of equal jobs does not grow linearly

Given a chain of n jobs that each have a p50 of 100 seconds and a p90 of 130 seconds
When the budget check projects the tier
Then the figure is n times 119 plus 30 times the square root of n, rounded up to a whole second
And for n equal to 4 the figure is 536 seconds, not the 596 seconds of the sum of p90 durations plus 19 seconds a job

**Scenario:** a shorter real path never raises the figure

Given a graph where job A (p50 100, p90 130) is followed by job B (p50 100, p90 130) and job C (p50 100, p90 130), in one chain, B needing A and C needing B
When a change runs B beside A, so that C needs both A and B, with every p50 and p90 unchanged
Then the figure of the tier is not higher than before
And the budget check does not fail for a change that only shortened the path

**Scenario:** removing a `needs` edge never raises the figure

Given jobs a (p50 81, p90 101), b (p50 91, p90 91), c needing a and b (p50 0, p90 0), and d needing c (p50 0, p90 100)
When the budget check projects the tier
Then the figure is 248 seconds
And removing the edge from a to c leaves the figure at 248 seconds, not raised

**Scenario:** the order of `needs` does not change the figure

Given a job that needs two chains
When the order of its `needs` changes
Then the figure is the same

**Scenario:** equal p50 and p90 keep the sum

Given a tier in which every job has a p50 equal to its p90
When the budget check projects the tier
Then the figure equals the sum of the p90 durations plus 19 seconds a job along the longest chain

**Scenario:** the command-line contract does not change with the model

Given the budget check before and after the model of requirement 43
When it runs with the same options
Then its table, its `--json` shape and its exit codes are those of before
And only the projected figure differs

**Scenario:** the budget check fails over budget

Given a change whose projected critical path of the `queue` tier exceeds its `critical_path_s`
When the budget check runs
Then it fails and names the tier, the projected figure and the budget
And it runs without any `paths:` filter, on GitHub Actions and on the generated GitLab pipeline

**Scenario:** the budget check cannot be skipped

Given a pull request that changes only `docs/`
When the pipeline runs on either engine
Then the budget check runs

**Scenario:** the tiers are not yet distinguishable

Given tier detection (issue #2423) has not landed
When the budget check runs
Then it checks the `queue` budget
And it states that it skipped the `draft` and `ready` budgets and why

**Scenario:** the job summary shows the delta

Given a pull request that adds a job to the `queue` tier
When the budget check runs
Then the job summary lists, for each tier, the projected critical path and runner-minutes and their delta against the merge-base

**Scenario:** the merge-base is not available

Given a checkout from which the merge-base cannot be resolved
When the budget check runs
Then it prints the projections with the delta marked not available
And it does not fail for that reason

**Scenario:** the durations are stale

Given a job whose `measured_at` is older than 30 days
When the budget check runs
Then it warns naming the job
And it does not fail for that reason

**Scenario:** a class exceeds its job maximum

Given a `per_class_jobs` entry whose reference file selects more jobs under the draft tier than its `draft` maximum
When the budget check runs
Then it fails and names the class, the count and the maximum

**Scenario:** a class equals its job maximum

Given a `per_class_jobs` entry whose reference file selects exactly its `draft` and `ready` maxima
When the budget check runs
Then the per-class check passes

**Scenario:** a class count is below its job maximum

Given a `per_class_jobs` entry whose reference file selects fewer jobs under a tier than its maximum
When the budget check runs
Then it warns naming the class and the count the maximum can be lowered to
And it does not fail for that reason

**Scenario:** a reference file is not tracked

Given a `per_class_jobs` entry whose `reference` is not tracked by git
When the budget check runs
Then it fails and names the class and the reference

**Scenario:** a trigger widened to docs fails the docs class

Given a capability trigger widened to `docs/**`, as in the draft run of pull request #2465
When the budget check runs
Then the count of the documentation-prose class exceeds its maximum
And the budget check fails naming that class, the count and the maximum

**Scenario:** the job summary shows each class count beside its maximum

Given a `per_class_jobs` list
When the budget check runs
Then the job summary lists, for each class, its count beside its maximum under the draft and the ready tier

**Scenario:** a job drifts beyond the threshold

Given a job whose weekly p90 differs from its recorded value by more than 15 % and by more than 30 seconds
When the weekly refresh runs
Then it opens one pull request that re-measures every job of `ci/ci-durations.json` (p50, p90, `n`, run ids and `measured_at`), not only the drifted one

**Scenario:** a job exceeds only one threshold

Given a job whose weekly p90 moved by 40 seconds, which is 5 % of its recorded value
And the oldest `measured_at` in the file is 10 days old
When the weekly refresh runs
Then it opens no pull request

**Scenario:** a stable file is refreshed before it goes stale

Given no job drifted and the oldest `measured_at` in the file is 24 days old
When the weekly refresh runs
Then it opens one pull request that re-measures every job of `ci/ci-durations.json`
And the budget check never reaches the 30 day warning on a stable job

**Scenario:** the refresh pull request cannot be opened

Given a drift that calls for a refresh and a forge that refuses the pull request created with the workflow token
When the weekly refresh runs
Then it prints the branch and the compare URL
And the scheduled run fails, so that the scheduled-failure alert reports it
And the run does not end green with the refresh undelivered

**Scenario:** nothing drifts

Given no job drifted beyond both thresholds and the oldest `measured_at` is at most 23 days old
When the weekly refresh runs
Then it opens no pull request

**Scenario:** a refresh pull request is already open

Given a refresh pull request of `ci/ci-durations.json` is still open
When the weekly refresh finds a drift again
Then it updates that pull request and opens no other

**Scenario:** a measured p90 above its SLO only warns

Given a window in which the p90 of the queue runs is above the `slo_p90_s` of the `queue` tier
When the weekly report runs
Then the job summary shows that p90 beside its SLO
And the report prints a `::warning::` and exits 0

**Scenario:** a tier with no run in the window

Given a window with no reused ready run
When the weekly report runs
Then that row says "no run" and gives no duration

**Scenario:** a read of the report fails

Given a forge that still answers an error after the retries
When the weekly report runs
Then the job fails

**Scenario:** a run superseded by a push is left out

Given a draft run cancelled by a newer push, whose only failed job is `ci-result`
When the weekly report runs
Then that run is in no percentile and is not counted as failed

**Scenario:** a narrow full ready run is not read as reused

Given a ready run whose path selection names no `modules` capability and that reused no draft result
When the weekly report runs
Then the run is counted in the `ready` (full set) row

**Scenario:** the guard passes on a consistent reference

Given a reference in which `changeset-coverage` declares every tool of the gated union
When the coverage-tools guard runs
Then it exits zero
And it prints the number of gated capabilities and tools evaluated

**Scenario:** removing `task` from the exhaustive run fails the guard (regression)

Given a copy of the reference in which `task` is removed from the `requires.tools` of
`changeset-coverage`
When the coverage-tools guard runs against it
Then it fails
And it prints `ci-changeset-coverage-tools: cli-matrix-fresh needs task but changeset-coverage does not require it`
And it prints the same finding for `check-taskfile-tree`

**Scenario:** a gated capability gains a new tool

Given a copy of the reference in which a changeset-gated capability adds `tesseract` to its
`requires.tools`
And `changeset-coverage` does not declare `tesseract`
When the coverage-tools guard runs against it
Then it fails and names that capability and `tesseract`

**Scenario:** a gated command that invokes `task` is covered transitively

Given a copy of the reference in which a changeset-gated capability has the command
`task docs:build`, declares `task` in its own `requires.tools`, and `changeset-coverage` does
not declare `task`
When the coverage-tools guard runs against it
Then it fails and names that capability and `task`

**Scenario:** a tool provided by a declared runtime needs no `requires.tools` entry

Given a changeset-gated capability that declares `python3` in `requires.tools`
And `changeset-coverage` declares the runtime `python@3.12` and no `python3` in `requires.tools`
When the coverage-tools guard runs
Then it reports no finding for `python3`

**Scenario:** the guard reads the live reference

Given the guard test is run twice against two different reference documents
When the first document lacks `jq` in `changeset-coverage` and the second declares it
Then the first run fails naming `jq` and the second run does not
And neither result depends on any list embedded in the guard

**Scenario:** the guard cannot be skipped

Given a pull request targeting `main` that changes only `docs/`
When the pipeline runs on either engine
Then `changeset-coverage-test` runs, and with it the coverage-tools guard

**Scenario:** an install step fails

Given the `tesseract` install step of the exhaustive run fails
When the Exhaustive Run executes
Then the run fails at that step
And no gated command runs against the missing tool

**Scenario:** the dispatch run reveals another pre-existing failure

Given the dispatched Exhaustive Run is red for a check other than a missing tool
When the implementer reads the result
Then the failure is reported on the logbook issue before any fix is attempted
And requirement 32's green run is still required before merge

**Scenario:** the exhaustive run has the dev dependencies

Given `changeset-coverage` runs `npm ci` as its first `command:` entry
When the Exhaustive Run is dispatched on the implementation branch
Then `task ci:lint-specs-selftest` runs without `Missing dependency 'semver'`
And the `check-tool-binaries.ts tsc oxlint oxfmt` precondition of `lint-typescript-selftest` is met
And the run ends green

**Scenario:** the guard passes on the corrected reference

Given the real reference after requirement 34
When the coverage-tools guard runs
Then it prints no install finding
And it exits zero

**Scenario:** reverting to the production install fails the guard (regression)

Given a copy of the reference in which the first `command:` entry of `changeset-coverage` is
`npm ci --omit=dev --workspaces=false`
When the coverage-tools guard runs against it
Then it fails
And it prints `ci-changeset-coverage-tools: lint-specs-selftest needs requires.install install but changeset-coverage installs only omit-dev`
And it prints the same form for `path-ownership-selftest`, `host-safety-selftest` and
`lint-typescript-selftest`, each with `ci`

**Scenario:** a later production install downgrades the run (regression)

Given a copy of the reference in which `changeset-coverage` runs `npm ci` and then
`npm ci --omit=dev --workspaces=false` before the coverage script
When the coverage-tools guard runs against it
Then it fails and names the four capabilities with `omit-dev` as the performed install

**Scenario:** a gated capability raises its install

Given a copy of the reference in which a changeset-gated capability changes `requires.install`
from `omit-dev` to `ci`
And `changeset-coverage` performs only `npm ci --omit=dev --workspaces=false`
When the coverage-tools guard runs against it
Then it fails and names that capability, `ci` and `omit-dev`

**Scenario:** `ci` and `install` rank equal

Given a changeset-gated capability declares `requires.install: install`
And `changeset-coverage` runs `npm ci`
When the coverage-tools guard runs
Then it reports no install finding for that capability

**Scenario:** an omitted key ranks as none

Given a changeset-gated capability that omits `requires.install`
And `changeset-coverage` performs no install
When the coverage-tools guard runs
Then it reports no install finding for that capability

**Scenario:** an unknown install value fails closed

Given a copy of the reference in which a changeset-gated capability declares
`requires.install: full`
When the coverage-tools guard runs against it
Then it fails and names that capability and `full`

**Scenario:** a future migration of `changeset-coverage` keeps the guard valid

Given a copy of the reference in which `changeset-coverage` has no provisioning line in
`command:` and declares `requires.install: ci`
When the coverage-tools guard runs against it
Then it reports no install finding

**Scenario:** the engines still agree

Given the implementation branch, with `.gitlab-ci.yml` regenerated by `node scripts/build-ci.ts`
When `check-ci-parity` runs
Then it reports no divergence for `changeset-coverage`

**Scenario:** the dispatch run reveals another pre-existing failure

Given the dispatched Exhaustive Run is red for a check that does not depend on the dev dependencies
When the implementer reads the result
Then the failure is reported on issue #1825 before any fix is attempted
And requirement 38's green run is still required before merge

**Scenario:** A docs change does not start the shell ratchet before the queue

Given a ready pull request to `main` that changes only `docs/merge-queue.md`
When the pull-request run completes
Then `ratchet` is skipped at pull-request time and runs in the `merge_group` run

## Out of scope

- Reordering, renaming, or removing existing checks — only their scheduling, grouping, and caching change. The one exception is the pull-request-time full-suite branch of the fail-safe, which is replaced (requirement 23).
- Adding new checks or new coverage. The one exception is the path-ownership check (requirement 11), which guards the pipeline's own path mapping and adds no coverage of product behavior.
- Migrating the CI to a different engine or runner provider.
- Optimizing the e2e suite runtime (tracked separately in issue #159).
- Changing the release workflows (`release-monorepo`, `release-extension`).
- Reducing the number of checks performed. No check is removed. The pull-request-time full-suite branch of the fail-safe (the one enumerated exception of requirement 23) is replaced, and the checks it re-ran still run, on their own triggers and in the exhaustive run.
- Sharding or deduplicating the exhaustive run. Issue #1406 part 2 (sharding)
  is unnecessary once this amendment lands; part 1 (skipping a group whose
  focused job already ran) is independent and unaffected.
- Any extension of the CI reference format, `check-ci-parity.sh` or
  `build-ci.sh` (specs 0047 to 0049), including an `owns:` field for
  capabilities without `paths:`, and a branch filter or cadence attribute on
  the `scheduled` trigger kind. Consequently the exhaustive run is scheduled
  on the default branch only; a scheduled run on `release/**` is deferred to
  a follow-up ticket that would carry that extension.
- A `CODEOWNERS` file or any approval mechanism other than ordinary pull-request
  review.
- Deciding which capability should own a given file beyond the principle of
  requirements 19 and 23. The assignment belongs to the plan and to the
  implementation review.
- Verifying that a file mapped to an owner is actually exercised by that
  owner. Neither the fail-safe nor this amendment checks it.
- Changing the focused/gated decomposition, the cache keys (requirements 6
  and 7) or the release workflows.
- The `task ci:<id>` migration of epic #1761 and any derivation of
  `.github/workflows/changeset-coverage.yml` from the reference.
- Hand edits of `.gitlab-ci.yml` (the file is regenerated, requirement 26 and 31).
- A runtime pre-check in `scripts/lib/ci-changeset-coverage/entry.ts` (see *Alternatives
  considered*).
- Changing `scripts/check-figure-labels.ts` or any other check that skips itself when its
  tool is absent, and fixing any failure of an unrelated check revealed by the dispatch run
  (requirement 32).
- Checking the install steps of the hand-written GitHub workflow against `requires.tools`.
- Changing the schedule, the triggers or the visibility rules of the exhaustive run
  (requirements 21 and 22).
- Migrating `changeset-coverage` to `task ci:changeset-coverage` or deriving
  `.github/workflows/changeset-coverage.yml` from the reference (epic #1761).
- The `alert` job of `.github/workflows/changeset-coverage.yml` (capability
  `alert-scheduled-failure`), whose production install is sufficient for its own command.
- Weakening the `requires.install` of any gated capability so that a production install would
  suffice. The values are the capabilities' own contract, checked on their own jobs.
- Detecting a provisioning line inside a gated capability's own `command:` that would downgrade
  the run's install (for example `npm ci --omit=dev` in the middle of the run). No changeset-gated
  capability has a provisioning line in its `command:` today, and migrated capabilities cannot
  have one (spec 0283 requirement 1).
- Hand edits of `.gitlab-ci.yml` (requirement 34).
- Fixing any unrelated check that the dispatch run reveals (requirement 38).
- Changing the schedule, the triggers, the alerting or the visibility rules of the exhaustive run.
- Failing the weekly run, or opening an alert issue, on a measured breach (owner decision of
  2026-12-27 on #2642; the alert of #2425 stays not planned). Requirements 39 to 46 project the
  budget; requirement 48 alone measures it.
- Detecting the tier of a pull request and tiering Build & Validate (issue #2423), the `ci-result`
  aggregate and the merge queue (issues #2419 and #2420). Requirement 1 states the tiers' budgets;
  the mechanism that selects a tier is not specified here.
- The per-tier delta in the release inertness report (issue #2426); the job summary of requirement 44
  is the only report this amendment specifies.
- Rebalancing the Windows lanes and profiling the launcher suites (issues #2427 and #2428), which
  gate the tightening of the targets but not the values of requirement 1.
- Lowering the maxima of requirement 47 beyond what the slices #2473, #2475 and #2476
  measure; the later slices of #2466 do that. The budget check moved into
  `governance / checks` with issue #2476 (requirement 42).
- Editing specs 0279, 0283, 0287, 0264, 0284 and 0309, which sibling tickets or other
  amendments own; this amendment cites them by id only.

## Open questions

- None.
