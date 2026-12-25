# Authoring skills, agents & commands

<!-- crewrig-doc: section=authoring nav_order=10 published=true title="Authoring skills, agents & commands" -->

Skills, agents, and commands are CrewRig's reusable agent capabilities. The
core idea is **author once, compile everywhere**: you write a single Markdown
source file with YAML frontmatter, and `scripts/build-components.ts` generates
the tool-specific outputs for Gemini CLI, Claude Code, GitHub Copilot CLI, and
Antigravity CLI.
This page is the conceptual overview; the normative format contract lives in
[`artifacts/FORMAT.md`](../artifacts/FORMAT.md).

This page's scope is the component pipeline — skills, agents, and commands —
and stops there. It does not cover CrewRig's separate extension model
(code-based capabilities declared in their own `extension.json`, such as MCP
servers, lifecycle hooks, and per-CLI packaging); see
[Extension authoring](extension-authoring.md) for that model's entry point.

## The single-source zone

All authored components live under `artifacts/`, organized into tiers that
declare ownership and deployment scope:

| Tier | Owner | Purpose |
|------|-------|---------|
| `core/` | Upstream CrewRig | SDLC lifecycle tools and illustrative role skills/agents. Deployed to project scope. |
| `library/` | Upstream CrewRig | Harness machinery (`harness-report`, `harness-curator`). Deployed to user-home scope. |
| `community/` | Adopting organization | Sandbox for the organization's own skills, agents, commands, hooks, policies, and themes — not yet validated. |
| `org/` | Adopting organization | Components promoted from `community/` after internal review. |

The layer ownership and synchronization rules for these tiers are part of the
[Layer taxonomy and boundary contract](layers.md).

## Component types

Three component types share the single-source pipeline:

| Type | Source location | What it is |
|------|-----------------|------------|
| Skill | `<tier>/skills/<name>/SKILL.md` | Reusable agent behavior, activatable via `/skill-name`. |
| Agent | `<tier>/agents/<name>/AGENT.md` | A sub-agent with a dedicated persona and system prompt. |
| Command | `<tier>/commands/<name>.md` | A slash command with a prompt body. |

A skill may ship optional resource subfolders alongside its `SKILL.md` —
`scripts/`, `references/`, and `assets/` — which are propagated verbatim to the
build outputs. The complete list of supported types, the frontmatter field
reference, and the validation rules are in
[`artifacts/FORMAT.md`](../artifacts/FORMAT.md).

## The source file

