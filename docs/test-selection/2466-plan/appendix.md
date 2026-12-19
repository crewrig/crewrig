# PLAN appendix: issue #2466, measurements behind the plan (v3)

<!-- crewrig-doc: published=false -->

Companion of the PLAN v3 comment of issue #2466 (it was introduced with v2). Every figure here comes
from the scripts in [`replay/`](replay/README.md), run from the repository root at the commit that
holds this file. The v1 appendix was posted as three comments; this file replaces it (finding
v1-F4). v3 keeps `ci-budget` in the gate stage as its own job (finding v2-F1), which adds one job to
every class against v2.

## A0. Method, model and how to re-run

- **Selection code reused, not reimplemented.** `replay.ts` calls `planAll()` of
  `scripts/lib/ci-paths-gate/plan.ts` (the `paths-plan` decision and the glob engine), with the diff
  injected through its `gitFn` argument. It also calls `classify()` of `scripts/ci-pr-scope.ts`
  (spec-only) and `loadGraph()` / `project()` of `scripts/lib/ci-budget/graph.ts` with
  `DRAFT_CONTEXT` / `READY_CONTEXT` of `scripts/lib/ci-budget/tiers.ts`, where `inputs.selected` is
  the computed value. Jobs are the jobs-API ids. Runner-minutes are the sum of the per-job p50 of
  `ci/ci-durations.json` (measured 2026-12-18).
- **Calibration.** The files of PR #2465 give 43 jobs at draft and 49 at ready, the exact job lists
  of runs 50478678406 and 50481396741 (the diff is empty).
- **Proposal model** (`proposal.ts`, `PROPOSAL_STAGE`, cumulative):
  - S1: `docs/**` and `**/*.md` are replaced by the files read (A3).
  - S2: S1 plus pull-request paths for the capabilities that need none to be correct (A2), Windows
    heads included.
  - S3: S2 plus the gate restructuring G5 of A4, with `ratchet` and `lint-typescript` filtered
    (owner decision O3). `BUDGET_PLACEMENT` places `ci-budget`: `gate-job` (the default and the v3
    baseline: its own gate-stage job), `paths-plan` (a step of that job, evaluated in A4 and
    rejected) or `checks` (a member of `governance / checks`, owner option O8).
  - S4: S3 plus `paths-plan` folded into `pr-scope`.
- **Target** (`target.ts`) is **hand-set, not replayed** (finding v1-F6). It is S3, except that the
  classes whose triggers come from broad declared reads (`artifacts/**`, `config/**`,
  `taskfiles/**`, `ci/capabilities/**` and the built trees) run a fixed job set written by hand from
  the A1 justifications. Slice 1b replaces each set by the replay of the narrowed reads and records
  the maxima it measures.
- **Costs of the new jobs** (`checks-cost.ts`): the sum of the measured steps over the 10 latest
  green `merge_group` runs (`fetch.ts steps`), the per-step maxima standing for p90.
  - `governance / checks`, 64 s p50 and 83 s p90: setup 9 s, `repository-scan` 2,
    `path-ownership` 7, `lint-specs` 14, `lint-markdown` 23, `docs-index` 6 and the three size
    checks 3. With `ci-budget` as a member (O8): 65 s and 84 s. `lint-markdown` and `docs-index` are
    counted with their own job setup, so these are upper bounds.
  - `gate / ci-budget`, 10 s p50 and 20 s p90: the job setup, the full checkout, the `ci-job` setup
    and the `ci-budget` step of today's `gate / repo-and-specs`.
- **Model limits (stated, not hidden).**
  - A job that loses members keeps its measured p50, so it is over-counted.
  - The queue tier is not a limit of this model; it is a limit of the repository's budget checker
    (finding v2-F2). The callees read `inputs.selected` (for example `_ci-extensions.yml:53`), as the
    model does. The committed `QUEUE_CONTEXT` (`scripts/lib/ci-budget/tiers.ts`) carries no `inputs`,
    and `scripts/lib/ci-push/gha-if.ts:221` refuses any `if:` that reads `inputs.*` without being
    true. Slice 2 gives a pull-request-only job (`check-skill-versions`) the predicate, so its `if:`
    is a definite `false` on `merge_group`, and `ci-budget-check` would then exit 2 on the queue tier.
    `critpath.ts` prints that failure as the `queue` row, and adds a `queue+selected` row with
    `inputs.selected = 'all'`, which is what `paths-plan` publishes on `merge_group` (`planAll`
    selects everything off `pull_request`). Slice 2 makes that change to `QUEUE_CONTEXT`.
