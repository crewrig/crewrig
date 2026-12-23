---
id: "0025"
slug: harden-agent-team-protocol
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 280
version: 2.1.0
---

# Harden the agent team protocol: tier-based staffing and silent-agent timeout

## Intent

An agent picking up a tracked GitHub issue staffs it by its complexity
tier, which it never lowers, and an agent waiting on a silent teammate
has a bounded, explicit signal telling it when to stop waiting and fall
back. A reader of the team protocol finds, in one place, both the rule
that says who does the work of a ticket and the time bound after
which an unresponsive teammate is treated as dead.

## Requirements

1. The team protocol SHALL state that the orchestrator staffs a ticket as
   its complexity tier says and never lowers that tier. When the work
   references a tracked GitHub issue number, the `trivial` tier SHALL be
   set or confirmed by the user, and a logbook comment SHALL quote that
   confirmation. A `complexity: trivial` line alone is not a confirmation;
   without one, the ticket is staffed as `small`. The user's approval of a
   spec that declares `trivial` is a confirmation.
2. The team protocol SHALL state that every pull request gets a cold
   `pr-reviewer`, whatever its tier, and that at the `trivial` tier the
   orchestrator may write everything itself.
3. The team protocol SHALL give a bounded waiting heuristic for a
   teammate that has produced no result message and no observable
   side-effect, after which the team-lead SHALL treat the teammate as
   dead and apply the existing idle-fallback remedy.
4. The waiting heuristic SHALL be expressed as guidance that composes
   with the existing idle-notification handling, and SHALL NOT contradict
   the rule that observable side-effects are checked before an apparent
   silence is treated as a protocol violation.
5. The additions of requirements 3 and 4 SHALL be confined to the team
   protocol documentation and SHALL NOT alter any existing requirement of
   the lifecycle, the interaction modes, or the complexity tiers.
6. The team protocol SHALL state who writes: from the `small` tier up,
   `developer` writes code and `pr-logbook` writes the pull request body and
   the logbook entries; the orchestrator writes specs, documentation and CI
   definitions with the matching skill, and MAY hand a long draft to a generic
   subagent, on a model suited to the task where the CLI lets the caller choose
   one, remaining its author; a review fix goes back to whoever
   wrote the change.

## Scenarios

**Scenario:** A tracked issue with no confirmed tier

```text
Given a user asks the agent to fix a problem and references a tracked
      GitHub issue number, and no logbook comment quotes the user's
      confirmation of the `trivial` tier
When  the agent judges the fix to be small, or reads
      `complexity: trivial` in the issue
Then  it staffs the ticket as `small` or above, and does not handle it as
      a trivial inline edit
```

**Scenario:** A trivial tier set by the user

```text
Given a user sets or confirms the `trivial` tier of a one-file change
When  the agent handles it
Then  it may write everything itself, and a cold `pr-reviewer` reviews the
      pull request
```

**Scenario:** A silent teammate crosses the waiting bound

```text
Given a teammate has produced no result message and no observable
      side-effect after the bounded waiting period
When  the team-lead next evaluates the teammate's state
Then  the team-lead treats the teammate as dead and spawns a fresh
      direct agent with a self-contained brief, per the idle-fallback rule
```

## Out of scope

- Any harness-level mechanism (heartbeat events, a TaskStatus polling
  API, runtime timeouts): the suggested runtime improvement in issue #279
  is outside CrewRig's reach as a configuration framework; this spec
  documents an agent-side waiting heuristic only.
- Changes to the existing idle-notification handling, the report-before-idle
  rule, or the idle-fallback remedy beyond adding the waiting bound that
  triggers them.
- Any change to the number or names of the complexity tiers.

## Open questions

- None.