Every source is Markdown with YAML frontmatter. Three universal fields are
required — `name`, `description`, and `type` — and the body after the
frontmatter is the prompt content shared across all tools. Tool-specific
overrides are optional and only needed when a tool requires metadata beyond the
universal fields (for example, Claude Code's `allowed-tools`). The body is never
duplicated: it is written once and wrapped into each tool's format at build
time.

```markdown
---
name: my-skill
description: "Brief description used for discovery and activation"
type: skill
---

# My Skill

Prompt content here — shared across all tools, written once.
```

## Declaring a model need

An agent source — and only an agent source — declares what its work needs from a model. It does so as a **capability profile** under `metadata.model:`, naming characteristics such as `intelligence`, never a concrete model, a vendor, or a CLI-namespaced key: the retired `metadata.claude.model` is no longer an available way to choose an agent's model.

On the upstream-owned tiers (`core`, `library`), a source's `metadata:` block admits exactly three keys, `provenance`, `model` and, on an `AGENT.md` only, `tools` (see *Declaring a tool allowlist* below). A source that carries no `metadata.model:` block keeps session-model inheritance and needs no edit.

On Claude Code the declared need reaches the compiled agent as a `model:` frontmatter key, and as that key alone: the description no longer ends with `Run this agent on the <model> model.` (spec 0291 R1, R2). That sentence remains on the Antigravity description, whose target has no frontmatter model surface, and returns on Claude Code under a `withheld` guard, which is how an organization on a bring-your-own-key provider keeps it ([`docs/org-model-mapping-override.md`](org-model-mapping-override.md)).

What a declared profile resolves to on each target, and how the build performs that resolution, is [`docs/model-mapping-format.md`](model-mapping-format.md)'s contract; how an adopting organization changes that outcome for its own fork is [`docs/org-model-mapping-override.md`](org-model-mapping-override.md)'s; what the migration of the core agents and of the compiled Claude Code layout asks of that organization is [`docs/agent-profile-migration.md`](agent-profile-migration.md)'s. The closed frontmatter shape itself is normative on [`artifacts/FORMAT.md`](../artifacts/FORMAT.md).

### Worked examples

Every emission below comes from `node scripts/build-components.ts --resolve <agent-source> <target>`, not composed by hand; run it after `node scripts/lib/node-floor-guard.js`, as a separate step, to re-derive one. The Claude Code rows follow the guard lift of spec 0291.

`artifacts/core/agents/developer/AGENT.md` declares:

```yaml
metadata:
  model:
    intelligence: high
    reasoning: medium
```

| Target | Emission |
|---|---|
| Claude Code | frontmatter `model: sonnet` and `effort: medium`; the description carries no model or reasoning sentence |
| Gemini CLI | frontmatter `model: gemini-helium` (`reasoning` dropped, `unsupported-on-cli`) |
| GitHub Copilot CLI | *(nothing — both keys `unsupported-on-cli`)* |
| Antigravity CLI | guidance `Run this agent on the gemini-helium-medium model. If it is not offered, keep the session's model.` (the `reasoning` rung encoded in the model name) |

`artifacts/core/agents/architect/AGENT.md` declares `intelligence: xhigh` and `reasoning: medium`:

| Target | Emission |
|---|---|
| Claude Code | frontmatter `model: opus` and `effort: medium`; the description carries no model or reasoning sentence |
| Gemini CLI | frontmatter `model: gemini-4-neon` |
| GitHub Copilot CLI | *(nothing — `unsupported-on-cli`)* |
| Antigravity CLI | guidance `Run this agent on the gemini-4-neon-medium model. If it is not offered, keep the session's model.` |

### Profiles of the core agents

Every core agent declares both axes. Each cell below comes from `node scripts/build-components.ts --resolve <agent-source> <target>`, not composed by hand.

| Agent | intelligence / reasoning | Claude Code | Gemini CLI | Antigravity CLI |
|---|---|---|---|---|
| `architect` | xhigh / medium | `opus` + effort `medium` | `gemini-4-neon` | `gemini-4-neon-medium` |
| `security` | xhigh / medium | `opus` + effort `medium` | `gemini-4-neon` | `gemini-4-neon-medium` |
| `pr-reviewer` | high / high | `sonnet` + effort `high` | `gemini-helium` | `gemini-helium-high` |
| `developer` | medium / xhigh | `haiku` + effort `xhigh` | `gemini-3.5-flash-lite` | `gemini-helium-xhigh` |
| `tester` | high / medium | `sonnet` + effort `medium` | `gemini-helium` | `gemini-helium-medium` |
| `ci-configurator` | high / medium | `sonnet` + effort `medium` | `gemini-helium` | `gemini-helium-medium` |
| `ci-debugger` | high / medium | `sonnet` + effort `medium` | `gemini-helium` | `gemini-helium-medium` |
| `ci-parity` | high / medium | `sonnet` + effort `medium` | `gemini-helium` | `gemini-helium-medium` |
| `pr-logbook` | medium / high | `haiku` + effort `high` | `gemini-3.5-flash-lite` | `gemini-helium-high` |

Antigravity CLI declares no offering at the `medium` intelligence rung, so `developer` and `pr-logbook` resolve up to the Helium offerings (spec 0197 R17): on that target they run on a Helium model, not on a small one. Its `xhigh` reasoning rung is declared by the Helium and Neon offerings, so `developer`'s `xhigh` is no longer lowered to `high`; only `max` is still lowered, to `xhigh` (spec 0197 R21).

Why these values (evidence for requirement 4 of [spec 0200](../specs/0200-core-agent-profile-migration.md), which lets a later change declare `reasoning` on a source if it carries evidence for the value). Spec 0200 was a migration: its requirement 2 (no tier revised) bound that change set only. The profiles come from the owner's decision on #1937 (2026-11-15), taken from the measurements of the epic #1930 run (21 `pr-reviewer` launches, an `architect` run on Opus, and the other agents' observed work):

- `architect`, `security` (xhigh / medium): judgment-heavy design and threat analysis that justifies the top intelligence rung; the work is bounded by a brief, so medium effort is enough and a higher effort only adds cost.
- `pr-reviewer` (high / high): launched most often (21 times in the run) and the one agent whose misses are costly, so it keeps a high effort on a mid-tier model rather than a top model.
- `tester`, `ci-configurator`, `ci-debugger`, `ci-parity` (high / medium): bounded implementation, authoring and diagnosis inside existing contracts; a mid-tier model at medium effort.
- `developer` (medium / xhigh): the owner's decision on #2092 (2026-11-21): small models are now strong enough for implementation, so the work runs on a small model with the highest practical effort. Not yet measured individually; the next epic run measures it.
- `pr-logbook` (medium / high): templated composition against a format; a small model suffices and a high effort keeps the format rules followed.

