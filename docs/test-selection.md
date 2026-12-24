# Test selection: the data-read audit

<!-- crewrig-doc: section=reference nav_order=61 published=true title="Test selection: the data-read audit" -->

Spec 0325 (R4) requires a data-read audit before a capability carries
`select`. This page is that audit for the 22 capabilities that declare
`select: {mode: shadow, reads: [...]}` in `ci/capabilities/` (23 before
the retirement of `setup-differential` by issue #2495; spec 0325 R1, step 8
of the implementation plan of #2415). For each capability it records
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
| `scripts/tests/lib/launcher-rig.ts` | `templates/org-repo/**`, `templates/org-ci/**` and the framework manifest sources: `scripts/lib/**`, `scripts/*.ts`, `hooks/**`, `artifacts/core/**`, `config/**`, `model-mappings/**`, `schemas/**`, `tests/e2e/**`, `.github/skills/**`, `.claude/skills/**`, `.agents/skills/**`, `.gemini/**`, `crewrig.entry.json` | The rig archives the entries of `scripts/lib/framework-release/manifest.txt` (`testManifestEntries()`) and copies the launcher template `templates/org-repo/crewrig` (`LAUNCHER_FILE` in `scripts/lib/launcher-types.ts`). The manifest roots are `scripts/lib/`, `scripts/*.ts`, `artifacts/core/`, `config/`, `schemas/`, `tests/e2e/`, `.github/skills/`, `.claude/skills/`, `.agents/skills/`, `.gemini/` and `crewrig.entry.json`. `hooks/**` and `model-mappings/**` are not manifest roots: the launcher closure reads them (`scripts/tests/lib/launcher-rig.ts` for `hooks/`, `scripts/tests/crewrig-manifest-closure.test.ts` for `model-mappings/`). |
| `scripts/tests/setup-sandbox.test.ts`, `scripts/tests/lib/setup-sandbox.ts` | `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**` | The sandbox copies `artifacts/core/rules/60-memory.md`, `artifacts/core/rules/60-tools.md` and `artifacts/core/system-context` (`scripts/tests/lib/setup-sandbox.ts`, and the test's file list in `scripts/tests/setup-sandbox.test.ts`); the setup writers read the same rules (`scripts/lib/setup/cli-claude.ts`, `scripts/lib/setup/cli-antigravity.ts`). The fragments are read by the fixture-tree builder (`scripts/tests/lib/build-fixture-tree.ts`, `artifacts/core/fragments/subagent-conventions.md`); the shared tree is read by the component build's shared-reference reader (`scripts/lib/build-components/shared-references.ts`). |
| `scripts/tests/monorepo-release-file-size.test.ts` | `scripts/lib/monorepo-release/**`, `scripts/lib/framework-release/**`, and the files its `COVERED.patterns` match | The test counts the lines of each tracked file in its `COVERED` set (two directories and six name patterns, `scripts/tests/monorepo-release-file-size.test.ts`, lines 16 to 27), so the declaration is that set. The patterns name files outside the two directories, so they are declared as well. |

No golden-regeneration capability declares `templates/org-repo/**` in its `select`
line since #2487: its copy is a copy source (see the copy note below the R17 note).

## Per-capability audit

| Capability | Declared reads | Why (evidence) |
| --- | --- | --- |
| `crewrig-launcher-ts`, `crewrig-launcher-ts-b`, `windows-crewrig-launcher`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/claude-profiles/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/cli-matrix.md`, `docs/cli-matrix/**` (class S), `docs/usage-storage.md`, `docs/usage-attribution.md`, `docs/usage-organization.md`, `docs/usage-pricing.md`, `docs/agent-shell-environment.md`, `taskfiles/**`, `Taskfile.yml`, `crewrig.entry.json` | The antigravity migration reads the markers of the three non-core tiers (`scripts/lib/antigravity-migrate.ts`, `sourceMarkers`). The setup writers read the core rules, system context and Claude profiles (`scripts/lib/setup/cli-claude.ts`, `cli-antigravity.ts`). Org roots and init read `config/` and `model-mappings/` (`scripts/tests/crewrig-manifest-closure.test.ts`, `scripts/tests/lib/init-scaffold.ts`). Hook wiring reads `hooks/`. The runtime tests read `taskfiles/` and `Taskfile.yml` (`scripts/tests/crewrig-runtime-mempalace.test.ts`). The manifest rig adds `crewrig.entry.json` (shared declaration). The usage suite reads the four usage pages (`scripts/tests/crewrig-runtime-usage-env.test.ts`, line 158). `docs/agent-shell-environment.md` is named, not opened: the checkout hint names it (`scripts/lib/doctor-shell.ts`, line 29), which the machine suite asserts (`scripts/tests/crewrig-runtime-machine.test.ts`, lines 39 and 171), so the literal stays as the plan approved it. The cli-matrix builder names `docs/cli-matrix.md` as its target and scans `docs/cli-matrix/` (`scripts/lib/build-cli-matrix/run.ts`, lines 14 and 15, class S). |
| `crewrig-extension-ts`, `windows-crewrig-extension` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**` | The fixture trees copy `config/` and `model-mappings/` and the shipped artifacts (`scripts/tests/lib/org-rig.ts`, `scripts/tests/lib/build-fixture-tree.ts`); hook trees (`scripts/tests/lib/extension-trees.ts`); the framework-release bundle (`scripts/tests/framework-release-extensions-bundle.test.ts`). The scan does not resolve the exact artifact subtrees, so the whole tree is declared. |
| `setup-oracle` | `config/**`, `hooks/**`, `ci/capabilities/**`, `ci/task-pin.json`, `.gitlab-ci.yml` (#2487: `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**` and `model-mappings/**` removed) | Org config is read by the setup writers (`scripts/lib/setup/org-roots.ts`). The tier trees are not read: the listings of this suite are of synthesized `/tmp/build-fixture-*` trees, not of the repository's tiers (verdict rows below). Capability files and pins: `scripts/tests/lib/ci-reference-fixtures.ts`. `scripts/tests/setup-oracle-paths.test.ts` is in the `setup-oracle` closure only. The core rules, system context and fragments come from the sandbox declaration (Shared readers above). |
| `setup-modules-ts`, `windows-setup-units` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `ci/task-pin.json`, `.gitlab-ci.yml`, `Taskfile.yml` | The core rules, system context, fragments and shared trees come from the sandbox declaration. Tier markers and org config are read by the setup writers in both (`scripts/lib/antigravity-migrate.ts`, `scripts/lib/setup/org-roots.ts`). Capability files and pins, in both: `scripts/tests/lib/ci-reference-fixtures.ts`. `setup-modules-ts` and `windows-setup-units` also read `config/gemini/settings.json` (`scripts/tests/setup-gemini-settings.test.ts`), `config/copilot` (`scripts/tests/setup-mcp-copilot-step.test.ts`), the capability files (`scripts/tests/setup-references.test.ts`) and the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `setup-differential` (historical: retired by #2495) | `config/**`, `hooks/**`, `artifacts/FORMAT.md` (#2487: `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**` and `model-mappings/**` removed) | The readers of the declared reads: the setup writers (`scripts/lib/setup/cli-claude.ts`, `prompt-ids.ts`, `org-roots.ts`) and the format reference (`scripts/lib/build-components/format-reference.ts`). The tier trees, the core rules and `model-mappings/**` are not read on Linux: their per-CLI legs skip (`scripts/tests/lib/setup-differential-suite.ts:24`, `scripts/tests/lib/setup-sandbox.ts:23`), and the sandbox copy of them is a copy source (the copy note below the R17 note). Core trees come from the sandbox declaration. |
| `golden-regen-setup` | `hooks/**`, `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json`, `ci/yq-pin.json`, `.gitlab-ci.yml`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/subagent-conventions.md` (#2487: `artifacts/**` narrowed; `model-mappings/**` and `templates/org-repo/**` removed) | The self-test `scripts/tests/lib/golden-regen-selftest.ts` is in the closure. The setup writers read the core rules, with `60-memory.md` read 127 times (`scripts/lib/setup/files.ts:87`); the fixture tree reads the fragment (`scripts/tests/lib/setup-golden-tree.ts:138`); the port guard reads the system-context files (`scripts/tests/lib/golden-port-guard.ts:41`). The Taskfile tree is walked (`scripts/lib/taskfile-tree.ts:119`, kept under (b)(ii)). The pins and capability files are read through `scripts/lib/build-ci/reference.ts`, `scripts/lib/build-ci/tools.ts` and `scripts/tests/lib/ci-reference-fixtures.ts`. The copies of `model-mappings/**` and `templates/org-repo/**` are copy sources (the copy note below the R17 note). |
| `golden-regen-skills` | `model-mappings/**`, `hooks/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json`, `ci/yq-pin.json`, `.gitlab-ci.yml`, `artifacts/core/**`, `artifacts/library/agents/harness-curator/**`, `artifacts/library/skills/harness-curator/**`, `artifacts/library/skills/harness-report/**`, `artifacts/library/skills/user-validate/**`, `taskfiles/**` (#2487: `artifacts/**` narrowed; `templates/org-repo/**` removed) | The self-test is in the closure, and the taskfile-tree family runs `task --list-all` on the copy (`scripts/tests/lib/golden-regen-selftest.ts:51`, kept under (b)(ii)). The skill sources are read by the component resolver (`scripts/lib/component-resolve.ts:92`, `SKILL.md` and `AGENT.md`) and the line-ending scan (`scripts/lib/line-endings.ts:22`). The model resolver reads `model-mappings/**` (`scripts/lib/model-resolve/yaml-nodes.ts:114`, `scripts/lib/model-resolve/merge-root.ts:73`, kept under (b)(ii)). The `templates/org-repo/**` copy is a copy source (the copy note below the R17 note). The pins and capability files are declared, not read (see Over-declared reads). |
| `golden-regen-base` | `hooks/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json`, `ci/yq-pin.json`, `.gitlab-ci.yml`, `artifacts/core/fragments/subagent-conventions.md`, `artifacts/core/skills/github-actions/scripts/**`, `artifacts/core/skills/gitlab-ci/scripts/**`, `artifacts/core/skills/pr-reviewer/scripts/**` (#2487: `artifacts/**` narrowed; `model-mappings/**`, `templates/org-repo/**` removed; `taskfiles/**` kept as the R17 companion, with no declared read of its own) | The self-test is in the closure. Its fixture tree (`scripts/tests/lib/build-fixture-tree.ts:55`) and the packaging observer (`scripts/tests/lib/packaging-release-observe.ts:160`) read the fragment; the three skill script trees are run by the skill oracle (`scripts/tests/lib/skill-scripts-observe.ts:186`). The packaging differential writes its `docs/` entries as fixtures into its sandbox (`scripts/tests/lib/packaging-release-differential.ts`, line 71), so no real `docs/` file is read. The copies of `model-mappings/**` and `templates/org-repo/**` are copy sources (the copy note below the R17 note). The pins and capability files are declared, not read (see Over-declared reads). |
| `mempalace` | `artifacts/core/system-context/**`, `artifacts/core/rules/60-memory.md`, `artifacts/core/rules/60-tools.md`, `artifacts/core/fragments/subagent-conventions.md`, `config/gemini/settings.json`, `hooks/claude-transcript-hooks.json`, `hooks/copilot-transcript-hooks.json`, `hooks/antigravity-transcript-hooks.json`, `hooks/gemini-transcript-hooks.json`, `hooks/antigravity-statusline-shim.ts`, `ci/capabilities/integration-mempalace.yml` (#2487: the tier trees, `artifacts/core/rules/**`, `artifacts/core/fragments/**`, `config/**`, `hooks/**`, `model-mappings/**` and the rest of `ci/capabilities/**` narrowed or removed) | The system-context store test enumerates `artifacts/core/system-context/` and asserts on its content (`scripts/tests/system-context-store.test.ts:22`, `readdirSync`; kept under (b)(ii)) and reads the two rules files (`:19`). The fixture tree reads the fragment (`scripts/tests/lib/build-fixture-tree.ts:55`). The config and hook files are the ones their readers name: `config/gemini/settings.json` (`scripts/tests/mempalace-doctor-launch.test.ts:50`), the four `*-transcript-hooks.json` (`scripts/lib/hook-config.ts:95`) and the statusline shim (`scripts/lib/hook-statusline.ts:70`, a stat only). The CI reference reader opens every part file, and the suite consumes only its own entry (`scripts/lib/ci-parity/reference-read.ts:317`; the opened-not-consumed rule of the method). The per-glob verdicts are in the table "#2487 Linux pair verdicts". Its `cache.files` is explicit and does not change with `paths:`. |
| `install-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `Taskfile.yml` | The migration tests read artifact trees (`scripts/tests/antigravity-migrate.test.ts`); the setup writers read `config/` (`scripts/lib/setup/org-roots.ts`) and the core rules (`scripts/lib/setup/cli-antigravity.ts`); capability files (`scripts/tests/install-references.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `build-components-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/cli-matrix.md`, `docs/cli-matrix/**` (class S), `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json` | The build emits from the artifact tree (`scripts/tests/build-components-cleanup.test.ts`, `scripts/tests/lib/windows-build-proof.ts`); the release engine fixture writes its own `docs/NOTE.md` into a temp repo (`scripts/tests/lib/release-engine-fixture.ts`, lines 205-206); hook components (`scripts/tests/component-resolve.test.ts`); the cli-matrix builder names `docs/cli-matrix.md` and scans `docs/cli-matrix/` (`scripts/lib/build-cli-matrix/run.ts`, lines 14-15, class S); the CI task commands (`scripts/tests/lib/ci-task-commands.ts`); the capability files and pins (`scripts/tests/lib/ci-reference-fixtures.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `extension-builders-ts` | `artifacts/**`, `model-mappings/**`, `hooks/**`, `templates/org-repo/**`, `ci/*.txt` | The fixture trees (`scripts/tests/lib/build-fixture-tree.ts`); hook descriptors (`scripts/tests/extension-descriptors.test.ts`); the extension sandbox skips `docs/` (`scripts/tests/lib/create-extension-sandbox.ts`, `SKIPPED_PREFIXES`, line 19); the launcher template file (`scripts/lib/launcher-types.ts`); the JavaScript and shell ratchet lists (`scripts/lib/ts-scope.ts`, `scripts/lib/ratchet-lists.ts`). |
| `skill-scripts-ts` | `artifacts/core/skills/**`, `artifacts/core/agents/**`, `artifacts/library/skills/**`, `config/**`, `docs/**` (class S), `CLAUDE.md`, `CONTRIBUTING.md`, `DEVELOPMENT.md`, `.github/copilot-instructions.md`, `docker/e2e/README.md`, `tests/copilot-cli-integration.md`, `tests/extension-context-delivery-evidence.md`, `tests/gemini-extension-path-form.md`, `hooks/**`, `taskfiles/**`, `ci/*.txt` | The skill suites run the shipped skills (`scripts/tests/skill-scripts-mutation.test.ts`, `scripts/tests/skill-scripts-architect-measure-span.test.ts`); agent sources (`scripts/tests/callers-sweep.test.ts`); the harness-curator callers (`scripts/tests/lib/harness-curator-callers.ts`); the init templates (`scripts/tests/skill-scripts-init-config.test.ts`); `docs/pr-format.md` (`scripts/tests/skill-scripts-pr-logbook-copied.test.ts`); the ratchet lists (`scripts/tests/lib/callers-sweep.ts`); the sweep of every tracked text file outside its allow list (`scripts/tests/lib/callers-sweep.ts`, `scannedFiles`) moved to `callers-sweep` with #2476 and is no longer run by this job, so `README.md` has no reader here (traced, see the close-out of #2466 below); the other eight markdown files listed above were not traced for removal (the same run reads only `DEVELOPMENT.md`, once, at `scripts/tests/lib/skill-scripts-callers.ts:119`), and `docs/**` is its class S scan; hook friction (`scripts/tests/skill-scripts-harness-report-friction.test.ts`); the CI task file (`scripts/tests/lib/skill-scripts-pr-logbook-git-fixture.ts`). |
| `e2e` | `tests/e2e/**`, `Taskfile.yml`, `docs/cli-matrix.md` | The docs lock reads `tests/e2e/README.md` (`scripts/tests/e2e-docs-lock.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`); the defaults test reads `docs/cli-matrix.md` (`scripts/tests/e2e-defaults-config.test.ts`, line 122). Most e2e suites run on fixtures, so this row has the thinnest evidence. |
| `windows-crewrig-author` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/skills/**`, `config/**`, `model-mappings/**` | The author check reads the org and library artifacts, the model mappings (`scripts/tests/crewrig-author-check.test.ts`) and the shared references (`scripts/lib/crewrig-cli/author/check.ts`); the promote tests read the community tier and write a fixture into the sandbox org's `docs/` (`scripts/tests/crewrig-author-promote.test.ts`, line 2015); the setup writers read the core rules and system context (`scripts/lib/setup/cli-antigravity.ts`). |
| `windows-setup-entries` | `artifacts/core/fragments/subagent-conventions.md`, `config/**`, `model-mappings/**` | The fixture trees read the fragment (`scripts/tests/lib/build-fixture-tree.ts`, line 55) and copy the model mappings, a copy that no traced reader consumes (the copy note below the R17 note). The windows setup case table reads `config/` and copies `artifacts/core` into the sandbox (`scripts/tests/lib/windows-setup-cases.ts`, line 73); that copy source is not a declared read, and no process reads the sandbox copy on `windows-latest` (#2487). |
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
names the suite and the source line that reads it; or the glob is also a hand path of
the capability, a walk whose result a suite asserts on content (spec 0325 R16 (b)(ii)).
Any other wildcard stops `--gap-globs --write` and `--check` with
`select.reads <glob> is a wildcard: list the files read, or declare a class S scan`.

The frozen `pendingWildcardReads` list (69 pairs over 19 capabilities) is drained and
its key removed (#2477, spec 0325 R16 (c)); a fixture that still holds the key fails
`--check`. The narrowed reads, the kept walks and the whole-tree reads are recorded
below in "Narrowed reads (#2477)". No pair is under `docs/`: the `docs/**`
scan of `docs-index` is a `patternScans` entry (`scripts/lib/docs-index/walk.ts:38`),
and the one of `callers-sweep` a `patternScans` entry (`scripts/tests/lib/callers-sweep.ts`).
A shared library that scans a tree takes a `patternScans` entry, not a directive: a
directive in a library reaches every importer, not only the suites that call the scan (#2453).

## Narrowed reads (#2477)

Spec 0325 R16: each wildcard data glob of a capability that a `per_class_jobs`
reference file selects (spec 0147 R47), with what the closure reads. Evidence is a
source line, the line of the glob in the part file before the change, and, for the
Linux capabilities, the count of tracked files the suites read under the glob in a
traced run (an `fs` tracer preloaded in every Node process; the reads of the
`ci-cache-guard.ts --capability` hashing are left out). A Node trace cannot see a read
made by `git`, `cp` or the `task` binary, and the Linux-only or Windows legs that skip on
macOS read nothing: those globs are decided from the source. A reader that only
such a blind spot hides was a "kept (b)(iv)" row, an unproven keep. #2487 decided all 35 such
pairs with a trace of the leg that runs them (30 on Linux, 5 on `windows-latest`), so route (iv)
is retired and no row keeps a glob on it. "Whole-tree covered-by" rows are
the `wholeTreeReads` entries; their paths keep the task files the job's own task
reaches. A capability that lost the root `Taskfile.yml` has its own `covered-by` entry
for it. That route holds for the root file only while the task files the job reaches
use no root var but `REPO_DIR`, which the command of `check-taskfile-tree` resolves
too (#2477 gate c1). A task file that uses `GEMINI_HOME` or an `E2E_*` var (today
`taskfiles/e2e.yml` alone) keeps `Taskfile.yml` in the paths of every capability that
reaches it; none of the 30 does.

Rows: 255. Narrowed (a) 48, removed (a) 51, kept (b)(i) 1, kept (b)(ii) 85, kept (b)(iv)
0, kept by an R17 companion 1, whole-tree (b)(iii) covered-by 68 (38 `taskfiles/**` and 30 `Taskfile.yml`, the
generated "Whole-tree reads" table below), `fixture-copy` 0, and one row kept by spec
0290 R18 (`skill-evals-attestation` `artifacts/**`), whose narrowing waits for an owner
decision. The 5 Windows pairs of #2487 were decided on `windows-latest` (narrowed or removed in the
table below); the 30 Linux pairs decided in #2487 are in the table "#2487 Linux pair verdicts" below
the main table.

The 30 Linux pairs of #2487 were traced on Linux (Docker, Debian arm64, the image of CI) with two
tracers: `strace -f` (every process, `git`, `cp`, `task`) and a Node `fs` preload, propagated through
`NODE_OPTIONS`, that gives the caller `file:line`. A read is *opened* when any process opens the file
and *consumed* when a non-copy consumer reads its content; only consumed reads keep a glob. A fixture
copy, the `ci-cache-guard` hashing and the `ci-parity` reference parse are opened, not consumed, unless
a suite reads the content. A run that did not exit 0 is not used for a verdict: the Node run of `golden-regen-base`
(exit 201) serves only for the callers of its reads. The run outcome of each row is in the verdict table.

The 5 Windows pairs of #2487 were traced on `windows-latest` by a throwaway run of the real `task ci:<id>`
of each leg, with the same Node `fs` preload beside a headless Procmon capture (the branch and its runs
were deleted). Procmon confirmed that only `node.exe` reads these trees: `pwsh.exe` read none of the files
of the five pairs.

R17 note: `golden-regen-base` keeps `taskfiles/**` in its `paths:`. The job still lists `Taskfile.yml`,
and spec 0278 R17 makes the tree a companion of the root file: `--gap-globs --write` re-adds it. Its
`wholeTreeReads` (iii) route needs `Taskfile.yml` to leave that job too, with its own covered-by proof;
that is not decided here, so the row is `kept (R17 companion)`. Its two task files, `taskfiles/ci.yml`
(which includes `taskfiles/ci/integration.yml`) and `taskfiles/ci/integration.yml` (which defines
`ci:golden-regen-base`), are on the job's own path and under that tree, so the two entries that named
them were removed from `paths:` and `select.reads` together (#2487). Removing them from `paths:` alone
is not stable: `--gap-globs --write` re-adds a declared read to `paths:`.

Copy sources (#2487). A tree that a suite only copies into a sandbox, and whose copy no traced reader
consumes, is a copy source. Its source reads are opened, not consumed (the rule of the method above), so
they keep no glob and the row is `removed (a)`. The copy sources are `golden-regen-base` `model-mappings/**`
and `templates/org-repo/**`, `golden-regen-setup` `model-mappings/**` and `templates/org-repo/**`, and
`golden-regen-skills` `templates/org-repo/**`. The `artifacts/core` copy of `windows-setup-entries` is a copy
source too, but that row stays `narrowed (a)`: its `artifacts/**` keeps the one read the fixture builder
makes, the fragment, and the copy of `artifacts/core` adds no read. The `fixture-copy` counter
above (0) counts only the entries declared in `wholeTreeReads` of `docs/test-selection/gap-declarations.json`
(spec 0325 R16 (b)(iii)). No copy source is declared there: no traced reader consumes a copy, so none is needed.

| Capability | Glob | Decision | Now in paths | Evidence |
|---|---|---|---|---|
| `agent-profile-migration` | `.claude/**` | narrowed (a) | `.claude/agents/**` | trace 11/121 ; paths ci/capabilities/governance-other.yml:25 |
| `agent-profile-migration` | `artifacts/**` | narrowed (a) | `artifacts/core/agents/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/library/agents/**` | trace 15/262 ; paths ci/capabilities/governance-other.yml:19 |
| `alert-scheduled-failure-check` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-ci2.yml` | trace 0/38 ; paths ci/capabilities/governance-ci2.yml:440 |
| `alert-scheduled-failure-check` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci2.yml:437 |
| `alert-scheduled-failure-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-ci2.yml` | trace 0/38 ; paths ci/capabilities/governance-ci2.yml:396 |
| `alert-scheduled-failure-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci2.yml:393 |
| `build-components-ts` | `.claude/skills/**` | kept (b)(ii) | `.claude/skills/**` | scripts/lib/build-components/resources.ts:49 ; trace 109/109 ; paths ci/capabilities/modules-build.yml:74 |
| `build-components-ts` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; trace 262/262 ; paths ci/capabilities/modules-build.yml:65 |
| `build-components-ts` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/modules-build.yml:235 |
| `build-components-ts` | `config/**` | kept (b)(ii) | `config/**` | scripts/lib/build-components/resources.ts:49 ; trace 37/37 ; paths ci/capabilities/modules-build.yml:230 |
| `build-components-ts` | `hooks/**` | kept (b)(ii) | `hooks/**` | scripts/lib/build-components/resources.ts:49 ; trace 11/11 ; paths ci/capabilities/modules-build.yml:231 |
| `build-components-ts` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/modules-build.yml:233 |
| `check-agent-profiles` | `artifacts/**` | narrowed (a) | `artifacts/*/agents/**` `artifacts/core/fragments/**` | scripts/lib/build-components/conventions-block.ts:3 ; trace 13/262 ; paths ci/capabilities/governance-guards.yml:77 |
| `check-ci-parity` | `.github/workflows/**` | kept (b)(ii) | `.github/workflows/**` | scripts/lib/ci-parity/state.ts:85 ; trace 19/19 ; paths ci/capabilities/governance-ci2.yml:355 |
| `check-ci-parity` | `ci/**` | narrowed (a) | `ci/capabilities/**` `ci/task-pin.json` `ci/yq-pin.json` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 40/52 ; paths ci/capabilities/governance-ci2.yml:358 |
| `check-ci-parity` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:check-ci-parity` reaches `taskfiles/ci.yml` `taskfiles/ci/governance.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/governance-ci2.yml:359 |
| `check-ci-parity` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-ci2.yml:360 |
| `check-description-length` | `.claude/skills/**` | narrowed (a) | `.claude/skills/*/SKILL.md` | trace 15/109 ; paths ci/capabilities/governance-guards.yml:226 |
| `check-description-length` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | artifacts/core/skills/pr-reviewer/scripts/lint-skill.ts:166 ; trace 131/262 ; paths ci/capabilities/governance-guards.yml:225 ; walk asserted on content; the walk enumerates every skill directory, so a literal list would miss a new skill |
| `check-feedback-routing` | `artifacts/**` | narrowed (a) | `artifacts/*/skills/*/SKILL.md` `artifacts/*/agents/**` `artifacts/*/commands/**` | scripts/lib/governance/feedback-routing.ts:30 ; trace 30/262 ; paths ci/capabilities/governance-guards.yml:382 |
| `check-metadata-keys` | `artifacts/**` | narrowed (a) | `artifacts/*/skills/*/SKILL.md` `artifacts/*/agents/**` `artifacts/*/commands/**` | scripts/lib/governance/metadata-keys.ts:36 ; trace 30/262 ; paths ci/capabilities/governance-guards.yml:139 |
| `check-skill-versions` | `.claude/**` | removed (a) | - | scripts/lib/governance/skill-versions.ts:22 ; paths ci/capabilities/governance-guards.yml:196 |
| `check-skill-versions` | `artifacts/**` | narrowed (a) | `artifacts/core/skills/*/SKILL.md` `artifacts/library/skills/*/SKILL.md` `artifacts/community/skills/*/SKILL.md` `artifacts/*/commands/*.md` `artifacts/*/agents/*/AGENT.md` `artifacts/core/rules/*.md` `artifacts/core/system-context/*.md` | scripts/lib/governance/skill-versions.ts:22 ; paths ci/capabilities/governance-guards.yml:195 ; the Node trace is blind to git reads, so the pathspecs decide |
| `check-task-provisioning` | `.github/workflows/**` | kept (b)(ii) | `.github/workflows/**` | scripts/lib/ci-parity/state.ts:85 ; trace 19/19 ; paths ci/capabilities/governance-taskfile.yml:235 |
| `check-task-provisioning` | `ci/**` | kept (b)(ii) | `ci/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 52/52 ; paths ci/capabilities/governance-taskfile.yml:237 |
| `check-task-provisioning` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:238 |
| `check-task-provisioning-selftest` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-taskfile.yml:279 |
| `check-task-provisioning-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:278 |
| `check-taskfile-commands` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:14 |
| `check-taskfile-commands-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-taskfile.yml` | trace 0/38 ; paths ci/capabilities/governance-taskfile.yml:57 |
| `check-taskfile-commands-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:54 |
| `check-taskfile-tree` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-taskfile.yml:96 |
| `check-taskfile-tree` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:94 |
| `check-taskfile-tree-selftest` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-taskfile.yml:120 |
| `check-taskfile-tree-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-taskfile.yml:119 |
| `check-test-select` | `artifacts/**` | narrowed (a) | `artifacts/**/*.ts` `artifacts/**/*.js` `artifacts/**/*.mjs` | scripts/lib/test-select/resolve.ts:14 ; trace 57/262 ; paths ci/capabilities/governance-former-gate.yml:222 |
| `check-test-select` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-former-gate.yml:223 |
| `check-test-select` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/governance-former-gate.yml:229 ; the task binary reads it, which the Node trace cannot see |
| `check-test-select-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-former-gate.yml` | trace 0/38 ; paths ci/capabilities/governance-former-gate.yml:259 |
| `ci-file-limit` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci-shape.yml |
| `ci-parity` | `ci/**` | kept (b)(ii) | `ci/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 52/52 ; paths ci/capabilities/governance-ci.yml:69 |
| `ci-parity` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci.yml:60 |
| `ci-pre-push-replay` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; trace 262/262 ; paths ci/capabilities/governance-ci2.yml:103 |
| `ci-pre-push-replay` | `ci/**` | kept (b)(ii) | `ci/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 52/52 ; paths ci/capabilities/governance-ci2.yml:93 |
| `ci-pre-push-replay` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci2.yml:92 |
| `ci-push-unfiltered` | `.github/workflows/**` | kept (b)(ii) | `.github/workflows/**` | scripts/lib/ci-parity/state.ts:85 ; trace 19/19 ; paths ci/capabilities/governance-ci-shape.yml |
| `ci-push-unfiltered` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci-shape.yml |
| `ci-push-unfiltered` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci-shape.yml |
| `cli-matrix-fresh-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/extensions-other.yml` | trace 0/38 ; paths ci/capabilities/extensions-other.yml:368 |
| `cli-matrix-fresh-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/extensions.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/extensions-other.yml:365 |
| `component-drift` | `.claude/skills/**` | kept (b)(ii) | `.claude/skills/**` | scripts/lib/build-components/resources.ts:49 ; trace 109/109 ; paths ci/capabilities/extensions-build.yml:58 |
| `component-drift` | `artifacts/**` | narrowed (a) | `artifacts/FORMAT.md` `artifacts/core/**` `artifacts/library/**` | scripts/lib/build-components/resources.ts:49 ; trace 253/262 ; paths ci/capabilities/extensions-build.yml:51 |
| `component-drift-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/extensions-build.yml` | trace 0/38 ; paths ci/capabilities/extensions-build.yml:125 |
| `component-drift-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/extensions.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/extensions-build.yml:122 |
| `crewrig-extension-ts` | `artifacts/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` `artifacts/library/**` | scripts/lib/crewrig-cli/compile.ts:103 ; trace 49/262 ; paths ci/capabilities/modules-extension.yml:88 |
| `crewrig-extension-ts` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | trace 15/218 ; paths ci/capabilities/modules-extension.yml:47 |
| `crewrig-launcher-ts` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/modules-other.yml:396 |
| `crewrig-launcher-ts` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/modules-other.yml:346 |
| `crewrig-launcher-ts` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/modules-other.yml:397 |
| `crewrig-launcher-ts` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:crewrig-launcher-ts` reaches `taskfiles/ci.yml` `taskfiles/ci/modules.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/modules-other.yml:405 ; select.reads ci/capabilities/modules-other.yml:411 |
| `crewrig-launcher-ts` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/modules.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/modules-other.yml:404 |
| `crewrig-launcher-ts-b` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/modules-launcher.yml:100 |
| `crewrig-launcher-ts-b` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/modules-launcher.yml:50 |
| `crewrig-launcher-ts-b` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/modules-launcher.yml:101 |
| `crewrig-launcher-ts-b` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:crewrig-launcher-ts-b` reaches `taskfiles/ci.yml` `taskfiles/ci/modules.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/modules-launcher.yml:109 ; select.reads ci/capabilities/modules-launcher.yml:115 |
| `crewrig-launcher-ts-b` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/modules.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/modules-launcher.yml:108 |
| `docs-index-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/extensions-other.yml` | trace 0/38 ; paths ci/capabilities/extensions-other.yml:287 |
| `docs-index-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/extensions.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/extensions-other.yml:284 |
| `e2e` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/tests/e2e-taskfile-surface.test.ts:20 ; paths ci/capabilities/integration-other.yml:260 |
| `extension-builders-ts` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/modules-build.yml:357 ; the builds are asserted, so not fixture-copy |
| `extension-builders-ts` | `ci/*.txt` | kept (b)(ii) | `ci/*.txt` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/modules-build.yml:361 ; the builds are asserted, so not fixture-copy |
| `extension-builders-ts` | `hooks/**` | kept (b)(ii) | `hooks/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/modules-build.yml:359 ; the builds are asserted, so not fixture-copy |
| `extension-builders-ts` | `model-mappings/**` | kept (b)(ii) | `model-mappings/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/modules-build.yml:358 ; the builds are asserted, so not fixture-copy |
| `extension-builders-ts` | `templates/org-repo/**` | kept (b)(ii) | `templates/org-repo/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/modules-build.yml:360 ; the builds are asserted, so not fixture-copy |
| `extension-install` | `artifacts/**` | narrowed (a) | `artifacts/core/fragments/subagent-conventions.md` | scripts/tests/lib/build-fixture-tree.ts:49 ; trace 1/262 ; paths ci/capabilities/extensions-other.yml:192 |
| `extension-manifest` | `artifacts/**` | removed (a) | - | scripts/lib/extension/check-scan.ts:32 ; trace 0/262 ; paths ci/capabilities/extensions-other.yml:127 |
| `extension-render` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; trace 262/262 ; paths ci/capabilities/extensions-other.yml:38 |
| `extension-render` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/extensions-other.yml:33 |
| `frontmatter` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; trace 262/262 ; paths ci/capabilities/governance-former-gate.yml:23 |
| `gitlab-ci-check` | `.github/workflows/**` | removed (a) | - | trace 0/19 ; paths ci/capabilities/governance-ci2.yml:323 |
| `gitlab-ci-check` | `ci/**` | narrowed (a) | `ci/capabilities/**` `ci/task-pin.json` `ci/yq-pin.json` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 40/52 ; paths ci/capabilities/governance-ci2.yml:326 |
| `gitlab-ci-check` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:gitlab-ci-check` reaches `taskfiles/ci.yml` `taskfiles/ci/governance.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/governance-ci2.yml:327 |
| `gitlab-ci-check` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-ci2.yml:328 |
| `golden-regen-base` | `artifacts/**` | narrowed (a) | `artifacts/core/fragments/subagent-conventions.md` `artifacts/core/skills/github-actions/scripts/**` `artifacts/core/skills/gitlab-ci/scripts/**` `artifacts/core/skills/pr-reviewer/scripts/**` | #2487 verdict below ; paths ci/capabilities/integration-golden.yml:109-112 |
| `golden-regen-base` | `model-mappings/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-golden.yml:120 |
| `golden-regen-base` | `taskfiles/**` | kept (R17 companion) | `taskfiles/**` (kept by R17, see the note above; no declared read of its own) | #2487 verdict below ; paths ci/capabilities/integration-golden.yml:115 |
| `golden-regen-base` | `templates/org-repo/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-golden.yml:120 |
| `golden-regen-setup` | `artifacts/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/fragments/subagent-conventions.md` | #2487 verdict below ; paths ci/capabilities/integration-golden.yml:29-31 |
| `golden-regen-setup` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/integration-golden.yml:32 |
| `golden-regen-setup` | `model-mappings/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-golden.yml:40 |
| `golden-regen-setup` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/integration-golden.yml:23 |
| `golden-regen-setup` | `templates/org-repo/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-golden.yml:40 |
| `golden-regen-skills` | `artifacts/**` | narrowed (a) | `artifacts/core/**` and the four `artifacts/library/` subtrees (harness-curator agent and skill, harness-report, user-validate) | #2487 verdict below ; paths ci/capabilities/integration-golden.yml:69-73 |
| `golden-regen-skills` | `model-mappings/**` | kept (b)(ii) | `model-mappings/**` | scripts/lib/model-resolve/yaml-nodes.ts:114 ; scripts/lib/model-resolve/merge-root.ts:73 ; paths ci/capabilities/integration-golden.yml:68 |
| `golden-regen-skills` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/tests/lib/golden-regen-selftest.ts:51 ; paths ci/capabilities/integration-golden.yml:74 |
| `golden-regen-skills` | `templates/org-repo/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-golden.yml:81 |
| `host-safety-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-ci2.yml` | trace 0/38 ; paths ci/capabilities/governance-ci2.yml:272 |
| `host-safety-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-ci2.yml:269 |
| `install-ts` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; trace 262/262 ; paths ci/capabilities/modules-setup.yml:170 |
| `install-ts` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/modules-setup.yml:174 |
| `install-ts` | `config/**` | kept (b)(ii) | `config/**` | scripts/lib/build-components/resources.ts:49 ; trace 37/37 ; paths ci/capabilities/modules-setup.yml:171 |
| `install-ts` | `hooks/**` | kept (b)(ii) | `hooks/**` | scripts/lib/build-components/resources.ts:49 ; trace 11/11 ; paths ci/capabilities/modules-setup.yml:173 |
| `install-ts` | `model-mappings/**` | kept (b)(ii) | `model-mappings/**` | scripts/lib/build-components/resources.ts:49 ; trace 8/8 ; paths ci/capabilities/modules-setup.yml:172 |
| `install-ts` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/modules-setup.yml:178 |
| `lint-specs-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-other.yml` | trace 0/38 ; paths ci/capabilities/governance-other.yml:187 |
| `lint-specs-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-other.yml:184 |
| `lint-typescript-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-former-gate.yml` | trace 0/38 ; paths ci/capabilities/governance-former-gate.yml:361 |
| `lint-typescript-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-former-gate.yml:358 |
| `mempalace` | `artifacts/community/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-mempalace.yml:96 |
| `mempalace` | `artifacts/core/fragments/**` | narrowed (a) | `artifacts/core/fragments/subagent-conventions.md` | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:59 |
| `mempalace` | `artifacts/core/rules/**` | narrowed (a) | `artifacts/core/rules/60-memory.md` `artifacts/core/rules/60-tools.md` | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:57-58 |
| `mempalace` | `artifacts/core/system-context/**` | kept (b)(ii) | `artifacts/core/system-context/**` | scripts/tests/system-context-store.test.ts:22 (readdirSync), :31, :46 (statSync) ; paths ci/capabilities/integration-mempalace.yml:56 |
| `mempalace` | `artifacts/library/**` | removed (a) | - | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:41-42 (cache-guard only) |
| `mempalace` | `artifacts/org/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-mempalace.yml:96 |
| `mempalace` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/integration-mempalace.yml` | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:66 |
| `mempalace` | `config/**` | narrowed (a) | `config/gemini/settings.json` (`config/copilot/*.json.template` already listed) | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:60 |
| `mempalace` | `hooks/**` | narrowed (a) | `hooks/{claude,copilot,antigravity,gemini}-transcript-hooks.json` `hooks/antigravity-statusline-shim.ts` (the two `.ts` hooks already listed) | #2487 verdict below ; paths ci/capabilities/integration-mempalace.yml:61-65 |
| `mempalace` | `model-mappings/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-mempalace.yml:96 |
| `org-workspaces-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/extensions-other.yml:416 |
| `path-ownership-selftest` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci2.yml:177 |
| `path-ownership-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-ci2.yml:174 |
| `ratchet-selftest` | `ci/capabilities/**` | narrowed (a) | `ci/capabilities/governance-former-gate.yml` | trace 0/38 ; paths ci/capabilities/governance-former-gate.yml:315 |
| `ratchet-selftest` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/governance-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/governance-former-gate.yml:312 |
| `release-framework-modules-ts` | `artifacts/core/rules/**` | kept (b)(ii) | `artifacts/core/rules/**` | scripts/lib/setup/cli-antigravity.ts:78 ; trace 2/2 ; paths ci/capabilities/modules-release.yml:104 |
| `runtime-foundations` | `.github/workflows/**` | kept (b)(ii) | `.github/workflows/**` | scripts/lib/ci-parity/state.ts:85 ; trace 19/19 ; paths ci/capabilities/integration-foundations.yml:38 |
| `runtime-foundations` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/integration-foundations.yml:40 |
| `runtime-foundations` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/integration-foundations.yml:43 |
| `setup-differential` (historical: retired by #2495) | `artifacts/community/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/core/rules/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/library/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/org/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `model-mappings/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/extensions-build.yml:188 |
| `setup-modules-ts` | `artifacts/community/**` | kept (b)(ii) | `artifacts/community/**` | scripts/lib/build-components/resources.ts:49 ; trace 7/7 ; paths ci/capabilities/modules-setup2.yml:350 |
| `setup-modules-ts` | `artifacts/library/**` | kept (b)(ii) | `artifacts/library/**` | scripts/lib/build-components/resources.ts:49 ; trace 34/34 ; paths ci/capabilities/modules-setup2.yml:349 |
| `setup-modules-ts` | `artifacts/org/**` | kept (b)(ii) | `artifacts/org/**` | scripts/lib/build-components/resources.ts:49 ; trace 2/2 ; paths ci/capabilities/modules-setup2.yml:351 |
| `setup-modules-ts` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/modules-setup2.yml:358 |
| `setup-modules-ts` | `config/**` | kept (b)(ii) | `config/**` | scripts/lib/build-components/resources.ts:49 ; trace 37/37 ; paths ci/capabilities/modules-setup2.yml:352 |
| `setup-modules-ts` | `hooks/**` | kept (b)(ii) | `hooks/**` | scripts/lib/build-components/resources.ts:49 ; trace 11/11 ; paths ci/capabilities/modules-setup2.yml:354 |
| `setup-modules-ts` | `model-mappings/**` | kept (b)(ii) | `model-mappings/**` | scripts/lib/build-components/resources.ts:49 ; trace 8/8 ; paths ci/capabilities/modules-setup2.yml:353 |
| `setup-modules-ts` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/modules-setup2.yml:359 |
| `setup-oracle` | `artifacts/community/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `artifacts/core/rules/**` | kept (b)(ii) | `artifacts/core/rules/**` | scripts/lib/setup/cli-antigravity.ts:78 ; trace 2/2 ; paths ci/capabilities/integration-other.yml:19 |
| `setup-oracle` | `artifacts/library/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `artifacts/org/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/integration-other.yml:44 |
| `setup-oracle` | `model-mappings/**` | removed (a) | - | #2487 verdict below ; select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:setup-oracle` reaches `taskfiles/ci.yml` `taskfiles/ci/integration.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/integration-other.yml:47 ; select.reads ci/capabilities/integration-other.yml:53 |
| `setup-oracle` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/integration.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/integration-other.yml:48 |
| `skill-evals-attestation` | `artifacts/**` | kept (spec 0290 R18) | `artifacts/**` | scripts/lib/skill-evals/select.ts:59, hash.ts:47 ; trace 125/262 ; paths ci/capabilities/integration-other.yml:325 ; the closure reads only `artifacts/*/skills/**` and `artifacts/core/shared/references/**`, but the acceptance of spec 0290 R18 requires a paths filter of this capability to include `artifacts/**` (scripts/tests/skill-evals-no-model-ci.test.ts:43), and #2477 amends no spec but 0147 and 0287: the narrowing waits for an owner decision |
| `skill-scripts-ts` | `artifacts/**` | narrowed (a) | `artifacts/*/skills/**` `artifacts/core/agents/**` | trace 89/262 ; paths ci/capabilities/modules-other.yml:23 |
| `skill-scripts-ts` | `ci/*.txt` | removed (a) | - | scripts/lib/ts-scope.ts:113 ; trace 0/8 ; paths ci/capabilities/modules-other.yml:92 |
| `skill-scripts-ts` | `config/**` | narrowed (a) | `config/PROFILE.md.template` `config/SOUL.md.template` | artifacts/core/skills/init-expertise/scripts/scaffold-config-file.ts:153 ; trace 2/37 ; paths ci/capabilities/modules-other.yml:89 |
| `skill-scripts-ts` | `hooks/**` | removed (a) | - | scripts/tests/lib/worktree-fixtures.ts:25 ; trace 0/11 ; paths ci/capabilities/modules-other.yml:91 |
| `skill-scripts-ts` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:skill-scripts-ts` reaches `taskfiles/ci.yml` `taskfiles/ci/modules.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/modules-other.yml:25 |
| `skill-scripts-ts` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/modules.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/modules-other.yml:26 |
| `test-wiring` | `.github/workflows/*.yml` | kept (b)(ii) | `.github/workflows/*.yml` | scripts/lib/governance/test-wiring.ts:5 ; trace 19/19 ; paths ci/capabilities/governance-ci2.yml:25 |
| `test-wiring` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci2.yml:27 |
| `test-wiring` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci2.yml:28 |
| `test-wiring-selftest` | `artifacts/*/skills/**/*.md` | kept (b)(ii) | `artifacts/*/skills/**/*.md` | scripts/check-skill-quality.ts:88 ; trace 83/83 ; paths ci/capabilities/governance-ci2.yml:64 |
| `test-wiring-selftest` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; trace 38/38 ; paths ci/capabilities/governance-ci2.yml:63 |
| `test-wiring-selftest` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; trace 21/21 ; paths ci/capabilities/governance-ci2.yml:60 |
| `windows-build-components` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; paths ci/capabilities/windows-other.yml:209 ; entries are build-components-ts and frontmatter entries, which read the whole tree |
| `windows-build-components` | `ci/capabilities/**` | kept (b)(i) | `ci/capabilities/**` | scripts/lib/ci-parity/reference-read.ts:177 ; paths ci/capabilities/windows-other.yml:220 ; class S scan cover |
| `windows-build-components` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/taskfile-tree.ts:119 ; paths ci/capabilities/windows-other.yml:199 ; build-components-ts reads 21/21 |
| `windows-chroma-trio` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:94 |
| `windows-chroma-trio` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-chroma-trio` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:83 |
| `windows-chroma-trio` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:84 |
| `windows-create-extension` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; trace 262/262 ; paths ci/capabilities/windows-setup.yml:42 |
| `windows-create-extension` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; trace 21/21 ; paths ci/capabilities/windows-setup.yml:32 |
| `windows-crewrig-author` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-author.yml:47 ; Windows entries are a subset of the Linux launcher entries |
| `windows-crewrig-author` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/windows-author.yml:32 ; Windows entries are a subset of the crewrig-launcher-ts and -b entries (closure match); Linux trace applies |
| `windows-crewrig-author` | `artifacts/core/skills/**` | kept (b)(ii) | `artifacts/core/skills/**` | ci/capabilities/windows-author.yml:53 ; paths ci/capabilities/windows-author.yml:37 ; consequence of narrowing artifacts/core/**: the declared read stays a hand path |
| `windows-crewrig-author` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-author.yml:48 |
| `windows-crewrig-extension` | `artifacts/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` `artifacts/library/**` | scripts/lib/crewrig-cli/compile.ts:103 ; trace 49/262 ; paths ci/capabilities/windows-extension.yml:91 ; 5 of 6 entries are crewrig-extension-ts entries; install-plugin-windows-space.test.ts reads no artifact |
| `windows-crewrig-extension` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | trace 15/218 ; paths ci/capabilities/windows-extension.yml:51 |
| `windows-crewrig-launcher` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:369 ; Windows entries are a subset of the Linux launcher entries |
| `windows-crewrig-launcher` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/windows-launcher.yml:319 ; Windows entries are a subset of the crewrig-launcher-ts and -b entries (closure match); Linux trace applies |
| `windows-crewrig-launcher` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:370 |
| `windows-crewrig-launcher` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-crewrig-launcher` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-launcher.yml:378 ; select.reads ci/capabilities/windows-launcher.yml:384 |
| `windows-crewrig-launcher` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-launcher.yml:377 |
| `windows-crewrig-launcher-b` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:100 ; Windows entries are a subset of the Linux launcher entries |
| `windows-crewrig-launcher-b` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/windows-launcher.yml:50 ; Windows entries are a subset of the crewrig-launcher-ts and -b entries (closure match); Linux trace applies |
| `windows-crewrig-launcher-b` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:101 |
| `windows-crewrig-launcher-b` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-crewrig-launcher-b` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-launcher.yml:109 ; select.reads ci/capabilities/windows-launcher.yml:115 |
| `windows-crewrig-launcher-b` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-launcher.yml:108 |
| `windows-crewrig-launcher-c` | `artifacts/community/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:231 ; Windows entries are a subset of the Linux launcher entries |
| `windows-crewrig-launcher-c` | `artifacts/core/**` | narrowed (a) | `artifacts/core/rules/**` `artifacts/core/system-context/**` `artifacts/core/claude-profiles/**` `artifacts/core/fragments/**` `artifacts/core/shared/**` | scripts/lib/framework-release/manifest.txt:1 ; paths ci/capabilities/windows-launcher.yml:181 ; Windows entries are a subset of the crewrig-launcher-ts and -b entries (closure match); Linux trace applies |
| `windows-crewrig-launcher-c` | `artifacts/org/**` | removed (a) | - | scripts/lib/crewrig-cli/scaffold.ts:13 ; paths ci/capabilities/windows-launcher.yml:232 |
| `windows-crewrig-launcher-c` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-crewrig-launcher-c` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-launcher.yml:240 ; select.reads ci/capabilities/windows-launcher.yml:246 |
| `windows-crewrig-launcher-c` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-launcher.yml:239 |
| `windows-doctor-repair` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:197 |
| `windows-doctor-repair` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-doctor-repair` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:186 |
| `windows-doctor-repair` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:187 |
| `windows-e2e-harness` | `artifacts/**` | removed (a) | - | no read on `windows-latest`: the Node `fs` preload and Procmon saw none under the workspace, and the 7 tests pass with 0 skipped (entry `scripts/tests/windows-e2e-harness.test.ts`); paths ci/capabilities/windows-setup.yml:148 |
| `windows-e2e-harness` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-e2e-harness` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-setup.yml:137 |
| `windows-e2e-harness` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-setup.yml:138 |
| `windows-extension-builders` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/windows-tooling.yml:44 ; entries are extension-builders-ts entries |
| `windows-extension-builders` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/tests/lib/create-extension-sandbox.ts:51 ; paths ci/capabilities/windows-tooling.yml:34 ; the sandbox copy holds the taskfiles |
| `windows-extension-hooks` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-tooling.yml:207 |
| `windows-extension-hooks` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-extension-hooks` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-tooling.yml:196 |
| `windows-extension-hooks` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-tooling.yml:197 |
| `windows-governance-checks` | `artifacts/**` | removed (a) | - | scripts/tests/windows-governance-figure-labels.test.ts:45, windows-governance-metadata-routing-layout.test.ts:160 ; trace 0/262 ; paths ci/capabilities/windows-governance.yml:42 |
| `windows-governance-checks` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-governance-checks` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-governance.yml:31 |
| `windows-governance-checks` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-governance.yml:32 |
| `windows-harness-curator` | `artifacts/**` | narrowed (a) | `artifacts/library/skills/harness-curator/**` | scripts/tests/lib/harness-curator-observe.ts:22 ; trace 1/262 ; paths ci/capabilities/windows-tooling.yml:260 |
| `windows-harness-curator` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-harness-curator` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-tooling.yml:249 |
| `windows-harness-curator` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-tooling.yml:250 |
| `windows-history-import` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-other.yml:326 |
| `windows-history-import` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-history-import` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-other.yml:315 |
| `windows-history-import` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-other.yml:316 |
| `windows-install-entries` | `artifacts/**` | narrowed (a) | `artifacts/core/fragments/subagent-conventions.md` | `scripts/tests/lib/build-fixture-tree.ts:55` reads the fragment (Node `fs` preload on `windows-latest`); Procmon: only `node.exe` reads; paths ci/capabilities/windows-tooling.yml:99 |
| `windows-install-entries` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-install-entries` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-tooling.yml:88 |
| `windows-install-entries` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-tooling.yml:89 |
| `windows-mcp-daemon` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:145 |
| `windows-mcp-daemon` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-mcp-daemon` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:134 |
| `windows-mcp-daemon` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:135 |
| `windows-mempalace-transcript` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:356 |
| `windows-mempalace-transcript` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-mempalace-transcript` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:345 |
| `windows-mempalace-transcript` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:346 |
| `windows-model-ci-tooling` | `artifacts/**` | narrowed (a) | `artifacts/*/agents/**` | `scripts/lib/governance/agent-profiles.ts:239` reads 12 `AGENT.md` of `artifacts/core/agents/*` and `artifacts/library/agents/*`, and `:188` lists 6 directories (Node `fs` preload on `windows-latest`); Procmon: only `node.exe` reads, `pwsh.exe` none; paths ci/capabilities/windows-governance.yml:94 |
| `windows-model-ci-tooling` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-model-ci-tooling` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-governance.yml:84 |
| `windows-model-ci-tooling` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-governance.yml:85 |
| `windows-node-floor-guard` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-other.yml:44 |
| `windows-node-floor-guard` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-node-floor-guard` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-other.yml:33 |
| `windows-node-floor-guard` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-other.yml:34 |
| `windows-packaging-entries` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-tooling.yml:152 |
| `windows-packaging-entries` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-packaging-entries` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-tooling.yml:141 |
| `windows-packaging-entries` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-tooling.yml:142 |
| `windows-service-task` | `artifacts/**` | removed (a) | - | no read under `artifacts/`: on `windows-latest` the Node `fs` preload saw none, and Procmon saw `node.exe` read 6 `config/` files only; paths ci/capabilities/windows-services.yml:41 |
| `windows-service-task` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-service-task` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:30 |
| `windows-service-task` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-services.yml:31 |
| `windows-setup-entries` | `artifacts/**` | narrowed (a) | `artifacts/core/fragments/subagent-conventions.md` | `scripts/tests/lib/build-fixture-tree.ts:55` reads the fragment; `artifacts/core` is copied into the sandbox (`scripts/tests/lib/windows-setup-cases.ts:73`), and no Node process, children through `pwsh` or `cmd` included, reads the copy (Procmon: only `node.exe` reads the tree, 218 reads, all of them the source reads of that copy; the sandbox copy is read by none); paths ci/capabilities/windows-setup.yml:269, select.reads :240 |
| `windows-setup-entries` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-setup-entries` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-setup.yml:258 |
| `windows-setup-entries` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-setup.yml:259 |
| `windows-setup-units` | `artifacts/**` | kept (b)(ii) | `artifacts/**` | scripts/lib/build-components/resources.ts:49 ; paths ci/capabilities/windows-setup.yml:211 ; entries are setup-modules-ts entries, which read the whole tree |
| `windows-setup-units` | `ci/capabilities/**` | kept (b)(ii) | `ci/capabilities/**` | scripts/lib/build-components/resources.ts:49 ; paths ci/capabilities/windows-setup.yml:214 ; entries are setup-modules-ts entries, which read the whole tree |
| `windows-setup-units` | `taskfiles/**` | kept (b)(ii) | `taskfiles/**` | scripts/lib/build-components/resources.ts:49 ; paths ci/capabilities/windows-setup.yml:201 ; entries are setup-modules-ts entries, which read the whole tree |
| `windows-skill-scripts` | `artifacts/**` | narrowed (a) | `artifacts/core/skills/*/scripts/**` | scripts/tests/lib/windows-skill-cases.ts:17 ; trace 1/262 ; paths ci/capabilities/windows-setup.yml:95 |
| `windows-skill-scripts` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-skill-scripts` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-setup.yml:84 |
| `windows-skill-scripts` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-setup.yml:85 |
| `windows-sync-from-upstream` | `artifacts/**` | removed (a) | - | scripts/tests/lib/sync-fixture.ts:194 ; trace 0/262 ; paths ci/capabilities/windows-other.yml:275 |
| `windows-sync-from-upstream` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-sync-from-upstream` reaches `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-other.yml:264 |
| `windows-sync-from-upstream` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows-b.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; trace 0/21 ; paths ci/capabilities/windows-other.yml:265 |
| `windows-task-residue` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:250 |
| `windows-task-residue` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-task-residue` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:239 |
| `windows-task-residue` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:240 |
| `windows-usage-capture` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-other.yml:98 |
| `windows-usage-capture` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-usage-capture` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-other.yml:87 |
| `windows-usage-capture` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-other.yml:88 |
| `windows-usage-wrappers` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-services.yml:302 |
| `windows-usage-wrappers` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-usage-wrappers` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-services.yml:291 |
| `windows-usage-wrappers` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-services.yml:292 |
| `windows-worktree-git-guard` | `artifacts/**` | removed (a) | - | paths ci/capabilities/windows-other.yml:152 |
| `windows-worktree-git-guard` | `Taskfile.yml` | whole-tree (b)(iii) covered-by | - (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; `task ci:windows-worktree-git-guard` reaches `taskfiles/ci.yml` `taskfiles/ci/windows.yml`: no root var but `REPO_DIR` (gate c1) ; paths ci/capabilities/windows-other.yml:141 |
| `windows-worktree-git-guard` | `taskfiles/**` | whole-tree (b)(iii) covered-by | `taskfiles/ci.yml` `taskfiles/ci/windows.yml` (tree: `check-taskfile-tree`) | scripts/lib/governance/taskfile-tree-guard.ts:265 ; paths ci/capabilities/windows-other.yml:142 |

### #2487 Linux pair verdicts

The rows marked historical for `setup-differential` record the #2487 verdicts on a capability that
issue #2495 retired: its shell leg was gone, so its per-CLI suites always skipped, and the capability
and its `select` were removed. They stay as the evidence of that audit and are not current declarations.

| Capability | Glob | Verdict | Consumed on Linux (file:line) | Tracer | Run outcome | Paths or select (file:line) |
| --- | --- | --- | --- | --- | --- | --- |
| `mempalace` | `artifacts/community/**` | removed (a) | none; the one directory stat, `scripts/lib/component-roots.ts:53`, reads no content | both | exit 0 both | select ci/capabilities/integration-mempalace.yml:96 |
| `mempalace` | `artifacts/org/**` | removed (a) | none | both | exit 0 both | select ci/capabilities/integration-mempalace.yml:96 |
| `mempalace` | `model-mappings/**` | removed (a) | none | both | exit 0 both | select ci/capabilities/integration-mempalace.yml:96 |
| `mempalace` | `artifacts/library/**` | removed (a) | cache-guard hashing only, `scripts/lib/ci-cache-guard/key.ts:48`, of `skills/mempalace/**` and `skills/harness-report/**`, both already listed | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:41-42 |
| `mempalace` | `ci/capabilities/**` | narrowed (a) to `integration-mempalace.yml` | the suite reads its own entry: `scripts/lib/ci-parity/reference-read.ts:317`; the strace opens all 37 part files three times (cache guard and reference parse) | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:66 |
| `mempalace` | `artifacts/core/rules/**` | narrowed (a) to 2 files | `scripts/tests/system-context-store.test.ts:19` (`60-memory.md`, `60-tools.md`) | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:57-58 |
| `mempalace` | `artifacts/core/fragments/**` | narrowed (a) to 1 file | `scripts/tests/lib/build-fixture-tree.ts:55` (`subagent-conventions.md`) | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:59 |
| `mempalace` | `config/**` | narrowed (a) to `config/gemini/settings.json` | `scripts/tests/mempalace-doctor-launch.test.ts:50`; the copilot templates are already listed | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:60 |
| `mempalace` | `hooks/**` | narrowed (a) to 5 files | `scripts/lib/hook-config.ts:95` (the four `*-transcript-hooks.json`); `scripts/lib/hook-statusline.ts:70` (`antigravity-statusline-shim.ts`, a stat only) | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:61-65 |
| `mempalace` | `artifacts/core/system-context/**` | kept (b)(ii) | `scripts/tests/system-context-store.test.ts:22` (`readdirSync`), `:31` and `:46` (`statSync`): the suite enumerates the directory | both | exit 0 both | paths ci/capabilities/integration-mempalace.yml:56 |
| `golden-regen-base` | `artifacts/**` | narrowed (a) to 4 globs | `scripts/tests/lib/build-fixture-tree.ts:55` and `scripts/tests/lib/packaging-release-observe.ts:160` (`subagent-conventions.md`); the 11 `.ts` of the three skills are run by the skill oracle that `scripts/tests/lib/skill-scripts-observe.ts:186` builds; the lstat and copy at `scripts/tests/lib/golden-regen-selftest.ts:173,178` are not reads | strace (callers from the Node trace) | strace exit 0; the Node run exited 201 and serves only for callers | paths ci/capabilities/integration-golden.yml:109-112 |
| `golden-regen-base` | `model-mappings/**` | removed (a) | copy source, not consumed (copy note): the copy and lstat at `scripts/tests/lib/golden-regen-selftest.ts:173,178` | strace | exit 0 | select ci/capabilities/integration-golden.yml:120 |
| `golden-regen-base` | `templates/org-repo/**` | removed (a) | copy source, not consumed (copy note): the copy at `scripts/tests/lib/golden-regen-selftest.ts:178` | strace | exit 0 | select ci/capabilities/integration-golden.yml:120 |
| `golden-regen-base` | `taskfiles/**` | kept (R17 companion); no declared read of its own (its two task files were removed from `paths:` and `select.reads`, see the R17 note) | the only `execve` of `task` is `task ci:golden-regen-base`, the job's own loader (`ci/capabilities/integration-golden.yml:127`); no suite reads the tree | strace | exit 0 | paths ci/capabilities/integration-golden.yml:115 (`taskfiles/**`) |
| `golden-regen-setup` | `artifacts/**` | narrowed (a) to `core/rules/**`, `core/system-context/**`, the fragment | `scripts/lib/setup/files.ts:87` (`60-memory.md`, 127 reads), `scripts/tests/lib/setup-golden-tree.ts:138` (`subagent-conventions.md`), `scripts/tests/lib/golden-port-guard.ts:41` (system-context files) | Node (strace truncated, no exit) | Node exit 0 | paths ci/capabilities/integration-golden.yml:29-31 |
| `golden-regen-setup` | `model-mappings/**` | removed (a) | copy source, not consumed (copy note): the copy at `scripts/tests/lib/golden-regen-selftest.ts:178` | Node | exit 0 | select ci/capabilities/integration-golden.yml:40 |
| `golden-regen-setup` | `templates/org-repo/**` | removed (a) | copy source, not consumed (copy note): the copy at `scripts/tests/lib/golden-regen-selftest.ts:178` | Node | exit 0 | select ci/capabilities/integration-golden.yml:40 |
| `golden-regen-skills` | `artifacts/**` | narrowed (a) to `artifacts/core/**` and 4 library subtrees | `scripts/lib/component-resolve.ts:92` (`SKILL.md`, `AGENT.md`), `scripts/lib/line-endings.ts:22` | Node | exit 0 | paths ci/capabilities/integration-golden.yml:69-73 |
| `golden-regen-skills` | `model-mappings/**` | kept (b)(ii) | `scripts/lib/model-resolve/yaml-nodes.ts:114`, `scripts/lib/model-resolve/merge-root.ts:73` | Node | exit 0 | paths ci/capabilities/integration-golden.yml:68 |
| `golden-regen-skills` | `taskfiles/**` | kept (b)(ii) | `scripts/tests/lib/golden-regen-selftest.ts:51`: the taskfile-tree family runs `scripts/regen-taskfile-tree.ts` and `task --list-all` on the copy and asserts the baseline | strace | exit 0 | paths ci/capabilities/integration-golden.yml:74 |
| `golden-regen-skills` | `templates/org-repo/**` | removed (a) | copy source, not consumed (copy note): the copy at `scripts/tests/lib/golden-regen-selftest.ts:178` | Node | exit 0 | select ci/capabilities/integration-golden.yml:81 |
| `setup-oracle` | `artifacts/community/**` | removed (a) | none; the listings are of synthesized `/tmp/build-fixture-*` trees: `scripts/lib/build-components/tiers.ts:48`, `scripts/lib/component-resolve.ts:80`, `scripts/lib/antigravity-migrate.ts:67`, `scripts/tests/lib/setup-golden-tree.ts:146` | Node | exit 0 | select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `artifacts/library/**` | removed (a) | none; the same synthesized listings | Node | exit 0 | select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `artifacts/org/**` | removed (a) | none; the same synthesized listings | Node | exit 0 | select ci/capabilities/integration-other.yml:46 |
| `setup-oracle` | `model-mappings/**` | removed (a) | none; the same synthesized listings | Node | exit 0 | select ci/capabilities/integration-other.yml:46 |
| `setup-differential` (historical: retired by #2495) | `artifacts/community/**` | removed (a) | zero reads: the per-CLI legs skip (`scripts/tests/lib/setup-differential-suite.ts:24`, `scripts/tests/lib/setup-sandbox.ts:23`); the `cp` at `scripts/tests/lib/differential-sandbox.ts:57` is a copy | both | exit 0 both | select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/core/rules/**` | removed (a) | zero reads, as above | both | exit 0 both | select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/library/**` | removed (a) | zero reads, as above | both | exit 0 both | select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `artifacts/org/**` | removed (a) | zero reads, as above | both | exit 0 both | select ci/capabilities/extensions-build.yml:188 |
| `setup-differential` (historical: retired by #2495) | `model-mappings/**` | removed (a) | zero reads, as above | both | exit 0 both | select ci/capabilities/extensions-build.yml:188 |

## #2466 close-out verdicts (owner decision of 2026-12-21, D-A)

The owner asked to narrow the doc-adjacent triggers whose read is not real: `README.md`, `AGENTS.md` and `specs/**`, the three gaps of the classes `readme`, `agents-md` and `spec` (spec 0147 R47). One row per pair that held a class above its O1 maximum. A suite that really reads the file keeps it; a trigger is narrowed only where the traced run shows no consumed read, or where the verdict can change only through a check that already runs on every change.

Method. Each Node suite ran under its real `task ci:<id>` with the `fs` preload of the #2487 audit (`NODE_OPTIONS=--import`, every read of a path under the checkout logged with `file:line`; `TRACE_MATCH` also logs a path outside the checkout, such as a sandbox copy). The runs exit 0 and none is skipped on the audit host except the retired shell legs (spec 0258 R35). The Linux-only golden suites ran in Docker (the CI image, Debian arm64) with the same preload; `setup-oracle` and the golden suites also ran under `strace -f`.

| Capability | Path | Class held | Verdict | Evidence |
| --- | --- | --- | --- | --- |
| `markdown-links` | `README.md` | `readme` | removed (a) | `task ci:markdown-links` runs `scripts/tests/check-markdown-links-shared-references.test.ts`, which builds a `mkdtemp` repository (`:31`) and passes the file to check explicitly (`:22-27`); 4 tests pass, 98 logged accesses, 0 of `README.md`; the closure files `scripts/lib/governance/md-links.ts` and `md-links-extract.ts` name no root file. The real links stay checked by `repository-scan` in `governance / checks`. |
| `markdown-links` | `AGENTS.md` | `agents-md` | removed (a) | same run, 0 reads. |
| `skill-scripts-ts` | `README.md` (`paths:` and `select.reads`) | `readme` | removed (a) | 2 614 tests, exit 0, 24 029 logged accesses, 0 of `README.md`; the `README.md` strings of the suites are `mkdtemp` fixtures (`skill-scripts-developer-pre-handoff.test.ts:85`, `skill-scripts-github-actions-resolve-engine.test.ts:80`). The 11 skipped tests are the retired shell legs. |
| `governance-checks-ts` | `AGENTS.md` | `agents-md` | kept, real read | 806 tests, exit 0: `scripts/tests/governance-agent-team-protocol-split.test.ts` reads it through its helpers (`:220`, `:225`) for the anchor guard (`REFERENCING_FILES`, `:202`) and for the assertion at `:585-590`, copies it into fixtures (`:437-440`), and `:549` pins the trigger (43 logged accesses). |
| `governance-checks-ts` | `docs/adr/0018-forge-assignment-ownership.md` | `adr-0018` | kept, real read | same suite: `:206` lists it in `REFERENCING_FILES` and the helper at `:225` reads it (40 logged accesses). |
| `check-spec-id-reserved` | `specs/**` | `spec` | kept, real read | `scripts/lib/spec-ids/check-run.ts:103-109` runs `git diff --diff-filter=AR specs/*.md`. A glob cannot restrict a trigger to added or renamed files, so a modified spec reaches the job for nothing; no narrower glob names the added ones. |
| `ci-pre-push-replay` | `specs/**` | `spec` | narrowed (a) to `specs/0279-pre-push-guard.md` | The replay copies every tracked file into its sandbox (`scripts/tests/ci-pre-push-replay.test.ts:164-201`) and runs the real wrapper there, so every tracked file under `specs/` is read (traced in the sandbox copy: 12 reads each, by `lint-specs` and the checks of the wrapper); 24 tests, exit 0. Only one spec is read for its content: `specs/0279-pre-push-guard.md` is the template of the broken spec of the `lint-specs` row (`:62`, `:71`). The verdict argument (spec 0251 R14, `docs/ci-reference-format.md`): any other spec can change the replay only by failing `lint-specs` (or `repository-scan`) on the copy, and `governance / checks` runs both on the real tree on every change, so the narrowing moves no detection; slice 1a narrowed the `docs/**` of this capability the same way. |
| `golden-regen-setup`, `golden-regen-skills`, `golden-regen-base` | `AGENTS.org.md` | `agents-md-org` | removed (a) | Linux, `task ci:golden-regen-*` under the `fs` preload (exit 0 for the three) and `strace -f` on `golden-regen-setup` (stopped at its timeout): the only accesses are the whole-tree copy into the sandbox (`scripts/tests/lib/golden-regen-selftest.ts:173`, `:178`) and `git add -A` there; no regenerated golden contains the file or a `66-org` deployment of it. |
| `setup-oracle` | `AGENTS.org.md` | `agents-md-org` | removed (a) | Linux, `strace -f` over the 32 subtests that finished before the run was stopped (the suite takes hours under `strace`): the only accesses of an `AGENTS.org.md` are existence probes of synthesized `/tmp/build-fixture-*` trees, none of the checkout's file; no suite of the capability names the file and no golden under `scripts/tests/fixtures/setup-golden/` carries a `66_ORG_RULES` or org-rules file. The setup code reads the org file only from the resolved org directory (`scripts/lib/setup/cli-gemini.ts:83`, `scripts/lib/setup/org-preflight.ts:237`), which the oracle points at its fixtures. |

The four holders of `AGENTS.org.md` carried the class `agents-md-org` at 9 and 9; with the four path entries removed it holds the 5 floor jobs only (5 and 5). The org-rules deployment is still exercised by the setup unit suites that build their own organization directories (`scripts/tests/crewrig-setup-org-rules.test.ts`, `scripts/tests/setup-steps-rules-org.test.ts`; both selected by `scripts/**`), and the merge queue runs every suite.

## Reading the table

Rows that declare `artifacts/**` or the manifest sources are broad: a change to
any shipped artifact or framework source selects them. The breadth is what
their suites read, so it is recorded here rather than narrowed. What the
shadow keeps is what the R11(b) replay measures (section below); the decision
on the closure authority is in the next section (#2432, spec 0325 R17 to R19).

## Authority per tier (#2432)

Decision (spec 0325 R17 to R19): no ADR-0030 tier grants authority to the
closure decision. On `draft`, `ready`, `queue`, `push` and `full`, `selected`
stays the glob decision of the capability `paths:`; the shadow block stays
shadow-only on `pull_request`; `mode: closure` stays refused by the reference
validation; the queue keeps running everything before merge. A later grant
needs the entry criteria of spec 0325 R18 and the same decision at the draft
and ready tiers (R19).

Evidence, from the `shadow` block of `gate / paths-plan` on `pull_request` runs
of `build.yml` from 2026-12-18T18:27Z to 2026-12-20: 97 runs over 37 pull
requests or branches, 0 shadow errors. The per-run table (run id, PR, changed
files, fail-safe trigger, disagreements) is
`docs/test-selection/authority-evidence.tsv`.

- The fail-safe set fires on 57 of 97 runs (59 %), and on 34 of the 150 newest
  `main` commits (23 %).
- On the other 40 runs the closure selects more than the globs for 20 of the 23
  audited capabilities (launcher pair: globs 35 of 40, closure 40 of 40; `e2e`
  +18, `setup-modules-ts` +16, `extension-builders-ts` +15, `skill-scripts-ts`
  +14).
- The import graph is saturated: one component of 2,566 files is reached from
  at least one entry of every heavy suite, through the `${...}`-as-`*` literal
  rule (`scripts/tests/lib/install-sandbox.ts:116`, `extension-run.ts:32`,
  `usage-dashboard-rig.ts:150`) and the declared reads of
  `scripts/tests/lib/launcher-rig.ts:16`.
- Counterfactual on 150 `main` commits, closure authoritative for the audited
  Linux capabilities at the draft tier: Linux runner-seconds per run, median
  2,098 to 2,433 (+16 %), launcher pair selected 88 to 108 of 150. With every
  `${...}` edge removed (an unsafe upper bound): mean -3 %, launcher pair still
  99 of 150.
- The draft critical path is the lane chain (run 50638196959), not selection.
- Detail moved from spec 0325 R17 (#2511, ledger #961 i1-F1): the fail-safe set
  fires on a workflow or action change on 30 runs, the selection machinery on
  19, both on 8; 29 of the 37 pull requests or branches map to a number (#2440
  to #2500); 0 timeouts. The closure selects more than the globs, never less,
  and would skip only `setup-differential` (24 runs; retired by #2495),
  `windows-setup-units` and `windows-setup-entries` (5 docs-only runs each).
- Fate of the four options the ticket held (their numbers R7 to R10 stay
  tombstoned): file grain is not opened (median share of entries a commit would
  run: launcher 0.84 and 0.86, `skill-scripts-ts` 0.83, `setup-oracle` 0.03,
  `setup-modules-ts` 0.06, `e2e` 0.05; it does not shorten the launcher chain);
  job-level agreement is R18 (b) and (c); pre-push reuse is the amendment of
  spec 0279 R8(c); the miss metric is not opened (no authority, no skip to
  measure; R18 (c) defines a miss for a future grant).

## Saturation bound (#2511, spec 0325 R2 (b), R3, R20)

Before #2511, 51 of the 138 capabilities that have entries reached all 2,543
code files (the JS, TS, shell and Python files under `scripts/`, `hooks/` and
`artifacts/**`) from at least one entry, so R18 (a) failed for every heavy
suite. The cause was the `${...}`-as-`*` literal rule: 180 literals expanded to
8 files or more and 76 to 50 or more (72 template literals, 30 typed `*` in
plain strings, 10 in fixture text). A template such as `scripts/${name}.ts`
named the 158 top-level scripts, and a bare `*.ts` (a `path.join` whose
directory sits in another argument) was read against the directory of the
importing file and then the whole tree by basename.

The rule now: a typed `*` is glob text and adds no edge; a `${...}` template
adds its expansion when it names fewer than 50 files (`WIDE_SITE_LIMIT`), and
otherwise is a wide site that needs a `// test-select: loads <glob>` marker
naming the files the site is really called with (of the 72 wide sites on `main`,
70 now carry a marker, none matching 50 files or more, and the 2 suffix probes of
`resolve.ts` and `closure-walk.ts` are written as concatenation, being no spawn). An undeclared wide site is a finding of
`scripts/check-test-select.ts` and puts the capability in the shadow
selection (fail safe). R20 fails the same check when any entry closure exceeds
50 % of the code files.

**R18 (a) check, after the change** (`scripts/lib/test-select/saturation.ts`,
2,540 code files): 0 of 139 capabilities with entries above 50 %; the largest
entry closure is 743 files (29.3 %, `ci-parity` through
`scripts/tests/test-select-gap-scans-run.test.ts`). The 86 capabilities that
were not saturated before (and still exist) have a mean largest closure of 172
files (199 before). The 51 saturated capabilities (a row marked retired names a
capability that #2495 removed since the baseline):

| Capability | Entries | Largest entry closure before | % | after | % |
|---|---|---|---|---|---|
| `ci-parity` | 39 | 2543 | 100 | 743 | 29.3 |
| `check-taskfile-tree-selftest` | 29 | 2543 | 100 | 718 | 28.3 |
| `build-components-ts` | 57 | 2543 | 100 | 705 | 27.8 |
| `golden-regen-setup` | 4 | 2543 | 100 | 680 | 26.8 |
| `usage-attribution` | 6 | 2543 | 100 | 669 | 26.3 |
| `windows-usage-capture` | 29 | 2543 | 100 | 669 | 26.3 |
| `golden-regen-skills` | 3 | 2543 | 100 | 665 | 26.2 |
| `golden-regen-base` | 4 | 2543 | 100 | 665 | 26.2 |
| `crewrig-launcher-ts-b` | 37 | 2543 | 100 | 654 | 25.7 |
| `windows-crewrig-launcher-c` | 23 | 2543 | 100 | 654 | 25.7 |
| `windows-crewrig-launcher-b` | 19 | 2543 | 100 | 642 | 25.3 |
| `crewrig-launcher-ts` | 31 | 2543 | 100 | 640 | 25.2 |
| `windows-crewrig-launcher` | 19 | 2543 | 100 | 640 | 25.2 |
| `windows-build-components` | 43 | 2543 | 100 | 599 | 23.6 |
| `skill-scripts-ts` | 53 | 2543 | 100 | 580 | 22.8 |
| `mempalace-transcript` | 15 | 2543 | 100 | 576 | 22.7 |
| `governance-checks-ts` | 65 | 2543 | 100 | 574 | 22.6 |
| `e2e` | 40 | 2543 | 100 | 572 | 22.5 |
| `setup-modules-ts` | 127 | 2543 | 100 | 564 | 22.2 |
| `windows-setup-units` | 114 | 2543 | 100 | 564 | 22.2 |
| `crewrig-module-type-node-24-0` | 2 | 2543 | 100 | 554 | 21.8 |
| `packaging-modules-ts` | 13 | 2543 | 100 | 551 | 21.7 |
| `worktree-guard` | 19 | 2543 | 100 | 543 | 21.4 |
| `install-ts` | 41 | 2543 | 100 | 529 | 20.8 |
| `extension-builders-ts` | 45 | 2543 | 100 | 520 | 20.5 |
| `mempalace` | 21 | 2543 | 100 | 510 | 20.1 |
| `extension-install` | 11 | 2543 | 100 | 509 | 20.0 |
| `setup-oracle` | 32 | 2543 | 100 | 509 | 20.0 |
| `install-ts-node-24-0` | 1 | 2543 | 100 | 509 | 20.0 |
| `windows-install-entries` | 1 | 2543 | 100 | 501 | 19.7 |
| `frontmatter` | 11 | 2543 | 100 | 496 | 19.5 |
| `windows-packaging-entries` | 1 | 2543 | 100 | 463 | 18.2 |
| `callers-sweep` | 2 | 2543 | 100 | 407 | 16.0 |
| `windows-setup-entries` | 1 | 2543 | 100 | 407 | 16.0 |
| `windows-extension-builders` | 17 | 2543 | 100 | 405 | 15.9 |
| `usage-dashboard` | 12 | 2543 | 100 | 403 | 15.9 |
| `chroma-mcp` | 10 | 2543 | 100 | 389 | 15.3 |
| `windows-governance-checks` | 6 | 2543 | 100 | 387 | 15.2 |
| `windows-usage-wrappers` | 2 | 2543 | 100 | 386 | 15.2 |
| `host-safety-selftest` | 1 | 2543 | 100 | 385 | 15.2 |
| `windows-harness-curator` | 1 | 2543 | 100 | 378 | 14.9 |
| `windows-chroma-trio` | 6 | 2543 | 100 | 373 | 14.7 |
| `windows-mcp-daemon` | 2 | 2543 | 100 | 371 | 14.6 |
| `test-wiring-selftest` | 13 | 2543 | 100 | 370 | 14.6 |
| `usage-capture-node-24-0` | 1 | 2543 | 100 | 370 | 14.6 |
| `path-ownership-selftest` | 4 | 2543 | 100 | 179 | 7.0 |
| `windows-model-ci-tooling` | 7 | 2543 | 100 | 92 | 3.6 |
| `check-description-length` | 11 | 2543 | 100 | 87 | 3.4 |
| `repository-scan` | 3 | 2543 | 100 | 59 | 2.3 |
| `windows-skill-scripts` | 1 | 2543 | 100 | 37 | 1.5 |
| `ci-file-limit` | 2 | 2543 | 100 | 16 | 0.6 |

**Shadow agreement** (counterfactual, today's graph, the 150 newest first-parent
commits of `main` up to 2067ab3b1, the changed files of each commit; 33 of them
fall in the fail-safe set, which selects everything; the table counts the 117
others, then the 150). Share of commits that select the capability:

| Capability | globs (117) | closure before | closure after | closure-only after | glob-only after |
|---|---|---|---|---|---|
| `crewrig-launcher-ts` / `-b` | 59 | 75 | 65 | 10 | 4 |
| `setup-oracle` | 61 | 71 | 25 | 0 | 36 |
| `golden-regen-base` | 61 | 71 | 35 | 0 | 26 |
| `e2e` | 32 | 75 | 26 | 5 | 11 |
| `setup-modules-ts` | 44 | 71 | 61 | 20 | 3 |
| `install-ts` | 68 | 71 | 49 | 0 | 19 |
| `extension-builders-ts` | 47 | 71 | 46 | 7 | 8 |
| `skill-scripts-ts` | 45 | 72 | 49 | 9 | 5 |
| `build-components-ts` | 73 | 75 | 68 | 2 | 7 |
| `mempalace` | 35 | 71 | 18 | 1 | 18 |

On the 150 commits the launcher pair is selected 98 times (globs 88, closure
before 108): the saturation is gone but the pair stays on about two commits in
three, because `scripts/tests/lib/launcher-rig.ts:16` declares real reads of
`scripts/lib/**`, `scripts/*.ts`, `hooks/**`, `artifacts/core/**` and `config/**`.
Summed over the capabilities with a decision, closure selections fall from
11,339 to 9,058 against 8,565 for the globs. Each glob-yes, closure-no pair
(`setup-oracle` 36, `golden-regen-base` 26, `install-ts` 19, `mempalace` 18) is
a disagreement that R18 (c) requires to be classified before any grant; none is
classified here, and no authority is granted (R17). R18 (b) does not hold yet for
most heavy suites either: the closure still selects more often than the globs for
`setup-modules-ts` (61 against 44 of 117), the launcher pair (65 against 59),
`extension-builders-ts`, `skill-scripts-ts` and `e2e`, so no grant is ready after
this change.

**What this unlocks, and what it does not.** It removes the saturation that
blocked R18 (a), so a later grant can be judged on the other criteria. It gives
no draft-tier gain on the launcher pair, and the draft critical path stays the
lane chain, not selection (see above). The glob gap listing (`--gap-globs`) now reads a declared wide template site by its declared
globs, as the shadow graph does (spec 0325 R3, #2506): the declared files and their imports join the closure and
the site adds no `scripts/*.ts` wildcard path. Measured on `main` 62c514dce, feeding the 70 markers moves the
classes `lockfile` and `shared-lib` one job over their `per_class_jobs` maximum, through two sites that are not
real reads for the suites that reach them (a suffix strip in `golden-normalize.ts`, now a concatenation, and the
helper `extension-run.ts`, which no longer holds the spawning `runTs`); `script-entry` falls from 24 to 20 and
`test` from 22 to 21. A declaration names a helper's current callers: a new caller with a
new script name is an under-approximation until declared, which R18 (c) would
reveal as a miss.

## Pattern scans: three inputs (spec 0325 R15)

A suite that lists tracked files by a pattern (`git ls-files`, `git ls-tree`, or a walk of a tree) reads the planner through three inputs; class S derives from these alone (spec 0325 R15 (f)):

1. A `// test-select: scans <glob>` directive, in a file a capability runs itself: a suite or a script entry point that enumerates the tracked files. Its glob becomes a class S path of each capability whose closure holds the file, by file coverage. For example `scripts/tests/setup-references.test.ts` (`ci/capabilities/**`) and `scripts/tests/e2e-toml-subset.test.ts` (`**/*.toml`).
2. The hand `patternScans` table of `docs/test-selection/gap-declarations.json`, for a shared library that scans a tree, with a fixed list or one its caller chooses. A directive in a library would reach every importer, and a test that imports one helper of the library reaches the whole file, so the entry names the capability, the glob, the suite that calls the scan and the source line, and is declared only for the capabilities whose suites call it. A file that an entry names as its source is accounted for. Libraries with an entry: `scripts/lib/docs-index/walk.ts` (`docs/**`), `scripts/lib/ci-parity/reference-read.ts` (`ci/capabilities/**`), `scripts/lib/build-cli-matrix/run.ts` (`docs/cli-matrix/**`), `scripts/tests/lib/ci-parity-fixture.ts`, `scripts/tests/lib/init-scaffold.ts`, `scripts/tests/lib/callers-sweep.ts`, `scripts/tests/lib/docs-index-entry-tree.ts`, `scripts/tests/lib/extension-trees.ts` and `scripts/tests/lib/windows-build-proof.ts`.
3. The `patternScanExemptions` table, for an enumerator in code (a string or template literal, never a comment) that no glob expresses: a kind (`whole-tree-assert`, `whole-tree-copy`, `tooling` or `machinery`) and a reason. An enumerator with no directive, no hand entry that names it as its source and no exemption is the finding `undeclared-scan`.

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

The class B capabilities: `ci-parity`, `test-wiring-selftest`, `mempalace-session-check`, `check-taskfile-tree-selftest`, `build-components-ts`, `governance-checks-ts`, `model-ci-tooling-ts`, `install-ts`, `setup-modules-ts`. Their paths before and after are in the `## <id>` sections of the proof.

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

A suite that builds its own file list (`git ls-files`, `git ls-tree`) is skipped at pull-request time when the paths of its capability miss the files it scans (spec 0325 R15, #2453). A file a capability runs itself (a suite or a script entry point) declares what it scans with `// test-select: scans <glob>`: each glob becomes a class S path of every capability whose closure holds the file, by file coverage. A shared library that scans a tree is a hand `patternScans` entry of gap-declarations.json instead, for the capabilities whose suites call the scan, with the suite and the source line. A file that no glob expresses is an exemption, with its kind and its reason. A glob whose cover would push a budget class over its maximum is a waiver, an owner decision; it stays an open gap until the class has headroom, and `task ci:ci-budget` then reports it stale.

A `whole-tree-assert` suite is decided by the merge queue only: `merge_group` selects everything (ADR-0030), so a pull request that breaks its assertion is not seen before the queue.

Declared scans:

| Declaring file | Globs | Capabilities whose closure holds it |
| --- | --- | --- |
| `scripts/tests/check-subagent-conventions.test.ts` | `scripts/tests/fixtures/subagent-conventions/pass/dist/library/**/*.md` | `check-description-length` |
| `scripts/tests/ci-cache-guard-scan.test.ts` | `scripts/ci-cache-guard.ts`, `scripts/lib/node-floor-guard.js`, `scripts/lib/ci-cache-guard/**`, `scripts/lib/governance/**` | `path-ownership-selftest` |
| `scripts/tests/ci-draft-reuse-condition.test.ts` | `.github/workflows/build.yml`, `.github/workflows/_ci-*.yml`, `.github/actions/**`, `scripts/*`, `scripts/e2e/**`, `scripts/lib/**` | `ci-push-unfiltered` |
| `scripts/tests/crewrig-manifest-closure.test.ts` | `artifacts/library/**` | `crewrig-launcher-ts`, `windows-crewrig-launcher` |
| `scripts/tests/e2e-toml-subset.test.ts` | `**/*.toml` | `e2e` |
| `scripts/tests/framework-release-self-contained-manifest.test.ts` | `artifacts/core/system-context/**` | `release-framework-modules-ts` |
| `scripts/tests/install-file-size.test.ts` | `scripts/install-extension.ts`, `scripts/install-extension-all.ts`, `scripts/install-claude-plugin.ts`, `scripts/install-copilot-plugin.ts`, `scripts/install-antigravity-extension.ts`, `scripts/install-workspace.ts`, `scripts/manage-claude-component.ts`, `scripts/manage-copilot-component.ts`, `scripts/manage-antigravity-component.ts`, `scripts/manage-workspace-component.ts`, `scripts/link-extensions.ts`, `scripts/unlink-extensions.ts`, `scripts/unlink-component.ts`, `scripts/lib/link-or-copy*.ts`, `scripts/lib/component-roots.ts`, `scripts/lib/component-overlay.ts`, `scripts/lib/component-install.ts`, `scripts/lib/antigravity-migrate.ts`, `scripts/lib/manage/**/*.ts`, `scripts/lib/install/**/*.ts`, `scripts/tests/install*.test.ts`, `scripts/tests/manage*.test.ts`, `scripts/tests/link-or-copy*.test.ts`, `scripts/tests/component*.test.ts`, `scripts/tests/marketplace*.test.ts`, `scripts/tests/antigravity-tokens*.test.ts`, `scripts/tests/lib/install-sandbox.ts`, `scripts/tests/lib/manage-main-run.ts`, `scripts/tests/lib/component-twins-harness.ts`, `scripts/tests/lib/overlay-loop-box.ts`, `scripts/tests/lib/print-manage-declarations.ts`, `scripts/tests/lib/spawn-spy.ts` | `install-ts` |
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
| `scripts/tests/lib/callers-sweep.ts` | whole-tree-assert | the repository-wide scan of retired spellings over every tracked text file; its docs/** patternScans entry covers the directory it reads, the merge queue decides the rest (ADR-0030) | `callers-sweep` |
| `scripts/tests/crewrig-init-e2e.test.ts` | whole-tree-assert | asserts that the launcher is the only tracked file named crewrig, a name property of every tracked file that no glob expresses; the merge queue decides it (ADR-0030). Its single-path index lookup reads one file | `crewrig-launcher-ts`, `windows-crewrig-launcher` |
| `scripts/tests/create-extension-skeleton-toolchain.test.ts` | whole-tree-copy | copies every tracked file of the checkout into a sandbox for the scaffold gates; the gates read what their closure reaches, not a pattern of the copy | `extension-builders-ts` |
| `scripts/tests/lib/create-extension-sandbox.ts` | whole-tree-copy | copies every tracked file of the checkout into a throwaway repository root the scaffolder runs in (a sandbox, the assertion does not depend on which files exist) | `extension-render`, `org-workspaces-selftest`, `extension-builders-ts`, `windows-create-extension` |
| `scripts/tests/lib/differential-sandbox.ts` | whole-tree-copy | copies every tracked file of the checkout into the sandbox of the shell and TypeScript differential (a sandbox, not a pattern filter) | `check-taskfile-tree-selftest`, `model-ci-tooling-ts` |
| `scripts/tests/lib/golden-regen-selftest.ts` | whole-tree-copy | copies every tracked and untracked file of the checkout into the throwaway tree each golden regeneration runs on (a sandbox) | `golden-regen-setup`, `golden-regen-skills`, `golden-regen-base` |
| `scripts/tests/ci-pre-push-replay.test.ts` | whole-tree-copy | copies every tracked and untracked file of the checkout into a scratch copy for the replay of the build.yml failure classes (a sandbox) | `ci-pre-push-replay` |
| `scripts/tests/lib/release-engine-fixture.ts` | whole-tree-copy | copies the scripts tree of the checkout, minus scripts/tests, into the monorepo fixture the release engine runs in (a sandbox) | `build-components-ts`, `windows-build-components` |
| `scripts/tests/lib/governance-sandbox.ts` | whole-tree-copy | copies the git-tracked files under the pathspecs its callers pass into a sandbox; the callers choose the pathspecs, the copy is not a filter | `ci-parity`, `test-wiring-selftest`, `ci-pre-push-replay`, `changeset-coverage-test`, `path-ownership-selftest`, `check-model-mappings`, `check-agent-profiles`, `check-description-length`, `agent-profile-migration`, `check-taskfile-tree-selftest`, `check-task-provisioning-selftest`, `runtime-foundations`, `golden-regen-setup`, `setup-oracle`, `skill-evals-tests`, `build-components-ts`, `governance-checks-ts`, `model-ci-tooling-ts`, `setup-modules-ts`, `windows-model-ci-tooling`, `windows-build-components`, `windows-setup-units` |
| `scripts/tests/lib/mutation-copy.ts` | whole-tree-copy | copies the git-tracked files under the pathspecs its callers pass into a mutation copy; the callers choose the pathspecs | `component-drift-selftest`, `test-wiring-selftest`, `usage-record-schema`, `usage-attribution`, `usage-dashboard`, `frontmatter`, `agent-profile-migration`, `mempalace-transcript`, `worktree-guard`, `build-components-ts`, `windows-usage-capture`, `windows-build-components` |
| `scripts/tests/lib/build-sandbox.ts` | whole-tree-copy | copies the HEAD blobs under the pathspecs its callers pass into a fixture tree; the callers choose the pathspecs | `component-drift-selftest`, `test-wiring-selftest`, `frontmatter`, `agent-profile-migration`, `build-components-ts`, `windows-build-components` |
| `scripts/check-test-select.ts` | machinery | the entry of the selection gate: it lists the tracked files its checker indexes (SELECTION_MACHINERY, spec 0325 R5) | `check-test-select`, `check-test-select-selftest` |
| `scripts/lib/test-select/**` | machinery | the selection machinery: it lists the tracked files of the planner, the replay and the worker (SELECTION_MACHINERY, spec 0325 R5) | `paths-plan`, `ci-parity`, `check-test-select`, `check-taskfile-tree`, `check-taskfile-tree-selftest`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-author`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher` |
| `artifacts/core/skills/pr-logbook/scripts/check-references.ts` | tooling | lists the tree of a revision passed as an argument (git ls-tree -r at that revision) to resolve the references of a pull request body; a skill script, not a suite, reached through the declared wide site of skill-scripts-pr-logbook-cli.ts (#2506) | `skill-scripts-ts` |
| `artifacts/core/skills/developer/scripts/pre-handoff.ts` | tooling | lists untracked files only (git ls-files --others) for the developer skill's handoff scope; no tracked file is enumerated | `skill-scripts-ts` |
| `artifacts/core/skills/pr-reviewer/scripts/lint-markdown.ts` | tooling | lists the git-tracked paths under node_modules directories (a pathspec, not a tree walk) to refuse a repository-local or PATH copy the pull request could have supplied (#2587, #2597); a skill script, not a suite | `callers-sweep`, `skill-scripts-ts`, `windows-skill-scripts` |
| `artifacts/core/skills/pr-reviewer/scripts/lint-skill.ts` | tooling | lists the git-tracked paths under node_modules directories (a pathspec, not a tree walk) to refuse a js-yaml copy the pull request could have supplied (#2587, #2597); a skill script, not a suite | `callers-sweep`, `check-description-length`, `skill-evals-tests`, `skill-scripts-ts`, `windows-skill-scripts` |
| `artifacts/core/skills/pr-reviewer/scripts/lint-typescript.ts` | tooling | lists the git-tracked paths under node_modules directories (a pathspec, not a tree walk) to refuse a repository-local or PATH oxlint or oxfmt the pull request could have supplied (#2587, #2597); a skill script, not a suite | `lint-typescript`, `lint-typescript-selftest`, `extension-builders-ts`, `skill-scripts-ts`, `windows-skill-scripts` |
| `scripts/lib/crewrig-cli/author/versions.ts` | tooling | lists the whole organization tree at the base commit to compare each blob id (the author versions check); a library, not a suite | `build-components-ts`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `setup-modules-ts`, `windows-crewrig-author`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher`, `windows-build-components`, `windows-setup-units` |
| `scripts/lib/framework-release/manifest.ts` | tooling | builds the set of tracked paths for the framework-release manifest check (membership, no pattern filter) | `build-components-ts`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `release-framework-modules-ts`, `setup-modules-ts`, `windows-crewrig-author`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher`, `windows-build-components`, `windows-setup-units` |
| `scripts/lib/governance/**` | tooling | governance checkers: the tracked markdown list of the link check and the model-mappings stems of the core-paths check, repository-wide tools of the governance gate, not suites | `repository-scan`, `check-taskfile-tree-selftest`, `governance-checks-ts`, `windows-governance-checks` |
| `scripts/lib/skill-evals/hash.ts` | tooling | the content hash of one skill directory (a dynamic argument) and of the shared directory, read by the skill attestation; a library, its paths are not a fixed glob | `skill-evals-attestation`, `skill-evals-tests`, `build-components-ts`, `crewrig-extension-ts`, `crewrig-launcher-ts-b`, `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `setup-modules-ts`, `windows-crewrig-author`, `windows-crewrig-extension`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c`, `windows-crewrig-launcher`, `windows-build-components`, `windows-setup-units` |
| `scripts/lib/spec-ids/reserve-allocated.ts` | tooling | lists the specs tree at a reference ref to reserve spec ids; a spec tool, not a suite | `skill-scripts-ts`, `windows-model-ci-tooling` |
| `scripts/lib/spec-linter.js` | tooling | the spec linter lists the spec paths of the base branch to check status changes; a tool of the spec gate | `lint-specs`, `ci-push-unfiltered`, `ci-pre-push-replay`, `lint-specs-selftest`, `check-taskfile-tree-selftest` |
| `scripts/lib/spec-status-derivation.ts` | tooling | derives spec status from the history of specs/ at each ref; a git-history tool, not a suite | `derive-spec-status` |
| `scripts/lib/sync-from-upstream/reconcile.ts` | tooling | lists one directory of the upstream FETCH_HEAD to reconcile an adopter's copy; a sync tool, not a suite | `core-paths` |
| `scripts/tests/lib/sync-fixture.ts` | tooling | snapshots the index of a temporary fixture repository to prove that a refused sync wrote nothing; it never lists this repository | `core-paths`, `check-taskfile-tree-selftest`, `windows-sync-from-upstream` |
| `scripts/lib/ts-scope.ts` | tooling | the tracked-path list of the TypeScript scope of the ratchet and lint checks; a shared helper of the checks, not a suite | `ratchet`, `lint-typescript`, `callers-sweep`, `ci-budget`, `test-wiring-selftest`, `path-ownership`, `host-safety`, `ci-budget-selftest`, `lint-typescript-selftest`, `build-components-ts`, `extension-builders-ts`, `skill-scripts-ts`, `install-ts`, `setup-modules-ts`, `ci-durations-refresh`, `windows-setup-units` |
| `scripts/tests/build-components-built-trees.test.ts` | tooling | lists the git-tracked files of a throwaway repository the build wrote (a sandbox of its own, not the checkout) | `lint-typescript-selftest` |
| `scripts/tests/check-taskfile-commands.test.ts` | tooling | a quoted git command in a fixture string of the forbidden-utility checker; no enumeration happens | `check-taskfile-commands-selftest`, `check-taskfile-tree`, `check-taskfile-tree-selftest` |
| `scripts/tests/check-test-select.test.ts` | tooling | a quoted git command in a test title, and a planted repository the test creates itself; no enumeration of the checkout | `check-test-select-selftest`, `check-taskfile-tree`, `check-taskfile-tree-selftest` |
| `scripts/tests/e2e-defaults-config.test.ts` | tooling | single-path index lookups (git ls-files --error-unmatch) of two named files, not a pattern | `e2e` |
| `scripts/tests/e2e-docs-lock.test.ts` | tooling | a single-path index lookup (git ls-files --error-unmatch) of one named file, not a pattern | `e2e` |
| `scripts/tests/lib/author-rig.ts` | tooling | lists the HEAD tree of a sandbox repository the test created, to append one raw entry; not the checkout | `crewrig-launcher-ts-b`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/tests/skill-evals-hash.test.ts` | tooling | a git command quoted in a test title; the revision reader it exercises reads one skill directory of a fixture repository | `skill-evals-tests` |
| `scripts/tests/usage-archive-scopes.test.ts` | tooling | the set of tracked names, used as a membership test of the hook closure (no pattern filter) | `crewrig-module-type-node-24-0`, `crewrig-launcher-ts`, `windows-crewrig-launcher-b` |
| `scripts/tests/crewrig-author-dispatch.test.ts` | tooling | git plumbing names in a read-only allow-list, quoted in string literals and compared with recorded calls; no enumeration happens | `ci-push-unfiltered`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/tests/crewrig-author-promote.test.ts` | tooling | git plumbing names in a read-only allow-list and a recorder check, quoted in string literals; no enumeration happens | `ci-push-unfiltered`, `crewrig-launcher-ts`, `windows-crewrig-author` |
| `scripts/tests/test-select-gap-enum.test.ts` | tooling | fixture source text of the enumerator recogniser's own test, held in string literals; the enumerator is tested over in-memory text, no listing runs | `ci-parity` |
| `scripts/tests/test-select-gap-scans.test.ts` | tooling | fixture source text of the pure scan accounting's own test, held in string literals; the accounting is tested over in-memory files, no listing runs | `ci-parity` |
| `scripts/tests/test-select-gap-scans-run.test.ts` | tooling | fixture suites of the gap listing's own test, written into mkdtemp repositories; the git commands are the fixtures' text, the test lists no checkout file | `ci-parity` |
| `scripts/tests/test-select-gap-libscans.test.ts` | tooling | fixture library of the gap listing's own test, written into a mkdtemp repository; the git command is the fixture's text, the test lists no checkout file | `ci-parity` |
| `scripts/tests/test-select-graph-wide.test.ts` | tooling | lists the files of a mkdtemp fixture repository that the test creates itself; it reads no tracked file of this repository | `ci-parity` |

Open gaps, waived covers (`scanCoverWaivers`):

None.

### Whole-tree reads

A capability whose suite reads a whole data tree that needs no trigger records it in `wholeTreeReads` of gap-declarations.json (spec 0325 R16 (b)(iii)), and the glob leaves its `paths:`. The kind is `fixture-copy` when the suite copies, archives or counts the tree and asserts nothing about the content of any one file, or `covered-by` when the suite reruns production code that the named capability, selected for every file of the tree, already runs on the real tree. The merge queue decides the read (`merge_group` selects everything, ADR-0030); an ejection traced to an entry removes it in the fix that re-enqueues the pull request (docs/merge-queue.md). `--check` fails with `stale-whole-tree-read` on an entry whose glob is still in the paths, whose kind is unknown or whose reason is empty, or whose named capability does not select every tracked file of the glob. The pending list of wildcard reads is drained (#2477): a `pendingWildcardReads` pair fails `--check`.

| Capability | Glob | Kind | Reason | Covered by |
| --- | --- | --- | --- | --- |
| `check-ci-parity` | `Taskfile.yml` | covered-by | the job runs `task ci:check-ci-parity`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/governance.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `check-ci-parity` | `taskfiles/**` | covered-by | the job runs `task ci:check-ci-parity`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `cli-matrix-fresh-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:cli-matrix-fresh-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `component-drift-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:component-drift-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `crewrig-launcher-ts` | `Taskfile.yml` | covered-by | the job runs `task ci:crewrig-launcher-ts`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/modules.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `crewrig-launcher-ts` | `taskfiles/**` | covered-by | the job runs `task ci:crewrig-launcher-ts`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `crewrig-launcher-ts-b` | `Taskfile.yml` | covered-by | the job runs `task ci:crewrig-launcher-ts-b`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/modules.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `crewrig-launcher-ts-b` | `taskfiles/**` | covered-by | the job runs `task ci:crewrig-launcher-ts-b`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `docs-index-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:docs-index-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `gitlab-ci-check` | `Taskfile.yml` | covered-by | the job runs `task ci:gitlab-ci-check`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/governance.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `gitlab-ci-check` | `taskfiles/**` | covered-by | the job runs `task ci:gitlab-ci-check`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `host-safety-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:host-safety-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `lint-specs-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:lint-specs-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `lint-typescript-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:lint-typescript-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `path-ownership-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:path-ownership-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `ratchet-selftest` | `taskfiles/**` | covered-by | the job runs `task ci:ratchet-selftest`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `setup-oracle` | `Taskfile.yml` | covered-by | the job runs `task ci:setup-oracle`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/integration.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `setup-oracle` | `taskfiles/**` | covered-by | the job runs `task ci:setup-oracle`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `skill-scripts-ts` | `Taskfile.yml` | covered-by | the job runs `task ci:skill-scripts-ts`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/modules.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `skill-scripts-ts` | `taskfiles/**` | covered-by | the job runs `task ci:skill-scripts-ts`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-chroma-trio` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-chroma-trio`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-chroma-trio` | `taskfiles/**` | covered-by | the job runs `task ci:windows-chroma-trio`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-crewrig-launcher`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher` | `taskfiles/**` | covered-by | the job runs `task ci:windows-crewrig-launcher`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher-b` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-crewrig-launcher-b`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher-b` | `taskfiles/**` | covered-by | the job runs `task ci:windows-crewrig-launcher-b`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher-c` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-crewrig-launcher-c`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-crewrig-launcher-c` | `taskfiles/**` | covered-by | the job runs `task ci:windows-crewrig-launcher-c`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-doctor-repair` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-doctor-repair`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-doctor-repair` | `taskfiles/**` | covered-by | the job runs `task ci:windows-doctor-repair`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-e2e-harness` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-e2e-harness`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-e2e-harness` | `taskfiles/**` | covered-by | the job runs `task ci:windows-e2e-harness`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-extension-hooks` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-extension-hooks`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-extension-hooks` | `taskfiles/**` | covered-by | the job runs `task ci:windows-extension-hooks`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-governance-checks` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-governance-checks`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-governance-checks` | `taskfiles/**` | covered-by | the job runs `task ci:windows-governance-checks`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-harness-curator` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-harness-curator`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-harness-curator` | `taskfiles/**` | covered-by | the job runs `task ci:windows-harness-curator`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-history-import` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-history-import`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-history-import` | `taskfiles/**` | covered-by | the job runs `task ci:windows-history-import`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-install-entries` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-install-entries`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-install-entries` | `taskfiles/**` | covered-by | the job runs `task ci:windows-install-entries`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-mcp-daemon` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-mcp-daemon`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-mcp-daemon` | `taskfiles/**` | covered-by | the job runs `task ci:windows-mcp-daemon`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-mempalace-transcript` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-mempalace-transcript`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-mempalace-transcript` | `taskfiles/**` | covered-by | the job runs `task ci:windows-mempalace-transcript`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-model-ci-tooling` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-model-ci-tooling`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-model-ci-tooling` | `taskfiles/**` | covered-by | the job runs `task ci:windows-model-ci-tooling`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-node-floor-guard` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-node-floor-guard`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-node-floor-guard` | `taskfiles/**` | covered-by | the job runs `task ci:windows-node-floor-guard`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-packaging-entries` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-packaging-entries`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-packaging-entries` | `taskfiles/**` | covered-by | the job runs `task ci:windows-packaging-entries`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-service-task` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-service-task`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-service-task` | `taskfiles/**` | covered-by | the job runs `task ci:windows-service-task`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-setup-entries` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-setup-entries`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-setup-entries` | `taskfiles/**` | covered-by | the job runs `task ci:windows-setup-entries`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-skill-scripts` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-skill-scripts`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-skill-scripts` | `taskfiles/**` | covered-by | the job runs `task ci:windows-skill-scripts`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-sync-from-upstream` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-sync-from-upstream`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows-b.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-sync-from-upstream` | `taskfiles/**` | covered-by | the job runs `task ci:windows-sync-from-upstream`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-task-residue` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-task-residue`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-task-residue` | `taskfiles/**` | covered-by | the job runs `task ci:windows-task-residue`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-usage-capture` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-usage-capture`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-usage-capture` | `taskfiles/**` | covered-by | the job runs `task ci:windows-usage-capture`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-usage-wrappers` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-usage-wrappers`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-usage-wrappers` | `taskfiles/**` | covered-by | the job runs `task ci:windows-usage-wrappers`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-worktree-git-guard` | `Taskfile.yml` | covered-by | the job runs `task ci:windows-worktree-git-guard`, whose loader parses the root Taskfile.yml and resolves its vars before it runs the task; the task files it reaches (taskfiles/ci.yml, taskfiles/ci/windows.yml) use no root var but REPO_DIR, no GEMINI_HOME and no E2E_* (#2477 gate c1), and check-taskfile-tree's own command resolves REPO_DIR; the Node trace of the suites reads no Taskfile.yml; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |
| `windows-worktree-git-guard` | `taskfiles/**` | covered-by | the job runs `task ci:windows-worktree-git-guard`, whose loader parses Taskfile.yml and every file under taskfiles/ before it runs the task; the Node trace of the suites reads none of them; check-taskfile-tree parses the real tree the same way (task --list-all --json) | `check-taskfile-tree` |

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

Generated by `scripts/test-select-replay.ts --write` from `docs/test-selection/replay-rows.tsv`; rerun it after a change to the rows or to a declaration. For each failing row the head tree is read with the current library, and the diff base..head is decided for the failing capability in three stages, with opaque sites ignored (the delivered tree declares them all, R3). Stage 1 has no declaration: a selection by a fail-safe, definition, closure, unresolvable import or no-entry glob is selected. Stage 2 adds the reads and select declarations of this branch, stage 3 its loads edges: a selection that needs one of them is fixed by declaration. A row that no stage selects takes its committed manual outcome, not attributable (a reproduction on the base) or not reproducible (a failing and a passing run on a tree that still holds the diff), or it fails --check; a manual outcome on a row the shadow selects is a note. The strict column reruns the three stages without the subst literal edges (a template substitution under the 50-file limit, its basename fallback included): miss when no stage selects. In both columns a plain or inner literal holding a typed `*` adds no edge (glob text), and a wide template (50 files or more, R3) adds none: its `loads` line of this branch is added at stage 3, not in the historical tree. A golden-regen row is the historical golden-regen capability, or the three golden-regen-* capabilities of the head tree where those exist; its job ran them as one.

Outcomes of the 28 failing steps, spec outcome (first column): selected 22, fixed by declaration 3, not attributable 0, not reproducible 3, unclassified 0. Strict, wildcard literal edges excluded (diagnostic, #2432): selected 21, fixed by declaration 4, miss 3.

The base of each pull_request row is the merge base with the tip of the PR's own base branch at run creation (v3-F1, generalised to the PR's base branch); the main tip is kept in its own column.

| Run | Event | Head | Base | Main tip | Capability | Outcome | Reason and evidence | Strict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 48402335285 | push | a9596a2bc | 086a31ac9 | - | crewrig-launcher-ts | fixed by declaration | crewrig-launcher-ts: declared reads or select: reads, templates/org-repo/crewrig.pin.json matches templates/org-repo/** | fixed by declaration: crewrig-launcher-ts: declared reads or select: reads, templates/org-repo/crewrig.pin.json matches templates/org-repo/** |
| 48566809392 | push | 0e64002e1 | 8e4e50bcb | - | golden-regen | not reproducible | failed 48566809392, passed 50262629121 on 9eedc713b (push); push to release/1822-distribution: the pin bump 0e64002e1 touched templates/org-repo/README.md and crewrig.pin.json; a later push on the same branch, 9eedc713b (a descendant, so its tree holds the diff), passed the golden-regen families (the golden-regen jobs of run 50262629121 are green). The former outcome 'fixed by declaration' came from the launcher-rig reads, reached through a wildcard spawn edge that the #2511 narrowing removed; no golden-regen suite declares a read of templates/org-repo today | miss: manual evidence, not reproducible: failed 48566809392, passed 50262629121 on 9eedc713b (push); push to release/1822-distribution: the pin bump 0e64002e1 touched templates/org-repo/README.md and crewrig.pin.json; a later push on the same branch, 9eedc713b (a descendant, so its tree holds the diff), passed the golden-regen families (the golden-regen jobs of run 50262629121 are green). The former outcome 'fixed by declaration' came from the launcher-rig reads, reached through a wildcard spawn edge that the #2511 narrowing removed; no golden-regen suite declares a read of templates/org-repo today |
| 48649652998 | pull_request #2267 into release/1822-distribution | 8593a2ccf | 5d6570a1c | e081ee054 | golden-regen | selected | golden-regen: closure, scripts/lib/manage/mcp-claude.ts reaches scripts/tests/lib/golden-regen-selftest.ts | fixed by declaration: golden-regen: declared reads or select: reads, ci/capabilities/modules-setup.yml matches ci/capabilities/** |
| 48731960466 | pull_request #2279 into release/1822-distribution | eed221555 | 9d532874e | e081ee054 | install-ts | selected | install-ts: closure, scripts/lib/org-mcp.ts reaches scripts/tests/install-extension-reentrancy.test.ts | selected: install-ts: closure, scripts/lib/org-mcp.ts reaches scripts/tests/install-extension-reentrancy.test.ts |
| 48833819531 | pull_request #2297 into release/1822-distribution | 1bbc9b32f | 74cc2d92c | e081ee054 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/setup/org-roots.ts reaches scripts/tests/claude-profiles.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/org-roots.ts reaches scripts/tests/claude-profiles.test.ts |
| 48882989545 | pull_request #2307 into release/1822-distribution | 47cce736c | 1a8d5998a | e081ee054 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/setup/catalogue.ts reaches scripts/tests/setup-catalogue.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/catalogue.ts reaches scripts/tests/setup-catalogue.test.ts |
| 48892304356 | push | 9796a2c61 | 980508b25 | - | golden-regen | not reproducible | failed 48892304356, passed 48896877257 on 0e9ee2d78 (push); push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed | miss: manual evidence, not reproducible: failed 48892304356, passed 48896877257 on 0e9ee2d78 (push); push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed |
| 48903702949 | pull_request #2309 into release/1822-distribution | 3c2deaa07 | 0e9ee2d78 | e081ee054 | setup-oracle | selected | setup-oracle: closure, scripts/lib/mempalace-registration.ts reaches scripts/tests/setup-golden-antigravity.test.ts | selected: setup-oracle: closure, scripts/lib/mempalace-registration.ts reaches scripts/tests/setup-golden-antigravity.test.ts |
| 48921235815 | pull_request #2311 into release/1822-distribution | a4264d847 | cfff95d91 | e081ee054 | crewrig-launcher-ts | selected | crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed | selected: crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed |
| 48921326596 | pull_request #2309 into release/1822-distribution | c64009c68 | cfff95d91 | e081ee054 | setup-modules-ts | selected | setup-modules-ts: fail-safe, .github/workflows/_ci-integration.yml | selected: setup-modules-ts: fail-safe, .github/workflows/_ci-integration.yml |
| 48924321969 | pull_request #2311 into release/1822-distribution | 2e2e06857 | cfff95d91 | e081ee054 | crewrig-launcher-ts | selected | crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed | selected: crewrig-launcher-ts: closure, scripts/lib/crewrig-cli/author/check-args.ts reaches scripts/tests/crewrig-author-check.test.ts; definition of crewrig-launcher-ts changed |
| 48953247769 | pull_request #2319 into release/1822-distribution | 76ddbf7a0 | e6d712d37 | e081ee054 | release-framework-modules-ts | selected | release-framework-modules-ts: closure, scripts/lib/framework-release/build-main.ts reaches scripts/tests/framework-release-build.test.ts; definition of release-framework-modules-ts changed | selected: release-framework-modules-ts: closure, scripts/lib/framework-release/build-main.ts reaches scripts/tests/framework-release-build.test.ts; definition of release-framework-modules-ts changed |
| 48957009195 | pull_request #2319 into release/1822-distribution | 6fbe9b869 | e6d712d37 | e081ee054 | setup-oracle | fixed by declaration | setup-oracle: declared reads or select: reads, artifacts/core/rules/60-memory.md matches artifacts/core/rules/** | fixed by declaration: setup-oracle: declared reads or select: reads, artifacts/core/rules/60-memory.md matches artifacts/core/rules/** |
| 48965373400 | push | 22c0a5009 | 277baefd9 | - | crewrig-launcher-ts | selected | crewrig-launcher-ts: fail-safe, scripts/lib/usage-dashboard/package.json | selected: crewrig-launcher-ts: fail-safe, scripts/lib/usage-dashboard/package.json |
| 48974952120 | push | 80c3f9a60 | c35fcc37e | - | release-driver-modules-ts | fixed by declaration | release-driver-modules-ts: declared reads or select: reads, scripts/lib/framework-release/build-main.ts matches scripts/lib/framework-release/** | fixed by declaration: release-driver-modules-ts: declared reads or select: reads, scripts/lib/framework-release/build-main.ts matches scripts/lib/framework-release/** |
| 49347039378 | pull_request #2342 into release/1822-distribution | 014f15666 | ab0378a9f | 9c2eadd13 | mempalace | selected | mempalace: closure, scripts/lib/manage/descriptors.ts reaches scripts/tests/antigravity-tier-twin.test.ts | selected: mempalace: closure, scripts/lib/manage/descriptors.ts reaches scripts/tests/antigravity-tier-twin.test.ts |
| 49371448607 | pull_request #2348 into main | 0242f6642 | 9c2eadd13 | 9c2eadd13 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/usage-store/mcp.js reaches scripts/tests/setup-antigravity-hooks.test.ts | selected: setup-modules-ts: closure, scripts/lib/usage-store/mcp.js reaches scripts/tests/setup-antigravity-statusline.test.ts |
| 49556689648 | pull_request #2357 into main | f857270dc | b9e63dc06 | b9e63dc06 | packaging-modules-ts | selected | packaging-modules-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: packaging-modules-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49568851566 | pull_request #2359 into release/1822-distribution | 098a82224 | c589be9fd | 5c4dee68d | release-framework-modules-ts | selected | release-framework-modules-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: release-framework-modules-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49572419179 | pull_request #2359 into release/1822-distribution | cf4ceac34 | c589be9fd | 5c4dee68d | mempalace | selected | mempalace: fail-safe, .github/workflows/_ci-gate.yml | selected: mempalace: fail-safe, .github/workflows/_ci-gate.yml |
| 49574736068 | pull_request #2359 into release/1822-distribution | 3bba33548 | c589be9fd | 5c4dee68d | crewrig-launcher-ts | selected | crewrig-launcher-ts: fail-safe, .github/workflows/_ci-gate.yml | selected: crewrig-launcher-ts: fail-safe, .github/workflows/_ci-gate.yml |
| 49604833524 | pull_request #2363 into main | 01ff5dad3 | e3a42484f | e3a42484f | golden-regen | not reproducible | failed 49604833524, passed 49608739396 on 2f7304352 (pull_request); PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1) | miss: manual evidence, not reproducible: failed 49604833524, passed 49608739396 on 2f7304352 (pull_request); PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1) |
| 49887008730 | pull_request #2381 into release/1822-distribution | 284fde839 | 35819ae16 | 8eaba7f94 | golden-regen-base | selected | golden-regen-base: fail-safe, .github/workflows/_ci-modules.yml | selected: golden-regen-base: fail-safe, .github/workflows/_ci-modules.yml |
| 50024658982 | pull_request #2385 into release/1822-distribution | f8d23bf51 | 6d9a0b3e7 | 8eaba7f94 | setup-modules-ts | selected | setup-modules-ts: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-antigravity-statusline.test.ts | selected: setup-modules-ts: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-antigravity-statusline.test.ts |
| 50025807484 | pull_request #2385 into release/1822-distribution | 95dd969d3 | 6d9a0b3e7 | 8eaba7f94 | setup-oracle | selected | setup-oracle: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-golden-antigravity.test.ts | selected: setup-oracle: closure, scripts/lib/setup/tls-detect.ts reaches scripts/tests/setup-golden-antigravity.test.ts |
| 50026940647 | pull_request #2388 into release/1822-distribution | a2e20aefb | 6d9a0b3e7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |
| 50030803267 | pull_request #2388 into release/1822-distribution | 2319f1e5e | 628c428c7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |
| 50033714751 | pull_request #2388 into release/1822-distribution | 50bd62ea4 | 628c428c7 | 8eaba7f94 | golden-regen-setup | selected | golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts | selected: golden-regen-setup: closure, hooks/worktree-git-guard.ts reaches scripts/tests/golden-regen-shards.test.ts |

### Manual evidence: the failing and passing runs

- Failing 48566809392 (head 0e64002e1, base 8e4e50bcb, main tip -) and passing 50262629121 (push, head 9eedc713b, base f29829379, main tip -): the failing head is an ancestor of the passing head: yes; failing diff files 2, identical in the passing tree 0, differing templates/org-repo/README.md, templates/org-repo/crewrig.pin.json. push to release/1822-distribution: the pin bump 0e64002e1 touched templates/org-repo/README.md and crewrig.pin.json; a later push on the same branch, 9eedc713b (a descendant, so its tree holds the diff), passed the golden-regen families (the golden-regen jobs of run 50262629121 are green). The former outcome 'fixed by declaration' came from the launcher-rig reads, reached through a wildcard spawn edge that the #2511 narrowing removed; no golden-regen suite declares a read of templates/org-repo today
- Failing 48892304356 (head 9796a2c61, base 980508b25, main tip -) and passing 48896877257 (push, head 0e9ee2d78, base 9796a2c61, main tip -): the failing head is an ancestor of the passing head: yes; failing diff files 1, identical in the passing tree 1. push to release/1822-distribution; the child 0e9ee2d78 (adds one spec file) passed
- Failing 49604833524 (head 01ff5dad3, base e3a42484f, main tip e3a42484f) and passing 49608739396 (pull_request, head 2f7304352, base e3a42484f, main tip 03859aebb): the failing head is an ancestor of the passing head: yes; failing diff files 3, identical in the passing tree 1, differing docs/integration-inertness.md, scripts/lib/governance/integration-inertness.ts. PR #2363 (base main): head 01ff5dad3 failed, the later head 2f7304352 passed; the true base e3a42484f leaves a 3-file diff (v3-F1)

The R14 acceptance proof is committed in `docs/test-selection/r14-proof.txt` (`--write`).
