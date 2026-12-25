# ADR-0031: Ship a subagent only for model routing, a boundary or independence

<!-- crewrig-doc: section=architecture-adr nav_order=310 published=true title="ADR 0031 — Ship a subagent only for model routing, a boundary or independence" -->

## Status

Accepted

Accepted on 2026-12-22 at the PLAN gate of issue #2375, which also covers finding F3 of #2320. Amends the team sizing of [ADR-0010](0010-spec-plan-review-lifecycle.md) and rules on item g of [ADR-0020](0020-risk-proportional-ceremony.md), which stays deferred for code; documentation and CI definitions take that shape. This ADR changes no agent and no rule by itself: the current protocol applies until the pull requests under *Follow-up work* land.

## Context

CrewRig ships twelve agents, and most of them only say "load the matching skill", which already holds the method. An agent costs a hand-off, a context to re-read and the author's intent, so it has to give something the skill alone cannot. The delegation rules also contradict each other: the tier table lets the orchestrator handle `trivial` work inline, while *Solo work prohibition* in `docs/agent-team-protocol/orchestrator.md` forces a team on any tracked issue. The project runs a mid-tier orchestrator with `developer` on a cheaper model (#2092), a benefit that the test proposed in #2375 did not count.

## Decision

CrewRig ships a named agent only when its definition gives **model routing, a boundary or independence**, and an orchestrator staffs a ticket by its complexity tier instead of under a blanket ban on solo work. Whether to delegate a given piece of work is a separate question: a generic subagent that loads the skill also keeps bulky output out of the main context, so that benefit does not justify shipping a role.

### The test

The reference model is the mid-tier one that the coordinator playbook in `orchestrator.md` sets as the default. It is fixed, so the test does not depend on the model of a given session. An agent ships if it has at least one of these properties:

1. **Model routing.** Its declared model differs from the reference: a stronger model for judgement, or a cheaper one when the role carries at least 20% of the cache reads of all subagents. The 20% is a judgement call, as the data has nothing between 11% and 63%.
2. **Boundary.** A tool restriction that the shell cannot bypass.
3. **Independence.** Its result is worthless if it shares the author's context.

For a proposed agent on a cheaper model, the share is estimated from runs of a generic subagent that does the same work with the skill. Without such runs, the agent does not ship: the work runs in a generic subagent until the share is known. An exception applies only to an agent that already ships.

An agent that fails may stay only as an exception with a written exit condition. An exception is not a precedent: a new agent has to pass the test.

### Verdict per agent

The verdicts cover the core and library agents. The `reference-guide` agent of the `hello-world` extension is a demonstration of the packaging format, so it is out of scope.

| Agent | Verdict | Reason |
|---|---|---|
| `pr-reviewer` | Keep | Independence, through the references-only brief. |
| `architect` | Keep | Stronger model; independence as the cold plan reviewer. |
| `security` | Keep | Stronger model; independent opinion. |
| `developer` | Keep | Cheaper model on 62.9% of subagent cache reads. |
| `pr-logbook` | Exception, stays on Haiku | Cheaper model, but on 3.8% only. Inlining it moves its calls to a larger context on a dearer model. **Exit:** it leaves the cheaper model. |
| `tester` | Exception | Runs on the reference model. Its test judges the fix of a cheaper `developer`. **Exit:** `developer` leaves the cheaper model. |
| `doc-writer` | Retire, keep the skill | No property. |
| `spec-author` | Retire, keep the skill | No property, and it cannot interview the user. |
| `harness-curator` (library) | Retire, keep the skill | No declared model and no allowlist. |
| `ci-debugger` | Retire once its method is in a skill | It has no edit tool but keeps the shell, so its boundary can be bypassed. |
| `ci-parity` | Retire once its method is in a skill | Its boundary is prose, and it holds the edit tool. |
| `ci-configurator` | Retire once its method is in a skill | No property. |

The method of the three CI agents is partly or wholly in their `AGENT.md`. No skill mentions `check-ci-parity.ts` or `classify-ci-drift.ts`, for example, so retiring `ci-parity` first would lose its procedure.

