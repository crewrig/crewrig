---
id: "0191"
slug: init-skills-artifact-promotion
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 1077
version: 1.1.0
---

# Promote init-personal-profile and init-soul to single-source artifact components

## Intent

A newcomer who clones the repository and launches any one of the four supported command-line assistants inside it can run the two bootstrap interviews — the one that writes their personal profile and the one that writes the agent identity file — and each interview behaves identically whichever assistant they launched, because both are described once in the repository rather than re-typed per assistant.

## Requirements

1. `init-personal-profile` and `init-soul` SHALL each be defined by exactly one source file under `artifacts/core/`, and after this change no hand-maintained per-CLI definition of either name SHALL remain committed anywhere in the repository. In particular `.gemini/commands/init-personal-profile.toml`, `.gemini/commands/init-soul.toml`, `.claude/skills/init-personal-profile/SKILL.md` and `.claude/skills/init-soul/SKILL.md` SHALL cease to be hand-maintained files and SHALL exist only as regenerated build outputs of the single sources.
2. Each of the two sources SHALL be declared with `type: command` and SHALL live at `artifacts/core/commands/<name>.md`. The `command` component kind is required rather than the `skill` kind for two reasons, neither of which is that a skill cannot be typed as `/<name>` on Gemini CLI — it can, and the claim to the contrary is withdrawn. First, the command build path is the only one whose GitHub Copilot CLI output carries the source's `claude.allowed-tools` set into `.github/skills/<name>/SKILL.md`; the skill build path emits only `name`, `description`, `license` and `compatibility` there, so requirement 9's obligation that the generated Copilot output carry the interview's tool set is satisfiable by the `command` kind alone. Second, it is the only kind emitting `.gemini/commands/<name>.toml`, whose registration submits the interview prompt directly as the turn's prompt, without depending on Gemini's skills-support or skill-administration settings; the slash command Gemini otherwise mints from a discovered skill reaches the interview indirectly, through the `activate_skill` tool, and is minted only while both of those settings are enabled and the skill is absent from `skills.disabled` — where requirement 14 deliberately places these two names, leaving the native command the sole claimant of the bare `/<name>` on that CLI.
3. `bash scripts/build-components.sh --target all` SHALL emit, for each of the two names, exactly these four project-scoped outputs, and all eight SHALL be regenerated and committed in the same implementation diff: `.gemini/commands/<name>.toml`, `.claude/skills/<name>/SKILL.md`, `.github/skills/<name>/SKILL.md`, `.agents/skills/<name>/SKILL.md`.
4. `bash scripts/build-components.sh --target all --check` SHALL exit zero on the resulting tree, so that every committed output is byte-identical to what the two sources produce.
5. In a fresh clone with no user-level CrewRig installation, with each CLI launched from the repository root, each of the following eight invocations SHALL resolve to the corresponding interview and start it: `claude /init-personal-profile`, `gemini "/init-personal-profile"`, `copilot -i "/init-personal-profile"`, `agy -i "/init-personal-profile"`, and the four `init-soul` equivalents. Each of the eight SHALL be confirmed by a live probe of the CLI concerned; vendor-documentation inference alone SHALL NOT be accepted as evidence that an invocation resolves.
6. Each source body SHALL be a migration of the current `.claude/skills/<name>/SKILL.md` body, not a rewrite: the same interview phases in the same order, the same template read (`config/PROFILE.md.template`, `config/SOUL.md.template`) and the same file written (`config/PROFILE.md`, `config/SOUL.md`). Where the current Claude body and the current Gemini `.toml` prompt describe divergent behavior for the same step, the Claude body's behavior SHALL be the one retained, and the divergent Gemini-only wording SHALL be dropped rather than merged.
7. Each source body SHALL state its interactive-question obligation in a form that is actionable on all four CLIs — naming the structured-prompt facility and admitting the host CLI's equivalent — and SHALL contain no `${…}` token whose key is absent from `crewrig.config.toml`, so that no unresolved build placeholder reaches any of the eight outputs.
8. Each source SHALL declare `metadata.provenance` with `canonical` and `feedback` both set to `"${CANONICAL_REPO}"`, as `artifacts/core` is an upstream-owned tier, and SHALL declare an initial `version` of `1.0.0`.
9. Each source SHALL declare, under `claude.allowed-tools`, the tool set its interview needs, so that the generated Claude Code and GitHub Copilot CLI outputs carry that tool set.
10. `docs/cli-matrix.md` SHALL be updated in the same diff to record that `init-personal-profile` and `init-soul` are `core` command sources reaching all four CLI surfaces, and to correct any cell that names only `init-expertise` and `init-team` as the guided bootstrap components.
11. The `## Quick Start` section of `README.md` SHALL name, for each of the four supported CLIs, the in-project invocation of both components, and SHALL NOT publish an invocation that requirement 5's probe has not confirmed.
12. No `metadata.provenance.version` of any pre-existing component SHALL be bumped by this change: the two sources are new components introduced within the implementation branch and therefore fall under the new-component in-branch exemption of the Version Bump Convention.
13. The built outputs of `init-expertise` and `init-team` SHALL be unchanged by this diff, and no source under `artifacts/core/skills/` SHALL be modified by it.
14. **Requirement 14 — the project-scoped Gemini settings file.** The implementation SHALL commit, in the same diff, a `.gemini/settings.json` at the repository root whose `skills.disabled` array names exactly `init-personal-profile` and `init-soul`, so that Gemini CLI does not mint a skill-derived `/<name>` slash command for either and the native `.gemini/commands/<name>.toml` command remains the sole claimant of each bare name. `skills.disabled` is Gemini CLI's own documented setting (`docs/reference/configuration.md`: *"List of disabled skills"*, default `[]`, requires restart), and `.gemini/settings.json` at a project root is the workspace scope that same document defines. The file does not exist in this repository today and is therefore created by this change rather than edited. It SHALL NOT be conflated with `config/gemini/settings.json`, the user-level template this framework deploys to `~/.gemini/settings.json`, which SHALL NOT carry this key: the suppression has to travel with the clone rather than with an adopter's machine.
15. **Requirement 15 — the disable list SHALL name those two names and nothing else.** The committed `.gemini/settings.json` SHALL list no skill beyond the two this spec promotes, and SHALL declare no Gemini setting other than `skills.disabled`. A blanket or wider suppression is prohibited because every other skill the clone ships depends on the discovery this key removes; a future component needing the same treatment SHALL be added to the list by its own ticket, which is the permitted path for growing it.
16. **Requirement 16 — the acceptance conditions, live-probed.** In a fresh clone carrying this change, with Gemini CLI launched from the repository root, all three of the following SHALL hold, and each SHALL be confirmed by a live probe of that CLI rather than by documentation inference — the same evidence discipline requirement 5 imposes: (a) Gemini CLI's startup command-registry diagnostics report no `Conflicts detected` entry naming either component; (b) `gemini skills list --all` reports both names as `[Disabled]`; (c) `gemini "/init-personal-profile"` and `gemini "/init-soul"` each resolve under the bare name to the corresponding `.gemini/commands/<name>.toml` workspace command and start the interview.
17. **Requirement 17 — the other two command-kind outputs SHALL be unaffected, and re-probed to prove it.** This change SHALL alter neither `.agents/skills/<name>/SKILL.md` nor `.github/skills/<name>/SKILL.md` for either component, and SHALL change no behavior of Antigravity CLI or GitHub Copilot CLI, neither of which reads a Gemini settings file. The four requirement-5 probes for those two CLIs SHALL be re-run on the tree that carries `.gemini/settings.json` rather than inherited from a probe taken before it existed, so that "unaffected" is a measurement rather than an expectation.
18. **Requirement 18 — the accepted trade-off SHALL be published, not implied.** Disabling the two names on Gemini CLI also suppresses their model-side `activate_skill` path on that CLI, and this spec accepts that loss rather than engineering around it: both components are user-initiated bootstrap interviews a newcomer types by name, not capabilities a model should elect mid-task, and the native slash command is the Gemini path requirement 2 mandates. `docs/cli-matrix.md` SHALL record that on Gemini CLI these two components are reachable as the native slash command only, and neither that document nor `README.md` SHALL claim model-side skill activation for them on Gemini CLI.
19. **Requirement 19 — the workspace-settings row of the CLI matrix SHALL be corrected.** Row 7 of `docs/cli-matrix.md` (*Active workspace settings file*) states for Gemini CLI `❌ (loaded from ~/.gemini/settings.json by the CLI; no in-repo workspace file)`, which requirement 14 falsifies. The same diff SHALL update that cell to record the in-repo `.gemini/settings.json`, the single purpose it serves, and this spec as its origin.

