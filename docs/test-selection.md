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
| `crewrig-launcher-ts`, `crewrig-launcher-ts-b`, `windows-crewrig-launcher`, `windows-crewrig-launcher-b`, `windows-crewrig-launcher-c` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/claude-profiles/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/**`, `taskfiles/**`, `Taskfile.yml`, `crewrig.entry.json` | The antigravity migration reads the markers of the three non-core tiers (`scripts/lib/antigravity-migrate.ts`, `sourceMarkers`). The setup writers read the core rules, system context and Claude profiles (`scripts/lib/setup/cli-claude.ts`, `cli-antigravity.ts`). Org roots and init read `config/` and `model-mappings/` (`scripts/tests/crewrig-manifest-closure.test.ts`, `scripts/tests/lib/init-scaffold.ts`). Hook wiring reads `hooks/`. The runtime tests read `taskfiles/` and `Taskfile.yml` (`scripts/tests/crewrig-runtime-mempalace.test.ts`). The manifest rig adds `crewrig.entry.json` (shared declaration). |
| `crewrig-extension-ts`, `windows-crewrig-extension` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**` | The fixture trees copy `config/` and `model-mappings/` and the shipped artifacts (`scripts/tests/lib/org-rig.ts`, `scripts/tests/lib/build-fixture-tree.ts`); hook trees (`scripts/tests/lib/extension-trees.ts`); the framework-release bundle (`scripts/tests/framework-release-extensions-bundle.test.ts`). The scan does not resolve the exact artifact subtrees, so the whole tree is declared. |
| `setup-oracle`, `setup-modules-ts`, `windows-setup-units` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `ci/task-pin.json`, `.gitlab-ci.yml`, `Taskfile.yml` | The core rules, system context, fragments and shared trees come from the sandbox declaration. Tier markers and org config are read by the setup writers in all three (`scripts/lib/antigravity-migrate.ts`, `scripts/lib/setup/org-roots.ts`). Capability files and pins, in all three: `scripts/tests/lib/ci-reference-fixtures.ts`. `scripts/tests/setup-oracle-paths.test.ts` is in the `setup-oracle` closure only. `setup-modules-ts` and `windows-setup-units` also read `config/gemini/settings.json` (`scripts/tests/setup-gemini-settings.test.ts`), `config/copilot` (`scripts/tests/setup-mcp-copilot-step.test.ts`), the capability files (`scripts/tests/setup-references.test.ts`) and the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `setup-differential` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `config/**`, `model-mappings/**`, `hooks/**`, `artifacts/FORMAT.md` | The setup writers (`scripts/lib/setup/cli-claude.ts`, `prompt-ids.ts`, `org-roots.ts`); the fixture tree (`model-mappings/claude.yml` in `scripts/tests/lib/build-fixture-tree.ts`); the format reference (`scripts/lib/build-components/format-reference.ts`). Core trees come from the sandbox declaration. |
| `golden-regen-base`, `golden-regen-setup`, `golden-regen-skills` | `artifacts/**`, `templates/org-repo/**` (in `select`), `model-mappings/**`, `hooks/**`, `docs/**`, `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json`, `ci/yq-pin.json`, `.gitlab-ci.yml` | The self-test `scripts/tests/lib/golden-regen-selftest.ts` is in all three closures; its fixture tree (`scripts/tests/lib/build-fixture-tree.ts`) reads `artifacts/core/fragments/subagent-conventions.md` and `model-mappings/claude.yml`. The packaging differential reads `docs/index.json` and `docs/cli-matrix.md` (`scripts/tests/lib/packaging-release-differential.ts`, in the base and skills closures). The pins and capability files are read by `golden-regen-setup` only, through `scripts/lib/build-ci/reference.ts`, `scripts/lib/build-ci/tools.ts` and `scripts/tests/lib/ci-reference-fixtures.ts`. `golden-regen-base` and `golden-regen-skills` declare the pins and capability files without reading them (see below). |
| `mempalace` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**` | The antigravity placement reads the core rules and system context (`scripts/lib/setup/cli-antigravity.ts`); the org roots read `config/` and the tier roots (`scripts/lib/setup/org-roots.ts`); the system-context store (`scripts/tests/system-context-store.test.ts`); the CI reference reader (`scripts/lib/ci-parity/reference-read.ts`). Its `cache.files` is explicit and does not change with `paths:`. |
| `install-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `ci/capabilities/**`, `Taskfile.yml` | The migration tests read artifact trees (`scripts/tests/antigravity-migrate.test.ts`); the setup writers read `config/` (`scripts/lib/setup/org-roots.ts`) and the core rules (`scripts/lib/setup/cli-antigravity.ts`); capability files (`scripts/tests/install-references.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `build-components-ts` | `artifacts/**`, `config/**`, `model-mappings/**`, `hooks/**`, `docs/**`, `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json` | The build emits from the artifact tree (`scripts/tests/build-components-cleanup.test.ts`, `scripts/tests/lib/windows-build-proof.ts`); the release engine fixture reads `config/` and `docs/` (`scripts/tests/lib/release-engine-fixture.ts`); hook components (`scripts/tests/component-resolve.test.ts`); the CI task commands (`scripts/tests/lib/ci-task-commands.ts`); the capability files and pins (`scripts/tests/lib/ci-reference-fixtures.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |
| `extension-builders-ts` | `artifacts/**`, `model-mappings/**`, `hooks/**`, `docs/**`, `templates/org-repo/**`, `ci/*.txt` | The fixture trees (`scripts/tests/lib/build-fixture-tree.ts`); hook descriptors (`scripts/tests/extension-descriptors.test.ts`); the extension sandbox reads `docs/` (`scripts/tests/lib/create-extension-sandbox.ts`); the launcher template file (`scripts/lib/launcher-types.ts`); the JavaScript and shell ratchet lists (`scripts/lib/ts-scope.ts`, `scripts/lib/ratchet-lists.ts`). |
| `skill-scripts-ts` | `artifacts/core/skills/**`, `artifacts/core/agents/**`, `artifacts/library/skills/**`, `config/**`, `docs/**`, `hooks/**`, `taskfiles/**`, `ci/*.txt` | The skill suites run the shipped skills (`scripts/tests/skill-scripts-mutation.test.ts`, `scripts/tests/skill-scripts-architect-measure-span.test.ts`); agent sources (`scripts/tests/callers-sweep.test.ts`); the harness-curator callers (`scripts/tests/lib/harness-curator-callers.ts`); the init templates (`scripts/tests/skill-scripts-init-config.test.ts`); `docs/pr-format.md` (`scripts/tests/skill-scripts-pr-logbook-copied.test.ts`); the ratchet lists (`scripts/tests/lib/callers-sweep.ts`); hook friction (`scripts/tests/skill-scripts-harness-report-friction.test.ts`); the CI task file (`scripts/tests/lib/skill-scripts-pr-logbook-git-fixture.ts`). |
| `e2e` | `tests/e2e/**`, `Taskfile.yml`, `docs/**` | The docs lock reads `tests/e2e/README.md` (`scripts/tests/e2e-docs-lock.test.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`); the defaults test reads `docs/cli-matrix.md` (`scripts/tests/e2e-defaults-config.test.ts`). Most e2e suites run on fixtures, so this row has the thinnest evidence. |
| `windows-crewrig-author` | `artifacts/library/**`, `artifacts/community/**`, `artifacts/org/**`, `artifacts/core/rules/**`, `artifacts/core/system-context/**`, `artifacts/core/fragments/**`, `artifacts/core/shared/**`, `artifacts/core/skills/**`, `config/**`, `model-mappings/**`, `docs/**` | The author check reads the org and library artifacts, the model mappings (`scripts/tests/crewrig-author-check.test.ts`) and the shared references (`scripts/lib/crewrig-cli/author/check.ts`); the promote tests read the community tier and `docs/` (`scripts/tests/crewrig-author-promote.test.ts`); the setup writers read the core rules and system context (`scripts/lib/setup/cli-antigravity.ts`). |
| `windows-setup-entries` | `artifacts/**`, `config/**`, `model-mappings/**` | The fixture trees copy the artifacts and model mappings (`scripts/tests/lib/build-fixture-tree.ts`); the windows setup case table reads `config/` and `artifacts/core` (`scripts/tests/lib/windows-setup-cases.ts`). |
| `windows-build-components` | `artifacts/**`, `config/**`, `model-mappings/**`, `docs/**`, `taskfiles/**`, `Taskfile.yml`, `ci/capabilities/**`, `ci/task-pin.json` | The windows build proof reads the artifacts and model mappings (`scripts/tests/lib/windows-build-proof.ts`); the release engine fixture reads `config/` and `docs/` (`scripts/tests/lib/release-engine-fixture.ts`); the CI task commands (`scripts/tests/lib/ci-task-commands.ts`); the capability files and pins (`scripts/tests/lib/ci-reference-fixtures.ts`); the Taskfile tree (`scripts/lib/taskfile-tree.ts`). |

## Over-declared reads

`golden-regen-base` and `golden-regen-skills` declare `ci/task-pin.json`,
`ci/yq-pin.json` and `ci/capabilities/**`, which their closures do not read;
only `golden-regen-setup` does. A wider declaration only adds runs and hides
none. Narrowing the two capabilities is a follow-up to their select lines.

## Reading the table

Rows that declare `artifacts/**` or the manifest sources are broad: a change to
any shipped artifact or framework source selects them. The breadth is what
their suites read, so it is recorded here rather than narrowed. What the
shadow keeps is what the R11(b) replay measures (section below); the decision
to give the closure authority is #2432 (spec 0325, R13).

## R11(b) replay evidence
