# <!-- org-format: org Organization Component Format -->Unified Community Component Format<!-- org-format: end-org -->

<!-- org-format: org This document specifies the single-source format of the components of the organization directory, in the tiers `org` and `community`. The `community` tier is the sandbox tier: its components move to `org` by promotion. Components written in this format are compiled by `node crewrig build` into tool-specific outputs for Gemini CLI and Claude Code. -->
This document specifies the single-source format for community components
in `artifacts/community/`. Components written in this format are compiled by
`scripts/build-components.ts` into
tool-specific outputs for Gemini CLI
and Claude Code.<!-- org-format: end-org -->

## Principles

1. **One source file, multiple targets** — the prompt/logic content is
   written once and shared across all tools.
2. **Universal metadata** is required — `name`, `description`, `type`.
3. **Tool-specific overrides** are optional — only needed when a tool
   requires metadata beyond the universal fields.
4. **The body is never duplicated** — install scripts extract the body
   and wrap it in the target tool's format.

## Supported Component Types

| Type | Source location | Gemini CLI output | Claude Code output |
|------|----------------|-------------------|--------------------|
| `skill` | <!-- org-format: org `artifacts/org/skills/<name>/SKILL.md` -->`skills/<name>/SKILL.md`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.gemini/skills/<name>/SKILL.md` -->`.gemini/skills/<name>/SKILL.md`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.claude/skills/<name>/SKILL.md` -->`.claude/skills/<name>/SKILL.md`<!-- org-format: end-org --> |
| `command` | <!-- org-format: org `artifacts/org/commands/<name>.md` -->`commands/<name>.md`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.gemini/commands/<name>.toml` -->`.gemini/commands/<name>.toml`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.claude/skills/<name>/SKILL.md` -->`.claude/skills/<name>/SKILL.md`<!-- org-format: end-org --> |
| `agent` | <!-- org-format: org `artifacts/org/agents/<name>/AGENT.md` -->`agents/<name>/AGENT.md`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.gemini/agents/<name>.md` -->`.gemini/agents/<name>.md`<!-- org-format: end-org --> | <!-- org-format: org `dist/org/.claude/agents/<name>.md` -->`.claude/agents/<name>.md`<!-- org-format: end-org --> |

This table shows the two outputs common to every component kind; each kind
also compiles to GitHub Copilot CLI (<!-- org-format: org `dist/org/.github/skills/…` or `dist/org/.github/agents/…` -->`.github/skills/…` or `.github/agents/…`<!-- org-format: end-org -->)
and Antigravity CLI (<!-- org-format: org `dist/org/.agents/skills/…` or `dist/org/.agents/agents/…` -->`.agents/skills/…` or `.agents/agents/…`<!-- org-format: end-org -->). Neither Copilot
nor Antigravity has a first-class slash-command file format, so `command`
sources compile to a wrapper skill on both — four build outputs in total, not
two. The full four-surface breakdown for `command` is in
[Build Outputs](#build-outputs) below.

The hooks of an organization have their own format, described in [Hooks](#hooks).
The other hooks, policies, and MCP servers use JSON formats and are handled
separately <!-- org-format: org outside the compile of skills, commands and agents described here. -->by the build script (merged into tool-specific config files).<!-- org-format: end-org -->

## Source File Format

Every source file uses Markdown with YAML frontmatter:

```markdown
---
# === Universal metadata (required) ===
name: my-component
description: "Brief description used for discovery and activation"
type: skill           # skill | command | agent

# === Gemini CLI overrides (optional) ===
# Only include if Gemini needs different metadata than the universal fields.
# Omit entirely to use universal defaults.
gemini:
  # No extra fields needed for most skills.
  # For commands: no overrides needed (description + body used as-is).

# === Claude Code overrides (optional) ===
# Only include if Claude Code needs extra metadata.
# Omit entirely to use universal defaults.
claude:
  allowed-tools:
    - Read
    - Write
    - Edit
    - Bash
    - Grep
    - Glob
  user-invocable: true
  # disable-model-invocation: false  # default
---

# Component Title

Prompt content here — shared across ALL tools, written once.

## Sections

