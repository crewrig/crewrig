<!--
provenance:
  version: "1.1.0"
  canonical: "${CANONICAL_REPO}"
  feedback: "${CANONICAL_REPO}"
-->

# MCP Tools Reference

MemPalace's MCP tool surface is pinned to the supported range `>=3.12.0,<3.13`
(the single source of truth is `scripts/lib/mempalace-pin.json`). The tool inventory
below was checked against the installed **MemPalace 3.12.0** package's tool registry
and argument schemas — issue #2344, diffed against the 3.6 registry it replaces.
Tools used by the cross-tool handoff protocol are highlighted in **bold**.

MemPalace 3.12.0 exposes **47** MCP tools: the **36** of the 3.6 surface (30 on the
previous 3.3.x line plus the six additive tools marked *(3.6)* below), none removed or
renamed, plus the eleven tools marked *(3.12.0)*. Its argument changes are additive
only (see *Arguments added in 3.12.0*).

| Category | Tools |
|----------|-------|
| **Palace read** | **`mempalace_status`**, `mempalace_list_wings`, `mempalace_list_rooms`, `mempalace_list_drawers` (now accepts `since`/`before` date filters, *3.6*), `mempalace_get_drawer`, `mempalace_get_drawers` *(3.12.0)*, `mempalace_get_taxonomy`, **`mempalace_search`** (now accepts a `source_file` filter, *3.6*), `mempalace_check_duplicate`, `mempalace_get_aaak_spec` |
| **Palace write** | **`mempalace_add_drawer`**, **`mempalace_update_drawer`**, `mempalace_delete_drawer`, `mempalace_delete_drawers` *(3.12.0)*, `mempalace_checkpoint` *(3.6)*, `mempalace_delete_by_source` *(3.6)*, `mempalace_mine` *(3.6)* |
| **Knowledge Graph** | **`mempalace_kg_query`**, `mempalace_kg_add`, `mempalace_kg_invalidate`, `mempalace_kg_supersede` *(3.6)*, `mempalace_kg_timeline`, `mempalace_kg_stats` |
| **Navigation** | `mempalace_traverse`, `mempalace_find_tunnels`, `mempalace_graph_stats`, `mempalace_create_tunnel`, `mempalace_delete_tunnel`, `mempalace_follow_tunnels`, `mempalace_list_tunnels`, `mempalace_list_hallways` *(3.6)*, `mempalace_delete_hallway` *(3.6)* |
| **Agent Diary** | `mempalace_diary_write`, **`mempalace_diary_read`** |
| **Maintenance** | `mempalace_sync`, `mempalace_reconnect`, `mempalace_hook_settings`, `mempalace_memories_filed_away`, `mempalace_mesh_peers` *(3.12.0)* |
| **Coordination** *(3.12.0)* | `mempalace_event_append`, `mempalace_event_list`, `mempalace_event_wait`, `mempalace_event_ack`, `mempalace_task_create`, `mempalace_patch_submit`, `mempalace_artifact_put`, `mempalace_artifact_get` |

Tools added in MemPalace 3.12.0 — one line each, descriptions taken from the 3.12.0 registry:

| Tool | What it does |
|------|--------------|
| `mempalace_get_drawers` | Fetches many drawers by ID in one call, the bulk form of `mempalace_get_drawer`; an ID that does not resolve is reported per item. |
| `mempalace_delete_drawers` | Deletes 1 to 500 drawers by ID in one call, the bulk form of `mempalace_delete_drawer`; irreversible, and a missing ID is reported per item. |
| `mempalace_mesh_peers` | Reports the mesh estate snapshot (RFC 004): this replica's identity and version vector, and each configured peer's reachability and last sync outcome. |
| `mempalace_event_append` | Appends an immutable agent-coordination event to the logstream (RFC 003): a task request, a reply or a patch-ready announcement. |
| `mempalace_event_list` | Lists coordination events with structured filters; newest first unless resuming from a `since_event_id` cursor. |
| `mempalace_event_wait` | Blocks until a matching coordination event exists or the timeout expires (default 60 s, max 5 min); a timeout is a normal empty result. |
| `mempalace_event_ack` | Acknowledges a coordination event by appending an `event.ack` routed back to its writer; never mutates the target event. |
| `mempalace_task_create` | Creates an immutable `task.request` for another agent and returns the stored event with a ready-to-paste handoff line. |
| `mempalace_patch_submit` | Stores a patch artifact and appends its `patch.ready` event in one call. |
| `mempalace_artifact_put` | Stores exact artifact content (diff, file, log, JSON or note) for agent handoffs; UTF-8 text only, max 4 MiB; returns id, sha256 and size. |
| `mempalace_artifact_get` | Fetches a coordination artifact by id, with its exact content and sha256 for verification. |

