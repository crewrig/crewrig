---
id: "0113"
slug: shared-mempalace-mcp-daemon
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 739
version: 3.0.0
---

# Concurrent sessions all write to shared memory

## Intent

Every agent session records what it learns, no matter how many other sessions
are open on the same machine. Today the first session to write claims the shared
memory for the whole life of its process, and every sibling session — however
long it has been running, whatever it has to record — is refused for the rest of
its own life, losing the end-of-session memory the protocol requires it to keep.
After this spec, an operator opening a second, third or fourth session notices
nothing at all: each one reads and writes as if it were alone.

## Requirements

1. Two or more agent sessions running concurrently on one machine SHALL each
   succeed at recording to shared memory, with no session refused because
   another session recorded first.
2. The shared memory service SHALL outlive any individual session, and SHALL be
   restarted automatically after it stops unexpectedly.
3. Setup SHALL configure every supported assistant to reach shared memory the
   same way, with no assistant left on the previous arrangement.
4. Setup SHALL NOT leave a machine partly configured: either every supported
   assistant present on it reaches shared memory the new way, or the operator is
   told the configuration did not take and nothing is changed.
5. When shared memory is unreachable, a session SHALL report that plainly and
   SHALL NOT silently revert to the previous arrangement.
6. The runtime version guard SHALL continue to refuse to serve an out-of-range
   memory installation, and its refusal SHALL remain readable by an operator.
7. The corruption guarantee of ADR 0006 SHALL continue to hold: exactly one
   process SHALL own the memory data directory.
8. Any credential the new arrangement requires SHALL NOT be committed to the
   repository, and SHALL NOT be observable in the process list.
9. Transcript recording SHALL continue to succeed under the conditions it
   succeeds under today.
10. An operator SHALL be able to determine, without reading source, whether
    shared memory is currently serving.
11. Setup SHALL replace an assistant's previous shared-memory arrangement rather
    than leave it alongside the new one, so that no assistant remains able to
    reach shared memory the previous way after setup completes.
12. Before applying any change, setup SHALL establish at least that each
    supported assistant present on the machine has a configuration it can both
    read and write. When setup establishes, before it has applied any change,
    that a required change cannot be applied, it SHALL apply none.
13. When a change fails after setup has begun applying changes, setup SHALL
    restore every assistant it has already changed to the arrangement that
    assistant had before the run started.
14. When the restoration required by R13 does not itself succeed, setup SHALL
    report which assistants are in which arrangement, and SHALL name the repair
    the operator must perform. An assistant whose configuration is in neither
    arrangement SHALL be reported the same way rather than treated as
    convergeable — repetition cannot resolve a configuration it cannot
    recognise.
15. Setup SHALL be repeatable: an assistant already on the new arrangement SHALL
    be treated as switchable, and a repeated run SHALL converge on the state a
    single uninterrupted run would have produced. A repeated run SHALL re-enter
    the obligations of R12, R13 and R14 rather than assume the previous run was
    moving forward — a run killed during R13's restoration was moving backward,
    and the repeat cannot tell the difference. When such a run finds assistants
    in mixed arrangements, it SHALL report that it found and resolved a partial
    state — a run that died before it could report leaves no other trace, so the
    next run is the only place the operator can learn it happened.
16. An operator SHALL be able to determine which arrangement each assistant on
    the machine is currently configured for.
17. Setup SHALL register the `mempalace` MCP entry in the HTTP arrangement by
    default, without an interactive opt-in, when the shared daemon is serving.
18. When the shared daemon is not serving, setup SHALL bring it up (install and
    start the supervisor) before registering the HTTP arrangement.
19. When the shared daemon cannot be brought up, setup SHALL register the
    previous (stdio) arrangement and SHALL report that it did so, naming the
    repair.
20. A setup run SHALL NOT leave an assistant on the stdio arrangement when the
    shared daemon is serving.

**Definition.** *Every supported assistant present on the machine* means each
assistant for which this repository ships a setup script and whose own
command-line tool is detectable on that machine. An assistant whose tool is
absent is not part of the obligation and its absence SHALL NOT block a run.

## Scenarios

**Scenario:** Two sessions record concurrently

Given the shared memory service is running
And an agent session has already recorded to shared memory
When a second agent session records to shared memory
Then the second recording SHALL succeed
And neither session SHALL be refused

**Scenario:** A session outlives another

Given two agent sessions are running
When the session that recorded first ends
Then the remaining session SHALL continue to record successfully
And SHALL NOT require a restart to do so

**Scenario:** Shared memory is unreachable