## Scenarios

**Scenario:** Four-CLI in-project probe on a fresh clone

Given a fresh clone of the repository at the merge commit of this change, with no user-level CrewRig installation
When each of `claude`, `gemini`, `copilot` and `agy` is launched from the repository root and asked for `/init-personal-profile`, then for `/init-soul`
Then all eight invocations resolve and the corresponding interview starts, and the probe transcript for each of the four CLIs is recorded as the evidence for requirement 5

**Scenario:** Single source, no dual maintenance

Given the merged implementation
When the repository is searched for a definition of `init-personal-profile` or `init-soul`
Then exactly one source file per name is found under `artifacts/core/commands/`, and every other file bearing either name is a generated output that `bash scripts/build-components.sh --target all --check` reproduces byte-identically

**Scenario:** Interview behavior preserved

Given the interview started from any one of the four CLIs
When the interview runs to completion
Then it reads the same template and writes the same target file as the pre-change Claude Code definition (`config/PROFILE.md.template` → `config/PROFILE.md`, `config/SOUL.md.template` → `config/SOUL.md`), with the same phases in the same order

**Scenario (failure path):** A skill-kind source drops the native Gemini command and the Copilot tool set

Given a candidate implementation that promotes the two components as `type: skill` sources under `artifacts/core/skills/`
When the build runs and the Gemini CLI probe of requirement 5 is executed
Then `.gemini/commands/init-personal-profile.toml` is absent from the build output, `.github/skills/init-personal-profile/SKILL.md` carries no `allowed-tools` field, and `gemini "/init-personal-profile"` resolves only as the command Gemini mints from the discovered skill — reaching the interview through the `activate_skill` tool rather than through the native command requirement 2 mandates — and the candidate implementation is rejected as failing requirement 2 and requirement 9

