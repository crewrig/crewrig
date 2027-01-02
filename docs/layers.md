# CrewRig — Layer Taxonomy and Boundary Contract

<!-- crewrig-doc: section=adoption nav_order=20 published=true title="Layer taxonomy and boundary contract" -->

This document is the **authoritative boundary contract** for the two-layer
adoption model introduced by spec 0012 (core framework separation). Every
path in this repository is classified as belonging to exactly one of three
layers. No path is left unclassified; an omission here is a documentation
gap, not an implicit assignment.

---

## Layer definitions

| Layer | Owner | Immutability contract |
|---|---|---|
| **`core`** | Upstream CrewRig project | Adopting organizations **SHALL NOT** modify these paths. Upstream updates land here cleanly. |
| **`overlay`** | Adopting organization | Upstream updates **SHALL NOT** touch these paths. The organization owns them entirely. |
| **`examples`** | Upstream CrewRig project (authoritative) | Illustrative templates. Adopting organizations may copy and adapt them but are not expected to extend them in place. |

---

## Core layer

Paths controlled exclusively by the upstream CrewRig project. An adopting
organization that modifies a `core` path will receive a conflict on the next
upstream synchronization; the sync mechanism (spec 0012, sub-spec D) will
refuse to proceed.

### Repository governance

| Path | Description |
|---|---|
| `AGENTS.md` | Normative working rules for every agent. Single source of truth for the lifecycle. |
| `CLAUDE.md` | Claude Code workspace bootstrap — imports `AGENTS.md`. |
| `LICENSE` | Project license. |
| `README.md` | Project overview and quick-start. |
| `CONTRIBUTING.md` | Contribution guide. |
| `DEVELOPMENT.md` | Local development setup guide. |
| `Taskfile.yml` | Task runner definitions. |
| `taskfiles/` | Domain-scoped Taskfiles included by `Taskfile.yml`. |
| `.githooks/` | Versioned native git hooks (the pre-push guard). Ships with `taskfiles/ci.yml` and stays inert until a developer enables it (`task ci:hooks-install`). |
| `.gitignore` | Repository-wide ignore rules. |
| `.gitattributes` | Line-ending and diff attributes. |
| `.markdownlintrc` | Markdown lint configuration. |
| `renovate.json` | Automated dependency update configuration. |
| `package.json` | Node.js tooling manifest (linting, markdown tooling). |
| `package-lock.json` | Locked dependency tree for Node.js tooling. |

### Documentation and specifications

| Path | Description |
|---|---|
| `docs/` | All normative and reference documentation, including ADRs, format specs, and this file. `docs/cli-matrix/` holds the per-row source files from which `docs/cli-matrix.md` is generated (spec 0272). The `docs/org/` subtree is carved out as overlay (spec 0020) — see the Overlay layer. |
| `docs/index.json` | Generated public-documentation manifest (spec 0027). Core/`strict`, committed, and consumed by the separate site repository — see *Documentation publication contract* below. |
| `specs/` | Specification files. A merged spec is amended in place — see [`docs/spec-format.md`](spec-format.md) → *Amending a spec*. The `specs/org/` subtree is carved out as overlay (spec 0020) — see the Overlay layer. |

#### Documentation publication contract

Per [spec 0027](../specs/0027-docs-ia-and-publication-contract.md), every page
under `docs/` declares a metadata block (an HTML comment immediately after its
H1) stating its section, navigation order, and published status. The full
normative contract — the eight-section taxonomy, the metadata-block grammar,
and the `docs/index.json` schema — lives in
[`docs/publication-contract.md`](publication-contract.md).

`docs/index.json` is the generated, **committed** manifest of the public
documentation subset. It is classified **core / `strict`** (upstream-owned;
a local modification halts the sync). The generator
`scripts/build-docs-index.ts` and its TypeScript twin
`scripts/build-docs-index.ts` (both core/`strict`) derive it from the
per-page blocks; CI runs `node scripts/lib/node-floor-guard.js`, then
`node scripts/build-docs-index.ts --check`, to guard against drift. Org-overlay documentation under `docs/org/` is `excluded` from
sync and is unioned into the organization's own site build under the same
contract — never flowing back upstream.

### Continuous-integration reference (spec 0047)