Given the shared memory service is not running
When an agent session attempts to record
Then the failure SHALL be reported plainly to the operator
And the session SHALL NOT record through the previous arrangement instead

**Scenario:** An out-of-range memory installation

Given the installed memory package is outside the supported range
When the shared memory service is started
Then it SHALL refuse to serve
And the refusal SHALL name the version found, the supported range, and the
  remedy

**Scenario:** Setup cannot complete the change

Given setup is asked to configure an assistant for shared memory
And the configuration cannot be completed
Then the operator SHALL be told the change did not take
And the assistant SHALL be left reaching shared memory exactly as it did before

**Scenario:** Operator checks whether memory is serving

Given an operator wants to know the state of shared memory
When they consult it the documented way
Then they SHALL receive a plain answer without reading source

**Scenario:** A blocking condition is established before any change

Given an assistant's configuration cannot be read or written
When setup runs
Then no assistant SHALL be changed
And the operator SHALL be told which assistant blocked the run

**Scenario:** A change fails partway through

Given setup has already switched one assistant
When switching a later assistant fails
Then the already-switched assistant SHALL be restored to its previous
  arrangement

**Scenario:** Restoration itself fails

Given setup has changed an assistant and a later change has failed
When setup restores that assistant and the restoration does not succeed
Then setup SHALL report each assistant's resulting arrangement
And SHALL name the repair the operator must perform

**Scenario:** An assistant is left in neither arrangement

Given an assistant's configuration is in neither the previous nor the new
  arrangement
When setup runs
Then that assistant SHALL be reported the way R14 requires
And SHALL NOT be treated as one a repeated run can converge

**Scenario:** Setup is re-run after an interrupted run

Given a previous run was interrupted with some assistants switched
When setup is run again
Then it SHALL converge on the state an uninterrupted run would have produced
And SHALL NOT refuse on the grounds that some assistants are already switched
And SHALL report that it found and resolved a partial state

**Scenario:** The previous arrangement is replaced, not duplicated

Given an assistant is configured for the previous arrangement
When setup switches it
Then that assistant SHALL no longer be able to reach shared memory the previous
  way

**Scenario:** Operator inspects per-assistant configuration

Given assistants are configured on the machine
When the operator inspects their configuration the documented way
Then each assistant's current arrangement SHALL be reported

**Scenario:** Setup on a converted machine

Given the shared daemon is serving
And an assistant is already registered in the HTTP arrangement
When setup runs for that assistant
Then the assistant SHALL remain in the HTTP arrangement
And setup SHALL NOT require an interactive confirmation to keep it there

**Scenario:** Setup on an unconverted machine

Given the shared daemon is not serving
When setup runs for an assistant
Then setup SHALL bring the daemon up
And the assistant SHALL be registered in the HTTP arrangement

**Scenario:** The daemon cannot be brought up

Given the shared daemon is not serving
And it cannot be brought up
When setup runs for an assistant
Then the assistant SHALL be registered in the previous (stdio) arrangement
And setup SHALL report that it did so
And setup SHALL name the repair the operator must perform

## Out of scope

- **The transcript recording path.** Whether transcript entries continue to be
  recorded directly or start going through the shared service is decided by the
  derived spec that ADR 0016 places after this one, gated on a latency
  measurement that cannot be taken until this spec has shipped. This spec only
  requires that transcript recording not regress (requirement 9).
- **Repairing a machine that a further run of setup cannot correct.** Switching
  an already-configured machine is in scope here, and so is converging a
  machine left inconsistent by an interrupted run (R15). What remains excluded
  is the residue that repetition cannot reach — the case R14 reports and hands
  to the operator. ADR 0016 derived spec 3.
- **Partitioning memory by sphere.** ADR 0016 alternative D, orthogonal and
  deferred to its own decision.
- **Reference documentation** — runbook, README, ADR cross-references. ADR
  0016 derived spec 5, which follows once the behaviour is settled. The CLI
  matrix rows are NOT excluded: `AGENTS.md` → *CLI Matrix Maintenance* requires
  any change touching the setup scripts to update `docs/cli-matrix.md` in the
  same diff, and that rule exists to prevent exactly the silent asymmetry this
  change could introduce.
- **Changing the memory package itself.** The arrangement this spec adopts is
  one the package already supports.
- **Remote or multi-machine memory.** Everything here is local to one machine.

## Open questions

None. The one question that gated this spec — whether the framework's memory
launcher passes its startup arguments through to the memory server — was
resolved by measurement on 2026-08-08 before the spec was written: it does, and
the service was observed serving and recording. Evidence is recorded on the
logbook issue (#739).