This verdict narrows #2374 to `pr-reviewer`: `developer` and `pr-logbook` both stay on Haiku.

### Staffing rule

This text replaces the *Solo work prohibition*, including its paragraph *Issue-anchored work forces a team*:

> Staff a ticket as its complexity tier says. The tier comes from the spec or the issue, and the orchestrator never lowers it. On a tracked issue, the `trivial` tier is set or confirmed by the user. Every pull request gets a cold `pr-reviewer`, whatever its tier. From the `small` tier up, `developer` writes code. The orchestrator writes specs, documentation and CI definitions itself with the matching skill. At the `trivial` tier it may write everything. A review fix goes back to whoever wrote the change. Brief each specialist once and do not redo its work.

The prohibition answered a real failure (#280), where the orchestrator judged a tracked issue small and skipped the team and its reviewer. The new text blocks both steps: the orchestrator cannot choose `trivial` alone, and no tier skips the reviewer.

### `spec-author` runs inline in every mode

Issue #2375 asked whether to keep the agent for AUTO mode only. It would run there on the reference model and pass no property. The orchestrator therefore runs the skill itself in every mode, as *Step 0* of `templates.md` already describes, and may hand long drafting to a generic subagent after the interview. The cold review of the spec does not change.

### ADR-0020 item g stays deferred for code

Item g would let one author and one cold reviewer handle a `small` ticket. ADR-0020 deferred it for lack of a price per spawn, and to keep the orchestrator from authoring what it then coordinates. It allowed a revisit only if small-tier cost was "still dominated by team overhead".

- **The missing data now exists.** Token use can be split by agent type.
- **The trigger is not met on this sample.** Over 32 `small` tickets, `developer` and `pr-logbook` together hold 27% of cache reads, 35% of cache writes and 50% of output tokens, main session included. Both run on the cheapest model, so their share of the cost stays under half.
- **This ADR does not adopt item g for code.** `developer` still writes the code of a `small` ticket.
- **Documentation and CI definitions do take that shape.** A `small` ticket limited to them has one author, the orchestrator, and one cold reviewer. This gives up part of the guard ADR-0020 wanted to keep, because no remaining agent owns that work and the reviewer stays independent.

### One agent set for the four CLIs

The same agents ship to Claude Code, Gemini CLI, Copilot CLI and Antigravity CLI, and an agent stays if it passes the test on at least one of them. Routing is not enforced everywhere: the compiled Copilot CLI agents carry no model, and Antigravity CLI names it only in the description.

## Evidence and its limits

The figures come from the local Claude Code transcripts of one contributor: 1,158 subagent runs in 2026, 24 of them on 18 October and the rest from 7 to 22 December. The other 15 runs, outside the table, belong to agents built into Claude Code. The method and the ticket list are in [plan v2](https://github.com/crewrig/crewrig/issues/2375#issuecomment-7966909932); the [gate record](https://github.com/crewrig/crewrig/issues/2375#issuecomment-7967373143) gives the approved choice, which differs from plan v2 on `ci-debugger`.

| Agent | Runs | Median calls | Share of subagent cache reads |
|---|---|---|---|
| `pr-reviewer` | 371 | 19 | 10.7% |
| `developer` | 217 | 70 | 62.9% |
| `pr-logbook` | 150 | 18 | 3.8% |
| `architect` | 139 | 30 | 11.1% |
| `spec-author` | 117 | 11 | 2.1% |
| `tester` | 81 | 21 | 7.2% |
| `security` | 51 | 23 | 1.6% |
| `doc-writer` | 16 | 8 | 0.1% |
| `ci-debugger` | 1 | 18 | 0.0% |
| `ci-configurator`, `ci-parity`, `harness-curator` | 0 | n/a | n/a |

- **No baseline.** Nothing was measured without delegation, so these figures do not show that delegation is cheaper per completed ticket.
- **Inlining is not free.** On the `small` tickets, a main-session call re-reads about 191k tokens on average, against about 56k for `pr-logbook` and 43k for `spec-author`. The retirements rest on the test, not on a claimed saving.
- **One CLI only.** Neither these figures nor the vendor article quoted in #2375 covers Gemini, Copilot or Antigravity.
- **One repository only.** Zero runs here says nothing about how adopters use the CI agents.

## Alternatives considered

- **Status quo.** No work and no risk, but the contradictory rules stay and nothing says when a new agent is justified.
- **The set proposed in #2375** (`pr-reviewer`, `security`, `architect`, `ci-debugger`). The smallest set, but the mid-tier session would write the code, which ends the pairing with a cheaper `developer`, and the `ci-parity` method would be lost.
- **Change the staffing rule only.** The smallest fix for F3, but it leaves no test for the next agent proposal.
- **Generic subagents only, with no shipped role.** It loses the model pins and the cold-review contract.
- **A different agent set per CLI.** It adds asymmetry, with no measurement outside Claude Code to support it.

## Consequences

- Positive: every core and library agent has a written reason to exist, and the next proposal has a test to pass.
- Positive: one staffing rule replaces two that contradict each other, and the mid-tier orchestrator keeps its cheaper `developer`.
- Negative: a protection is relaxed. A tracked issue whose `trivial` tier the user confirmed can be handled without a team, although not without a reviewer.
- Negative: the orchestrator now writes documentation and CI definitions that it also coordinates, at every tier.
- Negative: work that moves inline is re-read in a larger context, and two exceptions have to be watched.
- Neutral: six agents remain once the follow-up work is done, and every retired agent keeps or gains a skill.

### What would reopen this decision

- On 3 comparable tickets, `developer` on the cheaper model needs enough extra review passes to cancel its price advantage. The set proposed in #2375 then becomes the better choice.
- Retired roles keep coming back as improvised generic subagents, or an adopter reports relying on a CI agent. Changing the staffing rule only then becomes the better choice.
- The price-weighted cost of `developer` and `pr-logbook` exceeds half of the `small` tier. Item g can then be revisited.

## Follow-up work

None of this is done by this ADR itself. Only the measurement (item 8) remains.

1. Narrow the text of #2374 to `pr-reviewer`. Done: #2374 covers `pr-reviewer` only and is closed.
2. Check that each of the four CLIs offers a generic subagent, before any retirement. Done in #2563: all four offer one (row 4e of the CLI matrix, where the Antigravity built-in `self` is still unconfirmed and `define_subagent` is the other route: its tool was probed, but no generic subagent was run through it). The brief names the skill and its `SKILL.md` path. `doc-writer`, `spec-author` and `harness-curator` can be retired; the three CI agents wait for follow-up 3.
3. Move the method of `ci-debugger`, `ci-parity` and `ci-configurator` into skills. Done in #2571, with the drift method in `docs/runbooks/ci-drift-check.md`.
4. Apply the staffing rule in `AGENTS.md`, `docs/agent-team-protocol/orchestrator.md` and `docs/agent-team-protocol/templates.md`, and align the tier table of ADR-0010. Done in #2559, which also has `pr-logbook` write the pull request body and the logbook from the `small` tier up.
5. Retire the agents one pull request at a time, with their compiled copies, their tests and the CLI matrix rows. Done: `doc-writer` in #2576, `spec-author` in #2585, `harness-curator`, `ci-parity`, `ci-configurator` and `ci-debugger` in the four pull requests of #2375.
6. Update the routing matrix in `docs/retroactive-loop.md` and its copy in ADR-0010. Done in #2559: the `tech` row sends a fix back to whoever wrote the change. Done in #2577: the `spec` row names the orchestrator with the skill. `docs/interaction-modes.md` names the skill's interview and is unchanged.
7. Amend in place the implemented specs that require a retired agent or the current staffing, in the pull request that changes each one. Known cases: spec 0002 (the `spec-author` agent), spec 0006 (the `small` team; done in #2559), spec 0050 (a CI parity agent) and spec 0302 (the CI agents). Search the other specs before each retirement. Done in the pull request of each retirement.
8. Measure cost, turns and review passes per completed ticket, on 3 comparable tickets before and after each step.