**Scenario (failure path):** A CLI probe does not resolve

Given the implementation branch with all eight outputs built and committed
When the probe of requirement 5 finds that one CLI does not resolve one of its two invocations
Then the change is incomplete: neither `docs/cli-matrix.md` nor `README.md` states that this CLI can run the component concerned, and the implementation is not merged until the probe passes or the unsupported invocation is removed from both documents

**Scenario (failure path):** A hand-maintained copy is reintroduced

Given the merged implementation
When a later change adds a hand-edited `.claude/skills/init-soul/SKILL.md` or `.gemini/commands/init-soul.toml` that the sources do not produce
Then `bash scripts/build-components.sh --target all --check` reports the drift and exits non-zero

**Scenario:** The collision is suppressed and the bare Gemini name survives

Given a fresh clone of the repository at the merge commit of this change, carrying `.gemini/settings.json` whose `skills.disabled` names `init-personal-profile` and `init-soul`
When Gemini CLI is launched from the repository root, its startup command-registry diagnostics are read, `gemini skills list --all` is run, and `gemini "/init-personal-profile"` is invoked
Then no `Conflicts detected` entry names either component, both appear as `[Disabled]` in the skills listing, and the bare `/init-personal-profile` resolves to the `.gemini/commands/init-personal-profile.toml` workspace command and starts the interview

**Scenario (failure path):** The settings file is absent, or a name is dropped from it

Given the implementation tree with `.gemini/settings.json` deleted, or with either name removed from its `skills.disabled` array
When Gemini CLI is launched from the repository root and the requirement-5 Gemini probe is executed
Then the startup diagnostics report `Conflicts detected` for the affected name, the workspace command is renamed to `/workspace.<name>` and the skill-derived command to `/<name>1`, no registration keeps the bare `/<name>`, and the probe fails — the change is not merged until the file is restored or the affected invocation is withdrawn from both `README.md` and `docs/cli-matrix.md`

