---
id: "0288"
slug: distribution-model
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2239
version: 1.4.0
---

# Distribution model and release-branch regime (parent spec of epic 1822)

## ADDED

Intent of this delta. Owner decision of 2026-12-10, revised the same day after discussion with the co-maintainer (issue #2239): CrewRig's own role and lifecycle skills and agents are not shipped to the colleagues of an organization repository. They encode CrewRig's own development process and depend on CrewRig's repository files (`AGENTS.md`, `docs/`, `specs/`), which an organization repository does not hold. This reverses the second decision recorded in delta-03 R34, which required every core role and lifecycle skill and agent to ship. What the archive ships at this date stays shipped: the `library` tier (`harness-report`, `harness-curator`, `user-validate`) and `init-team`, `init-soul` and `init-personal-profile`. The skills that stop being owed are architect, developer, doc-writer, github-actions, gitlab-ci, idea, pr-logbook, pr-reviewer, security, spec-author and tester; the agents are architect, ci-configurator, ci-debugger, ci-parity, developer, doc-writer, pr-logbook, pr-reviewer, security, spec-author and tester (the owner decision of review pass 1 adds the three CI agents). R34 names both sets, and they stay closed. `init-expertise` is not one of them: it is a configuration skill, a sibling of `init-team`, `init-soul` and `init-personal-profile`, and the owner keeps it. It is absent from the archive manifest today, so it becomes owed. The total parity bar of R34 is unchanged. The same delta settles the two non-blocking findings of the parity-matrix review (PR #2238, findings i1-F1 and i1-F2): the matrix was seeded with twelve rows `covered`, which R33 read literally forbids, and eight rows were downgraded to `open` for want of a mode-B check, with owners the seeding PR only proposed. Dated record, read on `release/1822-distribution` at the head of PR #2238: the issue text counts six such rows but names eight, and the matrix holds eight (the setup-time rows named in R36); this delta follows the eight. This delta designs no command or surface (R35).

Cumulative effect on the parent: R32 (the P-artifacts bullet), R33 (the seeding sentence) and R34 are amended in place below; R36 and R37 are added. No other requirement changes. The `standard` tier of this delta covers only its own implementation, the edits to `docs/distribution-parity-matrix.md`. Version: MINOR (`1.3.0` to `1.4.0`), because the change narrows a shipped-content requirement that nothing has implemented yet (no core role or lifecycle skill ships, `init-expertise` stays owed as before, and the WP13 sub-spec is not written), so no in-flight implementation is invalidated.

**R36 (owners of the setup-time rows of the matrix).** The eight setup-time rows that have no check in mode B (the launcher, the pinned archive and an organization directory) SHALL each have an owner inside an R32 scope, and the scopes of R32 SHALL read as follows for them. (a) The package of P-artifacts SHALL also own the mode-B verification of the surfaces the archive already ships, that is, the rows `core-rules`, `library-skills`, `core-hooks`, `mcp-core`, `mempalace-install`, `validation-backend` and `statusline`: for each, a check run against an organization directory that shows it installed or wired by `setup`; where the check fails, the same package fixes the gap. (b) WP9 SHALL own the row `feedback-routing`, next to the GitLab feedback row: the check that the harness curator routes friction to the `feedback_repo` that `init` records. (c) A row whose capability the archive does not ship yet keeps the package that R32 already names for it. (d) A row with no mode-B check yet SHALL stay `open` and name its owner in `evidence`; it SHALL NOT be seeded or flipped `covered` without a check. The matrix SHALL carry the moved owners in the pull request that implements this delta-spec.

**R37 (what an organization can do without the role and lifecycle skills).** An organization that wants a role or lifecycle skill or agent of its own SHALL be able to author it in its organization tier and have `build` and `setup` install it (spec 0315 R5, R6); the framework archive supplies none of CrewRig's own role and lifecycle skills or agents, and a colleague's setup SHALL NOT fail or warn because they are absent.

**Scenario:** A role skill is absent from a colleague's setup

Given an organization directory pinned to a release that carries this delta
When a colleague runs `node crewrig setup --cli claude`
Then no CrewRig role or lifecycle skill or agent (for instance `spec-author` or `developer`) is installed, `setup` exits without error or warning about their absence, and the colleague can still add a skill of their own through the organization tier (R37).

**Scenario:** The library and the init skills are still installed

Given the same organization directory
When the colleague runs `node crewrig setup --cli claude`
Then the `library` tier skills and agents and the `init-team`, `init-soul` and `init-personal-profile` skills are installed as before, `init-expertise` is installed too once the package of P-artifacts ships it, and no change of this delta removes one of them from the archive.

**Scenario:** The excluded row does not block the final merge

Given row `core-skills-agents` is `excluded` with the reason of item 8 of R34, every other row is `covered` or `excluded`, and R28 is satisfied
When an agent checks the matrix before proposing the final-merge pull request of R29
Then that row does not block R29, and no work package is opened to ship the role and lifecycle skills.

**Scenario:** A row is seeded covered with resolving evidence

Given a capability whose requirement is in an implemented spec, whose pull request is merged and whose check runs green on the release-branch head
When the matrix is seeded or amended
Then the row MAY be written `covered` at once, naming those three items; had one of them not resolved, the row would be written `open`.

**Scenario:** A row is seeded covered with evidence that does not resolve

Given a seeded `covered` row cites a check that does not exist on the release-branch head
When a reviewer checks the matrix
Then the row is treated as `open`, as R33 already says, and the seeding pull request is returned.

**Scenario:** A setup-time row without a mode-B check has an owner

Given the row `core-hooks` is `open` and no mode-B check of it exists
When the owner of P-artifacts opens its sub-spec
Then the sub-spec states that check, since the row falls inside the scope of R36 (a), and the row stays `open` until the implementation pull request that adds the check flips it.

## MODIFIED

### R32 (P-artifacts bullet)

The bullet is replaced: it no longer ships core skills and agents, it keeps the catalog updates, and it gains the self-contained constraint of #2235 and the mode-B verification of R36 (a). Every other part of R32 is byte-identical.

Original bullet:

```text
- **P-artifacts, core skills, agents and catalogs.** The framework archive ships every core role and lifecycle skill and agent to organization-repository colleagues (R34), `init-expertise` included, and the teams, expertise and level catalogs that `init` copies once receive upstream updates in a way the sub-spec defines. Amends spec 0310 (archive content, `scripts/lib/framework-release/manifest.txt`) and spec 0315 by delta.
```

Replacement bullet:

```text
- **P-artifacts, catalogs, self-contained components and mode-B verification.** The teams, expertise and level catalogs that `init` copies once receive upstream updates in a way the sub-spec defines. The archive SHALL ship `init-expertise` alongside the other `init-*` skills. Every component the archive ships (the `library` tier, the `init-*` skills of the manifest, the core rules and the system-context) SHALL be self-contained: it points to no path absent from the archive. The package also verifies in mode B the surfaces the archive already ships (R36). It no longer ships CrewRig's own role and lifecycle skills or agents (R34). Amends spec 0310 (archive content, `scripts/lib/framework-release/manifest.txt`) and spec 0315 by delta.
```

### R33 (seeding sentence)

One sentence changes (finding i1-F1 of PR #2238). Every other sentence is byte-identical.

Original sentence:

```text
The matrix SHALL be seeded with every capability of the inventory of issue #2232, colleague-facing and organization-author, each as `open`, and with each excluded row of R34.
```

Replacement sentence:

```text
The matrix SHALL be seeded with every capability of the inventory of issue #2232, colleague-facing and organization-author, and with each excluded row of R34. A row SHALL be seeded `covered` only when its three evidence items (the requirement, the merged pull request and the runnable check) all resolve at seeding time, and SHALL otherwise be seeded `open`.
```

### R34 (parity bar, owner decisions and excluded rows)

Three changes: the second decision is replaced by its reverse; the dated citation of the first sentence leaves the requirement (it stays in the Intent of delta-03); and a row is appended to the closed list. The first sentence otherwise and the closing clause of the paragraph are unchanged.

Original R34 paragraph:

```text
**R34 (parity bar, owner decisions and excluded rows).** The parity bar is total (owner decision, 2026-12-10): `crewrig-v1.0.0` and the final merge of R29 are blocked by both colleague-facing gaps and organization-author gaps, including WP9, WP10 and organization hooks, which therefore move before R29. Colleagues of an organization repository SHALL receive every core role and lifecycle skill and agent, as in fork mode (owner decision, 2026-12-10): developer, architect, tester, security, doc-writer, github-actions, gitlab-ci, spec-author, pr-reviewer, pr-logbook, idea and init-expertise among them, not only the `library` tier and `init-team`, `init-soul` and `init-personal-profile` that the archive ships today (`scripts/lib/framework-release/manifest.txt`). Only the following rows are fork-specific by nature and are `excluded` from parity, each for the reason given; the list is closed, and a row is added to it only by a delta-spec of this spec:
```

Replacement R34 paragraph:

```text
**R34 (parity bar, owner decisions and excluded rows).** The parity bar is total: `crewrig-v1.0.0` and the final merge of R29 are blocked by both colleague-facing gaps and organization-author gaps, including WP9, WP10 and organization hooks, which therefore move before R29. Colleagues of an organization repository SHALL NOT receive CrewRig's own role and lifecycle skills and agents, which encode CrewRig's own development process. The excluded skills are exactly architect, developer, doc-writer, github-actions, gitlab-ci, idea, pr-logbook, pr-reviewer, security, spec-author and tester. The excluded agents are exactly architect, ci-configurator, ci-debugger, ci-parity, developer, doc-writer, pr-logbook, pr-reviewer, security, spec-author and tester. A core skill or agent added later is excluded too, unless a delta-spec of this spec ships it, so the set stays closed. Colleagues SHALL keep receiving everything the archive ships today, the `library` tier and the `init-*` skills of `scripts/lib/framework-release/manifest.txt`, and the archive SHALL NOT drop any of them; `init-expertise` is a configuration skill, not one of CrewRig's role and lifecycle skills, and SHALL be shipped alongside them. Only the following rows are fork-specific by nature and are `excluded` from parity, each for the reason given; the list is closed, and a row is added to it only by a delta-spec of this spec:
```

Original last item of the list:

```text
7. Committed build outputs: an organization repository ignores `dist/` and `build` regenerates it.
```

Item appended after it:

```text
8. CrewRig's role and lifecycle skills and agents: they encode CrewRig's own development process and depend on CrewRig's repository files (`AGENTS.md`, `docs/`, `specs/`), which an organization repository does not hold. The row `core-skills-agents` of the matrix reads `excluded` under this item; the row `init-expertise-skill` stays `open`, owned by WP13.
```

## REMOVED

The sentence of R34 that required every core role and lifecycle skill and agent to ship, and the clause of the P-artifacts bullet that said so, both quoted above. Nothing else is removed.

The out-of-scope list of the parent and of delta-03 is not edited. Added out of scope, for this delta:

- A way to ship CrewRig's development process to an organization (a trimmed, self-contained variant of the role skills): a later delta-spec, if the owner wants it.
- The design of the mode-B checks of R36: the sub-spec of the owning package.
- The edits of `docs/distribution-parity-matrix.md` and the flip of this delta to `implemented`: the implementation pull request of this delta-spec does them (R33).

Open questions: none.
