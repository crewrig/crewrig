# CrewRig — Agent Working Rules

Rules for all agents (human or AI) contributing here.

## What is CrewRig?

CrewRig is a centralized configuration framework for Gemini CLI, Claude Code,
GitHub Copilot CLI, and Antigravity CLI. Its five pillars are described in
[`docs/what-is-crewrig.md`](docs/what-is-crewrig.md).
**Critical rule:** silent asymmetry between CLIs is prohibited.

## Session Bootstrap

**Before any work begins**, the orchestrator SHALL run the complete deterministic
session-start sweep defined in
`artifacts/core/rules/60-memory.md` → *Memory Activation Protocol → Session Start*
(all five steps, in order). The project-specific parameter for step 2 is
`wing="crewrig"`, `room="task-handoff"`.

For the orchestrator, skipping the sweep is a process violation equivalent to missing a lifecycle
stage. A REVIEW pass that audits a session where the sweep was omitted SHALL
emit a `class: tech` finding citing this section.

**Subagents.** A subagent — any agent instantiated by another agent with a
brief, a seated pass included — skips the sweep entirely and writes no handoff
drawer or diary entry; it reports its outcome and the orchestrator writes them
once. Skipping is NOT a process violation and yields no finding of any class. A
non-seat subagent's brief carries the `handoff_key` and drawer id
([`orchestrator.md`](docs/agent-team-protocol/orchestrator.md)); a seated pass's
brief carries neither ([`docs/reviewer-seat.md`](docs/reviewer-seat.md)).

