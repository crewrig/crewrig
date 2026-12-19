---
id: "0325"
slug: test-selection-import-closure
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2415
version: 2.1.0
---

# Test selection by import closure

## Intent

On a pull request, a suite should run when a change can reach it and not otherwise. Today the decision is a hand-written `paths:` glob list per capability that grew wide for safety: the Windows launcher shards `windows-crewrig-launcher-b` and `-c` ran on about 85 % of 39 sampled pull-request runs, and a macOS-only change (#2411) paid 383 s of launcher suite. This spec delivers the measuring half of the fix and changes no job decision: a computed import closure of each capability's tests, a guard that keeps that graph complete, a shadow decision logged by `paths-plan` for every capability beside the authoritative glob decision, the replay evidence, and the glob gaps the evidence measured, four of which it repairs. It is child #2415 of epic #2413 and was scoped to this shadow-only delivery on 2026-12-18 (option B, chosen by the user through the epic coordinator, recorded on #2415, v2-F4). The evidence of #2413 is a median pull-request run of 64.7 raw runner-minutes (35.0 Linux, 31.8 Windows, medians of each series, on 50 runs, raw job time, the #2414 definition). Giving the closure authority, one ADR-0030 tier at a time, plus file grain and a miss metric, follows in #2432; the remaining glob gaps in #2431. This spec alone cuts no runner-minute and cannot bring a pull-request run under five minutes.

## Requirements

1. **R1 (scope and shadow).** On `pull_request` only, `paths-plan` SHALL compute, for every capability that has a Taskfile entry (Linux and `windows-*` alike), a shadow decision by closure and log it in a `shadow` block of its output beside the authoritative glob decision; `selected` is computed and emitted exactly as today. A capability may carry a reference field `select: {mode: shadow, reads: [<glob>, ...]}` in its entry of `ci/capabilities/*.yml`, read through `scripts/lib/ci-parity/reference-read.ts`; `mode: closure` SHALL be refused by the reference validation until #2432, and a capability without `select` is shadowed with the reason `unaudited`. `push`, `merge_group`, `schedule` and `workflow_dispatch` are decided exactly as today and get no shadow decision: on `push` every job runs unfiltered, the push trigger inherits no capability `paths:` in `scripts/lib/ci-parity/reference-read.ts`, and `selectionPredicate` in `scripts/lib/ci-paths-gate/plan.ts` runs every job on a non-pull-request event, within the exemption list of spec 0309 R6 and spec 0287 R28 (s2-F3). `selected` SHALL be byte-identical to today's output for every changeset, except for the effect of the glob additions of R14 on `paths:`; those may select `e2e`, `extension-builders-ts` and `skill-scripts-ts` more often, which is accepted because it only adds runs (v2-F5). `paths:` stays the glob decision and keeps driving the GitLab `changes:` lists and `cache.files`. The audited opt-in candidates are `crewrig-launcher-ts`, `crewrig-launcher-ts-b`, `crewrig-extension-ts`, `setup-oracle`, `setup-differential`, `setup-modules-ts`, `golden-regen-base`, `golden-regen-setup`, `golden-regen-skills`, `mempalace`, `install-ts`, `build-components-ts`, `extension-builders-ts`, `skill-scripts-ts`, `e2e` and the `windows-*` launcher, extension, setup and build-components capabilities named by the PLAN; confirming each as authoritative is #2432 (s2-F1). Acceptance: a test proves that on `pull_request` every capability with an entry gets a shadow decision, including a `windows-*` one, that `mode: closure` is refused, that on `push` and `merge_group` there is no shadow block and the decision is as today, and that `selected` is unchanged by the shadow computation.
2. **R2 (the graph).** The entries of a capability SHALL be the files reached by the Taskfile closure of `task ci:<id>` (`scripts/lib/ci-push/closure.ts`, extended to expand `scripts/tests/*.test.ts`-style glob arguments and to include the `scripts/*.ts` check scripts the task runs; for `windows-*` the tasks of `taskfiles/ci/windows*.yml`); a capability with no entry keeps the glob decision as its shadow decision. The closure of an entry is the transitive set of files reached by three kinds of edge from each file. (a) Every relative import specifier, resolved against the importing file: static `import ... from`, `export ... from`, side-effect `import "x"`, `import("x")` and `require("x")` with a single string literal, where `require` resolves with Node CommonJS probing (the path, `.js`, `/index.js`); a bare specifier (`node:*`, an npm package) is external and covered by the lockfile rule of R5. (b) Every string literal ending in `.ts`, `.js`, `.mjs`, `.cjs`, `.sh` or `.py` that names an existing file under `scripts/`, `hooks/` or `artifacts/**`, resolved first as a repository path, then relative to the file, and by basename (all files carrying that basename) only when neither resolves (v1-F5); a `${...}` in a template literal counts as `*`. This captures spawned scripts and hooks. (c) The declared edges of R4. The builder SHALL be an in-repo lexical scanner with no new dependency and no parser framework; it MAY over-approximate (a specifier in a comment adds an edge, the safe direction) and SHALL NOT under-approximate silently. A relative import that does not resolve to a file of the head tree selects, in the shadow decision, every capability whose closure holds the importing file (R5 explains why this is not global). Acceptance: fixtures prove each edge kind, glob expansion, the literal-then-basename order, `${...}` as `*`, CommonJS probing, a comment-only specifier adding an edge, `windows-*` entries, and the local selection on an unresolvable import.
3. **R3 (opaque sites and the guard).** An opaque site is a call `import(<arg>)` or `require(<arg>)` in executable position whose argument is not a single string literal; `typeof import("node:fs")` and `import type` in a type position are not opaque sites, and neither is a literal call. An opaque site carries a declaration on its own line or the preceding line, `// test-select: loads <glob>[, <glob>]`, whose globs become edges of the file. An undeclared opaque site reachable from an entry puts that capability in the shadow selection on every pull request (fail safe). A new governance check, wired as a check and a self-test capability per spec 0281, SHALL reject an undeclared opaque site and a relative import specifier that resolves to no file, in every tree the graph scans (`scripts/`, `hooks/` and `artifacts/**`, v1-F6), so the graph stays complete and the local rule of R2 is a second net, not the only one; the prototype found 40 real sites where a naive regex counted 84 by matching comments and type positions. Acceptance: fixtures cover a declared site, an undeclared site (capability in the shadow selection, guard fails), an unresolvable relative import (guard fails), a site under `artifacts/**`, a `typeof import(...)` that is ignored, and a site in a comment.
4. **R4 (data dependencies).** A file MAY declare `// test-select: reads <glob>[, <glob>]`. A `select` block SHALL carry a `reads:` key, a list of globs that apply to every entry of the capability, and `reads: []` is allowed; a `select` block without the key is invalid, and no default is inherited from `paths:` (v1-F1, s2-F4). A changed file that matches a reads glob of a file in an entry's closure, or of the capability, puts the capability in the shadow selection. Lesson to record: `artifacts/core/**` alone drives 89 of the 150 data-glob hits of the launcher suites (mostly skill text edits), so inheriting the broad `paths:` data globs would erase the gain; the PLAN SHALL narrow the declared reads per test file for the heavy suites. Before a capability carries `select`, the PLAN SHALL record a data-read audit of its test files (which repository files they read beyond imports), and the governance check of R3 MAY warn, without failing, on a literal repository path passed to an fs read in a test file that no `reads` declaration covers. Acceptance: validation rejects a `select` without `reads:` and accepts `reads: []`, a fixture where a data file selects only the declaring suite, and the audit committed with the PR.
5. **R5 (shadow decision and fail-safe set).** On `pull_request` the shadow decision of a capability SHALL select it iff the fail-safe set holds, or an undeclared opaque site is in its closure (R3), or a changed file is in the closure of one of its entries or matches a reads glob (R4), or its own definition changed (R6). The fail-safe set makes the shadow `selected` equal `all`, for Linux and `windows-*` capabilities alike: a changed `package.json` or `package-lock.json`; a changed file under `.github/workflows/` or `.github/actions/` (not `.github/skills/` or `.github/agents/`, which are built components); a changed file of the selection machinery (the graph builder and selection library, `scripts/ci-paths-gate.ts`, `scripts/lib/ci-paths-gate/**`, `scripts/lib/ci-push/closure.ts`, `scripts/lib/taskfile-tree.ts`, `scripts/lib/glob-engine.ts`, `scripts/lib/ci-parity/reference-read.ts`), whose exact list lives in one place and is tested to cover the library's own imports; a diff that cannot be computed; a builder that throws. The shadow computation SHALL never change `selected` and SHALL run only after `selected` is written, so it adds at most its timeout to `paths-plan` and the value of `selected` never depends on it; a job output is published only when its job ends, so when `paths-plan` is the last gate job the shadow delays the later stages by at most the timeout (v3-F2): a throw sets `shadow.error`, and a computation that exceeds the timeout, fixed by the PLAN from the wall time of the scan measured on `main` and recorded in the evidence, sets `shadow.error` to `timeout` and abandons the shadow (v2-F3). The `selected` output contract of spec 0287 R28 and its predicates stay unchanged. The unresolvable import of R2 is deliberately local and not global, deviating from the wording of #2415 ("any file the builder cannot resolve selects everything"): a global rule lets one stale specifier disable selection for every pull request until someone fixes it, while the local rule already selects every suite that could execute the stale line; the user kept the local rule at the SPECS gate of 2026-12-18. Acceptance: one fixture changeset per item of the set (asserted for a Linux and a `windows-*` capability) and one for the local rule, in `mkdtemp` git repositories, each asserting `all` or the exact shadow selection, and a fixture where a throw and a timeout leave `selected` untouched and set `shadow.error`.
6. **R6 (attribution of definition changes).** In the shadow decision, a change to `ci/capabilities/*.yml`, `taskfiles/**` or `Taskfile.yml` SHALL select the capabilities whose reference entry, or whose Taskfile closure text, differs between the base and the head tree, and every capability when the base version cannot be read; it is not part of the fail-safe set. Measured over the last 150 first-parent commits of `main` (up to 7fc5baa26), 43 touched a capability, taskfile, workflow, action or package file but only 18 touched a workflow, an action or `package*.json`, so selecting all on every CI-definition change would erase the gain on about 29 % of pull requests. Acceptance: a fixture changing one capability entry selects only that capability, one changing a shared task selects the capabilities whose closure text moved, and one with an unreadable base selects `all`.
7. **R7 — removed** (see #2432): file grain moved there.
8. **R8 — removed** (see #2432): job-level agreement moved there.
9. **R9 — removed** (see #2432): pre-push reuse moved there.
10. **R10 — removed** (see #2432): the miss metric moved there.
11. **R11 (evidence).** The PR SHALL carry: (a) the fixture tests of R2 to R6; (b) a historical replay, a committed test or a committed evidence table, in which every real failing heavy Linux step of the sample of #2413 (cancelled runs with a real failing step since 2026-12-01) and every red `main` push of that window, replayed against its diff, ends in exactly one of four outcomes: selected by the shadow decision; fixed by a declaration (a `loads` or `reads` line, or a `select` entry); not attributable, meaning the failure reproduces on the base tree without the diff, with the run id of that reproduction (v2-F1); or not reproducible, meaning a later run of the same capability on a tree that still holds the diff passed, with the run ids of the failure and of that pass, so the failure cannot be a deterministic effect of the diff; an unclassified failing step is not accepted; (c) the measurement of runner-minutes per run before and after moves to #2432. The projection of the prototype replay on 150 commits below (share of commits selecting the suite; glob is today, closure is the import closure only, closure+data adds the capability's non-code `paths:` globs as reads) is a projection, not a delivered measurement:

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

For `e2e`, `setup-modules-ts`, `install-ts`, `extension-builders-ts`, `packaging-modules-ts`, `release-*-modules-ts` and `model-ci-tooling-ts` the closure selects more often than today's globs, a sign that the globs miss transitive dependencies or that basename edges over-approximate: the PLAN SHALL classify each, and R14 repairs the gaps that fit this PR. Acceptance: the PR reports (a) and (b) with every failing step classified, and the glob gaps it measured.
12. **R12 (rejected alternatives and the riskiest decision).** Rejected: an esbuild metafile, because esbuild is a devDependency, so `paths-plan` (installed `--omit-dev`) would need the full install (about 30 s more per run), a bundler metafile has no edge for spawned scripts or read data, and bundling fails on some non-literal imports; the TypeScript compiler API, because `typescript` is pinned at 7.0.2 (the native port), a second resolver with a heavier install adds no edge the lexical scan misses for erasable-syntax TypeScript with explicit `.ts` specifiers (spec 0238); narrowing the hand-written globs, the status quo that grew wide and carries no proof of completeness; a build system (Bazel, Nx, Turborepo), a new framework, rejected by spec 0283 R8. Devil's advocate: a computed graph that later has authority makes a wrong skip a silent hole. The residual risk is an undeclared data read, a test that reads a repository file no edge or `reads` glob covers: an under-approximation no static guard catches, which in this spec misleads only the shadow log, never a job decision. Mitigations: shadow only, so no coverage changes (`selected` stays the glob decision); `merge_group` (ADR-0030 queue) and `push` run everything; the undeclared-opaque guard of R3; the per-capability data-read audit and the warning heuristic of R4; and the replay of R11. Acceptance: the PR records the replay result and the shadow disagreements, each classified.
13. **R13 (phasing).** This spec is delivered in one implementation PR (PR-1): the builder, library, guard, fixtures, the shadow decision beside the glob decision, the replay of R11 and the glob repairs of R14. Authority per ADR-0030 tier, the amendments of spec 0283 R6 and spec 0279 R8(c), file grain, job-level agreement, pre-push reuse and the miss metric are #2432 and are not amended here; specs 0287 and 0147 are not amended either (owned by #2420 and #2421), and the `selected` contract is unchanged. Disagreements between closure and glob are expected by design, so the shadow is not the zero-disagreement rule of spec 0283 R9; #2432 sets its own entry criteria. PR-1 is reversible by a revert and CI-green. R15 (#2453) is delivered by its own implementation PR and, like PR-1, amends only this spec. Acceptance: the PR states which requirements it delivers and amends no other spec.
14. **R14 (glob gap repairs).** Where the evidence of R11 shows a capability's `paths:` missing a real static dependency of its tests, the PR SHALL add the missing paths to that capability's `paths:`, for `mempalace`, `e2e`, `extension-builders-ts` and `skill-scripts-ts`; the glob gaps of the other capabilities, including the spawn edges the lexical scan reads from string literals, are #2431. Acceptance: for each of the four capabilities a fixture or the committed gap listing shows each added path to be in the closure of an entry and absent from the former `paths:`.
15. **R15 (pattern scans).** A suite that builds its own file list (`git ls-files`, then a directory or regex filter) is skipped at pull-request time when its capability `paths:` miss the scanned files, while `merge_group` selects everything and fails it (run 50385136465 ejected PR #2452 this way). The #2431 detector sees import edges, audited `select.reads` and wildcard literals, not this; #2453 closes the class, and #2477 (narrowing wildcard `select.reads`) depends on it.
    - (a) **Directive.** A file MAY declare `// test-select: scans <glob>[, <glob>]`: the tracked files it enumerates by pattern (through `git ls-files`, `git ls-tree` or a tree walk) and whose existence, size or content a suite asserts or copies. Line-comment, placeholder, space and malformed-marker rules are those of `loads` and `reads` (R3, R4). For the shadow decision a `scans` glob is a data read exactly like a `reads` glob (R4, R5). The governance check of R3 SHALL reject a `scans` glob that `scripts/lib/glob-engine.ts` does not support or that matches no tracked file, as it does for `reads`.
    - (b) **Authoritative cover.** For every capability that has a pull-request `paths:`, and every file of its closure (the closure of the glob gap listing of #2431, named targets included) that declares `scans`, the glob gap listing (`scripts/test-select-replay.ts --gap-globs`) SHALL plan a class S entry for each scanned glob that matches a tracked file the capability's `paths:` do not match. Cover is by file coverage, not glob text: a glob already covered adds nothing, and a shard group is one unit. The provenance names the declaring file and the glob, with no line number and no file count (the record rule of #2431). A `scans` directive goes only in a file that a capability runs itself: a suite, or a script entry point, that runs `git ls-files` and filters the result. A shared library that scans the tree, with a fixed list or one its caller chooses, is not such a file: closure membership does not mean the importer calls the scanning function (a test that imports one helper of the library reaches the whole file), and a directive in it would widen every importer, measured on the first regeneration at 23 capabilities and the classes `ci-capabilities`, `adr` and `docs-prose` above their maxima. A library scan is declared per capability in the hand `patternScans` table of `docs/test-selection/gap-declarations.json`, only for the capabilities whose suites call the scanning function, each entry naming the suite and keeping its source line. `--write` records the plan; `--check` SHALL fail with the finding `uncovered-scan`, naming the capability, the declaring file (for a hand entry, the file its source names) and the glob, when a closure file declares a scan, or a `patternScans` entry of the capability reads one, that the `paths:` do not match and the proof holds no such entry.
    - (c) **Accounting.** A closure file is an enumerator when its code (string and template literals, never comments) holds the token `ls-files` or `ls-tree`; for shell and Python files the raw token counts. In `--gap-globs`, in every mode (print, write, check), every enumerator of a capability closure SHALL be accounted for: it declares `scans`, or an entry of the hand `patternScans` table names it as its `source` (a library scan, R15 (b)), or an entry of `patternScanExemptions` in `docs/test-selection/gap-declarations.json` covers it (key: a file path or a glob; value: a `kind` among `whole-tree-assert`, `whole-tree-copy`, `tooling`, `machinery`, and a non-empty `reason`). An unaccounted enumerator, a library included, is the finding `undeclared-scan`, naming the file, the line, the capabilities and the literal pathspec arguments of the call when it has any, and the exit code is 1; `--write` SHALL refuse to write. An exemption that matches no enumerator of any closure, an unknown `kind` or an empty reason is the finding `stale-exemption`. A file MAY carry both `scans` and a `whole-tree-*` exemption: the globs stand and the exemption records the residual no glob expresses. The exemptions appear in the ledger of `docs/test-selection.md` as a generated table (file or glob, kind, reason, capabilities), with the statement that a `whole-tree-assert` suite is decided by the merge queue only (ADR-0030: `merge_group` selects everything).
    - (d) **Budget waiver.** Closing a scan can start one more job for a file class and push a class of `per_class_jobs` (spec 0147 R47, `ci/ci-budget.yml`) above its maximum. This amendment never raises a maximum. A scan whose cover would do so MAY be waived by an entry of `scanCoverWaivers` in `docs/test-selection/gap-declarations.json` (`capability`, `glob`, `class`, and a `reason` naming the ci-budget class). A waived pair, whether a directive or a hand entry declares it, adds no path and is listed as an open gap in the ledger. A waiver the plan would not need is the finding `stale-waiver`, so waivers only shrink: the gap listing raises it when the glob is already covered by the paths, and `task ci:ci-budget` (spec 0147 R47, which already counts the jobs of a class) raises it when the waived class would stay within its maximum with the glob added to the capability's paths. The first pull request that gives a waived class headroom therefore fails `task ci:ci-budget` with `stale-waiver` until it removes the waiver and regenerates the record. A waived pair is excluded from `uncovered-scan`. Whether any waiver ships is an owner decision, not fixed here.
    - (e) **Boundary.** The accounting recognises the `git ls-files` and `git ls-tree` class. A directory walk (`readdirSync` recursion or a hand-written walker) is recognised only through a `scans` declaration or a capability `select.reads` entry (R4) and is not detected: this is the residual, owned by #2432. A `scans` declaration is audited by review beside the filter it describes; the guard cannot prove that a declared glob equals the real filter. Rejected: a runtime file-access trace (costliest in CI, misses spawned children and platform differences); static extraction of the `git ls-files` arguments and regex literals (COVERED tables and regexes are built from constants and cannot be evaluated lexically; the extracted pathspec literals serve only as a hint in the `undeclared-scan` message); a `COVERED` export read by the planner (importing a test file runs it).
    - (f) **Consumers.** #2477 (draining `pendingWildcardReads`) consumes exactly three inputs: the `scans` directives, the hand `patternScans` table, and the `patternScanExemptions` and `scanCoverWaivers` tables. A `pendingWildcardReads` pair MAY leave the list when the capability lists the files it reads or when a closure file declares that glob in `scans`. Narrowing `select.reads` never removes a scan cover, because class S derives from the directives and not from `select.reads`.
    - Acceptance, in `mkdtemp` git repositories unless noted: (i) a closure file with a `scans` directive whose glob the capability's paths miss makes `--check` fail with `uncovered-scan`, `--write` adds it as class S, and a second `--check` is green; (ii) a closure file with `ls-files` in code and neither directive nor exemption fails with `undeclared-scan` in print, write and check modes, and the same token inside a comment is not an enumerator; (iii) a stale exemption, an unknown kind and an empty reason each fail in the gap listing, and a stale waiver fails in the gap listing (glob already covered) and in the budget check (class with headroom); (iv) a `scans` glob that matches nothing fails the governance check; (v) a changed file under a `scans` glob selects the capability in the shadow decision; (vi) replay: a fixture shaped like run 50385136465 (a suite with a COVERED table filtering `git ls-files`, a capability whose `paths:` omit the framework-release globs) fails the pull-request check before the directive and the cover are added and passes after; (vii) on the real tree no closure enumerator is unaccounted and `--check` is green.

## Scenarios

**Scenario:** A shared lib file shadows only what imports it

```text
Given a suite whose closure does not hold scripts/lib/service/x.ts
When a pull request changes only that file
Then the shadow decision omits that suite and includes a suite whose closure holds it, and selected is the glob decision, unchanged.
```

**Scenario:** A lockfile selects everything

```text
Given any pull request that changes package-lock.json
When paths-plan runs
Then the shadow selected is all for Linux and windows-* capabilities, and selected is the glob decision.
```

**Scenario:** A stale import is local

```text
Given a file imports ./gone.ts, which does not exist, and only suite A reaches that file
When a pull request changes that file
Then suite A is in the shadow selection and suites that do not reach it are decided normally.
```

**Scenario:** An undeclared opaque site fails safe and fails the guard

```text
Given a file reachable from suite A calls import(name) with no test-select comment
When a pull request changes any file
Then suite A is in the shadow selection, and the governance check fails naming the file and line.
```

**Scenario:** A shadow failure never changes a job decision

```text
Given the shadow computation throws or exceeds its timeout on a pull request
When paths-plan runs
Then shadow.error is set and selected is the unchanged glob decision.
```

**Scenario:** The base is unreadable

```text
Given a pull request that changes a capability entry whose base version cannot be read
When the shadow decision runs
Then the shadow selected is all.
```

**Scenario:** A scanning suite whose capability misses the scanned files

```text
Given a closure file of capability C declares scans scripts/lib/framework-release/**, and the paths of C match none of those files
When the gap listing runs in check mode
Then it fails with uncovered-scan naming C, the file and the glob; after --write records the class S entry, the next check is green.
```

**Scenario:** An enumerator nobody accounted for

```text
Given a file in the closure of C runs git ls-files in code and declares no scans and has no patternScanExemptions entry
When the gap listing runs in print, write or check mode
Then it reports undeclared-scan with the file, the line and C, exits 1, and write refuses to write; the same token in a comment is ignored.
```

**Scenario:** A scanned file changes

```text
Given a closure file of C declares scans scripts/tests/**/*.test.ts
When a pull request changes only a file under that glob
Then the shadow decision includes C.
```

**Scenario:** A stale waiver or exemption

```text
Given a scanCoverWaivers entry whose glob the paths of C already match, or an exemption that matches no enumerator
When the gap listing runs in check mode
Then it fails with stale-waiver or stale-exemption.
```

## Out of scope

- Authority of the closure decision, file grain, job-level agreement, pre-push reuse, the miss metric, the before and after measurement, and the amendments of specs 0283 R6 and 0279 R8(c): #2432. `windows-*` authority waits for the ADR-0030 tiers and is part of #2432.
- The remaining glob gaps (a correctness gap): #2431; the pattern-scan class is R15 (#2453).
- Directory-walker detection and closure authority per ADR-0030 tier stay #2432.
- The content of any budget waiver (R15 (d)) is owned by the owner.
- Selection on `push`, `merge_group`, `schedule` and `workflow_dispatch`; GitLab `changes:` and `cache.files` stay driven by `paths:`.
- Amending specs 0287 and 0147 (#2420, #2421) and the schedule or budget of the Exhaustive Run; gate-stage anchors.
- Offloading tests to workstations, rebalancing the Windows lanes, profiling the launcher suites.

## Open questions

Closed at the SPECS gate of 2026-12-18 (user approval, recorded on #2415):

- An unresolvable relative import selects locally (R2, R5), not everything; the guard of R3 rejects it before merge.
- Entry criteria for authority are set by #2432 (R13).
- The declaration comments are `// test-select: loads <glob>[, <glob>]` (R3) and `// test-select: reads <glob>[, <glob>]` (R4).
