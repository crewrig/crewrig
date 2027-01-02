# CLI Support Matrix

<!-- crewrig-doc: section=reference nav_order=10 published=true title="CLI support matrix" -->

<!-- GENERATED FILE, DO NOT EDIT BY HAND. Source: docs/cli-matrix/ (see order.txt). Regenerate with: task cli-matrix:build -->

Reference of every CLI-specific integration point in CrewRig. Update this
file in the same PR as any change that adds, removes, or modifies a
CLI-specific feature — drift here is a parity bug.

## Supported CLIs

- **Claude Code**
  - Config root: `.claude/`
  - Entry point file: `CLAUDE.md` (re-exports `AGENTS.md`)
  - Plugin install dir: CLI-managed marketplace
  - Notes: Plugin-based loading. Components must be declared in a marketplace and installed via the CLI.
- **Gemini CLI**
  - Config root: `.gemini/`
  - Entry point file: `.gemini/GEMINI.md` (extension form) / `GEMINI.md`
  - Plugin install dir: `~/.gemini/extensions/`
  - Notes: Extension-based loading. Settings live in `~/.gemini/settings.json`.
- **Copilot CLI**
  - Config root: **Split**: `.github/copilot/` (settings + hooks) + `.github/skills/` (skills) + `.github/agents/`
    (agents)
  - Entry point file: `.github/copilot-instructions.md` (re-exports `AGENTS.md`)
  - Plugin install dir: In-place via `.github/`
  - Notes: Open Agent Skills standard. No single config root by design — Copilot reads each sibling path
    independently. `@copilot` mentions on issues / PRs trigger the coding agent natively.
- **Antigravity CLI**
  - Config root: `~/.gemini/antigravity-cli/`
  - Entry point file: `.agents/ANTIGRAVITY.md`
  - Plugin install dir: `~/.gemini/config/plugins/`
  - Notes: Plugin-based loading via `agy plugin install`. Workspace entry point is `.agents/ANTIGRAVITY.md`; user-level
    config lives under `~/.gemini/antigravity-cli/`. (spec 0052)

## Feature matrix

One row per integration point. ✅ = present, ❌ = absent, note when relevant.

### 1 — Workspace config root directory