Detailed instructions, workflows, constraints...
```

## Field Reference

### Universal Fields (required)

<!-- org-format: fields not-read=type -->
| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Component identifier (kebab-case) |
| `description` | string | Brief description for discovery. Used by both tools. |
| `type` | string | `skill`, `command`, or `agent` |
| `metadata` | mapping | Optional container recognized by the agentskills.io spec for non-standard keys. <!-- org-format: org The build reads `metadata.provenance`, `metadata.model` and `metadata.tools`; their fields are listed in this section and below. -->crewrig curates `metadata.provenance` here (see [Provenance & Forks](#provenance--forks)).<!-- org-format: end-org --> |

<!-- org-format: emit
| Field | Type | Read by build | Description |
|---|---|---|---|
| `license` | string | yes | License of the component. Copied into every skill output and into the Claude Code agent output, when present and not empty or `null`. |
| `compatibility` | string | yes | Copied into every skill output, when present and not empty or `null`. |

| Field | Type | Read by build | Description |
|---|---|---|---|
| `metadata.provenance.version` | string | yes | The component's own version, `MAJOR.MINOR.PATCH`, copied into the provenance marker of each output. A component whose committed base already carries it bumps it in the same change whenever its content changes. |
| `metadata.provenance.canonical` | string | yes | The origin of the component, a URL. The build replaces the placeholder `${CANONICAL_REPO}` in every output by the `canonical_repo` of the organization's `crewrig.config.toml`. |
| `metadata.provenance.feedback` | string | yes | Where feedback about the component is sent. The build replaces the placeholder `${FEEDBACK_REPO}` in every output by the `feedback_repo` of `crewrig.config.toml`. |
-->

### Gemini CLI Overrides (optional)

The `gemini:` section is rarely needed. The build script uses universal
fields by default:

- For `skill`: generates a SKILL.md with `name` and `description` in
  the frontmatter, body as-is.
- For `command`: generates a `.toml` file with `description` and the
  body wrapped in `prompt = """..."""`.
- For `agent`: generates a flat <!-- org-format: org `dist/org/.gemini/agents/<name>.md` -->`.gemini/agents/<name>.md`<!-- org-format: end-org --> file with YAML
  frontmatter (`name`, `description`) — required by Gemini CLI's
  sub-agent discovery — followed by the body as the system prompt.

### Claude Code Overrides (optional)

The `claude:` section adds Claude Code-specific frontmatter fields:

<!-- org-format: fields prefix=claude -->
| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `allowed-tools` | string[] | *(none)* | Tools the skill or command can use. Skills and commands only: no agent emitter reads it, so an agent source declares its allowlist under `metadata.tools` (below) |
| `user-invocable` | boolean | `true` | Can the user invoke with `/name`? |
| `disable-model-invocation` | boolean | `false` | Prevent auto-invocation? |
| `context` | string | *(none)* | Run context (`fork` for isolated subagent) |
| `agent` | string | *(none)* | Agent type (`Explore`, `Plan`, etc.) |

<!-- org-format: org **`model` and `effort` are native Claude Code per-agent frontmatter keys, not `claude:`-section fields an agent source authors.** A compiled Claude Code agent output's `model:` and `effort:` frontmatter, when present, is written by the build from the capability profile of the agent (`metadata.model`) through the model mapping of the target. A source that declares `claude.model` or `claude.effort` under its `claude:` section gets no such line: no build step reads those keys. -->
**`model` and `effort` are native Claude Code per-agent frontmatter keys, not
`claude:`-section fields an agent source authors.** A compiled Claude Code
agent output's `model:` and `effort:` frontmatter, when present, is written
by a model-mapping resolution (spec 0198) directing a source's capability
profile onto that surface — never by a source declaring
`claude.model` or `claude.effort` under its `claude:` section. A
source-authored `claude.model` or `claude.effort` is read by no build step
(spec 0200 requirement 26). The two keys stay recorded here, and not
deleted, because `model-mappings/claude.yml` grounds both of its
frontmatter items on a citation of this record.<!-- org-format: end-org -->

### `metadata.model:` (optional, agent sources only)

An **agent** source (`type: agent`) MAY declare a CLI-agnostic **capability
profile** under `metadata.model:`, sibling of `metadata.provenance:`<!-- org-format: org --> (spec
0195)<!-- org-format: end-org -->. It states what the agent's work needs from a model — never a
concrete model, vendor, or CLI-namespaced key — and is optional: a source
carrying no `metadata.model:` mapping, or one that declares no axis and no
tuning knob, keeps exactly the behavior it has today (session-model
inheritance). Skills and commands do not carry this field.

`metadata.model:` is the **only** surface on which an agent source
declares a model need — there is no other key, on any section, that
states one. <!-- org-format: org A source's `metadata:` block carries the keys `provenance`, `model` and, on an `AGENT.md` only, `tools`. The build reads those keys and does not refuse another key of `metadata:`, nor a `tools` key on a skill or a command, which it ignores. -->On the upstream-owned tiers (`artifacts/core/` and
`artifacts/library/`), a source's `metadata:` block admits exactly three
keys, `provenance`, `model` and, on an `AGENT.md` only, `tools`;
`scripts/check-component-metadata-keys.ts` is the gate that rejects any
other, and `tools` on a skill or command source (spec 0200 requirement 8,
spec 0291 R9).<!-- org-format: end-org -->

<!-- org-format: fields prefix=metadata.model -->
| Key | Type | Domain | Unconstrained state |
|---|---|---|---|
| `intelligence` | string | `minimal`, `low`, `medium`, `high`, `xhigh`, `xxhigh`, `max` (ascending) | *(axis omitted — no model is selected)* |
| `reasoning` | string | `none`, `low`, `medium`, `high`, `xhigh`, `max` (ascending) | *(axis omitted)* |
| `specialization` | string | open enum of kebab-case tokens | `general` |
| `context` | integer | a positive token count (a floor) | *(axis omitted)* |
| `speed` | string | `standard`, `fast` | `standard` |
| `modalities` | string[] | subset of `text`, `vision`, `image-out` | `[text]` (or an absent/empty list) |
| `locality` | string | `any`, `local-only` | `any` |
| `tuning` | mapping | the five keys below | *(mapping omitted or empty)* |

`tuning:` admits exactly:

<!-- org-format: fields prefix=metadata.model.tuning -->
| Key | Type | Domain |
|---|---|---|
| `temperature` | number | `0.0` to `2.0` inclusive |
| `top-p` | number | greater than `0.0`, at most `1.0` |
| `top-k` | integer | at least `1` |
| `max-output-tokens` | integer | at least `1` |
| `max-turns` | integer | at least `1` |

<!-- org-format: org A key outside these eight, or a `tuning:` key outside these five, is reported by `node crewrig author check`, and `build` never refuses it. A value outside a closed domain is reported the same way; an unenumerated `specialization` value is not, because that axis is an open enum. `build` resolves a profile it cannot read against the mapping, the keys it cannot read degrading rather than failing. -->
A key outside these eight, or a `tuning:` key outside these five, is
rejected at authoring time by `scripts/check-agent-profiles.ts` — a
hermetic check over the source and these domains alone, consulting no
mapping. A value outside a closed domain is rejected the same way; an
unenumerated `specialization` value is not, because that axis is an open
enum. The check never runs inside the build and its rejection never blocks
a build: a profile it rejects is still resolved against, the keys it
cannot read degrading rather than failing (spec 0198 R39).<!-- org-format: end-org -->

<!-- org-format: org The per-CLI mapping that turns a declared profile into a target's native fields or prose is `model-mappings/<target>.yml` of the framework. An organization changes what a mapping resolves to for its own components with `model-mappings/<target>.org.yml` in the organization directory, which the build merges with the framework's mapping. -->
The per-CLI mapping that turns a declared profile into a target's native
fields or prose lives in `model-mappings/<target>.yml`, normatively
described in [`docs/model-mapping-format.md`](../docs/model-mapping-format.md);
the resolution that reads a mapping and a profile together is
`scripts/lib/model-resolve.ts` (its Bash predecessor was retired in row I2), consumed by `scripts/build-components.ts`.
How an adopting organization changes what a mapping resolves to for its own
fork is documented in
[`docs/org-model-mapping-override.md`](../docs/org-model-mapping-override.md);
what the migration of the core agents and of the compiled Claude Code layout
asks of that organization is documented in
[`docs/agent-profile-migration.md`](../docs/agent-profile-migration.md).<!-- org-format: end-org --><!-- org-format: omit-begin -->

**Obligation:** a later amendment of spec 0195 that changes one of the domains
above SHALL update this section and `scripts/check-agent-profiles.ts` in
the same change — the same obligation
[`docs/model-mapping-format.md`](../docs/model-mapping-format.md) → *Domains*
already carries for the mapping side.<!-- org-format: omit-end -->

### `metadata.tools:` (optional, agent sources only)

An **agent** source MAY declare which classes of tool the agent needs under
`metadata.tools:`, sibling of `metadata.model:`<!-- org-format: org --> (spec 0291)<!-- org-format: end-org -->. It is a
non-empty YAML list of strings drawn from a closed vocabulary, without
duplicates, and CLI-agnostic like the capability profile: each emitter
translates the classes to its own CLI's tool names, in the vocabulary's
order whatever the order in the source. The key is opt-in on Claude Code,
Copilot CLI and Gemini CLI: an agent that declares nothing gets no `tools`
key there and compiles <!-- org-format: org without a `tools` key -->exactly as it did before<!-- org-format: end-org -->. On Antigravity CLI an agent
that declares nothing gets the vendor's all-tools line (see below). A top-level `tools:` key is never used, because the root
frontmatter keeps to the agentskills.io fields.

```yaml
metadata:
  model:
    intelligence: high
  tools: [read, search, web]
