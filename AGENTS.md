# CrewRig — Agent Working Rules

Rules for all agents (human or AI) contributing here.

## What is CrewRig?

CrewRig is a centralized configuration framework for Gemini CLI, Claude Code, GitHub Copilot CLI and Antigravity CLI ([its five pillars](docs/what-is-crewrig.md)).
**Critical rule:** silent asymmetry between CLIs is prohibited.

## Session Bootstrap

**Before any work begins**, the orchestrator SHALL run the complete session-start sweep defined in `artifacts/core/rules/60-memory.md` → *Memory Activation Protocol → Session Start*: all five steps, in order, with `wing="crewrig"` and `room="task-handoff"` in step 2. Skipping it is a process violation equivalent to missing a lifecycle stage, and a REVIEW pass that audits such a session SHALL emit a `class: tech` finding citing this section.

**Subagents.** An agent briefed by another agent, a seated review pass included, skips the sweep and writes no handoff drawer or diary entry. It reports its outcome, and the orchestrator writes them once. This is not a violation and yields no finding. The brief of a non-seat subagent carries the `handoff_key` and the drawer id ([`orchestrator.md`](docs/agent-team-protocol/orchestrator.md)); the brief of a seated pass carries neither ([`docs/reviewer-seat.md`](docs/reviewer-seat.md)).

