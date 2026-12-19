# Test selection: the data-read audit

<!-- crewrig-doc: section=reference nav_order=61 published=true title="Test selection: the data-read audit" -->

Spec 0325 (R4) requires a data-read audit before a capability carries
`select`. This page is that audit for the 23 capabilities that declare
`select: {mode: shadow, reads: [...]}` in `ci/capabilities/` (spec 0325 R1,
step 8 of the implementation plan of #2415). For each capability it records
which repository data its tests read beyond the code they import, and why.
The reads feed only the shadow decision that `paths-plan` logs; `selected`
stays the glob decision.

## Method

- **Entries.** The commands of each capability's `task ci:<id>` (the
  `taskfiles/ci/windows*.yml` tasks for `windows-*`): the test and check files
  they run.
- **Closure.** Static relative imports and literal `scripts/...` paths,
  followed transitively from the entries.
- **Evidence.** String literals and `path.join` segments of that closure that
  name a tracked repository path. Literals that name fixture contents or
  pattern lists were checked by hand and dropped. Each file cited below was
  checked to be in the closure of the capability it is cited for.
- **Declared reads.** The narrowest directory the readers name. `package.json`
  and `package-lock.json` are not listed: the fail-safe set (R5) selects every
  capability for them. `.github/workflows/` and `.github/actions/` are fail-safe
  too. `scripts/**` is code, reached through the closure.
- **Limits.** The scan follows literal names. A path built at run time from a
  variable that is not a literal is not seen, and a pattern list that names a
  file is not a read. A reader that walks a whole tree is declared at that
  tree's level. Globs follow `scripts/lib/glob-engine.ts`, which has no braces:
  `{rules,system-context}` is written as one glob per directory.

## Shared readers (file-level declarations)

