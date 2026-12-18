---
id: "0325"
slug: test-selection-import-closure
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2415
version: 1.0.0
---

# Test selection by import closure

## Intent

On a pull request, a Linux suite should run when a change can reach it and not otherwise. Today the decision is a hand-written `paths:` glob list per capability that grew wide for safety: the Windows launcher shards `windows-crewrig-launcher-b` and `-c` ran on about 85 % of 39 sampled pull-request runs, a macOS-only change (#2411) paid 383 s of launcher suite, and the selection grain is the whole suite even when one of its 40 test files is affected. This spec makes the heavy Linux capabilities select by a computed import closure of their tests, with a fail-safe set that selects everything, narrows a suite to the affected test files, lets the pre-push hook choose the same capabilities as CI, and measures every wrong skip against the daily Exhaustive Run. It is child #2415 of epic #2413 (evidence there: a median pull-request run costs 71 runner-minutes, 36 of them Windows). It cuts Linux runner-minutes and prepares Windows filtering (#2416); it cannot alone bring a pull-request run under five minutes, because the Windows floor of the epic stays.

## Requirements

1. **R1 (scope and opt-in).** Selection by closure SHALL apply only to a capability whose id does not start with `windows-`, on `pull_request` events only; `push`, `schedule` and `workflow_dispatch` keep today's behaviour exactly (on `push` every job runs unfiltered: the push trigger inherits no capability `paths:` in `scripts/lib/ci-parity/reference-read.ts`, `selectionPredicate` in `scripts/lib/ci-paths-gate/plan.ts` runs every job on a non-pull-request event, spec 0309 R6, spec 0287 R28), so the closure decision never applies to them, and `windows-*` selection is out of scope because it is a pre-merge coverage change that waits for the merge-queue decision of #2416. A capability opts in by an optional reference field `select: {mode: closure, reads: [<glob>, ...]}` in its entry of `ci/capabilities/*.yml`, read through `scripts/lib/ci-parity/reference-read.ts` (the field name is fixed by the PLAN if it finds a clash). Its `paths:` stays the conservative superset that keeps driving the GitLab `changes:` lists and `cache.files` and the glob decision of a capability that does not opt in; a capability that does not opt in keeps the glob decision, and a capability without `paths:` stays always-run unless it opts in. The PLAN SHALL decide each opt-in with evidence from the replay of R11(b): the heavy Linux suites below are candidates, not a mandatory list, and a capability opts in only when that replay shows no miss for it; running more often than today is accepted. Candidates: `crewrig-launcher-ts`, `crewrig-launcher-ts-b`, `crewrig-extension-ts`, `setup-oracle`, `setup-differential`, `setup-modules-ts`, `golden-regen-base`, `golden-regen-setup`, `golden-regen-skills`, `mempalace`, `install-ts`, `build-components-ts`, `extension-builders-ts`, `skill-scripts-ts` and `e2e`. Acceptance: a test proves an opted-in capability follows R3 to R7 on `pull_request`, that on `push` the capability is decided exactly as today, and that a capability without `select` is decided exactly as today.
2. **R2 (the graph).** The entries of a capability SHALL be the files reached by the Taskfile closure of `task ci:<id>` (`scripts/lib/ci-push/closure.ts`, extended to expand `scripts/tests/*.test.ts`-style glob arguments and to include the `scripts/*.ts` check scripts the task runs); a capability with no entry keeps the glob decision. The closure of an entry is the transitive set of files reached by three kinds of edge from each file. (a) Every relative import specifier, resolved against the importing file: static `import ... from`, `export ... from`, side-effect `import "x"`, `import("x")` and `require("x")` with a single string literal; a bare specifier (`node:*`, an npm package) is external and covered by the lockfile rule of R5. (b) Every string literal ending in `.ts`, `.js`, `.mjs`, `.cjs`, `.sh` or `.py` that names an existing file under `scripts/` or `hooks/`, as a repository path, as a path relative to the file, or by basename (all files carrying that basename), which captures spawned scripts and hooks. (c) The declared edges of R4. The builder SHALL be an in-repo lexical scanner with no new dependency and no parser framework; it MAY over-approximate (a specifier in a comment adds an edge, the safe direction) and SHALL NOT under-approximate silently. A relative import that does not resolve to a file of the head tree selects, locally, every capability whose closure holds the importing file (R5 explains why this is not global). Acceptance: fixtures prove each edge kind, glob expansion, basename edges, a comment-only specifier adding an edge, and the local selection on an unresolvable import.
3. **R3 (opaque sites and the guard).** An opaque site is a call `import(<arg>)` or `require(<arg>)` in executable position whose argument is not a single string literal; `typeof import("node:fs")` and `import type` in a type position are not opaque sites, and neither is a literal call. An opaque site carries a declaration on its own line or the preceding line, `// test-select: loads <glob>[, <glob>]`, whose globs become edges of the file. An undeclared opaque site reachable from an entry selects that capability on every pull request (fail safe). A new governance check, wired as a check and a self-test capability per spec 0281, SHALL reject an undeclared opaque site and a relative import specifier that resolves to no file, under `scripts/` and `hooks/`, so the graph stays complete and the local rule of R2 is a second net, not the only one; the prototype found about 10 to 20 real sites (for example `scripts/lib/service/backend.ts`, `scripts/lib/setup/steps-mcp.ts`, `scripts/lib/require-dependency.ts`, `scripts/lib/yq-accessors/load.ts`) where a naive regex counted 84 by matching comments and type positions. Acceptance: fixtures cover a declared site, an undeclared site (capability selected, guard fails), an unresolvable relative import (guard fails), a `typeof import(...)` that is ignored, and a site in a comment.
4. **R4 (data dependencies).** A file MAY declare `// test-select: reads <glob>[, <glob>]`, and a capability MAY declare `reads:` globs in its `select` block that apply to every entry. A changed file that matches a reads glob of a file in an entry's closure, or of the capability, selects the capability. Lesson to record: `artifacts/core/**` alone drives 89 of the 150 data-glob hits of the launcher suites (mostly skill text edits), so inheriting the broad `paths:` data globs would erase the gain; the PLAN SHALL narrow the declared reads per test file for the heavy suites and record the evidence. Before a capability opts in, the PLAN SHALL record a data-read audit of its test files (which repository files they read beyond imports). Acceptance: a fixture where a data file selects only the declaring suite, and the PLAN's evidence table for the launcher suites.
5. **R5 (decision and fail-safe set).** On `pull_request` an opted-in capability SHALL be selected iff the fail-safe set holds, or an undeclared opaque site is in its closure (R3), or a changed file is in the closure of one of its entries or matches a reads glob (R4), or its own definition changed (R6). The fail-safe set selects every Linux capability, so `selected=all`: a changed `package.json` or `package-lock.json`; a changed file under `.github/workflows/` or `.github/actions/` (not `.github/skills/` or `.github/agents/`, which are built components); a changed file of the selection machinery (the graph builder and selection library, `scripts/ci-paths-gate.ts`, `scripts/lib/ci-paths-gate/**`, `scripts/lib/ci-push/closure.ts`, `scripts/lib/taskfile-tree.ts`, `scripts/lib/glob-engine.ts`, `scripts/lib/ci-parity/reference-read.ts`), whose exact list lives in one place and is tested to cover the library's own imports; a diff that cannot be computed (fail open of spec 0283 R6); a builder that throws (the `--all` fail open of spec 0287 R28). The `selected` output contract of spec 0287 R28 and its predicates SHALL stay unchanged: only how `paths-plan` computes the decision changes. The unresolvable import of R2 is deliberately local and not global, deviating from the wording of #2415 ("any file the builder cannot resolve selects everything"): a global rule lets one stale specifier disable selection for every pull request until someone fixes it, while the local rule already selects every suite that could execute the stale line; the user kept the local rule at the SPECS gate of 2026-12-18. Acceptance: one fixture changeset per item of the set and one for the local rule, in `mkdtemp` git repositories, each asserting `all` or the exact selection.
6. **R6 (attribution of definition changes).** A change to `ci/capabilities/*.yml`, `taskfiles/**` or `Taskfile.yml` SHALL select the opted-in capabilities whose reference entry, or whose Taskfile closure text, differs between the base and the head tree, and every capability when the base version cannot be read; it is not part of the fail-safe set. Measured over the last 150 first-parent commits of `main` (up to 7fc5baa26), 43 touched a capability, taskfile, workflow, action or package file but only 18 touched a workflow, an action or `package*.json`, so selecting all on every CI-definition change would erase the gain on about 29 % of pull requests. Acceptance: a fixture changing one capability entry selects only that capability, one changing a shared task selects the capabilities whose closure text moved, and one with an unreadable base selects `all`.
7. **R7 (file grain).** For an opted-in capability whose task runs `node --test <files>`, the job SHALL run only the selected entry files on a pull request; the non-test commands of the task always run. With no selection input (push, local, full run, pre-push without a changeset) the task SHALL run all its files, byte-identical to today, and when the capability is selected but no entry file is selected (R6 attribution, an undeclared opaque site or a capability-level `reads:` glob can select it with no affected test file), the job SHALL run all its files. The mechanism is chosen by the PLAN. Acceptance: a test shows the file list narrowed on a fixture changeset, unchanged without input, and widened to all on an empty selection.
8. **R8 (job-level agreement).** Later-stage jobs keep skipping through `if:` on `selected` (spec 0287 R28). The member runtime gate inside `ci-job` (`ci-paths-gate.ts --capability <id>`) SHALL compute, for an opted-in capability, the same decision with the same library, so a grouped job selected for member A does not run unselected member B. Gate-stage anchors (spec 0287 R3) are out of scope. Acceptance: a test over fixture changesets proves `paths-plan` and the runtime gate agree for every opted-in capability.
9. **R9 (pre-push, one decider).** `ci:pre-push` (spec 0279 R8) SHALL take its capability decision from the same selection library as `paths-plan` (one decider). For a capability that has not opted in the library returns the glob decision of spec 0279 R8(c) unchanged, so the hook and CI agree on every fast-tier capability for one changeset; a fast-tier capability that opts in (the PLAN names candidates, if any, with test entries) is decided by closure in both places. The heavy suites stay outside the hook (spec 0279 R10). Spec 0279 R8(c) is owned by #2414: this requirement is the dependency, and the implementation PR of #2415, rebased after #2414 merges, SHALL amend 0279 R8(c) in one sentence pointing at the selection library. Acceptance: on one fixture changeset, for every fast-tier capability, the hook and the library give the same decision.
10. **R10 (miss metric).** A job of this spec, triggered by `workflow_run` on completion of the Exhaustive Run workflow (`.github/workflows/changeset-coverage.yml`, spec 0147 R21 and R22), SHALL compute, for each failing Linux capability of that run, whether the selection applied to the diff from the head sha of the last successful Exhaustive Run to this run's head sha would have selected it; a failing, not-selected capability is a miss. The diff spans every merge of the window, and the selection grows with the diff, so a capability that this diff does not select would not have been selected by any single pull request of the window: the count is a lower bound of the per-pull-request misses, never an overstatement. It SHALL publish the count and the rate in the job summary and as a JSON artifact, the rate becomes a tracked metric, a miss never fails the run (report, not gate), and an error of the job itself fails loudly. If the Exhaustive Run does not expose per-capability outcomes, the PLAN proposes the minimal change to that workflow and tells the coordinator first, because #2416 owns its schedule and budget; the text of spec 0147 is not amended. Acceptance: a fixture run with one selected and one not-selected failure reports one miss and a rate, and a failing job fixture exits non-zero.
11. **R11 (evidence before the switch).** Before the authority switch the PR SHALL carry: (a) the fixture tests of R2 to R6; (b) a historical replay, a committed test or a committed evidence table chosen by the PLAN, in which every real failing Linux step of the sample of #2413 (cancelled runs with a real failing step since 2026-12-01) and every red `main` push of that window, replayed against its pull-request diff, is selected, any miss being fixed by a declaration; (c) a measurement of runner-minutes per pull-request run of `Build & Validate` (Linux and Windows split) and of the share of runs that run each heavy Linux suite, on at least 30 runs before and 30 after, with run ids, on the run-outcome metric of #2414 once merged and until then the same definition computed from `gh api` job timings. Projection of the prototype replay on 150 commits (share of commits selecting the suite; glob is today, closure is the import closure only, closure+data adds the capability's non-code `paths:` globs as reads):

| Capability | glob | closure | closure+data |
|---|---|---|---|
| `crewrig-launcher-ts` / `-b` | 82 | 41 | 70 |
| `setup-oracle` | 74 | 40 | 40 |
| `golden-regen-*` | 86 | 42 | 74 |
| `mempalace` | 43 | 40 | 41 |
| `e2e` | 28 | 41 | 48 |
| `setup-modules-ts` | 18 | 42 | 42 |
| `install-ts` | 12 | 40 | 40 |
| `extension-builders-ts` | 17 | 42 | 42 |
| `packaging-modules-ts` | 16 | 40 | 40 |
| `release-driver-modules-ts` | 6 | 39 | 39 |
| `release-framework-modules-ts` | 6 | 41 | 41 |
| `model-ci-tooling-ts` | 6 | 40 | 40 |

For `e2e`, `setup-modules-ts`, `install-ts`, `extension-builders-ts`, `packaging-modules-ts`, `release-*-modules-ts` and `model-ci-tooling-ts` the closure selects more often than today's globs, a sign that the globs miss transitive dependencies or that basename edges over-approximate: the PLAN SHALL classify each, and closure selection MAY run a suite more often than today, which is accepted, but such a capability opts in only if the PLAN justifies it (R1). Acceptance: the PR reports each of (a) to (c) and a miss in (b) blocks the switch.
12. **R12 (rejected alternatives and the riskiest decision).** Rejected: an esbuild metafile, because esbuild is a devDependency, so `paths-plan` (installed `--omit-dev`) would need the full install (about 30 s more per run), a bundler metafile has no edge for spawned scripts or read data, and bundling fails on some non-literal imports; the TypeScript compiler API, because `typescript` is pinned at 7.0.2 (the native port), a second resolver with a heavier install adds no edge the lexical scan misses for erasable-syntax TypeScript with explicit `.ts` specifiers (spec 0238); narrowing the hand-written globs, the status quo that grew wide and carries no proof of completeness; a build system (Bazel, Nx, Turborepo), a new framework, rejected by spec 0283 R8. Devil's advocate: replacing a hand-written superset with a computed graph means a wrong skip is a silent hole, a suite not run is a regression not seen. The residual hole is an undeclared data read: a test that reads a repository file no edge or `reads` glob covers is an under-approximation that no static guard catches. Mitigations: R4 requires a per-capability data-read audit recorded before opt-in, a capability-level `reads:` inherited from `paths:` stays conservative by default, and the replay and the miss metric below catch what remains; the PLAN MAY add a cheap static heuristic that flags literal repository paths passed to fs reads in test files not covered by a `reads` declaration. Other mitigations: opt-in per capability, the fail-safe set of R5, the undeclared-opaque guard of R3, the replay of R11 before the switch, `push` to `main` (every job unfiltered) and the daily Exhaustive Run still running everything, and the miss metric of R10. Acceptance: the PR that switches authority records the replay result and the shadow disagreements, each classified.
13. **R13 (phasing and owned amendments).** PR-0 is this spec. PR-1 is the builder, library, guard, fixtures and the closure decision computed in shadow beside the authoritative glob decision (both logged) with the replay of R11. PR-2 switches authority for the opted-in capabilities, amends spec 0283 R6 in place (its sentence "semantics SHALL equal today's filter" no longer holds for an opted-in capability on `pull_request`; version bump and trace, ADR-0029) and amends 0279 R8(c) once #2414 has merged. PR-3 is the file grain of R7 and the miss job of R10. Each PR is reversible and CI-green. Specs 0287 and 0147 are owned by #2416 and SHALL NOT be amended here: the `selected` contract is unchanged. Disagreements between closure and glob are expected by design, so the shadow period is not the zero-disagreement rule of spec 0283 R9: PR-2 needs zero misses on the replay of R11 plus N shadow runs whose every disagreement is classified, N set by the PLAN. Acceptance: each PR states which requirements it delivers and the amendments of 0283 and 0279 appear only in PR-2.

## Scenarios

**Scenario:** A shared lib file selects only what imports it

```text
Given an opted-in suite whose closure does not hold scripts/lib/service/x.ts
When a pull request changes only that file
Then the suite is not selected, and a suite whose closure holds it is selected with only its affected test files.
```

**Scenario:** A lockfile selects everything

```text
Given any pull request that changes package-lock.json
When paths-plan runs
Then selected is all.
```

**Scenario:** A stale import is local

```text
Given a file imports ./gone.ts, which does not exist, and only suite A reaches that file
When a pull request changes that file
Then suite A is selected and suites that do not reach it are decided normally.
```

**Scenario:** An undeclared opaque site fails safe and fails the guard

```text
Given a file reachable from suite A calls import(name) with no test-select comment
When a pull request changes any file
Then suite A is selected, and the governance check fails naming the file and line.
```

**Scenario:** A miss is reported, not gated

```text
Given the Exhaustive Run fails on a capability the selection would not have chosen for the diff since the last green run
When the miss job runs
Then it records one miss and the rate, and the Exhaustive Run result is unchanged.
```

**Scenario:** The base is unreadable

```text
Given a pull request that changes a capability entry whose base version cannot be read
When the selection runs
Then selected is all.
```

## Out of scope

- `windows-*` selection and any change of pre-merge Windows coverage (#2416); the merge queue and the CI time budget.
- Selection on `push`, `schedule` and `workflow_dispatch`; GitLab `changes:` and `cache.files` stay driven by `paths:`.
- Amending specs 0287 and 0147, and the schedule or budget of the Exhaustive Run (#2416); gate-stage anchors.
- Offloading tests to workstations, rebalancing the Windows lanes, profiling the launcher suites.

## Open questions

Closed at the SPECS gate of 2026-12-18 (user approval, recorded on #2415):

- An unresolvable relative import selects locally (R2, R5), not everything; the guard of R3 rejects it before merge.
- The shadow period before PR-2 is zero misses on the replay plus N shadow runs with every disagreement classified, N set by the PLAN (R13).
- The declaration comments are `// test-select: loads <glob>[, <glob>]` (R3) and `// test-select: reads <glob>[, <glob>]` (R4).
