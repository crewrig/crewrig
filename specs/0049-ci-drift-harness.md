---
id: "0049"
slug: ci-drift-harness
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 373
version: 1.4.0
---

# CI drift harness

## Intent

The project now describes its continuous-integration capabilities once in a
platform-neutral reference and derives the GitLab pipeline from it, but
nothing yet guarantees that the reference, the GitHub Actions pipeline, and
the GitLab pipeline actually agree — a hand-edit to a workflow, a stale
committed pipeline, or an unjustified exception could drift silently. After
this change, a single harness checks all three against each other on the
portable capability set: it confirms the reference is itself well-formed,
that each portable capability is faithfully exhibited by both engines, that
the two engines agree, and that no pipeline job exists that cannot be traced
back to a capability — and it fails the project's own continuous-integration
checks, naming the offending capability and platform, whenever any of those
guarantees is broken or an engine-specific exception lacks its evidence.

## Requirements

1. The harness SHALL detect divergence between the reference and the GitHub
   Actions pipeline, between the reference and the GitLab pipeline, and
   between the two engine pipelines on the portable capability set.
2. The harness SHALL reject a reference that violates its normative format
   contract, failing closed on each of these reference-validity violations: a
   trigger outside the neutral vocabulary; an engine-specific capability that
   carries no evidence-backed exception or whose evidence is empty; a missing
   or duplicate traceability identifier; a portable capability that declares
   no invocation command; and a portable capability whose invocation command
   needs a runtime or tool it does not declare as an execution requirement.
3. For every portable capability, the harness SHALL verify that the
   capability's declared invocation command is faithfully exhibited by the
   business steps of the GitHub Actions job attributed to that capability —
   the work the job performs — and SHALL report a divergence that names the
   capability and the GitHub Actions platform when they disagree.
4. For every portable capability, the harness SHALL verify that the
   capability's declared execution requirements — runtime and version,
   additional tools, and source-history depth — are satisfied by the setup
   steps of the attributed GitHub Actions job, judged by presence and
   equivalence rather than by exact authoring syntax, such that legitimate
   hand-authored setup boilerplate (repository checkout, runtime setup,
   caching, tool installation) does not by itself constitute a divergence.
5. The harness SHALL determine reference-to-GitLab conformance by composing
   the GitLab pipeline generator's own verification mode rather than
   re-deriving GitLab generation logic, failing closed when the committed
   GitLab pipeline differs from what deriving from the current reference
   would produce.
6. The harness SHALL verify that the set of portable capabilities exhibited
   by the GitHub Actions pipeline and the set exhibited by the GitLab
   pipeline both agree with the reference's portable set, failing closed and
   naming the mismatch and the affected platform when an engine omits, adds,
   or misattributes a portable capability.
7. The harness SHALL fail closed on any pipeline job, in either engine, that
   cannot be attributed to exactly one reference capability by the
   traceability contract — the job key equal to a capability identifier, or
   the reserved-name fallback annotation — naming the untraceable job and its
   platform.
   On GitHub, a step of a grouped job (requirement 33) is attributed by its
   step `name`, which SHALL equal a capability identifier, and an unattributable
   step SHALL fail closed naming the job, the step and the platform; every
   rule of this harness that speaks of a job attributed to a capability applies
   equally to a step so attributed.
8. The harness SHALL treat a capability marked engine-specific as expected to
   be absent on the engines its evidence-backed exception does not name, SHALL
   NOT require a generated job for it, and SHALL NOT treat that absence as a
   divergence.
9. The harness SHALL be runnable within the project's own
   continuous-integration checks and SHALL exit with a non-zero result on any
   detected divergence, reference-validity violation, evidence-less
   exception, or untraceable job.
10. The correctness of the harness SHALL be verifiable by an automated
    self-test that asserts both its passing verdict on a conforming input and
    its fail-closed verdict on each class of violation it is responsible for,
    mirroring the project's established check-plus-test-the-checker
    convention.
11. The harness SHALL itself be described by the reference as a portable
    capability, so the verification surface is contract-described and itself
    subject to the parity guarantee rather than being a hidden gate —
    symmetric with the GitLab generator's own drift gate, which is already a
    portable capability. In a repository where one engine's pipeline artifacts
    are absent, the harness SHALL check only the arms whose engine artifacts
    are present rather than fail on the missing engine.

<!-- markdownlint-disable MD029 -->

### Vocabulary

- **Reference path set.** The effective path set (below) of a trigger of a
  capability in `ci/ci-capabilities.yml`.
- **Effective path set of a trigger.** For a `pull-request` or `push` trigger of
  a capability, the set of textual glob entries of: the trigger's own `paths`
  when it declares one; otherwise the capability-level `paths` when the
  capability declares one; otherwise none (the event is unfiltered). The
  trigger-level list wins and is never merged with the capability-level list.
- **GitHub-side filter.** The path list that GitHub Actions applies to the
  job attributed to a capability, to decide whether that job runs or does its
  work. It takes one of two shapes:
  - **In-job filter.** A path-filter step (a `dorny/paths-filter` step)
    inside the attributed job, whose output gates the job's later steps.
    Its list applies whatever the triggering event, so it cannot
    distinguish a pull request from a push. The wiring that consumes its
    output is not compared (see Out of scope).
  - **Dedicated-workflow filter.** The `paths` list under an event key
    (`pull_request`, `push`) of the `on:` block of a workflow file that holds
    the attributed job. It is per event.