- **Commands.** See [`replay/README.md`](replay/README.md).

## A1. Per-file-class job matrix

Produced by `matrix.ts`, with one reference file per class (`replay/data/refs.txt`). Each cell gives
jobs and p50 runner-minutes, as draft / ready. The last column is hand-set (A0).

| Class | Reference file | Today | S1 | S2 | S3 | S4 | Target (hand-set) |
|---|---|---|---|---|---|---|---|
| docs prose | `docs/merge-queue.md` | 39 (34.1) / 45 | 29 / 35 | 15 / 15 | **6 (1.9) / 6** | 5 / 5 | 6 / 6 |
| docs read by a suite | `docs/plan-format.md` | 39 / 45 | 30 / 36 | 16 / 16 | 7 (3.7) / 7 | 6 / 6 | 7 / 7 |
| README | `README.md` | 29 / 35 | 28 / 34 | 14 / 14 | 6 / 6 | 5 / 5 | 6 / 6 |
| ADR | `docs/adr/0026-…md` | 39 / 45 | 29 / 35 | 15 / 15 | 6 / 6 | 5 / 5 | 6 / 6 |
| spec | `specs/0287-…md` | 28 (11.6) / 28 | 28 / 28 | 15 / 15 | 7 (2.0) / 7 | 6 / 6 | 7 / 7 |
| AGENTS.md | `AGENTS.md` | 29 / 35 | 29 / 35 | 15 / 15 | 7 / 7 | 6 / 6 | 7 / 7 |
| rules | `artifacts/core/rules/60-tools.md` | 44 / 50 | 44 / 50 | 34 / 40 | 29 / 35 | 28 / 34 | 9 (4.4) / 9 |
| skill prose | `artifacts/core/skills/architect/SKILL.md` | 41 / 47 | 41 / 47 | 31 / 37 | 26 / 32 | 25 / 31 | 11 (5.9) / 11 |
| agent source | `artifacts/core/agents/architect/AGENT.md` | 41 / 47 | 41 / 47 | 31 / 37 | 26 / 32 | 25 / 31 | 11 / 11 |
| skill script | `…/architect/scripts/measure-span.ts` | 41 / 47 | 41 / 47 | 33 / 39 | 30 / 36 | 29 / 35 | 30 / 36 |
| built output | `.claude/skills/architect/SKILL.md` | 31 / 37 | 31 / 37 | 19 / 19 | 11 / 11 | 10 / 10 | 8 (2.6) / 8 |
| workflow | `.github/workflows/_ci-gate.yml` | 29 / 35 | 29 / 35 | 17 / 17 | 14 / 14 | 13 / 13 | 10 (3.9) / 10 |
| ci/capabilities | `ci/capabilities/gate-other.yml` | 39 / 45 | 39 / 45 | 28 / 28 | 25 / 25 | 24 / 24 | 12 (4.8) / 12 |
| taskfile | `taskfiles/ci/gate.yml` | 44 / 50 | 44 / 50 | 33 / 39 | 30 / 36 | 29 / 35 | 10 (3.5) / 10 |
| script entry | `scripts/check-agents-size.ts` | 39 / 45 | 39 / 45 | 28 / 34 | 26 / 32 | 25 / 31 | 26 / 32 |
| shared lib | `scripts/lib/glob-engine.ts` | 52 / 58 | 52 / 58 | 45 / 51 | 45 / 51 | 44 / 50 | 45 / 51 |
| test | `scripts/tests/ci-paths-gate.test.ts` | 36 / 42 | 36 / 42 | 26 / 32 | 24 / 30 | 23 / 29 | 24 / 30 |
| config | `config/expertise/BACKEND-JAVA.md` | 40 / 46 | 40 / 46 | 27 / 33 | 19 / 25 | 18 / 24 | 19 / 25 ¹ |
| model mapping | `model-mappings/antigravity.yml` | 43 / 49 | 43 / 49 | 30 / 36 | 22 / 28 | 21 / 27 | 22 / 28 ¹ |
| template | `templates/org-repo/README.md` | 35 / 41 | 35 / 41 | 22 / 28 | 15 / 21 | 14 / 20 | 15 / 21 ¹ |
| extension | `extensions/core/hello-world/hooks/prompt-logger.ts` | 36 / 42 | 36 / 42 | 27 / 33 | 21 / 27 | 20 / 26 | 21 / 27 |
| lockfile | `package-lock.json` | 54 / 60 | 54 / 60 | 45 / 51 | 43 / 49 | 42 / 48 | 43 / 49 |

