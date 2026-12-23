<!--
provenance:
  version: "1.2.0"
  canonical: "${CANONICAL_REPO}"
  feedback: "${CANONICAL_REPO}"
-->

# Memory Protocol

The session-start and session-end steps, the handoff drawer and the diary belong to the orchestrator: the session that owns the ticket, or an agent the user started directly. A subagent, briefed by another agent, skips them and reports its outcome to its caller. If its brief gives a handoff drawer id, it may read that drawer once with `mempalace_get_drawer`.

## Memory stores

- **MemPalace** is your memory across sessions and CLIs. Read and write it freely. A plan, decision or line of reasoning that must outlive the session is saved there before the session ends.
- **Obsidian**, when an Obsidian MCP server is present, is the user's own knowledge base. Read it freely for context. Writing needs the user's consent, as `60-tools.md` states.

## Memory Activation Protocol

### 1. Session Start

Do these steps in order, before any task work:

1. **Project name.** `<project-name>` is the name of the root directory of your git checkout, or of the current directory outside a git repository.
2. **Handoff lookup.** Call `mempalace_search(query="[TASK:ongoing]", wing="<project-name>", room="task-handoff")`. Keep the wing and room filters, because session transcripts quote the same tag. Ignore an entry whose `visible_to` contains neither `*` nor your agent name.
3. **Your diary.** Call `mempalace_diary_read(agent_name="<your-name>", last_n=N)` to recover your own recent reasoning.
4. **Knowledge graph.** Call `mempalace_kg_query` for facts about the project.
5. **Checkpoint.** If step 2 returned an open task for this project, immediately write a `[TASK:checkpoint]` payload to that drawer with `mempalace_update_drawer`, before you look at the code or do any task work, so that other agents see who resumed it and when. Keep its `drawer_id` and `handoff_key`, set `writer_agent` to your name, fill in `resumed_from`, and describe in `progress` the state you found, with today's date.

When you start or resume a ticket, also declare its usage before any task work. `<handoff_key>` is the bare ticket number. Run `task usage:task -- set --task-key <handoff_key> --channel protocol` in a CrewRig checkout, or `node crewrig usage task set --task-key <handoff_key> --channel protocol` in an organization repository. In any other project neither command exists, so skip this.

**Memory unavailable.** If no `mempalace_*` tool is callable or discoverable through deferred-tool search, or if the first call cannot reach the server, tell the user before any task work that shared memory is unavailable, and that the handoff lookup, the checkpoint and the final save will not happen. Do not act as if they had run. Point them to `task mempalace:status` in a CrewRig checkout or `node crewrig mempalace status` in an organization repository. Then continue unless they say otherwise. A deferred tool counts as available: load it.

**System-context store mirror (optional).** Once the handoff lookup has succeeded, you may copy missing or stale `~/.crewrig/system-context/*.md` files, byte for byte, to drawers in `wing="system-context"`, `room="store"`. Drop this first when context is short.

### 2. During Work

Save as you go with `mempalace_add_drawer`, or `mempalace_update_drawer` for a drawer that exists, in `wing="<project-name>"`:

- Task progress: the drawer in `room="task-handoff"`, with a `[TASK:ongoing]` or `[TASK:checkpoint]` payload.
- Significant decisions: a drawer in the matching room, such as `architecture-decisions`.
- Obstacles and their resolution: a drawer in `obstacles-and-solutions`.
- Facts and relationships: the knowledge graph, with `mempalace_kg_add`.
- Your own reasoning trace: `mempalace_diary_write`. Other agents do not look there, so it does not replace the handoff drawer.

### 3. Session End

- Update the handoff drawer: `[TASK:ongoing]` with the latest state if work continues, `[TASK:done]` if it is complete. Use `mempalace_update_drawer`, which keeps the drawer id and its links, and `mempalace_add_drawer` only when you have no drawer id.
- Write a diary entry that summarizes the session.

## Knowledge graph

- Give a fact that changes over time a `valid_from`, and a `valid_to` once it ends. The interval is half-open: at the instant `valid_to`, the fact has already ended, so its successor can start at that same instant.
- When a conflict is flagged, investigate, invalidate the outdated fact, then add the new one.
- Use descriptive entity names, and disambiguate with parentheses: `React (Library)`, `React (Concept)`.

## Reference pages

Read these in `~/.crewrig/system-context/` when you need them:

- `~/.crewrig/system-context/long-running-task-convention.md`: the `[TASK:*]` payload formats. Read it before your first handoff write.
- `~/.crewrig/system-context/palace-structure-conventions.md`: wings, rooms, and what is written where.
- `~/.crewrig/system-context/mcp-tools-reference.md`: every MemPalace tool by name.
- `~/.crewrig/system-context/obsidian-protocol.md`: vault rules. Read it before using Obsidian tools.
