---
id: "0288"
slug: distribution-model
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2232
version: 1.3.0
---

# Distribution model and release-branch regime (parent spec of epic 1822)

## ADDED

Intent of this delta. Owner decision of 2026-12-10 (comment on #1822, issue #2232): version 1.0.0 of the distribution model must offer what an organization gets today in fork mode, so fork-mode parity becomes a condition of the final merge. The parity inventory, taken at `origin/release/1822-distribution` @ `a9596a2b` (the pin bump to `crewrig-v1.0.0-next.4`), found about twenty capabilities missing or partial. This delta fixes the regime, the scope, the acceptance condition and the decomposition of that work. Dated record of the root cause, read at `a9596a2b`: `setup` reads only the closed list `ORGANIZATION_OWNED` of `scripts/lib/setup/org-roots.ts` (lines 13-21: `config/ORGANIZATION.md`, `TOOLS.md`, `SOUL.md`, `PROFILE.md`, `teams`, `expertise`, `level`), resolves everything else against the pinned version root in `sourceRoot` (lines 73-76), offers only the `org` tier in `overlayTiersOf` (lines 88-92), and `scripts/lib/crewrig-cli/compile.ts:70` compiles only that tier; the entry point's accepted-command list is `isOrgCommand` in `scripts/crewrig-cli.ts` (lines 30-32). These figures are a record, not a requirement. This delta does not design any command or surface: each work package below does that in its own sub-spec or delta (R35).

Cumulative effect on the parent: R16, R28 and R29 and the scenario "The final merge" are amended in place below; R32 to R35 are added. R17 to R24 and R30 are not edited, and R32 states how they read. No other requirement changes. The `standard` tier of this delta covers only its own implementation, the matrix file; each parity sub-spec declares its own tier. Version: MINOR (`1.2.0` to `1.3.0`), because the change is additive and no in-flight implementation is invalidated: the final merge has not happened.

**R32 (parity work packages join the release-branch regime).** The following work packages are parity work packages. Each one, with its spec-PRs, delta-spec PRs, implementation PRs and sub-tickets, SHALL land on `release/1822-distribution` under R16 and on no other branch. Wherever R17 to R24, R26 and R30 name WP2, WP3 or WP4, they SHALL read as naming these packages too, and R21's work-package table SHALL carry a row for each, distinguishing *merged on the release branch* from *on `main`* from the moment its sub-ticket exists. Each package's sub-ticket SHALL be closed by hand after its merge, as R21 requires. A package whose scope is already held by an open ticket keeps that ticket; the others get a sub-ticket of epic #1822, opened by the owner or the orchestrating session, and an epic WP number assigned in the epic table in order of opening (the numbers 9 and 10 are fixed by the epic). When this delta-spec merges, the epic #1822 body SHALL be updated in the same working step: its *Order* line and the State cells of rows 9 and 10, which place WP9 and WP10 on `main` after R29, SHALL read as on the release branch before R29, and a row SHALL be added for each other package. The scope of each package is a floor: a gap found later that the parity matrix of R33 lists as `open` belongs to the package whose scope it falls in, or to a new package added by a further delta-spec of this spec.

- **WP9 (#2155), CI scaffold.** `crewrig init` scaffolds a forge-matched pipeline for GitHub and GitLab; the refusal of GitLab scp-style origins by `init` (spec 0314 R14) is lifted. Amends spec 0314 by delta (R14, R15).
- **WP10 (#2156), extensions.** Core, library and organization extensions can be built, installed and, for organization extensions, authored and tested from an organization repository, through the launcher. Reads spec 0311 (`extensions/org/` outside the upstream workspace set) as its starting point. A new sub-spec; amends spec 0314 (scaffold) and spec 0315 (commands) by delta where it changes them.
- **P-hooks (#2116), organization hooks.** The organization hook format, its validation by `build` and its wiring by `setup` for each supported CLI, replacing the reserved and unread `artifacts/community/hooks/` of spec 0315 R5 to R8. A new sub-spec; amends spec 0315 by delta.
- **P-overlays, organization overlays and tiers.** Every organization overlay and tier that fork mode honors is read, compiled and installed from the organization directory: `AGENTS.org.md`, `mcp-servers.org.json`, `model-mappings/*.org.yml`, `model-prices.org.json`, `artifacts/community/` (with its `commands`, `policies`, `mcp-servers` and `themes`, which are never installed today) and `extensions/org/`. Amends spec 0315 by delta.
- **P-artifacts, core skills, agents and catalogs.** The framework archive ships every core role and lifecycle skill and agent to organization-repository colleagues (R34), `init-expertise` included, and the teams, expertise and level catalogs that `init` copies once receive upstream updates in a way the sub-spec defines. Amends spec 0310 (archive content, `scripts/lib/framework-release/manifest.txt`) and spec 0315 by delta.
- **P-commands, runtime commands.** The launcher commands for MemPalace operations (`doctor`, `switch-http`, `rotate-token`, `status`, `repair`, `stop`, `uninstall-daemon`), Playwright MCP, history import, transcript pruning, usage reporting and `doctor-shell`; `CREWRIG_TLS_CA` honored where `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` is required today (spec 0315 delta-01 R15); and the instructions shipped in the archive that name `task mempalace:*` or `node scripts/usage-task.ts`, which an organization repository does not have, made correct. A new sub-spec; amends spec 0315 by delta (the command list and environment handling).
- **P-authoring, organization-author tooling.** Quality lint, description-length, version and metadata guards and skill evals for organization artifacts; the community-to-organization promotion flow; the pricing command that gives `model-prices.org.json` an effect. A new sub-spec; amends spec 0315 by delta.

Every new sub-spec SHALL secure its id with `scripts/reserve-spec-id.ts --issue <N>` and every delta-spec of an existing spec SHALL reuse its parent's id (R22). When a sub-spec decides that a row of its scope stays out of 1.0.0, it SHALL NOT drop the row: the exclusion is a change of the bar and is made only by a delta-spec of this spec (R33).

**R33 (parity matrix: the committed acceptance artifact).** A parity matrix SHALL be committed on the release branch at `docs/distribution-parity-matrix.md`, in a pull request of its own that merges before the first parity implementation pull request. It is repository documentation, not one of the four public surfaces of R12, and carries no SemVer promise. It SHALL be one Markdown table with one row per capability and exactly these columns: `id` (stable, unique), `capability`, `mode A source` (where fork mode provides it: a path, a `task` target or a script), `mode B surface` (the launcher command, file or spec requirement that provides it in the distribution model, or `none`), `status` and `evidence`. `status` SHALL be exactly one of `open`, `covered` and `excluded`. A `covered` row SHALL name as evidence the requirement of the implemented spec or delta-spec that defines the behavior, the merged pull request, and the check that shows it (a test or a command a reader can run against the release-branch head). An `excluded` row SHALL name its reason and SHALL be one of the rows of R34. The matrix SHALL be seeded with every capability of the inventory of issue #2232, colleague-facing and organization-author, each as `open`, and with each excluded row of R34. A row SHALL NOT be deleted; a row found missing SHALL be added as `open`. The implementation pull request that covers a row SHALL flip it to `covered` in the same pull request. The pull request that seeds the matrix is the implementation of this delta-spec: it SHALL flip this delta-spec to `status: implemented`, as the implementation PR of WP3 did for delta-02. The matrix is complete when no row is `open`, every `covered` row's evidence resolves on the release-branch head, and every `excluded` row appears in R34. A matrix whose evidence cannot be resolved is not complete; a row whose evidence is missing SHALL be treated as `open`.

**R34 (parity bar, owner decisions and excluded rows).** The parity bar is total (owner decision, 2026-12-10): `crewrig-v1.0.0` and the final merge of R29 are blocked by both colleague-facing gaps and organization-author gaps, including WP9, WP10 and organization hooks, which therefore move before R29. Colleagues of an organization repository SHALL receive every core role and lifecycle skill and agent, as in fork mode (owner decision, 2026-12-10): developer, architect, tester, security, doc-writer, github-actions, gitlab-ci, spec-author, pr-reviewer, pr-logbook, idea and init-expertise among them, not only the `library` tier and `init-team`, `init-soul` and `init-personal-profile` that the archive ships today (`scripts/lib/framework-release/manifest.txt`). Only the following rows are fork-specific by nature and are `excluded` from parity, each for the reason given; the list is closed, and a row is added to it only by a delta-spec of this spec:

1. Upstream sync (`sync-from-upstream` and adopt-on-edit): replaced by the pin and `update`.
2. Link mode: it would write into the read-only version cache (spec 0315 R2, R12).
3. `npm install` of the framework's dependencies: the dependencies are vendored in the archive.
4. The Copilot workspace settings file of the CrewRig checkout: specific to that checkout (spec 0315 delta-02).
5. The `specs/org` and `docs/org` sync carve-outs: they exist only for the sync of row 1.
6. The CrewRig repository's own development tooling: the spec linter, spec-id reservation, ticket-pickup, the end-to-end tests, the cli-matrix, the pre-push hook and release publishing.
7. Committed build outputs: an organization repository ignores `dist/` and `build` regenerates it.

**R35 (design constraints on the sub-specs).** Every sub-spec and delta of R32 SHALL satisfy these constraints, and a spec-PR that does not SHALL be returned with a `spec`-class finding. (a) The organization-root resolution of `scripts/lib/setup/org-roots.ts` SHALL own every organization overlay: the closed list `ORGANIZATION_OWNED` and the functions `sourceRoot` and `overlayTiersOf` today limit what `setup` reads from the organization directory, and `compileOrganization` compiles only the `org` tier; the fix SHALL be one rule that covers every overlay of P-overlays, not one patch per file. (b) New launcher commands SHALL be grouped into a few command families (`extension`, `mempalace`, `history`, `usage` and the like) and not one command per `task` target; the launcher forwards any command to the framework entry (spec 0314 R5), so no change of the launcher is needed, but the entry point's own command dispatch (`dispatch` and `isOrgCommand` in `scripts/crewrig-cli.ts`) refuses any command outside its accepted list, so that list grows only through a sub-spec. (c) The launcher stays the only public command surface; `task` and its `Taskfile.yml` targets stay optional and internal (ADR-0022, owner decision of 2026-12-03 on #2156). (d) Each new command, pin member or configuration key is a public surface under R12, and the implementation pull request that adds it SHALL update the matching rows of ADR-0022's *Public surfaces* table in place, with one dated change-log line, as WP3 and WP4 do. (e) A behavior that a parity row relies on SHALL have a defined result when its input is absent (an organization with no overlay file, no extension, no hook), and SHALL name the permitted route, not only the refusal.

**Scenario:** A parity work package lands on the release branch

Given this delta-spec has merged on the release branch and the sub-ticket of P-overlays exists
When the owner opens the spec-PR of P-overlays
Then it targets `release/1822-distribution`, its worktree is cut from `origin/release/1822-distribution` (R23), its sub-ticket is closed by hand after the merge, and no pull request toward `main` is opened for it.

**Scenario:** A parity pull request is opened against `main` by mistake

Given WP10 (#2156) is a parity work package under R32
When a pull request of WP10 is opened against `main`
Then it is retargeted to `release/1822-distribution` or closed, and nothing of it reaches `main` before the final merge of R29; the 2026-12-03 placement "on `main`, after R29" no longer applies.

**Scenario:** A capability is covered

Given row `mempalace-operations` of the matrix is `open` and the implementation pull request of P-commands has merged with the command family and its check
When that pull request flips the row
Then the row reads `covered` and names the requirement of the P-commands sub-spec, the merged pull request and a command run against the release-branch head.

**Scenario:** A capability is excluded without a delta-spec

Given a sub-spec author judges that history import stays out of 1.0.0
When the author sets the row to `excluded` in a pull request
Then the pull request is returned, since the excluded rows are the closed list of R34 and the exclusion is a change of the bar that only a delta-spec of this spec makes; the row stays `open` until then.

**Scenario:** The matrix has an open row

Given WP2 to WP4 and every parity work package have merged and R28 was satisfied on a prerelease, but one row of the matrix is `open`
When an agent proposes to open the final-merge pull request
Then it is not opened, and the release branch stays.

**Scenario:** A run before parity does not count

Given a run of the shared-skill loop was recorded on a prerelease whose tagged commit holds no complete parity matrix
When the maintainer checks R28 before the final-merge pull request
Then R28 is not satisfied; the matrix is completed, a new prerelease `crewrig-v1.0.0-next.N` is tagged on a release-branch commit holding the complete matrix, and the loop is run and recorded on #1822 again.

**Scenario:** A matrix row names evidence that does not resolve

Given a `covered` row cites a requirement that is absent from the spec on the release-branch head
When the matrix is checked for completeness
Then the row is treated as `open` and the matrix is not complete.

**Scenario:** A fork-mode capability that is excluded

Given row `sync-from-upstream` is `excluded` with the reason "replaced by the pin and `update`", as row 1 of R34
When the matrix is checked for completeness
Then that row does not block the final merge, and no work package is opened for it.

## MODIFIED

### R16 (own regime, scoped)

Two changes: the first sentence names the parity work packages of R32 and records that the owner decision of 2026-12-10 reverses the placement of 2026-12-03; and the last sentence records that they join the release branch through this delta-spec, as the original sentence requires. Every other sentence is byte-identical.

Original R16:

```text
16. **R16 (own regime, scoped).** WP2, WP3 and WP4 of epic #1822 — their spec-PRs, delta-spec PRs, implementation PRs and sub-tickets — SHALL land on `release/1822-distribution` and on no other branch; nothing of that work, the prerelease workflow of R26 included, reaches `main` before the final merge of R29. For those work packages only, the ordering rule of `specs/0003-spec-pr-workflow.md` (R3, R4) and of `docs/spec-pr-workflow.md` → *Ordering rule* reads with `release/1822-distribution` in place of `main`. This regime is defined here for epic #1822: it SHALL NOT be read as an amendment of spec 0003, as a reading or extension of the derogation of `specs/0215-shell-to-typescript-migration.delta-04.md` (whose R27 forbids its generalisation), or as a precedent for any other ticket, and it sunsets at the final merge of R29. WP0 (#1823), this ticket (#1839), WP5 to WP8, and any work package the epic adds later SHALL flow through `main`; a later work package joins the release branch only through a delta-spec of this spec.
```

Replacement R16:

```text
16. **R16 (own regime, scoped).** WP2, WP3 and WP4 of epic #1822, and the parity work packages of R32 (WP9, WP10 and the packages R32 lists), by the owner decision of 2026-12-10 that reverses the placement of 2026-12-03 ("on `main`, after R29") for WP9 and WP10 — their spec-PRs, delta-spec PRs, implementation PRs and sub-tickets — SHALL land on `release/1822-distribution` and on no other branch; nothing of that work, the prerelease workflow of R26 included, reaches `main` before the final merge of R29. For those work packages only, the ordering rule of `specs/0003-spec-pr-workflow.md` (R3, R4) and of `docs/spec-pr-workflow.md` → *Ordering rule* reads with `release/1822-distribution` in place of `main`. This regime is defined here for epic #1822: it SHALL NOT be read as an amendment of spec 0003, as a reading or extension of the derogation of `specs/0215-shell-to-typescript-migration.delta-04.md` (whose R27 forbids its generalisation), or as a precedent for any other ticket, and it sunsets at the final merge of R29. WP0 (#1823), this ticket (#1839), WP5 to WP8, and any work package the epic adds later SHALL flow through `main`; a later work package joins the release branch only through a delta-spec of this spec, and the parity work packages join it through delta-03 of this spec (R32).
```

### R28 (human acceptance condition)

One sentence group is appended; the original text is byte-identical before it.

Original R28:

```text
28. **R28 (human acceptance condition).** Before the final-merge pull request is opened, at least one person unfamiliar with CrewRig — who has not contributed to `crewrig/crewrig` and has not operated a CrewRig fork — SHALL complete the first shared-skill loop from a prerelease published by the workflow of R26, as R31 defines it, pinned by its digest, with no help beyond the documentation that prerelease and its template ship, and SHALL play both of its roles; one such person MAY play both in sequence. As organization author: run `crewrig init` from the template, author a skill, and push it. As colleague: clone that repository, run `node crewrig setup`, and use the skill in at least one supported CLI. A run in which either role is played by someone familiar with CrewRig does not satisfy this requirement. The recorder SHALL check, before the run starts, that the prerelease was published by that workflow, in the way WP2's spec defines under R31. The run SHALL be recorded as a comment on epic #1822 naming the prerelease tag, the role each participant played (never their identity), the elapsed time to first shared skill (the epic's success measure), and every blocker met. A run that a blocker stops does not satisfy this requirement: the fix lands on the release branch, a new prerelease is published, and the loop is run again.
```

Replacement R28:

```text
28. **R28 (human acceptance condition).** Before the final-merge pull request is opened, at least one person unfamiliar with CrewRig — who has not contributed to `crewrig/crewrig` and has not operated a CrewRig fork — SHALL complete the first shared-skill loop from a prerelease published by the workflow of R26, as R31 defines it, pinned by its digest, with no help beyond the documentation that prerelease and its template ship, and SHALL play both of its roles; one such person MAY play both in sequence. As organization author: run `crewrig init` from the template, author a skill, and push it. As colleague: clone that repository, run `node crewrig setup`, and use the skill in at least one supported CLI. A run in which either role is played by someone familiar with CrewRig does not satisfy this requirement. The recorder SHALL check, before the run starts, that the prerelease was published by that workflow, in the way WP2's spec defines under R31. The run SHALL be recorded as a comment on epic #1822 naming the prerelease tag, the role each participant played (never their identity), the elapsed time to first shared skill (the epic's success measure), and every blocker met. A run that a blocker stops does not satisfy this requirement: the fix lands on the release branch, a new prerelease is published, and the loop is run again. The run SHALL be made on a prerelease that meets parity: a prerelease whose tagged commit holds a complete parity matrix (R33). A run recorded on a prerelease that does not meet parity does not satisfy this requirement, and the loop is run again on a prerelease that does; the parity matrix, not the participant, is what shows parity, so the participant's loop and its recording are otherwise unchanged. When no prerelease meets parity, no run is attempted for R29 and the maintainer completes the matrix first.
```

### R29 (single final merge and sunset)

Four edits: the packages that must have merged, the specs that must be `implemented`, the new parity-matrix condition with the qualified R28 condition, and the clause on an `open` parity row in the refusal sentence. Every other sentence is byte-identical.

Original R29:

```text
29. **R29 (single final merge and sunset).** After WP2, WP3 and WP4 have merged on the release branch, exactly one pull request SHALL merge `release/1822-distribution` into `main`; there SHALL be no partial or milestone merge. It is the downstream pull request that `docs/post-merge-flow.md` (an "intermediate integration branch that must eventually reach `main`") requires after each merge into the release branch; for those merges, step 3 of that flow is satisfied by this standing statement and no per-work-package pull request toward `main` SHALL be opened. The final pull request SHALL be opened only when: every spec and delta-spec of WP2 to WP4 records `status: implemented` on the release branch head; the branch is 0 commits behind `main` (a last sync of R20 has landed); every check is green, the `windows-latest` jobs included; R28 is satisfied and recorded; and the prerelease workflow of R26 has been removed from the release branch. The final pull request SHALL be merged with the merge-commit method — never squash, never rebase — so that the commits prereleases are tagged on and the syncs of R20 reconciled on the branch stay reachable from `main` (allowed: `allow_merge_commit: true`, and `main-protected`, ruleset 16466901, carries no merge-method restriction, verified 2026-11-10); this method is fixed here and is not left to a choice at merge time. The user's formal permission SHALL be asked immediately before the merge. When a condition does not hold, the pull request SHALL NOT be opened, or SHALL NOT be merged, and the release branch stays. After the final merge, the release branch is frozen: no pull request SHALL target it and nothing SHALL be pushed to it; worktrees and base refs revert to `main`; reservation refs are kept (R22); prerelease tags and releases are kept; the shared ruleset of R17 is left in place; and the controls that WP2 puts in place under R31 are kept, since they protect the stable `crewrig-v*` tags and releases permanently and outlive this regime. The branch is not expected to be deleted: `release-protected` carries a `deletion` rule and grants no bypass to the owner account (`gh api repos/crewrig/crewrig/rulesets/24240579` → `current_user_can_bypass: never`, verified 2026-11-10). Deleting it is an optional act of a repository administrator, who alone can bypass or change that ruleset, and no requirement of this spec depends on it.
```

Replacement R29:

```text
29. **R29 (single final merge and sunset).** After WP2, WP3, WP4 and the parity work packages of R32 have merged on the release branch, exactly one pull request SHALL merge `release/1822-distribution` into `main`; there SHALL be no partial or milestone merge. It is the downstream pull request that `docs/post-merge-flow.md` (an "intermediate integration branch that must eventually reach `main`") requires after each merge into the release branch; for those merges, step 3 of that flow is satisfied by this standing statement and no per-work-package pull request toward `main` SHALL be opened. The final pull request SHALL be opened only when: every spec and delta-spec of WP2 to WP4 and of the parity work packages (this delta-spec included) records `status: implemented` on the release branch head; the branch is 0 commits behind `main` (a last sync of R20 has landed); every check is green, the `windows-latest` jobs included; the parity matrix of R33 is complete, that is, every capability row of epic #1822's parity inventory (issue #2232) is either covered in the distribution model or listed as an excluded fork-specific row with its reason (R34), and no row is `open`; R28 is satisfied and recorded, on a prerelease that meets parity; and the prerelease workflow of R26 has been removed from the release branch. The final pull request SHALL be merged with the merge-commit method — never squash, never rebase — so that the commits prereleases are tagged on and the syncs of R20 reconciled on the branch stay reachable from `main` (allowed: `allow_merge_commit: true`, and `main-protected`, ruleset 16466901, carries no merge-method restriction, verified 2026-11-10); this method is fixed here and is not left to a choice at merge time. The user's formal permission SHALL be asked immediately before the merge. When a condition does not hold, an `open` parity row included, the pull request SHALL NOT be opened, or SHALL NOT be merged, and the release branch stays. After the final merge, the release branch is frozen: no pull request SHALL target it and nothing SHALL be pushed to it; worktrees and base refs revert to `main`; reservation refs are kept (R22); prerelease tags and releases are kept; the shared ruleset of R17 is left in place; and the controls that WP2 puts in place under R31 are kept, since they protect the stable `crewrig-v*` tags and releases permanently and outlive this regime. The branch is not expected to be deleted: `release-protected` carries a `deletion` rule and grants no bypass to the owner account (`gh api repos/crewrig/crewrig/rulesets/24240579` → `current_user_can_bypass: never`, verified 2026-11-10). Deleting it is an optional act of a repository administrator, who alone can bypass or change that ruleset, and no requirement of this spec depends on it.
```

### Scenario "The final merge"

Only the `Given` clause changes (parity packages, a complete matrix and a prerelease that meets parity). The `When` and `Then` clauses are byte-identical.

Original scenario:

```text
**Scenario:** The final merge

Given every spec of WP2 to WP4 records `status: implemented` on the release branch, a person unfamiliar with CrewRig has played both roles of the shared-skill loop from `crewrig-v1.0.0-next.N` and the run is recorded on #1822, the prerelease workflow has been removed from the release branch, the last sync has landed and every check is green
When the user gives formal permission
```

Replacement scenario:

```text
**Scenario:** The final merge

Given every spec of WP2 to WP4 and of the parity work packages records `status: implemented` on the release branch, the parity matrix is complete, a person unfamiliar with CrewRig has played both roles of the shared-skill loop from a `crewrig-v1.0.0-next.N` that meets parity and the run is recorded on #1822, the prerelease workflow has been removed from the release branch, the last sync has landed and every check is green
When the user gives formal permission
```

### Scenario "The final merge is attempted before the acceptance run"

Unchanged. It stays correct: a missing run still blocks the merge; the scenarios "The matrix has an open row" and "A run before parity does not count" above cover the new conditions.

## REMOVED

(none)

The out-of-scope list and the open-questions section of the parent are not edited. Added out of scope, for this delta:

- The design of every command, file, hook format and scaffold content named in R32: each package's sub-spec or delta of spec 0310, 0314 or 0315 owns it (R35).
- A tool that checks the matrix mechanically, and a change to the spec linter for it; the matrix is checked by the reviewers and by the maintainer before R29.
- Migrating existing forks (WP5), deprecating fork-as-default (WP6), `crewrig contribute` (WP7) and the one-command setup (WP8): unchanged, on `main` after R29.
- The choice of a package manager or CI vendor for the scaffolded pipeline of WP9.

Open questions: none. The two scope decisions (total parity bar; all core role and lifecycle skills and agents) were taken by the owner on 2026-12-10 and are recorded in R34; the matrix path is fixed in R33.