The tier of `security` (raised) is not measured individually yet; the next epic run measures it.

Gaps, by design of the mappings:

- GitHub Copilot CLI emits nothing for any agent: both `intelligence` and `reasoning` are `unsupported-on-cli`, so the column is omitted.
- Gemini CLI drops `reasoning` (`model-drop ... unsupported-on-cli`) and resolves from `intelligence` alone.
- Antigravity CLI encodes the `reasoning` rung in the model name. Helium and Neon each declare `-low`, `-medium`, `-high` and `-xhigh` variants, so every reasoning rung a core agent declares has an exact variant. Of the rungs a profile can declare, only `max` (nearest lower: `xhigh`) and `none` (nearest higher: `low`) have none; each selects that neighbour with a `reasoning-rung-substituted` note. A source that declares no `reasoning` gets `-medium`, the lowest-ranked variant of each rung (spec 0197 requirement 23).

A source with no `metadata.model:` block is the **profile-less** case: all
four targets emit nothing. No shipped agent is in that case.

## Declaring a tool allowlist

An agent source MAY declare which classes of tool its work needs under `metadata.tools:`, a non-empty list drawn from `read`, `search`, `edit`, `execute`, `web`, `agent`, `skill` and `message`, without duplicates (spec 0291):

```yaml
metadata:
  model:
    intelligence: high
  tools: [read, search, web]
```

Each CLI that has a tool allowlist receives the declaration in its own tool names, in the vocabulary's order: Claude Code `tools: Read, Grep, Glob, WebFetch, WebSearch`, Copilot CLI `tools: [read, search, web]`, Gemini CLI the native `read_file`, `grep_search`, `web_fetch` family, Antigravity CLI `tools: [read_file, search_web]`. The mapping table, the Copilot and Gemini omissions (`skill` and `message` on Copilot, `agent` and `message` on Gemini, each with one `tools-drop` record, and a build failure when nothing is left) and the Antigravity mapping (`skill` omitted, an agent that declares nothing gets the vendor's all-tools line) are normative in [`artifacts/FORMAT.md`](../artifacts/FORMAT.md). A source that declares nothing behaves exactly as before on Claude Code, Copilot CLI and Gemini CLI; on Antigravity CLI it gets `tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]`. A declaration the build cannot map (not a list, empty, a name outside the vocabulary, a duplicate) stops the build, naming the file, the key, the value and the eight classes.