```

<!-- org-format: emit
| Field | Type | Read by build | Description |
|---|---|---|---|
| `metadata.tools` | string[] | yes | Agent sources only. A non-empty list, without duplicates, of the classes `read`, `search`, `edit`, `execute`, `web`, `agent`, `skill` and `message`. The build refuses any other value, an empty list and a duplicate. |
-->

| Class | Claude Code | Copilot CLI | Gemini CLI |
|---|---|---|---|
| `read` | `Read` | `read` | `read_file`, `read_many_files`, `list_directory` |
| `search` | `Grep`, `Glob` | `search` | `grep_search`, `glob` |
| `edit` | `Edit`, `Write` | `edit` | `write_file`, `replace` |
| `execute` | `Bash` | `execute` | `run_shell_command` |
| `web` | `WebFetch`, `WebSearch` | `web` | `web_fetch`, `google_web_search` |
| `agent` | `Agent` | `agent` | *(none)* |
| `skill` | `Skill` | *(none)* | `activate_skill` |
| `message` | `SendMessage` | *(none)* | *(none)* |

- Claude Code receives a comma-separated string, `tools: Read, Grep, Glob`.
  Copilot CLI and Gemini CLI receive a one-line flow sequence, such as
  `tools: [read, search]`. The line follows the directed `model:` line and
  precedes the <!-- org-format: org `metadata` block of the output -->provenance block<!-- org-format: end-org -->.
- Gemini CLI documents that subagents cannot call other subagents, so the
  `agent` class has no Gemini name, and it documents no tool that sends a
  message to a parent agent, so `message` has none either. Copilot CLI names
  no skill tool and no tool for messaging a caller, so `skill` and `message`
  have no Copilot name. Each emitter omits such a class with one
  `tools-drop` record per agent (reason `no-equivalent-on-cli`), and a
  declaration that leaves no tool on that CLI stops the build, naming the
  CLI and the reason, rather than write an empty list. <!-- org-format: org The empty cells of the table have no name on that CLI, and a name is never guessed. -->The empty cells are
  `[GAP-confirmation]` in `docs/cli-matrix/parity-gaps.md`: a name is never
  guessed (spec 0291 R28, R29).<!-- org-format: end-org -->
- Antigravity CLI always receives a `tools` line, written after `description`
  and before `metadata` (<!-- org-format: org  -->spec 0291 R37 to R41; <!-- org-format: end-org -->names pinned to `agy`
  1.5.9, probed 2026-11-15). `read` and `search` map to
  `read_file`; `edit`: `edit_file`, `write_file`; `execute`: `run_command`,
  `manage_task`; `web`: `search_web`; `agent`: `invoke_subagent`; `message`:
  `send_message`; each name is written once. `skill` has no Antigravity name:
  it is omitted with one `tools-drop` record (reason `no-equivalent-on-cli`),
  and a declaration of `skill` alone stops the build. `search` has no
  dedicated name, so it narrows to `read_file`. `grep_search`,
  `find_by_name`, `list_dir` and `read_url_content` pass the `agy` registry
  check but reach the model as nothing, so they are never emitted. An agent
  with no `metadata.tools` gets `tools: [read_file, edit_file, write_file,
  run_command, manage_task, search_web]`, the vendor's rendering of "all
  tools": an omitted key gives a read-only default on `agy`. That line
  broadens such an agent (`run_command`, `edit_file`, `write_file`) and
  narrows it (`schedule`, `generate_image`, and `send_message` as main
  agent are no longer received). A renamed tool fails loudly at agent start;
  a name that turns into a silent no-op does not, <!-- org-format: org so the framework re-probes its table of names on each Antigravity CLI bump. -->so re-probe the table on
  each Antigravity CLI bump
  ([`docs/cli-matrix.md`](../docs/cli-matrix.md), row 4c).<!-- org-format: end-org -->
- The build stops, naming the source file, the key, the offending value and
  the eight classes, when `metadata.tools` is not a list, is empty, holds a
  string outside the vocabulary or holds a duplicate, whichever CLI targets
  are selected.

**What an allowlist withholds.** A tool allowlist withholds every tool it
does not name. On Claude Code this includes the MCP tools, unless listed,
and `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite`, of which
`SendMessage` and `Skill` are now expressed by the classes `message` and
`skill`; MCP tools, `ToolSearch` and `TodoWrite` remain outside the eight
classes (<https://code.claude.com/docs/en/sub-agents>, read 2026-11-11; that
page states that an allowlist excludes the MCP tools it does not list; that
it also withholds `SendMessage`, `ToolSearch` and `TodoWrite` is an
inference from it, not a statement). An agent whose body requires one of
the latter three SHALL NOT declare `metadata.tools` until the vocabulary
covers it, and an agent whose body requires `Skill` or `SendMessage` names
`skill` or `message` in its allowlist. An agent with an allowlist needs no
sentence of its own about the withheld MCP tools: the conventions block that the
build appends to every agent already tells it to report a friction in its final
reply.

**The rule:** an allowlist withholds every tool it does not name, so an editing agent's allowlist names skill.
An allowlist MAY be declared for any agent, whatever its classes. It withholds
`Skill` and `SendMessage` like every tool it does not name, so an agent that
has `edit` or `execute` and omits `skill` loses the skill listing and the
`Skill` tool its body tells the model to use, and an agent that reports to
its caller through `SendMessage` and omits `message` loses that channel. The
`skill` class is therefore named by every allowlist that contains `edit` or
`execute`, and the `message` class by every allowlist of an agent whose body
talks to its caller through `SendMessage`<!-- org-format: org  --> (ADR-0025, *Path to the targets*)<!-- org-format: end-org -->. <!-- org-format: org The build does not refuse a combination of classes on any tier: it accepts the whole vocabulary, and the choice of classes, `message` in particular, which depends on the body, is left to review. -->
`scripts/check-component-metadata-keys.ts` enforces the part it can decide on
`artifacts/core/` and `artifacts/library/`, rejecting a `metadata.tools` that
contains `edit` or `execute` and not `skill`; it does not judge `message`,
which depends on the body and is left to review. The adopter tiers
(`artifacts/community/`, `artifacts/org/`) and the build itself are not bound
by it and accept the whole vocabulary.<!-- org-format: end-org --> With `execute` the restriction still
protects nothing, since a shell can write files and mutate remote state: for
such an agent the allowlist is a context-size tool, not a protection.

**<!-- org-format: org The shared agent folder of Claude Code. -->The shared `.claude/agents/` surface.<!-- org-format: end-org -->** Copilot CLI also reads <!-- org-format: org the Claude Code agent folder -->
`.claude/agents/`<!-- org-format: end-org -->. It treats `Bash`, `Read`, `Edit`, `Write`, `Grep`,
`Glob`, `WebFetch`, `WebSearch` and `Task` as aliases of its own names, but
`Agent` is not an alias and is ignored there, nor are `Skill` and
`SendMessage`. A declared `agent`, `skill` or `message` class therefore
reaches Claude Code but not a Copilot reader of that directory, which fails
toward fewer tools.

## Build Outputs

### Skill: <!-- org-format: org `artifacts/org/skills/<name>/SKILL.md` -->`artifacts/core/skills/<name>/SKILL.md`<!-- org-format: end-org -->

Gemini CLI → <!-- org-format: org `dist/org/.gemini/skills/<name>/SKILL.md` -->`.gemini/skills/<name>/SKILL.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: <description>
---
<body>
```

Claude Code → <!-- org-format: org `dist/org/.claude/skills/<name>/SKILL.md` -->`.claude/skills/<name>/SKILL.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: <description>
allowed-tools:        # from claude.allowed-tools (if present)
  - Read
  - Bash