| File | Declared reads | Why |
| --- | --- | --- |
| `scripts/tests/lib/launcher-rig.ts` | `templates/org-repo/**` and the framework manifest sources: `scripts/lib/**`, `scripts/*.ts`, `hooks/**`, `artifacts/core/**`, `config/**`, `model-mappings/**`, `schemas/**`, `tests/e2e/**`, `.github/skills/**`, `.claude/skills/**`, `.agents/skills/**`, `.gemini/**`, `crewrig.entry.json` | The rig archives the entries of `scripts/lib/framework-release/manifest.txt` (`testManifestEntries()`) and copies the launcher template `templates/org-repo/crewrig` (`LAUNCHER_FILE` in `scripts/lib/launcher-types.ts`). The manifest roots are `scripts/lib/`, `scripts/*.ts`, `artifacts/core/`, `config/`, `schemas/`, `tests/e2e/`, `.github/skills/`, `.claude/skills/`, `.agents/skills/`, `.gemini/` and `crewrig.entry.json`. `hooks/**` and `model-mappings/**` are not manifest roots: the launcher closure reads them (`scripts/tests/lib/launcher-rig.ts` for `hooks/`, `scripts/tests/crewrig-manifest-closure.test.ts` for `model-mappings/`). |
| `scripts/tests/setup-sandbox.test.ts`, `scripts/tests/lib/setup-sandbox.ts` | `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**` | The sandbox copies `artifacts/core/rules/60-memory.md`, `artifacts/core/rules/60-tools.md` and `artifacts/core/system-context` (`scripts/tests/lib/setup-sandbox.ts`, and the test's file list in `scripts/tests/setup-sandbox.test.ts`); the setup writers read the same rules (`scripts/lib/setup/cli-claude.ts`, `scripts/lib/setup/cli-antigravity.ts`). The fragments are read by the fixture-tree builder (`scripts/tests/lib/build-fixture-tree.ts`, `artifacts/core/fragments/subagent-conventions.md`); the shared tree is read by the component build's shared-reference reader (`scripts/lib/build-components/shared-references.ts`). |
| `scripts/tests/monorepo-release-file-size.test.ts` | `scripts/lib/monorepo-release/**`, `scripts/lib/framework-release/**`, and the files its `COVERED.patterns` match | The test counts the lines of each tracked file in its `COVERED` set (two directories and six name patterns, `scripts/tests/monorepo-release-file-size.test.ts`, lines 16 to 27), so the declaration is that set. The patterns name files outside the two directories, so they are declared as well. |

The golden-regeneration capabilities declare `templates/org-repo/**` in their
`select` line.

## Per-capability audit

| Capability | Declared reads | Why (evidence) |
| --- | --- | --- |
| `crewrig-launcher-ts`, `crewrig-launcher-ts-b`, `windows-crewrig-launcher`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/claude-profiles/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/cli-matrix.md`, `docs/cli-matrix/**` (class S), `docs/usage-storage.md`, `docs/usage-attribution.md`, `docs/usage-organization.md`, `docs/usage-pricing.md`, `docs/agent-shell-environment.md`, `taskfiles/**`, `Taskfile.yml`, `crewrig.entry.json` | The antigravity migration reads the markers of the three non-core tiers (`scripts/lib/antigravity-migrate.ts`, `sourceMarkers`). The setup writers read the core rules, system context and Claude profiles (`scripts/lib/setup/cli-claude.ts`, `cli-antigravity.ts`). Org roots and init read `config/` and `model-mappings/` (`scripts/tests/crewrig-manifest-closure.test.ts`, `scripts/tests/lib/init-scaffold.ts`). Hook wiring reads `hooks/`. The runtime tests read `taskfiles/` and `Taskfile.yml` (`scripts/tests/crewrig-runtime-mempalace.test.ts`). The manifest rig adds `crewrig.entry.json` (shared declaration). The usage suite reads the four usage pages (`scripts/tests/crewrig-runtime-usage-env.test.ts`, line 158). `docs/agent-shell-environment.md` is named, not opened: the checkout hint names it (`scripts/lib/doctor-shell.ts`, line 29), which the machine suite asserts (`scripts/tests/crewrig-runtime-machine.test.ts`, lines 39 and 171), so the literal stays as the plan approved it. The cli-matrix builder names `docs/cli-matrix.md` as its target and scans `docs/cli-matrix/` (`scripts/lib/build-cli-matrix/run.ts`, lines 14 and 15, class S). |
| `crewrig-extension-ts`, `windows-crewrig-extension` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**` | The fixture trees copy `config/` and `model-mappings/` and the shipped artifacts (`scripts/tests/lib/org-rig.ts`, `scripts/tests/lib/build-fixture-tree.ts`); hook trees (`scripts/tests/lib/extension-trees.ts`); the framework-release bundle (`scripts/tests/framework-release-extensions-bundle.test.ts`). The scan does not resolve the exact artifact subtrees, so the whole tree is declared. |
| `setup-oracle`, `setup-modules-ts`, `windows-setup-units` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `ci/task-pin.json`, `.gitlab-ci.yml`, `Taskfile.yml` | The core rules, system context, fragments and shared trees come from the sandbox declaration. Tier markers and org config are read by the setup writers in all three (`scripts/lib/antigravity-migrate.ts`, `scripts/lib/setup/org-roots.ts`). Capability files and pins, in all three: `scripts/tests/lib/ci-reference-fixtures.ts`. `scripts/tests/setup-oracle-paths.test.ts` is in the `setup-oracle` closure only. `setup-modules-ts` and `windows-setup-units` also read `config/gemini/settings.json` (`scripts/tests/setup-gemini-settings.test.ts`), `config/copilot` (`scripts/tests/setup-mcp-copilot-step.test.ts`), the capability files (`scripts/tests/setup-references.test.ts`) and the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `setup-differential` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `config/**`, `model-mappings/**`, `hooks/**`, `artifacts/FORMAT.md` | The setup writers (`scripts/lib/setup/cli-claude.ts`, `prompt-ids.ts`, `org-roots.ts`); the fixture tree (`model-mappings/claude.yml` in `scripts/tests/lib/build-fixture-tree.ts`); the format reference (`scripts/lib/build-components/format-reference.ts`). Core trees come from the sandbox declaration. |
| `golden-regen-base`, `golden-regen-setup`, `golden-regen-skills` | `artifacts/**`, `templates/org-repo/**` (in `select`), `model-mappings/**`, `hooks/**`, `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json`, `ci/yq-pin.json`, `.gitlab-ci.yml` | The self-test `scripts/tests/lib/golden-regen-selftest.ts` is in all three closures; its fixture tree (`scripts/tests/lib/build-fixture-tree.ts`) reads `artifacts/core/fragments/subagent-conventions.md` and `model-mappings/claude.yml`. The packaging differential writes its `docs/` entries as fixtures into its sandbox (`scripts/tests/lib/packaging-release-differential.ts`, line 71); the other `docs/` mentions in these closures are comments, messages or fixtures, so no real `docs/` file is read. The pins and capability files are read by `golden-regen-setup` only, through `scripts/lib/build-ci/reference.ts`, `scripts/lib/build-ci/tools.ts` and `scripts/tests/lib/ci-reference-fixtures.ts`. `golden-regen-base` and `golden-regen-skills` declare the pins and capability files without reading them (see below). |
| `mempalace` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**` | The antigravity placement reads the core rules and system context (`scripts/lib/setup/cli-antigravity.ts`); the org roots read `config/` and the tier roots (`scripts/lib/setup/org-roots.ts`); the system-context store (`scripts/tests/system-context-store.test.ts`); the CI reference reader (`scripts/lib/ci-parity/reference-read.ts`). Its `cache.files` is explicit and does not change with `paths:`. |
| `install-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `Taskfile.yml` | The migration tests read artifact trees (`scripts/tests/antigravity-migrate.test.ts`); the setup writers read `config/` (`scripts/lib/setup/org-roots.ts`) and the core rules (`scripts/lib/setup/cli-antigravity.ts`); capability files (`scripts/tests/install-references.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `build-components-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/cli-matrix.md`, `docs/cli-matrix/**` (class S), `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json` | The build emits from the artifact tree (`scripts/tests/build-components-cleanup.test.ts`, `scripts/tests/lib/windows-build-proof.ts`); the release engine fixture writes its own `docs/NOTE.md` into a temp repo (`scripts/tests/lib/release-engine-fixture.ts`, lines 205-206); hook components (`scripts/tests/component-resolve.test.ts`); the cli-matrix builder names `docs/cli-matrix.md` and scans `docs/cli-matrix/` (`scripts/lib/build-cli-matrix/run.ts`, lines 14-15, class S); the CI task commands (`scripts/tests/lib/ci-task-commands.ts`); the capability files and pins (`scripts/tests/lib/ci-reference-fixtures.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `extension-builders-ts` | `artifacts/**`, `model-mappings/**`, `hooks/**`, `templates/org-repo/**`, `ci/*.txt` | The fixture trees (`scripts/tests/lib/build-fixture-tree.ts`); hook descriptors (`scripts/tests/extension-descriptors.test.ts`); the extension sandbox skips `docs/` (`scripts/tests/lib/create-extension-sandbox.ts`, `SKIPPED_PREFIXES`, line 19); the launcher template file (`scripts/lib/launcher-types.ts`); the JavaScript and shell ratchet lists (`scripts/lib/ts-scope.ts`, `scripts/lib/ratchet-lists.ts`). |
| `skill-scripts-ts` | `artifacts/core/skills/**`, `artifacts/core/agents/**`, `artifacts/library/skills/**`, `config/**`, `docs/**` (class S), `README.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `DEVELOPMENT.md`, `.github/copilot-instructions.md`, `docker/e2e/README.md`, `tests/copilot-cli-integration.md`, `tests/extension-context-delivery-evidence.md`, `tests/gemini-extension-path-form.md`, `hooks/**`, `taskfiles/**`, `ci/*.txt` | The skill suites run the shipped skills (`scripts/tests/skill-scripts-mutation.test.ts`, `scripts/tests/skill-scripts-architect-measure-span.test.ts`); agent sources (`scripts/tests/callers-sweep.test.ts`); the harness-curator callers (`scripts/tests/lib/harness-curator-callers.ts`); the init templates (`scripts/tests/skill-scripts-init-config.test.ts`); `docs/pr-format.md` (`scripts/tests/skill-scripts-pr-logbook-copied.test.ts`); the ratchet lists (`scripts/tests/lib/callers-sweep.ts`); the sweep reads every tracked text file outside its allow list (`scripts/tests/lib/callers-sweep.ts`, `scannedFiles`, lines 46-53), so the nine markdown files above are literal reads, not exemptions (spec 0147 R17), and `docs/**` is its class S scan; hook friction (`scripts/tests/skill-scripts-harness-report-friction.test.ts`); the CI task file (`scripts/tests/lib/skill-scripts-pr-logbook-git-fixture.ts`). |
| `e2e` | `tests/e2e/**`, `Taskfile.yml`, `docs/cli-matrix.md` | The docs lock reads `tests/e2e/README.md` (`scripts/tests/e2e-docs-lock.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`); the defaults test reads `docs/cli-matrix.md` (`scripts/tests/e2e-defaults-config.test.ts`, line 122). Most e2e suites run on fixtures, so this row has the thinnest evidence. |
| `windows-crewrig-author` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/skills/**`, `config/**`, `model-mappings/**` | The author check reads the org and library artifacts, the model mappings (`scripts/tests/crewrig-author-check.test.ts`) and the shared references (`scripts/lib/crewrig-cli/author/check.ts`); the promote tests read the community tier and write a fixture into the sandbox org's `docs/` (`scripts/tests/crewrig-author-promote.test.ts`, line 2015); the setup writers read the core rules and system context (`scripts/lib/setup/cli-antigravity.ts`). |
| `windows-setup-entries` | `artifacts/**`, `config/**`, `model-mappings/**` | The fixture trees copy the artifacts and model mappings (`scripts/tests/lib/build-fixture-tree.ts`); the windows setup case table reads `config/` and `artifacts/core` (`scripts/tests/lib/windows-setup-cases.ts`). |
| `windows-build-components` | `artifacts/**`, `config/**`, `model-mappings/**`, `docs/cli-matrix.md`, `docs/cli-matrix/**` (class S), `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json` | The windows build proof reads the artifacts and model mappings (`scripts/tests/lib/windows-build-proof.ts`); the cli-matrix literal and scan follow the build-components-ts row, which reaches the builder (`scripts/lib/build-cli-matrix/run.ts`, lines 14-15), and the capability has no `paths:`, so its own closure is not computed; the release engine fixture writes its own `docs/NOTE.md` into a temp repo (`scripts/tests/lib/release-engine-fixture.ts`, lines 205-206); the CI task commands (`scripts/tests/lib/ci-task-commands.ts`); the capability files and pins (`scripts/tests/lib/ci-reference-fixtures.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |

## Over-declared reads

`golden-regen-base` and `golden-regen-skills` declare `ci/task-pin.json`,
`ci/yq-pin.json` and `ci/capabilities/**`, which their closures do not read;
only `golden-regen-setup` does. A wider declaration only adds runs and hides
none. Narrowing the two capabilities is a follow-up to their select lines.

## Wildcard reads

A `select.reads` entry with a wildcard (`*`, `?`, `[` or `{`) names a set of
files, so it does not show which files a suite reads. The planner accepts such
an entry in two cases only: it is a class S scan, declared in
`docs/test-selection/gap-declarations.json` under `patternScans` with the source
line that performs the scan; or it is one of the frozen `pendingWildcardReads`
pairs in the same file, which are the wildcard reads that predate this rule.
Any other wildcard stops `--gap-globs --write` and `--check` with
`select.reads <glob> is a wildcard: list the files read, or declare a class S scan`.

The pending list holds 69 pairs over 19 capabilities. It can only shrink: a pair
leaves it when its capability lists the files it reads or declares a class S
scan for the glob. No pair is under `docs/`, because the two `docs/**` scans, on
`docs-index` and `skill-scripts-ts`, are class S. Draining the rest is #2477,
which waits on #2453.

## Reading the table

Rows that declare `artifacts/**` or the manifest sources are broad: a change to
any shipped artifact or framework source selects them. The breadth is what
their suites read, so it is recorded here rather than narrowed. What the
shadow keeps is what the R11(b) replay measures (section below); the decision
to give the closure authority is #2432 (spec 0325, R13).

## Glob gap ledger

Generated by `scripts/test-select-replay.ts --gap-globs --write` (#2431) from the closures of the capabilities, the edge rule of [`scripts/lib/test-select/gap-classes.ts`](../scripts/lib/test-select/gap-classes.ts), the override list [`docs/test-selection/edge-overrides.txt`](test-selection/edge-overrides.txt) and `ci/capabilities/`. Each added path with its class and provenance is in [`docs/test-selection/glob-gap-proof.txt`](test-selection/glob-gap-proof.txt). `--check` fails when this section or the proof is stale.

The proof is a record: each capability section holds the fingerprint of its gap inputs. `--check` recomputes the fingerprints, and while one holds its recorded paths stand, so a tracked file that no closure reaches changes neither file. A closure, declaration or path change re-plans that capability only.

The edge rule: a static, dynamic or `require` import, a `test-select: loads` declaration and a shell or Python path token expand. A string literal that names a source file expands only when its target is a runnable entry and a call (`spawn`, `exec`, `fork`, `process.execPath`, `runNode…`, `nodeRun…`) sits in the window from 4 lines before to 3 lines after the literal; any other literal names its target, which is in the closure without its own edges followed. A literal whose value holds `*` is no edge. A pair of the override list is named even inside the window.

### Classes of added paths

| Class | Provenance |
| --- | --- |
| A, code edge, lossless (a capability with at most 50 lines) | entry and shortest import chain to a gap file |
| B, directory cover of the gap files (a unit above 50 lines, at 75%) | the code edge of the glob's gap file, and the cover |
| R, declared read (`select.reads`, file coverage) | audit row of the capability in [docs/test-selection.md](#per-capability-audit) |
| W, pattern read (rooted wildcard literal of a closure file) | source file and the number of its literals (no line number) |
| H, input of a check (its own `paths:`) | the check reads it (the provenance names the check) |
| S, pattern scan of a suite (`PATTERN_SCANS`) | the suite scans tracked files by pattern; the provenance names it and the run |
| T, own test of the gap listing (`OWN_TEST_WIRING`) | the PR wires the test into the job |
| C, R17 companion of the root Taskfile | R17 (spec 0278): a capability that lists the root Taskfile lists its companions |

Shard groups are one unit, as `scripts/tests/ci-launcher-shards.test.ts` requires: `crewrig-launcher-ts`, `crewrig-launcher-ts-b`; `windows-crewrig-launcher`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`. Each member gets the union of the members' paths, so the members keep the same triggers, paths and requires. The class of a group is B when one member is, or when the union is above 50 lines.

R17 companions: a capability whose `paths:` list the root Taskfile also lists `taskfiles/**`, `scripts/lib/taskfile-tree.ts`, `scripts/lib/taskfile-tree-parse.ts`, `scripts/lib/governance/taskfile-tree-guard.ts` (class C, spec 0278 R17).

### Class B, directory cover

A unit whose lossless collapse has more than 50 lines takes a directory cover of its gap files instead: a directory glob where at least 75% of its tracked files are covered, the gap files themselves elsewhere. The proof lists each glob with its class B provenance. A shard group is one unit, so its members share the same globs.

The class B capabilities: `extension-install`, `check-taskfile-tree-selftest`, `ci-parity`, `test-wiring-selftest`, `playwright-mcp`, `mempalace-session-check`, `build-components-ts`, `governance-checks-ts`, `model-ci-tooling-ts`, `install-ts`, `setup-modules-ts`. Their paths before and after are in the `## <id>` sections of the proof.

### Wildcard values dropped

In the closures of the capabilities with `paths:`, a value rooted at a repository directory is a pattern read (class W); the others are dropped, each with its source file, its reason and its sites in the proof. The reasons:

- unrooted: no repository directory at the root
- repository-dir template, target in closure / not read
- prose: the value holds a space
- relative to the source file, not rooted at a repository directory
- unsupported glob syntax (glob-engine.ts)
- fixture: an absolute or home path

### Over-declared reads left out

Class R leaves out these reads, which the audit marks over-declared (see [Over-declared reads](#over-declared-reads)):

- `golden-regen-base`: `ci/task-pin.json`, `ci/yq-pin.json`, `ci/capabilities/**`
- `golden-regen-skills`: `ci/task-pin.json`, `ci/yq-pin.json`, `ci/capabilities/**`

### Known pattern-scan gaps, follow-up

Each test or helper below runs `git ls-files` and scans the tracked files by a directory or a pattern that no capability's `paths:` reach. The rule adds no glob for them: a suite that scans by pattern gets a class S declaration (docs/test-selection/gap-declarations.json, patternScans), as the release driver does. A row here (knownPatternScanGaps) adds no glob. A change to only those files can skip the job. Follow-up: issue #2453 (detect capability path gaps from suites that scan files by pattern) derives them, or declares each one, or narrows its scan.

`scripts/tests/build-components-references.test.ts` (`build-components-ts`: the whole tree (untracked list)); `scripts/tests/ci-cache-guard-scan.test.ts` (`path-ownership-selftest`: scripts/lib/governance and scripts/lib/ci-cache-guard, with two script files); `scripts/tests/ci-pre-push-replay.test.ts` (`ci-pre-push-replay`: the whole tree (cached and other files)); `scripts/tests/create-extension-skeleton-toolchain.test.ts` (`extension-builders-ts`: the whole tree); `scripts/tests/e2e-toml-subset.test.ts` (`e2e`: every tracked *.toml file); `scripts/tests/extension-references.test.ts` (`test-wiring-selftest`: the whole tree (untracked list)); `scripts/tests/install-references.test.ts` (`install-ts`: the whole tree (untracked list)); `scripts/tests/setup-references.test.ts` (`setup-modules-ts, windows-setup-units`: the whole tree (untracked list)); `scripts/tests/packaging-file-size.test.ts` (`packaging-modules-ts`: the packaging and docs-index directories and a regex list of scripts); `scripts/tests/test-select-decide.test.ts` (`ci-parity`: the whole tree); `scripts/tests/model-ci-tooling-agent-profiles.test.ts` (`model-ci-tooling-ts`: artifacts/*/agents/*/AGENT.md); `scripts/tests/lib/golden-regen-selftest.ts` (`golden-regen-setup, golden-regen-skills, golden-regen-base`: the whole tree (cached and other files)); `scripts/tests/lib/ci-parity-fixture.ts` (`ci-parity`: ci/, .github/ and .gitlab-ci.yml); `scripts/tests/lib/extension-trees.ts` (`extension-builders-ts-node-24-0, install-ts, windows-extension-builders`: extensions/core/hello-world); `scripts/tests/lib/windows-build-proof.ts` (`windows-build-components`: the agent and skill directories of .agents, .claude, .gemini and .github); `scripts/tests/lib/release-engine-fixture.ts` (`release-tests, build-components-ts, windows-build-components`: scripts/ except scripts/tests); `scripts/tests/lib/callers-sweep.ts` (`skill-scripts-ts`: the whole tree); `scripts/tests/lib/create-extension-sandbox.ts` (`extension-builders-ts`: the whole tree); `scripts/tests/lib/differential-sandbox.ts` (`check-taskfile-tree-selftest`: the whole tree); `scripts/tests/lib/governance-sandbox.ts` (`owners of its importers`: caller-supplied pathspecs (not expanded by the survey)); `scripts/tests/lib/mutation-copy.ts` (`owners of its importers`: caller-supplied pathspecs (not expanded by the survey)).

### Override list

The pairs in [docs/test-selection/edge-overrides.txt](test-selection/edge-overrides.txt), each with its reason in that file. A pair that no window meets is an error of `--gap-globs`.

| Source | Target | Met by a window |
| --- | --- | --- |
| `scripts/tests/setup-chroma-unit.test.ts` | `scripts/tls-exec.ts` | yes |
| `scripts/tests/lib/windows-service-fixture.ts` | `scripts/lib/mempalace-http-wrapper.py` | yes |
| `scripts/tests/test-select-decide.test.ts` | `scripts/ci-paths-gate.ts` | yes |
| `scripts/tests/lib/skill-scripts-spec-author-cli.ts` | `scripts/ticket-pickup.ts` | yes |
| `scripts/tests/crewrig-template-lookup.test.ts` | `artifacts/core/skills/init-expertise/scripts/scaffold-config-file.ts` | yes |

## R11(b) replay evidence

Generated by `scripts/test-select-replay.ts --write` from `docs/test-selection/replay-rows.tsv`; rerun it after a change to the rows or to a declaration. For each failing row the head tree is read with the current library, and the diff base..head is decided for the failing capability in three stages, with opaque sites ignored (the delivered tree declares them all, R3). Stage 1 has no declaration: a selection by a fail-safe, definition, closure, unresolvable import or no-entry glob is selected. Stage 2 adds the reads and select declarations of this branch, stage 3 its loads edges: a selection that needs one of them is fixed by declaration. A row that no stage selects takes its committed manual outcome, not attributable (a reproduction on the base) or not reproducible (a failing and a passing run on a tree that still holds the diff), or it fails --check; a manual outcome on a row the shadow selects is a note. The strict column reruns the three stages without the literal edges of a value that holds `*` (a template substitution, its basename fallback included): miss when no stage selects. A golden-regen row is the historical golden-regen capability, or the three golden-regen-* capabilities of the head tree where those exist; its job ran them as one.

Outcomes of the 28 failing steps, spec outcome (first column): selected 24, fixed by declaration 3, not attributable 0, not reproducible 1, unclassified 0. Strict, wildcard literal edges excluded (diagnostic, #2432): selected 21, fixed by declaration 5, miss 2.

The base of each pull_request row is the merge base with the tip of the PR's own base branch at run creation (v3-F1, generalised to the PR's base branch); the main tip is kept in its own column.

| Run | Event | Head | Base | Main tip | Capability | Outcome | Reason and evidence | Strict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 48402335285 | push | a9596a2bc | 086a31ac9 | - | crewrig-launcher-ts | fixed by declaration | crewrig-launcher-ts: declared reads or select: reads, templates/org-repo/crewrig.pin.json matches templates/org-repo/** | fixed by declaration: crewrig-launcher-ts: declared reads or select: reads, templates/org-repo/crewrig.pin.json matches templates/org-repo/** |
| 48566809392 | push | 0e64002e1 | 8e4e50bcb | - | golden-regen | fixed by declaration | golden-regen: declared reads or select: reads, templates/org-repo/README.md matches templates/org-repo/** | fixed by declaration: golden-regen: declared reads or select: reads, templates/org-repo/README.md matches templates/org-repo/** |
| 48649652998 | pull_request #2267 into release/1822-distribution | 8593a2ccf | 5d6570a1c | e081ee054 | golden-regen | selected | golden-regen: closure, scripts/lib/manage/mcp-claude.ts reaches scripts/tests/lib/golden-regen-selftest.ts | fixed by declaration: golden-regen: declared reads or select: reads, taskfiles/ci/modules.yml matches taskfiles/** |
| 48731960466 | pull_request #2279 into release/1822-distribution | eed221555 | 9d532874e | e081ee054 | install-ts | selected | install-ts: closure, scripts/lib/manage/mcp-claude.ts reaches scripts/tests/install-all.test.ts | selected: install-ts: closure, scripts/lib/org-mcp.ts reaches scripts/tests/install-extension-reentrancy.test.ts |
| 48833819531 | pull_request #2297 into release/1822-distribution | 1bbc9b32f | 74cc2d92c | e081ee054 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/setup/org-roots.ts reaches scripts/tests/claude-profiles.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/org-roots.ts reaches scripts/tests/claude-profiles.test.ts |
| 48882989545 | pull_request #2307 into release/1822-distribution | 47cce736c | 1a8d5998a | e081ee054 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/crewrig-cli.ts reaches scripts/tests/setup-antigravity-hooks.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/catalogue.ts reaches scripts/tests/setup-catalogue.test.ts |
| 48892304356 | push | 9796a2c61 | 980508b25 | - | golden-regen | not reproducible | failed 48892304356, passed 48896877257 on 0e9ee2d78 (push); push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed | miss: manual evidence, not reproducible: failed 48892304356, passed 48896877257 on 0e9ee2d78 (push); push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed |
| 48903702949 | pull_request #2309 into release/1822-distribution | 3c2deaa07 | 0e9ee2d78 | e081ee054 | setup-oracle | selected | setup-oracle: closure, scripts/crewrig-cli.ts reaches scripts/tests/setup-entry-form.test.ts | selected: setup-oracle: closure, scripts/lib/mempalace-registration.ts reaches scripts/tests/setup-golden-antigravity.test.ts |
| 48921235815 | pull_request #2311 into release/1822-distribution | a4264d847 | cfff95d91 | e081ee054 | crewrig-launcher-ts | selected | crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed | selected: crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed |
| 48921326596 | pull_request #2309 into release/1822-distribution | c64009c68 | cfff95d91 | e081ee054 | setup-modules-ts | selected | setup-modules-ts: fail-safe, .github/workflows/_ci-integration.yml | selected: setup-modules-ts: fail-safe, .github/workflows/_ci-integration.yml |
| 48924321969 | pull_request #2311 into release/1822-distribution | 2e2e06857 | cfff95d91 | e081ee054 | crewrig-launcher-ts | selected | crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed | selected: crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed |
| 48953247769 | pull_request #2319 into release/1822-distribution | 76ddbf7a0 | e6d712d37 | e081ee054 | release-framework-modules-ts | selected | release-framework-modules-ts: closure, scripts/lib/framework-release/build-main.ts reaches scripts/tests/framework-release-build.test.ts; definition of release-framework-modules-ts changed | selected: release-framework-modules-ts: closure, scripts/lib/framework-release/build-main.ts reaches scripts/tests/framework-release-build.test.ts; definition of release-framework-modules-ts changed |
| 48957009195 | pull_request #2319 into release/1822-distribution | 6fbe9b869 | e6d712d37 | e081ee054 | setup-oracle | selected | setup-oracle: closure, scripts/lib/framework-release/build-main.ts reaches scripts/tests/setup-entry-form.test.ts | fixed by declaration: setup-oracle: declared reads or select: reads, artifacts/library/skills/harness-report/SKILL.md matches artifacts/library/** |
| 48965373400 | push | 22c0a5009 | 277baefd9 | - | crewrig-launcher-ts | selected | crewrig-launcher-ts: fail-safe, scripts/lib/usage-dashboard/package.json | selected: crewrig-launcher-ts: fail-safe, scripts/lib/usage-dashboard/package.json |
| 48974952120 | push | 80c3f9a60 | c35fcc37e | - | release-driver-modules-ts | fixed by declaration | release-driver-modules-ts: declared reads or select: reads, scripts/lib/framework-release/build-main.ts matches scripts/lib/framework-release/** | fixed by declaration: release-driver-modules-ts: declared reads or select: reads, scripts/lib/framework-release/build-main.ts matches scripts/lib/framework-release/** |
| 49347039378 | pull_request #2342 into release/1822-distribution | 014f15666 | ab0378a9f | 9c2eadd13 | mempalace | selected | mempalace: closure, scripts/lib/manage/descriptors.ts reaches scripts/tests/antigravity-manage-sandbox.test.ts | selected: mempalace: closure, scripts/lib/manage/descriptors.ts reaches scripts/tests/antigravity-tier-twin.test.ts |
| 49371448607 | pull_request #2348 into main | 0242f6642 | 9c2eadd13 | 9c2eadd13 | setup-modules-ts | selected | setup-modules-ts: closure, artifacts/library/skills/harness-curator/scripts/curate.py reaches scripts/tests/setup-antigravity-hooks.test.ts | selected: setup-modules-ts: closure, scripts/lib/usage-store/mcp.js reaches scripts/tests/setup-antigravity-statusline.test.ts |
| 49556689648 | pull_request #2357 into main | f857270dc | b9e63dc06 | b9e63dc06 | packaging-modules-ts | selected | packaging-modules-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: packaging-modules-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49568851566 | pull_request #2359 into release/1822-distribution | 098a82224 | c589be9fd | 5c4dee68d | release-framework-modules-ts | selected | release-framework-modules-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: release-framework-modules-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49572419179 | pull_request #2359 into release/1822-distribution | cf4ceac34 | c589be9fd | 5c4dee68d | mempalace | selected | mempalace: fail-safe, .github/workflows/_ci-gate.yml | selected: mempalace: fail-safe, .github/workflows/_ci-gate.yml |
| 49574736068 | pull_request #2359 into release/1822-distribution | 3bba33548 | c589be9fd | 5c4dee68d | crewrig-launcher-ts | selected | crewrig-launcher-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: crewrig-launcher-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49604833524 | pull_request #2363 into main | 01ff5dad3 | e3a42484f | e3a42484f | golden-regen | selected | golden-regen: closure, scripts/lib/governance/integration-inertness.ts reaches scripts/tests/lib/golden-regen-selftest.ts; note: manual evidence, not reproducible: failed 49604833524, passed 49608739396 on 2f7304352 (pull_request); PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1) | miss: manual evidence, not reproducible: failed 49604833524, passed 49608739396 on 2f7304352 (pull_request); PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1) |
| 49887008730 | pull_request #2381 into release/1822-distribution | 284fde839 | 35819ae16 | 8eaba7f94 | golden-regen-base | selected | golden-regen-base: fail-safe, .github/workflows/_ci-modules.yml | selected: golden-regen-base: fail-safe, .github/workflows/_ci-modules.yml |
| 50024658982 | pull_request #2385 into release/1822-distribution | f8d23bf51 | 6d9a0b3e7 | 8eaba7f94 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/crewrig-cli/env.ts reaches scripts/tests/setup-antigravity-hooks.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-antigravity-statusline.test.ts |
| 50025807484 | pull_request #2385 into release/1822-distribution | 95dd969d3 | 6d9a0b3e7 | 8eaba7f94 | setup-oracle | selected | setup-oracle: closure, scripts/lib/crewrig-cli/env.ts reaches scripts/tests/setup-entry-form.test.ts | selected: setup-oracle: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-golden-antigravity.test.ts |
| 50026940647 | pull_request #2388 into release/1822-distribution | a2e20aefb | 6d9a0b3e7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |
| 50030803267 | pull_request #2388 into release/1822-distribution | 2319f1e5e | 628c428c7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |
| 50033714751 | pull_request #2388 into release/1822-distribution | 50bd62ea4 | 628c428c7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |

### Manual evidence: the failing and passing runs

- Failing 48892304356 (head 9796a2c61, base 980508b25, main tip -) and passing 48896877257 (push, head 0e9ee2d78, base 9796a2c61, main tip -): the failing head is an ancestor of the passing head: yes; failing diff files 1, identical in the passing tree 1. push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed
- Failing 49604833524 (head 01ff5dad3, base e3a42484f, main tip e3a42484f) and passing 49608739396 (pull_request, head 2f7304352, base e3a42484f, main tip 03859aebb): the failing head is an ancestor of the passing head: yes; failing diff files 3, identical in the passing tree 1, differing docs/integration-inertness.md, scripts/lib/governance/integration-inertness.ts. PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1)

The R14 acceptance proof is committed in `docs/test-selection/r14-proof.txt` (`--write`).
