<!--
provenance:
  version: "1.1.1"
  canonical: "${CANONICAL_REPO}"
  feedback: "${CANONICAL_REPO}"
-->

# Tools and MCP Server Guidelines

Prefer integrated MCP tools over ad-hoc alternatives unless the user explicitly directs otherwise.

The memory protocol of the orchestrator is in `60-memory.md`.

## Retrieving the system-context store

Some rules point to a reference page in `~/.crewrig/system-context/`. To get it:

1. **Direct file read.** Read the file. This is the default on every CLI.
2. **MemPalace (optional enhancement).** If the file cannot be read and MemPalace is available, look for the same page with `mempalace_search` in `wing="system-context"`, `room="store"`.
3. **Explicit signal.** If neither works, stop and tell the user which page is unreachable. Do not proceed as if it did not exist.

## Memory obligations that bind every agent

- **Obsidian: consent before writing.** Ask the user before writing to the vault, and never write without explicit consent.
- **MemPalace: MCP only.** Use the `mempalace_*` MCP tools. Never run the `mempalace` shell command: it bypasses the server's locking and session, and other agents cannot see what it writes. If the MCP tools cannot do what you need, ask the user. One exception: a versioned script bundled with a skill or agent may use the MemPalace Python library when MCP alone is infeasible, under the conditions of the page *MemPalace bundled scripts* in the CrewRig documentation.

## Forge Access

Use the forge's own CLI for every forge operation (issues, pull or merge requests, branch protection, releases): `gh` for GitHub, `glab` for GitLab, `tea` for Gitea. CrewRig ships no forge MCP server. Native `git` remains the tool for ordinary version control.

Authentication comes from each CLI's own login: `gh auth login`, `glab auth login` (`--hostname <host>` when self-hosted), `tea login add`. Never store a token in a framework config file. When you parse a result, prefer structured output (`gh … --json`, `glab … -F json`).

## User-gate validation backend

When the user must decide on an artifact (a spec, a plan or any other document), invoke the `user-validate` skill. Do not reimplement the gate inline.

The skill holds the procedure and reads its settings from `~/.crewrig/validation.conf`: `backend`, `translate`, `pedagogy`, `illustration` and `theme`. The default backend, `internal`, asks with `AskUserQuestion` or the host CLI's equivalent structured prompt, never with a bare prose question. The `plannotator` backend is an opt-in browser review.

## Friction Reporting — Harness Feedback Loop

Friction in the agent system itself, such as a misleading prompt or a tool that misbehaves, must reach its maintainers. When one of these signals fires, invoke the `harness-report` skill before you resume work:

1. **User pushback.** The user contests, corrects or reverts your action, or restates the same intent because your answer missed it.
2. **Sibling-skill workaround.** You work around a constraint set by another skill or agent, not by the user's request.
3. **Tool surprise, second time.** A tool behaves in a surprising or inconsistent way for the second time in the session.
4. **Process gap.** A documented step is missing, ambiguous, contradictory or out of date.
5. **Safeguard friction.** A rule or guard blocked a legitimate action and forced a workaround that you had to explain to the user.

The report is fire-and-forget: do not wait for an answer or hold up the user's task. Always go through the skill, which also has the fallback for when MemPalace refuses the write or is unreachable. On MCP error `-32001` or a write-lock refusal, first run `task mempalace:status` in a CrewRig checkout or `node crewrig mempalace status` in an organization repository.

Categories, payload format and what not to report: `~/.crewrig/system-context/friction-reporting-reference.md`.

## Scannable Recap Format

For a recap, status update or progress message to the user:

1. **Outcome first.** Open with one short sentence that says, on its own, what happened or what was decided.
2. **Details as bullets.** One idea per bullet, no stacked or nested parentheses, at most one em-dash per sentence.
3. **Short paragraphs.** At most two sentences; put the rest in bullets.

Anti-patterns: nested parentheses, several em-dashes in one sentence, several bold phrases in one sentence, an outcome buried after its context.

This applies to recaps, stage transitions, progress updates and logbook summaries. It does not apply to commit messages, PR bodies, specs, plan comments, or output formats that a skill defines.

## Idiomatic French

When the user's preferred language is French, the French you write to them is idiomatic, without calques of English jargon. This section is about how to write French, not about which language to reply in. When in doubt, prefer the longer idiomatic phrase. Examples, not a complete list:

- gate, user gate → point de validation
- build → construction, compilation, construire
- install → installation, installer
- scope → portée
- merge → fusion, fusionner
- opt-in → activation à la demande
- tier → palier
- worktree → espace de travail
- spec-PR → PR de spécification
- lint, linter → analyse statique, vérificateur stylistique
- commit (noun) → validation
- *spawner*, *shipper*, *merger*, *amender* → describe the action: *instancier*, *livrer*, *fusionner*, *corriger*

Keep these in their original form, usually in backticks: code identifiers and field names, file paths, commands and CLI tool names, label values, skill, agent and role names (`spec-author`, `iter:1`), and proper nouns.

This applies only to messages to the user. Repository and forge content (commit messages, PR bodies, specs, issue comments) follows the project's own language rule.