user-invocable: true  # from claude.user-invocable (if present)
---
<body>
```

### Skill resource subfolders (<!-- org-format: org `scripts`, `references`, `assets` -->`scripts/`, `references/`, `assets/`<!-- org-format: end-org -->)

Per the [Agent Skills spec](https://agentskills.io/specification), a
skill may ship three optional resource subfolders alongside its
`SKILL.md`:

| Subfolder | Purpose |
|---|---|
| <!-- org-format: org `scripts` -->`scripts/`<!-- org-format: end-org --> | Executable code the skill invokes (Python, Bash, JavaScript). |
| <!-- org-format: org `references` -->`references/`<!-- org-format: end-org --> | Additional documentation loaded on demand. |
| <!-- org-format: org `assets` -->`assets/`<!-- org-format: end-org --> | Templates, fixtures, static resources. |

When present in a source under <!-- org-format: org `artifacts/org/skills/<name>/` -->`artifacts/core/skills/<name>/`<!-- org-format: end-org -->,
these subfolders are **propagated verbatim** to both build outputs<!-- org-format: org  (`dist/org/.gemini/skills/<name>/<subfolder>/...` and `dist/org/.claude/skills/<name>/<subfolder>/...`). -->
(`.gemini/skills/<name>/<subfolder>/...` and
`.claude/skills/<name>/<subfolder>/...`).<!-- org-format: end-org --> Executable bits are
preserved. Skill bodies should reference resources by path relative
to the skill root (e.g. <!-- org-format: org `tools/curate.ts` -->`scripts/curate.ts`<!-- org-format: end-org -->), so the same invocation
works regardless of whether the skill lives at project level<!-- org-format: org  or user level -->
(`.gemini/.claude/`) or user level (`~/.gemini/`, `~/.claude/`)<!-- org-format: end-org -->.

### Command: <!-- org-format: org `artifacts/org/commands/<name>.md` -->`artifacts/<tier>/commands/<name>.md`<!-- org-format: end-org -->

Gemini CLI → <!-- org-format: org `dist/org/.gemini/commands/<name>.toml` -->`.gemini/commands/<name>.toml`<!-- org-format: end-org -->

```toml
description = "<description>"