- **Source of truth:** repo layout
- **Claude Code:** ✅ `.claude/`
- **Gemini CLI:** ✅ `.gemini/`
- **Copilot CLI:** ✅ Split: `.github/copilot/` + `.github/skills/` + `.github/agents/`
- **Antigravity CLI:** ✅ `.agents/` (spec 0052 / PR #439)

### 2 — Top-level agent-context entry point

- **Source of truth:** repo layout
- **Claude Code:** ✅ `CLAUDE.md`
- **Gemini CLI:** ✅ `GEMINI.md` (in extensions; absent at repo root)
- **Copilot CLI:** ✅ `.github/copilot-instructions.md`
- **Antigravity CLI:** ✅ `.agents/ANTIGRAVITY.md` (spec 0052)

### 3 — Skill definitions directory

- **Feature:** Skill definitions directory (built output) — the build is tier-agnostic (globs `artifacts/*/`); output
  is routed by tier (ADR-0011, spec 0019): `core` → committed project tree (paths shown); every non-`core` tier
  (`library`, `community`, `org`) → gitignored staging `dist/<tier>/.<cli>/skills/<name>/SKILL.md`. The
  `init-expertise` and `init-team` guided skills (spec 0021) are `core` artifact sources and build to all four CLI skill
  surfaces through this path — but they are not the only guided bootstrap components at the `core` tier:
  `init-personal-profile` and `init-soul` (spec 0191) are also `core` bootstrap sources reaching all four CLI surfaces,
  through the `command` kind (row 5) rather than `skill`, since only the `command` kind gives Gemini CLI a native
  slash-command output. Skill `scripts/` resources are copied extension-agnostically by `propagateSkillResources`, `.ts`
  included — first instance `pr-reviewer/scripts/lint-typescript.ts` (spec 0238 R14), run from its `.ts` source by
  `node` ≥ 24 type stripping on every CLI, so the copy is symmetric and opens no parity gap. The `harness-curator`
  skill (spec 0258) carries three TypeScript entries (`curate.ts`, `setup-labels.ts`, `schedule-curator.ts`, run as
  `node <entry>.ts`, the last one with ES modules under `scripts/schedule/`, #2581); since the switch of ticket #1337 its three `.sh` of those names were forwarding shims, deleted by
  spec 0266 (ticket #1344, slice 3b) once the Bash oracle `test.sh` was replaced; `docs/shell-removal.md` maps each
  removed path to its `node` command, while `curate.py` and `apply.py` stay Python. The eleven scripts of the
  `github-actions`, `gitlab-ci` and `pr-reviewer` skills (spec 0258) are also TypeScript entries, their `.sh` retired
  outright, so the curator is not the first skill to ship entries; the built tree carries the skill `scripts/` for all four CLIs, and so does a user
  directory: when a `TIER` install copies a skill there (`scripts/lib/setup/tier-install.ts`), the Copilot CLI installs the whole
  skill directory (`SKILL.md`, `scripts/`, `references/`, `assets/`, read and execute bits kept, group and other write bits dropped, a prior install replaced) into
  `~/.copilot/skills/<name>/` through `installDir`, like the other CLI targets
  (issue #1850, spec 0258).
  Relative Markdown link ascent depths are adjusted symmetrically across all targets (issue #872). **Build-system
  parity (spec 0250 R19):** the TypeScript build produces the 272 committed generated files identically on Linux and
  Windows (CI run 37940874726 on PR #1506, job `windows-build-proof`: 272 files identical on `linux` and `win32`) and on
  macOS (measured locally); the generated tree is one set of files shared by all four CLI columns, so no CLI column
  differs from another.
  Shared reference files a skill body cites as `references/shared-<topic>.md` are copied byte for byte from
  `artifacts/core/shared/references/<topic>.md` into `references/` of the built skill of every CLI column by
  `scripts/lib/build-components/shared-references.ts` (spec 0293 R11); the copy is symmetric and opens no parity gap.
  The two-root `setup` of spec 0315 installs the compiled `init-expertise` with `init-team`, `init-soul` and
  `init-personal-profile` (spec 0315 R48): as a skill for each CLI, Gemini CLI included, and never in the install record.
- **Source of truth:** `scripts/build-components.ts` `buildSkills` + `outputRootForTier`
- **Claude Code:** ✅ `core`: `.claude/skills/<name>/SKILL.md` · non-`core`:
  `dist/<tier>/.claude/skills/<name>/SKILL.md`
- **Gemini CLI:** ✅ `core`: `.gemini/skills/<name>/SKILL.md` · non-`core`:
  `dist/<tier>/.gemini/skills/<name>/SKILL.md`
- **Copilot CLI:** ✅ `core`: `.github/skills/<name>/SKILL.md` · non-`core`:
  `dist/<tier>/.github/skills/<name>/SKILL.md`
- **Antigravity CLI:** ✅ `scripts/build-components.ts --target antigravity` (spec 0053 / PR #441); `core`:
  `.agents/skills/<name>/SKILL.md` · non-`core`: `dist/<tier>/.agents/skills/<name>/SKILL.md`

### 4 — Agent definitions directory

- **Feature:** Agent definitions directory (built output) — same tier routing as row 3 (`core` → project tree;
  non-`core` → `dist/<tier>/`)
- **Source of truth:** `scripts/build-components.ts` `buildAgents` + `outputRootForTier`
- **Claude Code:** ✅ `.claude/agents/<name>.md` (flat file; spec 0201) — the Claude Code subagents page documents
  `.claude/agents/` and `~/.claude/agents/` as the two scopes and a single flat file per agent, with no nested per-agent
  directory form documented anywhere on it; only the page's separately-documented recursive-scan behavior made the
  retired nested form work incidentally. **Unchanged by spec 0201, and recorded here (requirements 24, 26):** the
  Antigravity cell of this row stays nested — its shipped customization documentation names no agent customization
  type at all, and requirement 3 of `specs/0053-antigravity-build-pipeline.md` normatively pins the nested Antigravity
  path; the Claude Code **plugin** packaging of extension agents (row 5c, row 13) is flattened to `agents/<name>.md`
  (spec 0201, issue #1140): live empirical evidence proved that Claude Code's plugin component discovery loader
  does not scan subdirectories and only discovers flat `agents/*.md` regular files.
- **Gemini CLI:** ✅ `.gemini/agents/<name>.md` (flat file)
- **Copilot CLI:** ✅ `.github/agents/<name>.md` (flat file) **[GAP-confirmation]** — repo-level layout not in the
  public reference
- **Antigravity CLI:** ✅ `.agents/agents/<name>.md` (flat file; spec 0053, issue #1847). Frontmatter is
  `name`, `description`, `tools` and the `metadata` provenance block, in that order (spec 0291 R38); no
  `enable_*`, `license` or `compatibility` key is emitted. The compiled agent was the directory `.agents/agents/<name>/AGENT.md` (spec 0053) before its amendment; the
  build removes that retired directory when it holds only a provenance-carrying `AGENT.md`, and `--check` reports it as
  drift. The flat file replaces the documented lowercase `<name>/agent.md` form because a case-only rename aliases on
  case-insensitive volumes. History: spec 0119 corrected this cell away from `.antigravity/agents/<name>.md`, and the
  spec 0119 collision key derives from these paths, so it now reads `.agents/agents/<name>.md`. All four CLIs now
  compile an agent as a flat `<name>.md`.
- **Subagent memory and conventions block (spec 0306):** every compiled agent ends with a blank line and
  `artifacts/core/fragments/subagent-conventions.md`; only Claude Code also gets `omitClaudeMd: true` (a Claude Code
  key; the block is for all). Claude Code: key verified as file frontmatter (ADR-0025 P11). Gemini CLI: subagents
  already run without memory files (source reading of `agents/local-executor.js`, 0.28.2, not a run); they gain its
  rules. At v0.74.1 (source, read 2026-12-23) a subagent receives the global and project context files, so there the
  block duplicates rules already loaded. Copilot CLI: for the session agent (`--agent`), about 450 duplicated
  tokens when instructions load; `--agent developer` 38.8k against 49.0k (C5), cause unresolved; a custom subagent
  receives no repository instructions unless its frontmatter sets `include-custom-instructions: true` (vendor
  reference, read 2026-12-23; the switch is not in `copilot --help` or `copilot help config`), so there the block is its only carrier of these rules; it also reads
  `.claude/agents/` and meets the key there (not probed). Antigravity CLI: no per-agent frontmatter surface found
  (row 33), behaviour not verified. Not-found is evidence-of-search: no gap recorded. Extension-packaged agents and
  plugin trees carry neither (R14).

### 4b — Agent provenance carrier

- **Feature:** Agent provenance carrier — upstream-tier `feedback` resolves to `canonical` regardless of a fork's
  `feedback_repo` (spec 0030); the carrier *mechanism* varies by CLI constraint (frontmatter YAML for Claude, Copilot,
  and Antigravity; body HTML comment for Gemini), but the resolved *value* shifts symmetrically
- **Source of truth:** `scripts/lib/provenance-marker.ts` (the one writer of marker bytes: `markerYaml` /
  `spliceMarkerYaml` for the YAML block, `markerLine` / `replaceMarker` for the comments; spec 0316) driven by
  `scripts/lib/build-components/provenance.ts` (`provenanceFields`) from every emitter of
  `scripts/lib/build-components/` — canonical skills, agents and commands alike. Fields, always in this order:
  `package` (the root `package.json` `name`, added by the build, never authored), `extension`, `version`,
  `canonical`, `feedback`; an empty field is omitted
- **Extension markers:** an extension skill, agent or context copy is stamped by the same writer at render time (row 5c)
- **Claude Code:** ✅ YAML `metadata.provenance` block inside frontmatter (Claude accepts arbitrary frontmatter keys)
- **Gemini CLI:** ✅ HTML comment `<!-- crewrig-provenance: package="…" version="…" canonical="…" feedback="…" -->` as first
  line of body — Gemini CLI 0.42.0 rejected this repository's own `type:` / `metadata:` keys (issue #54); a live
  re-probe of Gemini CLI 0.46.0 (issue #1116, spec 0198 R22) confirmed that narrower rejection still holds while
  `model:` / `temperature:` / `max_turns:` are accepted (bundled `subagents.md`), so `metadata.provenance` still travels
  as a body comment (build intentionally bypasses `injectProvenance` and replaces the comment through
  `replaceMarker` — see the Gemini branch of `buildAgents` in `scripts/lib/build-components/emit-agents.ts`). A
  Gemini command (`.toml`) carries the same fields as a `# crewrig-provenance: …` first line
- **Copilot CLI:** ⚠️ YAML `metadata.provenance` block inside frontmatter (parallel with Claude — **[GAP-confirmation]**
  — public Copilot reference does not document tolerated frontmatter keys; verify and downgrade to HTML comment if
  rejected)
- **Antigravity CLI:** ✅ YAML `metadata.provenance` block inside frontmatter (parallel with Claude and Copilot; spec
  0053 R5)

### 4c — Agent tool mapping / capabilities

- **Feature:** Agent tool mapping / capabilities — maps the tool classes an agent source declares under
  `metadata.tools` (`read`, `search`, `edit`, `execute`, `web`, `agent`, `skill`, `message`; spec 0291) to each CLI's own tool allowlist in
  the output agent definition. Opt-in on Claude Code, Copilot CLI and Gemini CLI: a source that declares nothing gets no `tools` key there. On Antigravity CLI every agent gets a `tools` line, the vendor's all-tools line when it declares nothing (spec 0291 R40). An allowlist
  withholds every tool it does not name (MCP tools, `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite` on Claude Code), so
  an allowlist may be declared for any agent, and one that contains `edit` or `execute` must name `skill`, enforced by
  `scripts/check-component-metadata-keys.ts` on `artifacts/core/` and `artifacts/library/`; `message` is left to review
  (spec 0291 R17, as amended).
- **Source of truth:** `scripts/lib/build-components/agent-tools.ts`, `scripts/lib/build-components/emit-agents.ts`
  (`buildAgents`; shell origin `build_agents`), `scripts/lib/build-components/emit-agent-antigravity.ts`
- **Claude Code:** ✅ Mapped: `tools: Read, Grep, Glob, …` (a comma-separated string, after `model:`), names per
  <https://code.claude.com/docs/en/sub-agents> read 2026-11-11; spec 0291, as amended, adds `skill` → `Skill` and `message` →
  `SendMessage`, both named by the background-subagent tool list of that page (read 2026-11-14). The old `claude.allowed-tools` of an agent source is read
  by no agent emitter (only skills and commands); the dead declaration was removed from `pr-reviewer` (spec 0291 R19)
- **Gemini CLI:** ✅ Mapped: `tools: [read_file, read_many_files, list_directory, …]`, the native identifiers of
  <https://geminicli.com/docs/reference/tools/> read 2026-11-11, under the strict `tools` key of row 43 (Gemini CLI
  0.28.2). The `agent` class has no Gemini name (subagents cannot call other subagents): it is omitted with one
  `tools-drop … no-equivalent-on-cli` record, and a declaration that leaves no tool stops the build. Spec 0291, as amended, adds
  `skill` → `activate_skill` ("loads specialized procedural expertise from the `.gemini/skills` directory", read
  2026-11-14, no CLI version stated) and no name for `message`: `complete_task` returns the result to the parent agent
  and ends the mission, so it is not a message channel and is not mapped. `[GAP-confirmation]`
- **Copilot CLI:** ✅ Mapped: `tools: [read, search, …]` in `.github/agents/`, the primary names of
  <https://docs.github.com/en/copilot/reference/custom-agents-configuration> read 2026-11-11. The `skill` and `message` classes have no Copilot name: the primary aliases
  are `execute`, `read`, `edit`, `search`, `agent`, `web` and `todo`, and
  <https://docs.github.com/en/copilot/concepts/agents/about-agent-skills> (read 2026-11-14) states no way to name a skill in
  a custom agent's `tools` list (skills are discovered from `.github/skills`, `.claude/skills`, `.agents/skills`,
  `~/.copilot/skills` and `~/.agents/skills`, which are discovery paths, not an allowlist name); no user-level,
  hook-level or alternative-path mechanism was found. Each is omitted with one `tools-drop … no-equivalent-on-cli`
  record and a declaration that leaves no tool stops the build; `[GAP-confirmation]`. Copilot also honors
  `tools:` in the shared `.claude/agents/` (row 32), where it aliases `Bash`, `Read`, `Edit`, `Write`, `Grep`, `Glob`,
  `WebFetch`, `WebSearch` and `Task`; `Agent`, `Skill` and `SendMessage` are not aliases there, so a declared `agent`,
  `skill` or `message` class does not reach a Copilot reader of that directory, which fails toward fewer tools. **Subagent fixed context** (Copilot CLI 1.0.112, probe of 2026-11-14, issue #1995, CrewRig
  worktree, a personal `developer` agent declaring `tools:` and `model: gemini-3.8-flash`): a `task` subagent starts with
  **4.3k** first-call input tokens (built-in `explore`: 4,301 with 11 tool definitions, 2.7k; `developer`: 4,315 with
  9 tools, 2.1k) against a main session of **74.9k** on the same run (26 tools, 21.0k; `custom_instructions` 39.4k).
  Custom instructions (`AGENTS.md`, `~/.copilot/instructions/*`) are therefore **not inherited** by custom agents or
  by the built-in `explore` run as `task` subagents (the vendor reference, read 2026-12-23, says the same of `task` and
  `code-review`, and that `general-purpose` does receive the repository instructions; row 4e), so
  O1 of ADR-0025 is already the Copilot behaviour and needs no switch there. The main-session figure differs from the
  49.3k of row 7b because that run used `claude-sonnet-5.5` (the model of a scratch home copied from the real
  `config.json`) instead of the pinned `gemini-3.8-flash`, and token counts differ by model: compare figures within a
  model only. A first attempt with the real home failed: the user-level
  `preToolUse` hook of `~/.copilot/hooks/` errored in the Copilot session sandbox (`EPERM` on its script) and Copilot
  denied the `task` call (`Denied by preToolUse hook ... (hook errored)`), observed once, on this hook and this sandbox: a failing `preToolUse` hook can block delegation
- **Antigravity CLI:** ✅ Emitted (spec 0291 R37 to R41, issue #2049), pinned to `agy` 1.5.9, probed signed in
  on 2026-11-15; the `[GAP-confirmation]` of spec 0291 R14 is lifted, with a residual risk (below). The compiled agent
  always carries a `tools` line, after `description` and before `metadata`. Mapping, from the vendor migration guide
  embedded in `agy` and from the probe: `read` and `search` → `read_file`; `edit` → `edit_file`, `write_file`; `execute` →
  `run_command`, `manage_task`; `web` → `search_web`; `agent` → `invoke_subagent`; `message` → `send_message`; `skill` →
  none. Each name is written once, in the vocabulary's order. A subagent given the vendor's all-tools list created a file
  with `write_file`, changed it with `edit_file` and ran a command with `run_command`, all checked on disk.
  **Silent-acceptance trap:** `grep_search`, `find_by_name`, `list_dir` and `read_url_content` pass the registry check and
  reach the model as nothing (as main agent and as subagent), so a name the registry accepts is not proof that it works;
  none is emitted. **Narrowing:** `search` has no dedicated name and maps to `read_file`, and the fetch half of `web`
  maps to `search_web` only. **Dropped class:** `skill` has no Antigravity name and is omitted with one `tools-drop …
  no-equivalent-on-cli` record per declaring agent (ten of the twelve declaring agents), and a declaration of `skill`
  alone stops the build. **Default line:** an agent with no `metadata.tools` gets `tools: [read_file, edit_file,
  write_file, run_command, manage_task, search_web]`, the vendor's rendering of "all tools", because an omitted key gives
  a read-only 9-tool default (`send_message`, `read_file`, `search_web`, `schedule`, `generate_image`, `call_mcp_tool`,
  `list_resources`, `read_resource`, `manage_task`; issue #1867). The line broadens such an agent (`run_command`,
  `edit_file`, `write_file`, so a review-only agent such as `security` can now run commands and write files on
  Antigravity) and narrows it (`schedule`, `generate_image` and, as main agent, `send_message` are no longer received);
  an agent that must not write declares `metadata.tools`. An explicit `tools: []` keeps only `call_mcp_tool`,
  `list_resources`, `read_resource` and `manage_task`. **Residual risk:** the names are pinned to `agy` 1.5.9. A renamed
  tool fails loudly at agent start (`unknown component: tool "<name>" not found in registry`), a name that becomes a
  silent no-op does not; re-probe the table on each Antigravity CLI bump (no automatic check). `mainAgent`, `subagent`
  and `inheritCustomizations` stay unemitted (spec 0291 R44).

### 4d — Skill bundled scripts

- **Feature:** Skill bundled scripts (spec 0258, ticket #1337; continues row 3) — the eleven script entries of the
  `github-actions` (`check-pinned-actions`, `check-secrets-exposure`, `lint-workflow`, `simulate-job`,
  `simulate-workflow`), `gitlab-ci` (`check-pinned-images`, `check-secrets-exposure`) and `pr-reviewer` (`lint-json`,
  `lint-markdown`, `lint-python`, `lint-skill`) skills are TypeScript files run as `node <name>.ts` (Node.js 24 type
  stripping), each a single self-contained file with no import, so the copy `propagateSkillResources` makes is byte for
  byte and survives being moved out of the checkout; the `.sh` each one replaced was deleted by the switch (requirement 35),
  which retargeted every caller to `node scripts/<name>.ts`. `lint-skill` resolves `js-yaml` from the script directory,
  then from the working directory, and falls back to a line scan with a one-line note when neither has it. The four CLIs
  consume the same skill scripts: these three skills are `core`, and the committed built tree carries a skill's
  `scripts/` on all four surfaces. The overlay-tier install of non-`core` skills into a user
  directory (`scripts/lib/setup/tier-install.ts`) now places the whole skill directory for all four CLIs, Copilot CLI
  included (issue #1850; it was `SKILL.md` only before). Windows proof: the `windows-skill-scripts` step of the `windows-services` job runs each entry from PowerShell and
  `cmd.exe` with no `bash` on the child `PATH` (`scripts/tests/windows-skill-scripts.test.ts`)
- **Source of truth:** `artifacts/core/skills/{github-actions,gitlab-ci,pr-reviewer}/scripts/*.ts`;
  `scripts/build-components.ts` `propagateSkillResources`
- **Claude Code:** ✅ `.claude/skills/<name>/scripts/<name>.ts` (core tree); overlay-tier install copies the whole
  skill directory
- **Gemini CLI:** ✅ `.gemini/skills/<name>/scripts/<name>.ts` (core tree); overlay-tier install copies the whole skill
  directory
- **Copilot CLI:** ✅ `.github/skills/<name>/scripts/<name>.ts` (core tree); ✅ overlay-tier install to
  `~/.copilot` copies the whole skill directory (non-`core` skills; issue #1850)
- **Antigravity CLI:** ✅ `.agents/skills/<name>/scripts/<name>.ts` (core tree)

### 4e — Generic subagent (no agent file)

- **Feature:** Generic subagent (no agent file) — the subagent a CLI provides itself, which an orchestrator can start
  without any agent file from CrewRig (ADR-0031 follow-up 2, issue #2563). Each answer keeps its mark: **(observed)**
  seen in a session, **(documented)** stated in the vendor's public documentation or source, **(binary)** read from text
  embedded in the vendor's binary and never run, **(inferred)** deduced from those, **(unknown)**. Read 2026-12-23; no
  model was called. No generic subagent receives the conventions block of spec 0306, which only compiled agents carry
  (row 4). A brief names the skill **and** the path of its `SKILL.md`.
- **Source of truth:** vendor behaviour; CrewRig builds nothing for it
- **Claude Code:** ✅ `general-purpose`, started with the `Agent` tool (documented; listed in a live session, observed;
  version 2.1.357, <https://code.claude.com/docs/en/sub-agents>). Own context, returns a result (documented). Invokes
  skills through the `Skill` tool (documented). Every tool available to subagents, edit and shell included (documented).
  Session model; the caller may pass a model alias (documented). Loads the whole `CLAUDE.md` / `AGENTS.md` hierarchy
  (documented).
- **Gemini CLI:** ✅ `generalist`, started with `invoke_agent` or `@generalist` (documented; source and
  `docs/core/subagents.md` at v0.74.1). `experimental`, so off by default, up to 0.31.0; on by default since 0.32.0
  (documented, source). Own context, returns a result (documented). Gets `activate_skill` and the skill list, and every tool of the
  parent except agent tools (documented, source). Model `inherit`; `invoke_agent` takes no model, only
  `agents.overrides` in settings changes it (documented, source). Receives the global context files, and the project
  ones in a trusted folder (documented, source). Stops at 20 turns or 10 minutes unless
  `agents.overrides.generalist.runConfig` raises them (documented, source).
- **Copilot CLI:** ✅ `general-purpose`, started with the `task` tool (documented; release 1.0.129 on that date, docs
  from `github/docs` `main`: `cli-command-reference`, *Built-in agents*). Own context, returns a result (documented).
  Full toolset with the parent's permissions (documented). Whether it can invoke a skill is not stated for this agent
  (unknown). Default model `claude-sonnet-4.6`, not the session model, changed by the `/subagents` settings (documented);
  a per-call model for this built-in (inferred). Receives the repository instructions (documented); personal instruction
  files (unknown).
- **Antigravity CLI:** ✅ a generic subagent can be defined at run time with `define_subagent`, whose caller chooses
  its tools, and started with `invoke_subagent` (the tool was probed on `agy` 1.5.9, observed, row 4c and the parity
  gaps; running a generic one this way was not). A built-in `self`, a clone of the caller with its tools, system prompt and
  model, is **not confirmed** `[GAP-confirmation]`: its name is stated by `agy changelog`, its description is
  read from `agy` 1.6.3 (binary), and no run observed it. From the same text: separate conversation that reports back, and a `Model` choice
  on `invoke_subagent` (binary). Skill loading by reading `SKILL.md`, there being no skill tool (inferred). Project
  instructions: `AGENTS.md` was observed in a file-defined agent only (ADR-0025 probe A3); for `self` (unknown).

### 5 — Slash-command directory

- **Feature:** Slash-command directory (built output) — `init-personal-profile` and `init-soul` (spec 0191) are `core`
  command sources compiled through this path, reaching all four CLI surfaces shown here. On Gemini CLI specifically,
  they are reachable **only** as this native slash command (spec 0191 R18): the
  `.agents/skills/<name>/SKILL.md` output this same source also compiles (row 3) is a Gemini-visible workspace skill by
  the `.agents/skills/` alias (row 3's mechanism), which would otherwise let Gemini's `SkillCommandLoader` mint a
  second, competing `/<name>` reachable through the `activate_skill` tool — row 7's `.gemini/settings.json`
  deliberately disables that path for exactly these two names, so there is no model-side activation route to either
  interview on Gemini CLI, by design, not by omission.
- **Source of truth:** `scripts/build-components.ts` `buildCommands` (shell origin `build_commands`)
- **Claude Code:** ✅ Compiled into `.claude/skills/<name>/SKILL.md` (commands are wrapped as user-invocable skills)
- **Gemini CLI:** ✅ `.gemini/commands/<name>.toml` (native TOML) — the sole Gemini-reachable form for these two
  names
- **Copilot CLI:** ✅ Compiled into `.github/skills/<name>/SKILL.md` (no first-class slash-command file format — **[GAP]**)
- **Antigravity CLI:** ✅ Compiled into `.agents/skills/<name>/SKILL.md` (same skill-wrapper pattern as Claude and
  Copilot; spec 0053). **Invocation caveat, measured during the issue #1077 probe:** Antigravity CLI resolves a scripted
  or headless invocation (`agy -p`/`-i`) against its own last-active *project* state, not the shell's `cwd` — on a
  machine that already has other Antigravity projects, `agy -i "/init-personal-profile"` run from a fresh crewrig clone
  resolved against an unrelated, previously-active project's `config/PROFILE.md` instead. Passing `--new-project`
  anchors the session to the current directory and was required for every probe run in that logbook; a first clone with
  no prior Antigravity project history is unaffected, but the flag is safe and recommended unconditionally.

### 5b — Extension command render

- **Feature:** Extension command render (spec 0042) — an extension's command pivot source `commands/<name>.md` is
  rendered per-CLI by how that CLI *loads* the extension (row 13), NOT by the component build
  (`scripts/build-components.ts`, formerly `build_components`) (spec 0024 forbids it from walking
  `extensions/`). Both paths share `scripts/lib/render-command.ts` (with `scripts/lib/yaml-text.ts`; the shell library
  `render-command.sh` was retired in #1344), so no `yq` is involved. **Carrier is format-specific (R5):** the
  command→TOML path carries provenance as a TOML `# crewrig-provenance: …` comment line (a bare HTML comment between
  TOML keys is a `TOMLDecodeError`); the skill/agent→Markdown paths carry the generated HTML-comment marker of row 5c.
- **Source of truth:** `scripts/build-extension.ts` (Gemini, build-tree `.toml`), `scripts/build-claude-plugin.ts`
  (Claude, ephemeral plugin skill), `scripts/lib/render-command.ts` (shared)
- **Claude Code:** ✅ Ephemeral: `build-claude-plugin.ts` renders the pivot `commands/<name>.md` body into
  `dist-claude-plugin/<ext>/skills/<name>/SKILL.md` at install time (it no longer reads the Gemini `.toml`). The
  `extension.json` generic `commands.convertToSkills` flag (the retired `components.commands.enabled` wrapper is gone
  — spec 0183 R1; this was already stale before this change, since the generic top-level `commands` section had
  already replaced it) means "render pivot `.md` → Claude skill", not "convert `.toml` → skill" (rename deferred to
  spec 0044).
- **Gemini CLI:** ✅ Ephemeral, build tree: `node scripts/build-extension.ts --target gemini` renders
  `commands/<name>.md` → `build/extensions/<ext>/commands/<name>.toml`, because Gemini loads an extension installed
  from that build tree with no install-time render hook of its own (row 13, spec 0173). No `.toml` may be
  committed in the source tree at all; `node scripts/build-extension.ts --check` fails the build the moment one is.
- **Copilot CLI:** ✅ Ephemeral: `build-copilot-plugin.ts` renders pivot `commands/<name>.md` body into
  `dist-copilot-plugin/<ext>/skills/<name>/SKILL.md` when `convertToSkills` is `true` (same pattern as Claude and
  Antigravity; spec 0065)
- **Antigravity CLI:** ✅ Ephemeral: `build-antigravity-extension.ts` renders pivot `commands/<name>.md` body into
  `dist-antigravity-plugin/<ext>/skills/<name>/SKILL.md` when `convertToSkills` is `true` (same pattern as Claude and
  Copilot; spec 0063). **Correction (issue #1007):** this cell previously read "❌ No extension command pivot — [GAP]
  by design" and named a phantom `scripts/build-antigravity-plugin.sh` (no such file exists in the tree; the real
  builder is `build-antigravity-extension.ts`, row 13). That claim directly contradicted row 13's own description of the
  same builder and is corrected here rather than left standing; the matching GAP-inventory entry below is removed in the
  same change.
- **Generated provenance (spec 0316 R4, R9):** the render stamps each generated command at emit time, with the shared
  writer `scripts/lib/provenance-marker.ts`: a `# crewrig-provenance: …` line on line 1 of the Gemini `.toml`, and a
  `metadata.provenance` YAML block in the frontmatter of the skill a command is converted to on Claude Code, Copilot
  CLI and Antigravity CLI. The fields come from `extension.json` and `package.json`; the pivot source `.md` is never
  written.

### 5c — Extension **skill/agent** provenance marker

- **Feature:** Extension **skill/agent** provenance marker (spec 0043, generated since spec 0316). An extension's
  `skills/<name>/SKILL.md` and `agents/<name>/AGENT.md` carry **no authored provenance**: no frontmatter key (Gemini CLI
  0.42.0+ rejects any key beyond `name`/`description`) and no source carrier (retired by spec 0316 R17, issue #2100).
  Every render writes the HTML-comment marker as the first body line of each rendered copy, through the shared writer
  `scripts/lib/provenance-marker.ts` (the one writer of marker bytes, row 4b), from `extension.json` and `package.json`
  only (R5, R9). A line authored in a source is replaced, never merged, and the source tree is never modified (R6).
  `canonical`/`feedback` are **literal** repo URLs (NOT `${CANONICAL_REPO}`): a consuming project's config cannot resolve
  a third-party extension's origin (spec 0043 R2). **Enforcement:** `check-feedback-routing.ts` (spec 0030) reads
  frontmatter and cannot see an extension; R5 (feedback==canonical) and the presence of `canonical`, `name` and the
  package `version` for an upstream tier live in `scripts/lib/extension/validate-provenance.ts`, run by
  `scripts/build-extension.ts --check` (CI capability `extension-render`). Agents are flattened to `agents/<name>.md` in
  the Claude plugin archive (spec 0201, issue #1140); the marker is stamped on the flattened copy
- **Source of truth:** `scripts/lib/provenance-marker.ts` (writer); `scripts/lib/extension/validate-provenance.ts`
  (routing and presence guard); `scripts/tests/extension-provenance-render.test.ts` (R10 test: every kind, every CLI,
  a stale carrier leaves no trace)
- **Claude Code:** ✅ Marker stamped on the rendered plugin skill and agent copies
- **Gemini CLI:** ✅ Marker stamped on the Gemini build-tree skill and agent copies (Gemini-safe: an HTML comment, no
  frontmatter key). The raw `CONTEXT.md` passthrough next to `GEMINI.md` is not stamped and is not loaded by Gemini
- **Copilot CLI:** ✅ Marker stamped on the rendered plugin skill and agent copies (spec 0065)
- **Antigravity CLI:** ✅ Marker stamped in the plugin output that `agy plugin install` consumes, proven by the R10
  test (row 13 records the plugin install path)
- **Render-time sidecar (spec 0316 R5):** each output root also carries a generated `crewrig-provenance.json`
  (`package`, `extension`, `version`, `canonical`, `feedback`), the file a hook or an MCP server is attributed
  through. An extension without a `package.json` `name` gets neither marker nor sidecar (warning outside
  `extensions/core` and `extensions/library`). A natively installed raw source carries no marker; the path walk
  attributes it (R15)

### 5d — Extension context render

- **Feature:** Extension context render (spec 0181, issue #1007) — symmetric with row 5b: an extension's agent-facing
  context source `CONTEXT.md` (named by the generic `context.source` key) is rendered per-CLI by how that CLI *loads*
  the extension, through the shared render-variable resolver `scripts/lib/extension/context-render.ts`, which also reads
  its per-target constants (display name, `commandRef`/`skillRef` templates, `contextOutput` location) from
  `scripts/lib/extension-targets.json` — the same descriptor shared with rows 5b's sibling hook/MCP translators. No
  per-CLI context key remains admissible in `extension.json` (`gemini.contextFileName`, `claude.contextFileName`,
  `antigravity.contextFileName` all retired); the built filename is the render's own knowledge on every target.
- **Source of truth:** `scripts/lib/extension/context-render.ts` (shared resolver), `scripts/build-extension.ts`,
  `scripts/build-claude-plugin.ts`, `scripts/build-copilot-plugin.ts`, `scripts/build-antigravity-extension.ts`
- **Claude Code:** ✅ Rendered into the built plugin root: `dist-claude-plugin/<ext>/CLAUDE.md`
- **Gemini CLI:** ✅ Rendered into the build tree: `build/extensions/<ext>/GEMINI.md`, sibling to
  `gemini-extension.json`, which still names it via `contextFileName` (render-supplied, not authored)
- **Copilot CLI:** ✅ Rendered as a user-invocable skill — the same surface row 5b's command render already uses for
  this target — `dist-copilot-plugin/<ext>/skills/<ext>-context/SKILL.md`. Pinned by live evidence
  (`tests/extension-context-delivery-evidence.md`): the CLI's plugin surface carries no context/instructions concept of
  its own (`copilot plugin --help`), confirmed rather than assumed before this delivery was declared mapped
- **Antigravity CLI:** ✅ Rendered as a plugin rule file — `dist-antigravity-plugin/<ext>/rules/AGENTS.md`, pinned by
  the same live-evidence probe (a throwaway plugin's `rules/AGENTS.md` was loaded as active session context by a real
  `agy -p` call, and a skill in the same plugin was listed and invoked by its bare name — no vendor-documentation-only
  claim)

### 6 — Settings file in `config/`

- **Source of truth:** `config/`
- **Claude Code:** ✅ `config/claude/settings.json.template`
- **Gemini CLI:** ✅ `config/gemini/settings.json`
- **Copilot CLI:** ✅ `config/copilot/settings.json.template`
- **Antigravity CLI:** ❌ No `config/antigravity/` settings template — **[GAP]**. Antigravity CLI settings are
  written to `~/.gemini/antigravity-cli/settings.json` directly by the CLI and the setup script; no repo template
  equivalent exists. Evidence: `scripts/setup-antigravity-interactive.ts` (PR #443) does not write a
  `config/antigravity/` file

### 7 — Active workspace settings file

- **Source of truth:** `.claude/`, `.gemini/`, `.github/copilot/`
- **Claude Code:** ✅ `.claude/settings.json`
- **Gemini CLI:** ✅ `.gemini/settings.json` (spec 0191) — single purpose: `skills.disabled` names exactly
  `init-personal-profile` and `init-soul`, so Gemini CLI's `SkillCommandLoader` does not mint a competing skill-derived
  `/<name>` slash command for either, leaving the native `.gemini/commands/<name>.toml` workspace command the sole
  claimant of the bare name (row 5). Declares no other key and disables no other skill (R15). Distinct from
  `~/.gemini/settings.json`, which the CLI still loads at user scope and which this repo's own
  `config/gemini/settings.json` template deploys there — that template carries no `skills` key and is untouched by
  this file.
- **Copilot CLI:** ✅ `.github/copilot/settings.json`
- **Antigravity CLI:** ❌ No in-repo workspace settings file — **[GAP]**. Antigravity CLI reads settings from
  `~/.gemini/antigravity-cli/settings.json` only; no `.agents/settings.json` analog is defined. Evidence:
  `scripts/setup-antigravity-interactive.ts` (the TypeScript entry; PR #443 wrote it as the shell script, removed in #1344)
  writes no workspace settings file to the project tree

### 7b — User-level layered context

- **Feature:** User-level layered context (00–65 priority files) — deployed by the TypeScript setup entries
  `scripts/setup-<cli>-interactive.ts` (spec 0256, row 10b)
- **Source of truth:** `config/SOUL.md`, `config/level/`, `config/ORGANIZATION.md`, `config/PROFILE.md`,
  `config/expertise/`, `config/teams/`, `artifacts/core/rules/60-tools.md` and `artifacts/core/rules/60-memory.md` (priority 60, core; the orchestrator memory
  protocol moved to the second file by spec 0308; total core-rules size
  capped by `scripts/check-rules-size.ts`, spec 0270, relocated blocks in `docs/mempalace-*.md` and
  `docs/friction-failure-mode.md`), `config/TOOLS.md` (priority 65, overlay)
- **Provenance stamp (spec 0316 R11, R12):** on all four CLIs each deployed core rule is a stamped copy: setup replaces
  the authored provenance block of the source by the first-line `<!-- crewrig-provenance: … -->` marker. `--link`
  mode is the exception: these files are copies, not links (a link would expose the authored block), so a rule edit
  reaches the home only after a new setup run; every other linked file is unchanged
- **Claude Code:** ✅ `~/.claude/rules/60-tools.md` and `~/.claude/rules/60-memory.md` (core) +
  `~/.claude/rules/65-org-tools.md` (overlay), plus other `*.md` files — deployed by `setup-claude-interactive.ts`. The
  worker settings profile excludes `**/rules/60-memory.md` (spec 0308 R7); the coordinator profile excludes nothing
- **Gemini CLI:** ✅ `~/.gemini/60_TOOLS.md` and `~/.gemini/60_MEMORY.md` (core) + `~/.gemini/65_TOOLS.md` (overlay), plus other `[0-6][0-9]_*.md`
  files — deployed by `setup-gemini-interactive.ts`. Gemini loads **only** files enrolled in `context.fileName`
  (`~/.gemini/settings.json` ← `config/gemini/settings.json`), unlike Claude/Copilot which read an entire directory,
  so every deployed overlay MUST also be enrolled there (e.g. `60_MEMORY.md`, `65_TOOLS.md`; the priority-66 org-rules overlay is
  enrolled likewise, see row 7e) (#576)
- **Copilot CLI:** ✅ `~/.copilot/instructions/60-tools.instructions.md` and
  `~/.copilot/instructions/60-memory.instructions.md` (core) + `~/.copilot/instructions/65-org-tools.instructions.md`
  (overlay), plus other `*.instructions.md` files — deployed by `setup-copilot-interactive.ts`. Copilot workers load
  `60-memory.instructions.md`: the CLI has no per-file exclusion (`--no-custom-instructions` is all-or-nothing, ADR-0025 C2). **Fixed-context evidence** (Copilot CLI 1.0.112, probes of 2026-11-14, issue #1995;
  method of ADR-0025's appendix, tokens read from the per-call `session.usage_record` and `system_segments` events of
  `~/.copilot/session-state/<id>/events.jsonl`; main model pinned to `gemini-3.8-flash`, prompt "Reply with the single
  word OK."): (1) CrewRig worktree, real home: **49,273** first-call input tokens, of which `custom_instructions`
  24,984, `tool_instructions` 6,612, 26 tool definitions 13,111 (C1 of the ADR read 49.0k). `copilot instruction list`
  (no model run) shows what loads: `.github/copilot-instructions.md`, `AGENTS.md` and `CLAUDE.md` of the repository
  (Copilot reads `CLAUDE.md` but does not resolve its `@AGENTS.md` import, so it adds almost nothing), nine personal
  files and `~/.copilot/AGENTS.md`. (2) **`COPILOT_HOME` pointing to a scratch home** holding `config.json` and only
  `20-organization`, `60-tools`, `65-org-tools` and `66-org-rules`: **40,664** (−8.6k, −17%), `custom_instructions`
  17,717; the instruction set, the hooks and the user agents of the home are all swapped by one variable, and the
  repository files still load. Authentication survives the override (the copied `config.json`). (3) **`applyTo`
  frontmatter**, scratch git project outside the repository, one 32 KB `*.instructions.md` in `.github/instructions/`
  and one in the scratch home, both `applyTo: "nothing-matches-this/**"`: **15,721** with `custom_instructions` **204**
  (both files out of context); the same files with `applyTo: "**"`: 31,779, `custom_instructions` 15,375 (both in).
  `applyTo` therefore works at project and personal scope, and `copilot instruction list` reports a non-matching file as
  discovered, so the list shows sources, not what enters the context. The 15.7k floor with no instruction is the
  built-in prompt (system segments 6.0k) and the tool definitions (10.1k). Not isolated: the tool definitions grew to
  13.0k and `tool_instructions` to 6.5k in the CrewRig worktree, probably because the `task` tool lists the repository's
  agents
- **Gemini and Antigravity workers:** per-file exclusion of `60_MEMORY.md` not verified (no evidence recorded, spec 0308 R7).
  Antigravity has an agent-level switch instead, not a per-file one: `inheritCustomizations: false` (see the Antigravity
  evidence below). Gemini CLI could not be probed (see its entry)
- **Antigravity CLI:** ✅ `~/.gemini/antigravity-cli/` — priority `[0-6][0-9]_*.md` files deployed by
  `setup-antigravity-interactive.ts` (`60_MEMORY.md` next to `60_TOOLS.md`); concatenated into `~/.gemini/config/AGENTS.md` (the single system context file
  Antigravity CLI reads) at the end of each setup run; any superseded `~/.gemini/GEMINI.md` context file is removed to
  prevent duplicate/stale rule loading (spec 0054 / PR #443; spec 0061 / issue #478; spec 0061 / issue #1082).
  **Fixed-context evidence** (`agy` 1.5.9, probes of 2026-11-15, issue #1995; method of ADR-0025's appendix, tokens read
  from the `gen_metadata` rows of each conversation file in `~/.gemini/antigravity-cli/conversations/`, prompt "Reply with
  the single word OK"): (1) CrewRig worktree: **18,864** first-call input tokens; the context holds `AGENTS.md` as the only
  rule (16,916 characters; `CLAUDE.md` is not loaded and the `@AGENTS.org.md` import inside `AGENTS.md` is not resolved), a
  skills listing of 14,281 characters and a subagent listing of 8,200. (2) Empty scratch directory: **10,340**, with no
  rule at all. **On the probed machine the setup output is absent**: `~/.gemini/config/AGENTS.md` and
  `~/.gemini/antigravity-cli/[0-6][0-9]_*.md` do not exist, so the cost of the deployed user-level rules is not measured
  (estimate only: the 26.4 KB of core rules would add about 7.5k tokens at the 3.5 characters per token observed). (3) A
  subagent inherits `AGENTS.md` and the skills listing by default: the committed `developer` agent starts at **11,897**.
  `inheritCustomizations: false` in a markdown agent's frontmatter (`agy` 1.1.14 per `agy changelog`: the agent no longer
  adopts "your skills, rules, plugins, subagents and MCP servers") takes a probe subagent from **8,743** to **4,092** and
  removes the rules, skills and subagent listing from its prompt. (4) `agy --agent <name>` with a `mainAgent: true` agent
  that sets the switch takes a main session from 15,074 to **3,900**, or **4,306** with `tools: [read_file, edit_file,
  write_file, run_command, manage_task, search_web]` declared: a per-launch worker profile in the workspace's
  `.agents/agents/`, wholesale (rules, skills, plugins, subagents, MCP servers), the project `AGENTS.md` included; its
  effect on global `~/.gemini/config` rules is not probed. (5) Rule triggers in `.agents/rules/*.md`: only
  `trigger: always_on` enters the prompt in full; `model_decision` adds its path and description, `glob` (matching
  nothing) and `manual` add nothing. User-scope rules are not probed. `agy --settings` takes "a JSON object of
  settings.json keys"; none that excludes a rule was found (help text, embedded documentation), not probed
- **Gemini CLI authentication:** the baseline cannot be measured on an individual free-tier account. Gemini CLI 0.28.2,
  `gemini -p "Reply with the single word OK" -o json` from an empty directory, 2026-11-15 (issue #1995): exit 1,
  `IneligibleTierError`, `reasonCode: 'UNSUPPORTED_CLIENT'`, `tierId: 'free-tier'`: "This client is no longer supported for
  Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products". A
  paid, Workspace or API-key account is not tested, so this does not say that Gemini CLI is unsupported for those

### 7c — MCP server configuration file

- **Feature:** MCP server configuration file — pre-existing **non-reserved** `mcpServers` declarations are preserved
  across a setup run on all four CLIs (spec 0089). The name `mempalace` is **framework-reserved**
  (`MCP_RESERVED_NAMES` is `["mempalace"]` in `scripts/lib/org-mcp.ts`; formerly `scripts/lib/common.sh`, retired in #1344): framework-wins
  on selection (the reserved entry replaces any prior one), with a non-silent warning + timestamped backup (setup registers it against the shared HTTP daemon by default, row 10).
  Setup registers no `sequentialthinking` server on any of the four CLIs and asks no question about it (#2551); the name is not reserved, so an organization or an operator can declare it. A rerun removes an entry that exactly equals a shell-wrapper or Node-wrapper shape an earlier CrewRig setup wrote (Claude: `claude mcp remove --scope user`, a failure is reported and setup goes on), with the line `sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: <path>)`; any other entry, including the direct `npx -y` form, is the operator's and is kept. `--answer install-seqthink=<yes|no>` is a retired id that only warns. The two overwrite-based
  setups (Copilot/Antigravity) get this by folding the captured pre-run config back over the framework write via the
  shared `merge_preexisting_mcp_servers` helper. Gemini merges `settings.json` in place instead (spec 0214,
  `scripts/lib/setup/gemini-settings.ts`; the shell function `gemini_settings_write` was retired in #1344): its
  non-reserved servers are operator content kept verbatim, its reserved entries are replaced whole from the template on
  every run, and it still calls `merge_preexisting_mcp_servers` after the merge for the R9 warnings. Claude already
  preserves declarations through its idempotent `claude mcp add` and is the R5 reference behavior. Org-declared servers
  are folded as a third precedence tier on top of this merge — see row 7h. **Issue #1248 hardening:** the operator/org
  JSON these helpers (and the template writes in `setup-copilot-interactive.ts` / `setup-antigravity-interactive.ts`)
  fold now reaches jq via `--slurpfile` from a private 0600 temp file rather than `--argjson`, and every write to the
  MCP config target goes through `write_json_config_secure` / `write_json_config_secure_from` (mktemp'd name, atomic
  rename, no symlink follow) instead of a predictable `.tmp` name.
- **Source of truth:** `config/`, `scripts/lib/setup/gemini-settings.ts` and `scripts/lib/setup/mcp-json-writers.ts`
  (spec 0256: the setup entries use them; deviation (j) for the written JSON; the shell libraries `common.sh` and
  `gemini-settings.sh` were retired in #1344) **Spec 0113 — the `mempalace` entry switches transport.** It is
  registered against the shared HTTP daemon instead of a per-session stdio command, through one helper emitting four
  native shapes: Claude `claude mcp add --transport http … --header`, Gemini and Copilot `{type:"http",url,headers}`,
  Antigravity `{serverUrl,headers}` with no transport key. Built rather than reused: the spec-0091 appliers skip every
  name in `MCP_RESERVED_NAMES` by design and `mempalace` is reserved, so they refuse the one server this needs. The
  switch is a machine-wide transaction (`task mempalace:switch-http`) — readable/writable floor first, capture, apply,
  restore on failure, and report which assistant is in which arrangement when a restore itself fails. A scoped
  single-CLI run stays legitimate and sits outside that obligation. The arrangement classifier reports a configuration
  that does not parse as JSON as `unknown` (neither arrangement), not `none` — a non-parseable file is residue, not a
  convergeable no-registration (spec 0165 R3).
- **Mode B (organization repository, spec 0319):** the `task mempalace:*` operations named in this row are served from an organization directory as `node crewrig mempalace <doctor|status|switch-http|rotate-token|repair|stop|uninstall-daemon>`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ User-managed via `claude mcp add` / `~/.claude/mcp.json` (no repo template — managed per-user
  by the CLI). **Reference behavior for spec 0089 R5** — the idempotent server-add already preserves operator
  declarations
- **Gemini CLI:** ✅ `config/gemini/settings.json` → `~/.gemini/settings.json` (1 server: MemPalace; no forge MCP — CLI-only forge access per spec 0090). Merged in place, never rebuilt (spec 0214):
  every operator key, hook and non-reserved `mcpServers` entry is kept, template keys are seeds an operator value
  overrides, and only `context.fileName` (ordered union) and the reserved entries are framework-owned; a commented file
  is read as Gemini CLI reads it, with a warning that the comments stay only in the timestamped backup
- **Copilot CLI:** ✅ `config/copilot/mcp-config.json.template` → `~/.copilot/mcp-config.json` (1 server: MemPalace; no forge MCP — CLI-only forge access per spec 0090; deployed by `setup-copilot-interactive.ts`).
  Preserves pre-existing non-reserved `mcpServers` across setup (spec 0089)
- **Antigravity CLI:** ✅ `~/.gemini/config/mcp_config.json` `mcpServers` block written by
  `setup-antigravity-interactive.ts` (spec 0054 / PR #443). Preserves pre-existing non-reserved `mcpServers` across
  setup despite its empty MCP base (spec 0089)

### 7d — MemPalace MCP backend

- **Source of truth:** `scripts/lib/mempalace-http-wrapper.py` + `scripts/lib/mempalace_pin.py` +
  `scripts/doctor-mempalace.ts` + ADR 0006. **Launch-time version guard (spec 0108):** the wrapper determines, inside
  the very process that goes on to serve and before it begins serving, the MemPalace version its own interpreter
  resolves, and refuses to serve when that version is outside the range pinned in `scripts/lib/mempalace-pin.json` —
  Phase A range-checks `importlib.metadata.version("mempalace")` ahead of `import chromadb`, Phase B independently
  range-checks `mempalace.__version__` after the handoff import (never an equality test against Phase A's value:
  `mempalace/version.py` is a hand-maintained literal, so a `.postN` rebuild disagrees with both values in range). The
  comparator is `packaging` when importable and a closed stdlib whitelist grammar otherwise, never more permissive than
  `packaging`. Refusals name the version, the range, the interpreter, the comparator and the remedy on **stderr only**,
  then exit non-zero; the session's protocol channel carries nothing extra on the happy path. **Operator diagnostic:**
  `node scripts/doctor-mempalace.ts` (`task mempalace:doctor`) reports, for every MemPalace command on `PATH` and for
  each of the four CLI registrations, the resolved path, the interpreter, the declared pin and the served version, and
  exits non-zero on divergence. Uniform across all four CLIs because the guard lives in the one wrapper they all invoke;
  a registration naming a checkout that predates the guard is reported as `GUARD ABSENT`, distinct from an argv routing
  through no wrapper at all (`UNGUARDED`). **Residue repair (spec 0165):** `node scripts/repair-mempalace-http.ts`
  (`task mempalace:repair`) detects the residue repetition cannot reach — a configuration that does not parse as JSON,
  or whose `mempalace` registration matches neither the `http` nor the `stdio` shape — reports each affected assistant
  with its config path, backup existence and available actions, and repairs it with `--restore-backup` (most recent
  usable backup, mode preserved, 0600 on a bearer token and 0600 when the backup's mode would deny its own owner read,
  so the restored config is one the repair can verify and converge on) or `--reset-none` (removes the registration). It
  restores recognisability only; it never registers anyone for `http` and never places the bearer token in argv. **Shared
  MCP HTTP daemon (spec 0113):** the four CLIs no longer each spawn a stdio memory server; one supervised daemon holds
  the palace writer lease and serves all of them over `--transport http`, so concurrent sessions stop contending for it
  (the failure was MCP error `-32001` for every session but the first to mutate). Its `ExecStart` is
  `~/.crewrig/mcp-daemon-launcher.sh`, installed OUTSIDE the repository so a revert cannot delete the program the unit
  names; the launcher reads the `0600` bearer token and **refuses to start when it is absent or empty** — MemPalace
  requires a token only on a non-loopback bind and its auth gate short-circuits on an empty one, so serving without it
  would silently disable authentication for every client. Uniform across all four CLIs: the daemon and the launcher are
  one shared mechanism, and only the registration shape differs (see row 7c). **#749:** the wrapper's orphan-reaper
  thread is armed only for the stdio transport. A supervised daemon is reparented to PID 1 by construction, so the
  reaper read that as an abandoned session and called `os._exit(0)` every poll interval — the daemon killed itself
  roughly once a minute, silently, with exit code 0. The default port also moved from 8021 (registered as
  `intu-ec-client`, and held by a launchd system service on the first machine this ran on) to 41893, outside the
  ephemeral range; a taken port is now refused once with a diagnostic instead of respawned forever (#748). **Half-converted
  writability & lockout detection (spec 0172):** When the shared MCP HTTP daemon is serving and healthy, any assistant
  configured in `stdio` mode is permanently locked out of writing by the daemon's lease. `scripts/status-mcp-server.ts`
  (`task mempalace:status`) flags stdio registrations as `stdio (LOCKED OUT by shared daemon)` and exits non-zero (exit 1);
  `scripts/doctor-mempalace.ts` (`task mempalace:doctor`) reports the lockout as a failure; the daemon launcher warns on
  stderr at startup if stdio assistants remain; and `60-tools.md` mandates `task mempalace:status` as the primary
  diagnostic step upon receiving error `-32001` (`Peer MCP writer active`). **Token rotation (spec 0176):**
  `scripts/switch-mempalace-http.ts --rotate` (`task mempalace:rotate-token`) rotates the bearer token, replaces the
  daemon process (spec 0139), purges stale backup files holding the old token, and re-registers all present assistants
  with the new credential. **Backup refusal (spec 0252 requirement 34):** the switch aborts with
  `No assistant has been changed.` and exit 1 when an assistant's configuration cannot be backed up, so
  `--restore-backup` always has a backup to restore; the shell script only warned.
- **Mode B (organization repository, spec 0319):** the `task mempalace:*` operations named in this row are served from an organization directory as `node crewrig mempalace <doctor|status|switch-http|rotate-token|repair|stop|uninstall-daemon>`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ MCP entry →
  `node <repo>/scripts/tls-exec.ts <mempalace-python> <repo>/scripts/lib/mempalace-http-wrapper.py` →
  `HttpClient → chroma run` (registered by `setup-claude-interactive.ts` via `claude mcp add`; the `tls-exec.ts`
  prefix comes from spec 0084). Guard + diagnostic per the mechanism cell — no CLI-specific code
- **Gemini CLI:** ✅ Same wrapper invoked from `mcpServers.mempalace` in `~/.gemini/settings.json`; setup script
  substitutes `__CREWRIG_REPO_DIR__` with the repo root at install time and rewrites `.command` to `node` with the
  `tls-exec.ts` + interpreter prefix in `.args`. Guard + diagnostic per the mechanism cell — no CLI-specific code
- **Copilot CLI:** ✅ Same wrapper invoked from `mcpServers.mempalace` in `~/.copilot/mcp-config.json`; setup script
  substitutes `__CREWRIG_REPO_DIR__` with the repo root at install time and applies the same `node` + `tls-exec.ts`
  prefix. Shared ChromaDB HTTP daemon (`chroma run`) supervised by launchd (macOS) or systemd-user (Linux); replaces
  concurrent `PersistentClient` instances (#98). Guard + diagnostic per the mechanism cell — no CLI-specific code
- **Antigravity CLI:** ✅ Same wrapper invoked from `mcpServers.mempalace` in `~/.gemini/config/mcp_config.json` —
  the file `setup-antigravity-interactive.ts` actually writes, NOT `~/.gemini/antigravity-cli/settings.json`, which
  carries no `mempalace` key (verified); `__CREWRIG_REPO_DIR__` substituted at install time (spec 0054), same `node` +
  `tls-exec.ts` prefix. Guard + diagnostic per the mechanism cell — no CLI-specific code

### 7e — Org-rules extension delivery

- **Feature:** Org-rules extension delivery (`AGENTS.org.md`) (spec 0020). In a two-root run from an organization
  config repository (`node crewrig setup --cli <name>`, spec 0315 R20 and R26), every CLI receives the file
  from the organization directory, read through the overlay table of `scripts/lib/setup/org-roots.ts`
  (`overlayPath`), never the version root's placeholder; the descriptors mark it an `overlay` rule instead of an
  `optional` one. An absent file (missing, or only whitespace) deploys nothing and is named by the line of the preflight
  (R17); a file that is not a regular file, or a link out of the organization directory, ends the run with code 1. No
  CLI has a gap. Evidence: `scripts/tests/crewrig-setup-org-rules.test.ts` (the four CLIs, Linux and `windows-latest`)
  and `scripts/tests/setup-steps-rules-org.test.ts`
- **Source of truth:** `AGENTS.org.md`, `AGENTS.md` (`@` import),
  `scripts/setup-{gemini,copilot,antigravity}-interactive.ts`, `scripts/lib/setup/cli-*.ts` (the `overlay` rule of
  each descriptor), `scripts/lib/setup/steps-rules.ts`, `scripts/lib/setup/org-roots.ts`
- **Claude Code:** ✅ Native recursive `@AGENTS.org.md` import (`CLAUDE.md` → `@AGENTS.md` → `@AGENTS.org.md`); no
  setup deployment needed in a checkout. A two-root run deploys it as `~/.claude/rules/66-org-rules.md` (priority 66,
  after the 65 org-tools; spec 0315 R20), because that import exists only for a user working inside the organization
  directory; the copy is taken at setup time and refreshed by `update`
- **Gemini CLI:** ✅ Fallback: `setup-gemini-interactive.ts` deploys `AGENTS.org.md` → `~/.gemini/66_ORG_RULES.md`
  (priority 66, after 65 org-tools). Gemini resolves `@file` imports only in `GEMINI.md` (absent at repo root), so the
  directive does not resolve — setup copy is the equivalent, enrolled in `context.fileName` alongside the other
  overlays (`config/gemini/settings.json`; #576)
- **Copilot CLI:** ✅ Fallback: `setup-copilot-interactive.ts` deploys `AGENTS.org.md` →
  `~/.copilot/instructions/66-org-rules.instructions.md`. Copilot does not resolve `@file` includes in instruction files
  and auto-reads only the standard `AGENTS.md` name. **Fallback drift:** the deployed copy is taken at setup time;
  editing `AGENTS.org.md` requires re-running setup (org rules change rarely; setup is idempotent). **Verified** (`copilot instruction list`, Copilot CLI 1.0.112, issue
  #1995): the repository's `AGENTS.org.md` is not among the discovered sources, so the deployed priority-66 copy is the
  only way the org rules reach a Copilot session; `AGENTS.md` and `CLAUDE.md` load, `CLAUDE.md` without its `@` imports
- **Antigravity CLI:** ✅ Fallback: `setup-antigravity-interactive.ts` deploys `AGENTS.org.md` →
  `~/.gemini/antigravity-cli/66_ORG_RULES.md` (priority 66); included in the `~/.gemini/config/AGENTS.md` concatenation
  (spec 0061). Same pattern as Gemini CLI (spec 0054). **Verified: the repository route is absent** (`agy` 1.5.9, prompt dump of a
  session in the CrewRig worktree, issue #1995): the only rule in the prompt is the repository's `AGENTS.md`; its
  `@AGENTS.org.md` import is not resolved (no text of `AGENTS.org.md` in the prompt) and `CLAUDE.md` is not loaded, so
  the deployed priority-66 copy is the only candidate route for the org rules, as on Copilot. **Not observed:** that copy
  reaching a session, because `~/.gemini/config/AGENTS.md` does not exist on the probed machine

### 7f — User-space system-context store

- **Feature:** User-space system-context store — on-demand direct read (spec 0068)
- **Source of truth:** `artifacts/core/system-context/`, `scripts/lib/setup/files.ts` (`install_dir` of the retired
  `common.sh`), `scripts/setup-*-interactive.ts`, `artifacts/core/rules/60-tools.md` (retrieval protocol, friction stub) and
  `artifacts/core/rules/60-memory.md` (the list of the four other reference pages)
- **Provenance stamp (spec 0316 R11, R12):** on all four CLIs the store is deployed as a stamped copy (also with
  `--link`, which would otherwise expose the authored block): each `.md` file starts with the
  `<!-- crewrig-provenance: … -->` marker that setup writes in place of the authored block
- **Claude Code:** ✅ `~/.crewrig/system-context/` installed by `setup-claude-interactive.ts` (`install_dir`, link/copy
  duality). **Direct read PASS-default** — the Step 1 probe read the store from an untrusted scratch dir with bare
  `claude -p`, no flags/config (the `Read` tool has unrestricted absolute-path access). Evidence:
  `docs/research/system-context-sandbox-probe.md` §4.1
- **Gemini CLI:** ⚠️ `~/.crewrig/system-context/` installed by `setup-gemini-interactive.ts` (same `install_dir`
  call). **Direct read could-not-probe** — auth ineligible on the authoring machine (`IneligibleTierError`, free-tier
  deprecated), so the read is unverifiable; Gemini also gates tool use on workspace trust by default. **[R6 trigger
  candidate]** for the deferred dedicated retrieval service; covered at runtime by the store's explicit-signal fallback.
  No unverified Gemini-specific config is written. `setup-gemini-interactive.ts` now prints actionable store-access
  guidance naming the per-invocation grant (`--include-directories` / `GEMINI_CLI_TRUST_WORKSPACE=true` /
  `--skip-trust`), still writing no durable config (spec 0075 R6). Evidence: probe doc §4.4
- **Copilot CLI:** ⚠️ installed by `setup-copilot-interactive.ts` (same `install_dir` call). **Direct read PASS only
  with a path grant** — reads via per-invocation `--add-dir`/`--allow-all-paths` or interactive approval; path
  verification denies the out-of-workspace read otherwise, and `trustedFolders` in `~/.copilot/config.json` does **not**
  grant a durable cross-project read (tested, denied). No ineffective durable config is written; headless-deny covered
  by the fallback stub. **[R6 trigger candidate]**. `setup-copilot-interactive.ts` now prints actionable store-access
  guidance naming the per-invocation grant (`--add-dir` / `--allow-all-paths`), still writing no durable config (spec
  0075 R6). Evidence: probe doc §4.3
- **Antigravity CLI:** ✅ `~/.crewrig/system-context/` installed by `setup-antigravity-interactive.ts` (same
  `install_dir` call). **Direct read PASS-default** — the Step 1 probe read the store from an untrusted scratch dir
  with bare `agy --print`, no flags/config. Evidence: probe doc §4.2

### 7g — MemPalace layered wake-up

- **Feature:** MemPalace layered wake-up (L0–L3)
- **Source of truth:** MemPalace `mempalace.layers` exposes `Layer0/1/2/3` +
  `MemoryStack.wake_up()/recall()/search()/status()`; the `mempalace` CLI exposes `wake-up`; the `mempalace.mcp_server`
  tool registry exposes **none** of these. Installed **3.12.0** (pinned `>=3.12.0,<3.13`); issue #415 spike, re-verified
  on 3.12.0 against the 47-tool MCP registry (issue #2344; the earlier check was issue #566)
- **Claude Code:** ❌ via MCP — uniform (same MCP surface, per row 7d); ✅ in CLI/library but forbidden as an ad-hoc
  agent action
- **Gemini CLI:** ❌ via MCP — uniform (same MCP surface, per row 7d); ✅ in CLI/library but forbidden as an ad-hoc
  agent action
- **Copilot CLI:** ❌ via MCP — uniform (same MCP surface, per row 7d); ✅ in CLI/library but forbidden as an ad-hoc
  agent action
- **Antigravity CLI:** ❌ via MCP — uniform (same MCP surface, per row 7d); ✅ in CLI/library but forbidden as an
  ad-hoc agent action

### 7g — Custom root-CA / native-TLS delegation

- **Feature:** Custom root-CA / native-TLS delegation (spec 0084) — opt-in setup offer writes only
  `~/.crewrig/tls-env.sh` (never the shell profile); MCP registrations, the launchd/systemd ChromaDB daemon, the
  standalone `task install-mempalace` and the opt-in Playwright MCP registration (`task setup:playwright-mcp`, spec 0245; a file under a symbolic link on its path is skipped, issue #2347)
  are routed through the shared `scripts/tls-exec.ts` wrapper so runtime network inherits the trust. The
  session-recording hook (row 8b, spec 0247 R16) **reads** `~/.crewrig/tls-env.sh` through `scripts/lib/tls-env.ts` and
  never executes or sources it: the reader accepts only the format the TypeScript offer writes
  (`scripts/lib/setup/tls-offer.ts`, formerly `tls-delegation.sh`) (comments, blank lines, `export NAME=VALUE` with a
  `printf %q` value, LF or CRLF), applies what it read to the environment of the one Git process the hook spawns, and on
  any other line ignores the whole file and writes one line on standard error naming the file and the first such line
  number; the hook's own request is plain HTTP to the daemon, so the trust never changes it. Never disables
  verification. Shared mechanism ⇒ full parity. **Windows (spec 0256 requirement 41):** the setup entries run on
  Windows, but the operating-system CA bundle candidates of the TLS step are POSIX paths, so only an explicit
  `CREWRIG_TLS_CA` selects a bundle there — an expected gap, with evidence `docs/runbooks/custom-ca-tls-trust.md:17`
  (Windows is out of scope of spec 0084).
- **Source of truth:** `scripts/tls-exec.ts` (the Node.js wrapper that replaced `scripts/lib/tls-exec.sh` and
  `tls-delegation.sh`, retired in #1344), `scripts/lib/setup/tls-detect.ts`, `scripts/lib/setup/tls-offer.ts`,
  `scripts/tls-exec.ts`, `scripts/lib/tls-env.ts`, `scripts/setup-*-interactive.ts`, `taskfiles/setup.yml`
  (`install-mempalace`, `setup:playwright-mcp`), `scripts/setup-playwright-mcp.ts`, `scripts/lib/playwright-mcp.ts`,
  `docs/runbooks/custom-ca-tls-trust.md`
- **Mode B (organization repository, spec 0319):** the `task` forms named in this row are served from an organization directory as `node crewrig machine playwright-mcp`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Mode B, custom CA (spec 0319 R10, spec 0315 R52, parity row `tls-ca`):** `CREWRIG_TLS_CA` is read by `node crewrig setup` and `update` (not by `build` or a family), as the TLS step of a checkout reads it: the offer, the bundle path written to `~/.crewrig/tls-env.sh`. The value is used only as a path and must be absolute; one that is relative, holds a control or bidirectional character or names a file that is not a readable regular file, is ignored with one warning on standard error and the file's content is never printed. The launcher's own download of the archive reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` only (accepted limit, spec 0319 open question 2). The four CLIs share this step.
- **Claude Code:** ✅ offer in `setup-claude-interactive.ts`; MCP via
  `claude mcp add … -- node <repo>/scripts/tls-exec.ts …`; Playwright via `task setup:playwright-mcp`
- **Gemini CLI:** ✅ offer in `setup-gemini-interactive.ts`; `mcpServers.*` in `~/.gemini/settings.json` routed through
  `tls-exec.ts`; Playwright via `task setup:playwright-mcp`
- **Copilot CLI:** ✅ offer in `setup-copilot-interactive.ts`; `mcpServers.*` in `~/.copilot/mcp-config.json` routed
  through `tls-exec.ts`; Playwright via `task setup:playwright-mcp`
- **Antigravity CLI:** ✅ offer in `setup-antigravity-interactive.ts`; `mcpServers.*` in
  `~/.gemini/config/mcp_config.json` routed through `tls-exec.ts`; Playwright via `task setup:playwright-mcp`

### 7h — Org-declared MCP server delivery

- **Feature:** Org-declared MCP server delivery (spec 0091) — the org-owned root manifest `mcp-servers.org.json` (a
  CLI-agnostic neutral schema keyed by name: `transport` stdio/http/sse → command/args/env or url/headers) is
  translated into each CLI's native MCP shape and folded **after** the spec-0089 operator merge, so precedence is **framework-reserved >
  org > operator-pre-existing**. R10 — an org declaration under a reserved name (`mempalace`; `sequentialthinking` is no longer reserved, #2551) is
  NOT applied (framework wins), warned. R11 — a non-reserved org name that collides with an operator entry wins,
  warned. **stdio and http/sse reach all four CLIs (grounded). The neutral `url` maps to each CLI's native remote key:
  Antigravity `serverUrl` (no transport `type`), Copilot/Claude `{type,url}`, and — repaired by spec 0180 PLAN v5 step
  4 (2026-08-25 maintainer arbitration) — Gemini `httpUrl` (http) or `url` (sse), with no `type`/`transport` key at
  all; Gemini infers the transport from WHICH key is present.** **Claude's R13 coverage is realized by the
  hermetic-equivalent — a pure `org_mcp_to_claude_argv` unit test + structural call-site assertions — the *sanctioned*
  shape, NOT a silent parity gap** (mirrors how spec 0089 made Claude its R5 reference rather than an end-to-end test;
  the imperative `claude mcp add` path is undrivable hermetically without the `claude` binary + a live
  `~/.claude.json`).
  **Two-root run (spec 0315 R21, R17):** from an organization config repository (`node crewrig setup --cli
  <name>`) the manifest is read in the organization directory through `overlayPath` (`scripts/lib/setup/org-roots.ts`),
  never the version root's placeholder, and folded into all four CLIs with the same precedence and the R10 and R11
  warnings. The degrade to a warning and an empty fold does not apply there: a manifest that is not valid JSON, whose
  root or `mcpServers` is not an object, or one of whose servers the translator or the Claude Code `claude mcp add` argv
  refuses, or that has no endpoint (R35 of spec 0315), is refused by the shared preflight of `build` and `setup` (code 1 before any write); an absent or
  whitespace-only manifest folds nothing and is named by the preflight's line. No CLI has a gap. Evidence:
  `scripts/tests/crewrig-setup-org-mcp.test.ts` (the four CLIs, Linux and `windows-latest`) and
  `scripts/tests/setup-org-mcp-two-root.test.ts`.
  **Drop and warn, endpoint refusal, tier declarations (spec 0315 R33 to R37):** a member outside the neutral
  vocabulary of the transport (`transport`, `command`, `args`, `env`, `cwd`, `timeout` for stdio; `transport`, `url`,
  `headers`, `timeout` for http and sse) is written to no CLI and is named, never valued, in one `WARNING:` line on
  standard output, once per server and per run, in the manifest and in each tier declaration. A stdio server with no
  non-empty `command`, or a remote server with no non-empty `url`, is refused: fork mode prints one `Error:` line and
  exits 1 with its siblings installed; a two-root run ends with code 1 before any write. A native remote key (`httpUrl`,
  `serverUrl`, `type` `http` or `sse`, or `url` without `transport`) is refused with its neutral replacement named. A member of the wrong type (`cwd`, `timeout`, `args`, `env`, `headers`), a
  control character in a `headers` or `env` value, and a key outside its rule (an RFC 7230 token for `headers`,
  `[A-Za-z_][A-Za-z0-9_]*` for `env`) are refused the same way, for the four CLIs alike (spec 0315 R39 to R41). The
  tier declarations `artifacts/<tier>/mcp-servers/<name>.json` are translated by the same functions and reach the four
  CLIs as the manifest does; Claude Code registers a remote one with `claude mcp add --transport`. The type `themes`
  stays verbatim. Evidence: `scripts/tests/manage-mcp-neutral.test.ts`, `scripts/tests/setup-org-mcp-shape.test.ts`,
  `scripts/tests/setup-org-mcp-shape-steps.test.ts`, `scripts/tests/setup-org-mcp-channel-parity.test.ts` (the parity of
  the two channels for the four CLIs, Linux and `windows-latest`) and `scripts/tests/crewrig-org-mcp-neutral.test.ts`.
- **Source of truth:** `mcp-servers.org.json`, `scripts/lib/org-mcp.ts`, `scripts/lib/setup/org-mcp-fold.ts`,
  `scripts/lib/setup/org-preflight.ts`,
  `scripts/lib/setup/mcp-claude-step.ts` (twins of the `common.sh` functions `read_org_mcp_manifest`,
  `org_mcp_to_native`, `apply_org_mcp_servers`, `register_org_mcp_claude`, retired in #1344),
  `scripts/setup-*-interactive.ts`, `docs/org-mcp-declaration.md`
- **Claude Code:** ✅ imperative: `register_org_mcp_claude` iterates the manifest and issues
  `claude mcp add --scope user` per entry (stdio `<name> [-e K=V]… -- cmd args`; http/sse
  `--transport <t> <name> <url> [--header …]` — grounded against `claude mcp add --help`). R11 remove-then-add is **guarded**
  — the prior entry is captured from `~/.claude.json` and restored if the re-add fails, so a partial run never drops
  the operator's server
- **Gemini CLI:** ✅ `org_mcp_to_native gemini` → native entry folded into `~/.gemini/settings.json` by
  `apply_org_mcp_servers`. stdio `{command,args,env}`; http/sse `{httpUrl|url,headers}` — no `type`/`transport` key at
  all, transport inferred from which key is present. **Re-grounded (spec 0180 PLAN v5 step 4, 2026-08-25):** gemini-cli 0.46.0's
  own schema (`bundle/docs/reference/configuration.md:2251-2287`) lists
  `command, args, env, cwd, url, httpUrl, headers, timeout, trust, description, includeTools, excludeTools` — no
  `type` key anywhere. The earlier "grounded empirically" run (`gemini mcp add --scope user -t http -H …`, temp HOME)
  actually observed `gemini mcp add`'s OWN CLI-flag echo, not the schema the extension/settings file itself accepts, and
  the shape it recorded (`{type,url}`) does not appear in that schema — it was a defect, not a second valid shape, now
  repaired
- **Copilot CLI:** ✅ same applier into `~/.copilot/mcp-config.json`. stdio `{type:"stdio",command,args,env}` (the
  shipped template convention; the CLI's own `mcp add` writes `type:"local"`, both accepted); http/sse
  `{type,url,headers}` — grounded empirically (`copilot mcp add --transport http --header …`, temp HOME)
- **Antigravity CLI:** ✅ stdio delivered into `~/.gemini/config/mcp_config.json` as `{command,args,env}`; http/sse
  delivered as the Antigravity-native `{serverUrl,headers}` shape — the neutral `url` is translated to **`serverUrl`**
  (not `url`), with no transport `type` field (one shape covers http + Streamable-HTTP/SSE). Grounded against the
  official Antigravity MCP docs (`mcp_config.json` structure: stdio `{command,args,env,cwd?}` + remote
  `{serverUrl,headers?}`), which supersede spec 0054's stale "format not publicly documented" note — closing the
  former remote-transport gap. Auth extras (`authProviderType`/`oauth`) are out of scope for this base declaration

### 8 — Hook-integration manifest

- **Feature:** Hook-integration manifest — prompt submissions distinguish human prompts (`[USER]` / `user-prompt`)
  from automated harness injections (`[HARNESS]` / `harness-injection`) via structural pattern matching (spec 0161).
  Hooks written by an organization are row 8f
- **Source of truth:** `hooks/`
- **Claude Code:** ✅ `hooks/claude-transcript-hooks.json` (`PreToolUse` for git guard; `UserPromptSubmit`,
  `PostToolUse`, `Stop`, `SessionEnd` for transcripts; setup wires both by in-repo absolute path as direct `node`
  command lines: the transcripts as `hooks/mempalace-transcript.ts claude-code` (spec 0247, row 8b), the guard as
  `hooks/worktree-git-guard.ts` — spec 0169, spec 0248, row 29). The session-recording opt-in registers these
  transcript and guard entries only, and its merge into `~/.claude/settings.json` preserves any registered usage-capture
  command unchanged (spec 0211 R2, R8); usage capture has its own opt-in (row 8c). **[GAP-content]** `Stop` stays
  registered but records nothing on this CLI: Claude Code writes the assistant's text in transcript lines of the type
  `assistant`, which the hook does not read, so the turn summary is always empty, and an empty summary makes no entry
  (spec 0247 R10, R11; spec 0152 R3)
- **Gemini CLI:** ✅ `hooks/gemini-transcript-hooks.json` (`BeforeTool` for git guard; `BeforeAgent`, `AfterTool`,
  `AfterModel`, `SessionEnd` for transcripts; setup wires both by in-repo absolute path as direct `node` command lines:
  the transcripts as `hooks/mempalace-transcript.ts gemini-cli` (spec 0247, row 8b), the guard as
  `hooks/worktree-git-guard.ts` — spec 0169, spec 0248, row 29). The session-recording opt-in registers these
  transcript and guard entries only, and its merge into `~/.gemini/settings.json` preserves any registered usage-capture
  command unchanged (spec 0211 R2, R8); usage capture has its own opt-in (row 8c)
- **Copilot CLI:** ✅ `hooks/copilot-transcript-hooks.json` — deployed as opt-in by `setup-copilot-interactive.ts`
  to: `~/.copilot/hooks/copilot-transcript-hooks.json` (user-level, all projects). Committed `settings.json` has
  `"hooks": {}` by design and is NOT mutated at workspace level. The manifest uses the documented object schema: `hooks`
  is an object keyed by **camelCase** config key (`preToolUse` for git guard, a direct `node` command line since spec
  0248 — row 29; `sessionStart`, `userPromptSubmitted`, `postToolUse`, `agentStop`, `sessionEnd` for transcripts),
  each mapping to an array of `{"type": "command", "bash"/"command": "…"}` entries; `version` is the integer `1`.
  Setup wires transcripts and guard by in-repo absolute path as direct `node` command lines, the transcripts as
  `hooks/mempalace-transcript.ts copilot-cli` (spec 0169, spec 0247, row 8b). The session-recording opt-in registers
  these transcript and guard entries only (spec 0211 R2); it writes the user-level file with a backup first and, since
  spec 0247 R23(b), **merges** into it instead of replacing it whole: operator entries and top-level keys other than
  `hooks` are kept, any registered usage-capture command is carried through unchanged (spec 0211 R8), and a kept
  `"disableAllHooks": true` is reported as leaving session recording inactive until the operator sets it to `false`.
  Usage capture has its own opt-in (row 8c). The hook payload's `hook_event_name` stays PascalCase regardless, so
  `hooks/mempalace-transcript.ts` is unaffected.
- **Antigravity CLI:** ✅ `hooks/antigravity-transcript-hooks.json` (**Stop only**) — deployed as opt-in by
  `setup-antigravity-interactive.ts` to: `~/.gemini/config/hooks.json` (the GLOBAL customization root, all projects),
  with the transcript command wired by in-repo absolute path as the direct form
  `node "<abs>/hooks/mempalace-transcript.ts" antigravity-cli Stop` on macOS and Linux and the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/mempalace-transcript.ts antigravity-cli Stop` on Windows
  (spec 0247 R20, row 8b); no copy is installed under `~/.gemini/antigravity-cli/hooks/` any more. Setup treats the
  named hook `crewrig-mempalace-transcript` per event (spec 0247 R23(c)): an event holding an operator's
  `foreign-prefix` command keeps it and loses only the framework's transcript commands. **NOT the Gemini shape**: the
  top level is a map of NAMED hooks (`{"<name>": {"<Event>": [...]}}`), and the CLI's only events are
  `PreToolUse`/`PostToolUse` (grouped, `matcher`+`hooks`) and `PreInvocation`/`PostInvocation`/`Stop` (flat). The four
  names spec 0056 shipped do not exist; spec 0116 supersedes 0056 R2/R4/R6. **`Stop` is the only event registered under
  the named transcript hook `crewrig-mempalace-transcript`, and it is the only one that fires once per turn.** The
  manifest also carries the named hook `crewrig-worktree-git-guard` (`PreToolUse` grouped `run_command`, deployed to the
  repository path, not installed, as a direct `node` command line — spec 0116 R27/R28; spec 0169; spec 0248,
  row 29), which answers `{"decision": "ask"}` on every allow outcome because `agy` reads an empty `PreToolUse`
  stdout as a denial (spec 0248, #1489); spec 0206 registers no usage-capture hook in this manifest — the only Antigravity usage channel is the
  statusline shim, wired into `statusLine.command` by `setup-antigravity-interactive.ts` (row 8c,
  `docs/usage-capture.md`). Measured on `agy` 1.0.16 (spec 0116 R26 — the exercise, not just the counts). **Exercise
  A**, one `agy --print` turn issuing three shell commands: `PreInvocation` 4×, `PostInvocation` 4×, `PreToolUse` 3×,
  `Stop` 1× — the other four have roughly per-tool-round cardinality and the CLI runs hooks synchronously, blocking
  the agent loop. **Exercise B**, two turns in ONE conversation (`agy --print`, then `agy --continue --print`): `Stop`
  2×, same `conversationId`, `executionNum` **0 on both**. B is the one that clears R23's bar — A alone cannot
  separate once-per-turn from once-per-execution-process, since it contains one turn. B also shows `executionNum` does
  NOT accumulate, so `conversationId`+`executionNum` is not a unique key and per-turn idempotence is not buildable from
  the payload at all (spec 0116; the parent spec mislabelled `PreInvocation` as a start-of-turn event, on the
  strength of a single-prompt probe in which one invocation equals one turn). **[GAP-content]** Antigravity entries are
  turn markers only — `[AGENT] Session turn completed (<terminationReason>)` — where Claude and Copilot persist the
  prompt text, and Gemini the prompt and response text: no Antigravity hook payload carries either, so the content is unavailable
  rather than dropped (`specs/0116` → *Out of scope*). Evidence: the CLI's own
  `~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md`, confirmed by live `agy` 1.0.16 probes
  (spec 0116 / issue #724)

### 8b — Transcript hook runtime, write path and wiring

- **Feature:** Transcript hook runtime, write path and wiring (spec 0164; TypeScript since spec 0247) —
  `hooks/mempalace-transcript.ts` sends one JSON-RPC 2.0 `mempalace_add_drawer` request over plain HTTP to the shared
  MCP HTTP daemon with Node.js's standard library: **no `jq`, no `curl`, no Python**, and no third-party package. The
  content and the bearer token stay off every process argument list, and the only process the hook spawns is Git. The
  outcome lines are spec 0074's, on standard error: `persisted <entry type> to transcripts/<room>` unless
  `MEMPALACE_TRANSCRIPT_QUIET=1`; `ADD_FAILED` (rc=3) or `DAEMON_UNREACHABLE: <host>:<port> — <reason>` (rc=4), then
  `FAILED to persist`. The request is bounded at 5 seconds, and a non-2xx or non-JSON response now counts as a failure
  (spec 0247 R30 lists every deviation from the shell hook). The hook exits `0` on every path but a missing dependency
  (status `1`, unreachable while it imports only the standard library) and, in Antigravity mode, writes exactly `{}` and
  a line feed on standard output. **Wiring (spec 0247 R20–R22):** a direct `node` command line naming the CLI,
  `node "<abs>/hooks/mempalace-transcript.ts" <cli-id>` (`antigravity-cli Stop` for Antigravity CLI), built by
  `scripts/lib/hook-command.ts` through `scripts/hook-wiring.ts transcript render`. It is wired by **in-repo absolute
  path** with no environment prefix, the treatment of row 8c; no copy is installed under a CLI's home any more. A copy
  an earlier setup installed there is left on disk, and setup reports its path as no longer used. **Enablement (R4,
  decision Q1):** a command naming a CLI identifier is itself the consent and records unless
  `MEMPALACE_TRANSCRIPT_ENABLED` is set to a non-empty value other than `1`, which stays a kill-switch. The legacy forms
  (no argument, or a bare event name) still record only when it equals `1`. **Setup rewrites on every run (R23–R26)**,
  before the session-recording question and whatever its answer, through `transcript_rewrite_installed`. Commands are
  recognised by content and fall in one class, decided by `sr_is_transcript` (Bash) and
  `scripts/lib/transcript-recognition.ts`, checked against one corpus
  (`scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`). Commands whose consent is established are
  rewritten to the direct form of the checkout running setup: `direct`, `legacy-enabled` (the
  `MEMPALACE_TRANSCRIPT_ENABLED=1` prefix earlier setups wrote) and, on Claude Code only, `legacy-unmarked` when
  `env.MEMPALACE_TRANSCRIPT_ENABLED` is `"1"` in the same file. Any other `legacy-unmarked` command is left and reported
  as disabled and not upgraded. A `foreign-prefix` command, one carrying an operator's own assignment, is kept
  byte-identical and reported. Enabling then removes the framework's transcript commands and adds the manifest's on each
  event left without one, so no event ends with two. Writes are backup-first and 0600, and a second run writes nothing. **Needs
  Node.js 24 or later when it fires.** Setup on a Node.js below 24 prints the floor guard's diagnostic, writes no direct
  form and leaves every installed command as it is. **Retired shim:** the forwarding shim
  `hooks/mempalace-transcript.sh` was removed in #1344; the setup rewrite still migrates a command wired to it. Without
  `node` it prints `mempalace-transcript: node required`; below Node.js 24 it prints the floor guard's diagnostic.
  Either way it exits `0`, writing `{}` for the Antigravity argument shapes. A directly wired `.ts` is not a shim: with
  Node.js downgraded after setup it fails with Node.js's own status (*Parity gaps*). Recording depends on the checkout
  staying at its path; re-running setup from a durable checkout repairs it, and setup warns when that checkout is a
  linked worktree (`warn_if_linked_worktree`, `docs/usage-capture.md` → *Checkout-location dependency*). CI:
  `mempalace-transcript`, `mempalace-transcript-node-24-0` and `windows-mempalace-transcript` (a step of `windows-services`)
  (`ci/capabilities/`).
- **Source of truth:** `hooks/mempalace-transcript.ts`, `scripts/lib/mempalace-transcript/`, `scripts/lib/tls-env.ts`,
  `scripts/lib/transcript-recognition.ts`, `scripts/lib/hook-transcript-cli.ts`,
  `scripts/lib/hook-transcript-manifest.ts`, `scripts/lib/transcript-hook-rewrite.ts`,
  `scripts/lib/hook-antigravity-transcript.ts`, `scripts/lib/hook-command.ts`, `scripts/hook-wiring.ts`,
  `scripts/setup-*-interactive.ts`, `hooks/*-transcript-hooks.json`
- **Claude Code:** ✅ `node "<abs>/hooks/mempalace-transcript.ts" claude-code` on every OS (Git Bash on Windows, row 37),
  in `~/.claude/settings.json`. The disclosure before enabling names the checkout path.
- **Gemini CLI:** ✅ `node "<abs>/hooks/mempalace-transcript.ts" gemini-cli` on macOS and Linux; on Windows the same
  text with the absolute path spelled out and no `NAME=value` prefix, because PowerShell 5.1 expands no
  project-directory token and rejects the prefix (row 37c).
- **Copilot CLI:** ✅ `node "<abs>/hooks/mempalace-transcript.ts" copilot-cli`, same forms as Gemini CLI, under the
  `command` key on Windows; merged into `~/.copilot/hooks/copilot-transcript-hooks.json`, no longer replacing it (row 8).
- **Antigravity CLI:** ✅ `node "<abs>/hooks/mempalace-transcript.ts" antigravity-cli Stop` on macOS and Linux; on
  Windows the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/mempalace-transcript.ts antigravity-cli Stop`, path
  unquoted (rows 37b, 37f). **[GAP]** a Windows checkout path holding whitespace or one of `& | < > ^ % ( )` is refused
  (*Parity gaps*).

### 8c — Usage-capture command wiring and Antigravity statusline channel

- **Feature:** Usage-capture command wiring and Antigravity statusline channel (spec 0206) — the capture hook and
  Antigravity statusline shim (`hooks/usage-capture.ts`, `hooks/antigravity-statusline-shim.ts`, spec 0243) are wired as
  direct `node` command lines by **in-repo absolute path**, never copied to CLI homes (same treatment as the worktree
  git guard, spec 0169). The absolute path is resolved by `scripts/hook-wiring.ts`, which each installer calls through
  `node`, and substituted for the token the fragment carries. The `.sh` files of the same names remain as forwarding
  shims, except `hooks/antigravity-statusline-shim.sh`, deleted by spec 0266, so an installation still wired to a
  surviving `.sh` path keeps capturing until setup rewrites it. This approach avoids stale module-tree copies across CLI
  homes with no re-sync mechanism on `git pull`. The installed-path dependency is disclosed at install time and
  documented in `docs/usage-capture.md`; recovery is re-running the installer (a `keep` re-run from a durable checkout
  re-points a vanished path) or using `scripts/usage-backfill.tsh` (row 11b) to re-derive from source history when the
  live path breaks. **Usage-capture opt-in (spec 0211):** on all four CLIs usage capture is an opt-in of its own,
  independent from the MemPalace session-recording opt-in and not gated on MemPalace. On Claude Code, Gemini CLI and
  Copilot CLI the question is asked after the session-recording block, whatever that block's answer (declined, canceled
  at confirmation, or Esc — which now reads as a decline instead of aborting setup). With no capture command
  registered it is `no`/`yes`, default `no` (an empty or canceled answer writes nothing and prints how to enable capture
  later). With one registered — a command recognised by its whole shape (a script path ending in
  `/hooks/usage-capture.sh` (the retired shim, still recognised) or `/hooks/usage-capture.ts`, quoted or not and
  wherever it points, followed by exactly `<cli-id> <Event>` with `<cli-id>` one of `claude-code`, `gemini-cli`,
  `copilot-cli`), which covers every form the former coupled deployment wrote, the unquoted Gemini one included, and
  never an operator hook that runs a same-named script with other arguments — it is `keep`/`remove`, default `keep`:
  `keep` leaves one capture command per event (preferring one whose path resolves), rewrites each legacy `.sh` command
  to the direct form — only where a `hooks/usage-capture.ts` sits next to the registered `.sh`, otherwise it leaves
  the command and says why — re-points only a path that no longer resolves and says so, and leaves a path it cannot
  judge (relative, `$…`, `~…`) as it is; a second run writes nothing; `remove` backs the file up and deletes every
  capture command, pruning only the matcher groups and event keys that deletion emptied. Every read and write of a
  capture entry lives in `scripts/lib/setup/usage-capture.ts` (the library `scripts/lib/usage-capture-optin.sh` was a
  forwarding function shim to it, retired in #1344) and `scripts/hook-wiring.ts`; setup never writes the direct form
  when `node` reports a major version below 24 (floor guard, spec 0240 R1); each write is backup-first and 0600, backups
  are 0600 too (`backup_file` also narrows the earlier `.bak.*` copies the user owns), and each write preserves every
  other entry and non-hook key. The command line is built by one module, `scripts/lib/hook-command.ts`:
  `node "<abs>" <args>` on macOS and Linux and, on Windows, for Claude Code (Git Bash) and Gemini CLI and Copilot CLI
  (Windows PowerShell 5.1, absolute path spelled out, never a `$…` token); on Windows,
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>`, path unquoted, for both Antigravity CLI `cmd.exe`
  surfaces (rows 37b, 37e and 37f); a checkout path holding `"`, `$`, a backtick, a backslash, a carriage return or a
  newline is refused, and for `cmd.exe` whitespace and `& | < > ^ % ( )` too. That prefix is the **guarded form** of #1392:
  `cmd.exe` looks a bare `node` up in the working directory before `PATH`, so a `node.cmd`, `node.bat` or `node.exe`
  planted there would run instead of Node.js (CWE-427), and the variable makes `cmd.exe` skip that step. The module
  produces it only when the surface's row and the constant's entry record a holding guarded-form measurement (spec 0243
  R32(e)); otherwise it refuses the status line, and no row writes the hooks surface on Windows; setup recognises only
  the exact prefix as the framework's (R34), upgrades a framework status line in the bare `node` form to it, and does
  not cover a `PATH` that names the current directory (R36). See *Parity gaps* → Windows checkout paths. The hooks
  exit zero with both streams empty on every failure, except status 1 with one diagnostic line on a missing dependency
  (spec 0243 R12); the per-CLI exit statuses were probed on macOS on 2026-10-01, and status 1 blocks no wired event
  (`docs/usage-capture.md` → *Exit status and blocking*); where the diagnostic is visible differs per CLI, and that
  difference is an accepted gap while spec 0243 R11 holds (same section, and *Parity gaps* → R12 missing-dependency
  diagnostic visibility). The entries come from the per-CLI capture fragments
  `hooks/{claude,gemini,copilot}-usage-capture-hooks.json`; the transcript manifests no longer carry them.
- **Source of truth:** `hooks/usage-capture.ts`, `hooks/antigravity-statusline-shim.ts`,
  `hooks/claude-usage-capture-hooks.json`, `hooks/gemini-usage-capture-hooks.json`,
  `hooks/copilot-usage-capture-hooks.json`, `scripts/hook-wiring.ts`, `scripts/lib/hook-command.ts`,
  `scripts/lib/setup/usage-capture.ts`, `scripts/setup-*-interactive.ts`
- **Claude Code:** ✅ Claude Code: capture command on `Stop`, `SessionEnd` events, registered in
  `~/.claude/settings.json` by the usage-capture question of `setup-claude-interactive.ts` (default `no`;
  `keep`/`remove`, default `keep`, when already registered; removal via `remove`) at the in-repo absolute path of
  `hooks/usage-capture.ts` (`node "<abs>/hooks/usage-capture.ts" claude-code <Event>`) — specs 0211 and 0243. No copy
  to `~/.claude/hooks/`.
- **Gemini CLI:** ✅ Gemini CLI: capture command on `AfterModel` event, registered in `~/.gemini/settings.json` by the
  usage-capture question of `setup-gemini-interactive.ts` (default `no`; `keep`/`remove`, default `keep`, when already
  registered; removal via `remove`) at the in-repo absolute path of `hooks/usage-capture.ts`, spelled out on Windows
  because Gemini CLI does not expand `${GEMINI_PROJECT_DIR}` there (row 37c) — specs 0211 and 0243. No copy to
  `~/.gemini/hooks/`. The setup merges `settings.json` in place (spec 0214), so every hook entry survives a re-run
  whatever the answers: registered capture entries are retained by the merge itself, with no separate carry-over (spec
  0211 R13 holds through spec 0214 R3 and R16), and a re-run that declines or cancels session recording leaves the
  transcript hooks and the worktree git guard an earlier run registered in place, as Claude Code and Copilot CLI do.
  Trigger choice (spec 0206 R14) rests on two #1169 probes: probe 1 — `AfterModel` fires 5× per prompt (streaming);
  probe 7 — full re-parse of the largest measured source (a Claude Code session, not a Gemini one) ~142–168 ms.
  Unmeasured PLAN v3 estimates: ~40–60 ms Node start-up, and a stamp fast path keeping 4 of 5 firings from spawning
  Node — the latter described the shell wrapper; since spec 0243 every firing starts Node.js and the guard spares only
  the module-graph load (budgets of spec 0243 R15 apply). No Gemini-specific re-parse timing was taken; `AfterAgent`
  stays unregistered until a measurement shows `AfterModel` insufficient (`docs/usage-capture.md` → *Gemini CLI
  trigger measurement*).
- **Copilot CLI:** ✅ Copilot CLI: capture command on `agentStop`, `sessionEnd` events, registered by the usage-capture
  question of `setup-copilot-interactive.ts` (default `no`; `keep`/`remove`, default `keep`, when already registered;
  removal via `remove`) at the in-repo absolute path of `hooks/usage-capture.ts`, under the `command` key (never `bash`,
  row 37) and spelled out on Windows (row 37c) — specs 0211 and 0243. It is written into
  `~/.copilot/hooks/copilot-transcript-hooks.json`, the user-level file session recording also uses; each opt-in leaves
  the other's entries in place. No copy to `~/.copilot/hooks/`.
- **Antigravity CLI:** ✅ Antigravity CLI (**[GAP]** granularity — `session-cumulative` only, see *Parity gaps*):
  statusline channel installed into `statusLine.command` of `~/.gemini/antigravity-cli/settings.json` only when that
  value is empty (R20); prior value recorded in `~/.crewrig/usage/state/antigravity-statusline.json` for restoration on
  removal (R21) — spec 0206 PLAN v3 step 13. Shim (`hooks/antigravity-statusline-shim.ts`) wired to in-repo absolute
  path as `node "<abs>"` on macOS and Linux, not copied; a legacy `.sh` command is rewritten on the next setup run in
  three ordered writes (marker, settings, marker) so a crash leaves a state setup still recognises as the framework's
  (spec 0243 R19). On Windows the shim is wired in the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/antigravity-statusline-shim.ts`, path unquoted (rows 37e
  and 37f, spec 0243); a framework status line still in the bare `node` form is rewritten to it on the next
  setup run, and a non-empty prior command then runs with the current-directory lookup disabled (R35).

### 8d — Attribution declaration and ledger command surface

- **Feature:** Attribution declaration and ledger command surface (spec 0208) — the four commands for declaring task
  attribution, listing the attribution ledger, and querying rollups (`scripts/usage-task.ts`,
  `scripts/usage-attribute.ts`, `scripts/usage-query.ts --rollup`) are **repository-level** and **identical on all four
  CLIs** — invoked through `task` or `node` with no per-CLI wiring or integration point; the nine
  `scripts/usage-<name>.sh` forwarding shims of spec 0253 were removed in #1344, including `usage-mirror.sh`. Windows
  evidence: the `windows-usage-wrappers` step of the `windows-services` job (`.github/workflows/_ci-windows.yml`) runs the nine entries from pwsh, offline,
  with no Python and no `bash`, and records each command's wall time without gating on it (spec 0253 R24, R27). The
  usage mirror's detached spawn runs `process.execPath` on `scripts/lib/usage-store/mirror.js --from-write` (spec 0253
  as amended for the target by spec 0319 R12) with no `bash`, proved on Linux and `windows-latest`
  by `scripts/tests/usage-mirror-spawn.test.ts` (spec 0253, #1515; see *Parity gaps* → usage mirror on
  Windows, closed). Attribution is resolved once, at capture time (spec 0208 R1), from one of
  four ordered declaration channels (explicit human declaration, `CREWRIG_TASK` environment variable, worktree/branch
  derivation, session-start protocol). The attribution sidecar (`.attr.json`) and ledger (spec 0208 R13) are
  storage-contract artifacts (spec 0207), not capture-step features; a record's attribution resolves at hand-over to
  storage, never before or after.
- **Source of truth:** `scripts/usage-task.ts`, `scripts/usage-attribute.ts`, `scripts/lib/usage-wrapper.ts`,
  `scripts/lib/usage-store/{declaration,ledger,query,attribution}.js`, `docs/usage-attribution.md`
- **Mode B (organization repository, spec 0319):** the `task usage:*` and `node scripts/usage-*.ts` forms named in this row are served from an organization directory as `node crewrig usage <subcommand>` (for example `node crewrig usage task set --channel protocol`), run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ All CLIs share the same TypeScript entries and Node module tree; no CLI-specific registration,
  environment substitution, or hook wiring
- **Gemini CLI:** ✅ same
- **Copilot CLI:** ✅ same
- **Antigravity CLI:** ✅ same

### 8e — MemPalace session-start registration check

- **Feature:** MemPalace session-start registration check (spec 0246) — at session start, reads the expected
  endpoint from the installed launcher (`MCP_HOST`/`MCP_PORT` in the installed launcher
  `~/.crewrig/mcp-daemon-launcher.sh`, never the session's environment), sends one unauthenticated loopback request to
  its `/mcp` (1 s bound), classifies the CLI's user-level `mempalace` registration (`ok`, `absent`, `stdio`,
  `wrong-endpoint`, `unrecognised`), and emits at most one warning of at most 600 bytes on every channel the CLI offers
  on that event (R5, R7). Silent when the registration is correct, when no daemon is installed, on a platform with no
  supported supervisor, and when the daemon is down while the CLI is on its stdio fallback (R6). Always exits 0 within 2
  s and uses no blocking or denying output (R9); spawns no child process and never sends the bearer token (R10). The
  hook runs the installed copy under `~/.crewrig/hooks/session-check/`, so it survives a moved checkout. Its entry is
  identified by content (a command ending in `/session-check/mempalace-session-check.ts <cli>`), registered by every
  setup run (row 10), and carried by no committed `hooks/*-transcript-hooks.json` or `hooks/*-usage-capture-hooks.json`
  manifest (R11). Warnings, repairs and manual removal:
  [`docs/runbooks/mempalace-mcp-server.md`](runbooks/mempalace-mcp-server.md) → *Session-start registration
  warnings*. Channel and timeout evidence for Claude, Gemini and Copilot: live probes recorded on [issue #1410](https://github.com/crewrig/crewrig/issues/1410#issuecomment-5950885519)
  (Claude Code 2.1.287, Gemini CLI 0.28.2, Copilot CLI 1.0.90).
- **Source of truth:** `scripts/mempalace-session-check.ts`, `scripts/lib/mempalace-registration.ts`
  (`SESSION_CHECK_CHANNELS`), `scripts/lib/session-check-throttle.ts` (`ANTIGRAVITY_SESSION_CHECK`),
  `scripts/session-check-hooks.ts`, `scripts/lib/session-check-config.ts`, `scripts/setup-*-interactive.ts`
- **Claude Code:** ✅ Event `SessionStart` (matcher `""`), in `~/.claude/settings.json` → `hooks.SessionStart`. **Model:**
  `hookSpecificOutput.additionalContext` — verified live (the model quoted the probe marker from the SessionStart
  system reminder; `systemMessage` did not reach it). **User:** `systemMessage` — documented; the live UI check is
  pending on the owner (headless, the marker appears only in the raw `hook_response`). **Timeout:** `timeout: 5`, in
  seconds — verified live (a 3 s probe under `timeout: 1` was cancelled before its post-sleep line).
- **Gemini CLI:** ✅ Event `SessionStart`, in `~/.gemini/settings.json` → `hooks.SessionStart`, as the named handler
  `crewrig-mempalace-session-check`. This is the same file that holds the `mempalace` registration, so losing it loses
  both; R13 is the backstop (runbook). **User:** `systemMessage` — verified live (`Hook system message: <marker>` on
  the terminal). **Model:** `hookSpecificOutput.additionalContext` — **documented, no live probe ran** (spec 0246
  R7). Evidence: the hooks reference shipped in Gemini CLI 0.28.2
  (`@google/gemini-cli-core/dist/docs/hooks/reference.md` → *SessionStart*, also
  [online](https://geminicli.com/docs/hooks/reference/)): "`hookSpecificOutput.additionalContext`: (`string`) — **Interactive**:
  Injected as the first turn in history. **Non-interactive**: Prepended to the user's prompt." The probe account cannot
  reach a model (`IneligibleTierError … UNSUPPORTED_CLIENT`); live confirmation is tracked in
  [#1472](https://github.com/crewrig/crewrig/issues/1472), see *Parity gaps*. **Timeout:** `timeout: 5000`, in
  milliseconds — verified live (`Hook timed out after 1000ms` under `1000`).
- **Copilot CLI:** ✅ Event `sessionStart`, in the dedicated file
  `~/.copilot/hooks/crewrig-mempalace-session-check.json` (`version: 1`), because the session-recording writer replaces
  `copilot-transcript-hooks.json` whole. Loading of every `*.json` in the hooks directory verified live at both the
  repository and the user level. **Model:** top-level `additionalContext` — verified live (`systemMessage` and
  `hookSpecificOutput.additionalContext` did not reach the model). **User:** ❌ none — **[GAP]**, see *Parity gaps*. **Timeout:**
  `timeoutSec: 5`, in seconds — verified live.
- **Antigravity CLI:** ✅ Event `PreInvocation`, under the named hook `crewrig-mempalace-session-check` in
  `~/.gemini/config/hooks.json`, written directly by the setup writer, not through the transcript deploy path (spec 0116
  R3 scopes its `PreInvocation` prohibition to `crewrig-mempalace-transcript`). **Model:**
  `injectSteps[].ephemeralMessage` ("transient system message"); output
  `{"injectSteps":[{"ephemeralMessage":"<warning>"}]}`. **User:** ❓ unconfirmed — **[GAP-confirmation]**, pending
  [#1472](https://github.com/crewrig/crewrig/issues/1472): none emitted; the compiled schema of `agy` 1.2.14 holds
  `system_message` and `error_message.user_message` step types that might reach the user, and an undocumented
  `SessionStart` hook (`CallSessionStartHook`) that the check does not use. See *Parity gaps*. **Timeout:**
  `timeout: 5`, in seconds. **Throttle key:** `conversationId` ("Every hook payload sent to `stdin` includes these
  common system metadata fields", `conversationId` first among them): configuration is read and the daemon probed at
  most once per conversation, and a payload without a usable `conversationId` falls back to once per 30-minute window
  per user; state in `~/.crewrig/state/session-check/antigravity.json` (0600, bounded). **Suppressed-path cost (R8
  bound: 150 ms, so the hook is registered):** p95 **84.6 ms** with the `conversationId` key (p50 81.7 ms, max 85.4 ms),
  and p95 85.6 ms under the 30-minute window with no identifier (p50 81.9 ms). Method: 25 consecutive
  `/bin/sh -c '<registered command>'` runs after one warm-up, each with a `PreInvocation`-shaped payload on stdin and a
  warm throttle state, wall clock from spawn to exit; Apple M1 Pro (MacBookPro18,1), Darwin 25.6.0, Node v24.13.1, with
  `agy` 1.2.14 installed (the measurement runs the registered command directly, not through `agy`). **Evidence:
  documentation only** — the hooks documentation embedded in `agy` 1.2.14 (*Input/Output Contract* → *Common Input
  Fields*, *`PreInvocation` Contract*, and the `timeout` field "Execution timeout in seconds"), accepted as evidence
  under spec 0246 R7 and R8 because no account was available; **no live probe ran**. Live confirmation is
  tracked in [#1472](https://github.com/crewrig/crewrig/issues/1472); see *Parity gaps*.

### 8f — Organization hooks

- **Feature:** Organization hooks (spec 0324) — hooks that an organization writes once, under
  `artifacts/org/hooks/<name>/` or `artifacts/community/hooks/<name>/` of its config repository, in the format of
  [`artifacts/FORMAT.md`](../artifacts/FORMAT.md) → *Hooks*. `node crewrig build` checks and previews them;
  `node crewrig setup` asks for consent (`overlay.hooks`, spec 0256), copies each hook under
  `~/.crewrig/org-hooks/<key>/<cli>/<name>/` and writes one entry per hook in the CLI's own hook file. Every entry runs
  `hooks/org-hook-runner.cjs` of the installed version with the CLI, the neutral event, the copy, its SHA-256 digest and
  `on-error`. The runner builds the neutral input, applies `tools`, checks the digest, runs the script and renders the
  verdict in the CLI's form. **This row is the source of truth of the event mapping** (spec 0324 R4), which
  `scripts/lib/org-hooks/verdict.ts` holds as code. **Class `shell`:** the native tools that run a command the model
  gives, listed per CLI below; every other tool is `other`. **Timeout:** the entry's own timeout is the hook's `timeout`
  plus 15 s, so that the CLI does not stop the runner before the runner has stopped the script and answered.
  **Coexistence:** setup changes only the entries that run the runner (the named hooks `crewrig-org-<name>` on
  Antigravity CLI); operator entries and framework entries (rows 8, 8c, 8e, 29) stay as they are, and organization
  entries come after them. **Needs Node.js 24 or later when it fires**, as row 29 does. Below that floor, a Node.js that
  can still start the runner gets one diagnostic line and the `on-error` answer. Live sessions:
  [`docs/runbooks/org-hook-runner-probe.md`](runbooks/org-hook-runner-probe.md)
- **Source of truth:** `scripts/lib/org-hooks/`, `hooks/org-hook-runner.cjs`, `scripts/lib/setup/org-hook-entries.ts`,
  `scripts/lib/setup/steps-org-hooks.ts`
- **Claude Code:** ✅ `pre-tool` → `PreToolUse`, `session-end` → `SessionEnd`, in `~/.claude/settings.json`. **Class
  `shell`:** `Bash`, `PowerShell`, and `Monitor` when it carries a command. **Allow:** empty output. **Deny:** a
  `hookSpecificOutput` object with `permissionDecision` `deny`, exit `0`. **Timeout:** `timeout`, in seconds.
  **Evidence:** both events measured live on Claude Code 2.1.357, macOS, 2026-12-23 (runbook → *Results*)
- **Gemini CLI:** ✅ `pre-tool` → `BeforeTool`, `session-end` → `SessionEnd`, in `~/.gemini/settings.json`. **Class
  `shell`:** `run_shell_command`. **Allow:** empty output. **Deny:** a `decision` `deny` object with `reason`, exit
  `0`. **Timeout:** `timeout`, in milliseconds. **Evidence: documentation only**
  ([hooks reference](https://geminicli.com/docs/hooks/reference/), read 2026-12-23), **[GAP-confirmation]**: Gemini CLI
  was not available to measure on that date; see *Parity gaps*
- **Copilot CLI:** ⚠️ `session-end` → `sessionEnd`, in `~/.copilot/hooks/crewrig-org-hooks.json`, a file of its own
  because Copilot CLI loads every `*.json` of that directory (row 8e). Documented, not measured. **`pre-tool`:
  [GAP]**, not wired: not measured, because Copilot CLI was not available on 2026-12-23 (spec 0324 R11, OQ3); see
  *Parity gaps*. The runner already holds the answer it would give (a `permissionDecision` `deny` object, exit `0`)
  and the class `shell` known so far (`bash`, `powershell`), because the measurement needs them. **Timeout:**
  `timeoutSec`, in seconds. A `"disableAllHooks": true` found by setup is reported and left as it is
- **Antigravity CLI:** ⚠️ `pre-tool` → `PreToolUse`, grouped under the matcher `*`, as the named hook
  `crewrig-org-<name>` in `~/.gemini/config/hooks.json`. **Class `shell`:** `run_command`, and `manage_task` unless its
  `Action` is `list`, `status` or `kill` (`send_input` types into a running shell). **Allow:** `{"decision": "ask"}`,
  because `agy` reads an empty output as a denial (row 29). **Deny:** a `decision` `deny` object with `reason`, exit
  `0`. **Timeout:** `timeout`, in seconds. **Evidence:** `pre-tool` measured live on `agy` 1.6.3, macOS, in print
  mode, 2026-12-23 (runbook → *Results*). The hook starts in the directory of `hooks.json`; the runner takes the working
  directory from the payload. **`session-end`: [GAP]**, not wired: `Stop`, the only candidate, fires once per turn, not
  once per session (row 8; spec 0324 R4, OQ1); see *Parity gaps*

### 9 — Project-dir env var consumed by hooks

- **Source of truth:** `hooks/*-transcript-hooks.json`, `hooks/usage-capture.ts`
- **Claude Code:** ✅ `$CLAUDE_PROJECT_DIR` — the usage-capture command line carries no token (setup writes the
  absolute path, spec 0243) and reads its own `cwd` from the hook payload (spec 0206)
- **Gemini CLI:** ✅ `${GEMINI_PROJECT_DIR}` — the usage-capture command line carries no token (setup writes the
  absolute path, spelled out on Windows — spec 0243, row 37c) and captures from the payload's own `cwd` (spec 0206)
- **Copilot CLI:** ✅ `$COPILOT_PROJECT_DIR` — **exported into the hook environment on Windows** (Copilot CLI 1.0.89,
  set to the session cwd, alongside `CLAUDE_PROJECT_DIR`; measured by spec 0237, row 37c; the name ships in Copilot's
  own `prebuilds/win32-x64/runtime.node`). This supersedes the earlier **[GAP]**, which macOS/Linux have not
  re-measured. Hooks keep reading the workspace path from stdin JSON with a `$PWD` fallback, so they work either way.
  The usage-capture command line no longer depends on it: setup writes the absolute path of `hooks/usage-capture.ts`
  (spec 0243), and the hook reads its own `cwd` from the payload.
- **Antigravity CLI:** ❌ No `$ANTIGRAVITY_PROJECT_DIR` — **[GAP]**. Hooks read project path from stdin payload's
  `workspacePaths[0]` per spec 0116, fall back to git root then `$PWD`. Usage-capture reads `workspace.project_dir` from
  the statusline payload (spec 0206, row 8c). Statusline shim is wired by in-repo absolute path
  (`node "<abs>/hooks/antigravity-statusline-shim.ts"`).

### 10 — Interactive setup script

- **Feature:** Interactive setup script — since spec 0256 (ticket #1335) the real implementation is the TypeScript
  entries `scripts/setup-<cli>-interactive.ts` (row 10b). Parity covers all four CLIs and macOS, Linux and Windows
  (`windows-setup-entries` CI step of the `windows-build` job); the deviations are (a)-(u) of spec 0256 requirement 44 (as amended)
- **Source of truth:** `scripts/` **Spec 0113:** each script makes the shared MemPalace MCP HTTP daemon the
  default outcome of setup (`ensure_mempalace_http`, no opt-in prompt): it probes the daemon with an authenticated
  accept probe (never `/healthz`), installs and starts it when it is not serving, and registers the HTTP entry —
  falling back to the stdio arrangement only on a reported failure, naming the repair (`task mempalace:status` /
  `task mempalace:switch-http`, then re-run setup). **Issue #1243:** all four call sites ran under `set -e` with a bare
  `ensure_mempalace_http "$REPO_DIR" <cli>` immediately followed by `_mempalace_rc=$?` on the next line — a `1`/`2`
  return aborted the script at the call itself, before the rc was ever captured, so the fallback warning described above
  (and every later setup step: team, expertise, level, profile, overlays, session recording, usage capture) was silently
  skipped. Fixed by folding the call into a two-command OR-list (`_mempalace_rc=0` then
  `ensure_mempalace_http … || _mempalace_rc=$?`), symmetric across all four scripts and regression-covered by
  `scripts/tests/setup-retarget-rc-guard.test.ts`. Wiring all four is mandatory, not tidiness: `mempalace` is in
  `MCP_RESERVED_NAMES`, so `merge_preexisting_mcp_servers` deliberately does not preserve an operator entry under that
  name and the framework write that replaces it is stdio-shaped — a setup run on an unwired CLI would silently revert
  the entry to stdio. A single-CLI run switches that CLI only and reports which others it leaves behind; the
  machine-wide all-or-nothing obligation belongs to `task mempalace:switch-http`. See
  [`docs/runbooks/mempalace-mcp-server.md`](runbooks/mempalace-mcp-server.md) for the conversion command, daily
  operations, and the token-replacement procedure (spec 0136). **Spec 0246 R11 (as amended):** every run also registers
  the MemPalace session-start check (row 8e) in that CLI's user-level hook file, without asking, after the
  session-recording and usage-capture steps and whatever their answers or the MemPalace step's outcome
  (`node scripts/session-check-hooks.ts register <cli>`). The write is idempotent, backup-first and `0600`, identifies
  the entry by content, and preserves every other hook entry and non-hook key. Two exceptions make `register` act as
  `unregister`, removing any entry an earlier run left: a platform other than macOS and Linux (spec 0246 R11 *Platform*
  — on Windows the CLIs run hook commands under PowerShell 5.1 or `cmd.exe`, row 37), and Antigravity CLI while
  `ANTIGRAVITY_SESSION_CHECK.registered` is false (R8 fallback). A registration that cannot run (no `node`, or one below
  the floor) prints `Session check registration FAILED — setup continues.` and does not stop setup. There is no
  setup-level opt-out; manual removal is in the runbook, and the next run restores the entry.
- **Two-root setup from an organization directory (spec 0315 R18, R19):** the overlay tiers a run offers are
  the organization's `community` and `org`, compiled from its directory (the version root's `dist/community` is never
  read). Each is asked through `overlay.<tier>` when it holds a compiled component or an authored one, so a tier of
  policies alone is offered too. A tier that compiled no skill or agent for the CLI prints
  `Tier '<tier>' compiled no skill or agent for this CLI.`, naming no build command, and the authored types of an
  accepted tier go to the destinations of row 12, with the gap lines listed there, on all four CLIs.
- **Mode B (organization repository, spec 0319):** the `task mempalace:*` operations named in this row are served from an organization directory as `node crewrig mempalace <doctor|status|switch-http|rotate-token|repair|stop|uninstall-daemon>`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ `scripts/setup-claude-interactive.ts` (offers MemPalace auto-install via pipx; MemPalace itself
  now defaults to the shared HTTP daemon — see the spec 0113 clause; installs built artifacts from `dist/<tier>/` to
  `~/.claude/skills`+`agents` — `library` automatically, `community`/`org` per opt-in prompt — ADR-0011, spec 0019;
  the `library` tier's `dist/library/.claude` staging output is now auto-built on the fly via
  `node scripts/build-components.ts --target claude` if missing, before the install step — spec 0107, issue #618)
- **Gemini CLI:** ✅ `scripts/setup-gemini-interactive.ts` (same HTTP-by-default MemPalace registration; installs from
  `dist/<tier>/` to `~/.gemini/skills`+`agents` — `library` auto, `community`/`org` opt-in; `dist/library/.gemini` is
  auto-built via `node scripts/build-components.ts --target gemini` if missing, before the install step — spec 0107,
  issue #618)
- **Copilot CLI:** ✅ `scripts/setup-copilot-interactive.ts` (same HTTP-by-default MemPalace registration; installs
  skills from `dist/<tier>/.github/skills/` to `~/.copilot/skills` and agents from `dist/<tier>/.github/agents/` to
  `~/.copilot/agents/<name>.md` (the user-level layout verified by probe B, row 32; spec 0258 R42) — `library` auto,
  `community`/`org` opt-in, and a tier that ships only agents installs too; `dist/library/.github/skills` is auto-built
  via `node scripts/build-components.ts --target copilot` if missing, before the install step — spec 0107, issue #618.
  The summary prints the MemPalace manual-registration route after a "no" answer, as for the other CLIs. In two-root
  mode the statusline step prints `No statusline to wire for Copilot CLI (only Antigravity CLI has one).`; Claude Code
  and Gemini CLI print the same line with their own label)
- **Antigravity CLI:** ✅ `scripts/setup-antigravity-interactive.ts` (same HTTP-by-default MemPalace registration;
  installs from `dist/<tier>/.agents/` to `~/.gemini/config/skills`+`agents` — the machine-local customization root
  the vendor documents — `library` auto, `community`/`org` opt-in. **Spec 0123 moved both kinds here from
  `~/.gemini/antigravity-cli/`**, where the assistant never looked: R12 evidence is asymmetric and both halves are
  recorded. **Skills — documented AND observed**: the vendor's own
  `~/.gemini/antigravity-cli/builtin/skills/agy-customizations/SKILL.md` lists `skills/<name>/SKILL.md` relative to the
  global root `~/.gemini/config/`, and a sentinel there is found while sentinels at the two other candidate roots are
  not. **Agents — OBSERVATION ONLY**: that same table lists five customization types (Rules, Skills, Plugins, Hooks,
  MCP Servers) with agents absent entirely, so nothing about agents can be read out of the vendor documentation at all.
  Measured `agy` 1.1.11, 2026-08-11, two reproducible runs; method, full matrix and the re-runnable procedure (R13/R14)
  in [`docs/runbooks/antigravity-discovery-probe.md`](runbooks/antigravity-discovery-probe.md), driven by
  `scripts/probe-antigravity-discovery.sh`. The install step is now a VERIFIER rather than a reporter of intent:
  `install_antigravity_tier_to_home` (now `scripts/lib/setup/antigravity-tier.ts`; the shell original in `common.sh` was
  retired in #1344) asserts each component's presence at the destination before printing its `Installed` line (R5),
  reports any staged-vs-placed shortfall (R4), and returns non-zero for a kind that staged components and placed none
  (R6) — the superseded code globbed `"$staging/agents"/*.md` for a flat shape the build has never produced, so it
  installed no agent at all and exited 0. `migrate_antigravity_superseded_components()` clears the superseded placement
  on re-run (R8/R9), sweeping all three non-core tiers regardless of which the run installs. Both helpers are
  hermetically covered by `scripts/tests/antigravity-common-sh.test.ts`, `antigravity-common-sh-migrate.test.ts` and
  `antigravity-tier-twin.test.ts`; generates `~/.gemini/config/AGENTS.md` by concatenating deployed context files, after a backup of text it did not write (spec 0061 R10); **spec
  0116** adds the MemPalace transcript opt-in its three siblings already had — two `fzf` prompts, then
  `deploy_antigravity_transcript_hooks` (now `scripts/lib/setup/antigravity-hooks.ts`; the `common.sh` original was
  retired in #1344). The deployment lives in a helper rather than inline, because the interactive scripts cannot run
  end-to-end in CI (`fzf`, the `agy` guard, the chroma daemon) and spec 0116 R17 requires hermetic coverage; the prompts
  are asserted structurally by `scripts/tests/setup-transcript-antigravity-manifest.test.ts`; spec 0054 / PR #443, spec
  0061 / issue #478; `dist/library/.agents` is auto-built via
  `node scripts/build-components.ts --target antigravity` if missing, before the install step — spec 0107, issue #618)
- **Retired `library` agents (spec 0256 R48, issue #2375):** the same behaviour on the four CLIs, in
  `scripts/lib/setup/retired-agents.ts`. Setup no longer installs `harness-curator`, and moves an installed copy with
  CrewRig provenance to `~/.crewrig/backups/<cli>/`. Only the agents directory and the provenance form differ (Gemini
  CLI carries it in a comment after the frontmatter), and Copilot CLI has no older directory layout to look for.

### 10b — Interactive setup entries in TypeScript

- **Feature:** Interactive setup entries in TypeScript (spec 0256, ticket #1335, PR C of the migration; parent epic #1231)
  — `scripts/setup-<cli>-interactive.ts` run the flow `scripts/lib/setup/flow.ts` over one descriptor per CLI
  (`scripts/lib/setup/cli-<cli>.ts`), with line-mode questions answerable by `--answer <id>=<value>` and a one-key
  `--link` question (deviations (a)-(u) of spec 0256 requirement 44, recorded in its amendments for (m)-(r) and for
  (s)-(u)). Since the switch PR (spec 0256 requirement 33) the four `scripts/setup-<cli>-interactive.ts` run the floor
  guard `scripts/lib/node-floor-guard.js` as its own step, then the entry (the `.sh` shims were removed in #1344);
  `scripts/lib/tls-delegation.sh` and `scripts/lib/usage-capture-optin.sh` (forwarding function shims) were retired in #1344;
  `task setup-<cli>-interactive` runs the same two steps with no `fzf` precondition, and the setup suites run the
  entries directly. Windows parity: the entries run natively on Windows with no POSIX shell; the one expected gap is
  that the TLS step's operating-system CA bundle candidates are POSIX paths, so only an explicit `CREWRIG_TLS_CA`
  selects a bundle there (evidence `docs/runbooks/custom-ca-tls-trust.md:17`, Windows out of scope of spec 0084). Parity
  with the retired shell is carried by the golden fixtures recorded from it and by the tagged deviations (a)-(u). The
  Windows step `windows-setup-entries` of the `windows-build` job (PowerShell, no POSIX shell) is the evidence for the native Windows run.
  The TLS step reads `CREWRIG_TLS_CA` as an absolute path only and ignores a defective or relative value with one warning on standard error
  (spec 0319 R10), in a checkout and in two-root mode alike.
  Since spec 0315 the same descriptors also run in two-root mode from an organization config repository, through
  `node crewrig setup --cli <name>` (`scripts/crewrig-cli.ts`, `scripts/lib/crewrig-cli/setup.ts`): the framework
  content comes from the pinned version, the organization files from the repository, and no dependency install, git
  check or Copilot workspace file runs. On all four CLIs a CLI home, skills, agents or rules directory that is a symbolic
  link is never written through by a component placement (issue #2341, `scripts/lib/setup/home-link-guard.ts`): setup
  names the link and its resolved target on standard error and places no skill, agent, command, hook, policy, rule,
  instruction or context file under it (skills, agents, instructions, authored types, distribution skills, the
  Antigravity context file), recording none. A configuration write (settings, MCP, hooks, statusline and their backups)
  is not made when a directory on the way from HOME to the configuration file's folder, the folder included, is a
  symbolic link (issue #2347): setup names the link once per run, lists each skipped file once on standard output as
  `Skipped: <file>`, and skips that operation with exit 0 and no failure reported; an explicit `manage` JSON merge exits
  1 (row 12). A configuration file that is itself a link is not
  covered: setup replaces it and manage writes through it. A file directly in HOME, and HOME itself as a link, are never
  covered. A link to HOME itself is accepted, and removal keeps refusing a symlinked parent. Known residual, out of scope
  of setup and not guarded: the machine-wide switch and repair flows (`scripts/lib/service/assistant-config.ts`) and the
  Antigravity plugin MCP config (`scripts/lib/install/antigravity-tokens.ts`) still write MCP configs through a linked
  CLI home.
  On all four CLIs the answer `refresh` deletes only the rule files CrewRig installed and names the others it leaves in
  place (spec 0256 requirement 46, issue #2557, `scripts/lib/setup/rules-refresh.ts`): a file whose digest is not the one
  recorded in `~/.crewrig/rule-digests/<cli>.json` is first copied to `~/.crewrig/backups/<cli>/<stamp>/`, and a failed
  copy exits 1 with nothing deleted. The same copy precedes the rewrite of the Antigravity `~/.gemini/config/AGENTS.md`
  and the removal of a marked `~/.gemini/GEMINI.md` (Gemini CLI, Antigravity CLI). Claude Code alone has organization
  policies in its rules directory; a refresh from a checkout deletes the recorded ones.
- **Source of truth:** `scripts/setup-*-interactive.ts`, `scripts/lib/setup/`, `scripts/lib/crewrig-cli/`,
  `scripts/tests/setup-leg-comparison.test.ts`, `scripts/tests/setup-usage-capture-node-floor.test.ts`, `scripts/tests/lib/windows-setup-proof.ts`
- **Claude Code:** ✅ `scripts/setup-claude-interactive.ts`
- **Gemini CLI:** ✅ `scripts/setup-gemini-interactive.ts`
- **Copilot CLI:** ✅ `scripts/setup-copilot-interactive.ts` (asks neither `link-confirm` nor `profile-method`, spec
  0256)
- **Antigravity CLI:** ✅ `scripts/setup-antigravity-interactive.ts` (abort-class cancels exit 130 and print
  `Setup cancelled at: <header>`)
- **Organization extensions (spec 0335, issue #2678):** a two-root `setup` offers the organization extensions of the lock for
  the selected assistant as one checklist (answers `extensions` and `extension-consent.<name>`); an unticked installed copy
  is removed from that assistant alone, its hand edits saved under `~/.crewrig/org-extensions/saved/`. Pseudo-terminal
  tests cover the checklist and the consent on POSIX; Windows has no pseudo-terminal case here.

### 11 — Transcript and usage backfill scripts

- **Feature:** Transcript and usage backfill scripts (spec 0253: the four importers and `scripts/prune-transcripts.ts`,
  the transcript retention command, are TypeScript entries run as `node scripts/<name>.ts`; the importers no longer need
  `fzf`, their two yes/no questions read standard input, `yes` or `y` meaning yes and anything else, an empty line or
  end of input meaning no)
- **Source of truth:** `scripts/`
- **Mode B (organization repository, spec 0319):** the `task` forms named in this row are served from an organization directory as `node crewrig history import <claude|gemini|copilot|antigravity>`, `node crewrig history prune` and, for the usage backfill, `node crewrig usage backfill`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ Transcript: `scripts/import-claude-history.ts`(reads `~/.claude/projects`); Usage:
  `scripts/usage-backfill.ts` (reads `~/.claude/projects` and emits `run-total` records per spec 0206 R19, row 11b)
- **Gemini CLI:** ✅ Transcript: `scripts/import-gemini-history.ts`(reads `~/.gemini/tmp`); Usage:
  `scripts/usage-backfill.ts` (reads `~/.gemini/tmp`, row 11b)
- **Copilot CLI:** ✅ Transcript: `scripts/import-copilot-history.ts`(reads
  `~/.copilot/session-state/<session-id>/events.jsonl`); Usage: `scripts/usage-backfill.ts` (reads
  `~/.copilot/session-store.db`, row 11b)
- **Antigravity CLI:** ✅ Transcript: `scripts/import-antigravity-history.ts`(reads
  `~/.gemini/antigravity-cli/history.jsonl`; spec 0055 / PR #446); Usage backfill not applicable (session-cumulative
  fidelity; row 8c, row 11b)

### 11b — Usage-capture backfill command

- **Feature:** Usage-capture backfill command — replays the per-CLI adapters against records already present on a
  machine without duplicating what an earlier run produced. Recovers data when the live hook path breaks (e.g., checkout
  moved). Touches no transcript import scripts or their source trees (spec 0206 R24). Usage backfill is a distinct
  script from transcript imports (row 11) — separate source paths, separate output targets, separate triggering logic.
- **Source of truth:** `scripts/usage-backfill.ts`, `scripts/lib/usage-capture/**`
- **Claude Code:** ✅ Claude Code: `usage_backfill_cli claude-code` replays `adapters/claude-code.js` against
  `~/.claude/projects/<project>/<session>.jsonl` and `<session>/subagents/agent-*.jsonl`; per-request idempotence via
  cursor + stamp sidecar in `~/.crewrig/usage/state/claude-code/` (spec 0206 PLAN v3 step 4). `--reset-cursors` flag
  clears the state for full re-derivation.
- **Gemini CLI:** ✅ Gemini CLI: `usage_backfill_cli gemini-cli` replays `adapters/gemini-cli.js` against
  `~/.gemini/tmp/<project>/chats/` and subagent files; three generations supported (legacy `.json`, `.json` with
  `kind`/`summary`, `.jsonl` `$set`-patch journal). Cursor per-generation verified by format fingerprint (spec 0206 PLAN
  v3 step 1).
- **Copilot CLI:** ✅ Copilot CLI: `usage_backfill_cli copilot-cli` replays `adapters/copilot-cli.js` against
  `~/.copilot/session-store.db` (SQLite, schema v8+) with WAL fallback copy on lock; per-row idempotence via cursor in
  `~/.crewrig/usage/state/copilot-cli/` keyed on source path SHA256. Caveats: `cliVersion` is backfilled from memoized
  `copilot --version` (may differ from version that served the row, documented in `docs/usage-capture.md`).
- **Antigravity CLI:** ❌ Antigravity CLI: **[GAP]** (see *Parity gaps* → usage-capture granularity) — backfill not
  applicable. The capture channel is the live statusline (`session-cumulative` fidelity), not a durable session record.
  Sourcing from `~/.gemini/antigravity-cli/history.jsonl` would require reverse-engineering per-turn summaries from a
  text journal, which is out of scope.

### 12 — Component-management script

- **Feature:** Component-management script — since spec 0119 every command serves the ordered overlay tier set
  `library` → `community` → `org` and never `core`, on both request shapes, through the shared resolver
  `scripts/lib/component-resolve.ts` (its Bash predecessor `component-resolve.sh` was retired in row I2 of spec 0215). A
  named request that resolves in no served tier fails, naming every root examined; a name resolving to more than one
  component in one landing zone installs nothing under that name and is reported (R15). The compiled types prune and
  rebuild `dist/<tier>/<cli-root>` on demand — on a miss for a named request, up front for an unnamed one. Since spec
  0255 the four `manage-<cli>-component` commands run as TypeScript: `scripts/manage-<cli>-component.ts` is the entry
  (the `.sh` shims were removed in #1344; modules `scripts/lib/manage/**` and the placement primitive
  `scripts/lib/link-or-copy*.ts`, run on Node.js 24 behind `scripts/lib/node-floor-guard.js`). macOS, Linux and Windows
  parity (`windows-install-entries` CI step of the `windows-tooling` job): in link mode, a Windows account without the symlink privilege gets a copy
  through the link-or-copy fallback (one notice on standard error) instead of a failure, on all four CLIs. Since issue
  #2341 a file component (skill, agent, command, hook or policy) placed into a CLI home that lies under a symbolic link
  is refused on all four CLIs: the link and its resolved target are named on standard error, nothing is placed, and the
  command exits 1 (`scripts/lib/setup/home-link-guard.ts`). The `mcp-servers` and `themes` types merge declarations into
  configuration files: a JSON merge whose configuration folder lies under a link (issue #2347) is refused before any
  write, the link is named on standard error, the file is listed once on standard output as `Skipped: <file>`, and the
  command exits 1 (the rule is stated in row 10b).
- **Source of truth:** `scripts/`
- **Two-root setup from an organization directory (spec 0315 R18, R19, R26):** `node crewrig setup --cli
  <name>` compiles the tiers `community` and `org` of the organization directory (never the version root's
  `artifacts/community/`, which the archive does not ship) and, for each tier the user opts into, installs its skills
  and agents as row 10 says and its authored types `commands`, `policies`, `mcp-servers` and `themes` from
  `artifacts/<tier>/<type>/` of the organization directory to the destinations of this row, read from the same
  descriptors (`scripts/lib/setup/tier-authored.ts` reads `scripts/lib/manage/descriptors.ts`). A command compiles as a
  skill for Claude Code, Copilot CLI and Antigravity CLI and lands with the skills; Gemini CLI receives the compiled
  `dist/<tier>/.gemini/commands/<name>.toml` in `~/.gemini/commands`, where fork mode places the authored `.md`. Every
  placement is a copy, since the compile of the run is a temporary directory. A pair with no destination prints one
  line, `Not installed for <CLI>: <tier>/<type> (<count>) — <reason>.`, and the exit code is unaffected: **[GAP]**
  Claude Code `themes`; **[GAP]** Copilot CLI `policies` and `themes`;
  **[GAP]** Antigravity CLI `themes`. Gemini CLI has a destination for every type. Before any write, the preflight of
  `build` and `setup` refuses, with code 1 naming the file: an entry of `mcp-servers/` or `themes/` that is not a
  `<name>.json` JSON object, a `<name>` outside `^[A-Za-z0-9][A-Za-z0-9_.-]*$` (the rule of `mcp-servers.org.json`, so
  that `claude mcp add` never reads a name as an option), a framework-reserved server name (`mempalace`), and a policy that would replace a rule file the framework deploys (`00-soul.md` ...). Since
  PR #2261, `manage-claude-component` also skips such a name before any spawn, prints every organization name escaped,
  and its `FAILED` line names the declaration file instead of the command and its arguments. An `mcp-servers/<name>.json`
  declaration is one neutral server for every CLI, Claude Code included, with the translation of the org manifest (spec
  0315 R33): a member outside the neutral vocabulary is dropped with one `WARNING:` line on standard output,
  and a declaration with no endpoint is refused with code 1 before any write (R34, R35). A checkout run applies the
  same screen to `mcp-servers.org.json` (row 7h). Covered
  by `scripts/tests/crewrig-setup-community.test.ts` (four CLIs, Linux and `windows-latest`) and
  `scripts/tests/setup-tier-authored.test.ts` (the routes pinned against the descriptors) and
  `scripts/tests/setup-tier-authored-security.test.ts` (the refusals).
- **Component list (spec 0331):** `node crewrig components` and `init` list what `setup` places for each of the four
  CLIs. The choice of skills, agents and authored entries is made by `scripts/lib/setup/tier-placements.ts`, which the
  installers and `scripts/lib/crewrig-cli/components/` both call, so the list cannot diverge. Same command and same
  output on all four CLIs; the list marks the entries that a CLI or an operating system does not receive.
- **Claude Code:** ✅ `scripts/manage-claude-component.ts` — `claude-skills` → `~/.claude/skills`, basis
  `dist/{library,community,org}/.claude/skills`; `policies` → `~/.claude/rules`, basis
  `artifacts/{library,community,org}/policies`; `mcp-servers` → `~/.claude.json` via `claude mcp add`, basis
  `artifacts/{library,community,org}/mcp-servers`
- **Gemini CLI:** ✅ `scripts/manage-workspace-component.ts` — `skills` → `~/.gemini/skills` and `agents` →
  `~/.gemini/agents`, basis `dist/{library,community,org}/.gemini/{skills,agents}` (R2: the assisted setup reads the
  same); `commands`, `hooks`, `policies` → `~/.gemini/<type>` and `mcp-servers`/`themes` →
  `~/.gemini/settings.json`, basis `artifacts/{library,community,org}/<type>`. **[GAP]** link mode warns but does not
  prompt, unlike the other three: `scripts/install-workspace.ts` drives this script seven times per run, so a per-type
  confirmation would fire seven times for one `task link-workspace`. The disclaimer closes the harm; the prompt
  asymmetry is recorded here rather than left silent. Spec 0255 keeps it as is (R30): the TypeScript `workspace`
  descriptor prints the warning and asks nothing, as the shell did.
- **Copilot CLI:** ✅ `scripts/manage-copilot-component.ts` — `skills`/`commands` → `~/.copilot/skills` (was
  `.github/skills` in the committed tree, which spec 0119 R3 forbids for a non-`core` tier), basis
  `dist/{library,community,org}/.github/skills`; `mcp-servers` → `~/.copilot/mcp-config.json`, basis
  `artifacts/{library,community,org}/mcp-servers`. `agents` → `~/.copilot/agents/<name>.md`, basis
  `dist/{library,community,org}/.github/agents` (layout verified by probe B, row 32; spec 0258 R42). **[GAP]**
  `policies` and `themes` have no destination.
- **Antigravity CLI:** ✅ `scripts/manage-antigravity-component.ts` — `antigravity-skills` →
  `~/.gemini/config/skills` (spec 0123 R7: the same location a full setup run places it, row 10), basis
  `dist/{library,community,org}/.agents/skills`, followed by a per-name sweep of the superseded placement. Only the
  skills `DEST` moved: `ANTIGRAVITY_HOME` also resolves `policies` and `mcp-servers` below, both excluded by spec 0123
  for want of a probe, so the obvious one-line edit to that constant would have relocated two kinds silently; `policies`
  → `~/.gemini/antigravity-cli/rules` and `mcp-servers` → `~/.gemini/config/mcp_config.json` (spec 0255 and
  spec 0315 R47; issue #2284: on `agy` 1.5.29 only that file is listed by `agy mcp list` and spawned at start-up),
  basis `artifacts/{library,community,org}/<type>` (both were hardcoded to `community` alone before spec 0119); spec 0058

### 13 — Plugin / extension build script

- **Source of truth:** `scripts/`
- **Claude Code:** ✅ `scripts/build-claude-plugin.ts` → `dist-claude-plugin/.claude-plugin/marketplace.json`; also
  renders extension command pivots `commands/*.md` → ephemeral plugin skills (row 5b); flattens agents from source
  `agents/<name>/AGENT.md` (or flat `agents/<name>.md`) → `agents/<name>.md` at the plugin root (spec 0201,
  issue #1140); copies the extension's `hooks/` handler tree into the output when the generic `hooks` section is
  declared (spec 0179 R9/v2-F1 — the hook FILE, `hooks/hooks.json`, is emitted separately by `render_plugin`, AFTER
  this builder runs; this builder no longer reads a per-CLI `claude.hooks` key). **Spec 0180 (issue #1006):** generates
  `.mcp.json` from the generic `mcpServers` section via the shared translator `ext_mcp_native claude` (the shell library
  `scripts/lib/extension-manifest.sh` is retired; the TypeScript module `scripts/lib/extension/mcp-delivery.ts` is the
  implementation), rewriting the one neutral path token `${extensionRoot}` to `${CLAUDE_PLUGIN_ROOT}` — resolved by
  Claude Code itself at plugin-load time (no render-time absolute path, R8); copies `dist/` + `package.json` alongside
  it (R16). **Spec 0334 R1, R2 (launched-file delivery):** on an entry that carries a `delivery` (none does yet), it also
  copies each launched file the output lacks with the `package.json` files that govern it
  (`scripts/lib/extension/launched-delivery.ts`), and writes the installed copy's folder in place of `${extensionRoot}`
  in `.lsp.json`; without one, the output is unchanged
- **Gemini CLI:** ✅ `node scripts/build-extension.ts --target gemini` (the `scripts/build-extension.ts` shim forwards
  to it; modules `scripts/lib/extension/build-main.ts`, `render-extension.ts`, `gemini-render.ts`, `check-scan.ts`,
  `check-arms.ts`, `mcp-delivery.ts`, with `scripts/lib/org-mcp.ts` for the org-declared MCP servers; macOS, Linux and
  Windows parity, `windows-extension-builders` CI step of the `windows-tooling` job) — Gemini-side symmetric counterpart to `build-claude-plugin.ts`
  (spec 0042, generalized by spec 0173). Renders the complete installable tree — the verbatim source plus
  `gemini-extension.json` and `commands/*.toml` — into `build/extensions/<name>/`; nothing is committed and nothing is
  installed by this script (that is row 14's `install-extension.ts`, a shim to `install-extension.ts`). The
  verbatim-copy step also strips `.releaserc.json` — release-tooling debris `scripts/monorepo-release.ts` writes
  directly into the extension's OWN source directory for the duration of its `npx semantic-release` run, removed again
  once that run returns — so a release invoked while this render is in flight can never leak that file into the
  archive `scripts/release-package-extension.ts` packages from this tree (issue #1229, spec 0183 R17/R18). Also renders
  the generic `hooks` section (spec 0179) via the shared translator `scripts/lib/extension/hooks-emit.ts` (the shell
  library `extension-hooks.sh` was retired in #1344), which reads its per-target constants (shell-tool name, time unit,
  root-token form, hook file, match-all form) from `scripts/lib/extension-targets.json` — a descriptor shared across
  S2/S3/S4 (issues #1005/#1006/#1007). **Spec 0180:** `mcpServers` is translated via `ext_mcp_native gemini` (the
  neutral `${extensionRoot}` rewritten to Gemini's own `${extensionPath}`, which gemini-cli itself resolves when it
  loads the extension in place) instead of the prior verbatim-passthrough; the shared translator
  (`scripts/lib/org-mcp.ts` `org_mcp_to_native`) also repairs a live defect in the same diff — Gemini's remote
  transport now emits `httpUrl`/`url` with no `type` key, instead of the `{type,url}` shape that landed a declared
  `http` server on Gemini's SSE transport (row 7h). **Packaging and release entries (spec 0257, issue #1336):** the
  packaging and release scripts `scripts/build-docs-index.ts`, `package-extension.ts`, `package-extensions.ts`,
  `release-package-extension.ts` and `monorepo-release.ts` are forwarding shims to the TypeScript entries
  `scripts/build-docs-index.ts`, `scripts/package-extension.ts`, `scripts/package-extensions.ts`,
  `scripts/release-package-extension.ts` and `scripts/monorepo-release.ts` (with `scripts/release-sync-manifests.ts` for
  the manifest rewrite; thin entries over modules under `scripts/lib/`, run on Node.js 24 behind
  `scripts/lib/node-floor-guard.js`); the shell library `scripts/lib/monorepo-release-lib.sh` no longer exists. **The
  release archive serves the Gemini CLI alone (Ruling A, spec 0183):** the Claude Code, GitHub Copilot CLI and
  Antigravity CLI extension and plugin outputs keep their builders (spec 0254) and their local render-and-install paths,
  and are neither packaged nor changed by this row. Evidence: `docs/runbooks/extension-release-install-probe.md`.
  **Spec 0334 R1:** with a `delivery` on the entry, the render also refuses a launched file that is missing from the build
  or is not a plain file (a directory, a link or a backslash path), in the extension or the build
  (`scripts/lib/extension/gemini-render.ts`), as the three plugin builders do.
- **Copilot CLI:** ✅ `scripts/build-copilot-plugin.ts` — mirrors `build-antigravity-extension.ts`; resolves
  extension name across tiers, reads `extension.json` (no `gemini-extension.json` fallback — retired, spec 0183 R14:
  an extension with no committed `extension.json` fails naming `scripts/migrate-extension.ts`), generates `plugin.json`
  at output root, copies skills, flattens agents from `agents/<name>/AGENT.md` → `agents/<name>.agent.md`, renders
  command pivots as skills when `convertToSkills` is `true`, copies the extension's `hooks/` handler tree into the
  output when the generic `hooks` section is declared (spec 0179 R9/v2-F1 — the hook FILE itself is emitted
  separately, by `render_plugin` in row 13's own `build-extension.ts`, AFTER this builder runs, via
  `scripts/lib/extension/hooks-emit.ts`; this builder no longer reads `copilot.hooks`, retired by 0065).
  Output: `dist-copilot-plugin/<name>/` (spec 0065). **Spec 0180 (issue #1006):** generates `.mcp.json` at the plugin
  root (`"source": "plugin"` in Copilot's own registry — probed empirically, 1.0.80) via `ext_mcp_native copilot`,
  rewriting the neutral token to `${COPILOT_PLUGIN_ROOT}` — confirmed by a live non-interactive session actually
  spawning the declared stdio server with the token resolved (Copilot defaults a plugin server's `cwd` to its own plugin
  root, so even a bare relative form resolves); copies `dist/` + `package.json` alongside it (R16). **Spec 0334 R1:**
  with a `delivery` on the entry, it also copies each launched file the output lacks (see Claude Code above)
- **Antigravity CLI:** ✅ `scripts/build-antigravity-extension.ts` — mirrors `build-claude-plugin.ts`; resolves
  extension name across tiers, reads `extension.json` (no `gemini-extension.json` fallback — retired, spec 0183 R14:
  an extension with no committed `extension.json` fails naming `scripts/migrate-extension.ts`), generates `plugin.json`
  at output root, copies skills, flattens agents to `agents/<name>.md` like Claude (spec 0254,
  live-verified `agy` 1.5.9), renders command pivots as skills when `convertToSkills` is `true`, renders the
  context file via the shared resolver when a `context` source is declared (row 5d, spec 0181, issue #1007 — no longer
  a copy from a per-CLI `antigravity.contextFileName` key, retired), copies the extension's `hooks/` handler tree into
  the output when the generic `hooks` section is declared (spec 0179 R9/v2-F1 — the emitted command is
  working-directory-relative, so the handler MUST land at `hooks/<handler>`, not beside `hooks.json` itself; the hook
  FILE is emitted separately by `render_plugin`, AFTER this builder runs; this builder no longer reads
  `antigravity.hooks`, retired by 0063). Output: `dist-antigravity-plugin/<name>/` (spec 0063). **Spec 0180
  (issue #1006), superseding the prior "copies MCP artifacts" note:** generates `mcp_config.json` at the plugin root
  (`plugins.md`/`mcp_servers.md`'s own documented location) via `ext_mcp_native antigravity`, which LEAVES the neutral
  `${extensionRoot}` token UNRESOLVED — a live probe proved a relative `command`/`args` does NOT resolve against the
  plugin directory (Antigravity spawns a plugin's MCP server with the CLI's own launch directory as CWD, unlike
  Copilot's default, and unlike how Antigravity itself fires a hook). `scripts/install-antigravity-extension.ts`'s
  POST-INSTALL step resolves the token once `agy plugin install` has placed the plugin at its real, deterministic
  destination (`~/.gemini/config/plugins/<pluginName>/`, confirmed to copy `mcp_config.json` verbatim, no rewriting of
  its own); copies `dist/` + `package.json` alongside it (R16). Evidence: `docs/runbooks/extension-mcp-token-probe.md`
  (2026-08-25). **Spec 0334 R1:** with a `delivery` on the entry, it also copies each launched file the output lacks
  (see Claude Code above)

### 14 — Plugin / extension install script

- **Source of truth:** `scripts/`
- **Claude Code:** ✅ `scripts/install-claude-plugin.ts` — builds into a single SHARED local marketplace home
  (`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/local-marketplace/`) OUTSIDE the working tree, NOT in-tree `dist-claude-plugin/`
  (spec 0045): multiple extensions coexist in one marketplace, the manifest upserts each by name, and installs survive
  branch switches. Known limitation: the home is keyed only on `CLAUDE_CONFIG_DIR`, so two different repos under the
  same config root share one `marketplace.json` (top-level `name` is last-writer-wins) — single-repo assumption,
  multi-repo namespacing out of scope. The bare build path (row 13) still emits in-tree.
- **Gemini CLI:** ✅ `scripts/install-extension.ts` — renders the extension
  (`node scripts/build-extension.ts --target gemini`), then copies or links the resulting **build directory** into
  `$GEMINI_HOME/extensions/<name>` where Gemini CLI auto-discovers it (spec 0177, as amended by spec 0173 R20).
  `link-gemini-extension-build` is a dedicated, documented debugging path pointed at the build directory, not an install
  path.
- **Copilot CLI:** ✅ `scripts/install-copilot-plugin.ts` — resolves the extension name across tiers, builds into
  `dist-copilot-plugin/<name>/`, and invokes `copilot plugin install <output-dir>` (spec 0065)
- **Antigravity CLI:** ✅ `scripts/install-antigravity-extension.ts` — resolves the extension name across tiers,
  builds into `dist-antigravity-plugin/<name>/`, and invokes `agy plugin install <output-dir>` (spec 0063)
- **Mode B (organization directory, spec 0321):** `node crewrig extension install <name>...|all [--cli <name>]...` and
  `node crewrig extension list` install and list the extensions of the pinned archive (`<version root>/dist/extensions`)
  through the same installer modules as the scripts above, with inputs of their own (an internal, unstable family, no
  SemVer promise). Nothing is written under the version root; the renders sit under `<home>/.crewrig`, at one stable path
  per extension and assistant, and a render directory left by a crashed run is not reused.
  - **Claude Code:** a marketplace of the flow, home `<home>/.crewrig/claude-marketplace` (not `CLAUDE_CONFIG_DIR`), name
    `crewrig-launcher`, beside the shared `local-marketplace` / `<folder>-local` of the task form, which the flow never
    replaces, renames or unregisters. The home is persistent (Claude Code reads the plugin from it) and is never removed.
  - **Gemini CLI:** render at `<home>/.crewrig/extensions/gemini/<name>/build`, then the flow's own copy step puts it at
    `<home>/.gemini/extensions/<name>` (never `GEMINI_HOME`): the same placement as the task form, shared, last install wins.
  - **Copilot CLI:** render at `<home>/.crewrig/extensions/copilot`, installed with `copilot plugin install` from that path:
    a second entry beside the one the task form makes from `dist-copilot-plugin/<name>` (Copilot CLI keys an entry by its
    source path).
  - **Antigravity CLI:** render at `<home>/.crewrig/extensions/antigravity`, `agy plugin install` from that path, then the
    flow resolves the tokens of `mcp_config.json` at `<home>/.gemini/config/plugins/<plugin name>`: the same placement as
    the task form, shared (`agy` replaces an existing installation).
  - Listing: Claude Code and Copilot CLI through their own `plugin list --json`, Gemini CLI and Antigravity CLI through the
    shared placement; the states are `installed`, `not installed`, `not present` and `unknown`. See `parity-gaps.md` for
    the differences between the assistants.
  - **Organization extensions (spec 0334):** `node crewrig extension install <name>...` from an organization directory
    installs the locked organization extensions, each at its locked version, for the assistants present. Every extension is
    built for each assistant before consent and before the first write; placement only saves, swaps, registers and records.
    Placements: Claude Code, the marketplace `crewrig-launcher` at `<home>/.crewrig/claude-marketplace/<name>`, registered
    with `claude plugin marketplace add` and read in place; Copilot CLI, a local marketplace of the flow at
    `<home>/.crewrig/copilot-marketplace/<name>` (decision D1 of #2665), installed by `copilot plugin install <name>@<market>`;
    Gemini CLI, `<home>/.gemini/extensions/<name>`, as the task form; Antigravity CLI, `agy plugin install` of the built copy,
    then its tokens resolved at `<home>/.gemini/config/plugins/<name>`. Records, cache, staging and saved hand edits are under
    `<home>/.crewrig/org-extensions/`. Each optional organization extension needs consent on each run, default no, as a whole (`--allow-code`, or an answer at a terminal; consent informs, it does not sandbox); a same-name plugin
    that Claude Code or Copilot CLI lists from another route stops the install before any write. `extension list` shows the
    locked rows, with `unsupported` and the recorded version. Unverified on real assistants: the Copilot CLI marketplace
    manifest format (assumed to be the Claude Code one) and `claude plugin update` (spec 0334 R15). Spec 0335 (issue #2678): `setup` installs, updates and removes the organization copies of the selected assistant through the checklist; an unticked copy is removed with its hand edits saved, and Copilot CLI keeps a disabled entry for it, since its `plugin uninstall` disables a live plugin (probed, runbook `docs/runbooks/org-extension-placement-probe.md`, 2027-01-02).

### 15 — Build-components target and tier flags

- **Feature:** Build-components target and tier flags — `--target <cli>` selects the CLI; `--tier <name>` (repeatable,
  spec 0119) narrows the tier set and is CLI-agnostic, so it applies identically to all four targets. It exists for the
  per-component install path: filtered to the served overlay tiers a rebuild takes 0.57 s and writes nothing
  git-visible, where an unfiltered one takes 4.31 s and, on a branch carrying an unbuilt `core` source edit, leaves four
  unrequested tracked modifications per edited skill behind.
- **Source of truth:** `scripts/build-components.ts`
- **Claude Code:** ✅ `--target claude` · `--tier <name>`
- **Gemini CLI:** ✅ `--target gemini` · `--tier <name>`
- **Copilot CLI:** ✅ `--target copilot` · `--tier <name>`
- **Antigravity CLI:** ✅ `--target antigravity` (spec 0053 / PR #441) · `--tier <name>`

### 15b — REPO_DIR build-root override

- **Source of truth:** `scripts/build-components.ts`
- **Claude Code:** ✅ `REPO_DIR` env var — redirects the inferred repo root to an arbitrary directory (e.g. a temp
  dir for test isolation); introduced in spec 0018; CLI-agnostic
- **Gemini CLI:** ✅ same
- **Copilot CLI:** ✅ same
- **Antigravity CLI:** ✅ same

### 15c — Build-components declared query mode

- **Feature:** Build-components declared query mode (`--list-output-dirs`) — queries declared relative output
  directories fast without building or checking prerequisites (the shell build needed `yq`/`jq`; the TypeScript build
  needs neither), consumed by `scripts/check-core-paths.ts` to enforce output governance (spec 0125); CLI-agnostic
- **Source of truth:** `scripts/build-components.ts` `outputDirLines` (`scripts/lib/build-components/output-dirs.ts`;
  shell origin `list_output_dirs`)
- **Claude Code:** ✅ same
- **Gemini CLI:** ✅ same
- **Copilot CLI:** ✅ same
- **Antigravity CLI:** ✅ same

### 16 — Taskfile entries

- **Feature:** Taskfile entries (the `build-components*` tasks run `node scripts/build-components.ts` directly; the
  install, manage and link tasks likewise run `node scripts/<name>.ts` behind the floor-guard step, spec 0255; the
  `usage:*` tasks run `node scripts/usage-<name>.ts` directly, with the `.sh` kept as forwarding shim, spec 0253; the
  `import-*-history` and `prune-transcripts` tasks likewise run `node scripts/<name>.ts` behind the floor-guard step,
  with the `.sh` kept as forwarding shim and no `fzf` precondition, spec 0253; the `create-extension` task runs
  `node scripts/create-extension.ts` behind the floor-guard step with no `fzf` precondition, spec 0258)
- **Source of truth:** `taskfiles/*.yml` (`setup.yml`, `extensions.yml`, `components.yml`, `usage.yml`, `e2e.yml`, ...), included by the thin root `Taskfile.yml`
- **Mode B (organization repository, spec 0319):** the `task` forms named in this row are served from an organization directory as `node crewrig history import <cli>`, `node crewrig history prune` and `node crewrig usage <subcommand>`, run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Mode B, extensions (spec 0321):** the extension install targets (`install-extension-all` and the `install-*-extension` targets of `extensions.yml`) are served from an organization directory as `node crewrig extension install <name>...|all [--cli <name>]...` and `node crewrig extension list` (internal, unstable family); the fork-mode `task` targets are unchanged, and installing is never a side effect of `setup`.
- **Claude Code:** ✅ `setup-claude-interactive` (floor guard, then the TypeScript entry, two steps; spec 0256),
  `install-claude-workspace`, `link-claude-workspace`, `install-claude-component`, `link-claude-component`,
  `build-claude-plugin`, `install-claude-plugin`, `import-claude-history`, `build-components-claude`
- **Gemini CLI:** ✅ `setup-gemini-interactive` (same two steps), `import-gemini-history`, `build-components-gemini`,
  `install-gemini-extension`, `install-gemini-extensions`, `link-gemini-extensions`, `link-gemini-extension-build`
  (debugging path, spec 0173 R20), `unlink-gemini-extensions`, `install-extension-all` (plus deprecated
  `install-extension`, `install-extensions`, `link-extensions`, `unlink-extensions`) (spec 0177), `migrate-extension`
  (spec 0183, issue #1008 — converts an extension source tree off the retired `components.<subject>.enabled` shape;
  cross-CLI, listed here beside the other extension-lifecycle tasks)
- **Copilot CLI:** ✅ `setup-copilot-interactive` (same two steps), `import-copilot-history`,
  `build-components-copilot`, `build-copilot-plugin`, `install-copilot-plugin`
- **Antigravity CLI:** ✅ `setup-antigravity-interactive` (same two steps), `import-antigravity-history`,
  `build-antigravity-extension`, `install-antigravity-extension`, `build-components-antigravity`,
  `install-antigravity-component`, `link-antigravity-component` (spec 0054/0055/0057/0058/0063)

### 17 — Per-CLI extension manifest

- **Feature:** Per-CLI extension manifest. **Two committed manifests under version lockstep (spec 0044, as amended), one built and asserted separately.** An extension's `package.json` `version` is authoritative; the
  committed `extension.json` of the SAME extension MUST declare that SAME version —
  `scripts/check-extension-manifest-version.ts` is a static CI guard that fails on a divergent `extension.json`, and
  `scripts/monorepo-release.ts` rewrites them to `nextRelease.version` at release time (the release commit stages the two manifests and the changelog only; no skill/agent carrier exists since spec 0316 R17) (spec 0257:
  `scripts/monorepo-release.ts` is a forwarding shim to that entry, with `scripts/release-sync-manifests.ts` for the
  manifest rewrite). The release archive packages the Gemini CLI output alone (Ruling A, spec 0183): the Claude
  Code, GitHub Copilot CLI and Antigravity CLI manifests and outputs of this row are neither packaged nor changed by
  spec 0257 (row 13). `gemini-extension.json` is no longer a committed sibling: it is a BUILD output
  (`node scripts/build-extension.ts --target gemini`, spec 0173), and its version lockstep is asserted
  separately, non-vacuously, by `node scripts/build-extension.ts --check`'s `VERSION-DRIFT` arm against the built
  manifest.
- **Source of truth:** `extensions/<tier>/<name>/`
- **Claude Code:** ✅ `extension.json` (+ `CLAUDE.md`, RENDERED from the generic `context.source` — spec 0181, no
  longer a per-CLI `claude.contextFileName` key) — `version` MUST equal authoritative `package.json` `version`
  (consumed by `build-claude-plugin.ts:64` → generated `plugin.json`)
- **Gemini CLI:** ✅ `extension.json`'s generic sections and `gemini:` section render
  `build/extensions/<name>/gemini-extension.json` (+ `GEMINI.md`, RENDERED from `context.source`, spec 0181 — no
  longer a per-CLI `gemini.contextFileName` key nor a verbatim copy) — the built manifest's `version` MUST equal
  authoritative `package.json` `version`, asserted by `--check` (row 13/14; spec 0173 R11)
- **Copilot CLI:** ✅ Copilot CLI plugin uses the same `extension.json` as Claude Code, with **no `copilot:` section at
  all** — `copilot.pluginName` was the section's only key and is retired, reducible from `.name` (spec 0183 R7/R8);
  `build-copilot-plugin.ts` reads `.name` directly. `hooks` was never admissible there (0065 R1); hooks are
  declared once in the generic top-level `hooks` section (spec 0179) and translated by
  `scripts/lib/extension/hooks-emit.ts`.
- **Antigravity CLI:** ✅ Antigravity CLI uses the same `extension.json` as Claude Code, with **no `antigravity:`
  section at all** — `antigravity.pluginName` was the section's only surviving key (`contextFileName` already retired,
  spec 0181 R10) and is now itself retired, reducible from `.name` (spec 0183 R7/R8); `build-antigravity-extension.ts`
  reads `.name` directly (+ `rules/AGENTS.md`, RENDERED from `context.source` — spec 0181, row 5d). `hooks` was never
  admissible there (0063 R1); hooks are declared once in the generic top-level `hooks` section (spec 0179) and
  translated by `scripts/lib/extension/hooks-emit.ts`.

### 17b — Extension hook subject

- **Feature:** Extension hook subject (spec 0179, issue #1005) — a single generic `hooks` section, translated for
  every target by `scripts/lib/extension/hooks-emit.ts` and `hooks-resolve.ts` (the shell library `extension-hooks.sh`
  was retired in #1344; invoked from `scripts/build-extension.ts`, row 13). The normative per-target correspondence —
  event names, matcher form, hook file, time unit, extension-root token — is
  [`docs/extension-hook-events.md`](extension-hook-events.md), kept honest against the translator by
  `scripts/check-extension-hook-map.ts` (R6) and against unresolved tokens by `scripts/check-extension-hook-tokens.ts`
  (R12); both are re-grounded, per target, by `scripts/probe-extension-hooks.ts` /
  `docs/runbooks/extension-hook-probe.md`. Per-target constants live in `scripts/lib/extension-targets.json`, shared
  additively with #1006/#1007.
- **Source of truth:** `scripts/lib/extension/hooks-emit.ts`, `scripts/lib/extension-targets.json`,
  `docs/extension-hook-events.md`
- **Claude Code:** ✅ `PreToolUse`/`UserPromptSubmit` → `hooks/hooks.json` at the plugin root, envelope-grouped,
  matcher on tool name (`Bash`), root token `${CLAUDE_PLUGIN_ROOT}`
- **Gemini CLI:** ✅ `PreToolUse`/`UserPromptSubmit` → `BeforeTool`/`BeforeAgent` in `hooks/hooks.json` in the
  extension directory, envelope-grouped, matcher `run_shell_command`, root token `${extensionPath}`
- **Copilot CLI:** ✅ `PreToolUse`/`UserPromptSubmit` → `preToolUse`/`userPromptSubmitted` in `hooks.json` at the
  plugin root, flat (inline matcher per handler), matcher `bash`, root token `${COPILOT_PLUGIN_ROOT}` — grounded live
  (B1A), not by analogy (0065 R12)
- **Antigravity CLI:** ✅ `PreToolUse` only (`UserPromptSubmit` has no counterpart) → named-hook map in `hooks.json`
  at the plugin root, matcher `run_command`, no root token (working-directory-relative; handler MUST resolve to
  `hooks/<handler>`, v2-F1)

### 17c — Extension-scoped MCP server subject

- **Feature:** Extension-scoped MCP server subject (spec 0180, issue #1006; spec 0185, issue #1035) — a single generic
  `mcpServers` section, translated for every target by the SAME translator the org-level channel (spec 0091, row 7h)
  uses — `scripts/lib/org-mcp.ts`'s `org_mcp_to_native`, reached through `ext_mcp_native` (the shell library
  `scripts/lib/extension-manifest.sh` is retired; the TypeScript module `scripts/lib/extension/mcp-delivery.ts` is the
  implementation) (invoked from row 13's four builders). The neutral vocabulary and the positional path-token rule are
  validated by `ext_validate_mcp_shape` / `ext_validate_mcp_tokens` / `ext_validate_mcp_names` in the same file; both
  are re-grounded by `scripts/probe-extension-mcp-token.ts` / `docs/runbooks/extension-mcp-token-probe.md`.
  The framework-reserved name (`mempalace`) is refused everywhere (R12). **`cwd` (for stdio) and
  `timeout` (for stdio, http, sse) are admitted into the neutral vocabulary (spec 0185 / issue #1035)**, translated
  symmetrically across both extension and org declaration channels. Peripheral fields (`description`, `includeTools`,
  `excludeTools`, `trust`) remain refused.
- **Source of truth:** `scripts/lib/extension/mcp-delivery.ts` and `scripts/lib/extension/validate-mcp.ts`
  (`ext_mcp_native`, the three validators; the shell library `scripts/lib/extension-manifest.sh` is retired),
  `scripts/lib/org-mcp.ts` (`org_mcp_to_native`), `scripts/lib/extension-targets.json` (`mcpDelivery` column),
  `scripts/probe-extension-mcp-token.ts`
- **Claude Code:** ✅ **File** `.mcp.json` at the plugin root. **Resolver/moment** — the neutral `${extensionRoot}`
  is rewritten to `${CLAUDE_PLUGIN_ROOT}` at RENDER time; Claude Code resolves that token itself when it LOADS the
  installed plugin (evidenced: the official marketplace plugin `discord/.mcp.json`, and `CLAUDE_PLUGIN_ROOT`
  substitution entries in the installed changelog). **R13 collision** — an extension-declared server is NAMESPACED as
  `plugin:<pluginName>:<serverName>`, never colliding with a bare name at user/project scope (both listed side by side)
  — confirmed live, 2026-08-25. **R14 layout** — `src/` (source) + `dist/` (build output) at the extension root;
  `dist/` + `package.json` copied alongside `.mcp.json`
- **Gemini CLI:** ✅ **File** `gemini-extension.json`'s own `mcpServers` key (no separate file — it is one of the six
  fields the built manifest carries, row 17). **Resolver/moment** — rewritten to `${extensionPath}` at RENDER time;
  gemini-cli resolves that token itself when it LOADS the extension from the installed tree. **R13 collision** —
  `settings.json` (where the org/operator declaration lives) wins over an extension-declared server of the same name
  (`bundle/docs/extensions/reference.md:151`, citation). **R14 layout** — same as Claude. This subject ALSO repairs a
  live defect in the shared translator: Gemini's remote transport now emits `httpUrl`/`url` with no `type` key (row 7h)
- **Copilot CLI:** ✅ **File** `.mcp.json` at the plugin root, `"source": "plugin"` in Copilot's own registry (probed
  empirically, 1.0.80). **Resolver/moment** — rewritten to `${COPILOT_PLUGIN_ROOT}` at RENDER time; Copilot resolves
  it AND defaults the server's `cwd` to its own plugin root when it SPAWNS the server (confirmed live: all three
  candidate forms spawn correctly, 2026-08-25). **R13 collision** — the PLUGIN-sourced entry wins over a same-named
  user-scope entry, which is written successfully but never surfaces in `copilot mcp list`/`get` — confirmed live,
  2026-08-25. **R14 layout** — same as Claude
- **Antigravity CLI:** ✅ **File** `mcp_config.json` at the plugin root (`plugins.md`/`mcp_servers.md`'s own documented
  location). **Resolver/moment** — the neutral token is LEFT UNRESOLVED at render time (a relative `command`/`args`
  does NOT resolve against the plugin directory when Antigravity spawns a plugin's MCP server — confirmed live, no
  error surfaced, 2026-08-25); resolved by `scripts/install-antigravity-extension.ts`'s POST-INSTALL step, once
  `agy plugin install` has placed the plugin at its real destination (`~/.gemini/config/plugins/<pluginName>/`,
  confirmed deterministic and copied verbatim). **R13 collision** — plugin tools "namespaced if necessary to prevent
  collisions" (`plugins.md`, citation). **R14 layout** — same as Claude

### 18 — CI workflow targeting the CLI

- **Source of truth:** `.github/workflows/`
- **Claude Code:** ❌ No `claude.yml` (the `@claude` mention workflow was removed by issue #2321)
- **Gemini CLI:** ❌ No `gemini.yml` equivalent
- **Copilot CLI:** ❌ No `copilot.yml` (a placeholder, removed by issue #2321; the native `@copilot` mention trigger is set
  at repo / org level, not through a workflow)
- **Antigravity CLI:** ❌ No `antigravity.yml` — **[GAP]**. `agy --print` is confirmed non-interactive (exit 0), but
  no published GitHub Action (analogous to `anthropics/claude-code-action`) exists for Antigravity CLI. Evidence:
  `gh api /repos/antigravity-labs/agy-code-action` → HTTP 404; `gh api /users/antigravity-labs` → HTTP 404 (org not
  found on GitHub); `gh search repos "agy-action"` — no relevant results

### 19 — Documentation prose references

- **Source of truth:** `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `DEVELOPMENT.md`
- **Claude Code:** ✅ Documented throughout
- **Gemini CLI:** ✅ Documented throughout
- **Copilot CLI:** ✅ Documented throughout
- **Antigravity CLI:** ✅ `AGENTS.md` pillars 1 and 5 updated in this PR (spec 0058)

### 20 — `.gitignore` carve-outs

- **Source of truth:** `.gitignore`
- **Claude Code:** ✅ `dist-claude-plugin/`, `.claude/settings.local.json`, `CLAUDE.local.md`
- **Gemini CLI:** ❌ No Gemini-specific entries
- **Copilot CLI:** ✅ `.github/copilot/settings.local.json`, `copilot-instructions.local.md`, `dist-copilot-plugin/`
  (spec 0065)
- **Antigravity CLI:** ✅ `dist-antigravity-*/` — covers `dist-antigravity-plugin/<name>/` emitted by
  `build-antigravity-extension.ts` (spec 0063). Already present in `.gitignore` as `dist-antigravity-*/` (added with
  spec 0057 / PR #449).

### 21 — e2e dedicated-account auth flow

- **Source of truth:** `scripts/e2e/auth-<cli>.ts` (the `.sh` forwarding shim was removed), `taskfiles/e2e.yml` →
  `e2e:auth:*`, ADR 0002
- **Claude Code:** ✅ `scripts/e2e/auth-claude.ts` — interactive `claude /login` in `crewrig/e2e-claude:latest`,
  persists `~/.crewrig-e2e/claude/{.credentials.json,.claude.json}` (RW one-shot, RO at scenario time)
- **Gemini CLI:** ✅ `scripts/e2e/auth-gemini.ts` — interactive `gemini` "Login with Google" in
  `crewrig/e2e-gemini:latest`. Persists `~/.crewrig-e2e/gemini/` with `oauth_creds.json`, `settings.json`,
  `google_accounts.json`, `google_account_id`, `installation_id`, `gemini-credentials.json`, `extension_integrity.json`,
  `trustedFolders.json`, `acknowledgments/`, `history/`, `projects.json`, `state.json`, etc. — full `~/.gemini` minus
  the `antigravity*` and `tmp/` subtrees and backup leftovers (`.bak`, `.ori`, `.orig`). Bundle dir is `chmod 0700`.
  Mounted `:ro` at `/run/gemini-creds`; a container-side wrapper copies it to `/home/agent/.gemini` before `exec gemini`
  (see issue #147 §5).
- **Copilot CLI:** ⚠️ `scripts/e2e/auth-copilot.ts` — **guidance-only, no container**. Prints PAT setup steps for
  the test account; scenarios consume `$COPILOT_GITHUB_TOKEN` at run time via `docker run -e`. Nothing persisted under
  `~/.crewrig-e2e/copilot/`. **[GAP-soft]** — empirically justified divergence (see Parity gaps). The e2e runner (#78)
  consumes this asymmetry first-class via `mounts = []` in `tests/e2e/defaults.toml [cli.copilot]`, so no CLI-branching
  is needed in `tests/e2e/run.ts`. When local.toml routes Copilot through Ollama Cloud, `task e2e:auth:ollama` persists
  an Ed25519 keypair under `~/.crewrig-e2e/ollama/` that is mounted RO into the copilot container (see ADR 0002 Decision 8).
- **Antigravity CLI:** ❌ No `scripts/e2e/auth-antigravity.ts` — **[GAP-soft]**. No `crewrig/e2e-antigravity:latest`
  Docker image or e2e auth flow has been defined for Antigravity CLI. Adding e2e coverage is explicitly out of scope for
  spec 0058

### 22 — e2e pillar 01

- **Feature:** e2e pillar 01 — layered context
- **Source of truth:** `tests/e2e/scenarios/01-layered-context/`, ADR 0005
- **Claude Code:** ✅ host-orchestrated probe via `claude -p`; mounts `${CREWRIG_E2E_HOME}/claude` ro; structural +
  LLM-judge assertions
- **Gemini CLI:** ✅ host-orchestrated probe via `gemini -p`; dual `:ro` mounts — `${CREWRIG_E2E_HOME}/gemini` at
  `/run/gemini-creds` (auth bundle) **and** `${HOME}/.gemini` at `/run/gemini-rules` (layered-context rules,
  `[0-6]0_*.md` only); container-side bootstrap copies both into `/home/agent/.gemini` before `exec gemini` (see issue #148
  Decision 5 Revision 2)
- **Copilot CLI:** ✅ host-orchestrated probe via `copilot -p`; mounts `${CREWRIG_E2E_HOME}/copilot` ro
  (auth-copilot.ts currently writes nothing here — scenario soft-skips if the dir is absent)
- **Antigravity CLI:** ❌ No e2e coverage — **[GAP-soft]**. No `crewrig/e2e-antigravity:latest` image or dedicated
  auth flow exists. Out of scope per spec 0058

### 23 — e2e pillar 02

- **Feature:** e2e pillar 02 — cross-tool memory
- **Source of truth:** `tests/e2e/scenarios/02-cross-tool-memory/`, ADR 0005
- **Claude Code:** ✅ MemPalace sidecar (per-run volume); drawer write + read across two short-lived containers
- **Gemini CLI:** ✅ same path
- **Copilot CLI:** ❌ **[GAP-soft]** — `crewrig/e2e-copilot:latest` (`docker/e2e/copilot.Dockerfile`) does not embed
  the `mempalace` CLI, and Copilot CLI ships no MemPalace MCP integration in `artifacts/community/`. Empirical
  reproduction: `docker run --rm crewrig/e2e-copilot:latest which mempalace` → exit 1 (binary absent). Scenario
  excluded via `applies_to = ["claude","gemini"]` until the Copilot image gains a MemPalace surface.
- **Antigravity CLI:** ❌ No e2e coverage — **[GAP-soft]**. Out of scope per spec 0058

### 24 — e2e pillar 03

- **Feature:** e2e pillar 03 — skill build
- **Source of truth:** `tests/e2e/scenarios/03-skill-build/`, ADR 0005
- **Claude Code:** ✅ runs `scripts/build-components.ts --target claude` inside the container; asserts `.claude/`
  populated + first `SKILL.md` has `metadata:` frontmatter
- **Gemini CLI:** ✅ same with `--target gemini` → `.gemini/`
- **Copilot CLI:** ✅ same with `--target copilot` → `.github/`
- **Antigravity CLI:** ❌ No e2e coverage — **[GAP-soft]**. Out of scope per spec 0058

### 25 — e2e pillar 04

- **Feature:** e2e pillar 04 — harness loop
- **Source of truth:** `tests/e2e/scenarios/04-harness-loop/`, ADR 0005
- **Claude Code:** ✅ simulated path (drawer write to `wing=harness-friction` + curator-style search); MemPalace
  sidecar; LLM-judge on the friction summary
- **Gemini CLI:** ✅ same simulated path
- **Copilot CLI:** ✅ same simulated path. **[GAP-soft]** — full interactive `harness-report` skill invocation is not
  yet driven non-interactively from any CLI; the simulation matches what the curator reads and is parity-equivalent for
  v1.
- **Antigravity CLI:** ❌ No e2e coverage — **[GAP-soft]**. Out of scope per spec 0058

### 26 — `idea` skill

- **Feature:** `idea` skill — IDEA lifecycle stage (spec 0066); v1.1.0 added the R15/R16 candidate-designation
  mechanism (spec 0066) — content-only change, no new integration point, build stays symmetric across all
  four CLIs
- **Source of truth:** `artifacts/core/skills/idea/SKILL.md`
- **Claude Code:** ✅ `.claude/skills/idea/SKILL.md` (built by `scripts/build-components.ts --target claude`; row 3
  core path)
- **Gemini CLI:** ✅ `.gemini/skills/idea/SKILL.md` (built by `scripts/build-components.ts --target gemini`; row 3 core
  path)
- **Copilot CLI:** ✅ `.github/skills/idea/SKILL.md` (built by `scripts/build-components.ts --target copilot`; row 3
  core path)
- **Antigravity CLI:** ✅ `.agents/skills/idea/SKILL.md` (built by `scripts/build-components.ts --target antigravity`;
  row 3 core path)

### 27 — User-gate validation backend

- **Feature:** User-gate validation backend (spec 0080, spec 0134, spec 0189) — the `user-validate` skill is the sole
  implementation of the backend-configurable gate protocol (R9); the per-user backend and cross-cutting options
  (translate / pedagogy / illustration / theme) are captured symmetrically by the four `setup-<cli>-interactive.ts`
  entries through the shared `scripts/lib/setup/validation-backend.ts` module (the twin of the
  `configure_validation_backend` helper of the retired `scripts/lib/common.sh`) and persisted to
  `~/.crewrig/validation.conf` — per-user, machine-local, outside the core layer (R15/R16). When cross-cutting options
  are active, a bespoke presentation document is generated honoring translation, pedagogy, and theme; illustrations
  (R14, spec 0189 R4) are embedded as inline base64 data URIs to avoid browser sandbox security blocks.
- **Source of truth:** `artifacts/library/skills/user-validate/SKILL.md`, `scripts/lib/setup/validation-backend.ts`,
  `scripts/setup-*-interactive.ts`, `~/.crewrig/validation.conf`
- **Claude Code:** ✅ built to `dist/library/.claude/skills/user-validate/SKILL.md` (`--target claude`; row 3
  non-`core` tier routing to `dist/<tier>/`), auto-installed to `~/.claude/skills/user-validate/` by the interactive
  setup (row 10, `library` tier); setup opt-in via `configure_validation_backend` → `~/.crewrig/validation.conf`;
  `plannotator annotate <file> --gate --json` detached invocation **verified** (Bash `run_in_background` re-invokes the
  agent on process exit; foreground `sleep` blocked — use `Monitor` for conditional waits); `internal` guaranteed
  floor
- **Gemini CLI:** ✅ built to `dist/library/.gemini/skills/user-validate/SKILL.md` (`--target gemini`; row 3 non-`core`
  tier routing to `dist/<tier>/`), auto-installed to `~/.gemini/skills/user-validate/` by the interactive setup (row 10,
  `library` tier); same setup opt-in → `~/.crewrig/validation.conf`; `plannotator annotate <file> --gate --json`
  detached invocation **not verified** (probed on 0.28.2 — no tool reads a background command's output and nothing
  signals its exit; `internal` used from the start, spec 0134 R5 and spec 0080 R4; see the `[GAP]` in
  `parity-gaps.md`); `internal` guaranteed floor
- **Copilot CLI:** ✅ built to `dist/library/.github/skills/user-validate/SKILL.md` (`--target copilot`; row 3
  non-`core` tier routing to `dist/<tier>/`), auto-installed to `~/.copilot/skills/user-validate/` by the interactive
  setup (row 10, `library` tier); same setup opt-in → `~/.crewrig/validation.conf`;
  `plannotator annotate <file> --gate --json` detached invocation **verified** (`bash` with `mode: "async"`, the
  `shell_completed` notification, then `read_bash`; probed on 1.0.123); `internal` guaranteed floor
- **Antigravity CLI:** ✅ built to `dist/library/.agents/skills/user-validate/SKILL.md` (`--target antigravity`; row 3
  non-`core` tier routing to `dist/<tier>/`), auto-installed to `~/.gemini/config/skills/user-validate/` by the
  interactive setup (row 10, `library` tier; moved there by spec 0123 — under the superseded placement this skill was
  installed but never discovered); same setup opt-in → `~/.crewrig/validation.conf`;
  `plannotator annotate <file> --gate --json` detached invocation **verified** (`run_command` with a small
  `WaitMsBeforeAsync` as a background task, the completion system message, then `manage_task` `status`; probed on
  1.5.23); `internal` guaranteed floor

### 27b — Internal-backend interactive prompt

- **Feature:** Internal-backend interactive prompt (spec 0080 R5) — the `internal` backend realises the gate through a
  structured interactive prompt, never a prose question (preserves spec 0037)
- **Source of truth:** `artifacts/library/skills/user-validate/SKILL.md` (`internal` backend),
  `specs/0134-plannotator-detached-invocation-verified.md` (R6, R7)
- **Claude Code:** ✅ `AskUserQuestion` (confirmed, used across the repo)
- **Gemini CLI:** ✅ `ask_user` (`type: choice`, 2-4 `options`). Evidence: v0.27.0-preview.0 release notes (upstream
  PRs google-gemini/gemini-cli#16988 and google-gemini/gemini-cli#17411) and installed 0.28.2 source
  (`config/config.js:1483`); not probed live (0.28.2 no longer authenticates)
- **Copilot CLI:** ✅ `ask_user` (`requestedSchema` question form). Evidence: `copilot --help` 1.0.123 and real sessions
  on 1.0.88-1.0.97. `--no-ask-user` removes the tool; the gate must then not fall back to a prose question
- **Antigravity CLI:** ✅ `ask_question` (multiple-choice, `options` minItems 2). Evidence: vendor changelog, 16 owner
  conversations and the 1.5.27 binary. Its plain-text hint for trivial yes/no questions does not apply to the
  three-option gate

### 28 — Spec-id reservation

- **Feature:** Spec-id reservation (spec 0112) — `scripts/reserve-spec-id.ts` secures an id before the spec
  file exists (parentless git object pushed under the namespace named by `.crewrig/spec-id-carrier`; the guarantee is
  the remote's create-only compare-and-swap via `--force-with-lease=<ref>:`), and `scripts/check-spec-id-reserved.ts` is
  the pull-request backstop. **CLI-agnostic by construction, so full parity is structural, not asserted:** both are
  plain `git`-only Bash 3.2 scripts (spec 0111) invoked from the shell, with no per-CLI surface, no MCP tool, and no
  forge API — requirement 4 makes forge-independence a requirement, and `AGENTS.md` → *Forge Access* keeps the
  credential the one the contributor already holds for `git`. The behavioural contract each CLI's `spec-author` skill consumes
  (through its bundled `scripts/scaffold-spec.ts`, which runs this tool)
  is the exit code only: `0` secured, `3` allocated-but-unsecured (stdout carries `unsecured-id: true` verbatim), `1`
  genuine failure. **Enforcement is CI-side, not CLI-side:** the `check-spec-id-reserved` capability in
  `ci/capabilities/` (portable, `history-depth: full`, no `tools:` key — git is installed conditionally as
  `command[0]` so the GitLab `debian:stable-slim` job needs no generator change) becomes the GHA job of the same name
  plus the generated `.gitlab-ci.yml` job. **Spec 0112, as amended** (`specs/0112-spec-id-reservation.md`, requirements
  17-21) adds that the `--issue`-only path now reuses an existing per-issue reservation instead of always computing a
  new one.
- **Source of truth:** `scripts/reserve-spec-id.ts`, `scripts/check-spec-id-reserved.ts`, `.crewrig/spec-id-carrier`,
  `ci/capabilities/`, `docs/spec-pr-workflow.md` → *Reserving the spec id*,
  `specs/0112-spec-id-reservation.md`
- **Claude Code:** ✅ consumed by `.claude/skills/spec-author/SKILL.md` (built from
  `artifacts/core/`, row 3 core path)
- **Gemini CLI:** ✅ same contract via `.gemini/skills/spec-author/SKILL.md`
- **Copilot CLI:** ✅ same contract via `.github/skills/spec-author/SKILL.md`
- **Antigravity CLI:** ✅ same contract via `.agents/skills/spec-author/SKILL.md`

### 29 — Tool-boundary git worktree guard

- **Feature:** Tool-boundary git worktree guard (spec 0153; TypeScript since spec 0248) — pre-tool hook intercepting
  prohibited whole-tree git operations in shared ticket worktrees unless an exclusive claim is held. A ticket worktree is
  any `.worktrees/` directory, or a linked worktree whose tree carries `.crewrig/core-paths.txt` (spec 0248 R6, #2566). Phrases match anywhere in the command
  text, so a quoted one is refused too (pass it through a file, `git commit -F`, `--body-file`); the claim tool's `run`
  passes only as a single command without `--ticket`; a tree with uncommitted changes cannot be claimed, so the work is
  committed or the user runs the command in their own terminal. The hook is
  `hooks/worktree-git-guard.ts`, wired as a direct `node` command line by **in-repo absolute path**, never copied to a
  CLI home (spec 0169, the treatment of row 8c); the claim tool it consults is `scripts/worktree-claim.ts`
  (`docs/agent-team-protocol.md`). **Setup rewrites the guard command on every run**, whatever the answer to the
  session-recording question, so an installation wired to the old `bash …/worktree-git-guard.sh` form is migrated
  (that shim was retired in #1344); it writes nothing and leaves the installed command as it is when `node` runs a major
  version below 24, or when `scripts/lib/hook-command.ts` refuses the checkout path (parity gaps below). **Retired
  shims:** `hooks/worktree-git-guard.sh` was a forwarding shim and was removed in #1344, so an installation not yet
  rewritten has no guard until setup re-runs; the `scripts/worktree-claim.sh` shim was removed (see
  `docs/shell-removal.md`). The retired hook shim used to **fail open** without Node.js 24 (exit `0` and one diagnostic
  line, so a fail-closed Copilot CLI `preToolUse` never refused every tool call); the claim entry fails closed, with one
  `Error:` line and exit `1` (or the floor guard's own status), and runs nothing. **Needs Node.js 24 or later when it
  fires**; a Node.js downgraded after setup makes the directly wired guard fail with Node.js's own non-zero status until
  setup is re-run (spec 0243 R30). **Refusal answer (spec 0248 R9,
  #2566):** each CLI is answered in its documented blocking form: exit `2` and standard error for Claude Code and Gemini
  CLI; a `permissionDecision` `deny` object and exit `0` for Copilot CLI, whose command is read from `toolArgs`; a
  `decision` `deny` object and exit `0` for Antigravity CLI. What was not observed live is recorded under *Parity gaps*. **Antigravity CLI allow answer (spec 0248 R39-R42, #1489):** on every allow outcome for an Antigravity
  payload (a `toolCall` object) the guard prints `{"decision": "ask"}` and exits `0`, because `agy` reads an empty
  `PreToolUse` stdout as a fail-closed denial and `ask` defers to its standard permission flow; every other CLI's allow
  stays silent. The runner of the organization hooks (row 8f) gives the same allow answers.
- **Source of truth:** `hooks/worktree-git-guard.ts`, `scripts/worktree-claim.ts`, `scripts/lib/worktree-claim/`,
  `scripts/lib/hook-command.ts`, `scripts/hook-wiring.ts`, `hooks/*-transcript-hooks.json`
- **Claude Code:** ✅ `hooks/claude-transcript-hooks.json` (`PreToolUse` on `Bash`); command
  `node "<abs>/hooks/worktree-git-guard.ts"` on every OS (Git Bash on Windows, row 37)
- **Gemini CLI:** ✅ `hooks/gemini-transcript-hooks.json` (`BeforeTool` on `transcript-git-guard`);
  `node "<abs>/hooks/worktree-git-guard.ts"` on macOS and Linux; on Windows the same text with the absolute path spelled
  out, no token and no `NAME=value` prefix, because PowerShell 5.1 does not expand the project-directory tokens and
  rejects the prefix (row 37c)
- **Copilot CLI:** ✅ `hooks/copilot-transcript-hooks.json` (`preToolUse` hook); same forms as Gemini CLI, under the
  `command` key on Windows. **`preToolUse` is fail-closed**, so a guard that cannot start fails every tool call (see the
  setup guidance under *Parity gaps*)
- **Antigravity CLI:** ✅ `hooks/antigravity-transcript-hooks.json` (`PreToolUse` grouped `run_command` guard — spec
  0153 R4 / spec 0116 R27; fires once per tool step, on `run_command` only; `timeout` 5). macOS and Linux
  `node <abs>/hooks/worktree-git-guard.ts`; on Windows the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/worktree-git-guard.ts`, path unquoted and in forward
  slashes (row 37f), written only where the module finds that surface measured, never otherwise (parity gaps below)

### 30 — Reviewer seat contract

- **Feature:** Reviewer seat contract (spec 0166) — every review pass is attributed to one **reviewer seat** keyed
  `<surface>/<ticket>` on the `specs` / `plan` / `review` surfaces; each verdict carries a `seat:` line, the
  instantiation brief is references-only, and from a seat's second pass the mandatory reading is bounded to the change
  since the revision it last examined. Parity is **uniform, not per-CLI**: every obligation is dischargeable with the
  forge's own CLI and a self-contained brief, so nothing depends on a message bus, a surviving process, a shared memory
  service, or a CLI-exclusive primitive (spec 0166 R19). No CI check observes the contract — spec 0166 → *Out of
  scope* rules one out by name. Spec 0271 (superseding spec 0226 R1-R6) replaced the seated-pass step-3/step-6 exemption
  by the rule that every subagent skips the session-start sweep entirely, which does not change this row's "uniform, not
  per-CLI" parity story: no new CLI-specific path, command, hook, or build output — the edited files (`AGENTS.md`,
  `artifacts/core/rules/60-memory.md`, `docs/reviewer-seat.md`) are either already covered by row 7b's byte-identical
  cross-CLI deployment or read directly from the repo, never CLI-specific.
- **Source of truth:** `docs/reviewer-seat.md` (normative contract); sources
  `artifacts/core/agents/pr-reviewer/AGENT.md`, `artifacts/core/skills/{pr-reviewer,architect}/SKILL.md`
- **Claude Code:** ✅ `.claude/agents/pr-reviewer.md` + `.claude/skills/{pr-reviewer,architect}/SKILL.md`
  (built by `scripts/build-components.ts --target claude`; row 3 core path)
- **Gemini CLI:** ✅ `.gemini/agents/pr-reviewer.md` + `.gemini/skills/{pr-reviewer,architect}/SKILL.md`
  (built by `scripts/build-components.ts --target gemini`; row 3 core path)
- **Copilot CLI:** ✅ `.github/agents/pr-reviewer.md` + `.github/skills/{pr-reviewer,architect}/SKILL.md`
  (built by `scripts/build-components.ts --target copilot`; row 3 core path)
- **Antigravity CLI:** ✅ `.agents/agents/pr-reviewer.md` +
  `.agents/skills/{pr-reviewer,architect}/SKILL.md` (built by
  `scripts/build-components.ts --target antigravity`; row 3 core path)

### 31 — e2e probe A

- **Feature:** e2e probe A — Copilot BYOK model-routing (spec 0194 R8-R11) — differential probe for the upstream
  defect tracked as `github/copilot-cli#4437`: does a `model:` hint in a repository agent declaration break subagent
  routing on a bring-your-own-key session? Copilot-only by construction (`applies_to = ["copilot"]`) — no cross-CLI
  parity is claimed. Skips (records no verdict) unless `tests/e2e/local.toml` declares a backed
  `byok_provider`/`byok_model` pair. Verdict published as a comment on issue #1103 and cited from row 4's gap note
  below.
- **Source of truth:** `tests/e2e/scenarios/05-copilot-model-routing/`, `tests/e2e/lib/probe_a_resolve.ts`,
  `scripts/e2e/publish-probe-verdict.ts`
- **Claude Code:** ❌ N/A — probe is Copilot-only by design
- **Gemini CLI:** ❌ N/A — probe is Copilot-only by design
- **Copilot CLI:** ✅ host-orchestrated three-leg differential probe (control / hint-efficacy / model-bearing) against
  the effective `[cli.copilot]` configuration; lands declarations at the workspace-relative
  `.claude/agents/probe-router/AGENT.md` surface; verdict vocabulary `BUG-PRESENT`|`BUG-ABSENT`|`INDETERMINATE`
- **Antigravity CLI:** ❌ N/A — probe is Copilot-only by design

### 32 — e2e probe B

- **Feature:** e2e probe B — agent-surface consumption (spec 0194 R12-R15) — per CLI, per per-file-layout
  determination of whether `.claude/agents/` repository declarations (nested `<n>/AGENT.md` and flat `<n>.md`) are
  actually consumed. Covers copilot and claude (R12 "at least"; neither Gemini CLI nor Antigravity CLI is a consumer of
  epic #1100's compiled-layout seam, so out of scope). Each cell carries an in-cell session-liveness baseline plus, for
  copilot, one cross-cell control at the only documented user-level layout (`~/.copilot/agents/<n>.md`). Outcomes
  published as a comment on issue #1103 and cited from row 4's `[GAP-confirmation]` note and epic #1100.
- **Source of truth:** `tests/e2e/scenarios/06-agent-surface-consumption/`, `tests/e2e/lib/probe_b_resolve.ts`,
  `tests/e2e/lib/copilot_ephemeral_home.ts`
- **Claude Code:** ✅ two cells (nested, flat), same mechanism as Copilot — no user-level Claude agent layout was
  documented in `docs/` or `artifacts/` when probe B ran, so its cells record `control: in-cell-liveness-baseline-only`
  (weaker attribution); spec 0201 has since named `~/.claude/agents/` in this table's own row 4 and in
  `docs/agent-profile-migration.md`, and the recorded control value stands as the record of that run rather than a
  still-true absence. **Probe B initial run `20260902T154627Z-0d89`** (issue #1103, comment
  [5512320726](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5512320726)) recorded `indeterminate` due to
  expired workstation credentials. **Confirmatory re-run `20260911T181123Z-179e`** (issue #1103, comment
  [5638783943](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5638783943); issue #1139): following
  workstation re-authentication, both cells (`.claude/agents/<n>/AGENT.md` nested and `.claude/agents/<n>.md` flat)
  recorded **`consumed`**, confirming that Claude Code consumes both per-file layouts.
- **Gemini CLI:** ❌ N/A — not a consumer of epic #1100's compiled-layout seam (out of scope)
- **Copilot CLI:** ✅ three cells: nested and flat (recorded, workspace-relative `.claude/agents/`) plus a cross-cell
  control at `~/.copilot/agents/<n>.md` via an ephemeral-home substitution (never the persisted credential bundle);
  outcome vocabulary `consumed`|`not-consumed`|`indeterminate`; a `not-consumed` nested outcome is recorded against row
  4's `[GAP-confirmation]` and against specs/0143-copilot-subagent-model-fallback.md's `## Intent`, without resolving
  the contradiction here. **Probe B run `20260902T154627Z-0d89`** (issue #1103, comment
  [5512320726](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5512320726)): all three cells recorded
  `consumed` — `.claude/agents/` nested, `.claude/agents/` flat, and the documented `~/.copilot/agents/<n>.md`
  surface (the layout `setup` and `manage` install compiled Copilot agents to, rows 10 and 12). Consequence for
  spec 0201 (epic #1100 seam (g)): flattening the compiled Claude Code output does **not**
  remove Copilot's consumption of the `.claude/agents/` surface under either per-file layout — the requirement 8
  shared-read guard of `specs/0143-copilot-subagent-model-fallback.md` remains necessary regardless.
  **Probe of 2026-11-10, Copilot CLI 1.0.109** (issue #1851, standard GitHub-hosted account, agents in
  `.claude/agents/`): Copilot **honors `tools:`** there. `tools: Read, Grep, Glob` exposed `glob`, `grep` and `view`
  (plus Copilot's default `skill` and `sql`) and refused file creation and shell, through the alias table (`Bash`,
  `Read`, `Edit`, `Write`, `Grep`, `Glob`, `WebFetch`, `WebSearch` and `Task`; `Agent` is not an alias and is ignored).
  The same probe saw `model: sonnet`, `model: claude-sonnet-5-5` and `model: claude-sonnet-4.5` each produce a warning
  and a fallback to the session model (row 33)
- **Antigravity CLI:** ❌ N/A — not a consumer of epic #1100's compiled-layout seam (out of scope)

### 33 — Per-agent model-mapping declaration surface

- **Feature:** Per-agent model-mapping declaration surface (spec 0197) — the per-CLI mapping that translates a spec
  0195 capability profile into a target's native fields and prose; read since spec 0198 landed the build-time resolution
  (row 34), and populated against a real declaring source since spec 0200 migrated the 22 core agent sources onto
  `metadata.model:` (docs/agent-profile-migration.md).
- **Source of truth:** `model-mappings/<target>.yml`, `docs/model-mapping-format.md`, `scripts/check-model-mappings.ts`
- **Claude Code:** ✅ frontmatter `model` and `effort`; the shared-read guard `copilot-shared-read` is recorded
  `directed` (spec 0291 R1) with both terms `holds: false`, so every compiled `.claude/agents/<name>.md` carries
  `model:` and no `Run this agent on the <model> model.` sentence: the model has one carrier at a time (spec 0291 R2,
  `resolveItem` in `scripts/lib/model-resolve/resolve-item.ts`), guidance only under a `withheld` guard or for a value
  outside the key's domain. **Verified on Copilot CLI ≥ 1.0.109** (probe of 2026-11-10, issue #1851, standard
  GitHub-hosted account): `model: sonnet`, `model: claude-sonnet-5-5` and `model: claude-sonnet-4.5` each produced a
  warning and a fallback to the session model, a subagent spawned through the `task` tool answered on the session model,
  and every run succeeded. **Residual risk, accepted and unverified (spec 0291 R4):** a bring-your-own-key provider,
  where `github/copilot-cli#4437` was reported (Copilot 1.0.79, Ollama), and an account on which Claude models are
  served. Rollback is one step: `guard.state` back to `withheld` and `copilot-reader-fails-on-unserved-model` back to
  `holds: true`, then rebuild; an organization re-withholds through its own mapping
  (`docs/org-model-mapping-override.md`). **Superseded, without editing those specs:** spec 0143 R8 (its
  BYOK clause, narrowed to a standard account), spec 0197 R30 (second term, now `copilot-reader-fails-on-unserved-model`),
  the word "additionally" in R31, R37 (recorded `withheld`) and the scenario "the shared-read guard is directed", spec 0197 ("stays withheld"), and the statements in spec 0200 that the guard stays `withheld`; R31's withheld clause, R32
  and R35 stay in force
- **Gemini CLI:** ✅ frontmatter `model`/`temperature`/`max_turns`; reasoning ⚠️ out-of-band in `settings.json`
  `modelConfigs.overrides` only, no guidance surface
- **Copilot CLI:** ⚠️ zero offerings, unconfigured by design — the served model lineup is deployment knowledge the
  core layer does not have (spec 0197 R41). On Copilot the declared model, read from `model:` in `.claude/agents/`, is
  **advisory**: the warning fires only on agent invocation, once per invocation, never at startup or discovery
  (evidence: Copilot CLI 1.0.109 probe on 2026-11-11 by the maintainers, two agents with `model: sonnet` in
  `.claude/agents/`; `copilot -p` without an agent gave zero warnings, `copilot --agent <name>` gave exactly one
  `Warning: Custom agent "<name>" specifies model "sonnet" which is not available; using "<session model>" instead`, the
  session model on that account being a Gemini model). Whether Copilot should instead receive a dotted Claude model id
  such as `claude-sonnet-5.5` is out of scope here and tracked in issue #1877. **Honored when served** (Copilot CLI 1.0.112, probe of 2026-11-14, issue #1995): a `task`
  subagent running a personal agent that declares `model: gemini-3.8-flash` answered on that model while the session ran
  on `claude-sonnet-5.5`, and the built-in `explore` subagent ran on a third model, so a declared model that the
  account serves was applied per subagent in this probe (the fallback for an unserved model is the one recorded above,
  not re-tested here)
- **Antigravity CLI:** ⚠️ guidance surface only — no per-agent frontmatter surface exists on this target (spec
  0197 Premise 1). Re-read on `agy` 1.5.9 (issue #1995): the frontmatter of a markdown agent does carry fields
  (`mainAgent`, `subagent`, `hidden`, `inheritMcp`, `commandExecutionPolicy`, `inheritCustomizations`, `tools`; row 7b
  has the context-inheritance one), but none names a model, and the CLI's own migration guide says to drop `model`; the
  statement holds for the model only. Live semantics of `subagent` and `mainAgent` (issue #1867): both default to `true` when omitted;
  `subagent: false` drops the agent from the parent's subagent listing and `invoke_subagent` refuses it, and
  `mainAgent: false` makes `agy --agent <name>` exit with `unknown agent`

### 34 — Build-time resolution of a declared profile against the mapping in force

- **Feature:** Build-time resolution of a declared profile against the mapping in force (spec 0198) — realized against
  the 22 core agent sources migrated onto `metadata.model:` by spec 0200 (`docs/agent-profile-migration.md`); a
  resolution never fails a build (spec 0197 R15), degrading a mapping's unreadable cells and a target's unserved axes to
  drop records on the build's diagnostic stream instead. Since spec 0200, each migrated source's compiled output
  consequently carries: guidance prose naming the resolved alias on Antigravity CLI, a `model:` field on Claude Code
  (since spec 0291; before it, the same guidance prose, which a `withheld` guard still produces) and on Gemini CLI, and
  no change on GitHub Copilot CLI (beyond the `metadata.provenance.version` line every version bump
  reaches).
- **Source of truth:** `scripts/lib/model-resolve.ts` (`resolveAgent`, modules in `scripts/lib/model-resolve/`),
  `scripts/build-components.ts` `buildAgents`, `scripts/check-agent-profiles.ts`
- **Claude Code:** ✅ writes `model:` and `effort:` (frontmatter) while the guard's state is `directed`, which is its
  recorded state since spec 0291 (Copilot CLI ≥ 1.0.109 verified, row 33); the sentence `Run this agent on the <model>
  model.` is then not written, since the model has one carrier at a time. While `withheld`, or for a value outside the
  `model:` key's domain, the model item is directed onto the compiled `description` instead (row 33's guard)
- **Gemini CLI:** ✅ writes `model:`/`temperature:`/`max_turns:` (frontmatter) — re-probed live for Gemini CLI 0.46.0
  (issue #1116, spec 0198 R22) confirming those three keys are accepted; withholds `reasoning` and every tuning knob the
  mapping's out-of-band surface alone names
- **Copilot CLI:** ⚠️ withholds every item — `model-mappings/copilot.yml` declares zero offerings (row 33), so
  every declared axis and knob drops `unsupported-on-cli` in `.github/agents/`. A Copilot reader of `.claude/agents/`
  meets the Claude `model:` there and treats it as advisory (row 33; the dotted-id question is issue #1877)
- **Antigravity CLI:** ✅ writes the model item onto the compiled `description` alone (no frontmatter surface exists on
  this target, row 33); withholds every tuning knob the same way

### 35 — Organization-level override of the mapping in force

- **Feature:** Organization-level override of the mapping in force (spec 0199) — an org-owned
  `model-mappings/<target>.org.yml` beside each core mapping, merged into it inside `mapping_in_force` before row 34's
  resolution runs. Upstream ships all four silent (no offering, no surface, no guard state), so a fresh adopter's
  compiled agent outputs are byte-for-byte unaffected. Because a populated override legitimately changes what a compiled
  agent output contains, the four compiled agent output trees carry the sync policy `regenerable` (not `strict`) — an
  upstream synchronization restores and reports a diverged agent output rather than aborting on it; the compiled skill
  and command trees reach no mapping and stay `strict`.
  **Two-root run (spec 0315 R22, R16):** from an organization config repository, `node crewrig build` and
  `node crewrig setup --cli <name>` read `model-mappings/<target>.org.yml` of the organization directory through the
  overlay table (`overlayPath` of `scripts/lib/setup/org-roots.ts`, injected into `mappingInForce`), never the version
  root's silent placeholder, and merge it over the version root's `model-mappings/<target>.yml` with the merge of spec
  0199 unchanged (its degrade included) for every component they compile from the organization directory. When the
  mapping of the selected CLI declares something (spec 0199 R9), `setup` also recompiles the `library` tier from the
  shipped `artifacts/library/` sources with that mapping, its provenance values recovered from the shipped
  `dist/library` (`scripts/lib/setup/library-provenance.ts`, fail closed before any install), and installs that compile
  instead of the precompiled tier; otherwise the precompiled `dist/library` is installed as it ships. The preflight
  validates the file first (spec 0315 R30), and also refuses what the build could not use safely
  (`scripts/lib/setup/org-mapping-safety.ts`): a duplicate key, a frontmatter item whose key differs from the
  framework mapping's, and a key or value the build would write that is not one plain YAML scalar on one line. Same effect on all four CLIs, no gap (R26); evidence
  `scripts/tests/crewrig-setup-org-mappings.test.ts`, run on Linux and `windows-latest`.
- **Source of truth:** `scripts/lib/model-resolve/merge-mapping.ts` (`mappingInForce`),
  `scripts/check-model-mappings.ts` (pass 3), `scripts/sync-from-upstream.ts` (entry; `scripts/sync-from-upstream.ts`,
  with modules in `scripts/lib/sync-from-upstream/`; Windows evidence: CI step `windows-sync-from-upstream` of the `windows-governance` job, spec 0253
  R27, which spawns only `git`), `scripts/check-core-paths.ts`, `docs/org-model-mapping-override.md`; two-root run:
  `scripts/lib/crewrig-cli/compile.ts` (`recompileLibrary`), `scripts/lib/setup/library-provenance.ts`
- **Claude Code:** ✅ `.claude/agents/` — `regenerable`
- **Gemini CLI:** ✅ `.gemini/agents/` — `regenerable`
- **Copilot CLI:** ✅ `.github/agents/` — `regenerable` (`.github/skills/` stays `strict`, no mapping reaches it)
- **Antigravity CLI:** ✅ `.agents/agents/` — `regenerable`

### 36 — Production-dependency step

- **Feature:** Production-dependency step (spec 0240 R4-R6) — every setup run executes
  `npm ci --omit=dev --workspaces=false` at the repository root, gated on the `package-lock.json` SHA-256 recorded in
  the git-ignored per-checkout stamp `.crewrig-state/production-deps.sha256` (skipped with a named report when
  unchanged; re-run when the hash differs or `node_modules/` is missing; on failure setup aborts with npm's diagnostic
  and removes `node_modules/`). Placed after the TLS offer; the TypeScript step (`scripts/lib/setup/deps-step.ts`) puts
  the spec 0084 custom-CA variables into its own environment, so npm inherits that trust (deviation (l) of spec 0256
  requirement 44; the shell twin ran through `scripts/lib/tls-exec.sh`, retired in #1344). The Node.js floor guard
  (`scripts/lib/node-floor-guard.js`, spec 0240 R1-R3) ships alongside; its first entry point is the
  `task ticket-pickup` Taskfile entry (spec 0244, row 38), which runs it before the tool, and the setup wiring is done
  by spec 0256 (sub-spec F1, #1335): `task setup-<cli>-interactive` runs the guard as its own step before the entry. The lockfile hashed by this step covers only the upstream tiers (`extensions/core/*`, `extensions/library/*`); org extensions are outside the root workspace set (spec 0311).
- **Source of truth:** `scripts/lib/setup/deps-step.ts` (`install_production_dependencies` of the retired `common.sh`),
  `scripts/setup-*-interactive.ts`, `scripts/tests/setup-dependency-step.test.ts`
- **Claude Code:** ✅ `scripts/setup-claude-interactive.ts`
- **Gemini CLI:** ✅ `scripts/setup-gemini-interactive.ts`
- **Copilot CLI:** ✅ `scripts/setup-copilot-interactive.ts`
- **Antigravity CLI:** ✅ `scripts/setup-antigravity-interactive.ts`

### 37 — Windows hook command line

- **Feature:** Windows hook command line — interpreter (spec 0237 R2). Measured 2026-09-30 on Windows 11 Pro 10.0.26200 **ARM64**
  (Parallels VM; GitHub `windows-latest` is x64), Node.js 24.21.0, Git for Windows 2.56.0 installed at
  `C:\Program Files\Git` with `bash`, `sh` and `pwsh` all off `PATH`, Windows PowerShell 5.1 only; CLIs started from a
  Win32-OpenSSH `cmd.exe` session, except Antigravity CLI, started in the interactive console session (it cannot
  authenticate from a key-based SSH logon); Gemini CLI through Vertex AI, Copilot CLI through
  `ollama launch copilot --model glm-5.3-flash:cloud`. Each hook ran `node <probe> record …` and wrote the argv it
  received, its cwd, its environment and its parent-process command lines. Evidence: the per-CLI transcripts in the pull
  request that added this row (case ids below).
- **Source of truth:** `scripts/probe-windows-hook-parsing.ts`, `docs/runbooks/windows-hook-parsing-probe.md`
- **Claude Code:** ✅ **Git Bash**: `"C:\Program Files\Git\bin\bash.exe" -c "<command>"` (which re-execs
  `usr\bin\bash.exe`), hook env `SHELL=C:\Program Files\Git\bin\bash.exe`, `MSYSTEM=UCRT64`; `--debug` log:
  `Using bash path: "C:\Program Files\Git\bin\bash.exe"`, found with `bash` off `PATH` (2.1.285; case I)
- **Gemini CLI:** ✅ **Windows PowerShell 5.1**:
  `powershell.exe -NoProfile -NonInteractive -Command "<command>; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }"`
  (0.61.0; case I). Corroborated by the installed bundle's `getShellConfiguration()`: `%ComSpec%` when it names
  `powershell.exe`/`pwsh.exe`, else `pwsh.exe` on `PATH`, else `powershell.exe`
- **Copilot CLI:** ✅ **Windows PowerShell 5.1**: `"powershell.exe" -nop -nol -c "<command>"` for the entry key
  `command` (case I) and the key `powershell` (case I-ps); the key `bash` never launched — no record, no diagnostic
  (case I-bash) (1.0.89)
- **Antigravity CLI:** ✅ **`cmd.exe`**: `cmd /c "<command>"`; the hook's cwd is `~\.gemini\config` (the directory
  holding `hooks.json`), not the project (1.2.13; case I)

### 37b — Windows hook command line

- **Feature:** Windows hook command line — quoting (spec 0237 R3)
- **Source of truth:** same as row 37
- **Claude Code:** ✅ quoted spaced script path `node "C:/…/sp ace/probe.ts"`: launched (Q0); `"a b"`→`a b` (Q1);
  `'c d'`→`c d` (Q2); `"e\"f"`→`e"f` (Q3); `a^b`→`a^b` (Q4) — POSIX shell quoting
- **Gemini CLI:** ✅ quoted spaced script path: launched (Q0); `"a b"`→`a b`; `'c d'`→`c d`; `"e\"f"`: **not
  launched**, PowerShell `ParserError` `TerminatorExpectedAtEndOfString` (backslash does not escape `"`); `a^b`→`a^b`
  — PowerShell quoting
- **Copilot CLI:** ✅ quoted spaced script path: launched (Q0); `"a b"`→`a b`; `'c d'`→`c d`; `"e\"f"`: **not
  launched**, no record, no diagnostic surfaced; `a^b`→`a^b` — PowerShell quoting
- **Antigravity CLI:** ✅ quoted spaced script path: **not launched**, no record (Q0); `"a b"`→ two arguments `"a`
  and `b"`, quotes kept (Q1); `'c d'`→ `'c` and `d'` (Q2); `"e\"f"`→`"e\"f"` verbatim (Q3); `a^b`→`ab`, caret
  consumed (Q4) — a double-quoted argument does not group

### 37c — Windows hook command line

- **Feature:** Windows hook command line — project-dir variable expansion (spec 0237 R4)
- **Source of truth:** same as row 37
- **Claude Code:** ✅ `CLAUDE_PROJECT_DIR` exported as `C:/crewrig-probe/proj` (**forward slashes**); `"$V"`→value
  (E1); `"${V}"`→value (E2); `"%V%"`→literal `%CLAUDE_PROJECT_DIR%` (E3); `"$env:V"`→`:CLAUDE_PROJECT_DIR` (E4);
  `"${V:-$PWD}"`→value (E5); committed-manifest shape `node "$CLAUDE_PROJECT_DIR/…"`: launched (M); deployed shape
  (absolute path): launched (D)
- **Gemini CLI:** ✅ `GEMINI_PROJECT_DIR` exported as `C:\crewrig-probe\proj`; `"$V"`→`'C:\crewrig-probe\proj'` **single
  quotes included** — the CLI textually replaces the unbraced `$GEMINI_PROJECT_DIR` (and `$CLAUDE_PROJECT_DIR`) with a
  PowerShell-quoted literal before spawning (E1); `"${V}"`→ argument dropped, not substituted (E2); `"%V%"`→literal
  (E3); `"$env:V"`→value (E4); `"${V:-$PWD}"`→`C:\crewrig-probe\proj`, reproduced in 3 sessions, mechanism not
  isolated (E5); committed-manifest shape `node ${GEMINI_PROJECT_DIR}/…`: **not launched**,
  `Cannot find module 'C:\.crewrig-probe\probe.ts'` (M); deployed shape `MEMPALACE_TRANSCRIPT_ENABLED=1 node <abs>`: **not
  launched**, PowerShell `CommandNotFoundException` on `MEMPALACE_TRANSCRIPT_ENABLED=1` (D)
- **Copilot CLI:** ✅ `COPILOT_PROJECT_DIR` **exported** as `C:\crewrig-probe\proj` (with `CLAUDE_PROJECT_DIR`;
  corrects row 9); `"$V"`→ argument dropped (E1); `"${V}"`→dropped (E2); `"%V%"`→literal (E3); `"$env:V"`→value
  (E4); `"${V:-$PWD}"`→dropped (E5); committed-manifest shape `node "${COPILOT_PROJECT_DIR:-$PWD}/…"`: **not
  launched**, no record (M); deployed shape (absolute path): launched (D)
- **Antigravity CLI:** ✅ `ANTIGRAVITY_PROJECT_DIR` not exported (row 9 [GAP] holds on Windows); every syntax arrives
  verbatim with its quotes, e.g. `"$V"`→`"$ANTIGRAVITY_PROJECT_DIR"`, `"%V%"`→`"%ANTIGRAVITY_PROJECT_DIR%"`
  (E1–E5); committed-manifest shape `node .crewrig-probe/probe.ts` (relative): **not launched**, the hook cwd is
  `~\.gemini\config` (M); deployed shape `node <abs> … Stop`: launched, `Stop` received (D)

### 37d — Windows hook command line

- **Feature:** Windows hook command line — path separators (spec 0237 R5)
- **Source of truth:** same as row 37
- **Claude Code:** ✅ backslash script path `node C:\crewrig-probe\kit\probe.ts`: **not launched**, `--debug` log
  `Cannot find module 'C:\crewrig-probe\proj\crewrig-probekitprobe.ts'` (P); backslashes are removed from unquoted
  arguments: `C:\a\b`→`C:ab`, `.\r\x`→`.rx`, `\\srv\s`→`srvs` (P2a–c); `C:/a/b` and `./r/x` unchanged (P2d–e);
  MSYS path conversion when bash spawns `node.exe`: `/c/crewrig-probe/x`→`C:/crewrig-probe/x` (P3a),
  `/x/y:/z`→`X:\y;Z:\` (P3b)
- **Gemini CLI:** ✅ backslash script path: launched (P); every token verbatim — `C:\a\b`, `.\r\x`, `\\srv\s`,
  `C:/a/b`, `./r/x`, `/c/crewrig-probe/x`, `/x/y:/z` (P2a–P3b); no conversion
- **Copilot CLI:** ✅ backslash script path: launched (P); every token verbatim, no conversion (P2a–P3b)
- **Antigravity CLI:** ✅ backslash script path: launched (P); every token verbatim, no conversion (P2a–P3b)

### 37e — Windows Antigravity CLI status line

- **Feature:** Windows Antigravity CLI status line — `statusLine.command` (spec 0243 R18, #1389; guarded form: spec
  0243, #1392). Measured 2026-09-30 on Windows 11 Pro 10.0.26200 **ARM64** (Parallels VM; GitHub
  `windows-latest` is x64), Node.js 24.21.0, **Antigravity CLI 1.2.14** (rows 37–37d measured 1.2.13), with the probe
  of row 37 (byte-identical at `6985e49` and at the branch tip). Each case:
  `install antigravity-statusline --only <id>`, `agy` started interactively in the console session (through a temporary
  `schtasks /it` task) and left up for about 60 s, then `collect` and `restore`; `agy` runs `statusLine.command` on
  every render of its idle start-up screen (8–12 draws per case), so no prompt was needed. Evidence: the measurement
  comment on #1389. The guarded form was measured on 2026-10-01 on the same host and release with a purpose-built marker
  probe (see its caveats below). Evidence: the measurement comment on #1392
  (<https://github.com/crewrig/crewrig/issues/1392#issuecomment-5934346722>).
- **Source of truth:** `scripts/probe-windows-hook-parsing.ts`, `docs/runbooks/windows-hook-parsing-probe.md`,
  `scripts/lib/hook-command.ts`, `scripts/tests/hook-command-matrix.test.ts`,
  `scripts/tests/usage-capture-windows.test.ts`
- **Claude Code:** ➖ not a status-line surface (see rows 37–37d)
- **Gemini CLI:** ➖ not a status-line surface (see rows 37–37d)
- **Copilot CLI:** ➖ not a status-line surface (see rows 37–37d)
- **Antigravity CLI:** ✅ **`cmd.exe`, conforming to row 37b; guarded form holds**
  `[measured: interpreter=cmd.exe; quoting=cmd-no-grouping; planted-binary=planted-runs; caveats=arm64-vm,agy-1.2.14,idle-start-screen,node.cmd-only; guarded-form=node.cmd:real,node.bat:real,node.exe:real; guarded-caveats=arm64-vm,agy-1.2.14,idle-start-screen,one-plant-cwd-only,marker-probe,node.exe-control-two-draws]`
  (quoting `cmd-no-grouping`: a double-quoted argument does not group). **Interpreter:** `agy.exe` →
  `cmd /c "<command>"` (the whole command in one pair of quotes, inner `"` escaped as `\"`) → `node.exe`. **Quoting:**
  `cmd.exe` does not honour `\"`, so a double-quoted argument does not group: `"a b"` → `"a` and `b"` (Q1), the quoted
  spaced script path does not launch (Q0), `^` is consumed (`a^b` → `ab`, Q4). **Working directory:** the directory
  `agy` was started in (`C:\crewrig-probe\proj`, equal to the `cwd` field on stdin); `ANTIGRAVITY_PROJECT_DIR` is not
  set; this differs from the hooks surface, whose cwd is `~\.gemini\config`. **Separators:** a backslash script path
  launches (P) and a forward-slash argument arrives untouched (P2d), with no MSYS conversion. **Security (finding 1 of
  the C1 security review): unsafe.** With `NoDefaultCurrentDirectoryInExePath` unset (the default), a planted `node.cmd`
  in the working directory ran on all 8 draws and the real `node` on none, so a bare `node <abs> <args>` is hijackable
  by any repository the user opens (CWE-427). `scripts/lib/hook-command.ts` therefore never writes the bare form for
  this surface on Windows: it writes the guarded form below, and only in state (e) of spec 0243 R32, when this row and
  the constant's entry record a holding guarded-form result; in every other state it refuses with the single diagnostic
  R32 gives that state. The alternatives (an 8.3 short interpreter path, a generated `.cmd` shim, or the guarded form
  with an 8.3 fallback) were rejected without measurement; spec 0243 records why. stdin carries a JSON object
  (`agent_state`, `context_window`, `conversation_id`, `cwd`, `model`, `session_id`, `transcript_path`, `workspace`,
  …). **Planted-binary result:** a `node.cmd` placed in that working directory ran on every status-line draw and the
  real `node` ran on none. **Caveats** (spec 0243 R31), as the source states them: (1) measured on Windows 11
  Pro 10.0.26200 **ARM64** in a virtual machine, whereas the `windows-usage-capture` CI step of the `windows-tooling` job runs on x64 `windows-latest`
  and only repeats the planted-binary case there; (2) Antigravity CLI **1.2.14**, whereas row 37b was measured on **1.2.13**,
  so the `conforming` verdict compares two versions; (3) `statusLine.command` was observed on the idle start-up screen
  of an interactive `agy` session because the scripted prompt did not reach `agy`: it ran on every draw of that screen
  and no turn was observed; (4) the #1389 bare result was measured with `node.cmd` only and no alternative form, with
  `NoDefaultCurrentDirectoryInExePath` unset (the Windows default), whereas the #1392 measurement planted `node.cmd`,
  `node.bat` and `node.exe` for both the bare and the guarded form. **Guarded form** (spec 0243 R16(c)):
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>`, path unquoted and in forward slashes. `cmd.exe` leaves
  out the current-directory step of its program search when that variable exists (`NeedCurrentDirectoryForExePathW`);
  `set` is a builtin that no file can replace. The `agy` wrapper leaves the `&&` outside any quote run (`%CMDCMDLINE%`:
  `cmd /c "set NoDefaultCurrentDirectoryInExePath=1&& … node C:/crewrig-1392/kit/probe.js DC \"a b\""`), `node` sees
  the value `1` exactly, and arguments behave as above (`"a b"` → `"a`, `b"`). **Guarded-form result:** with a
  `node.cmd`, a `node.bat` or a `node.exe` planted in the working directory, the guarded form ran the real
  `C:\Program Files\nodejs\node.exe` on every draw (11, 7 and 9 draws) and the planted one on none, while the
  bare-`node` controls ran the planted one on every draw (12, 9 and 2 draws). **Guarded-form caveats** (spec 0243
  R31), as the source states them: (1) Windows 11 Pro 10.0.26200 **ARM64** in a virtual machine, whereas
  `windows-latest` is x64; Antigravity CLI **1.2.14**, the release of the first measurement of this row; Node.js 24.21.0;
  (2) `statusLine.command` was observed on the idle start-up screen only, as on #1389, and no turn was observed; (3) one
  plant was present per run, in the surface's working directory only, and nothing was planted earlier on `PATH`; (4) the
  measurement used a purpose-built marker probe, not the probe of spec 0237, which hides the value of
  `NoDefaultCurrentDirectoryInExePath`, and the parent command line was captured from inside `cmd.exe` through
  `%CMDCMDLINE%`, because `wmic` is no longer present on the host; (5) the `node.exe` bare control drew twice in 60 s,
  against 7 to 12 draws for every other case, and the cause was not investigated. **Propagation** (spec 0243 R35,
  intended): the variable is inherited by `node`, by the prior status-line command the shim hands to `%ComSpec%`, and by
  every process either launches, so none of them finds a program in the current directory without a path. A prior
  command that relied on that lookup was exposed to the same hijack. Setup says so in its install and rewrite messages
  when the marker records a non-empty `priorStatusLineCommand`; recovery: name that program by an explicit path in the
  prior command. **Not covered** (spec 0243 R36): the guard closes the implicit current-directory step of the `cmd.exe`
  search only. It does not close a `PATH` that itself names the current directory: a `.` entry, an empty entry, a
  relative entry, or an entry the user can write that comes before the real `node`. The module never reads, rewrites or
  judges `PATH`; recovery: remove such an entry, which is machine configuration outside setup's writes.

### 37f — Windows Antigravity CLI hooks surface

- **Feature:** Windows Antigravity CLI hooks surface — guarded form (spec 0243 R33, #1392). Measured
  2026-10-01 on Windows 11 Pro 10.0.26200 **ARM64** (Parallels VM; GitHub `windows-latest` is x64), Node.js 24.21.0, **Antigravity
  CLI 1.2.14**, with a purpose-built marker probe instead of the probe of row 37. Each run: one candidate planted in
  `~\.gemini\config`, the entries written to `~\.gemini\config\hooks.json`, one `Stop` event fired by a non-interactive
  `agy --print` in the console session (through a temporary `schtasks /it` task, the method of row 37), then restore.
  Evidence: the measurement comment on #1392 (<https://github.com/crewrig/crewrig/issues/1392#issuecomment-5934346722>).
- **Source of truth:** `scripts/lib/hook-command.ts`, `scripts/tests/hook-command-matrix.test.ts`,
  `scripts/tests/usage-capture-windows.test.ts`
- **Claude Code:** ➖ not an Antigravity CLI surface (see rows 37–37d)
- **Gemini CLI:** ➖ not an Antigravity CLI surface (see rows 37–37d)
- **Copilot CLI:** ➖ not an Antigravity CLI surface (see rows 37–37d)
- **Antigravity CLI:** ✅ **`cmd.exe`, conforming to row 37b; guarded form holds**
  `[measured: interpreter=cmd.exe; quoting=cmd-no-grouping; planted-binary=planted-runs; caveats=arm64-vm,agy-1.2.14,stop-print-console,one-plant-cwd-only,marker-probe; guarded-form=node.cmd:real,node.bat:real,node.exe:real; guarded-caveats=arm64-vm,agy-1.2.14,stop-print-console,one-plant-cwd-only,marker-probe]`. **Interpreter
  and quoting:** as row 37b; `agy` wraps the command as `cmd /c "<command>"` with each inner `"` escaped as `\"`, as on
  the status line (row 37e), and the `&&` of the guarded prefix stays outside any quote run. **Working directory:**
  `~\.gemini\config` (`C:\Users\<user>\.gemini\config`), the directory holding `hooks.json`, in every record: row 37
  recorded it under Antigravity CLI 1.2.13 (case I), and this measurement confirms it under 1.2.14. It is the user's own
  configuration directory, not a repository, so a plant there needs write access to the user's home. The exposure is
  lower than on the status line; it is not a reason to keep the bare form. **Planted-binary result (bare form):** with a
  `node.cmd`, a `node.bat` or a `node.exe` planted there, the bare `node` ran the planted one on each `Stop` firing. **Guarded-form
  result:** the guarded form `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>` ran the real
  `C:\Program Files\nodejs\node.exe` on each firing (3 of 3), and `node` saw the value `1`. **Caveats** (spec 0243
  R33: those of R31, with R33's exceptions stated), as the source states them: (1) Windows 11 Pro 10.0.26200 **ARM64**
  in a virtual machine, whereas `windows-latest` is x64; Antigravity CLI **1.2.14**; Node.js 24.21.0; (2) the surface
  was fired once per run by `Stop`, from a non-interactive `agy --print` in the console session, the method of row 37,
  which replaces R31's idle start-up screen caveat; (3) one plant was present per run, in the surface's working
  directory only, and nothing was planted earlier on `PATH`; (4) the measurement used a purpose-built marker probe, not
  the probe of spec 0237, which hides the value of `NoDefaultCurrentDirectoryInExePath`, and the parent command line was
  captured from inside `cmd.exe` through `%CMDCMDLINE%`, because `wmic` is no longer present on the host. R31's two-draw
  `node.exe` control is a status-line observation and is not a caveat of this row. **Wiring:** rows C2 and C3 write this
  surface on Windows only through `scripts/lib/hook-command.ts`, in the guarded form, and no row writes it while the
  hooks entry is in a state other than (e) of spec 0243 R32. The propagation (R35) and the `PATH` limit (R36) of row 37e
  apply here unchanged: every process a guarded hook launches inherits the variable, and a `PATH` that names the current
  directory is not covered.

### 37g — Windows extension hook command lines

- **Feature:** Windows extension hook command lines — plugin-root tokens (spec 0258 R17, R21, #1601). **NOT MEASURED
  on any of the four (CLI, Windows) cells.** Rows 37–37f measured project-directory tokens (`CLAUDE_PROJECT_DIR`,
  `${GEMINI_PROJECT_DIR}`), never the plugin-root tokens or Antigravity's plugin-relative path, so no cell of this row
  claims the command line launches. The command lines below are the forms the builders now emit: the switch pull request
  (spec 0258 PR S2) points the `hello-world` and skeleton manifests at the `.ts` hooks
  (`node "${extensionRoot}/hooks/<hook>.ts"`, one source, four targets) and deleted the three hook shell scripts, so no
  built extension names a `.sh` hook. The quotes keep a root that holds a space whole under the POSIX and PowerShell
  parsers of row 37b; whether each CLI expands its token on Windows, and the Antigravity working directory a
  plugin-relative path resolves against (row 37f measured `~\.gemini\config` for the hooks file's own directory, not a
  plugin's), is exactly what is unmeasured. The example hooks only echo a payload, so an unmeasured cell cannot lose
  user data; a hook that does real work SHALL NOT ship on an unmeasured cell (spec 0258 R21). Owner of the obligation:
  spec 0258; the measurement, run on the maintainer's Windows machine with `scripts/probe-windows-hook-parsing.ts`, is
  tracked by issue #1601 and replaces this row. Parity: the four CLIs consume the same hook source
  (`extensions/core/hello-world/hooks/*.ts`); the Copilot CLI user-scope install also places a skill's whole directory,
  `scripts/` included (`scripts/lib/setup/tier-install.ts`, issue #1850, spec 0258).
- **Source of truth:** `extensions/core/hello-world/hooks/prompt-logger.ts`,
  `extensions/core/hello-world/hooks/shell-logger.ts`, `extension-skeleton/hook/hooks/logger.ts`,
  `scripts/tests/extension-hooks-differential.test.ts`, `scripts/probe-windows-hook-parsing.ts`
- **Claude Code:** ❓ **NOT MEASURED** — target form `node "${CLAUDE_PLUGIN_ROOT}/hooks/<hook>.ts"` (Git Bash on
  Windows, row 37); whether `${CLAUDE_PLUGIN_ROOT}` expands in a plugin hook command on Windows is open (#1601).
- **Gemini CLI:** ❓ **NOT MEASURED** — target form `node "${extensionPath}/hooks/<hook>.ts"` (Windows PowerShell 5.1,
  row 37); whether Gemini CLI expands `${extensionPath}` there is open (#1601); row 37c recorded that it does not expand
  `${GEMINI_PROJECT_DIR}`.
- **Copilot CLI:** ❓ **NOT MEASURED** — target form `node "${COPILOT_PLUGIN_ROOT}/hooks/<hook>.ts"` (Windows
  PowerShell 5.1, `command` key, row 37); whether `${COPILOT_PLUGIN_ROOT}` expands there is open (#1601).
- **Antigravity CLI:** ❓ **NOT MEASURED** — target form the plugin-relative `node "hooks/<hook>.ts"` (`cmd.exe`,
  rows 37 and 37e). On a `win32` build host (`ctx.platform`) the builder writes the guarded line
  `set NoDefaultCurrentDirectoryInExePath=1&& node "hooks/<hook>.ts"` (`GUARDED_PREFIX` of
  `scripts/lib/hook-command.ts`; spec 0258 R17), because `cmd.exe` looks a bare `node` up in the working
  directory before `PATH` (CWE-427); on every other platform the line stays the bare form. Row 37f measured that prefix
  holding in front of an **unquoted absolute** script path; the working directory of an Antigravity **plugin** hook and
  the behaviour of the **quoted plugin-relative** remainder `node "hooks/<hook>.ts"` under `cmd.exe` stay **NOT
  MEASURED** (#1601), and the guard applies whichever directory it is.

### 38 — Ticket-pickup ownership check

- **Feature:** Ticket-pickup ownership check (spec 0244) — before any branch, spec id, or worktree for a ticket, the
  agent (through the `spec-author` skill's bundled `scripts/scaffold-spec.ts`, which wraps the pickup check and the id
  reservation, and by hand before a new spec) runs one forge-agnostic tool that determines the owner from the forge assignment record (first taker since last
  free), self-assigns a free ticket, repairs displacements without ever emptying the set, and fails closed (exit codes
  `0`/`1`/`2`/`3`/`4`/`5`, `docs/ticket-ownership.md`). Parity is **uniform, not per-CLI**: the same command on every
  CLI, no hook, no CLI-exclusive primitive. Forge sub-note — GitHub: `gh api` timeline `assigned`/`unassigned` events,
  `POST`/`DELETE …/assignees`; GitLab: `glab api` assignment system notes parsed under a fail-closed grammar,
  `PUT assignee_ids`; Gitea: `tea api` timeline `type: "assignees"` entries, dedicated `POST`/`DELETE …/assignees`
  where the server exposes them, else add-only / remove-only `PATCH`.
- **Source of truth:** `scripts/ticket-pickup.ts`, `scripts/lib/ticket-ownership.ts`, `scripts/lib/forge-assignment.ts`,
  `docs/ticket-ownership.md`, `artifacts/core/skills/spec-author/SKILL.md`,
  `docs/agent-team-protocol.md`
- **Claude Code:** ✅ `task -x ticket-pickup -- --issue <N>` (fallback: `node scripts/lib/node-floor-guard.js`, then
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ticket-pickup.ts --issue <N>` as two separate steps,
  never chained with `&&` — some CLIs' Windows shell is PowerShell 5.1, row 37) run through the CLI's shell tool;
  reached through `AGENTS.md` (row 7e entry points) and the compiled `spec-author` skill
  (`.claude/skills/spec-author/SKILL.md`)
- **Gemini CLI:** ✅ `task -x ticket-pickup -- --issue <N>` (fallback: `node scripts/lib/node-floor-guard.js`, then
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ticket-pickup.ts --issue <N>` as two separate steps,
  never chained with `&&` — some CLIs' Windows shell is PowerShell 5.1, row 37) run through the CLI's shell tool;
  reached through `AGENTS.md` (row 7e entry points) and the compiled `spec-author` skill
  (`.gemini/skills/spec-author/SKILL.md`)
- **Copilot CLI:** ✅ `task -x ticket-pickup -- --issue <N>` (fallback: `node scripts/lib/node-floor-guard.js`, then
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ticket-pickup.ts --issue <N>` as two separate steps,
  never chained with `&&` — some CLIs' Windows shell is PowerShell 5.1, row 37) run through the CLI's shell tool;
  reached through `AGENTS.md` (row 7e entry points) and the compiled `spec-author` skill
  (`.github/skills/spec-author/SKILL.md`)
- **Antigravity CLI:** ✅ `task -x ticket-pickup -- --issue <N>` (fallback: `node scripts/lib/node-floor-guard.js`,
  then `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ticket-pickup.ts --issue <N>` as two separate steps,
  never chained with `&&` — some CLIs' Windows shell is PowerShell 5.1, row 37) run through the CLI's shell tool;
  reached through `AGENTS.md` (row 7e entry points) and the compiled `spec-author` skill
  (`.agents/skills/spec-author/SKILL.md`)

### 39 — OS service management

- **Feature:** OS service management (spec 0252, [ADR 0019](adr/0019-windows-per-user-service-task-scheduler.md))
  — the two per-user MemPalace daemons (ChromaDB, MCP HTTP), each with install / start / stop / status / uninstall,
  per-user scope, no administrator elevation. **macOS**: launchd LaunchAgents under `~/Library/LaunchAgents`, loaded
  with `launchctl load -w`. **Linux**: systemd user units under `~/.config/systemd/user`, driven with
  `systemctl --user`. **Windows**: one Task Scheduler per-user task per daemon (`\CrewRig\mempalace-…`), registered
  with `schtasks /XML` from `config/windows/`. The service layer is shared: the four CLIs reach the same daemon, so **no
  CLI column differs**. Gaps are recorded only with evidence (ADR 0019 *Measurements*, `MEASURE:` lines of the
  `windows-service-task` job on `windows-latest`, runs 37984532681, 37989182023, 37991291835). **Measured:** on Windows
  the Task Scheduler does not restart a task through `RestartOnFailure` (nothing within 240 s); a repeating one-minute
  time trigger with `IgnoreNew` restarts it 25 to 58 s after its action process ends, so the restart floor on Windows is
  one minute (launchd and systemd restart in 3 to 10 s) and there is no finite restart count; reading a task's state
  through the COM interface takes 0.4 to 0.6 s once the PowerShell child keeps `PSModulePath` (18 s without it; 5 s
  bound asserted, spec 0252); `EnginePID` equals the launcher PID, so the owner verdict works; `/End` ends the
  whole daemon tree. **Unverified:** launcher console window on a desktop session (hosted runner has none); token file
  protected by the user-profile ACL instead of mode 0600; survival of the daemon after an external kill of the launcher
  alone, on any of the three operating systems; the run of the lifecycle without administrator rights. The curator skill
  registers the calendar-triggered harness-curator job (spec 0258), which is not a supervised daemon: on Linux a
  systemd user timer (the former crontab entry is no longer written), on macOS a launchd agent with a calendar interval,
  on Windows a Task Scheduler task with a weekly or daily calendar trigger and no `/Run`; the entry is
  `artifacts/library/skills/harness-curator/scripts/schedule-curator.ts`, run with `node`. Since #2581 its modules ship with the
  skill (`scripts/schedule/`), so the job installs from any CLI's installed copy with no CrewRig checkout, on the four CLIs
  alike; there is one job per machine, which names the copy that installed it last.
- **Source of truth:** `scripts/lib/service/` (service module, three backends), `config/launchd/`, `config/systemd/`,
  `config/windows/`. Entry points: `scripts/{start,stop,status}-chroma-server.ts` (migrated in PR C). The Windows start
  path and the Windows PID-file stop path run in CI only through the stand-in legs of the `windows-chroma-trio` step of the `windows-services` job (a
  compiled `chroma.exe` stand-in and a process tree), not against a real ChromaDB; the POSIX paths run against the real
  binary in the Bash oracle. MCP daemon entry points (migrated in PR D): `scripts/{status,stop}-mcp-server.ts`,
  `scripts/switch-mempalace-http.ts`, `scripts/uninstall-mcp-daemon.ts`; `status` gains a `task:` line on Windows and
  the `windows-mcp-daemon` step of the `windows-services` job asserts the owner verdicts VERIFIED and USURPED, the `task:` line, the 5 s bound and the
  uninstall against the real Task Scheduler. PR E entry points (entries): `scripts/repair-mempalace-http.ts`,
  `scripts/doctor-mempalace.ts`; `doctor-mempalace` gains a fourth section, *4. Background service mechanism*, on
  Windows only (informational, never changes the exit status; `schtasks.exe` presence, the task-creation policy read
  without creating a task and reported UNDETERMINED when it cannot be read, and registered, running and last result for
  the two CrewRig tasks), and the `windows-doctor-repair` step of the `windows-services` job runs it against the real Task Scheduler and runs the
  repair verbs through `scripts/tests/repair-windows.test.ts` (`repair-verbs.test.ts` is POSIX only)
- **Claude Code:** ✅ Shared daemon, identical on every OS above; no Claude Code-specific surface
- **Gemini CLI:** ✅ Shared daemon, identical; no Gemini CLI-specific surface
- **Copilot CLI:** ✅ Shared daemon, identical; no Copilot CLI-specific surface
- **Antigravity CLI:** ✅ Shared daemon, identical; no Antigravity CLI-specific surface

### 40 — e2e harness

- **Feature:** e2e harness — Windows cell (spec 0261 R21, ticket #1342) — the scenarios that drive a Linux container
  (`tests/e2e/scenarios/01-layered-context/` through `07-*`, the container-backed auth flows) on Windows. **[GAP-hard]**
  parity gap, evidence: the `windows-latest` runner cannot run Linux containers; the harness's Windows proof covers only
  the entries that need no container (the TypeScript runner, libraries and probe resolvers).
- **Source of truth:** `tests/e2e/run.ts`, `.github/workflows/`, spec 0261 R21
- **Claude Code:** ❌ container-driven scenarios not run on Windows (no Linux containers on `windows-latest`)
- **Gemini CLI:** ❌ same
- **Copilot CLI:** ❌ same
- **Antigravity CLI:** ❌ same

### 41 — e2e harness

- **Feature:** e2e harness — real-CLI run status (spec 0261 R22, ticket #1342) — the scenarios and probes against
  real accounts are proven by a manual owner run after the switch to TypeScript. **Status: `not requested yet`.** Cells
  not measured are named, not claimed: no scenario × CLI cell and no probe (A, B, C) has been run against a real
  account on the TypeScript harness.
- **Source of truth:** `tests/e2e/run.ts`, `scripts/probe-*.ts`, spec 0261 R22
- **Claude Code:** ❌ not measured — not requested yet
- **Gemini CLI:** ❌ not measured — not requested yet
- **Copilot CLI:** ❌ not measured — not requested yet
- **Antigravity CLI:** ❌ not measured — no e2e coverage (row 21)

### 42 — Hook command naming a missing script file

- **Feature:** Hook command naming a missing script file (spec 0266 R9, ticket #1344) — after the Class B shells
  `hooks/{mempalace-transcript,usage-capture,worktree-git-guard,antigravity-statusline-shim}.sh` are deleted
  (`antigravity-statusline-shim.sh` is deleted by #1344 slice 4; the other three go with the library retirement of spec 0266),
  a legacy installed `bash <path>.sh` line names a file that no longer exists until setup is re-run (it rewrites the
  line to `node "<path>.ts"`; `scripts/tests/hook-legacy-rewrite-without-shim-files.test.ts`). What each CLI does with
  such a line is not measured here; no cell below is a measurement.
- **Source of truth:** `scripts/tests/hook-recognition-without-shim-files.test.ts`,
  `scripts/tests/hook-legacy-rewrite-without-shim-files.test.ts`, row 29
- **Claude Code:** ❓ **NOT MEASURED** — #1717.
- **Gemini CLI:** ❓ **NOT MEASURED** — #1717.
- **Copilot CLI:** ❓ **NOT MEASURED** — only repo evidence: its `preToolUse` is fail-closed, so a missing guard
  script fails every tool call (see the row 29 [GAP] note on the guard registration); transcript and usage-capture lines
  unmeasured, tracked in #1717.
- **Antigravity CLI:** ❓ **NOT MEASURED** — #1717.

### 43 — Skill preload from an agent definition

- **Feature:** Skill preload from an agent definition (spec 0269 R9/R10, ticket #1726) — whether an agent definition
  can load a named skill at start, so the AGENT.md sentence "read the skill once at the start" could be dropped for that
  CLI. **Evidence** (vendor pages read 2026-12-25, none observed in a run): Claude Code injects the full content of
  each skill named in subagent frontmatter `skills:` (<https://code.claude.com/docs/en/sub-agents>, *Preload skills
  into subagents*); Copilot CLI's changelog gives custom agents a `skills` field that loads skill content at startup
  (1.0.22, 2026-04-09, <https://github.com/github/copilot-cli/blob/main/changelog.md>), which its configuration
  reference does not list; Gemini CLI validates local agent frontmatter with a strict schema in `agentLoader.js`
  (0.28.2: `name`, `description`, `display_name`, `tools`, `model`, `temperature`, `max_turns`, `timeout_mins`) and
  `docs/core/subagents.md` lists no `skills` key; Antigravity CLI's `skills` key lists paths of customizations the
  agent depends on and states no preload (<https://antigravity.google/docs/subagents>). **Decision:** KEEP the
  instruction in every AGENT.md and emit no field (#2376): two CLIs document preload and two do not, so the sentence
  would have to stay, and the field would need a new source key and a per-CLI emitter mechanism, which spec 0269
  excludes.
- **Source of truth:** `artifacts/*/agents/*/AGENT.md`, `scripts/lib/build-components/emit-agents.ts`
- **Claude Code:** ✅ `skills:` documented upstream, not verified here
- **Gemini CLI:** ❌ strict schema, no `skills` key (`agentLoader.js`, 0.28.2)
- **Copilot CLI:** ✅ `skills` field in the changelog (1.0.22), not verified here
- **Antigravity CLI:** ❓ a `skills` key of dependency paths, preload not stated

### 44 — Subagent usage attribution

- **Feature:** Subagent usage attribution (spec 0271 R10, R11, ticket #1728) — since a subagent runs no session-start
  sweep and no `usage-task set`, its usage records must resolve to the orchestrator's ticket through the parent's
  session declaration (channel 4) or the worktree/branch channel (channel 3). **Evidence** (real fixtures derived by the
  real adapters, then resolved with `resolveAttribution`; `scripts/tests/usage-attribution-channels.test.ts`, describe *subagent
  attribution*): Claude Code `2.1.x-subagents` yields a subagent record (`agentId` `agent-fixture01`) whose
  `identity.sessionId` equals the main record's, so the parent's session declaration covers it; Copilot CLI
  `assistant-usage-events` yields a sub-agent row (`agent_id` `agent-fixture-77`) with the same `session_id` as the
  parent, covered the same way; Gemini CLI `subagent-jsonl` yields a subagent record with its own session id
  (`gemini-sub-fixture-001` against `gemini-parent-fixture-001`) and `projectRoot` `unknown`, so the parent declaration
  does NOT cover it and the record resolves only through the worktree/branch channel from the capturing process's cwd;
  Antigravity CLI `statusline-payload` yields one `session-cumulative` record with no subagent identity, so subagent
  usage is folded into the parent session and covered by its declaration. **Decision:** no CLI fails both channels, so
  no subagent keeps a declaration call and no asymmetry is introduced; Gemini CLI's coverage is conditional on the
  subagent's capture running inside the ticket worktree or branch (the Pre-Edit Guard requires one), see *Parity gaps*.
- **Source of truth:** `scripts/lib/usage-capture/adapters/{claude-code,gemini-cli,copilot-cli,antigravity}.js`,
  `scripts/lib/usage-capture/attribution.js`, `scripts/tests/usage-attribution-channels.test.ts`,
  `docs/usage-attribution.md`
- **Mode B (organization repository, spec 0319):** the `task usage:*` and `node scripts/usage-*.ts` forms named in this row are served from an organization directory as `node crewrig usage <subcommand>` (for example `node crewrig usage task set --channel protocol`), run from the pinned archive; a checkout of the framework keeps the `task` form, and every message names the form that exists where it runs (spec 0319 R2, R11).
- **Claude Code:** ✅ parent session declaration covers the subagent (same `sessionId`, proven by test)
- **Gemini CLI:** ⚠️ worktree/branch channel only (own session id, `projectRoot` unknown)
- **Copilot CLI:** ✅ parent session declaration covers the sub-agent row (same `session_id`)
- **Antigravity CLI:** ✅ parent session declaration covers it (`session-cumulative`, no separate subagent record)

### 45 — Pre-push guard (native git hook)

- **Feature:** Pre-push guard (spec 0279, ticket #1763) — an opt-in native git hook, `.githooks/pre-push`, that runs the
  changeset-selected fast tier of the CI checks through `task ci:pre-push` before `git push` sends anything. It is
  enabled per clone with `task ci:hooks-install` (local `core.hooksPath` only; repository setup never enables it) and is
  documented in [`docs/pre-push-guard.md`](pre-push-guard.md). The hook is plain git, so the four CLIs are
  symmetric: Claude Code, Gemini CLI, Copilot CLI and Antigravity CLI all trigger it whenever they run `git push`, with
  no per-CLI wiring, script or hook file. **Decision:** no CLI integration point exists for it, so no row cell carries a
  CLI-specific mechanism and no asymmetry is introduced. **Escape hatch:** `git push --no-verify` skips the hook; CI stays
  authoritative and the hook is a convenience, not a gate. Floors: Node 24 and Task 3.54.
- **Source of truth:** `.githooks/pre-push`, `scripts/ci-pre-push.ts`, `taskfiles/ci.yml`
- **Claude Code:** ✅ native `git push` runs the hook; no CLI wiring
- **Gemini CLI:** ✅ native `git push` runs the hook; no CLI wiring
- **Copilot CLI:** ✅ native `git push` runs the hook; no CLI wiring
- **Antigravity CLI:** ✅ native `git push` runs the hook; no CLI wiring

### 46 — Worker and coordinator settings profiles

- **Feature:** Worker and coordinator settings profiles (spec 0305, ADR-0025 O2, ticket #1988) — two committed settings
  files that slim the fixed context of a worker session (denied harness tools, excluded personal rules, hidden web
  agents and skills, bundled skills off), passed explicitly at launch and never applied to a user's own sessions.
  Documented in [`docs/worker-profile.md`](worker-profile.md) and [`docs/claude-allowlist.md`](claude-allowlist.md).
  **Decision:** Claude Code only in this change; the other three CLIs get no equivalent, with the ADR-0025 *CLI parity*
  evidence recorded per cell. Evidence for Gemini CLI and Antigravity CLI is weaker than for Claude Code and Copilot CLI.
- **Source of truth:** `artifacts/core/claude-profiles/`, `scripts/lib/setup/cli-claude.ts` (`rules.homeDirs` and the
  `home-dirs` step, independent of the keep-existing-rules answer), `scripts/tests/claude-profiles.test.ts`
- **Claude Code:** ✅ `~/.crewrig/claude-profiles/{worker,coordinator}.settings.json` installed by
  `setup-claude-interactive.ts` (`install_dir`, link/copy duality); applied with `claude --settings <file>
  --strict-mcp-config --mcp-config <json>`; nothing is written under `~/.claude/`. First-call input 73,071 → 41,548
  (committed profile alone) and 37,433 with the adopter-local allowlist, on the owner's home
- **Gemini CLI:** ⚠️ no equivalent shipped. `GEMINI_CLI_SYSTEM_SETTINGS_PATH` is read in `settings.js` (source reading
  of 0.28.2), **not probed**; the probe was refused with `IneligibleTierError` (`UNSUPPORTED_CLIENT`, `free-tier`),
  re-confirmed on 2026-11-15 for an individual free-tier account only (issue #1995; a paid, Workspace or API-key account
  is untested). Rules are enrolled per file in `context.fileName` (row 7b). Follow-up F8 of ADR-0025
- **Copilot CLI:** ⚠️ no equivalent shipped. `--no-custom-instructions` is all-or-nothing, AGENTS.md included
  (49.0k → 22.6k, ADR-0025 probe C2); no per-file exclusion found. Follow-up F8
- **Antigravity CLI:** ⚠️ no equivalent shipped, but a carrier exists. `agy -p` is authenticated now and `agy --settings`
  takes settings.json keys, none of which excludes a rule (not found, not probed). `agy --agent <name>` with a
  `mainAgent: true` agent that sets `inheritCustomizations: false` took a probe session from 15,074 to 3,900 first-call
  input tokens (4,306 with worker tools), wholesale and workspace-scoped (issue #1995, row 7b; ADR-0025 appendix, probes
  A4 and A4b). The worker agent itself is not shipped; follow-up proposed in the ADR appendix

> **Cross-reference — CI-engine × capability axis (spec 0047, ADR-0012).** The
> CI-engine × CI-capability axis is a *different* axis from the CLI × feature
> matrix above and is self-documented by its own source of truth:
> [`ci/capabilities/`](../ci/capabilities/), normatively described
> by [`docs/ci-reference-format.md`](ci-reference-format.md). This row is a
> **voluntary cross-reference for discoverability**, not a triggered CLI-matrix
> obligation — `ci/` does not appear on the *CLI Matrix Maintenance* literal
> trigger list. Consult the reference, not this matrix, when adding or
> mapping a CI engine.
>
> **GitLab pipeline generator (spec 0048).** The GitLab pipeline is **derived**
> from that reference, not hand-authored: `scripts/build-ci.ts` reads
> `ci/capabilities/` and emits one GitLab job per *portable* capability
> into [`.gitlab-ci.yml`](../.gitlab-ci.yml) at the repo root (job key ==
> capability id; `requires:` → `image`/`before_script`/`GIT_DEPTH`; `env:` → `variables:`; `command:`
> → `script:`). Engine-specific capabilities are skipped with no placeholder
> (spec 0048 R4); the GitHub Actions workflows under `.github/workflows/` are
> **not** generated (spec 0048 R5). `scripts/build-ci.ts --check` runs in this
> repo's own CI (`.github/workflows/build.yml` job `gitlab-ci-check`, itself a
> contract-described portable capability) and fails on any drift between the
> committed `.gitlab-ci.yml` and a fresh derivation. `scripts/build-ci.ts` is a
> `scripts/build-*` entry and therefore on the *CLI Matrix Maintenance*
> trigger surface; this entry satisfies that obligation. GitLab has no tier logic
> (spec 0287 R26), so its `rules:changes` for `ratchet` and `lint-typescript` apply on every
> merge request; the gap is recorded as a `[GAP]` of `parity-gaps.md` (issue #2475).
>
> **CI agentic surface (spec 0050).** The agentic layer over the CI machinery
> — the new `gitlab-ci` knowledge skill (`artifacts/core/skills/gitlab-ci/`,
> with a seven-file `references/` corpus and two offline check scripts), the
> `ci-configurator` agent generalised to be engine-aware (retired since, #2375:
> the method is in the `github-actions` and `gitlab-ci` skills), and a
> `ci-parity` agent (retired since, #2375: the method that operates
> `scripts/check-ci-parity.ts` and reconciles drift is
> `docs/runbooks/ci-drift-check.md`) — rides the **existing generic component-build
> mechanisms** with full three-CLI parity: the skill ships through the generic
> skill-build (row 3, including `propagate_skill_resources` for its
> `references/` and `scripts/`). **No new CLI mechanism row is created** — these are
> ordinary `artifacts/core/**` components that `scripts/build-components.ts`
> compiles symmetrically to `.claude/`, `.gemini/`, and `.github/`. The agentic
> surface only **composes** the spec-0048 generator (`build-ci.ts`) and the
> spec-0049 harness (`check-ci-parity.ts`); it introduces no CLI-specific
> integration point. This paragraph discharges the `artifacts/**`
> CLI-matrix-update obligation for spec 0050. Since issue #2568 the methods of
> the CI agents are also reachable without an agent: in the references of the
> `github-actions` skill and in `docs/runbooks/ci-drift-check.md`.
>
> **CI execution speed (spec 0147).** The former monolithic `check-components`
> capability (one job, ~85 sequential steps) is decomposed into focused,
> parallel, changeset-gated capabilities in `ci/capabilities/`, each with
> its own `paths:` trigger filter and a `changeset-gated: true` marker. On both
> engines a job runs only when a changed file matches its `paths:` set (GitLab
> `changes:`; GitHub Actions the `ci-job` runtime path gate, spec 0283 R6). Heavy
> groups (e.g. `e2e`) declare a `manual` trigger so they are `when: manual` /
> `workflow_dispatch` on non-`main` runs while staying enforced on push to
> `main`. Cached groups declare a `cache:` block (the key-derivation *need*:
> which files + env vars feed the key); `scripts/build-ci.ts` derives the GitLab
> `cache:key:files` mechanism and `scripts/check-ci-parity.ts` asserts semantic
> key agreement with the GitHub Actions `hashFiles(...)` inputs. A portable
> `path-ownership` capability with no `paths:` filter runs
> `scripts/check-path-ownership.ts` on every change on both engines (spec 0147 R11-R20): it evaluates every tracked file, reads ownership from the
> `pull-request` `paths:` sets of `ci/capabilities/` at check time, and
> fails closed when a file is neither owned nor listed in
> `ci/path-ownership-exemptions.txt` (or the optional organization overlay
> `ci/org/path-ownership-exemptions.txt`). It needs no base ref, so it replaces
> the former run-time fail-safe (a roughly 40-minute full suite whenever a
> changed file fell outside every `paths:` set) with a seconds-long static
> check. The full suite survives as `changeset-coverage`, an exhaustive run
> declared with the neutral `scheduled` (daily, on `main`) and `manual` trigger
> kinds and never on a pull request: it executes the commands of every
> `changeset-gated` capability through `scripts/ci-changeset-coverage.ts`,
> computes no diff and resolves no base ref (so the `CI_BASE_REF` capability
> `env` is gone). The engines realise the two kinds differently: GitHub Actions
> hosts the job in the dedicated `.github/workflows/changeset-coverage.yml`
> (`on.schedule` plus `workflow_dispatch`), GitLab CI emits a
> `$CI_PIPELINE_SOURCE == "schedule"` rule followed by `when: manual`, with the
> pipeline schedule itself an operational prerequisite kept outside the
> pipeline file. Its regression test runs on every pull request through the
> separate `changeset-coverage-test` capability. This
> paragraph discharges the `ci/` CLI-matrix-update obligation for spec 0147, as amended. The same change untracks `.claude/scheduled_tasks.lock`
> (a Claude Code runtime lock, now git-ignored): no Claude Code integration
> point is added or altered, so no matrix row changes for it.
>
> **test-wiring stray scan moved to the owning jobs (spec 0170).**
> The `test-wiring` capability no longer keeps a cache. It drops `cache:`,
> `cache-guard: false` and `requires.history-depth: full` (and, on GitHub
> Actions, `fetch-depth: 0` and the `actions/cache` step), because
> `scripts/check-test-strays.ts` formerly ran only `bash -n` over the test suites and
> executed none. The runtime stray check moved into the job that already runs
> each suite: every suite command is declared as
> `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-cache-guard.ts --stray-scan -- bash scripts/tests/<suite>` (the form of that period, retired with the shell suites)
> in `ci/capabilities/`, in the hand-authored GitHub Actions steps and,
> through `scripts/build-ci.ts`, in `.gitlab-ci.yml`, so both engines run it
> identically. `scripts/check-ci-parity.ts` unwraps only the generated
> `--cache-dir` layer, so a missing scan on either engine is a parity failure,
> and `scripts/check-stray-scan-wiring.ts` (run by `path-ownership`) fails a
> suite command declared without the scan. Five cached capabilities gain
> `scripts/ci-cache-guard.ts` in their `cache.files`, so a later edit of the
> scan invalidates their markers. This paragraph discharges the `ci/`
> CLI-matrix-update obligation for spec 0170; it replaces the
> paragraph that spec 0157 added for the former per-suite verdict cache.
>
> **Usage tracking, end to end (spec 0212).** Rows 8, 8c, 8d, 11 and 11b
> describe the usage-capture wiring and commands CLI by CLI. How those pieces
> fit together is explained in the
> [usage architecture overview](usage-overview.md), and how a person switches
> capture on and off on each CLI, reads the dashboard, and removes the data is
> explained in the [usage guide](usage-guide.md). This entry adds links only;
> the rows, their verdicts, and their evidence are unchanged.
>
> **Multi-runtime `requires.runtime` (spec 0242).** `requires.runtime` in
> `ci/capabilities/` now optionally accepts a list, not only a bare
> scalar: a portable capability whose command genuinely needs more than one
> language runtime declares each entry. The `mempalace` capability is the
> first to do so (`requires.runtime: [python@3.12, node@24]`) because it
> gained a TypeScript client-reuse test (issue #1370) alongside its existing
> python3-based test scripts. The FIRST entry still becomes the GitLab
> derivation's Docker `image:` — unchanged for every other capability, which
> still declares a bare scalar — and any further entry is installed alongside
> it via `before_script` (`scripts/build-ci.ts`'s new
> `secondary_runtime_install_lines()`), mirrored on the check side by
> `scripts/check-ci-parity.ts`'s validity rule 6 and Arm 1 requirement check.
> This is an engine-neutral widening of the CI-capability-reference schema: it
> introduces no CLI-specific surface (no Claude Code, Gemini CLI, Copilot
> CLI, or Antigravity CLI integration point) and changes no existing
> capability's generated behavior. `scripts/build-ci.ts` is a
> `scripts/build-*` entry and therefore on the *CLI Matrix Maintenance*
> trigger surface; this paragraph discharges that CLI-matrix-update
> obligation for spec 0242.
>
> Spec 0262 requirement 16 made `scripts/{check-model-mappings,check-agent-profiles,check-ci-parity,check-spec-id-reserved,build-ci,ci-cache-guard,ci-changeset-coverage,reserve-spec-id}.sh` forwarding shims to their TypeScript twins (`<name>.ts`); spec 0266 (#1344, slice 6) removed those shims, and every caller runs `node scripts/<name>.ts` directly. No row above changes.

## Parity gaps

The following features exist for one CLI but not the other. Each gap is a
candidate follow-up issue. **Do not fix them in this ticket.**

- [GAP] Copilot CLI model-mapping offerings (row 33) — `model-mappings/copilot.yml` declares zero offerings by design:
  the model lineup actually served to GitHub Copilot CLI is deployment knowledge (a GitHub-routed deployment and a
  bring-your-own-key deployment reach disjoint sets), not something the core layer can name without reproducing the
  silent routing failure of `github/copilot-cli#4437`. Empirical reproduction: probe run `20260902T153919Z-0aa9` of
  issue #1103, verdict `BUG-PRESENT`, plus the unknown BYOK lineup recorded in the live-verification research report
  (issue #1111 comment 5523492666). Spec 0197 R42 states the condition a later amendment must meet to lift this.
- [GAP-confirmation] Bring-your-own-key guard (row 33) — spec 0291 lifted the `copilot-shared-read` guard on a probe
  of a standard GitHub-hosted account (Copilot CLI 1.0.109, issue #1851). It does not cover a bring-your-own-key provider,
  where `github/copilot-cli#4437` was reported (Copilot 1.0.79, Ollama), nor an account on which Claude models are served.
  The maintainer accepted the residual risk (spec 0291 R4); an adopter on such a provider re-withholds through
  `model-mappings/claude.org.yml` (`docs/org-model-mapping-override.md`), and the rollback is `guard.state: withheld`
  with `copilot-reader-fails-on-unserved-model` back to `holds: true`. Lifted by a probe on a bring-your-own-key
  provider.
- [GAP-confirmation] Antigravity CLI agent `tools` allowlist (row 4c) — lifted by spec 0291 (issue #2049): the
  build now writes a `tools` line for every Antigravity agent, mapped from `metadata.tools` or, when absent, the vendor's
  all-tools line. Residual risk: the names are pinned to `agy` 1.5.9 (probed 2026-11-15). A renamed tool fails loudly at
  agent start, but a name that becomes a silent no-op does not (`grep_search`, `find_by_name`, `list_dir` and
  `read_url_content` already are), so the table must be re-probed on each Antigravity CLI bump; no automatic check exists.
  `skill` has no Antigravity name and is dropped with a `tools-drop … no-equivalent-on-cli` record.
- [GAP-confirmation] Copilot CLI agent `tools` names for `skill` and `message` (row 4c) — no Copilot name exists in
  <https://docs.github.com/en/copilot/reference/custom-agents-configuration> (primary aliases `execute`, `read`,
  `edit`, `search`, `agent`, `web`, `todo`) nor in <https://docs.github.com/en/copilot/concepts/agents/about-agent-skills>
  (read 2026-11-14), which lists skill discovery paths and no allowlist name; no user-level, hook-level or
  alternative-path mechanism was found. The build omits both with one `tools-drop … no-equivalent-on-cli` per agent and
  fails when nothing else remains (spec 0291 R29). Lifted by a documented name or a probe on a named ticket;
  a name is not guessed.
- [GAP-confirmation] Gemini CLI agent `tools` name for `message` (row 4c) — <https://geminicli.com/docs/reference/tools/>
  lists no tool that sends a message to a parent agent (`complete_task` returns the result and ends the mission, so it is
  not mapped) and <https://geminicli.com/docs/core/subagents/> (read 2026-11-14) states only that a subagent reports back
  on completion. Omitted with one `tools-drop … no-equivalent-on-cli` per agent (spec 0291 R29). Lifted by a
  documented name or a probe on a named ticket.
- [GAP-confirmation] Antigravity CLI generic subagent `self` (row 4e) — its name is stated by `agy changelog`, its
  description is read from the text embedded in `agy` 1.6.3 (2026-12-23), and no run observed it. `define_subagent` is a second route to a
  generic subagent. Lifted by an observed run on a named ticket.
- [GAP] Antigravity CLI per-agent model frontmatter surface (row 33) — no per-agent `model:` field exists on this
  target; `model-mappings/antigravity.yml` states its declination on the guidance surface instead. Empirical
  reproduction: `agy --help`, `agy models`, `~/.gemini/antigravity-cli/settings.json`, and ten on-disk documentation
  files read in full, none naming a per-agent model field (spec 0197 Premise 1).

- [GAP] CI workflow — missing for Gemini CLI, and for Claude Code since `.github/workflows/claude.yml` was removed by issue #2321.
- [GAP] GitLab CI, `ratchet` and `lint-typescript` — GitLab filters both by `rules:changes` on every merge request, with no tier guard. GitHub runs them only where the change touches their `paths:` at the tiers `draft` and `ready` (spec 0287 R25, R28, R36) and unconditionally at `full`, `queue` and `push`; only the GitLab push pipeline runs them unfiltered. Recorded in spec 0238 R13 and in the ADR-0021 amendment of 2026-12-19 (issue #2475). The other portable Linux capabilities that gain `paths:` in the same change get `rules:changes` too; that is ordinary path parity, outside this gap.
- [GAP, CLOSED — spec 0183, issue #1008] Plugin/extension build script — was present for Claude Code
  (`scripts/build-claude-plugin.ts`), missing for Gemini CLI. `node scripts/build-extension.ts --target gemini` (spec 0173)
  is the render-side symmetric counterpart (row 13); `scripts/release-package-extension.ts` (spec 0183;
  `scripts/release-package-extension.ts` is a forwarding shim to it) is the RELEASE-artifact-packaging counterpart,
  since Claude's own release path never needed one — its plugin is installed via the marketplace mechanism (row 14),
  not a published archive. Left recorded here as history rather than deleted outright: the
  extensions-are-consumed-in-place framing was the reason no path existed, and this row is where a future reader would
  look for it.
- [GAP] In-repo workspace settings file — present for Claude Code (`.claude/settings.json`), missing for Gemini CLI
  (settings live only in `~/.gemini/settings.json`).
- [GAP] `.gitignore` carve-outs — Claude-specific entries (`dist-claude-plugin/`, `.claude/settings.local.json`,
  `CLAUDE.local.md`) have no Gemini equivalents (e.g., a `.gemini/settings.local.json` analog).
- [GAP] Top-level entry point file — `CLAUDE.md` lives at the repo root; `GEMINI.md` only appears inside extensions
  (no repo-root `GEMINI.md`).
- [GAP] Slash commands — Copilot CLI has no user-definable slash-command file format. CrewRig commands compile as
  user-invocable skills under `.github/skills/` (same workaround Claude uses). Same trade-off, documented and accepted.
- [GAP, CONTRADICTED on Windows — spec 0237] Project-dir env var — recorded as "Copilot does not export a
  `$COPILOT_PROJECT_DIR`". On Windows 11 ARM64 Copilot CLI 1.0.89 **does** export it, set to the session cwd (row 37c,
  measured transcript). macOS and Linux have not been re-measured, so the gap is kept open for them only.
  `hooks/mempalace-transcript.ts` (spec 0247) still extracts the workspace path from the hook stdin JSON payload and
  falls back to `$PWD`, which is correct either way.
- [GAP-confirmation] Repo-level Copilot agent layout — the public Copilot reference only documents the user-level
  `~/.copilot/agents/` directory. CrewRig adopts `.github/agents/<name>.md` by parallelism with the skills layout;
  implementers must verify loading behavior and downgrade to a hard `[GAP]` if the path is rejected. **Probe B run
  2026-09-02 (spec 0194 R12-R15, issue #1103, comment
  [5507202742](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5507202742)):** all five cells (copilot
  nested/flat/cross-cell-control, claude nested/flat) recorded `indeterminate` — neither CLI session established
  (unrelated environment issues, not a defect in the probe), so no cell reached `consumed` or `not-consumed`. This gap
  stays a `[GAP-confirmation]`; a re-run with working sessions for both CLIs is needed to resolve it, and to ground epic #1100's
  compiled-layout seam.
- [GAP-confirmation] Copilot agent provenance carrier — CrewRig currently emits the same `metadata.provenance` YAML
  block in `.github/agents/<name>.md` that it emits for Claude. Copilot CLI's tolerance for non-standard frontmatter
  keys is undocumented; if Copilot rejects the block (as Gemini CLI 0.42.0 did, see issue #54), migrate Copilot agents
  to the same HTML-comment carrier used by Gemini. Follow-up ticket to be filed.
- [GAP-soft] e2e pillar 02 (cross-tool memory) for Copilot CLI — the `crewrig/e2e-copilot:latest` image does not embed
  the `mempalace` CLI (`docker/e2e/copilot.Dockerfile` installs only Node, `gh`, and `@github/copilot`; verified via
  `docker run --rm crewrig/e2e-copilot:latest which mempalace` → exit 1) and no MemPalace MCP wiring ships in
  `artifacts/community/` for Copilot. The scenario excludes Copilot via `applies_to = ["claude","gemini"]` in
  `tests/e2e/defaults.toml`. Re-evaluate when either the Copilot image gains the `mempalace` binary or a MemPalace MCP
  integration appears for Copilot.
- [GAP-soft] e2e pillar 04 (harness loop) full interactive leg — the scenario currently uses the simulated path
  (direct drawer write to `wing=harness-friction`, curator-style search) for all three CLIs. The fully interactive path
  that drives the `harness-report` skill end-to-end through the CLI's slash-command surface is not yet supported
  non-interactively from any CLI. The simulated path is parity-equivalent for v1: it writes the same drawer shape the
  skill would write and the curator reads the same lane regardless of the writer's identity.
- [GAP-soft] e2e auth flow for Copilot CLI (spec 0194 R1-R7, issue #1103) — `auth-claude.ts` and `auth-gemini.ts`
  persist a credential via a fresh, **interactive container login**; `auth-copilot.ts` instead **passes through** the
  workstation's own already-authenticated `~/.copilot/config.json` (copied to `~/.crewrig-e2e/copilot/config.json`,
  mounted read-write at `/home/agent/.copilot`), alongside the pre-existing env-var PAT (`$COPILOT_GITHUB_TOKEN` /
  `$GH_TOKEN`) and Ollama Cloud keypair paths. `e2e_auth_ready` (`scripts/e2e/lib/auth-common.ts`) recognizes all four.
  Empirical evidence for why no interactive container login exists is captured in `docs/adr/0002-e2e-auth-flow.md`
  Decision 4: the `crewrig/e2e-copilot:latest` image lacks `libsecret`, so the upstream desktop-keychain path is
  unavailable, and the documented plaintext-fallback device-flow adds login friction without scenario-coverage gain over
  the passthrough. Re-evaluate if a scenario ever needs a credential distinct from the developer's own workstation
  session.
- [GAP] Copilot CLI subagent model routing on BYOK/Ollama (row 4) — on a BYOK provider (e.g. Ollama), spawning a
  repo-level Copilot custom agent as a `task`-tool subagent **silently fails**
  (`Agent completed but produced no response.` / `Model '...' not found on provider ... (HTTP 404)`) when the session
  model differs from the subagent's default. Root cause: the **default subagent-model routing** (flight
  `copilot_cli_gpt_5_4_for_subagents` in `~/.copilot/config.json`) and hardcoded `model:` hints in repo agent files.
  Solution: `scripts/build-components.ts` omits hardcoded `model:` frontmatter from the two compiled agent surfaces
  GitHub Copilot CLI reads, `.claude/agents/` and `.github/agents/` — since spec 0200 migrated the 22 core agent
  sources onto `metadata.model:`, 22 `.gemini/agents/*.md` files carry a `model:` field
  (docs/agent-profile-migration.md), so the claim no longer holds tree-wide and is narrowed to the surfaces this hazard
  actually reaches. Workaround if using custom agent files: pass `model: <session-model>` explicitly to the `task` tool
  call. Tracked upstream at `github/copilot-cli#4437`. **Remove this note when the upstream fix lands.** **Probe A run
  2026-09-02 (spec 0194 R8-R11, issue #1103, comment
  [5506957758](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5506957758)): `INDETERMINATE` /
  `surface-not-read-or-session-broken`** — Copilot CLI 1.0.82 via the Ollama Cloud BYOK path; the run did not
  discriminate because the BYOK session itself never established (an unrelated Ollama-client write-path regression
  against the read-only credential mount, not the routing defect this note tracks). This note stays **in force** per R11
  (an `INDETERMINATE` verdict neither discharges nor re-dates it); a re-run on a working BYOK session (or a
  `COPILOT_GITHUB_TOKEN`-backed provider) is needed for a discriminating verdict. **Probe B run
  `20260902T154627Z-0d89`** (spec 0201, epic #1100 seam (g), issue #1103, comment
  [5512320726](https://github.com/crewrig/crewrig/issues/1103#issuecomment-5512320726)): all three Copilot cells
  recorded `consumed` for the `.claude/agents/` surface — nested, flat, and the documented `~/.copilot/agents/`
  surface — confirming the shared-read hazard this note tracks holds on **both** compiled per-file layouts. Flattening
  the compiled Claude Code output to `.claude/agents/<name>.md` (spec 0201) therefore does **not** retire this note or
  the requirement 8 shared-read guard of `specs/0143-copilot-subagent-model-fallback.md`; neither the Copilot
  emission nor that guard changes, and both remain necessary regardless of per-file layout.
- [GAP] MemPalace layered wake-up (row 7g) — MemPalace's `MemoryStack.wake_up()` (`L0–L3`) is exposed by the Python
  library and the `mempalace` CLI (`wake-up`) but is **absent from the agent-facing MCP tool surface** on the installed **3.12.0**
  (pinned `>=3.12.0,<3.13`; re-verified on 3.12.0 against the 47-tool registry, issue #2344). Unlike the gaps above,
  this is **not** a cross-CLI asymmetry: all four CLIs share the one MCP surface (row 7d), so the gap is uniform across
  them. The **MemPalace: MCP only** rule in `artifacts/core/rules/60-tools.md` forbids reaching it ad-hoc, and the
  deterministic session-start sweep (`artifacts/core/rules/60-memory.md`; its budget is in
  `docs/mempalace-wakeup-budget.md`) is its bounded substitute. Candidate follow-up: an upstream request to expose the
  wake-up through MCP (consent-gated, out of scope for spec 0069).

<!-- Antigravity CLI gaps (spec 0058) -->

- [GAP] Settings template in `config/` (row 6) — Antigravity CLI writes settings directly to
  `~/.gemini/antigravity-cli/settings.json` via `setup-antigravity-interactive.ts`; no `config/antigravity/` repo
  template is defined. Same pattern as Gemini CLI's row-7 gap.
- [GAP] In-repo workspace settings file (row 7) — Antigravity CLI reads from `~/.gemini/antigravity-cli/settings.json`
  only; no `.agents/settings.json` analog written to the project tree.
- [GAP] Project-dir env var (row 9) — no `$ANTIGRAVITY_PROJECT_DIR` is injected. Since spec 0116 the project path is
  read from the hook payload's `workspacePaths[0]`, with the git root and `$PWD` as fallbacks. Evidence: a captured hook
  payload carries `workspacePaths`; no env var appears in any handler's environment.
- [GAP] Workspace-level hook discovery (row 8) — the vendor documents a per-workspace customization root (`.agents/`
  at the repository root) alongside the global one, but a manifest registered there **did not fire**. Evidence: two
  `agy --print` runs from a `git init`-ed workspace containing `.agents/hooks.json`, with a handler that appends its
  stdin to a log, produced no log entry; the identical manifest at `~/.gemini/config/hooks.json` fired `PreInvocation`,
  `PostInvocation` and `Stop` on the next run. `setup-antigravity-interactive.ts` therefore deploys only to the global
  root. Whether the per-workspace root fails in every configuration or only in the probed one (headless, single prompt,
  freshly initialized repository) is not established.
- [GAP-soft] Duplicate agent names across discovery roots (rows 4, 10) — Antigravity CLI does **not** de-duplicate an
  agent name discovered at two roots at once: `agy agents` lists it **twice**. Neither copy shadows the other and the
  CLI does not refuse the pair. Evidence: one probe sentinel installed simultaneously at `~/.gemini/config/agents/` and
  `~/.gemini/agents/`, listed twice while its unique-named siblings at the same two roots were each listed once (`agy` 1.1.11,
  2026-08-11, two runs; `docs/runbooks/antigravity-discovery-probe.md`). No shipped component is
  affected since the one `library` agent, `harness-curator`, was retired (#2375). An organization agent installed by
  both the Gemini and the Antigravity setup is: both files are one component rendered for two CLIs, so the only effect
  is a doubled line in the listing.
- [GAP-confirmation] Two agent-discovery instruments, and they disagree (rows 4, 10) — `agy agents` enumerates agents
  from **all three** candidate roots (`~/.gemini/antigravity-cli/agents/`, `~/.gemini/config/agents/`,
  `~/.gemini/agents/`), in both the flat and the directory shape. A forced-choice prompt in the same session, against
  the same sentinels, reports only those under `~/.gemini/config/` as available. The two are not contradicting each
  other about facts — the subcommand reads a registry, the prompt measures what the assistant can reach in a session
  — but a discovery claim resting on `agy agents` alone rests on the more permissive of the two. The first probe on
  issue #761 concluded from `agy agents` alone that the application-data root "is a discovery location"; that conclusion
  is instrument-dependent and is corrected here. `~/.gemini/config/agents/` is the only root that satisfies both
  instruments, which is why spec 0123 R2's single documented root is the right target under either reading. Evidence:
  `agy` 1.1.11, 2026-08-11, two reproducible runs; `docs/runbooks/antigravity-discovery-probe.md`.
- [GAP] CI workflow (row 18) — `agy --print` is confirmed non-interactive (exit 0; output:
  `Pong! How can I help you today?`), but no published GitHub Action (analogous to `anthropics/claude-code-action`)
  exists for Antigravity CLI. Evidence: `gh api /repos/antigravity-labs/agy-code-action` → HTTP 404;
  `gh api /users/antigravity-labs` → HTTP 404; `gh search repos "agy-action"` — no relevant results.
- [GAP-soft] e2e dedicated-account auth flow (row 21) — no `scripts/e2e/auth-antigravity.ts` or
  `crewrig/e2e-antigravity:latest` Docker image has been defined. Adding Antigravity CLI e2e coverage is explicitly out
  of scope per spec 0058.
- [GAP-soft] e2e pillar 01 — layered context (row 22) — no Antigravity CLI e2e container or scenario variant exists.
  Out of scope per spec 0058.
- [GAP-soft] e2e pillar 02 — cross-tool memory (row 23) — no Antigravity CLI e2e container or scenario variant
  exists. Out of scope per spec 0058.
- [GAP-soft] e2e pillar 03 — skill build (row 24) — no Antigravity CLI e2e container or scenario variant exists. Out
  of scope per spec 0058.
- [GAP-soft] e2e pillar 04 — harness loop (row 25) — no Antigravity CLI e2e container or scenario variant exists.
  Out of scope per spec 0058.
- [GAP] Usage-capture granularity (rows 8c, 11b) — Antigravity usage records are `session-cumulative`, never
  `per-request` or per-subordinate-agent, and have no backfill (spec 0206 R22/R23); the statusline payload is the only
  usage-bearing channel. Evidence, each link independent: (1) no hook payload carries a token or model field — the
  vendor's `~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md`, read field by field (#1167
  triage); (2) the per-conversation store the `transcriptPath` points at is sqlite whose payload columns are opaque
  protobuf blobs with no shipped `.proto` — no field could be tied to a token count with confidence (#1167, #1169);
  (3) telemetry is outbound-only (`enableTelemetry`, internal `AnalyticsService`) and the binary carries no `OTEL_*`
  string, so no local exporter exists (#1167); (4) an independent empirical reproduction with commands and outputs on
  upstream feature request
  [google-antigravity/antigravity-cli#366](https://github.com/google-antigravity/antigravity-cli/issues/366) (open, no
  maintainer decision as of 2026-09-24): [comment of
  2026-07-31](https://github.com/google-antigravity/antigravity-cli/issues/366#issuecomment-5140583537) —
  `agy --output-format=json --print=…` yields a print-mode `usage` object only, `--log-file` holds no `token`/`usage`
  field, the `conversations/*.db` protobuf blobs locate one of five known token counts, `OTEL_*` variables produce
  nothing. Revisit when #366 ships.
- [GAP] Windows checkout paths the usage-capture command line cannot carry (rows 8c, 37–37f; spec 0243 R17–R18, as amended) — refused by `scripts/lib/hook-command.ts` with a diagnostic naming the character and the path, and no
  write, never a command line that cannot launch or that would launch the wrong program. A Windows checkout path holding
  whitespace or one of `& | < > ^ % ( )` cannot be wired where the target interpreter is `cmd.exe` and the path must
  stay unquoted, because a double-quoted argument does not group there (row 37b): both Antigravity CLI surfaces,
  `statusLine.command` (row 37e) and the hooks surface (row 37f), which receive the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>` of #1392. Only the checkout path is judged: the `&&`
  and `=` of the guarded prefix belong to the template. Claude Code, Gemini CLI and Copilot CLI keep the path in double
  quotes, which their interpreters group (row 37b), so a path with a space works for them; `"`, `$`, a backtick, a
  backslash, a carriage return and a newline are refused for every CLI. macOS and Linux are unaffected. Residual (spec
  0243 R36): the guarded form closes only the implicit current-directory step of the `cmd.exe` search, on both surfaces.
  A `PATH` that itself names the current directory — a `.` entry, an empty entry, a relative entry, or an entry the
  user can write that comes before the real `node` — still lets a planted `node` run, and the module never reads,
  rewrites or judges `PATH`. Recovery: for a refused path, move the checkout to a path without the refused character;
  for the residual, remove such an entry from `PATH`, which is machine configuration outside setup's writes.
- [GAP] R12 missing-dependency diagnostic visibility (row 8c; spec 0243 R37–R38) — the diagnostic line of
  spec 0243 R12 does not reach the user on every wired CLI. Copilot CLI shows no notice: the line reaches only
  `~/.copilot/logs/process-*.log`. Gemini CLI in interactive mode shows only a generic
  `Hook(s) [<name>] failed for event AfterModel` notice and hides the diagnostic text behind the F12 debug drawer, and
  in both modes `AfterModel` fires once per streamed chunk, so the notice or the line repeats within one turn. Evidence:
  the macOS probe of 2026-10-01 ([#1398](https://github.com/crewrig/crewrig/issues/1398#issuecomment-5935751970)). The
  gap is latent while spec 0243 R11 holds, because no entry point imports a third-party package and no firing takes the
  R12 path. The first change that adds such an import must close it or record per-CLI evidence under spec 0243 R38.
  Per-CLI detail: `docs/usage-capture.md` → *Exit status and blocking*.
- [CLOSED] Usage mirror on Windows (row 8d; spec 0253, closed by issue
  [#1515](https://github.com/crewrig/crewrig/issues/1515)) — the detached spawn at the end of `onWrite` in
  `scripts/lib/usage-store/mirror.js` now runs `process.execPath` on `scripts/lib/usage-store/mirror.js --from-write`
  (spec 0253 as amended for the target by spec 0319 R12; no shell, no `bash`, `windowsHide: true`),
  with an `error` listener attached before `unref()` and a `try`/`catch` around the call, so a failed spawn never
  changes the write outcome; the pending marker is the recovery. Proved on Linux and on `windows-latest` (step
  `windows-usage-wrappers` of the `windows-services` job) by `scripts/tests/usage-mirror-spawn.test.ts`, which runs with no `bash` on `PATH`. `scripts/usage-mirror.sh` was removed in #1344.
- [GAP] Windows: a real MemPalace is unverified, every flow is verified against a fake package (rows 11, 16; spec 0253
  R23 and R27, as amended) — the four history importers
  (`scripts/import-{claude,gemini,copilot,antigravity}-history.ts`) and `scripts/prune-transcripts.ts` reach MemPalace
  through a Python interpreter with `mempalace` installed, and no Windows run installs the real package or touches a
  real palace. The `windows-history-import` job runs the TypeScript entries from PowerShell against the runner's real
  Python (`actions/setup-python`) with a FAKE `mempalace` package on `PYTHONPATH` (a `__main__` that logs its arguments
  and exits with a chosen status, and an `mcp_server` with two dummy drawer functions): the interpreter probe, the
  missing-interpreter, missing-source and empty-source paths, the declined and confirmed prompts, the dry-run and real
  `mine` calls with their arguments, the propagation of a failing `mine`, the Antigravity staging directory, and the
  Python body of `prune-transcripts` (dry run, `--apply`, `--project`) all run. A `.cmd` stub cannot be used (Node.js 20.12.2
  and 21.7.3 refuse to spawn `.cmd` or `.bat` files without a shell, CVE-2024-27980). Evidence: the
  `windows-history-import` job (`.github/workflows/build.yml`), added by spec 0253 PR C, passed on `windows-latest`
  (https://github.com/crewrig/crewrig/actions/runs/37983663078, head `09d0858` of PR #1530). The macOS and Linux
  behaviour is also covered by the Bash-driven oracle tests, which formerly called the `.sh` shims (removed).

<!-- Worktree git guard gaps (spec 0248) -->

- [GAP] Windows Antigravity CLI checkout path with whitespace (row 29; spec 0248 R29) — the guard command of the
  Antigravity CLI hooks surface on Windows is the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/worktree-git-guard.ts`, whose path must stay unquoted
  because `cmd.exe` does not group a double-quoted argument (rows 37b, 37f). A checkout path holding whitespace or one
  of `& | < > ^ % ( )` therefore cannot be wired: `scripts/lib/hook-command.ts` refuses it with a diagnostic naming the
  character and the path, setup writes nothing for that CLI and reports the diagnostic, so no guard is registered there
  until the checkout moves to a path without those characters. It is the same refusal, for the same reason, as the
  usage-capture entry above, applied to a second hook; the other three CLIs keep the path in double quotes and are
  unaffected. macOS and Linux are unaffected.
- [GAP] `worktree-claim run` on Windows refuses some `.cmd` and `.bat` commands (row 29; spec 0248 R22) — the wrapped
  command is started from its argument vector with no shell, so on Windows it is resolved the way the platform resolves
  an executable name (a bare name through `PATH` and `PATHEXT` only, never the current directory) and `.exe` and `.com`
  files start directly. A `.cmd` or `.bat` cannot start without `cmd.exe`, so `run` hands one to `cmd.exe` only when
  `cmd.exe` has nothing in it to interpret: a path free of its metacharacters and arguments drawn from a small allowlist
  (`scripts/lib/worktree-claim/launch-windows.ts`). Any other argument or path is refused with exit `1` and a diagnostic **before
  the claim is taken**, never passed to a shell that would read it as syntax and never routed through a POSIX shell. A
  wrapped `npm` or other `.cmd` shim given an argument outside the allowlist is therefore refused on Windows; macOS and
  Linux are unaffected. Each Windows leg is proved by the `windows-worktree-git-guard` step of the `windows-governance` job, not by a developer host.
- [GAP] The worktree guard has no shim to fall back on (row 29; spec 0248 R13, R38(g); the shim
  `hooks/worktree-git-guard.sh`, which failed open without Node.js 24, was retired in #1344) — an installation still
  wired to the retired `.sh` path has **no enforcement** until setup is re-run. `scripts/worktree-claim.ts` fails
  closed, since it is invoked by name, since it is invoked by name: one `Error:` line and exit `1`, or the floor guard's
  own status and diagnostic, with the tool not run. A guard wired directly as `node "<abs>/hooks/worktree-git-guard.ts"`
  is not a shim: a Node.js downgraded after setup makes it fail with Node.js's own non-zero status until setup is re-run
  (spec 0243 R30), which Claude Code and Gemini CLI read as non-blocking and Copilot CLI as a refusal. The Node.js 24 floor
  is checked at setup, not when the hook fires.
- [GAP-confirmation] Refusal of the worktree guard in a live session (row 29; spec 0248 R9, #2566) — the guard answers
  each CLI in its documented blocking form, and the harness test `scripts/tests/worktree-guard-harness.test.ts` applies
  those rules, not the CLIs themselves. **Gemini CLI** (read in the source of v0.74.1), **Copilot CLI** and
  **Antigravity CLI** (read in the vendor documentation, 2026-12-23) are **unconfirmed** by a live run; so is the
  behaviour of Claude Code on Windows. Claude Code 2.1.357 on macOS was observed on 2026-12-23: the command ran with
  the former guard (exit `1`) and was refused with this one (exit `2`). Before #2566 the guard
  exited `1`, which Claude Code and Gemini CLI read as non-blocking, and it did not read the Copilot CLI payload.
- [GAP] Commands the worktree guard does not judge (row 29; spec 0248 R6) — `git -C <path>`, a `cd` that is not leading
  or uses a variable or `~`, the `dir_path` argument of Gemini CLI's shell tool, and a linked worktree outside
  `.worktrees/` of a project without `.crewrig/core-paths.txt`. Nor are these: a `cd`
  into the ticket worktree separated from the guarded command by a line break rather than `&&` or `;`, a `cd` whose
  target is a glob (`cd .worktrees/77* && …`) or follows an option (`cd -- <path> && …`), and a
  per-command working directory an Antigravity CLI payload may carry (not verified that it does). The `run`
  pass-through accepts parentheses, which PowerShell evaluates before the claim tool starts (not observed live).
- [GAP] The guard registration outlives the branch that carries its file (row 29; spec 0248, plan hazard O3) — the
  registered command names `<checkout>/hooks/worktree-git-guard.ts` by absolute path (spec 0169), so it keeps pointing
  there after that checkout switches to a branch without the file. On Copilot CLI, whose `preToolUse` is fail-closed, a
  missing `.ts` fails **every** tool call; the other CLIs let the command run. **Setup guidance:** run each setup
  from a checkout that stays on a branch carrying `hooks/worktree-git-guard.ts`, never from a throwaway or a linked
  worktree (the installers warn on the latter, `docs/usage-capture.md` → *Checkout-location dependency*). Recovery is
  the one it is for any in-repo path: restore the file or re-run setup from a durable checkout, and, on Copilot CLI,
  remove the guard entry from `~/.copilot/hooks/copilot-transcript-hooks.json` to unblock a session that cannot run a
  tool.

<!-- Session-recording hook gaps (spec 0247) -->

- [GAP] Windows Antigravity CLI checkout path the transcript command cannot carry (rows 8b, 37b, 37f; spec 0247 R20,
  R33) — on Windows the Antigravity CLI hooks surface receives the guarded form
  `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/mempalace-transcript.ts antigravity-cli Stop`, whose path
  must stay unquoted because `cmd.exe` does not group a double-quoted argument. A checkout path holding whitespace or
  one of `& | < > ^ % ( )` therefore cannot be wired. `hookCommandLine` in `scripts/lib/hook-command.ts` refuses it with
  a diagnostic naming the character and the path. `scripts/hook-wiring.ts transcript render antigravity` then prints an
  `ERROR: <diagnostic>` line on standard error and leaves the transcript handler out of the rendered manifest, so setup
  writes no transcript command for that CLI and reports session recording as not activated. An installed transcript
  command is left as it is. Evidence: the refusal branch of `hookCommandLine` (`CMD_UNSAFE`, applied when the measured
  interpreter is `cmd.exe`) and its transcript-render test `scripts/tests/hook-transcript-render.test.ts`. It is the
  same refusal, for the same reason, as the usage-capture and worktree-guard entries above, applied to a third hook.
  Claude Code, Gemini CLI and Copilot CLI keep the path in double quotes, which their interpreters group (row 37b), so a
  path with a space works for them. macOS and Linux are unaffected. Recovery: move the checkout to a path without the
  refused character and re-run setup.
- [GAP] Checkout paths no CLI's transcript command can carry (row 8b; spec 0247 R20, R33; spec 0243 R17) — a checkout
  path holding `"`, `$`, a backtick, a carriage return or a newline is refused by `hookCommandLine` for every CLI on
  every OS, and so is a backslash left in a POSIX path. Gemini CLI and Copilot CLI on Windows also refuse the
  typographic double quotes `“ ” „`, which PowerShell reads as quotes. The result is the one of the entry above:
  no transcript command is written for that CLI, and setup says why. Evidence: the same refusal branch of
  `hookCommandLine` and `scripts/tests/hook-transcript-render.test.ts`. Recovery: move the checkout.
- [GAP] The transcript hook cannot run without Node.js 24 when it fires (row 8b; spec 0247 R2, R27, R34) — on every
  CLI and OS, `hooks/mempalace-transcript.ts` needs Node.js 24 or later at firing time. A command still wired to the
  retired `.sh` shim (removed in #1344) records nothing on such a machine, and the setup rewrite re-points it;
  Antigravity CLI still reads its acknowledgement. A command wired directly to the `.ts` is not a shim: with Node.js
  downgraded after setup it fails with Node.js's own non-zero status and no `{}`, until setup is re-run on Node.js 24 or
  later (spec 0243 R30). Setup checks the floor only when it runs, and below it writes no direct form. Evidence: the
  capability `mempalace-transcript-node-24-0` in `ci/capabilities/`. Recovery: install Node.js 24 or later and
  re-run setup.

<!-- Validation backend gaps (spec 0080) -->

- [GAP] Illustration image display for the `plannotator` backend (row 27) — the illustration option (spec 0080 R14)
  renders only when a browser image surface is available. Unlike the per-CLI gaps above, this is **not** a cross-CLI
  asymmetry: Plannotator renders the artifact as HTML in a browser it launches itself, so image display is a function of
  browser availability, uniform across all four CLIs (spec 0080 OQ4). On the `internal` backend there is no image
  surface on any CLI, and illustration is silently ignored (R14). Recorded as a documented uniform limitation — like
  row 7g (MemPalace wake-up) — so it is not mistaken for a per-CLI parity gap.
- [GAP] Gemini CLI detached plannotator gate (row 27) — the detached `plannotator annotate <file> --gate --json` gate is
  not verified on Gemini CLI, so `user-validate` uses the `internal` backend from the start (spec 0134 R5,
  spec 0080 R4). Evidence on `@google/gemini-cli-core` 0.28.2: `dist/src/tools/shell.js:257-258` answers a background
  command with `Output hidden. Press Ctrl+B to view.` (Ctrl+B is a user key, not a tool); no tool in `dist/src/tools/`
  reads a background command's output or waits on its exit; `config/config.js:410-411` sets a 300 s
  `shellToolInactivityTimeout` that aborts a silent foreground run (`shell.js:105-147`), and a waiting plannotator prints
  nothing. The headless probe failed at authentication (`IneligibleTierError`). 0.73.0 adds `read_background_output`
  (poll by PID) in `tools/shellBackgroundTools.js` but still no exit notification, and is untested live. Upstream
  google-gemini/gemini-cli#14845 (closed as completed on 2026-04-02) is where that polling tool shipped; it adds no exit
  notification, so it does not lift this gap by itself. Lifted by a Gemini CLI release whose background-output and exit-wake primitive is
  verified live by a probe on a named ticket (spec 0134 R3).

<!-- Solo-merge classifier gap (spec 0102) -->

- [GAP-confirmation] Solo-maintainer self-merge classifier block — Claude Code's auto-mode permission classifier can
  deny a `gh pr merge` invocation when the merging identity equals the pull-request author (confirmed on Claude Code:
  the denial text itself names "the Claude Code auto mode classifier"). Whether Gemini CLI, GitHub Copilot CLI, or
  Antigravity CLI exposes an equivalent classifier is **unverified and out of scope** for spec 0102 — no negative is
  asserted about those three. This is an external CLI runtime behaviour with no CrewRig source-of-truth artifact behind
  it, hence a *Parity gaps* note rather than a feature-matrix row. The reactive workaround (self-retry once → hand the
  merge to the user, no laundering to a sibling agent) and the two optional prevention paths are documented in
  `AGENTS.md` → *Branching Strategy* → *On Claude Code CLI — solo-maintainer self-merge block*.

<!-- TaskCreate coordination-primitive gap (spec 0221, issue #1267) -->

- [GAP-confirmation] Claude Code `TaskCreate` coordination primitive — `AGENTS.md` → *Agent Team Protocol* and
  `docs/agent-team-protocol.md` (per spec 0092) name `TaskCreate` as a Claude Code coordination primitive used for
  tracking. This session's `ToolSearch` for `TaskCreate` — and separately for the keywords `task` and
  `create tracking` — returned no matching tool against the current Claude Code harness build, while `TaskStop`,
  `TaskCreate`'s lifecycle counterpart, is confirmed present and loadable. `TaskStop` existing without `TaskCreate` is
  corroborating evidence this is a genuine capability gap in the current build rather than a session-specific fluke or a
  discovery-instrument artifact. This is an external CLI runtime behaviour with no CrewRig source-of-truth artifact
  behind it, hence a *Parity gaps* note rather than a feature-matrix row; unlike most gaps above, no cross-CLI asymmetry
  is asserted — no claim is made about Gemini CLI, GitHub Copilot CLI, or Antigravity CLI. `AGENTS.md` and
  `docs/agent-team-protocol.md` now describe `TaskCreate` as used for tracking only when the harness exposes it, with
  its absence not constituting a protocol violation or a basis for a REVIEW pass `tech`-class finding. Recorded as
  `[GAP-confirmation]` rather than a hard `[GAP]` because a future Claude Code harness release could expose the tool;
  re-verify via `ToolSearch` before citing this entry as still current.

<!-- Ticket-ownership forge gaps (spec 0244) -->

- [GAP-confirmation] Ticket-pickup check on GitLab (row 38) — three mechanics come from the GitLab API reference, not
  a live run: the assignment system-note grammar (`assigned to @a` / `unassigned @b` /
  `assigned to @b and unassigned @a`), the absence of notes for assignees set at creation (the tool assumes none and
  seeds a synthetic creation change), and `PUT assignee_ids` with one element on the Free tier. GitLab also has no
  assignee resource-event API, so the history is parsed from notes; any other system note mentioning "assign" makes the
  check exit `2`, except notes that quote user-chosen text (title, description, milestone, label, commit, branch and
  mention notes), which are ignored. Legacy or alternative forms such as `reassigned to @b` or `removed assignee` are
  therefore deliberately fail-closed (exit `2`) until #1397 confirms which forms supported GitLab versions emit. Verify
  on a gitlab.com sandbox project per the #1387 plan, step 8, tracked by #1397; downgrade to a hard `[GAP]` with GitLab
  failing closed if any of the three does not hold (spec 0244 R12).
- [GAP-confirmation] Ticket-pickup check on Gitea (row 38) — the timeline entry `type` value, the assignee-change
  event grouping of a `PATCH`, and the presence of the dedicated `POST`/`DELETE …/assignees` endpoints — detected
  from the server version against an assumed first release, 1.27.0 — come from the Gitea v1.24 source and the
  published API description, and the pinning of every call to the resolved remote with `tea api --remote <name>` comes
  from the tea 0.16 documentation; none has been exercised in a live run. Verify on gitea.com per the #1387 plan, step
  8, tracked by #1397; downgrade to a hard `[GAP]` with Gitea failing closed if any does not hold (spec 0244 R12). On
  servers without the dedicated endpoints, a lost-update race between a stale read and an add-only `PATCH` is an
  accepted limit (`docs/ticket-ownership.md` → *Accepted limits*).
<!-- Organization hook gaps (spec 0324, issue #2116) -->

- [GAP] Organization hooks: `pre-tool` on Copilot CLI (row 8f; spec 0324 R11, OQ3) — not wired: setup and build print one
  line that names the hook, the event and the reason. The pair was **not measured**, because Copilot CLI was not
  available on 2026-12-23, and the owner accepted the gap that day. It is not wired on documentation alone, because
  `preToolUse` is fail-closed there and a `preToolUse` hook once errored in the Copilot session sandbox (`EPERM`),
  which made Copilot deny a `task` call (row 4c): a runner that cannot start would block every tool call. To lift it:
  run the [probe](runbooks/org-hook-runner-probe.md) in a native session, and measure the arguments of `write_bash`
  and `write_powershell`, which send input to a shell and are not in the class `shell` yet. The format does not change.
- [GAP] Organization hooks: `session-end` on Antigravity CLI (row 8f; spec 0324 R4, OQ1) — not wired, with the same printed
  line. `Stop` is the only candidate and it fires once per turn (measured, row 8, Exercise B), so an audit hook would run
  many times in one session. The owner keeps the gap.
- [GAP-confirmation] Organization hooks on Gemini CLI, and `session-end` on Copilot CLI (row 8f) — wired on the vendor
  documentation, with no live session: neither CLI was available on 2026-12-23. A refusal form that Gemini CLI did not
  obey would let the call through.
- [GAP] What an organization hook cannot stop (row 8f; spec 0324 R12, R13) — a runner that cannot start leaves the
  outcome to the CLI, whatever `on-error` says: `node` absent from the `PATH`, the installed version deleted, or a
  `NODE_OPTIONS` preload that ends the process. Claude Code and Gemini CLI then let the call through, as row 29 records
  for the worktree guard.

<!-- MemPalace session-start check gaps (spec 0246, issue #1410) -->

- [GAP] Session-check user channel on Copilot CLI (row 8e) — the warning reaches the model only, through top-level
  `additionalContext`, and the model relays it; R13 is the agent-side complement. Evidence: (1) the [GitHub Copilot
  hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) → *sessionStart*: "Only
  additionalContext is consumed for sessionStart (command and HTTP variants)", and `systemMessage` appears nowhere in
  that reference, on any event; (2) an empirical reproduction on Copilot CLI 1.0.90 ([issue #1410](https://github.com/crewrig/crewrig/issues/1410#issuecomment-5950885519)):
  a probe emitting `systemMessage`, `hookSpecificOutput.additionalContext` and `additionalContext` with distinct markers
  showed no marker on stderr or in any JSONL event, and only the `additionalContext` marker reached the model. An
  interactive-UI check by the owner is pending; if it shows the `systemMessage` marker, this gap closes and
  `SESSION_CHECK_CHANNELS.copilot.user` is set.
- [GAP-confirmation] Session-check user channel on Antigravity CLI (row 8e) — unconfirmed, pending
  [#1472](https://github.com/crewrig/crewrig/issues/1472). The check emits only the model channel,
  `injectSteps[].ephemeralMessage`, so the warning reaches the user only when the model relays it; R13 is the agent-side
  complement. The prose hooks documentation embedded in `agy` 1.2.14 (*`PreInvocation` Contract*) lists three step
  types, `toolCall`, `userMessage` and `ephemeralMessage`, none of them a user-interface field. The binary's compiled
  output schema, however, has eight step types, and two of them might reach the user: `system_message` and
  `error_message.user_message`. The prose documentation is therefore not the complete output schema, and it does not
  prove a user channel absent. The binary also contains an undocumented `SessionStart` hook (`CallSessionStartHook`).
  The check does not use it. [#1472](https://github.com/crewrig/crewrig/issues/1472) probes both step types and that
  hook live; until then no user field is emitted. Documented alternatives already rejected: a `userMessage` step would
  insert the warning as if the operator had typed it; `PreToolUse`'s `reason` ("Explanation shown to the user/agent")
  requires a `decision`, and `allow` auto-approves the tool call while `ask`, `force_ask` and `deny` interrupt it,
  against R9; `Stop`'s `reason` is injected only with `decision: "continue"`, which blocks the stop, also against R9.
- [GAP-confirmation] Session-check model channel on Gemini CLI (row 8e) — `hookSpecificOutput.additionalContext` is
  documented ([Gemini CLI hooks reference](https://geminicli.com/docs/hooks/reference/) → *SessionStart*: "Injected as
  the first turn in history") but not live-verified. Gemini CLI 0.28.2 fires the hook before authentication, so the user
  channel (`systemMessage`) and the millisecond timeout were verified live, but the probe account then fails with
  `IneligibleTierError … UNSUPPORTED_CLIENT` and no model turn is possible ([issue #1410](https://github.com/crewrig/crewrig/issues/1410#issuecomment-5950885519)).
  The field ships at its documented value, on the evidence of the hooks reference shipped in Gemini CLI 0.28.2 (spec
  0246 R7). The live confirmation is tracked in [#1472](https://github.com/crewrig/crewrig/issues/1472): re-run
  the probe with API-key or Vertex authentication; if the marker does not reach the model, set
  `SESSION_CHECK_CHANNELS.gemini.model` to `null` (R7 fallback) and turn this entry into a [GAP].
- [GAP-confirmation] Session-check evidence on Antigravity CLI is documentation-only (row 8e) — no Antigravity account
  was available, so no live `agy` probe ran. Under spec 0246 R7 and R8 (owner ruling), the hooks documentation
  embedded in `agy` 1.2.14 is the evidence for every Antigravity cell of row 8e: `conversationId` among the *Common
  Input Fields* of every payload (the throttle key), `injectSteps[].ephemeralMessage` as the `PreInvocation` output, and
  `timeout` in seconds. Only the suppressed-path cost was measured, outside `agy`. Earlier live evidence disagrees on
  one point: on `agy` 1.0.16, `conversationId` was observed on `Stop` only (row 8, Exercise B; spec 0116). If
  `PreInvocation` lacks it, the throttle falls back to the 30-minute window, whose measured p95 (85.6 ms) is also within
  the R8 bound. The live confirmation is tracked in [#1472](https://github.com/crewrig/crewrig/issues/1472): it settles
  the payload key, the model channel, and whether a user channel exists.
- [GAP] Session check on platforms other than macOS and Linux (rows 8e, 10) — setup registers no check there on any
  CLI, and removes an entry an earlier run left (spec 0246 R11 *Platform*). Evidence: on Windows, Gemini CLI
  and Copilot CLI run hook commands under PowerShell 5.1 and Antigravity CLI under `cmd.exe` (row 37, measured), so the
  POSIX hook command would fail at every session start, against R9; and no daemon supervisor is installed there, so the
  check would stay silent anyway (R6). Uniform across the four CLIs; R13 covers the agent side.

- **[GAP] Skill preload from an agent definition (row 43, spec 0269).** Gemini CLI has no such field: its local-agent
  frontmatter schema is strict and lists no `skills` key (evidence in row 43). Antigravity CLI's `skills` key states
  no preload, while Claude Code and Copilot CLI document one, so the "read it once at the start" instruction stays
  everywhere.

- **[GAP] Gemini CLI subagent usage attribution is channel-3 only (row 44, spec 0271 R11).** A Gemini CLI subagent
  record carries its own session id and an `unknown` project root, so the orchestrator's session declaration does not
  cover it; it is attributed through the worktree/branch channel from the capturing process's cwd. Evidence and fixtures
  in row 44. Not an asymmetry of the keep-one-call kind: it fails only when the subagent runs outside a ticket worktree
  or branch, which the Pre-Edit Guard forbids for edits.

- **[GAP, intentional] Antigravity compiled agent shape (rows 4, 28, 30, 38, spec 0053, issue #1847).** All four
  CLIs now compile an agent as a flat `<name>.md`. The remaining Antigravity asymmetries are intentional: the
  `tools` line comes from `metadata.tools` or the vendor's all-tools default (spec 0291; it was first not emitted
  here, and no `claude.allowed-tools` name such as `Bash` is ever translated), no `model` field.
  The change is documentation-driven.
  Evidence: a live discovery probe of `agy` 1.5.5 on a case-sensitive file system discovered `AGENT.md`, `agent.md`,
  `Agent.md` and the flat form, and an agent carrying unknown `enable_*` keys; runtime semantics were **not** verified
  because no signed-in session was available. Left open then, each tracked by a follow-up issue opened separately from
  this change: (1) the runtime effect of the removed `enable_write_tools`, `enable_mcp_tools` and
  `enable_subagent_tools` keys (now verified, see below); (2) the vendor defaults of `tools`, `subagent` and
  `mainAgent` (now verified, see below); (3) the Antigravity plugin layout for agents (now verified, see below).
  **`enable_*` keys verified live** (`agy` 1.5.9, signed in, issue #1866): as agent frontmatter they have no effect.
  `enable_write_tools: true` without `tools` still yields the 9-tool read-only default set, and `enable_write_tools: false` next to a `tools`
  list removes nothing. The keys survive only as the `EnableWriteTools`, `EnableMCPTools` and `EnableSubagentTools`
  parameters of the model-facing `define_subagent` tool, which defines a new subagent at run time. `invoke_subagent`
  has no such parameter, so a parent cannot narrow the tools of a file-defined agent: invoked as a subagent, an agent
  with an explicit `tools` list wrote a file and ran a command. `define_subagent` also refuses a name a file-defined
  agent already holds (`agent "<name>" already exists`), so it cannot shadow one. The spec 0053 R27 risk is
  moot. **Defaults verified live** (`agy` 1.5.9, signed in, issue #1867, row 4c): an omitted `subagent` or `mainAgent`
  leaves the agent usable as a subagent and
  through `agy --agent`, and `false` removes it from that route. An omitted `tools` is **not** the documented `[]`: it
  gives a 9-tool read-only default set with no `run_command` and no file edit or write tool, while an explicit
  `tools: []` keeps only four always-present tools (MCP access and `manage_task`). Before spec 0291 every
  compiled Antigravity agent was therefore read-only, the committed `developer` agent included; that is closed: the
  compiled agent now carries a `tools` line (row 4c).
  **Plugin agent layout verified live** (`agy` 1.5.9, issue #1868): `agy plugin validate`, `install` and `agents`
  discover a flat `agents/<name>.md`, `AGENT.md` and `agent.md`; a nested install carried sibling files; the vendor
  plugin-migration guide in the binary prescribes `agents/<name>.md`; the plugin now emits `agents/<name>.md` (spec
  0254). Item (3) is closed.

- **[GAP, intentional] Extension install through the launcher: two entries for Claude Code and Copilot CLI, a shared
  placement for Gemini CLI and Antigravity CLI (row 14, spec 0321 R1, R12, R13, issue #2156).** In an organization
  directory `node crewrig extension install` gives Claude Code its own marketplace (`crewrig-launcher`, home
  `<home>/.crewrig/claude-marketplace`) and Copilot CLI a direct install from `<home>/.crewrig/extensions/copilot`, beside
  the entries the task form makes (`local-marketplace` and `<folder>-local`; `<repo>/dist-copilot-plugin/<name>`), so a
  machine that uses both modes holds two entries per extension for those two assistants. Gemini CLI
  (`<home>/.gemini/extensions/<name>`) and Antigravity CLI (`<home>/.gemini/config/plugins/<name>`) have one placement
  both modes write: for Gemini CLI the last install wins, for Antigravity `agy plugin install` replaces the existing
  installation. Why: Claude Code and Copilot CLI key an installed entry on where the render sits, and the flow's render
  sits under `<home>/.crewrig`, not under a checkout; Gemini CLI and Antigravity CLI key by name. Evidence: the live
  probes of 2026-12-16 in https://github.com/crewrig/crewrig/issues/2156#issuecomment-7771854638,
  https://github.com/crewrig/crewrig/issues/2156#issuecomment-7772028228 (Claude Code and Copilot CLI) and
  https://github.com/crewrig/crewrig/issues/2156#issuecomment-7776189659 (Antigravity CLI 1.5.31, the second
  `agy plugin install` replaced the first). Advice to users: one mode per machine for Claude Code and Copilot CLI; what
  Claude Code does with two copies that declare the same MCP server name is untested. Copilot CLI 1.0.127 announces that
  installs from a local directory will be dropped in favour of `plugin@marketplace` installs; moving Copilot CLI to a
  marketplace install is ticket #2379 (it also affects fork mode).
- [GAP] GitLab `feedback_repo` in an organization repository (row `feedback-gitlab` of `docs/distribution-parity-matrix.md`;
  spec 0323 R7, R10) — the friction route and its labels hold on GitLab, tested against a stand-in `glab` and run once on
  a self-managed GitLab 19.6 (2026-12-23, #2155); gitlab.com itself was not exercised. A project in a GitLab subgroup
  (`https://<host>/<group>/<subgroup>/<repo>`) is accepted since #2580; labels and issues on a live subgroup stay untested: the
  tests use a stand-in `glab`, and the path encoding was checked read-only on a public nested project of gitlab.com
  (2026-12-26, glab 1.141.0). A GitLab host that is neither `gitlab.com` nor `gitlab.*` needs its name in
  `CREWRIG_GITLAB_HOSTS`, for `init` and for the curator. What does not hold: a GitLab URL with a port other than 443 is accepted by `init` and
  refused by `setup-labels.ts`, because `glab api --hostname` takes no port, permitted path: create the nine labels by hand.
- [GAP] CI pipeline of an organization repository on Gitea or Forgejo (row `ci-scaffold` of
  `docs/distribution-parity-matrix.md`; spec 0314 R21) — `node crewrig init` ships a GitHub Actions and a GitLab CI pipeline
  only. On any other host it scaffolds none and says so. Permitted path: `--ci none` or no option, and a workflow written by
  hand that runs `node crewrig build` on Node.js 24.

## Adding a new CLI

Every checklist item below is governed by the **Symmetric-script rule**
and **Gap-acceptance evidence rule** in `AGENTS.md` → *CLI Matrix
Maintenance*. Unchecking an item requires the evidence the gap rule
demands; it is not a free-form choice.

Use this checklist when onboarding a new CLI. Each item maps to a row in
the feature matrix above — leaving one unchecked produces a parity gap.

1. [ ] Create the workspace config root (`./.<cli>/`).
2. [ ] Add a top-level agent-context entry point that re-exports `AGENTS.md` (analogous to `CLAUDE.md`).
3. [ ] Extend `scripts/build-components.ts` with a `--target <cli>` branch and emit skills via the tier-routed output root (`output_root_for_tier`): `core` → `.<cli>/skills/<name>/SKILL.md` in the project tree; non-`core` → `dist/<tier>/.<cli>/skills/<name>/SKILL.md` (or the native form). The build is tier-agnostic — do not hardcode tier names.
4. [ ] Extend `build_agents` in the same script to emit agents in the CLI's native layout.
5. [ ] Extend `build_commands` in the same script to emit commands in the CLI's native form.
6. [ ] Add a per-CLI settings template under `config/<cli>/`.
7. [ ] Decide whether a checked-in workspace settings file at `.<cli>/settings.json` is required, and add it if so.
8. [ ] Provide a hook-integration manifest under `hooks/<cli>-transcript-hooks.json` covering the CLI's lifecycle events.
9. [ ] Document the CLI's project-dir env var convention and wire `hooks/mempalace-transcript.ts` to read it.
10. [ ] Add an interactive setup entry `scripts/setup-<cli>-interactive.ts` (modules under `scripts/lib/setup/`, spec 0256), including the artifact-install phase that reads `dist/<tier>/` and routes by tier scope: `library` auto-installed to the user home, `community`/`org` each behind an opt-in prompt (ADR-0011, spec 0019). `core` is never installed here — it ships in the project tree.
11. [ ] Add a transcript backfill script `scripts/import-<cli>-history.ts` (spec 0253).
12. [ ] Add or extend a component-management script for the CLI.
13. [ ] If the CLI requires a build step before install, add `scripts/build-<cli>-plugin.ts` (or equivalent).
14. [ ] If a separate install step is required, add `scripts/install-<cli>-plugin.ts`.
15. [ ] Register `--target <cli>` invocations and the `setup-`, `import-`, `install-`, `link-`, and `build-components-` task entries in the matching `taskfiles/*.yml` domain files (`setup.yml`, `extensions.yml`, `components.yml`, ...; these groups are flattened, so keep their unprefixed names). Add the file to the root `includes` only if you create a new one (see `DEVELOPMENT.md` → *Taskfile layout*).
16. [ ] Add a per-CLI extension manifest convention to `extension-skeleton/` and update `extensions/core/hello-world/` with an example.
17. [ ] Add a CI workflow `.github/workflows/<cli>.yml` if the CLI offers an automation entry point.
18. [ ] Update prose references in `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `DEVELOPMENT.md`.
19. [ ] Add `.gitignore` carve-outs for the CLI's local settings and any generated `dist-<cli>-*` directories.
20. [ ] Append a new column to this matrix and re-check every row.