A tool allowlist withholds every tool it does not name. On Claude Code that includes the MCP tools, unless listed, and `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite` (<https://code.claude.com/docs/en/sub-agents>, read 2026-11-11; the page states that an allowlist excludes the MCP tools it does not list, and that `SendMessage`, `ToolSearch` and `TodoWrite` are withheld too is an inference from it). `SendMessage` and `Skill` are expressed by the classes `message` and `skill`; MCP tools, `ToolSearch` and `TodoWrite` remain outside the eight classes, so an agent whose body requires one of those three SHALL NOT declare `metadata.tools` until the vocabulary covers it, and an agent whose body requires `Skill` or `SendMessage` names `skill` or `message` in its allowlist. On the shared `.claude/agents/` surface, Copilot CLI treats `Bash`, `Read`, `Edit`, `Write`, `Grep`, `Glob`, `WebFetch`, `WebSearch` and `Task` as aliases of its own names; `Agent` is not an alias and is ignored there, as are `Skill` and `SendMessage`, so a declared `agent`, `skill` or `message` class reaches Claude Code but not a Copilot reader of that directory, which fails toward fewer tools.

The rule: an allowlist withholds every tool it does not name, so an editing agent's allowlist names skill. An allowlist MAY be declared for any agent. It withholds `Skill` and `SendMessage` too, so an agent that has `edit` or `execute` and omits `skill` loses the skill listing and the `Skill` tool its body tells the model to use, and an agent that reports to its caller through `SendMessage` and omits `message` loses that channel; every allowlist that contains `edit` or `execute` therefore names `skill`, and the allowlist of an agent that talks to its caller through `SendMessage` names `message` (ADR-0025, *Path to the targets*). `scripts/check-component-metadata-keys.ts` enforces the `skill` part on `core` and `library` sources, rejects `metadata.tools` on a skill or command source, and leaves `message` to review; the adopter tiers (`community`, `org`) are outside the check. With `execute` the restriction still protects nothing, since a shell can write files and mutate remote state: for such an agent the allowlist is a context-size tool. An agent with an allowlist needs no sentence of its own about the withheld MCP tools: the conventions block that the build appends to every agent ([spec 0306](../specs/0306-subagent-conventions-block.md)) tells it to report a friction in its final reply.

## The build

`scripts/build-components.ts` is the compiler. It is tier-agnostic: it discovers
every tier directory under `artifacts/` and compiles each one, routing the
output by tier. Core components are written into the committed project tree
(`.claude/`, `.gemini/`, `.github/`, `.agents/`); non-core tiers are written into a
gitignored staging tree from which the setup scripts install to the user home.

```bash
task build-components           # All tools
task build-components-gemini    # Gemini CLI only
task build-components-claude    # Claude Code only
task check-components           # Drift detection (used in CI)
```

A drift check (`--check`) verifies that the committed outputs match what the
sources would generate, so a build output cannot silently fall out of sync with
its source. The full invocation reference is in
[`artifacts/FORMAT.md`](../artifacts/FORMAT.md).

The build is TypeScript and needs Node.js 24 or newer. `js-yaml` comes from
the setup dependency step, which installs the production dependencies
(`npm ci --omit=dev --workspaces=false`, hash-gated on `package-lock.json`).
Run the two commands below as separate steps, not chained with `&&`:

```bash
node scripts/lib/node-floor-guard.js
node scripts/build-components.ts
```

A checkout set up before the TypeScript build landed has no `js-yaml`
installed. Its per-component install (the `manage-*` scripts) prunes
`dist/<tier>/<cli-root>` first, then runs the build and fails with the
missing-dependency diagnostic naming `js-yaml` until setup is re-run.
Nothing is lost: the next successful run rebuilds `dist/<tier>/<cli-root>`.

## Provenance and versioning

Each component carries a `metadata.provenance` block recording its canonical
repository, its feedback target, and its version. The `version` field follows
Semantic Versioning, and any change to a shipped source must bump it in the same
diff — a CI gate (`scripts/check-skill-versions.ts`) enforces this. The
provenance block is what lets feedback flow back to the right repository after a
fork and what lets the harness loop pin the contract observed when a friction
was reported. The feedback target is resolved **per tier**: components in
upstream-owned tiers (`core`, `library`) always route feedback to their
`canonical` repository, while adopter-owned tiers (`community`, `org`) route to
the fork's configured `feedback_repo`. The forking workflow, placeholder
resolution, and version semantics are detailed in
[`artifacts/FORMAT.md`](../artifacts/FORMAT.md).

## Retiring a shipped agent

Remove an agent in its own pull request, and keep its skill.

1. Classify every `git grep -n <name>` hit as agent, skill or history, because an agent often shares its name with its
   skill. Change only the agent hits.
2. Delete `artifacts/<tier>/agents/<name>/`, run the build, then `git rm` the four compiled copies, which the build does
   not remove. For a `library` agent the copies are untracked, under `dist/library`: delete them there.
3. Update the files that change every time: `docs/layers.md`, the model grid of this page, the agent-team-protocol
   pages, the agent counts and baselines in `scripts/tests/` (with the resolve oracles), and the source-count and
   agent-count floors of `render-command.test.ts`, `build-components-yaml-corpus.test.ts`,
   `build-components-hardening-yaml.test.ts` and `model-resolve-profile.test.ts`.
4. Amend in place the specs that require the agent (`git grep <name> -- specs`).
5. State what happens to installed copies. Setup installs a `library` agent into the user's home: add its name to
   `RETIRED_LIBRARY_AGENTS` in `scripts/lib/setup/retired-agents.ts`, so that setup stops installing it and moves an
   installed copy to a backup (spec 0256 R48). Setup never installs a `core` agent.

The full test suite catches a missed baseline, count or oracle. `check-markdown-links` catches a dead link. Nothing
catches a stale mention in prose, hence step 1.

## Where to read next

- The normative format contract: [`artifacts/FORMAT.md`](../artifacts/FORMAT.md).
- How tiers are owned and synced: [Layer taxonomy and boundary contract](layers.md).
- The harness components you may author against:
  [Harness engineering](harness-engineering.md).