prompt = """
<body>
"""
```

Claude Code → <!-- org-format: org `dist/org/.claude/skills/<name>/SKILL.md` -->`.claude/skills/<name>/SKILL.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: <description>
user-invocable: true
allowed-tools:        # from claude.allowed-tools (if present)
  - Read
  - Bash
---
<body>
```

GitHub Copilot CLI → <!-- org-format: org `dist/org/.github/skills/<name>/SKILL.md` -->`.github/skills/<name>/SKILL.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: "<description>"
allowed-tools:         # from claude.allowed-tools (if present)
  - Read
  - Bash
---
<body>
```

Antigravity CLI → <!-- org-format: org `dist/org/.agents/skills/<name>/SKILL.md` -->`.agents/skills/<name>/SKILL.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: "<description>"
---
<body>
```

Neither Copilot nor Antigravity has a first-class slash-command file format,
so <!-- org-format: org the build -->`build_commands`<!-- org-format: end-org --> compiles a command source into a user-invocable skill on
both — <!-- org-format: org the same fallback the build uses for its own skill and agent outputs on these two CLIs. -->the same fallback `build_skills` and `build_agents` already use for
their own Copilot and Antigravity outputs.<!-- org-format: end-org -->

### Agent: <!-- org-format: org `artifacts/org/agents/<name>/AGENT.md` -->`artifacts/core/agents/<name>/AGENT.md`<!-- org-format: end-org -->

Gemini CLI → <!-- org-format: org `dist/org/.gemini/agents/<name>.md` -->`.gemini/agents/<name>.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: <description>
metadata:          # propagated when source declares metadata.provenance
  provenance:
    canonical: ...
    feedback: ...
    version: ...
---
<body — becomes the agent's system prompt>
```

Claude Code → <!-- org-format: org `dist/org/.claude/agents/<name>.md` -->`.claude/agents/<name>.md`<!-- org-format: end-org -->

```yaml
---
name: <name>
description: <description>
license: <license>        # when the source declares it
model: <model>            # directed by the model mapping when the source declares an intelligence rung
tools: <Claude names>     # when the source declares metadata.tools
omitClaudeMd: true        # always, last line before the spliced metadata block (spec 0306)
---
<body>

<conventions block>
```

Every compiled agent, on all four CLIs, ends with a blank line and the
verbatim text of <!-- org-format: org the conventions block of the framework -->`artifacts/core/fragments/subagent-conventions.md` (spec
0306)<!-- org-format: end-org -->, appended by the build; an agent source never carries it, and a body
line equal to the fragment's heading fails the build. The `omitClaudeMd` key
exists on Claude Code only. <!-- org-format: org The rules of the block are hard-coded in the framework (`gh`, Gitmoji), and a subagent does not load the instruction file of the project. -->Trade-off for adopters: the block's rules are
hard-coded in core (`gh`, Gitmoji), a subagent does not load `AGENTS.org.md`,
and the fragment path is `strict` in `.crewrig/core-paths.txt`, so a local edit
is not kept.<!-- org-format: end-org -->

Copilot CLI → <!-- org-format: org `dist/org/.github/agents/<name>.md` -->`.github/agents/<name>.md`<!-- org-format: end-org --> carries the same `name`,
`description`, directed lines and `tools:` (its own primary names, as a flow
sequence); Antigravity CLI → <!-- org-format: org `dist/org/.agents/agents/<name>.md` -->`.agents/agents/<name>.md`<!-- org-format: end-org --> carries `name`,
`description` and the <!-- org-format: org `metadata` block -->provenance block<!-- org-format: end-org --> only. Gemini CLI's file above gains
`model:` and `tools:` (native Gemini names) the same way.

The model has one carrier at a time<!-- org-format: org --> (spec 0291 R2)<!-- org-format: end-org -->: on Claude Code the
`model:` key carries it, and the description no longer ends with
`Run this agent on the <model> model.`; that sentence stays on the
Antigravity description, whose target has no frontmatter model surface, and
returns to Claude Code when the mapping's guard is `withheld`. Likewise the
reasoning rung is carried by `effort:` alone on Claude Code, without the
sentence `Give its work <rung> reasoning effort.`, which returns under
`withheld`<!-- org-format: org --> (spec 0291 R34)<!-- org-format: end-org -->.

## Hooks

A hook is a small Node.js script of your organization that runs in every colleague's AI
sessions. You write it once, with no CLI-specific code: `node crewrig setup` generates the
wiring of each CLI, and a runner translates the CLI's own data into the input below and
your answer into the form the CLI expects.

Each hook is one directory of the `org` tier, `artifacts/org/hooks/<name>/`, or of the
`community` tier, the sandbox, which has the same layout:

```text
artifacts/org/hooks/no-destroy/
├── hook.json        # the manifest, required
├── no-destroy.mjs   # the script it names, required
└── patterns.json    # any other file the script reads, optional
```

- `<name>` matches `[a-z][a-z0-9-]*`, has at most 40 characters, and is unique across both
  tiers.
- The directory holds at most 1 MiB, no symbolic link and no `node_modules`. The script
  uses the built-in modules of Node.js and the files of its own directory: no package is
  installed for it.
- An entry directly in `hooks/` whose name starts with a dot, such as `.gitkeep`, is
  ignored. Any other file there is an error.

### Hook manifest

`hook.json` is one JSON object with these keys and no other:

| Manifest key | Required | Value |
|---|---|---|
| `name` | yes | The name of the directory. |
| `description` | yes | One line of at most 200 characters. Colleagues read it before they accept the hook. |
| `event` | yes | `pre-tool` or `session-end`. |
| `script` | yes | A file name in the directory, ending in `.mjs` (ES module) or `.cjs` (CommonJS). |
| `tools` | no | `pre-tool` only: `any` (default) or `shell`, the tool calls that the script is run for. |
| `timeout` | no | Whole seconds from 1 to 60, 10 by default. |
| `on-error` | no | `pre-tool` only: `allow` (default) or `deny`, what happens when the hook fails. |

```json
{
  "name": "no-destroy",
  "description": "Refuses terraform destroy from an AI session",
  "event": "pre-tool",
  "script": "no-destroy.mjs",
  "tools": "shell",
  "on-error": "deny"
}
```

### Hook events

| Event | Runs | Can refuse | Not available on |
|---|---|---|---|
| `pre-tool` | before each tool call | yes | GitHub Copilot CLI |
| `session-end` | once, when a session ends | no | Antigravity CLI |

`build` and `setup` print one line for each hook and CLI that cannot be wired, with the
reason. The hook stays active on the other CLIs.

### Hook input

The script reads one JSON document on its standard input:

```json
{
  "event": "pre-tool",
  "cli": "claude",
  "cwd": "<working directory of the session>",
  "tool": {
    "kind": "shell",
    "name": "Bash",
    "input": { "command": "terraform destroy" },
    "command": "terraform destroy"
  }
}
```

- `cli` is `claude`, `gemini`, `copilot` or `antigravity`.
- `tool` is present for `pre-tool` only. `kind` is `shell` for a tool that runs a command
  given by the model, and `other` for every other tool. `command` is present when `kind`
  is `shell`.
- `tool.name` and `tool.input` are those of the CLI, unchanged, so they differ from one CLI
  to another. There is no class for tools that write files: filter on `tool.name` for that.
- For `session-end`, `sessionId` is present when the CLI gives one.
- A value that the CLI does not give is absent.

### Hook answer

| `pre-tool` script | Meaning |
|---|---|
| Exits 0 and writes nothing | Allow |
| Exits 0 and writes `{"decision":"allow"}` | Allow |
| Exits 0 and writes `{"decision":"deny","reason":"<text>"}` | Refuse, and show the reason |
| Anything else: another exit status, a signal, other output, more time than `timeout` | Error: `on-error` decides |

"Allow" means that the hook does not object: the CLI still applies its own permissions.
The reason is cut after 1000 characters. The answer and the exit status of a `session-end`
script are ignored.

```js
// no-destroy.mjs
process.stdin.setEncoding("utf8");
let text = "";
for await (const chunk of process.stdin) text += chunk;
const { tool } = JSON.parse(text);

