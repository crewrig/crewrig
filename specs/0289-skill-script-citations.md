---
id: "0289"
slug: skill-script-citations
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 1846
version: 1.2.0
---

# Skill script citations resolve or are repo-scoped

## Intent

A skill installed in an adopter repository never tells the agent to run a script that does not exist there. Every script a skill's instructions point to either ships with that skill and runs from the installed skill directory on every supported CLI, or is visibly marked as a step for the CrewRig repository only, with a manual equivalent where one exists. A maintainer who adds a new unresolved script citation is stopped by an automated check before the change ships.

## Requirements

1. **R1 (resolvable citations).** Every `scripts/...` path cited in the body of a core or library skill's `SKILL.md` or in any Markdown file under its `references/` directory SHALL either resolve to a file inside that same skill's directory after build, or be located inside a CrewRig-repository-only fence (R2).
2. **R2 (repo-only fence).** A CrewRig-repository-only fence SHALL be a region delimited by the exact lines `<!-- crewrig-repo-only:start -->` and `<!-- crewrig-repo-only:end -->`. The region SHALL be preceded or accompanied by visible prose stating that the enclosed step applies to the CrewRig repository only. The markers SHALL NOT be the only signal a human reader gets.
3. **R3 (comment-size check ships with the reviewer).** The `pr-reviewer` skill SHALL ship a self-contained comment-size check that measures a comment body against the 12288-byte budget and fails when it is exceeded. The check SHALL run from the installed skill directory without any file outside that directory.
4. **R4 (single source for the check).** The repository-root comment-size check, and every existing task, CI job and test that invokes it, SHALL keep working with unchanged invocation and unchanged exit behaviour, and SHALL execute the same logic as the skill's bundled copy, so that the two cannot diverge.
5. **R5 (architect budget guidance).** The `architect` skill SHALL state the 12288-byte comment budget and give a portable byte-count check that works in any repository. Any citation of the repository's comment-size script there SHALL sit inside a repo-only fence.
6. **R6 (spec-author citations).** The `spec-author` output-contract SHALL present the ticket-pickup check, the spec-id reservation and the spec linter as CrewRig-repository-only steps inside repo-only fences, and SHALL state for each the manual equivalent an adopter without those scripts follows.
7. **R7 (harness-report citation).** The `harness-report` skill SHALL NOT cite a CrewRig source-tree path for the curator script. It SHALL instead instruct the agent, conditionally on the `harness-curator` skill being installed, to run that skill's own curate script from its installed location.
8. **R8 (enforcement).** The skill linter bundled with `pr-reviewer` SHALL fail, naming the file, line and cited path, on any `scripts/...` citation in `SKILL.md` or a `references/**/*.md` file that neither resolves inside the citing skill's directory nor lies inside a repo-only fence. It SHALL pass when every such citation resolves or is fenced, and it SHALL remain runnable from the installed skill directory without any file outside it.
9. **R9 (checked behaviour).** The enforcement of R8 SHALL be covered by automated tests with fixtures for at least: a resolving citation (pass), an unresolved unfenced citation (fail), an unresolved fenced citation (pass), a citation in a `references/` file (fail when unfenced), and an unterminated fence (fail).
10. **R10 (versions and build).** Every skill source modified by this work SHALL carry a bumped `metadata.provenance.version`, and the built outputs SHALL be regenerated in the same change so that the drift check passes.
11. **R11 (no regression).** After the change, the linter SHALL pass on every skill currently in the repository.
12. **R12 (what an agent citation resolves to).** An agent body (`artifacts/*/agents/*/AGENT.md`) installs on its own, with no `scripts/` directory beside it. Every `scripts/...` path cited in an agent body SHALL therefore sit inside a CrewRig-repository-only fence (R2) with visible prose stating that the step applies to the CrewRig repository only. No file, neither one next to the agent source nor one in a skill directory, exempts a citation from the fence. A script that ships with a skill SHALL be cited from an agent body as `<skill-dir>/scripts/...` (the installed directory of that skill), which is not a `scripts/...` citation.
13. **R13 (same scanning rules as the skill linter).** The check of R12 SHALL scan with the semantics of the skill linter of R8: the fence markers and their nested, stray and unterminated findings, fenced code blocks (a `yaml` or `yml` block ignored), the leading frontmatter skipped, and the citation pattern (a path containing `..` is never accepted). It SHALL name the file, the line and the cited path of every finding.
14. **R14 (separate repository-side check).** The check of R12 SHALL run from the CrewRig repository, as a repository script with its own tests, and SHALL NOT be added to the skill linter bundled with `pr-reviewer`. Rationale: an agent body is checked where the sources live, and the bundled linter has to stay self-contained, so it cannot share code with a repository library, and a change under the `pr-reviewer` skill directory invalidates that skill's evaluation attestation. The scanner is therefore duplicated, and an automated test SHALL run both implementations on the same skill fixtures and fail when their findings differ on the scanning layer (fence markers, code blocks, the citation pattern, the nested, stray and unterminated findings). The two differ by design on resolution only: a citation that resolves inside a skill directory passes the skill linter and fails the agent check, so resolution is outside the parity comparison.
15. **R15 (enforcement in CI).** The check of R12 SHALL be part of the CI governance group, run by the existing source-lint job through the repository's task and path-filter conventions, so that a change to an agent body, to the check or to its fixtures runs it.
16. **R16 (checked behaviour).** The check SHALL be covered by automated tests with fixtures for at least: an unfenced citation (fail), a fenced citation (pass), a `<skill-dir>/scripts/...` path (pass), a sibling `scripts/` file that does not resolve the citation (fail), and an unterminated fence (fail).
17. **R17 (no regression).** After the change the check SHALL pass on every agent body currently in the repository, and every source modified to achieve it SHALL carry a bumped `metadata.provenance.version` with the built outputs regenerated (R10).
18. **R18 (no unresolvable path in the three artifacts).** The `pr-reviewer` agent, `docs/plan-format.md` and the `harness-curator` skill SHALL NOT cite a path that does not resolve for their reader: the documentation cites the repository-root comment-size check and the copy bundled with `pr-reviewer`, and the `harness-curator` skill cites its scripts relative to its installed directory (`scripts/...`). An automated test SHALL fail when a core or library skill or agent body cites a source-tree path of the form `artifacts/<layer>/skills/<name>/scripts/...`, a form the citation pattern cannot see, and when `docs/plan-format.md` no longer cites both the repository-root and the bundled comment-size check.
19. **R19 (failure names the check).** The check SHALL open its failure output with a line naming it, `check-agent-script-citations`, and the `name:` field of the `check-description-length` capability in the CI capability reference SHALL state that the job also fences agent script citations (a comment would count against the comment budget), so that a citation failure is never read as a description-length failure.
20. **R20 (CI-surface budget).** The check adds its path filters to the `check-description-length` capability and to the GitLab job generated from it. The pin and the floor of the CI-surface size ratchet (specs 0285, 0287 R13 and 0293) SHALL both be raised to cover the measured total of the three CI surfaces with the added filters, rounded up to the next ten, and the hard cap of that ratchet is unchanged. The ratchet and the CI capability reference hold the figures, not this spec.