- **Unfiltered event.** An event for which the effective path set of the
  reference trigger is empty, or for which the GitHub side declares the event
  with no filter.
- **Absent event.** A comparable event that one side does not declare at all:
  the capability has no trigger of that kind in the reference, or the
  workflow holding the job has no such event key under `on:`. An absent event
  carries the empty path set for the comparison (requirement 15).
- **Comparable events.** Reference triggers of kind `pull-request` and
  `push` are the only ones compared, matched respectively with the
  `pull_request` and `push` events of GitHub Actions.
- **Attribution.** The capability a job is attributed to is the one its job KEY
  names, through the existing job-record extraction of the harness (contract C2
  of `specs/0280-task-ci-contract.md`). It is never read from the `id` input of a
  `ci-job` step, so the `id` check of requirement 27(a) is a real cross-check
  between two independent facts.
  In a grouped job (requirement 33) the attribution is by step: the step
  `name` names the capability, and the `id` input of the `ci-job` run step is
  the independent fact it is checked against.
- **Job shapes.** Every GitHub job attributed to a capability has exactly one of
  four shapes. A filter is an in-job filter (a `dorny/paths-filter` step) or a
  dedicated-workflow filter (a `paths` list under a comparable event of the
  workflow's `on:` block).
  - **Shape A, `ci-job` only.** The job uses `./.github/actions/ci-job` and the
    job carries no filter (no filter step, and no `paths` under a comparable
    event of its workflow). Governed by requirement 27 alone.
  - **Shape B, filter only.** The job carries a filter and does not use
    `ci-job`. Governed by requirements 12 to 18 against the effective set
    (requirements 26 and 29), and by neither requirement 27 nor 28.
  - **Shape C, both.** The job uses `ci-job` and also carries a filter, in-job
    or dedicated-workflow. Governed by requirement 27 and by requirements 12 to
    18 for its filter together (requirements 29 and 28).
  - **Shape D, selection predicate only.** The job does not use `ci-job`,
    carries no filter, sits in one of the four later-stage callees of spec 0287
    R1 (`_ci-modules.yml`, `_ci-governance.yml`, `_ci-extensions.yml`,
    `_ci-integration.yml`), and its job-level `if:` carries the selection
    predicate `S` of spec 0287 R28 (requirement 34 states the recognition rule).
    Governed by requirement 34, and by neither requirements 12 to 18 nor
    requirement 27(a).
- **Migrated job.** A job of shape A or C, that is a job that uses
  `./.github/actions/ci-job`. Only shape A is a migrated job with no
  GitHub-side filter list.
- **Glob engine.** `scripts/lib/glob-engine.ts`, the matcher the runtime path
  gate and the path-ownership check share.

### Path-filter comparison

12. For every portable capability that declares a comparable trigger
    carrying `paths`, or whose attributed GitHub Actions job carries a
    GitHub-side filter, the harness SHALL compare the reference path set with the
    GitHub-side filter path set, covering both shapes (in-job filter and
    dedicated-workflow filter). A portable capability that has neither a
    path-bearing comparable trigger nor a GitHub-side filter agrees by absence
    and SHALL produce no divergence.
13. The comparison SHALL be a set equality on the decoded textual glob
    entries: order of entries, repetition of an entry and the YAML quoting
    around an entry SHALL NOT matter. The harness SHALL NOT normalize globs or
    judge semantic equivalence: two spellings that match the same files (for
    example `dir/**` and `dir/**/*`) are a divergence, because the
    path-ownership check and the engine each decide on the spelling.
14. For a dedicated-workflow filter, the harness SHALL compare the
    `pull-request` trigger's reference path set with the `pull_request` filter
    and the `push` trigger's reference path set with the `push` filter,
    separately. For an in-job filter, which cannot distinguish events, the
    harness SHALL compare its single list with the reference path set of every
    comparable trigger of the capability; a capability whose comparable triggers
    do not all declare the same path set cannot match its in-job filter and SHALL
    be reported as a divergence.
15. A comparable trigger whose effective path set is empty, that is one that
    declares no `paths` and whose capability declares no capability-level
    `paths`, means an unfiltered event. The harness SHALL report a divergence when
    the GitHub side filters an event that the reference leaves unfiltered, and when
    the GitHub side leaves an event unfiltered while the reference declares `paths`
    for it. An event unfiltered on both sides agrees. An absent event carries the
    empty path set: it is a divergence when the other side declares `paths` for that
    event (a workflow filtering `push` for a capability with no `push` trigger, or a
    reference `push` trigger with `paths` for a workflow with no `push` event), and
    it agrees with an absent or unfiltered event on the other side, because
    whether an event is declared at all, without a filter, is trigger-set
    conformance and not a path comparison (see Out of scope).
16. A GitHub-side entry that is a negation (a leading `!`), and any
    exclusion construct of the GitHub-side filter (an ignore list), cannot be
    expressed in the reference. The harness SHALL report such an entry as a
    divergence that names it, and SHALL NOT ignore it silently or skip the
    capability because of it.
17. The harness SHALL fail closed when the GitHub-side filter of the
    attributed job cannot be determined unambiguously. The undeterminable cases
    include: the job carries several path-filter steps; a path-filter step
    defines several named filters, or only a filter whose name is not the
    capability identifier; a filter's list cannot be read; and the job carries an
    in-job filter while the workflow that holds it also declares `paths` under a
    comparable event, so that the effective filter is the conjunction of two
    lists and equals neither. The harness SHALL report the capability and the
    cause instead of skipping the capability or treating the filter as
    unfiltered.
18. For each mismatch, the failure message SHALL name the capability
    identifier, the GitHub platform and the event (or "in-job filter" for the
    in-job shape, together with the reference trigger kind compared). It SHALL
    list, as two clearly labelled lists, the entries present only in the
    reference and the entries present only on the GitHub side, either of which
    MAY be empty. The harness SHALL exit non-zero on any mismatch (requirement
    9). A capability whose path sets match SHALL produce no output
    beyond the harness's existing success reporting.
19. The comparison SHALL cover only the `paths` of the `pull-request`
    and `push` triggers. It SHALL NOT compare `branches` or `tag-pattern`
    filters or the cache-key lists, which keep their present treatment
    (requirement 4 and the existing cache-key check), and SHALL NOT
    change the verdict of any existing check.
20. Like every GitHub-arm check of the harness, the comparison SHALL be
    skipped, without failure and without a reported divergence, when the
    repository holds no GitHub Actions workflow artifacts (requirement 11,
    last sentence).
21. The harness's automated self-test (requirement 10) SHALL
    assert the passing verdict on matching path sets and a fail-closed verdict
    for each of these classes, in both GitHub-side shapes where the class applies:
    - an entry present only in the reference;
    - an entry present only on the GitHub side;
    - reordered, repeated or differently quoted entries that are equal as sets
      (passing verdict);
    - a different spelling of a glob that matches the same files;
    - an event-specific mismatch on a dedicated workflow (`pull_request` and
      `push` differ);
    - a negation or exclusion on the GitHub side;
    - an in-job filter facing reference triggers that declare different path
      sets;
    - a filtered event facing an unfiltered one, in either direction;
    - an event declared with `paths` on one side and absent on the other, in
      both directions, and an event absent on one side facing an unfiltered event
      on the other (passing verdict);
    - a GitHub-side filter that cannot be determined unambiguously, for each
      undeterminable case listed in requirement 17.
22. The comparison SHALL NOT increase the harness's wall-clock time
    materially, neither for a run on the repository nor for its self-test. The
    plan SHALL state the bound it verifies; the mechanism is left to the plan.
23. The implementation change SHALL replace the "Known limitation:
    GitHub path filters are not compared" subsection of
    `docs/ci-reference-format.md` with a description of the guarantee of
    requirements 12 to 20, and SHALL leave no statement in the documentation claiming
    that GitHub path filters are not compared. The guidance that the cache-key lists
    are mirrored by hand stays, as requirement 19 leaves them unchanged.
24. The implementation change SHALL pass the new comparison on its own
    tree with no baseline file and no allow-list: every mismatch that the
    comparison reveals on the tree at implementation time SHALL be resolved in
    that same change, by correcting the reference `paths` or the GitHub-side
    filter, whichever the capability's checks actually require. The
    implementation SHALL measure the mismatches on its own tree rather than reuse a
    recorded figure.

### Effective path sets and the CI task contract

25. **Effective path set.** Wherever requirements 12 to 24 speak of a trigger's
    `paths`, "reference path set" or "unfiltered", the harness SHALL use the
    effective path set of the trigger as defined in the Vocabulary. A trigger with
    neither its own nor an inherited `paths` is an unfiltered event, as requirement
    15 says. A capability that declares a capability-level `paths` and whose
    `pull-request` or `push` trigger declares none has, for that trigger, a
    path-bearing comparable trigger for requirement 12.
26. **Requirements 12 to 20 compare effective sets.** The reference path set of
    requirements 12 to 20 SHALL be the effective path set of requirement 25. Set
    equality (requirement 13), per-event matching and the event-agnostic in-job rule
    (requirement 14), the absent and unfiltered event handling (requirement 15), the
    failure message (requirement 18) and the self-test classes (requirement 21) apply
    to effective sets without other change. In particular requirement 14's rule that an
    in-job filter faces every comparable trigger compares the filter with each
    trigger's effective set, so two triggers inheriting the same capability-level list
    agree with one in-job filter.
27. **Shape A job: `id` and glob checks.** For a shape A job (a `ci-job` job that
    carries no filter, or, for a grouped job, each `mode: run` step of requirement 33
    taken as the unit in place of the job) there is no GitHub-side filter list, so requirements 12 to 18
    do not apply to it and the comparison of those requirements is replaced by two
    checks. The same two checks also apply to a shape C job, in addition to the
    comparison of its filter (requirement 29). They never apply to a shape B job.
    - **(a) Id binding.** The job's `ci-job` step (in a grouped job, each `mode: run`
      step, evaluated per step against the capability its step `name` names) SHALL carry `with: id: <capability id>`
      where the capability is the one the job KEY names (the attribution of the
      Vocabulary, never the `id` input). Any other value, a missing `id`, or an
      expression that is not a literal, SHALL fail with a non-zero result naming the
      job, the declared `id` and the capability identifier.
    - **(b) Supported globs.** Every entry of every effective path set of the
      capability SHALL be a glob that `scripts/lib/glob-engine.ts` supports. The
      harness SHALL fail closed with a non-zero result naming the capability, the
      trigger kind and the entry for an entry the engine rejects, so an unsupported
      glob is a hard error at review time and never a runtime surprise (spec 0283 R6).

    Requirement 27 SHALL NOT report a divergence for the absence of a workflow-level
    `paths` or of a path-filter step on a shape A job, and SHALL NOT compare
    `branches`, `tag-pattern` or cache-key lists (requirement 19 holds).