Additionally, before opening any new ticket worktree, perform the additive,
non-destructive session-start worktree-backlog surfacing in
[`worktree-isolation.md`](docs/agent-team-protocol/worktree-isolation.md#session-boundary-worktree-hygiene)
→ *Session-boundary worktree hygiene* — it reports already-merged
worktrees but removes nothing.

## Lifecycle

Every non-trivial ticket flows SPECS → PLAN → DEV → REVIEW, per
[ADR-0010](docs/adr/0010-spec-plan-review-lifecycle.md) and
[`docs/spec-format.md`](docs/spec-format.md); diagram in
[`docs/lifecycle-diagram.md`](docs/lifecycle-diagram.md). SPECS runs only
for product-behaviour or shared-contract changes (ADR-0024).
**Critical rule:** the lifecycle terminates when a REVIEW pass has no blocking finding.

## Language

Project content (repository files and every GitHub artifact) MUST be in
English; ephemeral user dialogue uses the user's preferred language. Full rule:
[`docs/language-policy.md`](docs/language-policy.md).

## Branching Strategy

- The primary branch is `main`, linked to the `origin` remote (GitHub).
- The `main` branch is **protected**: no direct pushes allowed.
- Every change must go through a **feature branch** merged into `main` via a Pull Request.
- **NEVER merge a Pull Request (PR/MR)** without asking for the user's formal permission JUST BEFORE executing the merge; on a queue-protected base the gated act is the enqueue, bound to the head SHA.
  - Two narrow carve-outs (one-file spec-PR, standing authorisation): [`docs/interaction-modes.md`](docs/interaction-modes.md) → *User-gate definition*.
- **Merge-queue precondition** (bases listed in `ci/queue-protected-bases.txt`, today `main`): the PR is ready, `ci-result` is green on its ready head, and it has no merge conflict. The agent enqueues it (never `gh pr merge`, never `jump`) and does not rebase merely because `main` advanced: it rebases only on a conflict GitHub reports or to fix an ejection, and regenerates generated outputs with their builder. An ejection is a real defect unless proven otherwise. Procedure, diagnosis and re-enqueue rule: [`docs/merge-queue.md`](docs/merge-queue.md).
- The `import/gitlab` branch tracks the legacy GitLab project (`gitlab` remote) and serves as inspiration only.
- **Up-to-date merge precondition** (any other base, `release/**` included): BEFORE executing `gh pr merge`, the agent MUST verify that the branch is up to date with its base: 0 commits behind `origin/<base>` (the release branch on `release/**`, not `main`; `git fetch origin <base>`, `git rebase origin/<base>` or `gh pr update-branch`). If the base has advanced since the branch was created/rebased, the agent MUST update the branch and re-verify all test suites pass on the rebased state prior to merging.
- Non-trivial tickets follow the **Spec-PR workflow** (see below).

### On Claude Code CLI — solo-maintainer self-merge block

Claude-Code-only guidance; agents on other CLIs may skip it. See
[`docs/solo-merge-classifier-workaround.md`](docs/solo-merge-classifier-workaround.md)
for the full detail.

**Critical rule:** a `gh pr merge` or an enqueue denied by the Claude Code auto-mode
classifier on the author's own PR SHALL be re-attempted once by the same agent,
then handed to the user if still denied — NEVER delegated to a sibling
(delegating launders a refused permission).

## Pre-Edit Guard

Before writing or editing **any** file in the repository, the agent MUST
confirm that all three of the following conditions hold:

1. **A GitHub issue exists** for the work — pre-existing or freshly created
   in this session.
2. **A feature branch is active** — the current working context is NOT
   `main` (or `master`). The branch name MUST follow the
   `<prefix>/<NNNN>-<slug>` convention defined in *Branching Strategy* above.
3. **A dedicated worktree is in use** — the working directory is
   `.worktrees/<ticket-id>/`, NOT the repository root.

**Process violation.** Editing any file without satisfying all three
conditions is a process violation. A REVIEW pass that audits a session
where the guard was bypassed SHALL emit a `class: tech` finding citing
this section.

**Exemption.** Trivial single-file edits explicitly scoped by the user in
the same conversational turn are exempt from condition 3 (worktree), but
NOT from conditions 1 (issue) and 2 (feature branch). There is no
edit-without-branch exemption.

## Ticket ownership

An issue's assignee owns it; nobody else authors on it (spec 0244). Before
any branch, spec id, or worktree for a ticket, run
`task -x ticket-pickup -- --issue <N>` and stop on any non-zero exit. See
[`docs/ticket-ownership.md`](docs/ticket-ownership.md).

## Spec-PR workflow

This section operationalises the SPECS stage of
[ADR-0010](docs/adr/0010-spec-plan-review-lifecycle.md) and the two-PR
convention of [`specs/0003-spec-pr-workflow.md`](specs/0003-spec-pr-workflow.md).
When a spec is required (ADR-0024), it MUST ship as its own **spec-PR**
(one file under `/specs/`), merged to `main` **before** any implementation
branch for the ticket is opened. Else the issue is the contract.

See [`docs/spec-pr-workflow.md`](docs/spec-pr-workflow.md) for the
rationale and the full rule set: the one-file rule, the ordering rule,
the independence rule, the amendment rule, and the worktree pointer.

### Branch naming

- Initial spec-branch: `spec/<NNNN>-<slug>` — where `<NNNN>` is the
  zero-padded spec id and `<slug>` is the kebab-case slug. Both values
  MUST match the spec file's frontmatter `id` and `slug` fields; the
  schema is defined in [`docs/spec-format.md`](docs/spec-format.md).
- No delta-spec branch exists. A change to a merged spec is an in-place
  amendment in its implementation branch, with a `version` bump and a trace
  (*Amending a spec* in [`docs/spec-format.md`](docs/spec-format.md), ADR-0029).

## Post-Merge Flow

After any merge (on a queue-protected base, once the PR state is `MERGED`), the agent MUST verify the merge target before closing the task.

See [`docs/post-merge-flow.md`](docs/post-merge-flow.md) for the
target-branch check, the downstream-PR criteria, and the open-or-propose
step.

This rule applies regardless of whether the merge was initiated by a human or an agent — the obligation to verify downstream propagation is the same.

## Naming Convention

The [Gitmoji](https://gitmoji.dev/) convention applies to **all named project artifacts** — not only git commit messages:

- **Git commits** — `<emoji> <Short description>`
- **Issue titles** — `<emoji> <Short description>`
- **Pull request titles** — `<emoji> <Short description>`

Never use conventional-commit prefixes (`feat:`, `fix:`, `chore:`, etc.) in any of the above. Gitmoji is the sole convention.

Examples:

- `🎉 Initial commit`
- `✨ Add user authentication module`
- `🐛 Fix null pointer in config loader`
- `📝 Update README with setup instructions`
- `♻️ Refactor settings parser for clarity`

## Version Bump Convention

Skill and agent sources carry a `metadata.provenance.version` field that
tracks shipped revisions; core rule, system-context and hook sources carry the
same `version` in a leading provenance comment block (spec 0316 R12). One rule
and one exemption govern when it must change.

**Rule — bump on modification of shipped sources.** Any diff that modifies
a skill, agent, core rule (`artifacts/core/rules/*.md`), system-context
(`artifacts/core/system-context/*.md`) or core hook (`hooks/*.ts`) source
already present on `main` MUST bump its `version` in the same diff.

See [`docs/version-bump-convention.md`](docs/version-bump-convention.md)
for the full list of affected paths, why extension skills and agents carry no
bump of their own (the extension has one version, its package version), and the
new-component in-branch exemption.

**SemVer guidance for bumps:**

- `PATCH` (1.0.x) — friction fix, wording change
- `MINOR` (1.x.0) — additive change (new section, new field)
- `MAJOR` (x.0.0) — breaking contract change

**Enforcement.** `scripts/check-skill-versions.ts` runs in CI, diffs the
PR against its target branch, and fails the build when a modified source
ships without a version bump.

## CLI Matrix Maintenance

See [`docs/cli-matrix-maintenance.md`](docs/cli-matrix-maintenance.md) for the full protocol governing CLI-specific integration points, parity checks, gap-acceptance evidence, and the symmetric-script rule.

**Summary:** A PR touching a CLI integration point (deploy target, hook wiring, CLI-specific build output, CLI roots and settings, parity gap, CLI-prefixed `taskfiles/**`/`.gitignore` entry) MUST update the matrix row source under `docs/cli-matrix/rows/` and rebuild `docs/cli-matrix.md` in the same diff.

**Core-paths manifest co-maintenance.** Any PR that adds, removes, or reclassifies a
core-layer path in `docs/layers.md` MUST update `.crewrig/core-paths.txt` in the same diff.
This manifest is the machine-readable source of truth consumed by `scripts/sync-from-upstream.ts`.

## Agent Team Protocol

See [`docs/agent-team-protocol.md`](docs/agent-team-protocol.md) for the full protocol: team templates, worktree isolation, team communication rules, team shutdown, and team sizing by complexity.

**Critical rules — apply without reading the full doc:**

- **Staffing.** Staff a ticket as its complexity tier says. Read `complexity` (spec frontmatter, else the issue) at ticket pickup. The orchestrator never lowers the tier, and on a tracked issue `trivial` is set or confirmed by the user, and a logbook comment quotes that confirmation. A `complexity: trivial` line alone is not a confirmation; without one, staff the ticket as `small`.
  - Every pull request gets a cold `pr-reviewer`, whatever its tier. Review caps: 2 passes at `trivial` and `small`, 3 at `standard`.
  - `trivial`: the orchestrator may write everything itself. From `small` up, `developer` writes code and `pr-logbook` writes the pull request body and the logbook entries. `standard` adds the roles of the matching Template 1, 2 or 3. `large` starts with an `architect`-led decomposition into sub-specs.
  - The orchestrator writes specs, documentation and CI definitions itself with the matching skill.
  - A review fix goes back to whoever wrote the change. Brief each specialist once and do not redo its work.
- **Coordination primitives on Claude Code CLI.** Claude Code runs a single implicit session team — there is no team to create. Use `Agent` (always with an explicit `subagent_type`) to delegate work to a specialist, and `SendMessage` for all cross-agent communication — these two primitives are confirmed present on Claude Code and mandatory, not optional. `TaskCreate` (one task per role; self-contained brief in the `Agent` prompt) tracks that delegation when the harness exposes it; it is confirmed absent from the current Claude Code harness's tool surface (`docs/cli-matrix.md` → *Parity gaps*, issue #1267), and that absence is not a protocol violation to work around — proceed with `Agent` and `SendMessage` alone.
- **Worktree isolation.** Before the `Agent` spawn that opens the ticket — and before any `TaskCreate` call too, when the harness exposes it — create a dedicated git worktree. All team edits happen inside `.worktrees/<ticket-id>/`. The main working directory is read-only for the duration.
- **Anti-permission-laundering.** Never re-execute a subagent's denied action in the parent session. Subagent permission denials are treated as user-authored rejections and MUST be surfaced to the user for decision.
- **Whole-tree git ops.** `git reset --hard`, `git stash`, `git clean` require an exclusive claim + empty `git status`. See [`worktree-isolation.md`](docs/agent-team-protocol/worktree-isolation.md).
- **Built components.** Any commit touching `artifacts/` MUST also run the build and stage the regenerated outputs in the same commit: `node scripts/lib/node-floor-guard.js`, then `node scripts/build-components.ts` as a separate step (Node.js 24 floor; `js-yaml` comes from the setup dependency step; see [`built-components.md`](docs/agent-team-protocol/built-components.md)).
- **Idle notification non-completion.** `idle_notification` events indicate thread status at event emission time and are NOT request completion signals; never abandon subagents on an idle event while a request is pending.

```sh
# <base> is the PR's base: main, or the release branch on release/**
git fetch origin <base> && git worktree add -b <branch-name> .worktrees/<ticket-id> origin/<base>
```

## Interaction modes

The lifecycle (per [ADR-0010](docs/adr/0010-spec-plan-review-lifecycle.md))
runs in one of four modes (FULL, INTERMEDIATE, MINIMAL, AUTO). Mode controls
*user gating*, not stage execution — every mode runs all four stages.

See [`docs/interaction-modes.md`](docs/interaction-modes.md) for the
`User-gate definition` and the full `Behavioral contract per (mode ×
stage) cell` table.

## Plan review protocol

The PLAN stage emits one logbook-issue comment whose format lives in
[`docs/plan-format.md`](docs/plan-format.md)
([`specs/0004-plan-format-and-review.md`](specs/0004-plan-format-and-review.md)).

See [`docs/plan-review-protocol.md`](docs/plan-review-protocol.md) for
the authoring rule, the conditional cold second-`architect` review rule (decided by `scripts/check-plan-review.ts` at the standard tier), reviewer-minted IDs (`v<N>-F<M>`), prior-finding audits, the
finding-class taxonomy (`tech` / `arch` / `spec`), the
REQUEST-CHANGES-blocks-DEV rule, and the per-tier PLAN-loop cap.

## Retroactive review loop

This section operationalises the REVIEW stage of the lifecycle (per
[ADR-0010](docs/adr/0010-spec-plan-review-lifecycle.md) →
*Stage definitions → REVIEW*) and the routing contract mandated by
[`specs/0005-retroactive-routing-engine.md`](specs/0005-retroactive-routing-engine.md).

See [`docs/retroactive-loop.md`](docs/retroactive-loop.md) for the
finding-class loop targets (`tech`/`arch`/`spec`), the termination check,
the 5-iteration guardrail, the mode-conditional handling of non-blocking
findings, and the rule against changing the logbook issue mid-loop.

## Reviewer seat

Every review pass is attributed to exactly one **reviewer seat**, keyed
`<surface>/<ticket>` on one of three surfaces (`specs`, `plan`, `review`), and
every verdict a seat posts carries a `seat: <surface>/<ticket>[#<generation>]`
line. A seat is not a surviving process: each pass is a fresh agent holding no
authoring context that reconstructs its dossier — its own prior verdicts — from
the forge, and from its second pass onward is bound to the change since the
revision it last examined plus the surfaces that change reaches.

See [`docs/reviewer-seat.md`](docs/reviewer-seat.md) for the full contract: the
dossier, the references-only brief, the prior-finding disposition record, the
per-surface finding identifiers, and the vacancy and retirement paths.

## Pull Request Format

See [`docs/pr-format.md`](docs/pr-format.md) for the required PR structure:
the title convention and the full PR-body template (purpose sentences, *How
to read this PR?*, *How to test this PR?*, and *Detailed description (for
agents)*).

Before a PR is ready, run `task ci:pre-ready` first ([`docs/pre-push-guard.md`](docs/pre-push-guard.md) → *Before a pull request is ready*).

## Logbook Issues

Every PR **must** be anchored to a **logbook** on GitHub — a journal that
traces every obstacle encountered (with its resolution or avoidance
strategy), every challenge faced, and every success or breakthrough, so the
full experience of agents on the project is recorded for future reference.

See [`docs/logbook-issues.md`](docs/logbook-issues.md) for the four
rules governing logbooks: Rule A (a feature issue IS its own logbook),
Rule B (one comment per stage transition, never batched at the end), and Rule C (close immediately
after merge). Rule D folds newly discovered related bugs into the originating bug issue.

## Forge Access

Forge access is CLI-only. Forge operations (issues, PRs/MRs, branch protection, releases) route through the forge's own CLI — `gh` (GitHub), `glab` (GitLab), `tea` (Gitea) — with authentication delegated to that CLI; the framework ships no forge MCP server. Native `git` remains the tool for ordinary version control and is unchanged. See `artifacts/core/rules/60-tools.md` → *Forge Access* for the per-CLI `auth login` details. Re-add a forge MCP via [org MCP declaration](docs/org-mcp-declaration.md).

## Legacy ticket policy

Tickets opened on or after the PR #176 merge (2026-05-31) follow the lifecycle
by default. Cutoff rule and legacy contract:
[`docs/legacy-ticket-policy.md`](docs/legacy-ticket-policy.md).

## Organization rules extension

The adopting organization extends these rules through the org-owned
`AGENTS.org.md`, never by editing this upstream-owned file (spec 0020).
Claude Code resolves the import below natively and recursively. Gemini CLI
and GitHub Copilot CLI do not resolve `@file` includes in this surface, so
their setup scripts deploy `AGENTS.org.md` as a priority-66 rules file
(`~/.gemini/66_ORG_RULES.md` and
`~/.copilot/instructions/66-org-rules.instructions.md` respectively) — see
[`docs/cli-matrix.md`](docs/cli-matrix.md) row 7e.

<!-- Claude-native recursive import; per-CLI fallback handled at setup time. -->
@AGENTS.org.md