| Path | Description |
|---|---|
| `ci/` | Platform-neutral CI capability reference (`ci/capabilities/`). One entry per CI job — the engine-agnostic source of truth that the per-engine pipelines (GitHub Actions today, GitLab CI and others later) are derived from and drift-checked against. Core/`strict`; its normative shape is `docs/ci-reference-format.md` (ADR-0012). Top-level rather than under `.github/` so the reference reads as engine-neutral, not GitHub-owned. Also holds the path-ownership exemption list, `ci/path-ownership-exemptions.txt` (spec 0147 R14, R24): the reasoned list of tracked files that no check exercises, read by `scripts/check-path-ownership.ts`; registered explicitly in `.crewrig/core-paths.txt` as `strict`. The `ci/org/` subtree is carved out as overlay (spec 0020) — see *Org overlay carve-outs in core trees* below. |
| `.gitlab-ci.yml` | Generated GitLab CI pipeline (spec 0048). The derived GitLab form of the portable subset of `ci/capabilities/` — one job per portable capability, produced by `scripts/build-ci.ts`. Core/`strict` (engine-neutral generated output, upstream-owned). Never hand-edited: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/build-ci.ts --check` guards it against drift from the reference in CI. The GitHub Actions workflows under `.github/workflows/` are NOT generated (spec 0048 R5); only GitLab is derived here. |

### Model mappings (spec 0197)

| Path | Description |
|---|---|
| `model-mappings/` | Per-CLI model mapping artifacts (`model-mappings/<target>.yml`, one per supported target) declaring which models a target can reach, what each provides, and how the spec 0195 capability vocabulary turns into that target's native fields and prose. Core/`strict`; its normative shape is `docs/model-mapping-format.md`; its hermetic gate is `scripts/check-model-mappings.ts`. Top-level rather than under `artifacts/`: a mapping is a build input, not a component, and nothing deploys it to a CLI (spec 0197 Decision 1). Each core mapping is paired with an org-owned override channel, `model-mappings/<target>.org.yml` — see *Org overlay carve-outs in core trees* below (spec 0199). |

### Usage record schema (spec 0205)

| Path | Description |
|---|---|
| `schemas/` | The CLI-agnostic, versioned contract for a unit of model-token consumption (`schemas/usage-record/v1.schema.json`, JSON Schema draft 2020-12) plus its per-CLI conforming samples (`schemas/usage-record/samples/`). Core/`strict`; its normative shape is `docs/usage-record-format.md`; its hermetic gate is `scripts/lib/usage-record-validator.js` run by `scripts/tests/usage-record-schema.test.ts`. Top-level rather than under `artifacts/`: the schema is a build input read by every downstream seam of the token-consumption epic, not a component, and nothing deploys it to a CLI — the same reasoning `model-mappings/` above rests on (spec 0197 Decision 1). |

### Build and install tooling

| Path | Description |
|---|---|
| `scripts/` | All build, install, setup, and utility scripts. |
| `tests/` | Automated test suite. |
| `tests/fixtures/overlay/` | Fixture overlay components used by the assembly verification test (`scripts/tests/build-assembly-routing.test.ts`). Contains minimal skill and agent fixtures that are never deployed to production. |
| `docker/` | Docker infrastructure for end-to-end tests. |
| `config/.env.example` | Environment variable reference (gitignored `.env` is never committed). |
| `config/release-monorepo.json` | Monorepo release tooling configuration. |

### Organization template and framework entry point (spec 0314)

| Path | Description |
|---|---|
| `templates/` | Organization template repository, maintained as `templates/org-repo/`: the launcher `crewrig`, `crewrig.pin.json` and `README.md` (spec 0314 R12); and `templates/org-ci/`, the CI pipelines that `node crewrig init` copies, one per forge (spec 0314 R22). Core/`strict`. |
| `crewrig.entry.json` | Descriptor of the framework entry point, which the organization launcher reads from the verified archive (spec 0314 R6). Core/`strict`. |

### Artifact zones — core and library

`artifacts/FORMAT.md` is the normative format contract for all artifact
components (core).

The `artifacts/` directory is structured into four zones. Two zones are
core-owned (upstream immutable); two are overlay-owned (adopting organization).

**`artifacts/library/`** — upstream-owned cross-cutting machinery deployed at
user-home scope (e.g., `~/.claude/skills/`), available to every workflow on the
machine rather than only inside a CrewRig project checkout. Friction reporting,
friction curation, and user-gate validation are **instances** of this contract,
not an exhaustive member list; a future cross-cutting tool belongs here when it
matches the contract.

| Path | Description |
|---|---|
| `artifacts/library/skills/harness-report/` | Harness skill — friction tagging protocol. |
| `artifacts/library/skills/harness-curator/` | Harness skill — friction clustering and issue authoring. |
| `artifacts/library/skills/user-validate/` | Cross-cutting skill — backend-configurable user-gate validation. |
| `artifacts/library/skills/org-authoring/` | Authoring skill — writes organization skills, agents, commands and hooks from the format reference of the pinned version (spec 0320 R7 to R10). |

The framework release archive ships the `library` tier both compiled (`dist/library`) and as these sources (spec 0315
R22, R27). A two-root `setup` installs the compiled tier as it ships, unless the organization mapping
`model-mappings/<target>.org.yml` of the selected CLI declares something: it then recompiles the tier from these
sources with the merged mapping, keeping the provenance values of the shipped compile, and installs that compile.

**`artifacts/core/`** — SDLC lifecycle tools and operational role skills and
agents. Deployed to project scope (e.g., `.claude/skills/` in the workspace).
Includes both the SPECS → PLAN → DEV → REVIEW cycle machinery and the
illustrative role skills and agents that ship with the upstream framework.

SDLC lifecycle tools:

| Path | Description |
|---|---|
| `artifacts/core/skills/idea/` | Lifecycle skill — IDEA stage idea-convergence. |
| `artifacts/core/skills/spec-author/` | Lifecycle skill — qualification stage author. |
| `artifacts/core/skills/pr-logbook/` | Lifecycle skill — PR and logbook composer. |
| `artifacts/core/skills/pr-reviewer/` | Lifecycle skill — independent PR reviewer. |
| `artifacts/core/shared/references/` | Shared reference text that skills cite as `references/shared-<topic>.md`; the build copies it into each citing skill (spec 0293). |
| `artifacts/core/fragments/` | Build input only: the single-source subagent conventions block that the build appends to every compiled agent (spec 0306); not installed to any user home, not mirrored into MemPalace, never read by an agent at run time. |
| `artifacts/core/agents/pr-logbook/` | Lifecycle agent — logbook composer specialist. |
| `artifacts/core/agents/pr-reviewer/` | Lifecycle agent — PR reviewer specialist. |
| `artifacts/core/agents/architect/` | Lifecycle agent — architect specialist (plan and design). |

Guided bootstrap command sources (spec 0191) — compiled to all four CLI
surfaces via `build_commands`, the only build path that gives Gemini CLI a
native slash command (`.gemini/commands/<name>.toml`) rather than a skill;
see `artifacts/FORMAT.md` → *Build Outputs → Command*:

| Path | Description |
|---|---|
| `artifacts/core/commands/init-personal-profile.md` | Guided interview writing `config/PROFILE.md`. |
| `artifacts/core/commands/init-soul.md` | Guided interview writing `config/SOUL.md`. |

Guided bootstrap skill sources (spec 0021, spec 0315 R48) — compiled to all four CLI skill surfaces, and installed
for each CLI by a two-root `setup` with the commands above (Gemini CLI receives them as skill directories):

| Path | Description |
|---|---|
| `artifacts/core/skills/init-team/` | Guided interview writing a team file under `config/teams/`. |
| `artifacts/core/skills/init-expertise/` | Guided interview writing an expertise file under `config/expertise/`. |

Core rules files (deployed to user home at a fixed priority number):

| Path | Description |
|---|---|
| `artifacts/core/rules/60-memory.md` | Orchestrator memory protocol, split from `60-tools.md` (spec 0308): the two memory stores (MemPalace and Obsidian), the Memory Activation Protocol, knowledge-graph conventions, and the list of reference pages to read on demand. Deployed at priority 60 next to `60-tools.md`. The Claude Code worker profile excludes it. NOT a template — upstream content. |
| `artifacts/core/rules/60-tools.md` | Framework-critical tool instructions that every session needs: system-context retrieval, the memory obligations that bind every agent (Obsidian write consent, MCP-only MemPalace access), forge access, user-gate validation backend, friction reporting (harness engineering loop), scannable recap format, idiomatic French. Deployed at priority 60. NOT a template — upstream content. |

Core system-context store (installed to user home, read on demand):

| Path | Description |
|---|---|
| `artifacts/core/system-context/` | Reference-heavy sections extracted from `60-tools.md` (spec 0068): Palace Structure Conventions, Long-Running Task Convention, MCP Tools Reference, Friction Reporting reference detail, Obsidian Protocol. Installed verbatim to `~/.crewrig/system-context/` by every `setup-<cli>-interactive.ts` entry (its `install_dir` twin), then read on demand — direct file read by default, MemPalace optional, explicit signal on failure (never silently omitted). NOT a template — upstream content. |

Core Claude Code profiles (installed to user home, applied only by an explicit launcher flag):

| Path | Description |
|---|---|
| `artifacts/core/claude-profiles/` | The worker and coordinator Claude Code settings files (spec 0305, ADR-0025 O2): `worker.settings.json` and `coordinator.settings.json`. Deployed to `~/.crewrig/claude-profiles/` by `setup-claude-interactive.ts` only (its `install_dir` twin); never written under `~/.claude/`. Passed with `claude --settings`; see [`worker-profile.md`](worker-profile.md). NOT a template — upstream content. |

### Built outputs

Built by `scripts/build-components.ts` from `artifacts/`. These
directories are **assembly zones**: after a build they contain both
core-provided harness components and the adopting organization's own compiled
components. They are never edited directly; the source of truth is always
`artifacts/` — except a compiled **agent** output, which is regenerated
from `artifacts/` **and** `model-mappings/` together (spec 0198 requirement
41): the build resolves each agent source's capability profile, when it
declares one, against the mapping in force for the target it compiles for,
so a change to either regenerates the output. That is why the four compiled
agent output trees carry the sync policy `regenerable` (spec 0199 R43)
rather than `strict`: an organization-level override of the mapping in
force (`docs/org-model-mapping-override.md`) makes those four outputs
legitimately diverge from upstream, and `scripts/sync-from-upstream.ts`
cannot run the build to tell that apart from a hand edit. The compiled
skill and command trees reach no mapping, so they stay `strict` (R45).
While governed by `strict`, their organization-owned compiled outputs
(corresponding to active definitions under `artifacts/org/`) are preserved
across upstream synchronization rather than purged as orphans (spec 0204).
A locally edited file that upstream removed halts the sync under `strict`, and is
removed with a notice under `regenerable` (spec 0064 R8).

An adopting organization may activate only a subset of CLIs; the sync
mechanism respects this scope. The detailed assembly model (which CLI outputs
exist, how org artifacts integrate) is defined in spec 0012 sub-spec E2.

| Path | Description |
|---|---|
| `.claude/skills/` | Compiled Claude Code skill definitions. |
| `.claude/agents/` | Compiled Claude Code agent definitions. Reclassified `regenerable`, replacing the manifest's implicit `strict` default (spec 0199 R43 / spec 0121 R9). |
| `.gemini/skills/` | Compiled Gemini CLI skill definitions. |
| `.gemini/agents/` | Compiled Gemini CLI agent definitions. Reclassified `regenerable` (spec 0199 R43 / spec 0121 R9). |
| `.gemini/commands/` | Compiled Gemini CLI slash-command definitions (bootstrap helpers). |
| `.github/skills/` | Compiled GitHub Copilot skill definitions. |
| `.github/agents/` | Compiled GitHub Copilot agent definitions. Reclassified `regenerable` (spec 0199 R43 / spec 0121 R9). |
| `.github/copilot-instructions.md` | Copilot system prompt built from `AGENTS.md`. |
| `.github/workflows/` | CI/CD pipeline definitions. |
| `.github/actions/` | Composite actions the workflows call (`ci-job`, `setup-task`, `cancel-on-failure`). Core/`strict`, claimed whole like `.github/workflows/` so a synced workflow never drifts from the action it calls. Under a `strict` directory the spec 0064 orphan cleanup removes every tracked file that upstream lacks, so an adopter keeps its own composite actions outside this directory (`uses: ./<path>` accepts any path). |
| `.github/copilot/` | GitHub Copilot workspace configuration. |
| `.github/copilot/settings.json` | Committed workspace settings, `strict` by default as a member of `.github/copilot/` above — except its `hooks` key, which the transcript-hooks opt-in in `setup-copilot-interactive.ts` deliberately rewrites locally with an absolute path (ADR-0001 Discovery finding #8). Reclassified `excluded`, nested under the strict `.github/copilot/` parent (spec 0097 / issue #605), so that designed-in local mutation no longer aborts `scripts/sync-from-upstream.ts`; sibling members such as `extension.json` remain `strict` and still abort on a local diff. |
| `.agents/skills/` | Compiled Antigravity CLI skill definitions. |
| `.agents/agents/` | Compiled Antigravity CLI agent definitions. Reclassified `regenerable` (spec 0199 R43 / spec 0121 R9). |

### Extension distribution channel

| Path | Description |
|---|---|
| `extension-skeleton/` | Scaffold templates for creating new CrewRig extensions. |
| `hooks/` | Cross-CLI hook configuration files and the hook scripts they wire: the session-recording manifests (`claude-transcript-hooks.json`, `gemini-transcript-hooks.json`, `copilot-transcript-hooks.json`, `antigravity-transcript-hooks.json`), the usage-capture fragments of the spec 0211 opt-in (`claude-usage-capture-hooks.json`, `gemini-usage-capture-hooks.json`, `copilot-usage-capture-hooks.json`), and the scripts `mempalace-transcript.ts`, `worktree-git-guard.ts`, `usage-capture.ts` and `antigravity-statusline-shim.ts`; each TypeScript hook except `antigravity-statusline-shim.ts` keeps a forwarding shim at the `.sh` path of the same name until the library retirement of spec 0266 (spec 0243 for `usage-capture.ts`, spec 0248 for `worktree-git-guard.ts`, spec 0247 for `mempalace-transcript.ts`); the Antigravity statusline shim is already deleted, and its module tree lives under `scripts/lib/` (`scripts/lib/mempalace-transcript/` for the session-recording hook). Every hook is wired by in-repo absolute path as a direct `node` command line and needs Node.js 24 or later when it fires. |
| `extensions/core/` | Upstream-shipped core extensions (e.g. the `hello-world` demo). Synced from upstream under the **strict** policy — a local modification halts the sync, consistent with `artifacts/core/`. |
| `extensions/library/` | Upstream harness and shared extensions. Synced from upstream under the **strict** policy. Ships empty (populated upstream). |

#### Installing an extension

An organization user installs an extension from the organization directory with the
launcher, with no checkout of the framework and no `task`:

```sh
node crewrig extension list
node crewrig extension install <name>... [--cli <claude|gemini|copilot|antigravity>]...
node crewrig extension install all
```

The extensions come from the `dist/extensions/<tier>/<name>/` trees of the pinned
framework archive (spec 0321). Installing needs Node.js and the assistants' own CLIs
only; `setup` installs no core or library extension, so each one is opt-in. This `extension` family is
internal: it is absent from the *Public surfaces* table of
[ADR-0022](adr/0022-distribution-model.md), is unstable and may change without a SemVer
promise. A clone of the framework (fork mode) installs through the task form,
`task install-extension-all` and the per-assistant `install-*-extension` targets, which
are unchanged.

An organization extension is installed the same way, from the lock of the organization
directory (spec 0334): `extension install <name>` downloads the locked release through the
forge's own tool (`gh`, `glab`, `gt` or `tea`), checks its SHA-256 against the lock, builds it
for each assistant and, once its publisher's code is consented to (`--allow-code` or an answer
at a terminal; the question lists what the extension declares), places it: in the local marketplace of the flow for Claude Code
(`~/.crewrig/claude-marketplace`) and for Copilot CLI (`~/.crewrig/copilot-marketplace`), and in the
shared placement for Gemini CLI and Antigravity CLI. The state of the flow is under
`~/.crewrig/org-extensions/`: the cache, the records of each assistant and the saved hand edits. A two-root
`setup` also offers the organization extensions of the selected assistant as a checklist and installs, updates
or removes their copies through it (spec 0335 R1 to R9); `update` names the other assistants that are behind the
lock (spec 0335 R11).

Both modes can run on one machine. Claude Code and Copilot CLI get a separate entry from
each mode (the launcher uses its own marketplace `crewrig-launcher` and its own render
paths, all under `~/.crewrig`), so use one mode per machine, or accept two entries; how
Claude Code behaves with two copies that declare the same MCP server name is untested.
Gemini CLI (`~/.gemini/extensions/<name>`) and Antigravity
(`~/.gemini/config/plugins/<name>`) share their placement with fork mode: for Gemini CLI
the last install wins; for Antigravity the launcher runs `agy plugin install` and then
resolves the tokens of the installed `mcp_config.json`.

### Infrastructure service definitions

Service management files for CrewRig's own infrastructure dependencies
(e.g., ChromaDB for MemPalace). These are maintained by upstream and apply
to every deployment of CrewRig.

| Path | Description |
|---|---|
| `config/launchd/` | macOS launchd service definitions for CrewRig infrastructure services. |
| `config/systemd/` | Linux systemd unit files for CrewRig infrastructure services. |
| `config/windows/` | Windows Task Scheduler task definitions (XML templates) for CrewRig infrastructure services. |

### Public communications

| Path | Description |
|---|---|
| `communication/` | Conference talks, demos, and public presentation materials. |

### Sync tooling

| Path | Description |
|---|---|
| `.crewrig/` | Machine-readable sync manifest and related tooling. `.crewrig/core-paths.txt` enumerates core-layer paths and their sync policy consumed by `scripts/sync-from-upstream.ts`. Two members are carved out as adopter-owned (spec 0020) — see the Overlay layer: the `.crewrig/.synced-markers/` subtree (machine-managed sync state) and `.crewrig/spec-id-carrier` (the reservation-namespace setting, spec 0112). |

---

## Overlay layer

Paths reserved exclusively for the adopting organization. The upstream
synchronization mechanism will never modify these paths. An adopting
organization initializes them by copying the relevant starting-point templates
from the examples layer.

### Fork identity and configuration

| Path | Description |
|---|---|
| `crewrig.config.toml` | Fork-level configuration: `canonical_repo`, `feedback_repo` (scopes to adopter-owned tiers only — upstream-owned components always route feedback to `canonical_repo`), overlay path declarations. |
| `config/ORGANIZATION.md` | Organization overview: company context, code quality standards, collaboration norms. |
| `config/TOOLS.md` | Tool and MCP server guidelines specific to the organization. |

### CLI-specific overlay configuration

| Path | Description |
|---|---|
| `config/claude/` | Claude Code overlay rules and workspace settings. |
| `config/gemini/` | Gemini CLI overlay configuration files. |
| `config/copilot/` | GitHub Copilot overlay configuration files. |
| `.claude/settings.json` | Claude Code workspace-level settings (memory, permissions). |

### Extensions and organization-specific artifact zones

| Path | Description |
|---|---|
| `extensions/org/` | Adopter-owned extension tier. The adopting organization places its own CrewRig extensions here. Excluded from the upstream sync — never modified, restored, or aborted on. The upstream `extensions/core/` and `extensions/library/` tiers are committed and live in the Core layer. In a two-root run it resolves to the organization directory; `build` and `setup` never read its contents (spec 0315 R24). The `author` commands `check`, `pack`, `lock` and `publish` read its declarations, its lock and its extensions (spec 0332 R8, R10; spec 0333 R1 to R6); `author publish` writes beneath `dist/extensions/` and the lock, and on the forge the releases and the request of spec 0333 R3 and R6, never a file of a tier. A launched file that `author pack` packs but no installer delivers yet (a language server, a hook file outside `hooks/`, an MCP entry point outside `dist/`) does not run for a colleague until the delivery slice of spec 0332 (#2665). |
| `artifacts/community/mcp-servers/` | MCP server *implementation code* the organization itself **develops** (a server it writes and hosts). This is **not** the declaration channel for third-party remote servers (Jira, Confluence, Slack, forge MCPs, etc.) — those are *declared* through the org-owned `mcp-servers.org.json` manifest (spec 0091; see *Org overlay carve-outs in core trees* below). In a two-root run `setup` registers each `<name>.json` declaration of the directory as fork mode does; the preflight of `build` and `setup` refuses any other entry, a name outside `^[A-Za-z0-9][A-Za-z0-9_.-]*$` and a framework-reserved name before any write (spec 0315 R17, R19). Each declaration uses the schema of `docs/org-mcp-declaration.md` and is translated the same way for every CLI, Claude Code included: a member outside that schema is dropped with one `WARNING:` line, and a declaration with no endpoint is refused (spec 0315 R33 to R35). |
| `artifacts/community/hooks/`, `artifacts/org/hooks/` | Lifecycle hooks specific to the organization, one directory `<name>/` each, in the format of spec 0324. In a two-root run the preflight of `build` and `setup` refuses a defective hook before any write, `build` previews the wiring of each CLI under `dist/<tier>/hooks/`, and `setup` installs the hooks of the selected tiers, once the colleague answers `yes` to `overlay.hooks`: a copy under `~/.crewrig/org-hooks/` and an entry in the hook file of the CLI (`docs/cli-matrix.md` row 8f, spec 0315 R6, R18). |
| `artifacts/community/policies/` | Organization-level policy files. In a two-root run it is read from the organization directory and installed by `setup` on opt-in for the tier, to the fork-mode destination of each CLI (spec 0315 R19, R26; `docs/cli-matrix.md` row 12). |
| `artifacts/community/themes/` | UI theme files specific to the organization. In a two-root run it is read from the organization directory and installed by `setup` on opt-in for the tier, to the fork-mode destination of each CLI (spec 0315 R19, R26; `docs/cli-matrix.md` row 12). |
| `artifacts/community/commands/` | Organization-specific slash-command definitions. Not the only tier the `command` kind lives in — `artifacts/core/commands/` (see *Core layer* above) carries the upstream-owned bootstrap commands (spec 0191). In a two-root run `build` compiles it into `dist/community/` and `setup` installs it with the skills of the tier, or as the compiled `.toml` for Gemini CLI (spec 0315 R19). |
| `artifacts/community/skills/` | Sandbox for the organization's own role skills, not yet validated for the organization layer. In a two-root run `build` and `setup` compile the tier `community` from the organization directory only: the version root ships no `artifacts/community/` (spec 0315 R18). |
| `artifacts/community/agents/` | Sandbox for the organization's own agents, not yet validated for the organization layer. Compiled with the tier `community` in a two-root run (spec 0315 R18); Copilot CLI installs none, as in fork mode (R26). |
| `artifacts/org/skills/` | Organization-validated role skills — promoted from `artifacts/community/` after internal review. Compiled by the tier-agnostic build like any other tier (ADR-0011, spec 0019); installed to the user home on opt-in. |
| `artifacts/org/agents/` | Organization-validated agents — promoted from `artifacts/community/` after internal review. Compiled by the tier-agnostic build like any other tier (ADR-0011, spec 0019); installed to the user home on opt-in. |
| `artifacts/org/{commands,policies,mcp-servers,themes}/` | The authored types of the tier `org`, the same as those of `artifacts/community/` above. In a two-root run `build` compiles the commands into `dist/org/` and `setup` installs every type on opt-in for the tier, to the fork-mode destination of each CLI, printing one line for each pair that has none (spec 0315 R19, R26). The `mcp-servers` declarations are translated as those of `artifacts/community/mcp-servers/` above (spec 0315 R33 to R35). |

The author commands of spec 0320 read the tiers `org` and `community` of the organization directory and no others. `author check` checks the components of both tiers; `author evals <skill>` runs the evals of a skill of either tier and writes beneath `dist/evals/`; `author promote` moves one component from `artifacts/community/` to `artifacts/org/`, the only one of them that moves a file. `author format` reads no tier: it prints the format reference of the pinned version. None of them writes in the tiers except that move. `author publish` (spec 0333) publishes the organization extensions and proposes their lock; the example pipelines that run it are copied by hand, never by a command.

### Org overlay carve-outs in core trees (spec 0020)

Org-owned paths nested within otherwise-core trees. The upstream
synchronization classifies each as **excluded** in `.crewrig/core-paths.txt`
and carves it out of its core parent's dirty guard and restore via a
`:(exclude)` pathspec, so it is never modified, restored, or able to abort a
sync.

| Path | Description |
|---|---|
| `specs/org/` | Organization-owned specification overlay, nested in core `specs/`. Excluded from upstream sync, and from the spec linter's upstream filename/frontmatter/heading validation (spec 0071). |
| `docs/org/` | Organization-owned documentation overlay, nested in core `docs/`. Excluded from upstream sync. |
| `ci/org/` | Organization-owned CI overlay, nested in core `ci/` (e.g. `ci/org/gitlab-ci.custom.yml`, and `ci/org/path-ownership-exemptions.txt`, the organization's additive path-ownership exemption list read in addition to the core `ci/path-ownership-exemptions.txt` with the same format and hygiene rules; absent is not an error — spec 0147 R24). Excluded from upstream sync (issue #1213). |
| `AGENTS.org.md` | Organization-owned agent-rules extension, loaded alongside the upstream `AGENTS.md` (natively on Claude via `@` import; via the priority-66 setup deployment on Gemini and Copilot). Excluded from upstream sync. In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17). |
| `.crewrig/spec-id-carrier` | Repository-scoped setting naming the git ref namespace that holds spec-id reservations (spec 0112), nested in the core `.crewrig/` tree. Value constrained to a closed pair — `refs/spec-ids/` (the shipped default) or `refs/tags/spec-id/` (for a remote that refuses a custom top-level namespace); org reservations go to the *sibling* namespace of whichever is set. Changed by pull request, never by an environment export: the create-only compare-and-swap locks a *ref*, so two contributors with divergent carriers would both succeed and both hold the same id. Excluded from upstream sync — which also means upstream can never update the value afterwards. Still reaches every fork, because `excluded` governs synchronisation, not distribution. |
| `mcp-servers.org.json` | Organization-owned MCP server **declaration / configuration** channel (spec 0091): a root-level, CLI-agnostic manifest mapping each server name to its transport, endpoint, and authorization (no implementation code — that is `artifacts/community/mcp-servers/`, above). Setup translates it into each CLI's native MCP config and folds it after the spec-0089 operator merge (precedence framework-reserved > org > operator). Follows the `<name>.org.<ext>` convention of `AGENTS.org.md`; ships empty (no operational server or credential). Excluded from upstream sync. In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17). |
| `model-mappings/claude.org.yml` | Organization-owned override channel for the Claude Code model mapping, nested beside the core `model-mappings/claude.yml` it overrides. Excluded from upstream sync. Ships silent (no offering, no surface, no template, no guard state, no secret); see [`docs/org-model-mapping-override.md`](org-model-mapping-override.md) (spec 0199). In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17); its merge decides the model of every component they compile, and of the `library` tier that `setup` then recompiles (spec 0315 R22). |
| `model-mappings/gemini.org.yml` | Organization-owned override channel for the Gemini CLI model mapping, nested beside `model-mappings/gemini.yml`. Excluded from upstream sync. Ships silent (spec 0199). In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17); its merge decides the model of every component they compile, and of the `library` tier that `setup` then recompiles (spec 0315 R22). |
| `model-mappings/copilot.org.yml` | Organization-owned override channel for the GitHub Copilot CLI model mapping, nested beside `model-mappings/copilot.yml`. Excluded from upstream sync. Ships silent (spec 0199). In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17); its merge decides the model of every component they compile, and of the `library` tier that `setup` then recompiles (spec 0315 R22). |
| `model-prices.org.json` | Organization-owned price-list override channel (spec 0209): a root-level manifest declaring price entries the pinned LiteLLM primary source does not carry, or replacing one or more fields of a primary-source entry, plus the account's Copilot billing plan (`copilot.plan`). Follows the `<name>.org.<ext>` convention of `AGENTS.org.md` and `mcp-servers.org.json`; ships empty (`{"entries": {}, "copilot": {}}`, no operational price data). Excluded from upstream sync. In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17). `node crewrig usage price` reads it the same way, from `--org-dir` or else the working directory, and the checkout form from the project root (spec 0320 R14). |
| `model-mappings/antigravity.org.yml` | Organization-owned override channel for the Antigravity CLI model mapping, nested beside `model-mappings/antigravity.yml`. Excluded from upstream sync. Ships silent (spec 0199). In a two-root run it is read from the organization directory, and `build` and `setup` validate it before any write (spec 0315 R16 to R17); its merge decides the model of every component they compile, and of the `library` tier that `setup` then recompiles (spec 0315 R22). |

### Adopter-managed sync state (spec 0020)

| Path | Description |
|---|---|
| `.crewrig/.synced-markers/` | Per-path last-synced upstream blob SHAs backing the **adopt-on-edit** decision. Machine-managed by `scripts/sync-from-upstream.ts` (do not hand-edit); **committed** by the adopter so the customization verdict survives a fresh clone (R7), and **never synced** from upstream — carved out of the `.crewrig` guard and restore. |

The `README.md` core-governance entry carries the **adopt-on-edit** policy
(spec 0020): upstream-owned until the adopter modifies it, then preserved
permanently. It remains a core path; only its sync policy differs from
`strict`.

### Persona, team, and seniority catalogs (spec 0021)

`config/expertise/`, `config/teams/`, and `config/level/` are **core paths**
carrying the **adopt-on-edit** policy at **directory granularity**. Each is
reconciled member-by-member by `scripts/sync-from-upstream.ts`
(`reconcile_dir`): an untouched file keeps updating from upstream, a newly
published upstream example is added (if the path never existed in the org's
own history), a file the org customizes or deletes freezes permanently
(deletions stay deleted), and any file the org adds is left untouched. They
moved here from the *Examples layer* (where they were copy-and-own starting
points) so adopters receive upstream catalog improvements in place rather
than re-copying. Adopters may add their own role and team files through the
`init-expertise` and `init-team` guided skills.

In an organization config repository, `init` copies the three catalogs once and the organization owns them afterwards.
`node crewrig catalog status` lists the entries that the pinned version adds or changes, and writes nothing;
`node crewrig catalog adopt` copies the added entries, and replaces a changed entry only when `--overwrite <catalog>/<file>`
names it (spec 0315 R49).

| Path | Description |
|---|---|
| `config/expertise/` | Domain-expertise (role) context profiles. adopt-on-edit (directory). |
| `config/teams/` | Per-team context and configuration profiles. adopt-on-edit (directory). |
| `config/level/` | Seniority-level context rules. adopt-on-edit (directory). |

---

## Examples layer

Illustrative paths authored by the upstream CrewRig project to demonstrate
the framework to newcomers. Adopting organizations may copy any of these
into their overlay and adapt them freely; they are not intended to be
extended or overridden in place.

A notice SHALL be present in each examples component indicating its
demonstrative nature (spec 0012 R3). **Exception (spec 0021):**
`config/expertise/`, `config/teams/`, and `config/level/` are no longer
examples — they moved to the core layer under the **adopt-on-edit** sync
policy (see *Core layer → Persona, team, and seniority catalogs*). Under
that policy the shipped files are meant to be extended in place, which
inverts the "do not extend in place" demonstrative contract; they are
therefore exempt from this notice requirement.

### Illustrative skills

Role skills shipped by the upstream CrewRig project. They live in
`artifacts/core/` — actively used by the upstream project for its own
development workflow and serving as high-quality starting points for
adopting organizations building their own role skills.

| Path |
|---|
| `artifacts/core/skills/architect/` |
| `artifacts/core/skills/developer/` |
| `artifacts/core/skills/doc-writer/` |
| `artifacts/core/skills/github-actions/` |
| `artifacts/core/skills/security/` |
| `artifacts/core/skills/tester/` |

### Illustrative agents

Role agents shipped by the upstream CrewRig project. Same dual-use nature as
the illustrative skills: actively used by upstream, and illustrative starting
points for adopting organizations.

| Path |
|---|
| `artifacts/core/agents/developer/` |
| `artifacts/core/agents/security/` |
| `artifacts/core/agents/tester/` |

### Identity and configuration templates

Default starting points for the overlay identity files. An adopting
organization copies one of these, customizes it, and saves the result as the
corresponding overlay path (`config/SOUL.md`, `config/PROFILE.md`,
`crewrig.config.toml`). The templates themselves are illustrative; the
organization owns only the customized instances.

| Path | Seeds overlay file |
|---|---|
| `config/SOUL.md.template` | `config/SOUL.md` |
| `config/PROFILE.md.template` | `config/PROFILE.md` |
| `crewrig.config.toml.template` | `crewrig.config.toml` |
| `config/ORGANIZATION.md.template` | `config/ORGANIZATION.md` |
| `config/TOOLS.md.template` | `config/TOOLS.md` |

---

## Ephemeral and tool-generated paths

The following paths are generated at runtime or by tooling and are not part
of the adoption model. They carry no layer classification and MUST NOT be
committed to the repository.

| Path | Origin |
|---|---|
| `.claude/scheduled_tasks.lock` | Claude Code internal lock file. |
| `.claude/settings.local.json` | Local-only Claude Code overrides. |
| `.claude/worktrees/` | Claude Code worktree metadata. |
| `.worktrees/` | Git worktrees created during agent team sessions. |
| `dist/extensions/` | Gitignored staging tree of the framework release build (spec 0321 R12): each `core` and `library` extension as a ready-to-run tree `dist/extensions/<tier>/<name>/`, shipped in the archive and read by `node crewrig extension`. Never committed. In an organization directory, `dist/extensions/` holds the archives of `author pack` (spec 0332 R10). |
| `dist/<tier>/` | Gitignored staging tree for non-`core` build outputs (ADR-0011, spec 0019). `scripts/build-components.ts` writes each non-`core` tier here (`library`, `community`, `org`); the interactive setup scripts install from it to the user home. Never committed. |
| `build/extensions/<name>/` | The render-at-publication build tree for an extension (spec 0173, as amended by `specs/0173-extension-declaration-model.md`). `node scripts/build-extension.ts --target gemini` produces the complete installable tree Gemini CLI loads — every generated extension output (`gemini-extension.json`, `commands/*.toml`, `hooks/hooks.json` when the generic `hooks` section maps on Gemini — spec 0179, issue #1005, via `scripts/lib/extension/hooks-emit.ts` —, `GEMINI.md` when a `context` source is declared — spec 0181, issue #1007, via `scripts/lib/extension/context-render.ts` — …) is produced INTO this build directory and committed nowhere; `scripts/install-extension.ts` and `task link-gemini-extension-build` are what consume it for a local install; `scripts/release-package-extension.ts` (spec 0183, issue #1008) is the third consumer, archiving this tree's contents at the archive root (no wrapper directory — pinned live against the installed tool, `docs/runbooks/extension-release-install-probe.md`) as the published release artifact. |
| `build/gaps/<name>/` | The observed, unmappable-declaration gap set the render actually saw for one extension (`observed-gaps.json`), a build output compared by `node scripts/build-extension.ts --check` against the extension's hand-authored, committed `accepted-gaps.json`. Kept outside `build/extensions/<name>/` so the installable tree stays free of build metadata. Each entry carries `subject` and `target`; a `hooks`-subject entry (spec 0179 R14) additionally carries `hook`, `event` and `part` (`"event"` or `"matcher"`), so two hooks differing only in their neutral event produce distinguishable entries rather than colliding on one `subject`+`target` pair. |
| `.DS_Store` | macOS Finder metadata. |
| `node_modules/` | Node.js dependencies installed locally — gitignored. |
| `*.env` | Environment secrets — never committed. |
| `config/SOUL.md` | User-generated from `config/SOUL.md.template` — gitignored, personal to each developer, never committed. |
| `config/PROFILE.md` | User-generated from `config/PROFILE.md.template` — gitignored, personal to each developer, never committed. |

---

## `config/` quick-reference

The `config/` directory is the only top-level path with sub-paths distributed
across multiple layers. This table provides a single-lookup view.

| Path | Layer |
|---|---|
| `config/.env.example` | core |
| `config/release-monorepo.json` | core |
| `config/launchd/` | core |
| `config/systemd/` | core |
| `config/windows/` | core |
| `config/SOUL.md` | user-local (gitignored) |
| `config/PROFILE.md` | user-local (gitignored) |
| `config/ORGANIZATION.md` | overlay |
| `config/TOOLS.md` | overlay |
| `config/claude/` | overlay |
| `config/gemini/` | overlay |
| `config/copilot/` | overlay |
| `config/level/` | core (adopt-on-edit) |
| `config/expertise/` | core (adopt-on-edit) |
| `config/teams/` | core (adopt-on-edit) |
| `config/SOUL.md.template` | examples |
| `config/PROFILE.md.template` | examples |
| `config/ORGANIZATION.md.template` | examples |
| `config/TOOLS.md.template` | examples |

---

## Classification rules for future paths

When a new path is added to the repository and this document has not yet been
updated, the following default rules apply until an explicit classification is
merged:

1. A new file or directory added by an upstream CrewRig pull request is **`core`** by default.
2. A new file or directory added exclusively by an adopting organization is **`overlay`** by default.
3. Any ambiguity MUST be resolved by opening an issue and merging an amendment to this document before the next upstream synchronization cycle.