28. **Workflow-level `paths` on a `ci-job` job.** A workflow that holds a `ci-job` job
    and declares `paths` under a comparable event carries a dedicated-workflow filter,
    so the job is shape C, not shape A, and requirement 27 does not alone govern it.
    The harness SHALL compare that dedicated-workflow filter per event with the
    effective path set under requirements 12 to 16, 18 and 26 (it passes when equal,
    and a mismatch, negation or filtered-versus-unfiltered event fails as those
    requirements say), and SHALL also apply requirement 27(a) and (b). A `ci-job` job
    that carries an in-job filter AND sits in a workflow with `paths` under a
    comparable event stays the undeterminable case of requirement 17 (last case) and
    SHALL fail closed naming the job and the cause. The checks are skipped under
    requirement 20 when the repository holds no GitHub workflow artifacts.
29. **Shape B and shape C keep requirements 12 to 20.** A shape B job SHALL be
    compared under requirements 12 to 20 and 26 against the effective path set,
    unchanged. A shape C job, the shape of the shadow period of spec 0283 R6, SHALL
    satisfy requirement 27 and requirements 12 to 20 together (through requirement 28
    for the dedicated-workflow form): its filter, still authoritative, is compared with
    the effective set, and the `id` binding and glob support are checked as well. A
    shape C job whose filter is removed in the later PR of spec 0283 R9 becomes shape A
    with no change to the harness. A job of shape A that gains a filter is shape C,
    never a silent shape A.
