---
id: "0306"
slug: subagent-conventions-block
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 1989
version: 2.1.0
---

# Subagent conventions block inlined into every emitted agent

## Intent

A CrewRig subagent running on Claude Code stops loading the project and user memory files, which removes roughly 23,000 tokens from the fixed context of every subagent API call. The rules that a subagent still needs (edit guard, Gitmoji titles, English project content, no merge or push to the primary branch, no secrets plus version-bump and build-output hygiene, report a denied action to the caller, report a friction to the caller without MCP tools, shell facts) exist once in a single committed source file and appear, byte for byte, at the end of every compiled agent body on every CLI that receives agent bodies. No copy is maintained manually, a committed check proves every compiled body carries the current text, and the CLI parity matrix records what each CLI does with it. This spec qualifies follow-up F2 of ADR-0025 (option O1, Decision 2); the worker settings profile, the rules-file slimming and the tools allowlist are separate tickets.

## Requirements

1. The repository SHALL hold exactly one source of the conventions block, the file `artifacts/core/fragments/subagent-conventions.md`, read from the core tier whatever the tier of the agent being built.
2. The fragment SHALL be plain Markdown with no frontmatter, LF line endings, exactly one trailing LF, and a first line that is its own level-2 heading (`## ...`). It SHALL state eight rules and nothing else. Rules 1 to 6 are those of ADR-0025 *O1*: Pre-Edit Guard (issue, feature branch `<prefix>/<NNNN>-<slug>` never `main`, ticket worktree as working directory); Gitmoji only for commit, issue and PR titles; English for project content with the user's language for dialogue; no merge, no push to `main`, forge operations through `gh`, no `git reset --hard`, `git stash` or `git clean` in a shared worktree; no secrets or `.env` in the repository, a change to a shipped skill or agent bumps `metadata.provenance.version`, a change under `artifacts/` runs the build and stages its outputs; report a denied action to the caller instead of re-running it elsewhere. Rules 7 and 8 come from issue #2376, and agent sources stop carrying that text, except the `ci-*` sources, which keep their own withheld-tools sentence until they are retired: (7) with no MCP tool to record a friction, report it (offender, signal, evidence) in the final reply for the caller to tag; (8) the shell facts: zsh with `cp`, `mv` and `rm` aliased (use `command cp -f`, `command mv -f`, `command rm -f`), no word splitting of unquoted variables, a push that names the branch and no other ref after a failed `gh pr create`, comparison with the fetched remote `main`, and no heredocs.
3. The fragment SHALL NOT exceed 1,700 characters. The build and the check of R17 SHALL both enforce this ceiling, so a growing fragment fails loudly instead of eroding the saving.
4. The fragment SHALL contain no `${KEY}` build placeholder, no `<!-- provenance:` or `crewrig-provenance` comment and no line that is exactly `---`, so that what the build writes is byte-identical to the file read.
5. No agent source under `artifacts/*/agents/*/AGENT.md` SHALL carry a copy of the block; the fragment is the only place the text lives. The zone `artifacts/core/fragments/` SHALL be ignored by every component build, as a directory without an `AGENT.md`, `SKILL.md` or command file already is, with no new skip rule.

6. For every agent of every tier, and for each of the four CLIs, the compiled body SHALL be the source body (its trailing line feeds removed), then exactly one blank line, then the fragment bytes verbatim, then a single trailing LF. The compiled file therefore ends with a byte-exact copy of the fragment, preceded by `\n\n`. This holds for `.claude/agents/<name>.md`, `.gemini/agents/<name>.md`, `.github/agents/<name>.md` and `.agents/agents/<name>.md`, and for the same four paths under `dist/<tier>/` for every non-core tier.
7. Nothing before the appended block SHALL change: frontmatter lines other than the one added by R8, the provenance carrier of each CLI (Gemini HTML comment, spliced `metadata` block elsewhere) and the source body remain byte-identical to the output before this change.
8. The Claude Code emitter, and only that emitter, SHALL emit the frontmatter line `omitClaudeMd: true` on every agent. It is the last line the emitter assembles: immediately after the `tools` line (or after the last directed or `license` line when the agent declares no tools) and immediately before the `metadata` provenance block that the build splices ahead of the closing fence. It is emitted exactly once and with that literal value.
9. No Gemini, Copilot or Antigravity agent file SHALL carry an `omitClaudeMd` key or any other key that exists only for Claude Code. The Claude Code compiled-agent layout check (`check-claude-agent-layout`) SHALL keep exiting 0 on the new output; it constrains only the flat `*.md` layout and SHALL NOT be loosened or tightened by this change.

