# ADR-0032: Keep agent tool allowlists by tool class, without command patterns

<!-- crewrig-doc: section=architecture-adr nav_order=320 published=true title="ADR 0032 — Keep agent tool allowlists by tool class, without command patterns" -->

## Status

Accepted

Accepted on 2026-12-25 at the PLAN gate of issue #1957.

**What this ADR changes today: nothing in the product.** No agent, spec, script or compiled file changes with it. In particular, the `security` agent still ships without an allowlist. The ADR records decisions and proposes one later change, to `security`, with the text to paste into the specs (*Amendment text*).

## Context

Issue #1957 asked for a scoped `execute` in `metadata.tools`, such as `Bash(node scripts/...:*)`, and for a way to name the `Skill`, `SendMessage` and MCP tools that an agent needs. Much of it has been settled since. Spec 0291 gained the classes `skill` and `message` and now lets any agent declare an allowlist (R17, R28), Antigravity CLI has a mapping (R37), `architect` and `pr-reviewer` declare an allowlist (#2022, #2188), and the three CI agents are retired (#2611 to #2613). Three points are left: the scoped `execute`, the MCP tools, and `security`, the only core agent with no allowlist.

## Decision

`metadata.tools` keeps its closed list of eight tool classes and takes no command pattern, because no supported CLI documents a pattern that its agent tool list enforces for a subagent. Naming an MCP tool is designed here but held until a first agent needs one. `security` is to declare `[read, search, execute, web, skill]`, and no other agent changes.

| Question of the issue | Answer |
|---|---|
| Scoped `execute` | No. |
| Grammar and validation of a pattern | None. An entry with a pattern is outside the vocabulary, and the build already refuses it (spec 0291 R10). |
| Rule in `scripts/check-component-metadata-keys.ts` | Unchanged. It already accepts `execute` and `edit`, and requires `skill` next to them. |
| Build mapping tables | Unchanged. The table for MCP names is in the held amendment. |
| `Skill` and `SendMessage` | Settled by the classes `skill` and `message`. |
| MCP tools | `mcp:<server>/<tool>` or `mcp:<server>/*`, held. |
| Antigravity gap | Closed for tool classes by spec 0291 R37. A command pattern has no equivalent in its tool list, as on the other three CLIs. |
| Migration | Only `security`. See *Verdict per agent*. |

## Evidence per CLI

Vendor pages were read on 2026-12-25. They state no CLI version unless one is given here. No CLI was run against a model for this ADR.

### Can the agent's tool list hold a command pattern?