if (/terraform +destroy/.test(tool.command)) {
  const reason = "The platform team destroys infrastructure. Open a request instead.";
  process.stdout.write(JSON.stringify({ decision: "deny", reason }));
}
```

### When a hook fails

`on-error` applies to a `pre-tool` hook that crashes, runs too long, answers something else
than the table above, or whose installed copy is missing or changed.

- **`allow`** (default): the call proceeds, with one line on standard error. A script that
  breaks must not stop every tool call on every colleague's machine.
- **`deny`**: the call is refused, with a message that names the hook and the cause. Choose
  it when the rule must hold even when the script has a defect.

Two cases do not follow `on-error`:

- A call that the hook covers is refused when it is larger than 4 MiB or nested more than
  200 levels deep. The model chooses the content of a call, and must not avoid the hook
  with its size or shape. Above 16 MiB the tool cannot be read, so the call is refused
  whatever `tools` says.
- When the runner cannot start, the CLI decides, and most let the call through. This
  happens when `node` is missing, or when `NODE_OPTIONS` loads a module that ends the
  process.

A `session-end` hook that fails prints one line and changes nothing.

### What a hook can do, and what protects you

- **A hook is arbitrary code.** It runs with the colleague's own privileges and environment
  on every matching tool call or session end. There is no sandbox.
- **Nothing in the framework verifies its content.** The framework checks its own archive by
  SHA-256, not the content of your organization. The review of pull requests in your
  repository is the only control, and the framework cannot enforce it.
- **The digest shows that what runs is what was installed**, not that it is safe. The runner
  checks it before each run. The copy, the wiring and the record belong to the same user
  account, so this detects an accident, not an attacker who holds that account.
- **A guard on a command text is a safety net**, not a wall: a model can write the same
  command in another way.

`setup` asks each colleague before it installs hooks, on every run. It lists every hook and
marks the ones that are new or changed. An answer of `no` removes the installed ones.

### Hook writing advice

- Keep a `pre-tool` hook fast. Each one starts Node.js on every tool call, `tools: "shell"`
  included, since the runner applies that filter.
- Do not allow a call because of `cwd` alone: a command can change directory before it acts.
- Do not repeat the command in a reason: it can hold a secret, and the CLI may record it.
- Never write into the hook's own directory: the digest check refuses the hook from then on,
  and the next `setup` discards the file. Write a log to a path of its own.
- Prefer a script in one file. A `.cjs` script that loads another file with `require` fails
  when a parent directory of its installed copy holds an invalid `package.json`.
- `build` writes a preview in `dist/<tier>/hooks/<name>/`: the files of the hook, and the
  wiring of each CLI in `crewrig-wiring.json`. When the hook has a file of that name, the
  preview puts `_` before its own.<!-- org-format: omit-begin -->

## Provenance & Forks

Components carry a `metadata.provenance:` block in their frontmatter that
survives forks and lets feedback flow back to the right repo. The block
is optional but recommended for any component intended to be re-shared.

`provenance` lives under `metadata:` to keep the root frontmatter
restricted to fields recognized by the
[agentskills.io specification](https://agentskills.io/specification)
(`name`, `description`, `license`, `compatibility`, `metadata`,
`allowed-tools`). The spec reserves `metadata:` for non-standard keys —
crewrig curates `provenance` there.

```yaml
---
name: my-component
description: "..."
type: skill
metadata:
  provenance:
    canonical: "${CANONICAL_REPO}"   # origin (audit + license trace)
    feedback:  "${CANONICAL_REPO}"   # MR target — upstream-owned tier ⇒ canonical
    version:   "1.0.0"               # version at build/import
