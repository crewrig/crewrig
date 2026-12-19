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
an entry in two cases only: a closure file declares the glob in a
`// test-select: scans <glob>` directive, a class S scan (spec 0325 R15 (a)), or the
glob is a `patternScans` entry of `docs/test-selection/gap-declarations.json`, which
names the suite and the source line that reads it; or it is one of the frozen
`pendingWildcardReads` pairs in the same file, which are the wildcard reads that
predate this rule. Any other wildcard stops `--gap-globs --write` and `--check` with
`select.reads <glob> is a wildcard: list the files read, or declare a class S scan`.

The pending list holds 69 pairs over 19 capabilities. It can only shrink: a pair
leaves it when its capability lists the files it reads, or when a closure file
declares that glob in `scans`; #2477 drains it and consumes only the `scans`
directives, the `patternScans` entries and the `patternScanExemptions` and
`scanCoverWaivers` tables (spec 0325 R15 (f)). No pair is under `docs/`: the `docs/**`
scan of `docs-index` is a `patternScans` entry (`scripts/lib/docs-index/walk.ts:38`),
and the one of `skill-scripts-ts` is a `scans` directive in
`scripts/tests/lib/callers-sweep.ts`. A library that walks a tree its caller hands it
takes a `patternScans` entry, not a directive: a directive in a library reaches every
importer, not only the suite that reads the tree (#2453).

## Reading the table

Rows that declare `artifacts/**` or the manifest sources are broad: a change to
any shipped artifact or framework source selects them. The breadth is what
their suites read, so it is recorded here rather than narrowed. What the
shadow keeps is what the R11(b) replay measures (section below); the decision
to give the closure authority is #2432 (spec 0325, R13).

## Pattern scans: three inputs (spec 0325 R15)

A suite that lists tracked files by a pattern (`git ls-files`, `git ls-tree`, or a walk of a tree) reads the planner through three inputs; class S derives from these alone (spec 0325 R15 (f)):

1. A `// test-select: scans <glob>` directive, in a file that enumerates the tracked files itself. Its glob becomes a class S path of each capability whose closure holds the file, by file coverage. For example `scripts/tests/lib/callers-sweep.ts` (`docs/**`) and `scripts/tests/setup-references.test.ts` (`ci/capabilities/**`).
2. The hand `patternScans` table of `docs/test-selection/gap-declarations.json`, for a reader library whose file list its caller chooses. A directive in such a library would reach every importer, not only the suite that reads the tree, so the entry names the capability, the glob, the suite and the source line instead. Three libraries take an entry: `scripts/lib/docs-index/walk.ts` (`docs/**`), `scripts/lib/ci-parity/reference-read.ts` (`ci/capabilities/**`) and `scripts/lib/build-cli-matrix/run.ts` (`docs/cli-matrix/**`).
3. The `patternScanExemptions` table, for an enumerator in code (a string or template literal, never a comment) that no glob expresses: a kind (`whole-tree-assert`, `whole-tree-copy`, `tooling` or `machinery`) and a reason. An enumerator with neither a directive nor an exemption is the finding `undeclared-scan`.

A glob whose cover would push a `per_class_jobs` class above its maximum may be waived by an entry of `scanCoverWaivers` (capability, glob, class and a reason naming the budget class). A waived pair adds no path and stays an open gap in the ledger. A waiver only shrinks: the gap listing raises `stale-waiver` when the glob is already covered, and `task ci:ci-budget` when the class has headroom. No waiver raises a maximum; `ci/ci-budget.yml` is not edited by the planner.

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
| S, pattern scan (a `scans` directive of a closure file, or a hand `patternScans` entry) | the suite scans tracked files by pattern; the provenance names the suite or the declaring file (spec 0325 R15) |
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

### Pattern scans

A suite that builds its own file list (`git ls-files`, `git ls-tree`) is skipped at pull-request time when the paths of its capability miss the files it scans (spec 0325 R15, #2453). A closure file declares what it scans with `// test-select: scans <glob>`: each glob becomes a class S path of every capability whose closure holds the file, by file coverage. A reader library whose file list its caller chooses is a hand `patternScans` entry of gap-declarations.json instead, with the suite and the source line. A file that no glob expresses is an exemption, with its kind and its reason. A glob whose cover would push a budget class over its maximum is a waiver, an owner decision; it stays an open gap until the class has headroom, and `task ci:ci-budget` then reports it stale.

A `whole-tree-assert` suite is decided by the merge queue only: `merge_group` selects everything (ADR-0030), so a pull request that breaks its assertion is not seen before the queue.

Declared scans:

| Declaring file | Globs | Capabilities whose closure holds it |
| --- | --- | --- |
| `scripts/tests/check-subagent-conventions.test.ts` | `scripts/tests/fixtures/subagent-conventions/pass/dist/library/**/*.md` | `check-description-length` |
| `scripts/tests/ci-cache-guard-scan.test.ts` | `scripts/ci-cache-guard.ts`, `scripts/lib/node-floor-guard.js`, `scripts/lib/ci-cache-guard/**`, `scripts/lib/governance/**` | `path-ownership-selftest` |
| `scripts/tests/crewrig-manifest-closure.test.ts` | `artifacts/library/**` | `crewrig-launcher-ts`, `windows-crewrig-launcher` |
| `scripts/tests/e2e-toml-subset.test.ts` | `**/*.toml` | `e2e` |
| `scripts/tests/framework-release-self-contained-manifest.test.ts` | `artifacts/core/system-context/**` | `release-framework-modules-ts` |
| `scripts/tests/install-file-size.test.ts` | `scripts/install-extension.ts`, `scripts/install-extension-all.ts`, `scripts/install-claude-plugin.ts`, `scripts/install-copilot-plugin.ts`, `scripts/install-antigravity-extension.ts`, `scripts/install-workspace.ts`, `scripts/manage-claude-component.ts`, `scripts/manage-copilot-component.ts`, `scripts/manage-antigravity-component.ts`, `scripts/manage-workspace-component.ts`, `scripts/link-extensions.ts`, `scripts/unlink-extensions.ts`, `scripts/unlink-component.ts`, `scripts/lib/link-or-copy*.ts`, `scripts/lib/component-roots.ts`, `scripts/lib/component-overlay.ts`, `scripts/lib/component-install.ts`, `scripts/lib/antigravity-migrate.ts`, `scripts/lib/manage/**/*.ts`, `scripts/lib/install/**/*.ts`, `scripts/tests/install*.test.ts`, `scripts/tests/manage*.test.ts`, `scripts/tests/link-or-copy*.test.ts`, `scripts/tests/component*.test.ts`, `scripts/tests/marketplace*.test.ts`, `scripts/tests/antigravity-tokens*.test.ts`, `scripts/tests/lib/install-sandbox.ts`, `scripts/tests/lib/manage-main-run.ts`, `scripts/tests/lib/component-twins-harness.ts`, `scripts/tests/lib/overlay-loop-box.ts`, `scripts/tests/lib/print-manage-declarations.ts`, `scripts/tests/lib/spawn-spy.ts` | `install-ts` |
| `scripts/tests/lib/callers-sweep.ts` | `docs/**` | `skill-scripts-ts` |
| `scripts/tests/lib/ci-parity-fixture.ts` | `ci/**`, `.github/**`, `.gitlab-ci.yml` | `check-taskfile-tree-selftest`, `ci-parity` |
| `scripts/tests/lib/docs-index-entry-tree.ts` | `scripts/build-docs-index.ts`, `scripts/lib/node-floor-guard.js`, `scripts/lib/docs-index/**` | `docs-index-selftest` |
| `scripts/tests/lib/extension-trees.ts` | `extensions/core/hello-world/**` | `extension-builders-ts`, `extension-builders-ts-node-24-0`, `crewrig-extension-ts`, `packaging-modules-ts`, `install-ts`, `windows-crewrig-extension`, `windows-setup-entries`, `windows-extension-builders`, `windows-install-entries` |
| `scripts/tests/lib/init-scaffold.ts` | `config/expertise/**`, `config/teams/**`, `config/level/**` | `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher` |
| `scripts/tests/lib/windows-build-proof.ts` | `.agents/agents/**`, `.agents/skills/**`, `.claude/agents/**`, `.claude/skills/**`, `.gemini/agents/**`, `.gemini/commands/**`, `.gemini/skills/**`, `.github/agents/**`, `.github/skills/**` | `check-taskfile-tree-selftest`, `build-components-ts`, `windows-build-components` |
| `scripts/tests/model-ci-tooling-agent-profiles.test.ts` | `artifacts/*/agents/*/AGENT.md` | `model-ci-tooling-ts` |
| `scripts/tests/monorepo-release-file-size.test.ts` | `scripts/lib/monorepo-release/**`, `scripts/lib/framework-release/**`, `scripts/tests/monorepo-release-*.test.ts`, `scripts/tests/lib/release-*.ts`, `scripts/monorepo-release.ts`, `scripts/framework-release-*.ts`, `scripts/tests/framework-release-*.test.ts`, `scripts/tests/lib/framework-release-*.ts` | `ci-parity`, `release-driver-modules-ts` |
| `scripts/tests/packaging-file-size.test.ts` | `scripts/lib/packaging/**`, `scripts/lib/docs-index/**`, `scripts/tests/tar-writer.test.ts`, `scripts/tests/packaging-file-size.test.ts`, `scripts/tests/docs-index.test.ts`, `scripts/tests/packaging-release-package.test.ts`, `scripts/tests/packaging-release-package-cli.test.ts`, `scripts/tests/packaging-spawn-tiers.test.ts`, `scripts/tests/packaging-entries.test.ts`, `scripts/tests/release-sync-manifests.test.ts`, `scripts/tests/packaging-release-differential.test.ts`, `scripts/tests/packaging-release-golden-portable.test.ts`, `scripts/tests/windows-packaging-entries.test.ts`, `scripts/tests/lib/tar-reader.ts`, `scripts/tests/lib/docs-index-trees.ts`, `scripts/tests/lib/release-sandbox.ts`, `scripts/tests/lib/packaging-release-*.ts`, `scripts/tests/lib/windows-packaging-*.ts`, `scripts/build-docs-index.ts`, `scripts/package-extension.ts`, `scripts/package-extensions.ts`, `scripts/release-package-extension.ts`, `scripts/release-sync-manifests.ts`, `scripts/monorepo-release.ts` | `packaging-modules-ts` |
| `scripts/tests/release-sync-manifests.test.ts` | `extensions/**/package.json`, `extensions/**/extension.json`, `extension-skeleton/**/package.json`, `extension-skeleton/**/extension.json` | `packaging-modules-ts` |
| `scripts/tests/setup-references.test.ts` | `ci/capabilities/**` | `setup-modules-ts`, `windows-setup-units` |
| `scripts/tests/test-select-decide.test.ts` | `scripts/ci-paths-gate.ts`, `scripts/lib/ci-paths-gate/**`, `scripts/lib/test-select/**`, `scripts/lib/ci-push/closure.ts`, `scripts/lib/taskfile-tree.ts`, `scripts/lib/taskfile-tree-parse.ts`, `scripts/lib/glob-engine.ts`, `scripts/lib/ci-parity/reference-read.ts`, `scripts/lib/ci-parity/state.ts`, `scripts/lib/ci-parity/select-field.ts`, `scripts/lib/yq-accessors/**` | `ci-parity` |

Exemptions (`patternScanExemptions`):

| Key (file or glob) | Kind | Reason | Capabilities |
| --- | --- | --- | --- |
| `scripts/tests/build-components-references.test.ts` | whole-tree-assert | asserts that no live instruction names the old component-build invocation in any tracked or untracked text file; no glob names every text file, so the merge queue decides it (merge_group selects everything, ADR-0030) | `build-components-ts` |
| `scripts/tests/install-references.test.ts` | whole-tree-assert | asserts that no live instruction names a retired install, manage or link shell script in any tracked or untracked text file; the merge queue decides it (merge_group selects everything, ADR-0030) | `install-ts` |
| `scripts/tests/extension-references.test.ts` | whole-tree-assert | asserts that no live instruction names a retired extension builder shell script in any tracked or untracked text file; the merge queue decides it (merge_group selects everything, ADR-0030) | `test-wiring-selftest` |
| `scripts/tests/setup-references.test.ts` | whole-tree-assert | asserts that no live instruction names a retired setup shell script in any tracked or untracked text file; its ci/capabilities/** directive covers the directory it reads, the merge queue decides the rest (ADR-0030) | `setup-modules-ts`, `windows-setup-units` |
| `scripts/tests/lib/callers-sweep.ts` | whole-tree-assert | the repository-wide scan of retired spellings over every tracked text file; its docs/** directive covers the hand entry it replaces, the merge queue decides the rest (ADR-0030) | `skill-scripts-ts` |
| `scripts/tests/crewrig-init-e2e.test.ts` | whole-tree-assert | asserts that the launcher is the only tracked file named crewrig, a name property of every tracked file that no glob expresses; the merge queue decides it (ADR-0030). Its single-path index lookup reads one file | `crewrig-launcher-ts`, `windows-crewrig-launcher` |
| `scripts/tests/create-extension-skeleton-toolchain.test.ts` | whole-tree-copy | copies every tracked file of the checkout into a sandbox for the scaffold gates; the gates read what their closure reaches, not a pattern of the copy | `extension-builders-ts` |
| `scripts/tests/lib/create-extension-sandbox.ts` | whole-tree-copy | copies every tracked file of the checkout into a throwaway repository root the scaffolder runs in (a sandbox, the assertion does not depend on which files exist) | `extension-render`, `org-workspaces-selftest`, `extension-builders-ts`, `windows-create-extension` |
| `scripts/tests/lib/differential-sandbox.ts` | whole-tree-copy | copies every tracked file of the checkout into the sandbox of the shell and TypeScript differential (a sandbox, not a pattern filter) | `check-taskfile-tree-selftest`, `model-ci-tooling-ts` |
| `scripts/tests/lib/golden-regen-selftest.ts` | whole-tree-copy | copies every tracked and untracked file of the checkout into the throwaway tree each golden regeneration runs on (a sandbox) | `golden-regen-setup`, `golden-regen-skills`, `golden-regen-base` |
| `scripts/tests/ci-pre-push-replay.test.ts` | whole-tree-copy | copies every tracked and untracked file of the checkout into a scratch copy for the replay of the build.yml failure classes (a sandbox) | `ci-pre-push-replay` |
| `scripts/tests/lib/release-engine-fixture.ts` | whole-tree-copy | copies the scripts tree of the checkout, minus scripts/tests, into the monorepo fixture the release engine runs in (a sandbox) | `build-components-ts`, `windows-build-components` |
| `scripts/tests/lib/governance-sandbox.ts` | whole-tree-copy | copies the git-tracked files under the pathspecs its callers pass into a sandbox; the callers choose the pathspecs, the copy is not a filter | `check-taskfile-tree-selftest`, `check-task-provisioning-selftest`, `ci-parity`, `test-wiring-selftest`, `ci-pre-push-replay`, `path-ownership-selftest`, `check-model-mappings`, `check-agent-profiles`, `check-description-length`, `agent-profile-migration`, `golden-regen-setup`, `setup-oracle`, `skill-evals-tests`, `build-components-ts`, `governance-checks-ts`, `model-ci-tooling-ts`, `setup-modules-ts`, `windows-model-ci-tooling`, `windows-build-components`, `windows-setup-units` |
| `scripts/tests/lib/mutation-copy.ts` | whole-tree-copy | copies the git-tracked files under the pathspecs its callers pass into a mutation copy; the callers choose the pathspecs | `component-drift-selftest`, `frontmatter`, `test-wiring-selftest`, `usage-record-schema`, `usage-attribution`, `usage-dashboard`, `agent-profile-migration`, `mempalace-transcript`, `worktree-guard`, `build-components-ts`, `windows-usage-capture`, `windows-build-components` |
| `scripts/tests/lib/build-sandbox.ts` | whole-tree-copy | copies the HEAD blobs under the pathspecs its callers pass into a fixture tree; the callers choose the pathspecs | `component-drift-selftest`, `frontmatter`, `test-wiring-selftest`, `agent-profile-migration`, `build-components-ts`, `windows-build-components` |
| `scripts/check-test-select.ts` | machinery | the entry of the selection gate: it lists the tracked files its checker indexes (SELECTION_MACHINERY, spec 0325 R5) | `check-test-select`, `check-test-select-selftest` |
| `scripts/lib/test-select/**` | machinery | the selection machinery: it lists the tracked files of the planner, the replay and the worker (SELECTION_MACHINERY, spec 0325 R5) | `paths-plan`, `check-test-select`, `check-taskfile-tree`, `check-taskfile-tree-selftest`, `ci-parity`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher` |
| `artifacts/core/skills/developer/scripts/pre-handoff.ts` | tooling | lists untracked files only (git ls-files --others) for the developer skill's handoff scope; no tracked file is enumerated | `skill-scripts-ts` |
| `scripts/lib/crewrig-cli/author/versions.ts` | tooling | lists the whole organization tree at the base commit to compare each blob id (the author versions check); a library, not a suite | `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/lib/framework-release/manifest.ts` | tooling | builds the set of tracked paths for the framework-release manifest check (membership, no pattern filter) | `build-components-ts`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `release-framework-modules-ts`, `setup-modules-ts`, `windows-crewrig-author`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher`, `windows-build-components`, `windows-setup-units` |
| `scripts/lib/governance/**` | tooling | governance checkers: the tracked markdown list of the link check and the model-mappings stems of the core-paths check, repository-wide tools of the governance gate, not suites | `repository-scan`, `check-taskfile-tree-selftest`, `governance-checks-ts` |
| `scripts/lib/skill-evals/hash.ts` | tooling | the content hash of one skill directory (a dynamic argument) and of the shared directory, read by the skill attestation; a library, its paths are not a fixed glob | `skill-evals-attestation`, `skill-evals-tests`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/lib/spec-ids/reserve-allocated.ts` | tooling | lists the specs tree at a reference ref to reserve spec ids; a spec tool, not a suite | `skill-scripts-ts` |
| `scripts/lib/spec-linter.js` | tooling | the spec linter lists the spec paths of the base branch to check status changes; a tool of the spec gate | `lint-specs`, `check-taskfile-tree-selftest`, `ci-pre-push-replay`, `lint-specs-selftest` |
| `scripts/lib/spec-status-derivation.ts` | tooling | derives spec status from the history of specs/ at each ref; a git-history tool, not a suite | `derive-spec-status` |
| `scripts/lib/sync-from-upstream/reconcile.ts` | tooling | lists one directory of the upstream FETCH_HEAD to reconcile an adopter's copy; a sync tool, not a suite | `core-paths` |
| `scripts/lib/ts-scope.ts` | tooling | the tracked-path list of the TypeScript scope of the ratchet and lint checks; a shared helper of the checks, not a suite | `ci-budget`, `ci-budget-selftest`, `ratchet`, `lint-typescript`, `lint-typescript-selftest`, `test-wiring-selftest`, `path-ownership`, `host-safety`, `build-components-ts`, `extension-builders-ts`, `skill-scripts-ts`, `install-ts`, `setup-modules-ts`, `ci-durations-refresh`, `windows-setup-units` |
| `scripts/tests/build-components-built-trees.test.ts` | tooling | lists the git-tracked files of a throwaway repository the build wrote (a sandbox of its own, not the checkout) | `lint-typescript-selftest` |
| `scripts/tests/check-taskfile-commands.test.ts` | tooling | a quoted git command in a fixture string of the forbidden-utility checker; no enumeration happens | `check-taskfile-commands-selftest`, `check-taskfile-tree`, `check-taskfile-tree-selftest` |
| `scripts/tests/check-test-select.test.ts` | tooling | a quoted git command in a test title, and a planted repository the test creates itself; no enumeration of the checkout | `check-test-select-selftest` |
| `scripts/tests/e2e-defaults-config.test.ts` | tooling | single-path index lookups (git ls-files --error-unmatch) of two named files, not a pattern | `e2e` |
| `scripts/tests/e2e-docs-lock.test.ts` | tooling | a single-path index lookup (git ls-files --error-unmatch) of one named file, not a pattern | `e2e` |
| `scripts/tests/lib/author-rig.ts` | tooling | lists the HEAD tree of a sandbox repository the test created, to append one raw entry; not the checkout | `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/tests/skill-evals-hash.test.ts` | tooling | a git command quoted in a test title; the revision reader it exercises reads one skill directory of a fixture repository | `skill-evals-tests` |
| `scripts/tests/usage-archive-scopes.test.ts` | tooling | the set of tracked names, used as a membership test of the hook closure (no pattern filter) | `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `windows-crewrig-launcher-b` |
| `scripts/tests/crewrig-author-promote.test.ts` | tooling | git plumbing names in a read-only allow-list and a recorder check, quoted in string literals; no enumeration happens | `ci-push-unfiltered`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/tests/test-select-gap-enum.test.ts` | tooling | fixture source text of the enumerator recogniser's own test, held in string literals; the enumerator is tested over in-memory text, no listing runs | `ci-parity` |
| `scripts/tests/test-select-gap-scans.test.ts` | tooling | fixture source text of the pure scan accounting's own test, held in string literals; the accounting is tested over in-memory files, no listing runs | `ci-parity` |
| `scripts/tests/test-select-gap-scans-run.test.ts` | tooling | fixture suites of the gap listing's own test, written into mkdtemp repositories; the git commands are the fixtures' text, the test lists no checkout file | `ci-parity` |
| `scripts/tests/test-select-gap-libscans.test.ts` | tooling | fixture library of the gap listing's own test, written into a mkdtemp repository; the git command is the fixture's text, the test lists no checkout file | `ci-parity` |

Open gaps, waived covers (`scanCoverWaivers`):

| Capability | Glob | Budget class | Reason |
| --- | --- | --- | --- |
| `ci-parity` | `.github/**` | `workflow` | owner decision, the orchestrator under the owner's standing authorisation, option A of #2453: the cover adds one job to the workflow class (ci-budget per_class_jobs, 17 of a maximum of 16 in draft and ready, measured on this branch against 16 at the merge-base); no maximum is raised |
| `model-ci-tooling-ts` | `artifacts/*/agents/*/AGENT.md` | `agent-prose` | owner decision, the orchestrator under the owner's standing authorisation, option A of #2453: the cover adds one job to the agent-prose class (ci-budget per_class_jobs, 30 of a maximum of 29 in draft and 36 of 35 in ready, measured on this branch against 29 at the merge-base); no maximum is raised |
| `install-ts` | `extensions/core/hello-world/**` | `extension` | owner decision, the orchestrator under the owner's standing authorisation, option A of #2453: the cover adds one job to the extension class (ci-budget per_class_jobs, 28 of a maximum of 27 in draft and 34 of 33 in ready, measured on this branch against 27 at the merge-base); no maximum is raised |
| `windows-build-components` | `.claude/skills/**` | `built-output` | owner decision, the orchestrator under the owner's standing authorisation (https://github.com/crewrig/crewrig/issues/2453#issuecomment-7875409637), option A of #2453: the cover adds one job to the built-output class (ci-budget per_class_jobs, 18 of a maximum of 17 in ready, 17 of 17 in draft, measured on this branch against 17 at the merge-base); windows-build-proof.ts asserts that the committed built trees equal the build, and component-drift already checks the same outputs; no maximum is raised |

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