30. **Self-test, mkdtemp fixtures.** The harness's automated self-test (requirements 10
    and 21) SHALL add, on `mkdtemp` fixture repositories only, the verdicts listed
    below, each asserting the exit status and that the message names the capability
    or job.
    1. A capability-level `paths` with triggers declaring none, facing an in-job filter
       equal to it: passing.
    2. The same, with the filter missing one entry: failing, naming the entry as
       reference-only.
    3. A trigger-level `paths` that differs from the capability-level list: the
       trigger-level list is the effective set, and the filter is compared with it
       (passing when equal, failing otherwise).
    4. A migrated job with the correct `id`: passing, with no filter list present.
    5. A migrated job whose `id` names another capability, has no `id`, or has a
       non-literal `id`: failing.
    6. A migrated capability whose effective set carries an entry the glob engine
       rejects: failing, in both the capability-level and trigger-level forms.
    7. A shape C job whose dedicated-workflow filter (`on.pull_request.paths`) equals
       the effective set, with the correct `id`: passing; with an unequal filter, or an
       `id` naming another capability: failing, naming the job and, for the filter, the
       reference-only and GitHub-only entries (requirement 28).
    8. A shape C job carrying an equal in-job filter: passing; with an unequal in-job
       filter: failing (requirement 29). A shape C job with an in-job filter in a
       workflow that also declares `on.pull_request.paths`: failing (requirements 17
       and 28).
    9. A capability with neither own nor inherited `paths` and no filter: passing
       (agreement by absence).
    10. A job whose key names capability X and whose `ci-job` `id` is Y: failing (the
        `id` is cross-checked against the job key, not used to attribute the job).

    The fixtures of requirement 21 keep their verdicts, since a capability without a
    capability-level `paths` has an effective set equal to its trigger's own list.
31. **Documentation.** The implementation change SHALL extend the section of
    `docs/ci-reference-format.md` that requirement 23 writes with the effective-set rule
    and the behaviour for a migrated job.
32. **No regression on the repository.** The implementation SHALL pass the harness on
    its own tree with no baseline file and no allow-list at every intermediate merge of
    spec 0283's PR plan (requirement 24 extends to each of them).