10. When the fragment file is missing, empty, has a first line that is not a `##` heading (this includes a frontmatter block), exceeds the ceiling of R3 or violates R4, a build that emits at least one agent SHALL stop with a non-zero status and a message naming the fragment path and the rule broken, before any agent file is written. A build that emits no agent (for example a skills-only target) SHALL NOT read the fragment.
11. When an agent source body contains a line equal to the fragment's heading line, the build SHALL stop with a non-zero status naming the source file, and write nothing for that agent. The permitted route is to delete the copy from the source: the build appends the block itself.
12. The build in `--check` mode SHALL report as drift any committed agent file that differs from the output described by R6 to R9, exactly as it reports any other stale compiled output.

13. The block and the key SHALL reach every compiled agent the component build writes: the 22 core agents committed to the four project trees and, for the library tier and every other non-core tier, the staged trees under `dist/<tier>/`.
14. Plugin and extension packaging (`scripts/lib/extension/plugin-claude.ts`, `plugin-copilot.ts`, `plugin-antigravity.ts`, and the Gemini extension build) copies hand-authored extension agent sources (`extensions/<tier>/<name>/agents/`) and does not pass through the component agent emitter; those outputs SHALL stay unchanged by this ticket, and that boundary SHALL be recorded in the parity matrix row of R19.

15. `docs/cli-matrix/rows/4.md` (agent definitions directory), and `docs/cli-matrix.md` rebuilt from the rows in the same diff, SHALL state the situation per CLI in evidence-of-search wording per `docs/cli-matrix-maintenance.md`: Claude Code receives the key and the block (key verified as file frontmatter by ADR-0025 probe P11); Gemini CLI receives the block, its subagents already running without memory files (source reading of `agents/local-executor.js` in 0.28.2, not a run), so they gain the rules of R2 that they currently lack; Copilot CLI receives the block with no per-agent switch found in `copilot --help` or `copilot help config`, and the block duplicates about 450 tokens when instructions are present; Antigravity CLI receives the block with no per-agent frontmatter surface found (row 33) and behaviour not verified. None of the three non-Claude cells SHALL be recorded as a confirmed gap, since "not found" is evidence-of-search.
16. The row SHALL also record the boundary of R14 (extension-packaged agents carry neither the key nor the block) and the asymmetry deliberately kept: the key is a Claude Code feature, the block is for all.