Arguments added in 3.12.0 (all optional; no required argument changed):

- `get_drawer`: `include_source_bytes`.
- `kg_timeline`: `limit`, `offset`.
- `list_hallways`: `limit`, `offset`.
- `mine`: `include_ignored`, `include_subagents`.
- `search`: `since`, `before`, `candidate_strategy` (`vector` by default, or `union`), `cli_compatible`, `include_media`, `query_task`.

The notable facts below were written against MemPalace 3.6. Issue #2344 re-checked the
tool schemas and the knowledge-graph semantics on 3.12.0; the other behaviour below was
not re-checked:

- `mempalace_add_drawer` and `mempalace_update_drawer` accept arbitrary
  `wing` and `room` — the only MCP write paths that do. The handoff
  lane is built on these.
- `mempalace_diary_write` and `mempalace_diary_read` both accept an
  explicit `wing` argument — an explicit `wing` on `mempalace_diary_write`
  determines the wing the entry is stored under, and an explicit
  `wing` on `mempalace_diary_read` restricts the read to that wing: a
  matching explicit `wing` finds the entry, a different explicit `wing`
  finds nothing (verified live during issue #416 and confirmed still
  present on 3.6). The pin (`scripts/lib/mempalace-pin.json`) rests on the fact
  that the `wing` parameter on the diary tools is one of the capabilities
  the framework relies on across the 3.3.x→3.6.x transition. What the tool
  falls back to when `wing` is **omitted** remains unresolved: the
  parameter description states it reads from `wing_{agent_name}`, but the
  same probes found an omitted-`wing` read still surfaces the entry even
  when `wing_{agent_name}` holds zero drawers. The real fallback mechanism
  is not conclusively established — do not assume a specific one.
  Diaries stay out of the cross-tool handoff lane regardless of this
  open question; that separation rests on the project's deliberate
  lane-mapping convention (see *Lane mapping* in
  `palace-structure-conventions.md`), not on a capability claim.
- `mempalace_get_aaak_spec` returns a genuine, implemented
  compressed-memory-format specification — not an inert or placeholder
  tool.
- `mempalace_search` returned BM25-hybrid (60 % vector + 40 % keyword)
  results on 3.6. On 3.12.0 the default `candidate_strategy` is `vector`, and BM25
  lexical candidates are merged only with `union`; the hybrid default was not
  re-checked. The keyword share is real but does not overcome volumetric
  imbalance from the `transcripts` wing — always scope by `wing` and
  `room` for the handoff lookup.

Knowledge-graph temporal semantics (MemPalace 3.12.0, re-checked in issue #2344):

- Point-in-time (`as_of`) queries treat a fact's validity window as the
  **half-open interval `[valid_from, valid_to)`**: the upper bound is
  *strict* (`valid_to > as_of`), so a fact whose `valid_to` equals the query
  instant has already ended and is **excluded** at that instant. This is
  what lets a fact and its successor share a single boundary instant without
  an as-of query returning both. (Date-only `valid_to` still expands to the
  end of that day, so a standalone date-only fact stays valid through its
  whole final day.)
- `mempalace_kg_supersede` (*3.6*) is the atomic close-and-replace
  primitive for this boundary behaviour: it closes
  `(subject, predicate, old_object)` and opens
  `(subject, predicate, new_object)` at one shared instant, so a
  point-in-time query at the boundary returns only the new value.

Tools added in MemPalace 3.6 — `mempalace_checkpoint`,
`mempalace_delete_by_source`, `mempalace_kg_supersede`, `mempalace_mine`,
`mempalace_list_hallways`, `mempalace_delete_hallway`, and the new
`source_file` (search) and `since`/`before` (list-drawers) filters — and the
eleven tools added in 3.12.0 are listed here as **available on the 3.12.0 surface
but not wired into any cross-tool protocol step**. The Memory Activation Protocol and
the handoff lane continue to use only the tools they used on the 3.3.x line; adopting
any 3.6- or 3.12.0-added tool as a protocol step is a separate, deliberate follow-up.