33. **Grouped GitHub job (arm 1).** A GitHub job MAY hold several capabilities as
    steps (spec 0047 R1). The harness SHALL accept a job of this form only when it is
    a checkout, then exactly one `ci-job` step with `mode: setup`, then one `ci-job`
    step with `mode: run` per member capability carrying `name: <capability id>`,
    `with: id: <capability id>` and `if: ${{ !cancelled() }}` (so a failing member never
    hides a sibling), then one `cancel-on-failure` step at the end, and
    SHALL fail closed naming the job and the cause otherwise. A member step MAY write its
    `with:` as a flow mapping on one line; the harness reads both forms alike. For such a job it SHALL
    check, per member step, requirements 3, 4, 7 and 27 against the capability the step
    `name` names, and additionally: (a) the members SHALL share node, yq, python and
    apt requirements exactly, and the single setup step SHALL equal those shared
    requirements, with no superset that the GitLab job of a member would lack; (b) at
    most one member SHALL declare a cache; (c) environment SHALL be scoped to the step
    that needs it, never to the job; (d) the members' `install` values SHALL ascend in
    the order `none`, `omit-dev`, `ci` along the steps; (e) requirement 27(a) SHALL be
    evaluated for each run step. A job without a `mode: setup` step is not a grouped job
    and keeps requirements 3, 4, 7 and 27 unchanged. A grouped job whose members share
    no capability-level `paths` is not an error: each step carries its own gate. A grouped
    job MAY carry a job-level `timeout-minutes` as a hang guard for the group; the harness
    does not read it (the limit of a Windows job is the rule of spec 0264 R15 and R18, and a
    Linux job has none required). The node of the setup step is compared with the runtime
    `node@<version>` of each member by major version, so an exact version such as `24.0.0`
    for the Node floor capabilities matches.
34. **Shape D job: selection binding and glob checks (#2475).** A job attributed
    to a capability by its key that does not use `ci-job`, carries no filter and
    sits in one of the four later-stage callees of spec 0287 R1 SHALL be shape D
    when its job-level `if:`, after every run of whitespace is collapsed to one
    space, contains each of the literal operands
    `github.event_name != 'pull_request'`, `inputs.selected == ''` and
    `inputs.selected == 'all'`, and at least one operand of the form
    `contains(inputs.selected, ',<x>,')`. The pull-request-only and
    lane-successor wrappings of spec 0287 R28 keep these four operands, so they
    are shape D as well. The harness SHALL NOT re-check the rest of the
    predicate, whose exact text spec 0287 R9 pins. For a shape D job there is no
    GitHub-side filter list: the selection is computed by the planner of spec
    0287 R28 from the effective path set of the reference, so requirements 12 to
    18 SHALL NOT apply to it, and the comparison of those requirements is
    replaced by two checks.
    - **(a) Selection binding.** The `if:` SHALL carry exactly one `contains`
      operand, and its `<x>` SHALL be the capability the job key names (the
      attribution of the Vocabulary). A `contains` operand naming any other id,
      or two or more `contains` operands, SHALL fail with a non-zero result
      naming the job, each `<x>` found and the capability identifier.
    - **(b) Supported globs.** Requirement 27(b) applies to the capability
      unchanged.

    A job that does not meet every condition of the first sentence (it uses
    `ci-job`, carries a filter, sits in another workflow file, has no `if:`, or
    lacks one of the three fail-open operands or any `contains` operand) is not
    shape D and keeps the verdict of the shape it has, so a plain-step job with
    a path-bearing reference trigger and no predicate still fails as a
    filtered-versus-unfiltered event under requirement 15. A shape D job that
    gains a filter is shape B, never a silent shape D. The GitLab arm is
    unchanged: the generator emits `changes:` from the same effective path set
    (requirement 5), so both engines select a shape D capability from one set,
    the GitHub side through `selected` and the GitLab side through `changes:`.
    The checks are skipped under requirement 20 when the repository holds no
    GitHub workflow artifacts. The harness's automated self-test (requirements
    10 and 21) SHALL add, on `mkdtemp` fixture repositories only, these
    verdicts, each asserting the exit status and that the message names the
    capability or job: a shape D job whose `contains` operand names its own
    capability, with a path-bearing reference trigger: passing; the same job
    whose `contains` operand names another capability: failing (binding); a
    plain-step job with a path-bearing reference trigger and no `if:`: failing
    (requirement 15); a plain-step job with a path-bearing reference trigger
    whose `if:` carries a `contains` operand but lacks one fail-open operand
    (for example `inputs.selected == ''`): not shape D, failing (requirement
    15).

<!-- markdownlint-enable MD029 -->

## Scenarios

**Scenario:** All portable capabilities are in sync across the three sources

```text
Given the reference, the GitHub Actions pipeline, and the GitLab pipeline all
      agree on every portable capability and on the portable set
When the harness runs
Then it passes with no divergence reported and exits with a zero result
```

**Scenario:** Hand-authored setup boilerplate alone is not a divergence

```text
Given a portable capability whose invocation command matches its GitHub
      Actions job's business steps, and whose execution requirements are
      satisfied by that job's hand-authored setup steps (checkout, runtime
      setup, caching, tool installation)
When the harness runs
Then it treats the setup boilerplate as satisfying the requirement by
     presence and equivalence and reports no divergence for that capability
```

**Scenario:** A drifted GitHub Actions business step is rejected

```text
Given a portable capability whose GitHub Actions job business steps no longer
      match the capability's declared invocation command
When the harness runs
Then it fails with a non-zero result naming the diverging capability and the
     GitHub Actions platform
```

**Scenario:** A drifted committed GitLab pipeline is rejected

```text
Given the committed GitLab pipeline no longer matches what deriving from the
      current reference produces
When the harness runs and composes the generator's verification mode
Then it fails with a non-zero result naming the divergence on the GitLab
     platform
```

**Scenario:** The two engines disagree on the portable set

```text
Given a portable capability is exhibited by one engine's pipeline but absent
      from or misattributed in the other engine's pipeline
When the harness runs
Then it fails with a non-zero result naming the mismatched capability and the
     affected platform
```

