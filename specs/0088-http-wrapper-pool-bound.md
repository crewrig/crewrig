---
id: "0088"
slug: http-wrapper-pool-bound
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 588
version: 1.1.0
---

# MemPalace HTTP wrapper connection-pool bound

## Intent

A CrewRig user running several concurrent agent CLI sessions against the
shared MemPalace Chroma daemon (ADR-0006) currently sees an individual
session's connection footprint against that daemon climb into the dozens
under load, with no fixed ceiling on how large a single session's footprint
can grow. Realizing this spec keeps each session's footprint small and
predictable, so the daemon's total connection and file-descriptor load —
the sum across every concurrent session — grows slowly as sessions
accumulate instead of compounding without limit, complementing the
server-side floor already raised for the same failure mode in issue #587.

## Requirements

1. The connection footprint against the shared Chroma daemon that
   `scripts/lib/mempalace-http-wrapper.py` holds open for the lifetime
   of an MCP session, and that each invocation of
   `hooks/mempalace-transcript.sh` holds open for the lifetime of that
   invocation, SHALL each be capped to an explicit, fixed ceiling
   instead of the current default that leaves both effectively
   unconstrained.
2. The ceiling SHALL bound both the total number of connections a session
   holds open to the daemon and the number of idle (keep-alive)
   connections it retains between requests, as two independently
   enforced limits.
3. The default ceiling SHALL be no greater than 8 total connections and
   no greater than 4 idle keep-alive connections per session — a small
   fraction of the roughly 28 connections observed for an active session
   under load — and SHALL remain overridable through dedicated
   environment variables, mirroring the wrapper's existing
   `MEMPALACE_CHROMA_HOST` / `MEMPALACE_CHROMA_PORT` override pattern.
4. The ceiling SHALL apply to every connection either component opens
   against the shared daemon — for
   `scripts/lib/mempalace-http-wrapper.py`, including the startup
   reachability check and the connection(s) used for the running MCP
   session; for `hooks/mempalace-transcript.sh`, including both the
   heartbeat reachability-probe client and the
   patched-`PersistentClient`-factory client used to persist the
   transcript entry — no code path in either component SHALL be exempt
   from it.
5. When a session's momentary demand exceeds the ceiling, the wrapper
   SHALL let the excess requests wait for a connection to free rather
   than failing them outright.
6. The wrapper's existing behavior of exiting with a non-zero status and
   a host/port/restart-command error when the shared daemon is
   unreachable at startup SHALL remain unchanged by the ceiling.
7. `docs/runbooks/chroma-http-server.md` SHALL document the new ceiling,
   its default values, and the environment variables that override them,
   alongside the wrapper's existing documentation.
8. A regression test SHALL assert that
   `scripts/lib/mempalace-http-wrapper.py`'s connection(s) and
   `hooks/mempalace-transcript.sh`'s two `HttpClient(...)` call sites
   (the heartbeat probe and the patched-`PersistentClient` factory)
   carry the bounded ceiling, so a later refactor cannot silently drop
   either back to the unconstrained default.
9. The environment variables introduced to override the connection ceiling
   (per R3) SHALL be shared verbatim between
   `scripts/lib/mempalace-http-wrapper.py` and
   `hooks/mempalace-transcript.sh` — a single override value tunes both
   components' ceilings identically, mirroring the shared
   `MEMPALACE_CHROMA_HOST` / `MEMPALACE_CHROMA_PORT` pattern the hook
   already reuses from the wrapper (see the hook's own header comment
   and spec 0073 R2).
10. `hooks/mempalace-transcript.sh`'s existing behavior of soft-skipping
    persistence — printing a `DAEMON_UNREACHABLE:` message and exiting
    with status 4, per spec 0073 R3-R4 — when the shared daemon is
    unreachable SHALL remain unchanged by the ceiling introduced by this
    spec, mirroring R6's protection of the wrapper's own unrelated
    failure behavior.

## Scenarios

**Scenario:** Single active session stays within the connection ceiling

Given the shared Chroma daemon is running and no other MemPalace session
is connected
When one MCP session performs a sustained burst of drawer reads and
writes through `scripts/lib/mempalace-http-wrapper.py`
Then the daemon-side connection count attributable to that session stays
at or below the documented ceiling (8 total / 4 idle keep-alive)
And the session's `mempalace_add_drawer` / `mempalace_search` calls
complete successfully throughout the burst