¹ An upper bound: `config/**` (18 capabilities), `model-mappings/**` (23) and `templates/org-repo/**`
(11) are broad reads that slice 1b audits.

**Minimal set per class, one line per job: the defect it catches for that class.** A job not listed
for a class does not run for it.

- **Every class (6 jobs, the floor; 5 under owner option O8).**
  - `pr-scope`: the tier and spec-only outputs (fail-open, spec 0287 R24).
  - `gate / paths-plan`: `selected`; without it every job runs.
  - `gate / ci-budget`: the time budget and the per-class guard, a check of the gate stage with no
    `paths:` (spec 0147 R42, ADR-0030 decision 11, as written).
  - `governance / checks`, eight members, all unconditional except `docs-index`:
    - `repository-scan`: a machine path, a broken Markdown link or core-path drift in any file;
    - `path-ownership`: a new file that no capability owns;
    - `lint-specs`: an implementation branch whose spec is still draft on the base (it fired 3
      times on PR #1960, which changed no spec);
    - `lint-markdown`: Markdown style (spec 0147 lists it in the always-run set);
    - `check-agents-size`, `check-rules-size`, `check-comment-size`: 1 s each, as cheap as a gate;
    - `docs-index` (runtime path gate): a stale `docs/index.json`.
  - `governance / changeset-coverage-test`: the coverage-tools guard (spec 0147 R28, R23). It needs
    yq, so the exact-setup rule of spec 0049 R33 keeps it out of `checks`.
  - `ci-result`: the aggregate required verdict.
- **Docs prose, ADR and README:** nothing more. Links, style and the index are all inside
  `governance / checks`. Plus 1: a doc that a contract suite reads exactly runs that suite. For
  example, `docs/plan-format.md` runs `modules-units-b` (`check-plan-review.test.ts:279`).
- **Spec:** plus `governance / check-spec-id-reserved`. It runs on pull requests only, and a member
  step of a group must carry `if: !cancelled()` (spec 0049 R33), so it stays a job filtered to
  `specs/**`.
- **AGENTS.md:** plus `modules / modules-units-b`: `governance-agent-team-protocol-split` and
  `gemini-overlay-enrollment` assert on its text.
- **Rules:** plus `extensions / extensions-checks` (component drift: the built copies not
  regenerated), `governance / check-skill-versions` (a missing provenance bump) and
  `modules / modules-units-b` (the rules governance suites).
- **Skill or agent prose:**
  - plus `extensions-checks` (drift);
  - plus `check-skill-versions` (bump);
  - plus `governance / governance-checks` (metadata keys and description length; it failed on PR
    #1972);
  - plus `integration / skill-evals-attestation` (stale `evals/results.json`; 7 PR failures since
    2026-11-13);
  - plus `integration / golden-regen-skills` (the compiled skill goldens).
- **Skill or agent script:** the code closure: its suite (`skill-scripts-ts`), `ratchet`,
  `lint-typescript` and `host-safety`.
- **Built output:** plus `extensions-checks` (a hand-edited built copy) and `check-skill-versions`.
- **Workflow or CI definition:**
  - plus `governance / repo-and-specs` (its remaining members, `ratchet-selftest` and
    `ci-budget-selftest`);
  - plus `check-ci-parity` (reference, GitHub and GitLab drift);
  - plus `gitlab-ci-check` (`.gitlab-ci.yml` not regenerated);
  - plus `governance-checks` (`ci-file-limit`, `ci-push-unfiltered`).
  
  The changed workflow also runs itself.
- **ci/capabilities:** the workflow set, plus `governance / taskfile-tree` (`check-test-select`) and
  `governance / ci-parity` (a stale gap proof).
- **Taskfile:** plus `taskfile-tree`, `taskfile-commands`, `check-ci-parity` and `gitlab-ci-check`.
- **Script, test, extension, lockfile, config, template:** the code-edge closure (class A of #2431)
  is the justification: each selected suite imports or runs the changed file. These classes are not
  cut further; the guard records their value.

## A2. The unconditional capabilities (measured: 69, not 73)

`inventory.ts` counts 69 capabilities with no pull-request `paths:`: 62 with a pull-request trigger
and 7 standalone ones with none (`changeset-coverage`, `alert-scheduled-failure`,
`ci-durations-refresh`, three `release-framework-*` and `release-rehearsal`, which never run in
Build & Validate). The issue's 73 is not reproduced. The p50 is that of the hosting job.

v2 and v3 keep 13 of the 62 unconditional (v1 kept 7) and give the other 49 triggers.

| Capability | Job today (p50 s) → v3 | Why unconditional today | v3 trigger |
|---|---|---|---|
| `pr-scope`, `paths-plan`, `ci-result`, `push-dedupe` | own (8, 13, 6, –) | orchestration | **none**: they decide or aggregate |
| `repository-scan` | repo-and-specs (34) → checks | its verdict depends on every file (spec 0251 R4) | **none** |
| `path-ownership` | governance-installs (104) → checks | any added file must be owned (0147 R11) | **none** |
| `lint-specs` | repo-and-specs (34) → checks | the branch and base spec status (0109 R2) | **none** (PR #1960) |
| `ci-budget` | repo-and-specs (34) → own gate job `ci-budget` (v3) | spec 0147 R42, ADR-0030 decision 11 | **none** (v1-F1, v2-F1): a check of the gate stage that cannot skip itself |
| `changeset-coverage-test` | own (13) | spec 0147 R28 coverage-tools guard, R23 | **none** (v1-F1) |
| `lint-markdown` | lint-markdown (27) → checks | the always-run set of the 0147 coverage argument | **none**; it moves from node 22 to node 24 to join `checks` |
| `check-agents-size`, `check-rules-size`, `check-comment-size` | three gate groups → checks | group anchors (spec 0287 R3) | **none**: 1 s each |
| `check-setup-file-size` | taskfile-commands (36) | group anchor | `scripts/**` |
| `ratchet` | ratchet (12) | "any change may add a shell file"; required | `**/*.{sh,js,mjs,cjs,py}`, `scripts/**`, `hooks/**`, `artifacts/**/scripts/**`, `.githooks/**`, `docker/**`, `extensions/**`, `templates/**`, its lists (owner decision O3) |
| `lint-typescript` | lint-typescript (28) | a lockfile or tsconfig change must re-run it; required | `**/*.{ts,mts,cts,js,mjs,cjs}`, tsconfig, package files, oxlint and oxfmt config, `ci/js-exceptions.txt` (O3) |
| `host-safety` | own (24) | scripts can add a destructive call | `scripts/**`, `hooks/**`, `artifacts/**/scripts/**`, `extensions/**`, package files, allowlist |
| `node-floor-guard` | own (12) | – | `scripts/lib/node-floor-guard.js`, `package.json` |
| `gitlab-ci-check`, `check-ci-parity` | own (12, 13) | generator drift | workflows, actions, `.gitlab-ci.yml`, `ci/**`, Taskfiles, `scripts/build-ci.ts`, `scripts/lib/**` |
| `check-skill-versions` | own (12) | "selects changed skills itself" | `artifacts/**`, the built trees, its script |
| `check-spec-id-reserved` | own (9) | – | `specs/**`, its script (it stays its own job) |
| `check-feedback-routing` | own (10) | – | `artifacts/**`, `extensions/**`, its script |
| `test-harness-curate` | own (12) | – | the harness-curator skill, its tests |
| `crewrig-launcher-floor` | own (10) | "never gated, like node@22" | its test, `templates/org-repo/**`, the launcher |
| `runtime-foundations` | own (72) | "suites are fast" | `scripts/lib/**`, `scripts/tests/**`, package files |
| `skill-evals-attestation` | own (15) | – | `artifacts/**`, its script, `scripts/lib/skill-evals/**` |
| `build`, `org-workspaces` | build (17), extensions-checks (30) | – | `extensions/**`, the skeleton, package files, tsconfig; `org-workspaces`: package files, its script |
| 7 × `*-node-24-0` | node-24-0-floor (69) | "any shared-module change can reintroduce a warning" | `scripts/**`, `hooks/**`, `artifacts/**/scripts/**`, `extensions/**`, package files: a doc cannot emit a Node warning |
| 24 × `windows-*` heads | 6 jobs (890 s together) | spec 0287 R26; the ADR-0030 decision 1 ready set | the Linux code globs, the Windows workflow, capability parts, Taskfiles, `config/**`, `model-mappings/**`, `templates/**`, `artifacts/**` (owner decision O4) |

`lint-markdown` runs clean on Node 26 here, with the pinned `markdownlint-cli` 0.50 (`task
lint-markdown`, exit 0). No stated reason for node 22 was found (it dates from the move of #1834).
Slice 3 verifies it on node 24 in CI before the move. If the move fails, `lint-markdown` stays its
own unconditional job and the floor becomes 6.

## A3. Declared reads: `docs/**` replaced by what the closure reads

`docs/**` is in the pull-request paths or the `select.reads` of 18 capabilities (`reads-audit.ts
--dir docs`). `markdown-links` also carries `**/*.md`, `README.md` and `AGENTS.md`. `reads-audit.ts`
walks each closure (`entriesOf`, `createEdgeContext`, `closureOfEntries`, the #2431 edge rule) and
lists every literal that names `docs`, with file and line. Each hit was then read by hand.

| Capability | What the closure really reads under `docs/` (proof) | New trigger |
|---|---|---|
| `docs-index` | walks `docs/` (`scripts/lib/docs-index/walk.ts:38`) | keep `docs/**` as **class S** (the index is a docs check) |
| `markdown-links` | its own temporary `docs/` (`check-markdown-links-shared-references.test.ts:37`) | drop `docs/**`, `**/*.md`, `README.md`, `AGENTS.md` |
| `golden-regen-setup`, `golden-regen-skills`, `golden-regen-base`, `extension-builders-ts`, `windows-crewrig-author` | nothing: only a comment (`build-components/links.ts:5`), a constant (`format-reference/self-contained.ts:31`) and fixtures (`create-extension-sandbox.ts:5`, `crewrig-author-check.test.ts:906`) | drop |
| `ci-pre-push-replay` | `docs/what-is-crewrig.md` (`ci-pre-push-replay.test.ts:216`); also `specs/0279-pre-push-guard.md` (`:62`) instead of `specs/**` | the two files |
| `e2e`, `build-components-ts`, `windows-build-components` | `docs/cli-matrix.md`, `docs/cli-matrix/**` (`build-cli-matrix/run.ts:14-15`, `e2e-defaults-config.test.ts:19`) | those two globs |
| `crewrig-launcher-ts`, `-ts-b`, `windows-crewrig-launcher{,-b,-c}` | `docs/usage-{storage,attribution,organization,pricing}.md` (`crewrig-runtime-usage-env.test.ts:158`), `docs/agent-shell-environment.md` (`crewrig-runtime-machine.test.ts:39,171`), cli-matrix | those 7 entries |
| `skill-scripts-ts` | `callers-sweep.test.ts` scans every tracked file (`lib/callers-sweep.ts:13-31`), plus `docs/skill-authoring-standard.md` | move the sweep into `repository-scan` (slice 3); then that one file |
| `governance-checks-ts` | 12 named docs: `adoption-guide`, `spec-format`, `plan-format`, `agent-team-protocol.md` and its directory, `logbook-issues`, `reviewer-seat`, `ticket-ownership`, `host-safety-check`, ADR 0018, `retroactive-loop`, `authoring` (`governance-agent-team-protocol-split.test.ts:24-151`, `check-plan-review.test.ts:81,279`, `integration-inertness.ts:15`, `check-component-metadata-keys.test.ts:114`) | those files; the `figure-labels` and `markdown-links` suites use fixtures |

The other broad reads: 23 capabilities carry 179 wildcard `select.reads` pairs. By glob:
`model-mappings/**` 21, `hooks/**` 19, `config/**` 18, `docs/**` 14,
`artifacts/{library,community,org}/**` 11 each, `taskfiles/**` 11, `artifacts/**` 10,
`ci/capabilities/**` 10, and `artifacts/core/*` subtrees 2 to 7. Slice 1b narrows them with the same
script and per-hit proof. `taskfiles/**` is in the paths of 38 capabilities, which is why a Taskfile
edit runs 29 jobs at S3.

**Class R rule fix** (`scripts/lib/test-select/gap-globs.ts`, `PLANNER_VERSION` 4):

1. Class R adds a declared read only when it has no wildcard (a file).
2. A wildcard read that matches a tracked file the paths miss is no longer added. It becomes a
   finding of `--check` (and of `check-test-select`): "list the files read, or declare a class S
   scan with its suite" in `docs/test-selection/gap-declarations.json` `patternScans`.
3. The rule can therefore never widen a trigger beyond named files or a declared, cited scan.

The `OVER_DECLARED` mechanism then becomes unnecessary for wildcards.

## A4. Job grouping

Each job pays one setup (checkout, Node, `npm ci`) and holds one of the 20 runners. The smallest jobs
measure 6 to 13 s p50 (`ci-result`, `pr-scope`, `check-spec-id-reserved`, `ratchet`), close to the
setup floor. Docs-only figures are for `docs/merge-queue.md`. The worst-case path is the p90 model of
spec 0147 R43, with every Linux group selected (`critpath.ts`).

| Variant | Docs-only jobs | Runner-min | Worst-case critical path | Diagnosability |
|---|---|---|---|---|
| G0: triggers only (S2), the 8 gate jobs stay | 15 | 6.5 | 689 s (today) | one job per check |
| G1: the gate jobs wait for `paths-plan` and run on the predicate | 8 | ≈3 | 746 s, over the 720 s budget | unchanged |
| G3 (v1): `paths-plan` plus one `gate / checks`; v1 estimated it at 60 s p90 | 5 | 1.8 | 708 s with the estimate; ≈732 s with the measured 84 s (a linear estimate), **over budget**; spec 0287 R3 also moves a gate job above 60 s to governance | one named step per check |
| **G5 (v3 baseline)**: the gate stage is `paths-plan` plus the classic job `ci-budget`. `checks` is a governance lane head, and the 6 other gate groups join the governance stage on the predicate | **6** | **1.9** | **679 s** (−10 s against today) | one named step per check, all members report (`if: !cancelled()`); a re-run of `checks` repeats about 64 s |
| G5 with `ci-budget` as a step of `paths-plan` | 5 | 1.8 | 679 s (`paths-plan` estimated 19 → 23 s p90) | **rejected**: see below |
| G5 with `ci-budget` in `checks` (v2; owner option O8) | 5 | 1.8 | 679 s | needs amendments of spec 0147 R42 and ADR-0030 decision 11 |
| G4: G5 plus `ratchet` and `lint-typescript` as steps of `checks` | 6 | 1.9 | 679 s | loses the required context names: ruleset change |
| S4: G5 plus `paths-plan` folded into `pr-scope` | 5 | 1.7 | ≈679 s | one fewer job; both fail-open outputs come from one script |

G5 is recommended:

- It keeps the required names and saves 9 jobs and 4.6 runner-minutes per docs run against G0.
- The 64 s of serial checks are off the critical path. The sensitivity run (`CHECKS_P90=<s>
  critpath.ts`) leaves the path at 679 s for any `checks` p90 up to 550 s. It reaches 694 s at
  600 s and crosses 720 s near 626 s.
- `gate / ci-budget` (10 s p50, 20 s p90) runs beside `paths-plan` (13 s, 19 s). The gate stage is
  not on the worst-case path at these sizes: the path stays 679 s in the three placements.
- Fail-fast changes: a failing `lint-specs` no longer holds back the later stages. The
  `cancel-on-failure` step of the group still cancels the run at the first failure.

**`ci-budget` inside `paths-plan`, evaluated and rejected (finding v2-F1).** As a last step of the
`paths-plan` job, `ci-budget` would stay in the gate stage with no `paths:`, and the job would grow by
an estimated 2 s p50 and 4 s p90 (full history instead of `fetch-depth: 2`, the `task` tool, the 1 s
check). The worst-case path does not move, because `selected` only gates the later stages, which
already wait for the whole `gate` caller. The wording does not allow it, though:

- Spec 0287 R28 declares `paths-plan` `continue-on-error: true` and forbids it the `ci-job` action
  and a `cancel-on-failure` step, so that a failed planner fails open. A failed budget check inside it
  would therefore leave the `gate` caller and `ci-result` green, and an over-budget change would
  merge. That breaks spec 0147 R42 ("cannot be skipped") and the failure semantics of ADR-0030
  decision 11 ("fails over budget").
- Making it fit needs an R28 amendment (a step-level `continue-on-error` for the planner only) and
  turns the planner's fail-open job into a fail-closed one for an unrelated check.

So the baseline keeps `ci-budget` as its own gate-stage classic job. A classic job of one capability
needs no anchor (spec 0287 R3), and the job satisfies 0147 R42 and decision 11 as written.

**Mechanism of the gated member (finding v1-F2).** `docs-index` keeps the runtime path gate that the
`ci-job` action already runs for every member with `paths:` (`gate:` defaults to true:
`scripts/ci-paths-gate.ts --capability`, the `decide()` of `scripts/lib/ci-paths-gate/gate.ts` on the
same reference reader, glob engine and diff library as `paths-plan`). `check-ci-parity` already ties
`gate:` to `paths:`. The other members pass `gate: false`. No member reads `selected`, so the
placement of `checks` does not depend on it. The job's own predicate lists its members, and it is
always true because the anchors have no paths.

**Queue tier (finding v2-F2).** With `inputs.selected = 'all'` in the queue context (A0), every
variant projects the same queue path as today: 908 s against the 930 s budget, with 93.0
runner-minutes against 100.

Constraint: the moved gate groups and `checks` must fit the governance lanes (spec 0287 R29, R30,
the cap of 20 runners, the ceiling of 67 jobs), which #2427 owns.

## A5. Replay over 199 merged PRs

First-parent squash merges of origin/main, 2026-11-13 to 2026-12-19, produced by `replay.ts --n 200`.
Values are means per run: jobs at draft / ready, then runner-minutes where stated. A merged PR had
at least 4.9 pull-request runs (more than 1000 runs for 204 merges since 2026-11-13).

| Group (dominant class) | n | Today | S1 | S2 | S3 | S4 | Target (hand-set) | S3 with O8 |
|---|---|---|---|---|---|---|---|---|
| **docs-only** (prose, ADR, spec, docs data): jobs | 67 | 30.0 / 31.1 | 28.3 / 29.4 | 15.2 / 15.2 | **7.0 / 7.0** | 6.0 / 6.0 | 7.0 / 7.0 | 6.0 / 6.0 |
| docs-only: runner-min | 67 | 15.6 / 18.3 | 11.8 / 14.4 | 6.6 / 6.6 | **2.3 / 2.3** | 2.0 / 2.0 | 2.3 / 2.3 | 2.1 / 2.1 |
| spec only | 55 | 28.0 / 28.0 | 28.0 | 15.0 | 7.0 | 6.0 | 7.0 | 6.0 |
| docs prose (dominant) | 7 | 39.1 / 45.1 | 29.9 / 35.9 | 16.4 | 7.4 | 6.4 | 7.4 | 6.4 |
| ADR | 5 | 39.0 / 45.0 | 29.2 / 35.2 | 15.6 | 6.8 | 5.8 | 6.8 | 5.8 |
| built output | 10 | 39.1 / 45.1 | 31.7 / 37.7 | 18.3 | 9.3 | 8.3 | 8.3 | 8.3 |
| skill or agent | 15 | 42.7 / 48.7 | 42.5 / 48.5 | 32.9 / 38.9 | 27.8 / 33.8 | 26.8 / 32.8 | **12.8 / 13.2** | 26.8 / 32.8 |
| workflow or CI | 38 | 50.5 / 56.5 | 50.1 / 56.1 | 44.9 / 50.9 | 44.8 / 50.8 | 43.8 / 49.8 | 40.6 / 46.4 | 43.8 / 49.8 |
| script | 30 | 49.4 / 55.4 | 49.1 / 55.1 | 43.8 / 49.8 | 43.1 / 49.1 | 42.1 / 48.1 | 41.6 / 47.6 | 42.1 / 48.1 |
| test | 32 | 43.9 / 49.9 | 43.5 / 49.5 | 36.9 / 42.9 | 36.0 / 42.0 | 35.0 / 41.0 | 33.2 / 39.2 | 35.0 / 41.0 |
| lockfile | 4 | 51.5 / 57.5 | 51.5 / 57.5 | 46.0 / 52.0 | 44.3 / 50.3 | 43.3 / 49.3 | 43.5 / 49.5 | 43.3 / 49.3 |
| **all 199**: jobs | 199 | 41.1 / 45.4 | 39.9 / 44.2 | 31.0 / 34.6 | **27.0 / 30.6** | 26.0 / 29.6 | 24.3 / 27.5 | 26.0 / 29.6 |
| **all 199**: runner-min (sum) | 199 | 6707 / 8843 | 6185 / 8321 | 5595 / 7390 | **5246 / 7041** | 5203 / 6998 | 4465 / 6037 | 5216 / 7011 |

The docs-only maximum at S3 is 9, on PR #2325: `docs/spec-format.md` is read by
`lint-specs-selftest` and `governance-checks-ts`. The code classes keep about 40 jobs because their
closure is genuinely large; this ticket does not cut them.

With every Linux group selected (`critpath.ts`), the draft run projects 53.4 runner-minutes against
the budget of 55, the ready run 68.2 against 71, and the queue run 93.0 against 100.

## A6. Safety: what moves from PR time to the queue

Source: every failed step of a Build & Validate run since 2026-11-13, rebuilt by `fetch.ts
failures` into `replay/data/failure-rows.json`. That is 406 runs (cancelled or failed;
`pull_request`, `push` and `merge_group`), read from the jobs API; 67 of them are unreadable
(HTTP 500), and 147 runs had a failed step outside `ci-result`. Each pull-request failure was mapped
to its capability and to its PR's final diff (`safety.ts`: the squash commit, else the PR files). The
S3 and target selections were then asked whether they still run it.

| PR class (dominant) | Failed steps | Still run at PR time | Moved to queue |
|---|---|---|---|
| docs-only | 23 (15 PRs): `lint-specs` 18, `check-spec-id-reserved` 2, Windows e2e harness 2, `changeset-coverage-test` 1 | 21 | **2, none attributable**: a Windows harness on two spec-only PRs (#1950, #2024), an infrastructure failure, not a defect of the PR |
| workflow or CI | 31 (19 PRs) | 31 | 0 |
| script | 25 (18) | 25 | 0 |
| test | 17 (6) | 17 | 0 |
| skill or agent | 10 (4) | 10 | 0 |
| lockfile, template, ci/capabilities | 8 (5) | 8 | 0 |
| **all** | **114** | **112** | **2 (0 attributable)** |

The `Install yq` failure of spec PR #2124 that v1 moved to the queue now stays at PR time, because
`changeset-coverage-test` is unconditional since v2. The v3 placement of `ci-budget` changes no row
(no failed step of the window is a `ci-budget` step).

Extra ejection risk per class, with no attributable miss observed, as the 95 % upper bound by the
rule of three (3 / PRs of the class in the 199 sample):

| Class | Upper bound | Expected extra queue cost per PR at the bound | Saved per PR (at least 4.9 runs, draft mean) |
|---|---|---|---|
| docs-only (67 PRs) | 4.5 % | ≤ 4.5 runner-min | ≈ 66 runner-min |
| skill or agent (15) | 20 % (small n) | ≤ 20 | ≈ 154 (target) |
| built output (10), docs prose (7), ADR (5) | 30 to 60 % (n too small to bound) | – | 127 to 155 |
| code classes (30 to 38 PRs each) | 8 to 10 % | ≤ 10 | 9 to 33 (S3 to target) |

The cost of one ejection: one queue run is about 99 runner-minutes (`ci/ci-budget.yml` queue,
measured 99.3), plus about 12 min of a blocked group.

Base rate: 5 of 19 `merge_group` runs failed (26 %). The causes were class S gaps
(`release-driver-modules-ts`, #2452), `gitlab-ci-check`, `skill-scripts-ts` and a Windows chroma
flake. None of these runs was a docs-only PR. Fail-open is unchanged: an empty or failed `selected`
runs every job, including the newly filtered `ratchet` and `lint-typescript`. `ci-result` gains two
SKIP_RULES that permit their skip only on `pull_request` when `selected` omits them. It never
recomputes globs.

Residual risks:

1. A suite that scans a directory without a declaration (the 7+ rows of `knownPatternScanGaps`,
   #2453).
2. A deleted doc linked from a skill: it is caught by `repository-scan`, which stays unconditional.