**Scenario:** An untraceable pipeline job is rejected

```text
Given a pipeline job in either engine whose key is not a reference capability
      identifier and which carries no reserved-name fallback annotation
When the harness runs
Then it fails with a non-zero result naming the untraceable job and its
     platform
```

**Scenario:** An engine-specific exception without evidence is rejected

```text
Given a capability marked engine-specific that carries no exception or whose
      exception states no evidence
When the harness runs
Then it fails with a non-zero result and refuses to treat the absent job as
     expected
```

**Scenario:** An engine-specific capability is expected absent on the other engine

```text
Given a capability marked engine-specific carrying evidence that names one
      engine
When the harness runs
Then it treats the capability as expected to be absent on the engines the
     evidence does not name, requires no generated job for it, and reports no
     divergence
```

**Scenario:** An adopter repository is missing one engine's pipeline

```text
Given an adopter repository that contains the reference and one engine's
      pipeline but not the other engine's pipeline artifacts
When the harness runs
Then it checks only the arms whose engine artifacts are present, does not
     fail on the absent engine, and reports no divergence attributable to its
     absence
```

**Scenario:** A reference-validity violation is rejected

```text
Given the reference declares a capability with a trigger outside the neutral
      vocabulary, a duplicate or missing traceability identifier, a portable
      capability without an invocation command, or a portable capability
      whose command needs an undeclared execution requirement
When the harness runs
Then it fails with a non-zero result naming the offending capability and the
     specific validity rule it violates
```

Requirements 22 (a timing bound) and 23 (a documentation edit) have no scenario:
neither is an observable behaviour of a run. The plan states how each is
verified.

**Scenario:** matching sets in both shapes pass

```text
Given a portable capability whose GitHub job has an in-job filter equal to
      the reference path set of every comparable trigger of the capability
And   a portable capability held by a dedicated workflow whose
      `pull_request` and `push` filters equal the reference path sets of its
      `pull-request` and `push` triggers
When the harness runs
Then it reports no path-filter divergence for either capability
And  its exit status is unaffected by the comparison
```

**Scenario:** reordered, repeated or requoted entries still match

```text
Given a reference path set {A, B} and a GitHub-side filter listing B, A, B
      with some entries quoted and others bare
When the harness runs
Then it reports no divergence, because the sets are equal
```

**Scenario:** a glob forgotten in an in-job filter is rejected

```text
Given a glob was added to the `paths` of a portable capability in the
      reference and not to the in-job filter of its GitHub job
When the harness runs
Then it fails with a non-zero result naming the capability, the GitHub
     platform and "in-job filter"
And  the entry appears under the reference-only list and the GitHub-only
     list is empty
```

**Scenario:** a glob forgotten in a dedicated workflow is rejected

```text
Given a glob was added to the `pull-request` trigger `paths` of a portable
      capability in the reference and not to `on.pull_request.paths` of the
      workflow that holds its job
When the harness runs
Then it fails with a non-zero result naming the capability, the GitHub
     platform and the `pull_request` event
And  the entry appears under the reference-only list
```

**Scenario:** an entry present only on the GitHub side is rejected

```text
Given a glob exists in a GitHub-side filter that the reference path set of
      the capability does not list
When the harness runs
Then it fails with a non-zero result, and the entry appears under the
     GitHub-only list
```

**Scenario:** a different spelling of an equivalent glob is rejected

```text
Given the reference lists `dir/**` and the GitHub-side filter lists
      `dir/**/*` for the same capability
When the harness runs
Then it fails with a non-zero result, listing `dir/**` as reference-only and
     `dir/**/*` as GitHub-only
```

**Scenario:** a negation on the GitHub side is rejected

```text
Given a GitHub-side filter that contains an entry with a leading `!`, or an
      ignore list, for a portable capability
When the harness runs
Then it fails with a non-zero result naming the capability, the GitHub
     platform and the negated or excluded entry
And  it does not skip the capability
```

**Scenario:** an event-specific mismatch on a dedicated workflow is rejected

```text
Given a portable capability whose `pull-request` and `push` triggers declare
      the same paths in the reference, held by a workflow whose
      `on.push.paths` lacks one of them
When the harness runs
Then it fails with a non-zero result naming the capability, the GitHub
     platform and the `push` event
And  the `pull_request` event produces no divergence
```

**Scenario:** an in-job filter cannot match differing per-event sets

```text
Given a portable capability, filtered by an in-job filter, whose
      `pull-request` and `push` triggers declare different path sets
When the harness runs
Then it fails with a non-zero result naming the capability and "in-job
     filter", because a single event-agnostic list cannot equal both sets
```

**Scenario:** a filtered event facing an unfiltered one is rejected

```text
Given a portable capability whose reference trigger declares no `paths`
      while its GitHub-side filter lists globs
When the harness runs
Then it fails with a non-zero result, and the globs appear under the
     GitHub-only list
And  the reverse case (reference lists globs, GitHub side has no filter)
     fails with the globs under the reference-only list
```

**Scenario:** an event declared with paths on one side only is rejected

