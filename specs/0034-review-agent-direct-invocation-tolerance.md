---
id: "0034"
slug: review-agent-direct-invocation-tolerance
status: approved
complexity: small
interaction-mode: AUTO
related-issue: 319
version: 2.0.0
---

# PR-reviewer agent tolerates direct invocation without a team-lead

## Intent

The pr-reviewer agent produces its verdict silently and cleanly when spawned
directly (not via TeamCreate), without flagging a missing team-lead recipient
as a failure. The durable output — the GitHub PR review comment — is the
canonical artifact.

## Requirements

1. **R1 — removed** (see #2373).
2. When invoked directly, the agent SHALL NOT flag the absence of a team-lead
   recipient as a failure, anomaly, or protocol violation.
3. The agent SHALL conclude its turn by returning the verdict summary as its
   final response text, making the result available to the caller without a
   side-channel message.
4. The GitHub PR review comment posted via the MCP `pull_request_review_write`
   tool remains the canonical, durable artifact regardless of invocation mode.
5. **R5 — removed** (see #2373).

## Scenarios

**Scenario:** Direct invocation — no team-lead addressable.

Given the pr-reviewer agent is spawned via the `Agent` tool directly (not via
TeamCreate)  
And there is no `team-lead` process in the current session  
When the agent completes its review and posts the verdict on GitHub  
Then the agent concludes its turn without attempting `SendMessage`  
And the agent does not report a failure or anomaly  
And the verdict is returned as the agent's final response text

## Out of scope

- Applying the same conditional reporting logic to other agents (architect
  cold-review, tester, developer) — those agents do not have a hardcoded
  `SendMessage` step in their current AGENT.md.
- Changing the content or format of the verdict posted on GitHub.

## Open questions

- None.