Before opening a new ticket worktree, also report the already-merged worktrees, without removing any ([`worktree-isolation.md`](docs/agent-team-protocol/worktree-isolation.md#session-boundary-worktree-hygiene)).

## Lifecycle

Every non-trivial ticket flows SPECS → PLAN → DEV → REVIEW ([ADR-0010](docs/adr/0010-spec-plan-review-lifecycle.md), [spec format](docs/spec-format.md), [diagram](docs/lifecycle-diagram.md)). SPECS runs only for changes to product behaviour or a shared contract (ADR-0024); otherwise the issue is the contract.
**Critical rule:** the lifecycle ends when a REVIEW pass has no blocking finding.

## Language

Repository files and every GitHub artifact MUST be in English. Dialogue with the user uses their preferred language. Full rule: [`docs/language-policy.md`](docs/language-policy.md).

## Branching Strategy

- `main`, on the `origin` remote (GitHub), is **protected**: no direct push. Every change reaches it from a **feature branch** through a pull request.
- Branches are named `<prefix>/<NNNN>-<slug>`, where `<NNNN>` is the issue number or the spec id. The prefix of a spec-PR is `spec` ([*Spec-PR workflow*](#spec-pr-workflow)).
- **NEVER merge a pull request** without asking for the user's formal permission JUST BEFORE executing the merge. On a queue-protected base the gated act is the enqueue, and the permission is bound to the head SHA. Two narrow carve-outs (one-file spec-PR, standing authorisation): [`docs/interaction-modes.md`](docs/interaction-modes.md) → *User-gate definition*.
- **Merge-queue precondition** (bases listed in `ci/queue-protected-bases.txt`, today `main`): the PR is ready, `ci-result` is green on its ready head, and it has no merge conflict. The agent enqueues it, never with `gh pr merge` and never with `jump`. It does not rebase merely because `main` advanced, only on a conflict GitHub reports or to fix an ejection, and it regenerates generated outputs with their builder. An ejection is a real defect unless proven otherwise. Procedure, diagnosis and re-enqueue rule: [`docs/merge-queue.md`](docs/merge-queue.md).
- **Up-to-date merge precondition** (any other base, `release/**` included): BEFORE `gh pr merge`, the agent MUST run `git fetch origin <base>`, then verify that the branch is 0 commits behind `origin/<base>` (on `release/**`, the release branch, not `main`). If the base has advanced, the agent MUST update the branch (`git rebase origin/<base>` or `gh pr update-branch`) and verify that all test suites pass on the updated state before merging.

### On Claude Code CLI — solo-maintainer self-merge block

Claude Code only. A `gh pr merge` or an enqueue that the auto-mode classifier denies on the author's own PR SHALL be re-attempted once by the same agent, then handed to the user if still denied. NEVER delegate it to a sibling: that launders a refused permission. Detail: [`docs/solo-merge-classifier-workaround.md`](docs/solo-merge-classifier-workaround.md).

## Pre-Edit Guard

Before writing or editing **any** file in the repository, the agent MUST confirm that all three conditions hold:

1. **A GitHub issue exists** for the work, pre-existing or created in this session.
2. **A feature branch is active**, not `main` or `master`, named as *Branching Strategy* says.
3. **A dedicated worktree is in use**: the working directory is in a linked git worktree of this ticket (`.worktrees/<ticket-id>/`, or one a tool created for it), never the main checkout or another ticket's worktree.

Editing without all three is a process violation, and a REVIEW pass that audits such a session SHALL emit a `class: tech` finding citing this section.

**Exemption.** A trivial single-file edit that the user explicitly scoped in the same conversational turn is exempt from condition 3, but NOT from conditions 1 and 2.

## Ticket ownership

An issue's assignee owns it, and nobody else authors on it. Before any branch, spec id or worktree for a ticket, run `task -x ticket-pickup -- --issue <N>` and stop on any non-zero exit ([`docs/ticket-ownership.md`](docs/ticket-ownership.md)).

## Spec-PR workflow

When a spec is required, it MUST ship as its own **spec-PR** (one file under `/specs/`), merged to `main` **before** any implementation branch for the ticket is opened. Full rules: [`docs/spec-pr-workflow.md`](docs/spec-pr-workflow.md).

- The branch is `spec/<NNNN>-<slug>`. Both values MUST match the `id` and `slug` of the spec's frontmatter.
- A merged spec is amended in place, in the implementation branch, with a `version` bump and a trace on the logbook issue ([`docs/spec-format.md`](docs/spec-format.md) → *Amending a spec*). There is no delta-spec branch.

## Post-Merge Flow

After any merge, whoever initiated it (on a queue-protected base, once the PR state is `MERGED`), the agent MUST verify the merge target before closing the task, and open or propose the downstream PR when one is needed ([`docs/post-merge-flow.md`](docs/post-merge-flow.md)).

## Naming Convention

Git commits, issue titles and pull request titles follow [Gitmoji](https://gitmoji.dev/): `<emoji> <Short description>`, for example `✨ Add user authentication module`. Never use conventional-commit prefixes (`feat:`, `fix:`, `chore:`) in them.

## Version Bump Convention

Any diff that modifies a skill, agent, core rule (`artifacts/core/rules/*.md`), system-context (`artifacts/core/system-context/*.md`) or core hook (`hooks/*.ts`) source already present on `main` MUST bump its `version` in the same diff; `scripts/check-skill-versions.ts` fails the build otherwise. The field is `metadata.provenance.version` in a skill or an agent, and `version` in the leading provenance comment of the others.

- `PATCH`: friction fix, wording change
- `MINOR`: additive change (new section, new field)
- `MAJOR`: breaking contract change

A component that is new on the branch stays at `1.0.0`, and extension skills and agents carry no bump of their own ([`docs/version-bump-convention.md`](docs/version-bump-convention.md)).

## CLI Matrix Maintenance

A PR touching a CLI integration point (deploy target, hook wiring, CLI-specific build output, CLI roots and settings, parity gap, CLI-prefixed `taskfiles/**`/`.gitignore` entry) MUST update the matrix row source under `docs/cli-matrix/rows/` and rebuild `docs/cli-matrix.md` in the same diff. Parity checks, gap-acceptance evidence and the symmetric-script rule: [`docs/cli-matrix-maintenance.md`](docs/cli-matrix-maintenance.md).

**Core-paths manifest co-maintenance.** Any PR that adds, removes, or reclassifies a core-layer path in `docs/layers.md` MUST update `.crewrig/core-paths.txt` in the same diff: `scripts/sync-from-upstream.ts` reads it.

## Agent Team Protocol

Full protocol: [`docs/agent-team-protocol.md`](docs/agent-team-protocol.md). These rules apply without reading it:

- **Staffing.** Staff a ticket as its complexity tier says. Read `complexity` (spec frontmatter, else the issue) at ticket pickup. The orchestrator never lowers the tier, and on a tracked issue `trivial` is set or confirmed by the user, and a logbook comment quotes that confirmation. A `complexity: trivial` line alone is not a confirmation; without one, staff the ticket as `small`.
  - Every pull request gets a cold `pr-reviewer`, whatever its tier. Review caps: 2 passes at `trivial` and `small`, 3 at `standard`.
  - `trivial`: the orchestrator may write everything itself. From `small` up, `developer` writes code and `pr-logbook` writes the pull request body and the logbook entries. `standard` adds the roles of the matching Template 1, 2 or 3. `large` starts with an `architect`-led decomposition into sub-specs.
  - The orchestrator writes specs, documentation and CI definitions itself with the matching skill, or hands a long draft to a generic subagent on a model suited to the task, where the CLI lets the caller choose one.
  - A review fix goes back to whoever wrote the change. Brief each specialist once and do not redo its work.
- **Coordination primitives on Claude Code CLI.** The session is the team; there is none to create. Two primitives are mandatory: `Agent`, always with an explicit `subagent_type`, to delegate work to a specialist, and `SendMessage` for all cross-agent communication. `TaskCreate` tracks one task per role when the harness exposes it; its absence is not a violation. The full brief goes in the `Agent` prompt.
- **Worktree isolation.** Before the `Agent` spawn that opens the ticket, and before any `TaskCreate` call when the harness exposes it, create a dedicated worktree, unless a tool already created one for this ticket. All team edits happen inside the ticket worktree, and the main working directory is read-only for the duration. `<base>` is the PR's base: `main`, or the release branch on `release/**`.

  ```sh
  git fetch origin <base> && git worktree add -b <branch-name> .worktrees/<ticket-id> origin/<base>
  ```

- **Anti-permission-laundering.** Never re-execute a subagent's denied action in the parent session. A denial is treated as a rejection authored by the user and MUST be surfaced to the user for decision.
- **Whole-tree git operations.** `git reset --hard`, `git stash` and `git clean` require an exclusive claim and an empty `git status` ([`worktree-isolation.md`](docs/agent-team-protocol/worktree-isolation.md)).
- **Built components.** A commit touching `artifacts/` MUST also run the build and stage the regenerated outputs in the same commit: `node scripts/lib/node-floor-guard.js`, then `node scripts/build-components.ts` as a separate step (Node.js 24 or later; [`built-components.md`](docs/agent-team-protocol/built-components.md)).
- **Idle notifications.** An `idle_notification` is a thread status, NOT a completion signal. Never abandon a subagent on an idle event while a request is pending.

## Interaction modes

The mode (FULL, INTERMEDIATE, MINIMAL or AUTO) controls *user gating*, not stage execution: every mode runs all the stages of the ticket. Gates per mode and stage: [`docs/interaction-modes.md`](docs/interaction-modes.md).

## Plan review protocol

The plan is one comment on the logbook issue, in the format of [`docs/plan-format.md`](docs/plan-format.md). At the `standard` tier, `scripts/check-plan-review.ts` decides whether a second, cold `architect` reviews it. REQUEST CHANGES blocks DEV. Other tiers, finding ids, audits and revision caps: [`docs/plan-review-protocol.md`](docs/plan-review-protocol.md).

## Retroactive review loop

Each finding has one class, which sends the work back to a stage: `tech` to DEV, `arch` to PLAN, `spec` to SPECS (spec 0005). Never change the logbook issue mid-loop. Termination, the iteration guardrail, the `iter:<n>` label and non-blocking findings: [`docs/retroactive-loop.md`](docs/retroactive-loop.md).

## Reviewer seat

Every review pass belongs to exactly one **reviewer seat**, `<surface>/<ticket>`, on the surface `specs`, `plan` or `review`, and its verdict carries a `seat: <surface>/<ticket>[#<generation>]` line. Each pass is a fresh agent with no authoring context: its brief holds references only, and it reads the seat's earlier verdicts on the forge. From the second pass on, it examines only the change since the revision it last examined and the surfaces that change reaches. Contract: [`docs/reviewer-seat.md`](docs/reviewer-seat.md).

## Pull Request Format

Required title and body: [`docs/pr-format.md`](docs/pr-format.md). Before a PR is ready, run `task ci:pre-ready` ([`docs/pre-push-guard.md`](docs/pre-push-guard.md) → *Before a pull request is ready*).

## Logbook Issues

Every PR **must** be anchored to a **logbook** issue that records each obstacle with its resolution or workaround, each challenge and each success. Rules in full: [`docs/logbook-issues.md`](docs/logbook-issues.md).

- **Rule A:** a feature issue IS its own logbook.
- **Rule B:** one comment per stage transition, never batched at the end.
- **Rule C:** close the issue immediately after the merge.
- **Rule D:** fold a newly discovered related bug into the originating bug issue.

## Forge Access

Forge operations (issues, PRs/MRs, branch protection, releases) go through the forge's own CLI and its login: `gh` (GitHub), `glab` (GitLab), `tea` (Gitea). The framework ships no forge MCP server; an organization can [declare one](docs/org-mcp-declaration.md). Native `git` remains the tool for ordinary version control.

## Legacy ticket policy

Tickets opened on or after 2026-05-31 follow the lifecycle by default. Older ones: [`docs/legacy-ticket-policy.md`](docs/legacy-ticket-policy.md).

## Organization rules extension

The adopting organization extends these rules in the org-owned `AGENTS.org.md`, never by editing this upstream-owned file.

@AGENTS.org.md