```text
Given a portable capability whose reference has no `push` trigger
And   the workflow that holds its job declares `on.push.paths`
When the harness runs
Then it fails with a non-zero result naming the capability, the GitHub
     platform and the `push` event
And  the entries appear under the GitHub-only list, the reference-only list
     being empty
And  the reverse case (a reference `push` trigger with `paths`, a workflow
     with no `push` event) fails with the entries under the reference-only
     list
```

**Scenario:** an event declared without paths on one side only is not compared

```text
Given a portable capability whose reference has a `push` trigger without
      `paths`
And   the workflow that holds its job has no `push` event under `on:`
When the harness runs
Then the path-filter comparison reports no divergence for that capability,
     because whether the event is declared at all is not a path comparison
```

**Scenario:** a capability with no filter on either side agrees by absence

```text
Given a portable capability whose comparable triggers declare no `paths`
And   whose attributed GitHub job carries no filter of either shape
When the harness runs
Then the path-filter comparison reports no divergence for that capability
     and prints nothing for it
```

**Scenario:** an undeterminable GitHub-side filter fails closed

```text
Given the job attributed to a portable capability carries two path-filter
      steps
When the harness runs
Then it fails with a non-zero result naming the capability and the cause,
     and does not treat the capability as unfiltered
```

**Scenario:** a path-filter step with several named filters fails closed

```text
Given the path-filter step of a portable capability's job defines two named
      filters, or only a filter whose name is not the capability identifier
When the harness runs
Then it fails with a non-zero result naming the capability and the cause,
     and does not pick a list on its own
```

**Scenario:** an unreadable filter list fails closed

```text
Given the path-filter list of a portable capability's job cannot be read
      (for example it is not a list of strings)
When the harness runs
Then it fails with a non-zero result naming the capability and the cause,
     and does not treat the capability as unfiltered
```

**Scenario:** an in-job filter combined with a workflow-level paths list fails closed

```text
Given the job of a portable capability has an in-job filter
And   the workflow that holds it also declares `on.pull_request.paths`
When the harness runs
Then it fails with a non-zero result naming the capability and the cause,
     because the effective filter is the conjunction of two lists
```

**Scenario:** the failure message names the capability, the platform and the event

```text
Given a mismatch on a portable capability, with one entry only in the
      reference and two entries only on the GitHub side
When the harness runs
Then the message names the capability identifier, the GitHub platform and the
     event (or "in-job filter" with the reference trigger kind compared)
And  it shows a reference-only list with one entry and a GitHub-only list
     with two entries, each clearly labelled
```

**Scenario:** branch and tag filters are not compared

```text
Given a capability whose `branches` or `tag-pattern` differ between the
      reference and the GitHub workflow, and whose path sets are equal
When the harness runs
Then the path-filter comparison reports no divergence
```

**Scenario:** the tree that introduces the comparison passes it

```text
Given the comparison reveals a mismatch on the tree at implementation time
When the implementation change is ready for review
Then that change has corrected the reference `paths` or the GitHub-side
     filter so the harness passes on its own tree, with no baseline file and
     no allow-list
```

**Scenario:** an adopter repository has no GitHub workflow artifacts

```text
Given an adopter repository that holds the reference but no GitHub Actions
      workflow files
When the harness runs
Then the path-filter comparison is skipped like every GitHub-arm check, and
     no divergence is reported for its absence
```

**Scenario:** triggers inheriting a capability-level list match the unmigrated filter

```text
Given a capability with a capability-level `paths` {A, B} and a pull-request
      and a push trigger that declare no `paths`
And   its GitHub job still carries a `dorny/paths-filter` filter {A, B}
When the harness runs
Then it reports no path-filter divergence
```

**Scenario:** a `ci-job` job is bound to its own capability

```text
Given a job keyed `lint-specs` that is a checkout plus
      `uses: ./.github/actions/ci-job` with `id: lint-specs`
And   no filter list on the GitHub side
When the harness runs
Then the `id` and glob checks of requirement 27 pass for that job

Given the same job with `id: lint-markdown`
When the harness runs
Then it fails naming the job, `lint-markdown` and `lint-specs`
```

**Scenario:** a grouped job with equal member setup passes

```text
Given a job holding three capabilities as steps named by their ids, after one
      `mode: setup` step whose node, yq, python and apt equal those of every member
And   install values ordered `none`, `omit-dev`, `ci` and at most one cached member
When the harness runs
Then the checks of requirements 3, 4, 7 and 27 pass for each step
```

**Scenario:** a grouped job with a superset setup is rejected

```text
Given a grouped job whose setup step installs a python that one member does not need
      and whose GitLab job would lack
When the harness runs
Then it fails naming the job and the member
```

**Scenario:** a grouped job step with the wrong name or id is rejected

```text
Given a grouped job whose step `name` is `lint-specs` and whose `id` is `lint-markdown`
When the harness runs
Then it fails naming the job, the step, `lint-markdown` and `lint-specs`
```

**Scenario:** an unsupported glob is rejected at review time

```text
Given a migrated capability whose capability-level `paths` contains an entry
      that scripts/lib/glob-engine.ts does not support
When the harness runs
Then it fails closed naming the capability, the trigger kind and the entry,
     before any runtime gate could run
```

**Scenario:** a plain-step job selected by the planner passes