| CLI | Syntax of a scoped command elsewhere | In the agent's `tools` key | Source |
|---|---|---|---|
| Claude Code | `Bash(git log *)` in permission rules | Not documented as enforced. A `disallowedTools` entry with a specifier "still removes the whole tool", and the type list in `Agent(...)` is ignored in a subagent. | [Subagents](https://code.claude.com/docs/en/sub-agents), [permissions](https://code.claude.com/docs/en/permissions); the rule form is also in `claude --help` 2.1.358 |
| Copilot CLI | `shell(git:*)` in `--allow-tool` and `--deny-tool` | No. "All unrecognized tool names are ignored", so the agent would lose its shell. | [Custom agents](https://docs.github.com/en/copilot/reference/custom-agents-configuration), [command reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) |
| Gemini CLI | `commandPrefix` in a policy rule | No. The loader checks each name against a fixed list, and a name with parentheses matches none, so the agent does not load. | [`agentLoader.ts`](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/agentLoader.ts) and [`tool-names.ts`](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/tools/tool-names.ts) at `65067659` |
| Antigravity CLI | `command(git)` in permission rules | No. The key lists tool names. The vendor warns that a wrong name "may cause the subagent process to hang", while our probe of `agy` 1.5.9 saw a clear failure at agent start (spec 0291 R46). | [Subagents](https://antigravity.google/docs/subagents), [permissions](https://antigravity.google/docs/permissions) |

Permission rules are not a substitute, because they apply to the whole session. On Copilot CLI and Antigravity CLI a subagent inherits the permissions of its parent. On Claude Code a deny rule applies to the main conversation and to its subagents alike.

### Can something else deny a command for one agent?

Yes, on the four CLIs, but never through the tool list.

| CLI | Mechanism | When it does not protect |
|---|---|---|
| Claude Code | `PreToolUse` hook in the agent frontmatter ([hooks](https://code.claude.com/docs/en/hooks)) | It is skipped until the folder is trusted. A crash or a timeout lets the call through, unless the hook sets `onFailure: "block"` (v2.1.295 or later). |
| Copilot CLI | `preToolUse` hook in the agent frontmatter ([hooks](https://docs.github.com/en/copilot/reference/hooks-reference)) | It needs workspace admission. A crash denies the call, but a timeout lets it through. |
| Gemini CLI | Policy rule with `subagent` and `commandPrefix` ([policy engine](https://geminicli.com/docs/reference/policy-engine/)) | The project tier is "currently non-functional", so the rule would have to live outside the project: in the user's home, in an extension or in an administrator's folder. |
| Antigravity CLI | `hooks` paths in the agent frontmatter; a `PreToolUse` hook can match `run_command` and deny it ([hooks](https://antigravity.google/docs/hooks)) | An execution error lets the call through. The per-agent field is documented only as a list of paths. |

### What a pattern protects

A pattern compares the text of a command. It stops the usual form of a command that nobody meant to run. Chaining is not the main weakness: Claude Code, Gemini CLI and Antigravity CLI document that they check each part of `a && b`. The weakness is an allowed program that can itself write or run something:

| Allowed command | What it can still do | Check |
|---|---|---|
| `git diff` | `git diff --output=<file>` writes a file. | Run locally, git 2.54.0 |
| `git` | `git -c alias.x='!<command>' x` runs any shell command. | Run locally, git 2.54.0 |
| `node` | `node -e '<code>'` runs any code. | Run locally |
| `node <path>/dep-audit.ts` | It runs a file of the same name planted by the change under review, unless the path is absolute. | Reasoning |
| `gh api` | It sends a POST as soon as a parameter is added, without `-X`. | `gh api --help`, 2.108.0 |

Claude Code says that a Bash rule "isn't a security boundary around the program", since `/usr/bin/curl` or `sh -c` escapes a rule on `curl`.

## Verdict per agent

Snapshot of `main` at commit `9bd0dd974`, read on 2026-12-25.

| Agent | Classes today | Classes after the proposed change | Write access |
|---|---|---|---|
| `security` | none declared, so all tools | `read`, `search`, `execute`, `web`, `skill` | Loses the edit tools, keeps the shell. |
| `pr-reviewer` | `read`, `search`, `edit`, `execute`, `skill`, `message` | unchanged | Yes: it writes the file that `post-verdict.ts --body-file` requires. |
| `architect` | `read`, `search`, `edit`, `execute`, `skill`, `message` | unchanged | Yes: it writes ADR and RFC files. |
| `pr-logbook` | `read`, `search`, `edit`, `execute`, `skill`, `message` | unchanged | Yes: it writes body files and marks specs implemented. |
| `developer`, `tester` | `read`, `search`, `edit`, `execute`, `skill` | unchanged | Yes: they write code and tests. |

The issue also names `ci-debugger` and `ci-parity`, which are retired.

**The read-only intent of `security` stays a statement, not an enforcement, because its shell can still write.** The allowlist is worth declaring for two other reasons. It removes the tools with which an agent edits a file by habit, on the four CLIs, including the `edit_file` and `write_file` that the Antigravity default line gives it today. It should also make its fixed context smaller: the same change took `developer` from about 35,000 to 17,039 tokens on the first call (#2022). The gain for `security` has not been measured.

The proposed line was compiled in a scratch copy of the same commit, and the metadata check accepts it. No CLI was run with the result:

| CLI | Compiled `tools` of `security` |
|---|---|
| Claude Code | `Read, Grep, Glob, Bash, WebFetch, WebSearch, Skill` |
| Copilot CLI | `[read, search, execute, web]` |
| Gemini CLI | `[read_file, read_many_files, list_directory, grep_search, glob, run_shell_command, web_fetch, google_web_search, activate_skill]` |
| Antigravity CLI | `[read_file, run_command, manage_task, search_web]` |

Copilot CLI and Antigravity CLI drop the class `skill`, which has no name there. On Copilot CLI 1.0.109 a probe still saw the `skill` tool next to an allowlist that did not name it (row 32 of the CLI matrix). On Antigravity CLI nothing changes, since the default line of today has no skill tool either.

The exception "unless explicitly asked" goes from the agent's text. The agent that finds an issue does not fix it, whoever asks, so a requested fix goes to `developer`.

## Relation to ADR-0031

[ADR-0031](0031-ship-a-subagent-only-for-model-routing-a-boundary.md) ships an agent for its model, its independence, or a *Boundary*: "a tool restriction that the shell cannot bypass". An agent with `execute` never has that last property, with or without a pattern, so an allowlist must not be used to justify such an agent. The verdicts of ADR-0031 do not change. `security`, `pr-reviewer` and `architect` pass its test on their model or their independence.

## Alternatives considered

- **Scoped `execute` in `metadata.tools`, as the issue asks.** The build has no field to map it to. It would have to drop the pattern and give the whole shell, or write a name that removes the shell or stops the agent from loading. In each case the source would promise a restriction that does not exist.
- **A per-agent hook or policy generated by the build.** This one can deny commands. It was rejected for three reasons.
  - It is a product to maintain: one shell parser, four payload or rule formats, and a file outside the project for Gemini CLI.
  - Only `security` could have a short list. `pr-reviewer` posts with `gh` and runs the tests of the change it reviews, and `architect` writes to the forge, so their list would allow what it is meant to prevent.
  - It fails open in documented cases on three CLIs and still compares text.
- **No shell for `security`: `[read, search, web, skill]`.** The only option here that takes command execution and file writes away on every CLI. Spec 0303 weighed it and refused it: the agent could no longer read a diff by itself, check its report, scan for secrets or audit dependencies. That choice stands. If a boundary becomes necessary, this is the first option to take.
- **Do nothing, `security` included.** It costs nothing, and the shell can write anyway. It was rejected narrowly, because the proposed change is one `tools` line and a few sentences.
- **The `edit` class for `security`.** It would avoid the rule on temporary files below, but it gives back the tools that the change is meant to remove.
- **MCP names now.** The mapping is known, but no shipped agent calls an MCP tool: the conventions block of spec 0306 tells a subagent to report a friction in its reply. An adopter's agent that needs one can omit `metadata.tools`.

## Consequences

- Positive: a source never shows a restriction that the CLI does not apply.
- Positive: `security` can lose its edit tools with no new mechanism.
- Negative: an agent with a shell has no enforced limit on what it runs. A review agent that reads hostile content keeps that risk.
- Negative: once changed, `security` has to create its scratch files with the shell, which is less convenient than an edit tool.
- Neutral: an agent that needs an MCP tool keeps omitting `metadata.tools` until the held amendment ships.

### What would reopen this decision

- A recorded case where one of these agents changed something through its shell that it should not have. Remove the shell first, consider a sandbox next, and a pattern last.
- An adopter who needs an enforced limit and can say which commands the agent has to run.
- A CLI that documents a command pattern in the agent's own tool list, enforced for a subagent.

A CLI that adds a per-agent hook does not reopen it, since the four already have a mechanism.

### Preconditions

Each point needs a live run, which this ticket excludes.

- **Before the `security` change merges:** check on Claude Code that the agent loads its skill, runs one script, and can call `WebSearch` without the `ToolSearch` tool. The vendor pages do not settle that last point.
- **Before the MCP amendment ships:** check on each CLI that the named tool reaches a subagent. The Gemini names rest on source code, and no probe has been run.
- **Before any adoption of a pattern:** check what Claude Code does with `Bash(<pattern>)` in a subagent's `tools`, and whether a hook declared in an Antigravity agent runs for that agent only. A pattern would be written in its own key, never in `metadata.tools`, as complete commands with absolute paths and not as prefixes.

## Amendment text

To paste with the change that implements it, as [`docs/spec-format.md`](../spec-format.md) requires for a MINOR or MAJOR amendment. Every text below was written from the specs at commit `9bd0dd974`. A changed requirement is given in full and replaces the one in force, whatever its wording has become since. Before pasting, compare it with the current one, so that a later correction is not lost.

### With the `security` change: agent source

`artifacts/core/agents/security/AGENT.md`, a MINOR bump of `metadata.provenance.version`:

- Under `metadata:`, after `model:`, add `tools: [read, search, execute, web, skill]`.
- In `description`, replace "It returns findings and edits no file unless explicitly asked." with "It returns findings and changes no project file."
- Replace the first paragraph of the body, and add the second one after the paragraph on the scripts:

```markdown
You review changes and designs for security and return findings. You change no project file: the agent that finds an issue is not the one that closes it, so a fix goes to the `developer` agent, even when the user asks you for it.

When you need a file, for the report or for a design that exists only in the conversation, create it with the shell in the temporary directory, never in the project. When every finding cites that design, run `security-finding.ts` with `--root` on the temporary directory. When some findings cite project code, write two reports and check each one against its own root.
```

`security-finding.ts` takes a single `--root`: a report that cites both places fails with `where-file-missing` (run locally at the same commit).

The same change rebuilds the outputs and updates row 4c of the CLI matrix, which cites `security` as an agent that can write files on Antigravity CLI.

### With the `security` change: spec 0291 (MAJOR)

MAJOR because it changes the classes that R18 fixes, and reverses R19 if that requirement still forbids an allowlist on `pr-reviewer`.

**New requirement**, with the next free number (R47 at that commit):

```markdown
47. **R47 (no command pattern).** An entry that restricts a class to some commands, such as `execute(git log *)` or `Bash(git log *)`, is outside the vocabulary and SHALL be refused as R10 states, because no supported CLI documents that its agent tool list enforces such a pattern for a subagent (ADR-0032).
```

**R18, R19, R20 and R31**, full new wording:

```markdown
18. **R18 (agents).** Every core agent source SHALL declare exactly the classes of the per-agent table below.
19. **R19 (`pr-reviewer`).** The source of `pr-reviewer` SHALL carry no `claude:` section, because no agent emitter reads one.
20. **R20 — removed** (see #1957). The conventions block of spec 0306 tells every subagent to report a friction in its final reply.
31. **R31 — removed** (see #1957). R18 states which agent declares which classes.
```

**Per-agent declaration**, full new content of the section:

```markdown
| Agent | Classes | Write access and evidence |
|---|---|---|
| `architect` | `read`, `search`, `edit`, `execute`, `skill`, `message` | Writes ADR and RFC files, runs scripts and `gh`. |
| `developer` | `read`, `search`, `edit`, `execute`, `skill` | Writes code. |
| `pr-logbook` | `read`, `search`, `edit`, `execute`, `skill`, `message` | Writes body files and spec status lines, runs `gh`. |
| `pr-reviewer` | `read`, `search`, `edit`, `execute`, `skill`, `message` | Writes the verdict body file, runs `gh`, scripts and tests. |
| `security` | `read`, `search`, `execute`, `web`, `skill` | No edit tool. The shell can still write, so its read-only intent is a statement and not an enforcement. Runs its three scripts and reads changelogs on the web. |
| `tester` | `read`, `search`, `edit`, `execute`, `skill` | Writes and runs tests. |
```

**Scenarios**: the scenario "no shipped agent changes" goes with R31. Add:

````markdown
**Scenario:** a command pattern is not a tool class

```text
Given an agent source whose metadata.tools holds "execute(git log *)"
When  node scripts/build-components.ts runs
Then  the build fails, naming the file, the key, the value and the eight admitted classes
And   no compiled file of that agent is written
```
````

**Out of scope**: no item says that the choice of the agents, or an edit of `metadata.tools` in an agent source, is outside the spec. The item on an allowlist that omits `skill` reads:

```markdown
- An allowlist that omits `skill` for an agent with `edit` or `execute` (R17), and a denylist.
```

**Open questions**: no entry on `pr-reviewer`, `architect` or `seo-specialist` is left. The entry on the scope of the allowlist reads:

```markdown
- Scope of the allowlist: any agent may declare one (R17), and every core agent does (R18).
```

### With the `security` change: spec 0303 (MAJOR)

MAJOR because it reverses R18.

**R17**, full new wording:

```markdown
17. **R17 (agent).** `artifacts/core/agents/security/AGENT.md` SHALL be rewritten so that: its `description` states when to delegate, with the trigger terms of R16, says that it returns findings and changes no project file, and names what to send elsewhere (applying fixes to `developer`, pipeline authoring to the `github-actions` or `gitlab-ci` skill), within 1,024 characters on the source and on every compiled output; the body states the role, the boundary (findings, not patches; the agent that finds the issue is not the one that closes it), the instruction to load the `security` skill with the `Skill` tool at the start of the session and follow it, the calls to the three scripts as `<security-skill-dir>/scripts/<name>.ts` with a skill-relative citation (so that `node scripts/check-agent-script-citations.ts` passes), the rule that when the skill or a script cannot be found it says so in its reply, continues with the manual protocol and never claims a check was run, and the hand-off; it carries no copy of the skill's lifecycle, severity scale, output format or activation list, no path under `artifacts/`, no spec or issue citation, and ends with one line pointing at the `harness-report` skill and not citing `config/TOOLS.md`. The body SHALL say that a file the agent needs for its report is created with the shell in the temporary directory, never in the project, and that a report whose findings cite both that directory and the project is split in two, because `security-finding.ts` takes a single `--root`.
```

**R18**, full new wording:

```markdown
18. **R18 (tools allowlist).** The agent SHALL declare `metadata.tools: [read, search, execute, web, skill]`. It runs the three scripts (`execute`), loads its skill (`skill`) and reads changelogs and advisories (`web`). It SHALL NOT declare `edit`. The shell can still write a file, so the read-only intent is a statement in the description and the body, not an enforcement (ADR-0032).
```

**Open questions**: the entry on the allowlist of the agent ("Decided (AUTO): the agent keeps no allowlist (R18)" at that commit) reads:

```markdown
- Decided in ADR-0032: the agent declares an allowlist without `edit` (R18). The two reasons for having none no longer hold: spec 0291 R17 admits `execute`, and the class `skill` names the `Skill` tool. Taking the shell away as well stays rejected, because the agent could no longer check its own report, scan for secrets or audit a dependency.
```

### Held until an agent needs an MCP tool: spec 0291 (MINOR)

**R7, R8, R10, R16 and R42**, full new wording:

```markdown
7. **R7 (diagnostic stream).** A drop record has six tab-separated fields, `<kind><TAB><agent><TAB><target><TAB><path><TAB><declared><TAB><reason>`, as `model-drop` already has (for example `model-drop<TAB>accessibility-auditor<TAB>copilot<TAB>metadata.model.intelligence<TAB>medium<TAB>unsupported-on-cli`); `tools-drop` (R13, R29, R39) SHALL use the same six fields with path `metadata.tools`. A plain `node scripts/build-components.ts --target all` SHALL emit no `guard-withheld` line. The plain run builds the library tier as well as the core tier (the build handles tiers generically, output of the library tier going under `dist/library/`). It SHALL emit one `model-drop` line per agent that declares an intelligence rung (`harness-curator` declares none, so it adds none), plus, for Antigravity, one `tools-drop` line, reason `no-equivalent-on-cli`, per agent that declares a class with no Antigravity name or an MCP entry (R42), over the real tree and over the core-source root of `agent-profile-build.test.ts` alike. With `--check`, the `no-mapping` notes of the assembly test's synthetic root are added. The `tools-drop` counts SHALL be re-measured at implementation. `docs/agent-profile-migration.md` and the stream assertions of `agent-profile-build.test.ts` SHALL state the counts, and its sentence about the compiled description SHALL be updated.
8. **R8 (declaration).** An agent source MAY declare `metadata.tools`, a non-empty YAML list of strings drawn from the closed vocabulary `read`, `search`, `edit`, `execute`, `web`, `agent`, `skill`, `message`, without duplicates. The key is opt-in: it exists on agent sources only, and the declaration is CLI-agnostic, like `metadata.model` (spec 0195). A top-level `tools:` key SHALL NOT be used: `artifacts/FORMAT.md` keeps the root frontmatter to the agentskills.io fields, `metadata:` being the reserved place for the rest. The list MAY also hold MCP entries (R48).
10. **R10 (build-time refusal).** The component build SHALL fail, naming the source file, the key, the offending value and the eight admitted classes, when `metadata.tools` is not a list, is empty, holds a string that is neither a class nor a valid MCP entry or holds a duplicate. The check SHALL run for every agent whichever CLI targets are selected, including a build of `--target antigravity` alone, and SHALL be a `BuildFailure` of the kind `emit-agent-antigravity.ts` already raises.
16. **R16 (outside the vocabulary).** `artifacts/FORMAT.md` and `docs/authoring.md` SHALL state that a tool allowlist withholds every tool it does not name, and that on Claude Code this includes MCP tools unless listed, `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite` (<https://code.claude.com/docs/en/sub-agents>, read 2026-11-11. Stated there: `tools` is an allowlist; the restricting example "can't edit files, write files, or use any MCP tools"; MCP tools are available to an allowlisted subagent only when listed (for example `mcp__<server>__*`); a background subagent "keeps every MCP tool but only these built-in tools", a list that includes `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite`. INFERENCE, not stated there: that a `tools` allowlist also withholds `SendMessage`, `ToolSearch` and `TodoWrite`; the page only says an allowlist excludes what it does not name), of which `SendMessage` and `Skill` are expressed by the classes `message` and `skill`, and an MCP tool by an MCP entry; `ToolSearch` and `TodoWrite` remain outside the vocabulary. An agent whose body requires one of these two SHALL NOT declare `metadata.tools` until the vocabulary covers it, and an agent whose body requires `Skill` or `SendMessage` SHALL name `skill` or `message` in its allowlist. On the shared `.claude/agents/` surface the same documentation SHALL state that Copilot treats `Bash`, `Read`, `Edit`, `Write`, `Grep`, `Glob`, `WebFetch`, `WebSearch` and `Task` as aliases, that `Agent` is not an alias and is ignored, and therefore that a declared `agent` class reaches Claude Code but not a Copilot reader of that directory, which fails toward fewer tools.
42. **R42 (the diagnostic stream and its counts).** The plain `node scripts/build-components.ts --target all` SHALL emit one Antigravity `tools-drop` line, reason `no-equivalent-on-cli`, per agent that declares `skill` or an MCP entry (R48), and none for an agent that declares tools without either; the lines of the other targets (R29) and the `model-drop` lines are unchanged. The counts are derived, not measured, and SHALL be re-measured at implementation. `docs/agent-profile-migration.md` (the stream-count table) and the stream assertions of `scripts/tests/agent-profile-build.test.ts`, whose line pattern admits the reason `unsupported-on-cli` for `antigravity`, SHALL state the re-measured counts and the reason `no-equivalent-on-cli`.
```

**New requirements**, with the next free numbers (R48 to R51 if the `security` change has shipped):

```markdown
48. **R48 (MCP entry).** An entry of `metadata.tools` MAY name one tool of an MCP server, `mcp:<server>/<tool>`, or all of its tools, `mcp:<server>/*`. `<server>` SHALL match `[a-z0-9]+(-[a-z0-9]+)*` and `<tool>` SHALL match `[A-Za-z0-9_-]+` with at least one letter or digit. An underscore in `<server>` SHALL be refused, because Gemini CLI ends the server name at the first one. An entry for every server (`mcp:*`), a duplicate, and a tool entry next to the `/*` entry of the same server SHALL be refused as R10 states.
49. **R49 (MCP mapping).** Each emitter SHALL write the MCP entries after the names of the classes, sorted by their source text:

    | Entry | Claude Code | Copilot CLI | Gemini CLI | Antigravity CLI |
    |---|---|---|---|---|
    | `mcp:<server>/<tool>` | `mcp__<server>__<tool>` | `<server>/<tool>` | `mcp_<server>_<tool>` | none |
    | `mcp:<server>/*` | `mcp__<server>__*` | `<server>/*` | `mcp_<server>_*` | none |

    On Antigravity CLI `call_mcp_tool` is present whatever the list says, so an allowlist can neither grant nor withhold an MCP tool. The emitter SHALL omit the entry as R39 states for a class with no name: the entry joins the omitted classes on the one `tools-drop` line of the agent, with the reason `no-equivalent-on-cli`, and the build fails when nothing is left.
50. **R50 (tiers).** `scripts/check-component-metadata-keys.ts` SHALL refuse an MCP entry on an `AGENT.md` under `artifacts/core/` or `artifacts/library/`, because the servers belong to the adopter. It SHALL NOT check that a server is declared, since a user can add one outside the repository.
51. **R51 (tests).** The suites named by R26 SHALL cover both forms on each emitter, the order, each refusal of R48, the drop on Antigravity CLI and the refusal of R50.
```

**Out of scope**: the item on the emitters, the vocabulary, R10 and the checker ("Any change to the Claude Code, Copilot CLI or Gemini CLI emitters..." at that commit) reads:

```markdown
- Any change to the vocabulary of eight classes. An MCP entry (R48) is not a class.
```

Sources of the names: [Claude Code](https://code.claude.com/docs/en/sub-agents), [Copilot](https://docs.github.com/en/copilot/reference/custom-agents-configuration), [Gemini CLI](https://geminicli.com/docs/core/subagents/) with its `tool-names.ts`, and [Antigravity CLI](https://antigravity.google/docs/hooks) with the probe recorded in spec 0291 R37.
