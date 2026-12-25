---
id: "0143"
slug: copilot-subagent-model-fallback
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 892
version: 2.0.1
---

# Copilot subagent model fallback

## Intent

Subagents spawned under GitHub Copilot CLI on BYOK/Ollama providers fail silently when repository agent definitions in `.claude/agents/*/AGENT.md` carry hardcoded `model: sonnet` hints. Copilot CLI inspects `.claude/agents` and attempts to route subagents to `sonnet`, which BYOK/Ollama providers do not serve. Omitting `model:` frontmatter from compiled agent files allows subagents to inherit the active session model seamlessly on both Claude Code and Copilot CLI without breaking multi-provider execution.

## Requirements

**Vocabulary.** A **model-mapping resolution** is the outcome, for one agent and one CLI, of resolving that agent's declared capability profile against the mapping in force for that CLI. The spec family of epic #1100 defines the profile axes, the mapping files, the org-level override channel and the resolution rules.

1. `scripts/build-components.sh` SHALL NOT emit into a compiled agent output under `.claude/agents/` a `model:` frontmatter field whose value originates anywhere other than a model-mapping resolution for Claude Code. Where no such resolution applies to an agent, that agent's compiled output SHALL carry no `model:` field at all.
2. Compiled agent outputs across `.claude/agents/`, `.github/agents/`, `.gemini/agents/`, and `.agents/agents/` SHALL allow subagents to inherit the active session model dynamically wherever no model-mapping resolution applies to the agent and the CLI in question. Where a resolution does apply, that agent's compiled output for that CLI SHALL carry the declination the resolution names; dynamic inheritance SHALL remain the outcome everywhere else.
3. `scripts/build-components.sh` SHALL regenerate all committed agent outputs under `.claude/agents/` in the repository tree so that each carries exactly the `model:` field its applicable model-mapping resolution directs, and no `model:` field where no resolution applies to it.
4. `scripts/check-components.sh` and CI validation checks SHALL verify that compiled agent outputs match what their sources and the applicable model-mapping resolution together direct. Where no resolution applies, that verification SHALL reduce to asserting that the outputs carry no `model:` field — the assertion in force today.
5. `docs/cli-matrix.md` SHALL be updated to reflect that agent outputs omit model hints to enable BYOK/Ollama model fallback for Copilot CLI subagents while preserving Claude Code parity.
6. Session-model inheritance SHALL be the fallback path of the compiled agent outputs — the outcome for every agent and CLI to which no model-mapping resolution applies — and SHALL NOT be read as a prohibition on emitting the declination that an applicable resolution directs.
7. While no model-mapping resolution applies to any agent on any supported CLI, the compiled agent outputs SHALL carry no `model:` frontmatter field, and the checks of requirement 4 SHALL pass unchanged on the committed repository tree.
8. A specification that enables `model:` emission into the `.claude/agents/` output surface SHALL first establish that Copilot CLI subagents on BYOK/Ollama providers are not re-exposed to the silent routing failure of `github/copilot-cli#4437`. Two paths are permitted: a condition on the Claude Code output surface that withholds the emission while a Copilot CLI reader may consume it, or evidence that the upstream defect is fixed. Absent either path, emission into that surface SHALL remain prohibited. This requirement constrains the `.claude/agents/` surface alone, whatever per-file layout the compiled outputs under it adopt.

## Scenarios

**Scenario:** compiled agent files carry no hardcoded model field

Given agent sources in `artifacts/core/agents/`
And no model-mapping resolution applies to those agents on Claude Code
When `bash scripts/build-components.sh` runs
Then no generated `.claude/agents/*/AGENT.md` file contains a `model:` frontmatter field
And subagent spawns under Copilot CLI on BYOK/Ollama inherit the session model without error

**Scenario:** drift check passes on regenerated agent outputs

Given all committed `.claude/agents/*/AGENT.md` files have been regenerated without `model:` fields
When `bash scripts/build-components.sh --check` runs
Then the check exits with status 0 indicating zero drift

**Scenario:** a resolution directs a declination

Given a model-mapping resolution applies to one agent on one supported CLI
When `bash scripts/build-components.sh` runs
Then that agent's compiled output for that CLI carries the declination the resolution names
And the compiled output of every agent and CLI to which no resolution applies carries no `model:` frontmatter field

**Scenario:** emission into the Claude Code surface without the Copilot guard

Given a specification enables `model:` emission into the `.claude/agents/` surface
And it neither withholds that emission from a Copilot CLI reader nor carries evidence that `github/copilot-cli#4437` is fixed
When that specification is reviewed
Then the review records a violation of requirement 8
And the specification is not approved

## Out of scope

- Modifying upstream `github/copilot-cli` CLI binary behavior (tracked in `github/copilot-cli#4437`).
- Disabling subagent delegation entirely.
- The capability-profile vocabulary, the per-CLI mapping files, the org-level override channel, and the build's resolution of them — the spec family of epic #1100.
- Any change to `scripts/build-components.sh`, to the committed agent outputs, or to the continuous-integration guards by the amendment that introduced the model-mapping resolution: it shipped normative text only.

## Open questions

(None.)