17. A new script `scripts/check-subagent-conventions.ts` SHALL verify, without reusing the emitter's code (so the check is not a tautology of the build), that: (a) the fragment satisfies R2 to R4; (b) every file under the four committed agent trees, and under any `dist/*/` agent trees present, ends with `\n\n` plus the fragment bytes; (c) every Claude Code agent file has `omitClaudeMd: true` exactly once inside its frontmatter; (d) no Gemini, Copilot or Antigravity agent file has an `omitClaudeMd` key; (e) no agent source carries the block (R11's line test). On an absent agent tree the check SHALL pass that tree (nothing to verify) and print an OK line.
18. Exit codes: 0 everything holds (an OK line on stdout); 1 one or more findings, each on stderr as `- <path>: <rule>` with `<rule>` one of `fragment-invalid`, `missing-block`, `stale-block`, `missing-omit-key`, `foreign-omit-key`, `source-carries-block`; 2 the fragment file is absent or the repository root cannot be resolved. `CREWRIG_REPO_DIR` overrides the root as in the sibling checks.
19. The check SHALL be wired by joining the existing governance capability `check-description-length` (its GitHub job `check-description-length` in `.github/workflows/_ci-governance.yml` and its GitLab job of the same name), as a further command and path set, and SHALL NOT have a capability entry, a GitHub job or a GitLab job of its own. That capability already runs the sibling `check-agent-script-citations` script over agent sources, with `artifacts/**` and the four agent trees in its path filter, `install: omit-dev` and the pull-request and push triggers on `main` and `release/**`, so the check inherits its group, triggers, runtime and install. Concretely: (a) `ci/ci-capabilities.yml` keeps the one `check-description-length` entry and adds to its `paths` exactly the entries the filter lacks, namely the script `scripts/check-subagent-conventions.ts`, its tests (one glob entry, `scripts/tests/check-subagent-conventions*`), its committed fixtures (one entry, `scripts/tests/fixtures/subagent-conventions/**`, because the glob engine matches no brace set and the fixtures sit under another prefix) and `scripts/lib/build-components/**`, that is four entries; `artifacts/core/fragments/**` and `artifacts/*/agents/**` are already covered by `artifacts/**` and the four agent trees by the existing entries, and SHALL NOT be added again; its `name` MAY be reworded to mention the new check; (b) `.gitlab-ci.yml` is regenerated from that file, so the GitLab job carries the same path additions; (c) the `check-description-length` task of `taskfiles/ci/governance.yml` gains one command running `scripts/check-subagent-conventions.ts` on the repository, one command on the committed passing fixture root, one negated command (`! CREWRIG_REPO_DIR=<root> ...`) per committed breaching fixture root, and runs its test files (the wiring test and the unit tests) in a `node --test` command, so the passing and breaching fixtures are exercised by the task itself, and the local mirror in `taskfiles/governance.yml` gains a `check-subagent-conventions` task that the former calls, as `check-agent-script-citations` is; (d) `.github/workflows/_ci-governance.yml` is unchanged, because the job already runs `task ci:check-description-length`; (e) a `check-subagent-conventions-ci-wiring.test.ts` asserts that wiring: no capability, GitHub job or GitLab job named `check-subagent-conventions` exists, the `check-description-length` task runs the script on the repository, the passing fixture and each breaching fixture (negated) and runs its tests, and the capability's path filter covers the script, its tests and fixtures, `artifacts/core/fragments/**`, `artifacts/*/agents/**`, the four agent trees (`.claude/agents`, `.gemini/agents`, `.github/agents`, `.agents/agents`) and `scripts/lib/build-components/**`, and the GitLab job's `changes` list equals the capability's `paths`; (f) the unit tests with committed passing and breaching fixtures, one per finding rule, are unchanged. Non-applicable case: the negative-fixture commands of (f) are the ones the task runs, so a breaching fixture still fails the task; a check that shares no job with a script over agent sources is not eligible for this route.
20. The existing tests that pin the shape of compiled agent files (for example `agent-profile-committed.test.ts`, `build-components-output-agents.test.ts`) SHALL be updated for R6 and R8 in the same diff, and a new test SHALL assert that the built `.claude/agents/` output keeps `omitClaudeMd: true` (the verification the ADR appendix reserves for this ticket).

21. `docs/layers.md` SHALL list `artifacts/core/fragments/` as a core build-input zone (not installed to any user home, not mirrored into MemPalace, never read by an agent at run time), and `.crewrig/core-paths.txt` SHALL carry `artifacts/core/fragments` with the `strict` policy as a nested entry under `artifacts/core`, in the same diff; `scripts/check-core-paths.ts` SHALL exit 0 on the result.
22. The implementation commit SHALL regenerate and stage every build output affected by the change in the same commit (`node scripts/lib/node-floor-guard.js`, then `node scripts/build-components.ts`), per the repository's built-components rule.

23. No `metadata.provenance.version` bump on an agent source SHALL be required by this change. `docs/version-bump-convention.md` and `scripts/check-skill-versions.ts` act on a modified skill, command or agent source, and this change edits no source: the compiled output changes because the emitter changed, and the provenance version each output carries is read from the unchanged source. A later edit of the fragment likewise modifies no agent source and requires no bump; a later edit of any agent source follows the convention as usual. If the implementation finds it must touch an agent source, it SHALL bump that source per the convention and say why on the issue.

24. Before closing the ticket, the issue #1989 logbook SHALL record the measured first-API-call token count of a CrewRig developer subagent in a vanilla session (baseline 59,366) and in a session passing the ADR-0025 P9-style settings through `--settings`, using the probe method of the ADR appendix. This is a recorded verification step, not a CI gate; the ticket targets of 30,000 (subagent) are reported as measured, met or not.