## Scenarios

**Scenario:** adopter runs the reviewer's size check

```text
Given the pr-reviewer skill is installed in a repository that has no CrewRig scripts/ directory
When  the agent runs the comment-size check cited by the skill on a 20000-byte comment body
Then  the check runs from the installed skill directory
And   it fails reporting the body exceeds 12288 bytes
```

**Scenario:** repo-only step is visibly scoped

```text
Given an adopter reads the spec-author output contract
When  they reach the spec-id reservation step
Then  the step is inside a repo-only fence with visible prose naming it CrewRig-repository-only
And   a manual equivalent is stated beside it
```

**Scenario:** unresolved citation is rejected

```text
Given a skill body cites scripts/missing-tool.ts, which is not in that skill's directory, outside any fence
When  the skill linter runs
Then  it exits non-zero naming the file, the line and scripts/missing-tool.ts
```

**Scenario:** fenced citation is accepted

```text
Given the same citation sits between the repo-only start and end markers
When  the skill linter runs
Then  it does not report that citation
```

**Scenario:** unterminated fence is rejected

```text
Given a skill file opens a repo-only fence and never closes it
When  the skill linter runs
Then  it exits non-zero reporting the unterminated fence
```

**Scenario:** repository-root callers are unaffected

```text
Given the repository-root comment-size check is invoked by an existing task with its current arguments
When  the task runs after this change
Then  it produces the same result and exit code as before
```

## Out of scope

- File layout and mechanism: the exact location of the bundled check, how the repository-root entry point reuses it, and the linter's internal structure belong to the PLAN stage (architect decision on issue #1846: bundled copy in `pr-reviewer/scripts/` with a repository-root delegator).
- Skills outside core and library layers, and citations of paths that do not begin with `scripts/`.
- Reworking the content of the scripts cited by repo-only steps, or bundling ticket-pickup, spec-id reservation or the spec linter into any skill.
- The future `check-skill-quality.ts`; this work extends the existing skill linter only.

## Open questions