**Scenario (failure path):** The Gemini trade-off is published as if it did not exist

Given the merged implementation
When `docs/cli-matrix.md` and `README.md` are read for what Gemini CLI can do with these two components
Then neither document claims model-side skill activation for them on Gemini CLI, the Gemini entry names the native slash command as the only path, and row 7's Gemini cell records the in-repo `.gemini/settings.json` — any of the three missing is a `spec`-class finding against requirements 18 and 19

## Out of scope

- The setup-script instruction text tracked in issue #1071. Those printed instructions become true once this change ships, but this spec does not edit the setup scripts.
- The QuickStart panels of the crewrig.org site, tracked in `crewrig/crewrig-website#45` — a separate repository with its own lifecycle.
- Extending `scripts/check-skill-versions.sh` and `scripts/check-feedback-routing.sh` to cover command sources. Both guards key on the filenames `SKILL.md` and `AGENT.md`, and `artifacts/FORMAT.md` → *Version semantics* states its bump rule over those same two filenames, so a source at `artifacts/core/commands/<name>.md` is covered by neither guard nor rule. Requirement 8 has the two new sources declare provenance correctly regardless; closing the enforcement gap for the command kind, and the accompanying `artifacts/FORMAT.md` wording, is a separate ticket that the implementation team SHALL open before this ticket closes.
- Migrating `init-expertise` and `init-team` from the `skill` kind to the `command` kind. `gemini "/init-expertise"` does resolve today — Gemini CLI mints a slash command from every discovered, non-disabled skill, and nothing competes with those two names for it — so such a migration would change how that invocation is served rather than whether it exists, and this spec does not make that change.
- Correcting `docs/adoption-guide.md`, which describes "all three supported CLIs" and instructs `/init-expertise` without qualifying which CLIs expose it as a slash command. Pre-existing documentation debt, unchanged by this spec.
- User-level installation of the two components (`~/.claude/skills/`, `~/.gemini/commands/`, `~/.copilot/skills/`, `~/.gemini/config/skills/`). Both stay project-scoped: the clone is the delivery surface.
- Any change to the interview questions themselves, to the shape of `config/PROFILE.md` or `config/SOUL.md`, or to their templates.
- Whether GitHub Copilot CLI's discovery of project skills from `.claude/skills/` — the reason it already resolves both components in-project today, contrary to the original framing of issue #1077 — should be relied upon anywhere else in the framework.
- Any mechanism that restores model-side `activate_skill` for these two names on Gemini CLI while preserving the bare native command. Requirement 18 accepts the loss; recovering it is a different ticket's problem.
- Changing `build_commands` so that command-kind sources stop emitting `.agents/skills/<name>/SKILL.md`. Probe P1(a) on issue #1077 established that Antigravity CLI does not read `.gemini/commands/*.toml` and resolves these components only through `.agents/skills/`, so the wrapper cannot be dropped without failing requirement 5's Antigravity leg.
- A mechanical guard asserting that every `artifacts/**/commands/<name>.md` source carries a matching entry in `.gemini/settings.json` → `skills.disabled`. The detector this spec relies on is the requirement-5 Gemini probe, not a CI check; generalising the invariant to future command sources belongs with the guard-coverage follow-up this section's third bullet already requires.
- Precedence between a project `.gemini/settings.json` and an adopter's own `~/.gemini/settings.json` when both declare `skills.disabled`. Neither `config/gemini/settings.json` — the template this framework deploys to user level — nor the probe machine's user-level file carries a `skills` block, so the case was never exercised. It is Gemini CLI's own merge semantics and this spec does not constrain it.
- Renaming either component to decouple the two CLIs' registrations. Probes P2(i) and P2(ii) on issue #1077 established that Gemini CLI and Antigravity CLI both key off the same frontmatter `name:` field of the same generated file, so a rename only moves which CLI loses the bare name.

## Open questions

(None.)