25. **R25 (line budget).** The hard cap on the total of the three CI surfaces set by spec 0287 R13 SHALL NOT be raised by this ticket. After the change, the total of the three CI surfaces (`ci/ci-capabilities.yml`, `.gitlab-ci.yml`, the workflow files) measured by `scripts/tests/ci-shrink-report.test.ts` SHALL be at or under `PIN` and `FLOOR` of that test, and both SHALL stay at or under that cap. The wiring of R19 is budgeted at no more than +10 lines in total across the three surfaces (four added path entries in `ci/ci-capabilities.yml` and the same four in `.gitlab-ci.yml`, and the rewording of the capability `name`, all of it within the +10; no new job, no new capability entry, no new workflow line; a comment line added to `ci/ci-capabilities.yml` counts too). If the measured total exceeds `PIN`, the implementation SHALL raise `PIN` and `FLOOR` to the measured total rounded up to the next ten, as the precedent of spec 0289 did, with their comments extended by one clause naming #1989, and SHALL NOT change the cap assertion. If the measured total would exceed the cap, the design SHALL be reduced further (fewer path entries) and the cap SHALL NOT be raised. The implementation pull request body SHALL state the before and after line count per surface.

## Scenarios

### Happy path

- **Given** the fragment is valid and the 22 core agent sources carry no copy of the block,
- **When** the component build runs for all CLIs,
- **Then** every `.claude/agents/<name>.md` has `omitClaudeMd: true` between `tools` (or the last directed line) and the `metadata` block, every file of the four agent trees ends with a blank line and the fragment bytes, and `scripts/check-subagent-conventions.ts` exits 0.

### Happy path: the fragment changes once

- **Given** the sole fragment file is edited and the build is rerun,
- **When** the check runs,
- **Then** all 88 committed agent files carry the new text and the check exits 0; and without the rebuild it exits 1 with a `stale-block` line per file and no agent source needed an edit or a version bump.

### Happy path: skills-only build

- **Given** the fragment file is missing,
- **When** the build is run with a target selection that emits no agent,
- **Then** it succeeds and never reads the fragment.

### Failure path: invalid fragment

- **Given** the fragment starts with a frontmatter block, or is empty, or exceeds 1,700 characters,
- **When** the build is run for any CLI that emits agents,
- **Then** it exits non-zero naming the fragment path and the broken rule, and no agent file is written; the check exits 1 with `fragment-invalid` (or 2 when the file is absent).

### Failure path: hand copy in a source

- **Given** an `AGENT.md` body contains the fragment's heading line,
- **When** the build runs,
- **Then** it exits non-zero naming that source, and the check reports `source-carries-block` for it.

### Failure path: key on the wrong CLI

- **Given** a compiled `.gemini/agents/<name>.md` (or Copilot or Antigravity file) holds an `omitClaudeMd` line, or a `.claude/agents/<name>.md` lacks it,
- **When** the check runs,
- **Then** it exits 1 with `foreign-omit-key` or `missing-omit-key` for that path.

## Out of scope

- The worker settings profile and its launch recipe (#1988), the slimming of `artifacts/core/rules/60-tools.md` (#1990), the tools allowlist vocabulary (#1991) and the probe task (#1994).
- Any change to files in user homes (`~/.claude`, `~/.gemini`, `~/.copilot`) and to the repository's `.claude/` outside what the build regenerates.
- Adding the block or the key to extension-packaged agents (`extensions/*/agents/`) and to the Claude, Copilot and Antigravity plugin trees built from them (R14).
- A per-agent memory switch on Copilot CLI or Antigravity CLI, or any run-time probe of their behaviour; recorded as evidence-of-search only (R15).
- Any change to the wording of rules 1 to 6 beyond their transcription from ADR-0025 into the fragment, and any rule beyond the eight of R2.
- Editing the 22 core agent sources, including their `metadata.provenance.version`, in the original delivery of this spec (#1989).

## Open questions

- [AUTO-PARKED] Extension-packaged agents (R14 and out of scope) keep neither the block nor `omitClaudeMd`; `extensions/core/hello-world/agents/reference-guide` is the only committed instance today. Confirm that this boundary is acceptable or open a follow-up that gives the extension packagers the same fragment.