**Scenario:** Daemon unreachable at startup still fails loud

Given the shared Chroma daemon is not running, or unreachable at the
configured host and port
When an MCP session starts and the wrapper's startup reachability probe
runs
Then the wrapper exits with a non-zero status and prints an error naming
the host, the port, and the command to start the daemon
And no connection-ceiling change introduced by this spec suppresses or
alters that exit behavior

**Scenario:** Momentary demand above the ceiling queues instead of failing

Given a single session has already reached its configured maximum of
concurrently open connections to the daemon
When that session issues more concurrent Chroma requests than the
ceiling allows in the same instant
Then the excess requests wait for a connection to free and complete
successfully
And none of the excess requests raise a connection-pool-exhausted error
to the caller

**Scenario:** Transcript hook's per-invocation clients also stay within the
connection ceiling

Given the shared Chroma daemon is running and `MEMPALACE_TRANSCRIPT_ENABLED=1`
When `hooks/mempalace-transcript.sh` is invoked for a persistence-eligible
event (`UserPromptSubmit`, `Stop`, `SessionStart`, or `SessionEnd`) and its
Python subprocess constructs both the heartbeat reachability-probe
`HttpClient` and the patched-`PersistentClient`-factory `HttpClient`
Then both clients are constructed with the same total- and
idle-connection-ceiling `settings` as the wrapper (8 total / 4 idle by
default, or the shared environment-variable override added by R9)
And the hook's existing `DAEMON_UNREACHABLE:` soft-skip behavior (spec 0073
R3-R4) is unchanged by the ceiling

## Out of scope

- Raising the shared Chroma daemon's own resource ceiling (open-file /
  connection headroom on the server side) — the companion fix, already
  speced in merged spec 0087 and tracked in issue #587, currently being
  implemented separately.
- Reaping orphaned wrapper processes or the connections they leave open
  — already covered by spec 0029 (R4-R5); this spec only bounds the pool
  of a live, correctly-reaped session.
- Any change to the daemon's topology, bind host/port, transport, or the
  on-disk index format, or to the pinned `chromadb` version floor already
  declared in the wrapper.
- Automatically tuning the connection ceiling from live measured
  concurrency — a fixed, documented default with an environment-variable
  override is in scope; adaptive or self-tuning sizing is not.
- Any change to how the three supported CLIs (Claude Code, Gemini CLI,
  Copilot CLI) invoke the shared wrapper script — the wrapper remains the
  single, CLI-agnostic module it already is.
- Changing `hooks/mempalace-transcript.sh`'s existing non-blocking,
  soft-skip behavior on daemon-unreachable (`DAEMON_UNREACHABLE:` /
  exit 4, spec 0073 R3-R4) to match the wrapper's fail-loud startup
  behavior (R6) — the two components' failure semantics are
  deliberately different (a per-event fire-and-forget hook vs. an
  MCP-session startup gate), and this spec only bounds
  connection-pool size, not error-handling philosophy.
- Asserting R5's queuing behavior (excess demand waits rather than
  fails) against `hooks/mempalace-transcript.sh` — each invocation
  is a short-lived subprocess making at most two Chroma calls, well
  under the ceiling, so the queuing path is never exercised in
  practice for this component. A synthetic-burst regression test
  forcing that path for the hook is not required by this spec.
- Any change to `hooks/mempalace-transcript.sh`'s event-type
  filtering (the `PostToolUse` skip), its room-id derivation, or its
  content-truncation logic — the connection ceiling is orthogonal to
  those behaviors.

## Open questions

- None. Grounding against the pinned production dependency — the
  `mempalace` pipx virtual environment's installed `chromadb==1.5.9`,
  matching the wrapper's own declared `>=1.5.9` floor — confirmed the
  connection-pool hook the issue asked to verify: `chromadb.HttpClient`'s
  `settings` parameter accepts a configuration object exposing dedicated
  total- and keep-alive-connection-limit fields, so R1-R4 are realizable
  against the real API without constructing a custom transport client.