```text
Given a capability `build` with a pull-request trigger carrying `paths`
And   a job keyed `build` in `_ci-extensions.yml` that uses no `ci-job`, carries
      no filter, and whose `if:` is the lane-successor form of spec 0287 R28
      with `contains(inputs.selected, ',build,')`
When the harness runs
Then it reports no path-filter divergence for `build` (requirement 34)
```

**Scenario:** a selection predicate naming another capability is rejected

```text
Given the same job whose `if:` names
      `contains(inputs.selected, ',lint-specs,')`
When the harness runs
Then it fails naming the job, `lint-specs` and `build`
```

**Scenario:** a plain-step job with no predicate keeps the path-filter verdict

```text
Given a capability with a pull-request trigger carrying `paths`
And   its job uses no `ci-job`, carries no filter and has no `if:`
When the harness runs
Then it fails as a filtered event facing an unfiltered one (requirement 15),
     listing the reference-only entries
```

## Out of scope

- Generating the GitHub Actions pipeline from the reference. This spec builds
  only the checker; it verifies the existing hand-authored GitHub Actions
  pipeline at the step level. The deliberate step-level conformance checking
  (Requirements 3 and 4) is the forward-compatible investment that proves the
  reference faithfully describes the GitHub Actions business steps — the
  precondition for a future sub-spec that will generate the GitHub Actions
  pipeline the way the generator sub-spec generates GitLab. That generation
  is explicitly not in this spec.
- Generating or re-deriving the GitLab pipeline. That belongs to the
  generator sub-spec (`#372`); this harness composes the generator's own
  verification mode (Requirement 5) and never re-implements GitLab generation
  logic.
- Authoring the reference contract and its normative format description.
  Those belong to the reference-contract sub-spec (`#371`); this harness
  checks a reference against that already-defined contract.
- The GitLab knowledge skill and the configuration and parity agents — that
  is the agentic-surface sub-spec (`#374`). This harness is the script the
  parity agent will later operate, not the agent.
- Executing any pipeline on a live engine. The canonical forge remains
  GitHub; the GitLab pipeline is checked in this repository, never run on a
  live GitLab.
- Reading, injecting, or managing any live secret or token. The
  token-bearing engine-specific capabilities (GitLab Pages, Releases) are
  validated only as evidence-backed exceptions; the harness inspects the
  reference and the pipeline definitions, not any live credential, and SHALL
  NOT introduce a token-leak vector. The full security review is performed by
  the implementation team.
- Adding new portable capabilities or changing any existing capability
  definition or trigger. The harness checks the reference; it does not edit
  it.
- The exact checker command name, the YAML extraction mechanics, and the
  internal comparison shape — design choices for this sub-spec's PLAN stage.
  The traceability extraction expressions the harness relies on are pinned in
  the normative format description (contract C2).

- The `branches` and `tag-pattern` filters, and the `scheduled` and `manual`
  trigger kinds. A comparison of them, if ever wanted, is a separate ticket
  (requirement 19).
- Trigger-set conformance beyond `paths`: whether the GitHub workflow
  declares an event, without a path filter, for which the reference declares
  no trigger of the matching kind, or the reverse. The comparison covers path
  lists on the comparable events only; an event declared on one side only is
  a divergence solely when it carries `paths` there (requirement 15).
- The wiring of the in-job filter: whether each business step of the job is
  gated by a condition that consumes the filter's output. A filter whose
  output nothing consumes passes the comparison. If that wiring is wanted as
  a guarantee, it is a separate ticket.
- The GitLab arm. It is composed from the generator's verification mode
  (requirement 5) and the path-filter comparison leaves it unchanged.
- Any change to the CI reference format, including a new field, and any
  change to `scripts/build-ci.sh`.
- The comparison of the cache-key lists (`hashFiles(...)` and key-file
  lists), which keep their present treatment (requirement 19).
- Glob-semantic equivalence: a judgement that two different spellings select
  the same files (requirement 13).
- Deciding, in this spec, which side of an existing mismatch is right.
  Requirement 24 requires the implementation change to resolve each one; which side
  to correct belongs to the plan and to the implementation review.
- The checker's language and form. The harness is the bash script
  `scripts/check-ci-parity.sh` today and may be its TypeScript port (spec
  0215 sub-spec I2, issue #1339); the requirements bind whichever form is the
  harness at the time.
- Converting the shape D jobs of requirement 34 to `ci-job`, any Taskfile
  change, and the text of the selection predicate itself, which spec 0287 R28
  owns.
- The edit of `docs/ci-reference-format.md`, which is part of the
  implementation change (requirement 23), not of this spec-PR.

## Open questions

- None. All qualification decisions are resolved. The harness is registered as
  a portable capability (Requirement 11) — symmetric with the generator's own
  drift gate and avoiding a semantically invalid engine-specific exception for
  a portable shell-and-yq checker that GitLab can run — so its implementation
  will describe the harness in the reference and regenerate the GitLab
  pipeline, and it gracefully checks only the engine arms whose artifacts are
  present. It checks reference-to-GitHub-Actions conformance at the
  business-step level (Requirements 3 and 4), composes the generator's
  verification mode for reference-to-GitLab conformance (Requirement 5), and
  fails closed on cross-engine, traceability, reference-validity, and
  evidence violations.
