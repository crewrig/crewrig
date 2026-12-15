---
id: "0134"
slug: plannotator-detached-invocation-verified
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 823
version: 2.0.0
---

# 0134 — Plannotator Detached Invocation Verified Across All CLIs

## Intent

Users running Copilot CLI or Antigravity CLI can use the browser-based `plannotator` validation backend in detached mode as in Claude Code. On Gemini CLI the detached gate is not verified, so the `internal` backend is used (R5). The parity tables and documentation state this per-CLI posture.

## Requirements

1. The detached `plannotator annotate <file> --gate --json` invocation SHALL be marked verified (`✅`) on three CLIs and not verified on Gemini CLI:
   - Claude Code: Bash `run_in_background` re-invocation (verified).
   - Copilot CLI: `bash` with `mode: "async"`, the `shell_completed` notification and `read_bash` (verified; probed on 1.0.123).
   - Antigravity CLI: `run_command` with a small `WaitMsBeforeAsync`, the completion system message and `manage_task` status (verified; probed on 1.5.23).
   - Gemini CLI: NOT verified. Probed on 0.28.2, which exposes no tool that reads a background command's output and no exit notification (`Output hidden. Press Ctrl+B to view.`); a foreground run is aborted after the 300 s inactivity timeout; the headless probe could not run (`IneligibleTierError`). 0.73.0 adds `read_background_output` (poll by PID) but still no exit notification, and is untested live.
2. Row 27 of `docs/cli-matrix.md` (source `docs/cli-matrix/rows/27.md`) and the user-validate plannotator reference (`artifacts/library/skills/user-validate/references/plannotator-backend.md`, section *Running the review*) SHALL state the per-CLI posture of R1 and name each CLI's primitive. Gemini CLI is shown as not verified, not as `pending-DEV-evidence` and not as `verified`.
3. The parity-gap section of `docs/cli-matrix.md` (source `docs/cli-matrix/parity-gaps.md`) SHALL carry one `[GAP]` entry for the Gemini CLI detached plannotator gate (row 27), citing the R1 evidence. The entry is lifted by a Gemini CLI release whose background-output and exit-wake primitive is verified live by a probe on a named ticket.
4. The dual validation process using the `--result-file` flag SHALL be formally documented as the standard verification method.
5. On Gemini CLI, the `user-validate` skill SHALL use the `internal` backend from the start of a `plannotator` gate and SHALL tell the user why (spec 0080 R4 degradation). It SHALL NOT launch a `plannotator` process it cannot collect. On the other three CLIs the `plannotator` backend runs as configured.
6. The framework SHALL identify and document the specific internal structured interactive prompt tool used by each CLI in case `plannotator` is absent:
   - Claude Code: `AskUserQuestion` (verified)
   - Gemini CLI: `ask_user` (verified)
   - Copilot CLI: `ask_user` (verified)
   - Antigravity CLI: `ask_question` (verified)
7. The posture tables in `docs/cli-matrix.md` (row 27b) and `artifacts/library/skills/user-validate/SKILL.md` SHALL be updated to mark the internal backend prompt tool as verified (`✅`) across all four CLIs.

## Scenarios

**Scenario:** User runs user-validate with plannotator on Copilot CLI or Antigravity CLI

Given the validation backend is configured to `plannotator`
When the `user-validate` skill executes a gate validation
Then it launches `plannotator annotate <file> --gate --json` in detached mode
And it retrieves the validation decision from the output JSON once the user completes the browser-based review.

**Scenario:** Plannotator binary is missing on Gemini CLI, Copilot CLI, or Antigravity CLI

Given the validation backend is configured to `plannotator`
But the `plannotator` binary is not present in the user's `PATH`
When the `user-validate` skill executes a gate validation
Then it warns the user and falls back to the `internal` backend.

**Scenario:** Gate pending across a turn end on Copilot CLI or Antigravity CLI

Given the backend is `plannotator` and the CLI is Copilot CLI or Antigravity CLI
When `user-validate` launches `plannotator annotate <file> --gate --json` with that CLI's detached primitive and the turn ends while the user is still reviewing
Then the agent reports the gate as pending and does not kill the process
And, when the process exits, it collects the gate JSON through that CLI's completion signal and output primitive and returns the outcome.

**Scenario:** Gate on Gemini CLI

Given the backend is `plannotator` and the CLI is Gemini CLI
When `user-validate` starts a gate
Then it tells the user that the detached plannotator gate is not verified on Gemini CLI and that the `internal` backend is used instead
And it asks the structured question through `ask_user` and launches no `plannotator` process.

## Out of scope

- Direct implementation changes inside the external `plannotator` binary itself.
- Enabling image display or illustrations for the `internal` validation backend.
- Changing `plannotator` itself.
- Changing the normative text of `SKILL.md`.
- Changing the evaluation suite.
- Verifying Gemini CLI 0.73 or later.
- The stale row 27b `[GAP-confirmation]` entry in `docs/cli-matrix/parity-gaps.md` (internal prompt tool, settled by R6 and R7).

## Open questions

- None.