---
```

The `feedback` target is governed **per tier**, not by a single fork-wide
setting:

- **Upstream-owned tiers** (`artifacts/core`, `artifacts/library`,
  `extensions/core`, `extensions/library`) MUST declare `feedback` equal to
  `canonical` (`"${CANONICAL_REPO}"`). A fork never diverts feedback away from
  components it does not own — frictions on upstream components always reach the
  upstream repo, regardless of the fork's `feedback_repo`. The
  `scripts/check-feedback-routing.ts` CI guard enforces this (see
  `task check-feedback-routing`).
- **Adopter-owned tiers** (`artifacts/community`, `artifacts/org`,
  `extensions/org`) use `feedback: "${FEEDBACK_REPO}"`, so a fork's own
  components route feedback to the fork's configured `feedback_repo`.

The build adds one field to the generated marker that a source never carries:
`package`, the `name` of the repository's root `package.json`. It is written
first (`package, extension, version, canonical, feedback`), in every generated
skill, agent and command on all four CLIs, and only for a source that has a
`metadata.provenance:` block. Authors never write it: a `package` key in a
source is dropped and replaced, and a `package.json` without a `name` fails the
build. The marker bytes are written by `scripts/lib/provenance-marker.ts`.

### Placeholder resolution

`${SHELL_LIKE}` placeholders are resolved at **build time** by
`scripts/build-components.ts` from `crewrig.config.toml` at the repo
root. Each line in the config file maps an uppercased key to a value:

```toml
canonical_repo = "https://github.com/crewrig/crewrig"
feedback_repo  = "https://github.com/crewrig/crewrig"
```

The build substitutes every `${KEY}` placeholder it encounters in the
generated outputs (`.gemini/`, `.claude/`) — frontmatter **and** body —
not only inside the `metadata.provenance:` block. This is intentional:
components may reference `${CANONICAL_REPO}` or other config keys in
their prompt body too. Source files keep the placeholders untouched.

### Forking workflow

When you fork crewrig (or a fork of it):

1. Edit `crewrig.config.toml` to point at your URLs. Typically:
   - Keep `canonical_repo` pointing at the upstream you forked from
     (audit trail).
   - Set `feedback_repo` to your own repo so harness feedback lands
     internally.
2. Run `task build-components` to regenerate the outputs with your
   values.
3. Commit both `crewrig.config.toml` and the regenerated outputs.

`feedback_repo` governs **adopter-owned tiers only** (`artifacts/community`,
`artifacts/org`, `extensions/org`). It has **no effect** on upstream-owned
components (`artifacts/core`, `artifacts/library`, `extensions/core`,
`extensions/library`): those always route feedback to `canonical`, so
overriding `feedback_repo` does **not** capture feedback on components you did
not author — that feedback keeps flowing to the upstream repository where the
components are maintained. This is by design (spec 0030) and enforced by
`scripts/check-feedback-routing.ts`.

### Extension skills & agents — generated markers

The placeholder/build-strip model above applies to `artifacts/` components.
A skill or agent shipped inside an **extension** (`extensions/core`,
`extensions/library`) is authored with plain `name`/`description` frontmatter
and **no provenance carrier** (spec 0316): Gemini CLI 0.42.0+ rejects any other
frontmatter key, and nothing needs one. The `<!-- crewrig-provenance: … -->`
marker is **generated at render time** on every rendered copy (R9): install
renders first and then places the build tree
(`scripts/lib/install/extension.ts`), so a rendered skill, agent or context
copy carries exactly one marker, and a stale line authored in a source never
reaches it.

- **Values come from the manifests.** `extension` is the `extension.json`
  `name`, `version` is the `package.json` version (stamped at render, so there
  is no authored copy to keep in lockstep), and `canonical`/`feedback` come
  from `provenance` in `extension.json` as literal URLs, never
  `${CANONICAL_REPO}` (a consumer cannot resolve a third-party origin).
- **Upstream tiers.** `feedback` MUST equal `canonical` (spec 0030 routing).
  The frontmatter/`yq`-based `check-feedback-routing.ts` cannot see an
  extension; enforcement lives in `scripts/lib/extension/validate-provenance.ts`,
  run by `build-extension.ts --check` (CI capability `extension-render`).
- **Native install.** A raw source installed in place carries no marker; its
  attribution comes from the path walk (spec 0316 R15).

See [`docs/cli-matrix.md`](../docs/cli-matrix.md) row 5c.

The `version:` field in `metadata.provenance:` is a literal
per-component string, not a placeholder. It tracks the component's own
evolution independently from the host repo.

### Version semantics (SemVer)

The `metadata.provenance.version` field follows
[Semantic Versioning](https://semver.org/)
(`MAJOR.MINOR.PATCH`):

| Bump | When |
|---|---|
| **PATCH** (`1.0.0 → 1.0.1`) | Friction-driven fix or wording change. The skill's contract is unchanged; an agent following `1.0.0` and an agent following `1.0.1` produce equivalent output. Most curator-driven fixes are PATCH. |
| **MINOR** (`1.0.1 → 1.1.0`) | Additive change. New section, new recognition signal, new payload field, new optional behavior. Backward-compatible — agents following `1.0.x` keep working unchanged. |
| **MAJOR** (`1.1.0 → 2.0.0`) | Breaking contract change. Removed payload fields, renamed required fields, semantics flip. Forks pinning `1.x` need to migrate consciously. |

**Bump rule.** Every PR that touches a `SKILL.md`, `AGENT.md`, or
`commands/*.md` source under any artifact tier — `artifacts/core/`,
`artifacts/library/`, or `artifacts/community/` — MUST bump
`metadata.provenance.version` in the same diff. CI enforces this via
`scripts/check-skill-versions.ts` (see `task check-skill-versions` for
the local invocation). Upstream-owned extension skills and agents (`extensions/core/`,
`extensions/library/`) are exempt: they carry no authored `metadata.provenance`
or carrier. Their marker is generated at render time from the extension's
`package.json` version (spec 0316), which the release step writes in lockstep
with `extension.json` and `scripts/check-extension-manifest-version.ts` checks.
The rationale:

- A friction tag captured `evidence: <path>:<line>` against an
  unspecified version drifts silently once the source changes. The
  version pins the contract observed at tag time.
- Forks that install at user level (`~/.gemini/`, `~/.claude/`) need
  a signal to re-pull. A version field with no bump = no signal.
- Maintainers triaging `harness-feedback` issues can compare the
  friction's observed version against the current canonical version
  and immediately see whether the friction has already been fixed.

The bump goes in the same PR as the change. A "version-only bump" PR
is not a thing — it always accompanies a content edit.

### Components without a `metadata.provenance:` block

Components shipped before the provenance contract existed (or
intentionally unscoped) build unchanged — the resolver only acts on
content that actually contains placeholders. There is no automatic
backfill.<!-- org-format: omit-end -->

## Parser Requirements

The build (<!-- org-format: org `node crewrig build` -->`scripts/build-components.ts`<!-- org-format: end-org -->) requires:

- **Node.js 24** or later, checked by <!-- org-format: org the framework's Node.js floor guard -->`scripts/lib/node-floor-guard.js`<!-- org-format: end-org --> before
  anything is written.
- **`js-yaml`** for YAML frontmatter parsing, a production dependency installed<!-- org-format: org  with the framework. -->
  by the setup dependency step (`npm ci --omit=dev --workspaces=false`).<!-- org-format: end-org --> The
  build needs neither `yq` nor `jq`.<!-- org-format: omit-begin -->

The extension and plugin builders (`scripts/build-extension.ts` and its
siblings, TypeScript since spec 0254; the shell shims were removed) need no `yq` or `jq`:
they run on Node.js 24 or later with `js-yaml` from the setup dependency step.
The Bash scripts that have not migrated still need:

- **`yq`** for YAML frontmatter parsing, and **`jq`** for JSON merging (hooks,
  policies, MCP servers), until row G1b of the TypeScript migration moves them.<!-- org-format: omit-end -->

## Validation Rules

1. Every<!-- org-format: org  source file MUST have `name`, `description`, and `type` in the frontmatter. This is a rule of the format that the author follows. `build` refuses a `name` that is a `..` path segment or holds a control character, skips with one warning and exit 0 a component with no `name`, does not read `type`, and reads `description` and the body without refusing an absent or empty one. The authoring skill applies the rule, and `node crewrig author check` reports part of it for a skill: a malformed `name`, a `name` that differs from its folder, and a missing or empty `description`. For a skill, an agent or a command, it reports as an error a component that `build` skips because it reads no `name`. --> source file MUST have `name`, `description`, and `type` in
   the frontmatter.<!-- org-format: end-org -->
2. The<!-- org-format: org  `type` field MUST be one of: `skill`, `command`, `agent`. `build` does not read `type`: it takes each component's kind from the folder that holds it, so it does not refuse a wrong `type`. No check reports a missing `type` on an agent or a command. --> `type` field MUST be one of: `skill`, `command`, `agent`.<!-- org-format: end-org -->
3. The<!-- org-format: org  body (content after the closing `---`) MUST NOT be empty. `build` does not refuse an empty body. No check reports an empty body of an agent or a command; the authoring skill applies the rule. --> body (content after the closing `---`) MUST NOT be empty.<!-- org-format: end-org -->
4. Tool-specific sections (`gemini:`, `claude:`) are optional.
5. Unknown fields in tool-specific sections are silently ignored.
6. Two components MUST NOT be installed under the same name into the same
   landing zone. The build refuses such a pair before writing anything, naming
   the colliding name and every tier that declares it<!-- org-format: org --> (spec 0119 R13)<!-- org-format: end-org -->. The
   bound is the landing zone, not the name: two components whose landing zones
   differ do not collide, however their names relate<!-- org-format: org --> (R12)<!-- org-format: end-org -->.

   The contrast is worth stating, because both halves are load-bearing:

   - **Legal.**<!-- org-format: org  A skill and an agent may share one name, such as `reviewer`: a skill lands in a folder named after it and an agent in a file named after it, so the pair builds. --> `architect` exists as both a skill and an agent. A skill lands
     in `.claude/skills/architect`, an agent in `.claude/agents/architect.md` —
     different landing zones, so the pair builds. Eight other name pairs in
     this repository are legal for the same reason. A `core` component may
     likewise share a name with an overlay one: `core` lands in the committed
     project tree, every overlay tier lands in the user home.<!-- org-format: end-org -->
   - **Refused.**<!-- org-format: org  A *command* and a *skill* sharing one name. Three of the four supported CLIs have no first-class slash-command format and compile a command into the skills namespace, so the pair would claim one landing zone under one name. Two policies of one name are refused on the same ground, even though nothing compiles a policy. --> A *command* and a *skill* sharing one name. Three of the four
     supported CLIs have no first-class slash-command format and compile a
     command into the skills namespace — `.claude/skills/<name>`,
     `.github/skills/<name>`, `.agents/skills/<name>` — so the pair would claim
     one landing zone under one name. Two tiers declaring one `policies` name
     is refused on the same ground, even though nothing compiles a policy.<!-- org-format: end-org -->

   The check keys on the installed target each component reaches, not on its
   source path, so it covers every type an install command can resolve —
   including `policies`, `hooks`, `themes` and `mcp-servers`, which no CLI
   compiles and which a guard scoped to build output could not reach.

<!-- org-format: org **What `build` enforces.** `build` refuses with exit 1 a `name` that is a `..` path segment or holds a control character, a `metadata.tools` value outside the vocabulary, and two components that claim one landing zone (rule 6). It skips a component with no `name` with one warning and exit 0. It does not read `type`, and it reads `description` and the body without refusing an absent or empty one. Rules 1 to 3 are rules of the format that the author follows: the authoring skill applies them, and `node crewrig author check` reports part of them (rule 1), a component that `build` skips included. No check reports an agent or a command with no `description` or `type`, or with an empty body. -->
<!-- org-format: end-org -->
