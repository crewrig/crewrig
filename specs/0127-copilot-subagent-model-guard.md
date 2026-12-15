---
id: "0127"
slug: copilot-subagent-model-guard
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 834
version: 2.0.0
---

# Copilot subagent model guard

## Intent

A user running Copilot CLI on a BYOK/Ollama provider will no longer be
surprised by silently failing repo-level subagents: the limitation is
documented with a workaround, and a non-blocking guard warns when the
triggering condition is present and points to the upstream fix.

## Requirements

1. **R1 — removed** (see #834).
2. **R2 — removed** (see #834).
3. **R3 — removed** (see #834).
4. **R4 — removed** (see #834).
5. `docs/cli-matrix.md` SHALL document the limitation — Copilot CLI
   silently fails to spawn repo-level subagents on BYOK/Ollama sessions
   when no explicit `model:` is passed to the `task` tool, because the
   default subagent-model routing targets a model the provider does not
   serve — and the workaround — pass `model: <session-model>` explicitly
   to the `task` tool — with a link to `github/copilot-cli#4437`.
6. The documentation SHALL state that the doc note is to be removed once
   `github/copilot-cli#4437` is merged.
7. The documentation SHALL state that the root cause is the default
   subagent-model routing (Copilot flight `copilot_cli_gpt_5_4_for_subagents`),
   which routes repo-level subagents to a model the BYOK/Ollama provider does
   not serve when no explicit `model:` is passed to the `task` tool — NOT the
   `model:` field of `.claude/agents/*/AGENT.md`, which is inert for subagent
   spawns.

## Scenarios

_None._

## Out of scope

- Any change to the build or emission of `model:` in
  `.claude/agents/*/AGENT.md` or `.github/agents/*.md`.
- Any change to Claude Code behavior or to the source
  `artifacts/core/agents/*/AGENT.md` metadata.
- The upstream fix itself in `github/copilot-cli`.
- Any blocking enforcement of the condition.

## Open questions

None — all questions raised during the interview were resolved.
