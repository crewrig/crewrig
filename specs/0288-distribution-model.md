---
id: "0288"
slug: distribution-model
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1839
version: 6.0.1
---

# Distribution model and release-branch regime (parent spec of epic 1822)

## Intent

An organization that adopts CrewRig no longer forks the framework. Its own small repository carries a launcher and a pin naming one framework version; anyone who clones that repository and runs a command gets exactly that version, refused if its content does not match the pin, fetched once from the public CrewRig releases or from the organization's own mirror, and reused offline afterwards. Maintainers gain a published framework release, distinct from the extension releases, and a short, explicit list of the surfaces they promise to keep stable; everything else stays free to change. The work that builds this reaches `main` in successive integrations, each after a tested prerelease and none of them changing anything an organization that still forks the framework executes; the last integration opens version 1.0.0, and it comes only after a person unfamiliar with CrewRig has completed the first shared-skill loop from a test release. Version 1.0.0 is bounded by what a colleague needs to install, update and work (tier 1.0 of the parity matrix); tooling for the authors of an organization (tier 1.1) may follow it.

## Requirements

Every "verified" pointer below is a `path:line` at `origin/main @ 426819f2`, or a forge read made on 2026-11-10. The owner decisions this spec records are those of the epic comment [issuecomment-6776004630](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6776004630) and of issue #1839 section 1, as amended by the owner's answers of 2026-11-10 recorded on the #1839 logbook ([issuecomment-6776506553](https://github.com/crewrig/crewrig/issues/1839#issuecomment-6776506553); epic correction [issuecomment-6776507238](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6776507238)); they are fixed inputs, not proposals. That record supersedes "manually dispatched" in the epic decision comment and in issue #1839 section 2.5: prereleases are triggered by a tag push (R26). R1 to R11 define the distribution model, R12 and R13 the minimal public contract, R14 and R15 the DEV-stage deliverables of issue #1839, R16 to R30 the release-branch regime of epic #1822, R31 the release-integrity obligations that WP2's spec must meet, R32 to R38 the fork-mode parity work and its acceptance matrix, and R39 the inertness check that follows each integration. Owner decisions of 2026-12-11 to 2026-12-13 ([issuecomment-7626937186](https://github.com/crewrig/crewrig/issues/1822#issuecomment-7626937186), issue #2332) replace the single final merge by successive integrations (R16, R20, R26, R29, R39) and split the parity bar into two tiers (R33, R34).

1. **R1 (default channel).** The default channel by which an organization obtains the CrewRig framework SHALL be a launcher committed in the organization config repository together with a pin file (option B1 of the [comparison comment](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6417169946)). The documentation and the `crewrig init` scaffold SHALL present this channel, and no other, as the default. The npm channel of R11 and the fork mode of epic #1822 section 2 remain permitted non-default paths; no other channel SHALL be documented as supported by this epic.

2. **R2 (launcher form).** The launcher SHALL be one file named `crewrig`, at the root of the organization config repository, written as a Node.js script. Its documented invocation SHALL be `node crewrig <command> [arguments...]` on Linux, macOS and Windows alike. Its first line SHALL be `#!/usr/bin/env node`, so that `./crewrig <command>` also works on a POSIX system with the executable bit set; that form is a convenience and SHALL NOT be the documented one. No shell script, `.cmd` or `.ps1` companion SHALL be shipped: the repository holds none since epic #1231 and the ratchet allowlist is empty. The launcher SHALL depend on nothing but the Node.js runtime and its built-in modules, because nothing is installed before it first runs, and SHALL behave identically whatever module type any `package.json` of the organization repository declares.

3. **R3 (runtime floor).** The launcher SHALL require the same Node.js floor as the framework (Node.js 24, `scripts/lib/node-floor-guard.js`). Run on a lower major version, it SHALL print one sentence naming the required floor and the version found, exit non-zero, and download nothing — never a syntax error or a stack trace.

4. **R4 (pin file).** The organization config repository SHALL carry exactly one pin file recording (a) the framework version as an exact SemVer version, never a range, and (b) the lowercase hexadecimal SHA-256 digest of that version's release asset (R8). The pin file's path and syntax are a public surface (R12) and are fixed by the spec of WP3. When the pin file is missing, unreadable, malformed, holds a range, or holds a digest that is not 64 hexadecimal characters, the launcher SHALL refuse with a message naming the file and the defect, exit non-zero, and download nothing. Changing the pinned version or digest is a reviewed change to that file in the organization repository; it is the only permitted path to a new version.

5. **R5 (resolution and download).** On every command, the launcher SHALL resolve the pinned version. When a verified copy of that version with the pinned digest is in the cache (R7), it SHALL run that copy with no network access. Otherwise it SHALL download the asset `crewrig-<version>.tgz` from `<base>/<tag>/crewrig-<version>.tgz`, where `<base>` is the mirror base URL of R6 and `<tag>` the release tag of R9. On a download failure (unreachable host, timeout, non-success HTTP status), it SHALL exit non-zero with a message naming the URL and the failure, cache nothing, and leave nothing that a later run could mistake for a complete download.

6. **R6 (mirror base URL).** The base URL SHALL default to `https://github.com/crewrig/crewrig/releases/download`. It SHALL be configurable (a) per organization, as a value committed in the organization config repository, and (b) per invocation, through an environment variable that overrides (a) for that invocation only, for continuous integration and local tests. Both names are public surfaces (R12) fixed by the spec of WP3. The path layout below the base SHALL be the GitHub Releases layout of R5 for the default and for every mirror alike, so that a generic remote proxying `github.com` (Artifactory, Nexus) serves it without rewriting. The launcher SHALL take one code path whatever the base: no behaviour, and in particular not the integrity check of R7, SHALL depend on whether the base is the default.

7. **R7 (integrity and cache).** Before extracting or running anything it downloaded, the launcher SHALL compute the SHA-256 digest of the downloaded archive bytes and compare it with the pin. On a mismatch it SHALL refuse, print the expected digest, the actual digest and the URL, delete the download, exit non-zero, and cache and execute nothing. No flag, environment variable or configuration key SHALL disable, weaken or bypass this check. A verified archive SHALL be extracted into `~/.crewrig/versions/<version>/` under the user's home directory on every operating system, the entry recording the digest it was verified against, and an entry SHALL become usable only once complete, so that an interrupted run or two concurrent runs never leave a partly extracted version that a later run would execute. When the cache holds the pinned version under a different recorded digest, the launcher SHALL NOT run it and SHALL download and verify again. The launcher SHALL NOT create, change or delete anything under `~/.crewrig/` outside `versions/`, which already holds other CrewRig state (`hooks/`, `system-context/`, `usage/`, `validation.conf`), and SHALL NOT delete a cached version on its own, except that, after a verified download, it SHALL replace a cached entry whose recorded digest differs from the pin, as spec 0314 R7 details.

8. **R8 (release asset shape).** The release asset of a framework version SHALL be one gzip-compressed tar archive named `crewrig-<version>.tgz`, not a single-file bundle. It SHALL contain the bundled command-line entry point, every data file that `setup` deploys (rules, compiled skills and agents, and the like), the hook scripts, which keep running as `node <script>.ts` from the extracted version directory, and the built `core` and `library` extensions under `dist/extensions/<tier>/<name>/`, each with its entry point bundled with its runtime dependencies so that it runs with Node.js alone (spec 0321 R8, R12). Running a command from the extracted archive SHALL require no package-manager installation step for the framework itself. The digest of R4 is computed over the whole archive; a file outside the archive is not part of the version.

9. **R9 (framework release unit).** The framework SHALL become a release unit of its own, distinct from the extension units. Today `scripts/monorepo-release.ts` releases extensions only, under the tag format `<ext>-v<version>` (`scripts/lib/monorepo-release/releaserc.ts:50`; the only extension is `extensions/core/hello-world`, and every GitHub Release of the repository is a `hello-world-v*` one), and the framework has never been released. A stable framework release SHALL be tagged `crewrig-v<X.Y.Z>`, the stable counterpart of the prerelease form `crewrig-v<X.Y.Z>-next.<N>` that issue #1839 fixes (R26), and the ADR of R15 records this format. It is disjoint from `<ext>-v*` only while no extension is named `crewrig`, so no extension SHALL be given that name; it is disjoint from the `spec-id/*` reservation tags by construction. Each framework release SHALL be a GitHub Release of `crewrig/crewrig` carrying the asset of R8 and its SHA-256 digest, published so that an organization author can write the pin of R4 from the page of a release that the prerelease workflow of R26 or WP2's stable-release job published, as R31 defines it, alone. Stable framework releases SHALL be made from `main` only, and the first stable framework version SHALL be `1.0.0` (owner decision, 2026-11-10). Once published, a version's asset SHALL NOT be replaced, since every pin of that version would then refuse it; a defective release is superseded by a new version. The extension units, their tag format and their release-PR flow SHALL stay unchanged.

10. **R10 (version semantics).** The framework version SHALL follow SemVer over the public contract of R12 alone: a breaking change to a public surface SHALL bump MAJOR, an additive change to one SHALL bump at least MINOR, and a change confined to internal surfaces SHALL never require a MAJOR bump.

11. **R11 (npm as optional secondary channel).** When a framework version is also published on npm, the npm package SHALL be built from the same build output as the archive of that version and carry the same files, and SHALL NOT be presented as the default channel. Publishing on npm is optional and is not required by any requirement of this spec.

12. **R12 (the four public surfaces).** The public, SemVer-versioned contract of the framework SHALL consist of exactly what the `crewrig init` scaffold exposes, in four surfaces: (1) the pin file, its path and syntax (R4); (2) the launcher's commands, their arguments, their exit codes, and the environment variables the launcher reads (R6); (3) the keys of `crewrig.config.toml` that the scaffold writes, with their types and meaning; (4) the organization-owned directories that the scaffold creates and the files the framework reads from them. Every other surface — `scripts/`, the `Taskfile.yml` targets, the archive's internal layout, the cache layout under `~/.crewrig/versions/`, specs, ADRs and the lifecycle — SHALL be internal and SHALL carry no SemVer promise.

13. **R13 (one enumeration).** The public surfaces SHALL be enumerated, item by item, in one place that the ADR of R15 names, so that "is this surface public?" has a single answer. A surface absent from that enumeration SHALL be internal even when an organization depends on it; making it public SHALL go through a change to the enumeration recorded by an ADR or a spec.

14. **R14 (deliverables, outside the spec-PR).** The spec-PR of this ticket SHALL contain this file only (one-file rule, `specs/0003-spec-pr-workflow.md` R2). The DEV stage of #1839 SHALL deliver, on `main`: the ADR of R15, authored by the `architect`; and an epic #1822 body in which the default channel is B1, WP2 to WP4 are listed as targeting `release/1822-distribution`, and no remaining statement presents npm as the default channel (the sequence diagram and the *Direction* bullets that still show the npm flow included). Cutting `release/1822-distribution` (R17) is not a DEV deliverable: it is an orchestrator act, performed after this spec has merged and outside the DEV stage, and it satisfies the *Done when* item of #1839 that the branch exists.

15. **R15 (ADR "Distribution model").** The ADR SHALL be `docs/adr/0022-distribution-model.md`, 0022 being the next free number at authoring time (the last is `docs/adr/0021-task-is-the-ci-contract.md`), or the next free number if 0022 is taken when it lands. It SHALL record: B1 as the default channel; npm as an optional secondary channel built from the same artifact; the standalone binary (B2) deferred to WP8; signature verification deferred, with a pinned SHA-256 as the v1 integrity guarantee; the Node.js launcher and the rejection of a shell/`.cmd` wrapper pair; the archive asset and the rejection of a single-file bundle; the release tag formats of R9 and R26; that release integrity is specified by WP2 of epic #1822, under R31; the mirror base URL; the location of the enumeration of R13; and, each with the reason for its rejection, the alternatives considered: npm as default (option A), B2 from v1, the wrapper pair, and the single-file bundle.

16. **R16 (own regime, scoped).** WP2, WP3 and WP4 of epic #1822, and the parity work packages of R32 (WP9, WP10 and the packages R32 lists), by the owner decision of 2026-12-10 that reverses the placement of 2026-12-03 ("on `main`, after R29") for WP9 and WP10 — their spec-PRs, delta-spec PRs, implementation PRs and sub-tickets — SHALL land on `release/1822-distribution` and on no other branch, until the last integration of R29 (the tier-1.1-only packages of R32 continue on `main` after it); nothing of that work, the prerelease workflow of R26 included, reaches `main` except through an integration of R29. For those work packages only, the ordering rule of `specs/0003-spec-pr-workflow.md` (R3, R4) and of `docs/spec-pr-workflow.md` → *Ordering rule* reads with `release/1822-distribution` in place of `main`. This regime is defined here for epic #1822: it SHALL NOT be read as an amendment of spec 0003, as a reading or extension of the derogation of `specs/0215-shell-to-typescript-migration.md` (whose R27 forbids its generalisation), or as a precedent for any other ticket, and it sunsets at the last integration of R29. Spheres (#2060, ADR-0027) are outside the scope of epic #1822 and of this regime. WP0 (#1823), this ticket (#1839), WP5 to WP8, and any work package the epic adds later SHALL flow through `main`; a later work package joins the release branch only through an amendment of this spec, and the parity work packages join it through R32.

17. **R17 (preconditions and sequencing).** `release/1822-distribution` SHALL be cut from `origin/main` after this spec has merged on `main` with `status: approved`. Creating it is a repository act of the owner or of the orchestrating session holding the rights, never of a `spec-author`, `developer` or reviewer agent. The protection of the branch is the existing ruleset `release-protected` (id 24240579), verified with `gh api repos/crewrig/crewrig/rulesets/24240579` on 2026-11-10: `enforcement: active`, `conditions.ref_name.include` = `refs/heads/release/**`, rules `deletion`, `non_fast_forward` and required status checks `ratchet` and `lint-typescript` (integration 15368). That ruleset is shared by every `release/**` branch (`release/1231-ts-migration` and `release/1445-acceptance-base` exist on 2026-11-10); this regime SHALL NOT create, modify or delete it. Whatever repository controls WP2 adds to satisfy R31 are separate from `release-protected`, which this regime does not change. No branch of WP2, WP3 or WP4 SHALL be cut, and no pull request SHALL be opened against the release branch, until, in this order: this spec has merged; the branch exists; the ruleset is re-verified active over it with the two required contexts; the ADR of R15 has merged on `main` and is present on the release branch; the epic body reads as R14 requires. When any of these does not hold, an agent SHALL stop and report the missing precondition to the owner, and SHALL NOT open the pull request against `main` as a fallback.

18. **R18 (targeting, lifecycle and merge authorisation).** Every pull request of WP2, WP3 and WP4 SHALL target `release/1822-distribution`. Branch prefixes and names keep their conventions (`spec/<NNNN>-<slug>`, `feat/<NNNN>-<slug>`, and the like); only the branch each is cut from and merged into changes, and the one-file rule of a spec-PR is unchanged. For these tickets, a spec reaches `status: approved` when its spec-PR merges on the release branch and `status: implemented` when its implementation PR merges there (`docs/spec-format.md` → *Lifecycle states* reads accordingly). The rule of `AGENTS.md` → *Branching Strategy* that no pull request merges without the user's formal permission, asked immediately before the merge, SHALL apply to every merge into the release branch, sync pull requests included.

19. **R19 (up-to-date merge precondition).** For a pull request of WP2, WP3 or WP4, the up-to-date precondition of `AGENTS.md` → *Branching Strategy* reads: immediately before `gh pr merge`, the pull request's head SHALL be 0 commits behind `origin/release/1822-distribution`, every check SHALL be green on that head, and that head SHALL be the one the reviewer approved. A feature branch MAY be rebased onto the release branch; the release branch itself is shared and SHALL NEVER be rebased, reset or force-pushed.

20. **R20 (drift control).** `main` SHALL be merged into the release branch after every pull request of WP2, WP3 or WP4 that lands there, and at least once every seven days while the branch exists. A sync SHALL also land immediately before each integration of R29, so that the branch is 0 commits behind `main` when the integration is opened; the merge commit that an integration leaves on `main` reaches the branch by the next sync. Each sync SHALL be a pull request of its own, from a branch named `chore/1822-sync-main-<YYYYMMDD>`, targeting the release branch, merged with the merge-commit method — never squash, never rebase — so that `main`'s commits become ancestors of the release branch and an integration does not re-conflict on files already reconciled; the repository allows that method (`gh api repos/crewrig/crewrig` → `allow_merge_commit: true`, verified 2026-11-10). The spec linter already exempts that branch form from its implementation-PR check (`scripts/lib/spec-linter.js:778-783`, pattern `^chore\/\d{4}-sync-main`). When `main` has no commit the release branch lacks, no sync pull request SHALL be opened and the no-op SHALL be recorded on the epic. Conflicts SHALL be resolved inside the sync pull request. A change made on `main` to a surface that the release branch has replaced or reshaped SHALL be ported in the same sync pull request or, when it cannot be ported there, named in it with a follow-up ticket — never dropped. A conflict on a `metadata.provenance.version` field SHALL resolve to the next SemVer step above the higher of the two values.

21. **R21 (issue closing and epic tracking).** A closing keyword acts only on a merge into the default branch, so the agent that merges a pull request of WP2, WP3 or WP4 into the release branch SHALL close that work package's sub-ticket by hand immediately after the merge, with a comment naming the pull request; `AGENTS.md` → *Logbook Issues* Rule C keeps its obligation and changes only its mechanism. No pull request SHALL carry a closing keyword for epic #1822 under this regime, every integration of R29 included, since the epic continues with WP5 to WP8 on `main`. From the moment the release branch exists, the epic body's work-package table SHALL distinguish, for each of WP2 to WP4, *merged on the release branch* from *on `main`*, and SHALL be kept current at every state change.

22. **R22 (spec ids stay collision-free).** Sub-spec files of WP2 to WP4 live only on the release branch until an integration carries them, so the merged-spec source of the allocated set (`scripts/lib/spec-ids/reserve-allocated.ts:44`, `mergedSpecPaths`, read from `main`) does not see them; the reservation refs `refs/spec-ids/*` and `refs/tags/spec-id/*` (`scripts/lib/spec-ids/reserve-allocated.ts:21-22`) keep their ids out of the allocated set for every other session. No reservation ref SHALL therefore be deleted, pruned or reclaimed before the last integration has landed and every spec file of WP2 to WP4 is on `main`. A sub-spec author SHALL secure its id with `scripts/reserve-spec-id.ts --issue <N>` exactly as on `main`; a delta-spec reuses its parent's id and secures nothing.

23. **R23 (base ref for every agent).** For every agent working WP2, WP3 or WP4, whatever CLI runs it, the base ref SHALL be `origin/release/1822-distribution` wherever the protocol names `main`: the ticket worktree is created from it (`docs/agent-team-protocol/worktree-isolation.md:13` reads `git worktree add -b <branch> .worktrees/<ticket-id> origin/release/1822-distribution`); a `pr-reviewer` reads the pull request's actual `baseRefName` and diffs against it; and the pre-push rebase of a feature branch targets it. An orchestrator briefing a sub-agent SHALL state the base ref in the brief, except in a reviewer-seat brief, whose closed reference list (`docs/reviewer-seat.md`) is unchanged: the seated reviewer derives the base from the pull request.

24. **R24 (CI coverage of the release branch).** The release branch SHALL rely on the checks that already trigger on it, and the gaps below are recorded, not silently accepted. Verified on 2026-11-10:
    - Run on a pull request to, and a push on, `release/**`: `build.yml` (`.github/workflows/build.yml:5-12`), which carries the required `ratchet` (`:34`, `BASE_REF` set to the pull request's base at `:40`) and `lint-typescript` (`:52`) and calls the six stage workflows, among them `lint-specs` (`.github/workflows/_ci-gate.yml:119`, `BASE_REF` at `:126`), `check-skill-versions` (`.github/workflows/_ci-governance.yml:234`, `BASE_REF` at `:238`), `check-spec-id-reserved` (`.github/workflows/_ci-governance.yml:275`) and the `windows-latest` jobs of `.github/workflows/_ci-windows.yml`; and `derive-spec-status.yml`, `mempalace-session-check.yml`, `playwright-mcp.yml`, `release-notes.yml`, `release-tests.yml`, `scripting-conventions.yml` (pull requests only), `spec-view.yml`, `ticket-pickup.yml`, `windows-hook-probe.yml` and the `usage-*.yml` workflows, each of which lists `release/**` beside `main`.
    - Do not run on the release branch: `pages.yml` (push on `main`), `release-monorepo.yml` (push on `main` and manual dispatch, R25), `security-mcp.yml` (pull request to `main` only, `.github/workflows/security-mcp.yml:3-12`), `changeset-coverage.yml` (schedule on the default branch and manual dispatch) and `release-rehearsal.yml` (manual dispatch only); `claude.yml` and `copilot.yml` react to comments. `security-mcp.yml` is a gap: it audits changes to `package.json` and `package-lock.json`, which WP2 is likely to make. Until a pull request on `main` adds `release/**` to its `pull_request.branches` and that change reaches the release branch by sync, a pull request of WP2 to WP4 that changes a `package.json` or `package-lock.json` SHALL run `npm audit --audit-level=critical` locally (the command of `.github/workflows/security-mcp.yml:44`) and record the result on its logbook comment.
    - Update after issue #2321 (the record above is dated and its line numbers are not refreshed): `pages.yml`, `claude.yml`, `copilot.yml` and `spec-view.yml` are deleted; `derive-spec-status`, `doctor-shell`, `ticket-pickup`, `playwright-mcp`, `windows-hook-probe` and `mempalace-session-check` run as steps of the grouped job `repo-checks` of `_ci-governance.yml`, `usage-record-schema`, `usage-attribution` and `usage-dashboard` as steps of `usage-checks`, and `scripting-conventions` as the job `grep-anti-patterns` of `_ci-gate.yml` (pull requests only), all called from `build.yml` and so covered on `release/**` by its triggers; `release-notes` is a job of `release-tests.yml`. The gap of `security-mcp.yml` is unchanged.
    - On a push, `ratchet` and `lint-specs` receive an empty `BASE_REF` and fall back to `main`, which is cumulative and still meaningful; the pull-request run stays authoritative for the merge.

25. **R25 (no extension release and no stable framework release from the release branch).** `release-monorepo.yml` runs on a push to `main` and on manual dispatch (`.github/workflows/release-monorepo.yml:3-8`), and its engine releases from the branch it is run on (`scripts/lib/monorepo-release/releaserc.ts:49`, `branches: [input.branch]`). It SHALL NOT be dispatched on the release branch, and no stable framework tag (R9) SHALL be created from it. Releases of work outside the epic continue from `main` unchanged and reach the release branch by the sync of R20. The first stable framework release, `crewrig-v1.0.0` (R9), SHALL be made from `main`, after the last integration of R29, and not before. The stable workflow file of spec 0310 R7 may reach `main` at the first integration of R29, but SHALL be run only after the last integration; the guard is the administrator approval that the `framework-release` environment requires (spec 0310 R7 and R9), and the approving administrator refuses an earlier dispatch.

26. **R26 (prereleases for human acceptance — differs from 0215 R36).** Prereleases of the framework release unit MAY be published from the release branch, under these conditions only:
    - **Trigger.** A prerelease SHALL be started (spec 0310 R6) only by a maintainer pushing, by hand, a tag of the form `crewrig-v<X.Y.Z>-next.<N>`; the workflow that publishes it SHALL trigger on `push` of tags matching `crewrig-v*-next.*` and on nothing else — no branch push, no schedule, no manual dispatch. For a tag push, GitHub runs the workflow file present in the tagged commit. The file lives on the release branch, every branch cut from it carries it, and it MAY reach `main` with an integration (R29): its guards below suffice to keep it from publishing anything from `main` or from an integrated commit, and nothing needs to be kept off `main` for it. The guards bind only the copy of the file in the tagged commit, so a tag pushed on an unreviewed feature-branch commit would run that commit's copy, edited or not. The guards are therefore workflow-level checks, not the control that confines publication: that confinement is specified and verified by WP2 under R31, and a maintainer SHALL push a prerelease tag only on a commit of `origin/release/1822-distribution` that is not yet on `main`. No prerelease tag SHALL be pushed before the verification record of R31 exists on #1822.
    - **Guards.** Before creating any release or uploading any asset, the job SHALL fail and publish nothing unless all three guards hold: (1, form) the tag matches the exact form `crewrig-v<X.Y.Z>-next.<N>`, with `X.Y.Z` a SemVer core version and `<N>` a positive integer with no leading zero; (2, release branch) the tagged commit is an ancestor of, or equal to, `origin/release/1822-distribution`; and (3, not on `main`) the tagged commit is NOT an ancestor of, nor equal to, `origin/main`. Guard 3 refuses a tag on any commit that an integration (R29) has carried to `main`, so a prerelease is tagged on the release branch BEFORE the integration it precedes, and the guards need no change for integrations. A prerelease after an integration needs a release-branch commit that is not on `main`; the sync of R20 that brings the integration's merge commit onto the branch provides one. After the last integration, every release-branch commit is on `main`, so guard 3 refuses every prerelease from then on whether or not the branch still exists. When either ref cannot be resolved, the guard depending on it SHALL fail, never pass.
    - **Release.** The GitHub Release SHALL be marked *prerelease* and never *latest*, SHALL carry the same asset shape and digest as a stable release (R8, R9), and SHALL NOT be replaced once published. Prereleases of the first stable version are `crewrig-v1.0.0-next.<N>`, `<N>` starting at 1 and strictly increasing. A tag whose guards failed publishes nothing; the next attempt uses the next number, `next.<N+1>`, so `<N>` may have gaps.
    - **Purpose and limits.** Prereleases exist for the human acceptance test of R28 and as the checkpoint before each integration of R29; no prerelease SHALL be published from a commit that is not on the release branch, and no stable tag SHALL be produced by this workflow.
    - **Fate of the workflow.** The prerelease workflow file is not removed for an integration: it stays on the release branch and reaches `main` with the integrations. A tag pushed on any commit an integration has carried to `main` is refused by guard 3, so the file on `main` publishes nothing.

27. **R27 (end-to-end tests without real releases).** Automated tests of the launcher SHALL NOT download from GitHub Releases or from any network host. They SHALL serve a locally built archive from a local HTTP server through the per-invocation base URL override of R6, and SHALL cover at least: first run (download, verify, cache, run), a digest mismatch (refusal, nothing cached or executed), a cached run with the base URL unreachable, an unreachable base URL with an empty cache, and a malformed pin file. They SHALL run on pull requests to `main` and to `release/**`, on Linux and on `windows-latest`.

28. **R28 (human acceptance condition).** Before the pull request of the last integration (R29) is opened, at least one person unfamiliar with CrewRig — who has not contributed to `crewrig/crewrig` and has not operated a CrewRig fork — SHALL complete the first shared-skill loop from a prerelease published by the workflow of R26, as R31 defines it, pinned by its digest, with no help beyond the documentation that prerelease and its template ship, and SHALL play both of its roles; one such person MAY play both in sequence. As organization author: run `crewrig init` from the template, author a skill, and push it. As colleague: clone that repository, run `node crewrig setup`, and use the skill in at least one supported CLI. A run in which either role is played by someone familiar with CrewRig does not satisfy this requirement. The recorder SHALL check, before the run starts, that the prerelease was published by that workflow, in the way WP2's spec defines under R31. The run SHALL be recorded as a comment on epic #1822 naming the prerelease tag, the role each participant played (never their identity), the elapsed time to first shared skill (the epic's success measure), and every blocker met. A run that a blocker stops does not satisfy this requirement: the fix lands on the release branch, a new prerelease is published, and the loop is run again. The run SHALL be made on a prerelease that meets parity: a prerelease whose tagged commit holds a parity matrix with no `open` tier-1.0 row (R33). The condition applies to the last integration only; an earlier integration does not wait for it. A run recorded on a prerelease that does not meet parity does not satisfy this requirement, and the loop is run again on a prerelease that does; the parity matrix, not the participant, is what shows parity, so the participant's loop and its recording are otherwise unchanged. When no prerelease meets parity, no run is attempted for R29 and the maintainer covers or excludes the tier-1.0 rows first. **Record of the last integration (owner decision, 2026-12-18, #2407).** The run that the last integration (#2402) relied on was made on `crewrig-v1.0.0-next.8` by the maintainer's coding agent, on the maintainer's decision, and not by a person unfamiliar with CrewRig; it completed both roles with no blocker ([record](https://github.com/crewrig/crewrig/issues/1822#issuecomment-7835071711)). The owner accepted that run in place of the run this requirement describes; review seat `review/1822` raised the deviation on #2402 (`i1-F1`), and it is recorded here.

29. **R29 (successive integrations and sunset).** The work of WP2, WP3, WP4 and the parity work packages of R32 reaches `main` only through integrations (owner decision, 2026-12-11, in place of a single final merge). An integration is one pull request that merges the whole of `release/1822-distribution` into `main`: never a part of the branch, never a cherry-pick, and no per-work-package pull request toward `main`. Integrations are successive: each follows a prerelease `crewrig-v1.0.0-next.<N>` (R26), and the last one, which the maintainer names as such in its description, opens `1.0.0`. An integration is the downstream pull request that `docs/post-merge-flow.md` (an "intermediate integration branch that must eventually reach `main`") requires after each merge into the release branch; for those merges, step 3 of that flow is satisfied by this standing statement. An integration pull request SHALL be opened only when: (a) the order is fixed: first `main` is merged into the release branch (the sync of R20), THEN a prerelease `crewrig-v1.0.0-next.<N>` is tagged on the resulting head, THEN the integration is opened; the tagged commit SHALL be an ancestor of, or equal to, the head the integration merges, and the tag is pushed BEFORE the integration so that guard 3 of R26 holds unchanged; (b) every spec and delta-spec whose implementation pull request has merged on the release branch records `status: implemented` on the release branch head, a spec whose implementation has not merged MAY travel as `approved`; (c) the branch is 0 commits behind `main` (the sync of (a) has landed, and no commit of `main` has come since; if one has, sync again, tag a new prerelease on the new head, then integrate); (d) every check is green, the `windows-latest` jobs included; (e) the check of R39 has run on the integration pull request and reports no open finding. The last integration SHALL meet two further conditions: the parity matrix of R33 has no `open` tier-1.0 row, that is, every tier-1.0 capability row of epic #1822's parity inventory (issue #2232) is either covered in the distribution model or listed as an excluded fork-specific row with its reason (R34), and every spec of a package that covers a tier-1.0 row records `status: implemented`; and R28 is satisfied and recorded, on a prerelease that meets parity. Tier-1.1 rows MAY remain `open` at the last integration (R33). Each integration SHALL be merged with the merge-commit method — never squash, never rebase — so that the commits prereleases are tagged on and the syncs of R20 reconciled on the branch stay reachable from `main` (allowed: `allow_merge_commit: true`, and `main-protected`, ruleset 16466901, carries no merge-method restriction, verified 2026-11-10); this method is fixed here and is not left to a choice at merge time. The user's formal permission SHALL be asked immediately before each integration merge. When a condition does not hold, an `open` tier-1.0 row included for the last integration, the pull request SHALL NOT be opened, or SHALL NOT be merged, and the release branch stays. An integration is not a release: it creates no stable tag (the prerelease and stable workflow files MAY arrive on `main` with it, spec 0310 R6 and R7, and the stable one is run only after the last integration), its release notes say that the distribution code is inert (R39), and the first stable `crewrig-v1.0.0` release is made from `main` after the last integration (R25). Between integrations the release branch lives on: its commits that `main` lacks are the content of the next integration. After the last integration, the release branch is frozen: no pull request SHALL target it and nothing SHALL be pushed to it; worktrees and base refs revert to `main`; work still open, the tier-1.1 rows included, continues on `main` under the ordinary process; reservation refs are kept (R22); prerelease tags and releases are kept; the shared ruleset of R17 is left in place; and the controls that WP2 puts in place under R31 are kept, since they protect the stable `crewrig-v*` tags and releases permanently and outlive this regime. The branch is not expected to be deleted: `release-protected` carries a `deletion` rule and grants no bypass to the owner account (`gh api repos/crewrig/crewrig/rulesets/24240579` → `current_user_can_bypass: never`, verified 2026-11-10). Deleting it is an optional act of a repository administrator, who alone can bypass or change that ruleset, and no requirement of this spec depends on it.

30. **R30 (reading of `main` during the regime).** While the release branch lives, a reference to `main` in the process rules that R16 to R29 name (stage ordering, lifecycle status triggers, the up-to-date precondition, worktree and review base, the linters' comparison base) SHALL read as the branch the pull request targets. A reference to `main` as what adopters see SHALL keep its meaning: until the last integration of R29 and the release of `crewrig-v1.0.0`, adopting from `main` remains the fork model of `docs/adoption-guide.md`, and no document on `main` — the WP0 README (#1823) included — SHALL present the launcher, the pin file or `crewrig init` as available.

31. **R31 (release integrity, specified by WP2).** The spec of WP2 of epic #1822 SHALL specify, and SHALL verify against the live repository, how the framework releases of R9 and R26 stay intact. It SHALL cover at least these topics:
    - prerelease provenance: a prerelease comes only from a reviewed commit of the release branch, never from `main`, and no actor holding less than the `Maintain` repository role can obtain one;
    - confinement of the stable-release credential to `main`;
    - who may create `crewrig-v*` tags, stable and prerelease, including tag squatting and a stable tag created by mistake;
    - immutability of tags and releases, and when a repository administrator may delete a tag and reuse its name;
    - release authenticity, and how an organization author picks the pin of R4 from an authentic release.

    WP2's spec SHALL record that verification as a comment on #1822. No prerelease tag SHALL be pushed, and no stable release (R25) SHALL run, before that record exists; when it is missing, the maintainer or agent SHALL stop and report to a repository administrator. Changing the repository settings this requires (rulesets, deployment environments, GitHub Apps) is an act of a repository administrator, never of a `spec-author`, `developer` or reviewer agent: the owner account holds `maintain`, not `admin` (`gh api repos/crewrig/crewrig --jq .permissions` → `admin: false, maintain: true`, verified 2026-11-10).

32. **R32 (parity work packages join the release-branch regime).** The following work packages are parity work packages. Each one, with its spec-PRs, delta-spec PRs, implementation PRs and sub-tickets, SHALL land on `release/1822-distribution` under R16 and on no other branch, until the last integration of R29; the exception for tier-1.1-only packages follows in this requirement. Wherever R17 to R24, R26 and R30 name WP2, WP3 or WP4, they SHALL read as naming these packages too, and R21's work-package table SHALL carry a row for each, distinguishing *merged on the release branch* from *on `main`* from the moment its sub-ticket exists. Each package's sub-ticket SHALL be closed by hand after its merge, as R21 requires. A package whose scope is already held by an open ticket keeps that ticket; the others get a sub-ticket of epic #1822, opened by the owner or the orchestrating session, and an epic WP number assigned in the epic table in order of opening (the numbers 9 and 10 are fixed by the epic). The epic #1822 body SHALL show WP9 and WP10 on the release branch, not on `main` after R29, and a row for each other package. The scope of each package is a floor: a gap found later that the parity matrix of R33 lists as `open` belongs to the package whose scope it falls in, or to a new package added by a further amendment of this spec. The tier of a row (R33) decides when its package must land: a package whose open rows are all tier 1.1 (P-hooks, P-authoring and the tier-1.1 rows of WP9 and WP10) MAY land after the last integration, on `main`, and is not a condition of R29.

    - **WP9 (#2155), CI scaffold.** `crewrig init` scaffolds a forge-matched pipeline for GitHub and GitLab; the refusal of GitLab scp-style origins by `init` (spec 0314 R14) is lifted. Amends spec 0314 by delta (R14, R15).
    - **WP10 (#2156), extensions.** Core, library and organization extensions can be built, installed and, for organization extensions, authored and tested from an organization repository, through the launcher. Reads spec 0311 (`extensions/org/` outside the upstream workspace set) as its starting point. A new sub-spec; amends spec 0314 (scaffold) and spec 0315 (commands) by delta where it changes them.
    - **P-hooks (#2116), organization hooks.** The organization hook format, its validation by `build` and its wiring by `setup` for each supported CLI, replacing the reserved and unread `artifacts/community/hooks/` of spec 0315 R5 to R8. A new sub-spec, 0324; amends spec 0315 in place (ADR-0029).
    - **P-overlays, organization overlays and tiers.** Every organization overlay and tier that fork mode honors is read, compiled and installed from the organization directory: `AGENTS.org.md`, `mcp-servers.org.json`, `model-mappings/*.org.yml`, `model-prices.org.json`, `artifacts/community/` (with its `commands`, `policies`, `mcp-servers` and `themes`, which are never installed today) and `extensions/org/`. Amends spec 0315 by delta.
    - **P-artifacts, catalogs, self-contained components and mode-B verification.** The teams, expertise and level catalogs that `init` copies once receive upstream updates in a way the sub-spec defines. The archive SHALL ship `init-expertise` alongside the other `init-*` skills. Every component the archive ships (the `library` tier, the `init-*` skills of the manifest, the core rules and the system-context) SHALL be self-contained: it points to no path absent from the archive. The package also verifies in mode B the surfaces the archive already ships (R36). It no longer ships CrewRig's own role and lifecycle skills or agents (R34). Amends spec 0310 (archive content, `scripts/lib/framework-release/manifest.txt`) and spec 0315 by delta.
    - **P-commands, runtime commands.** The launcher commands for MemPalace operations (`doctor`, `switch-http`, `rotate-token`, `status`, `repair`, `stop`, `uninstall-daemon`), Playwright MCP, history import, transcript pruning, usage reporting and `doctor-shell`; `CREWRIG_TLS_CA` honored where `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` was required when this requirement was written (spec 0315 R15, since reversed by its R53); and the instructions shipped in the archive that name `task mempalace:*` or `node scripts/usage-task.ts`, which an organization repository does not have, made correct. A new sub-spec; amends spec 0315 by delta (the command list and environment handling).
    - **P-authoring, organization-author tooling.** Quality lint, description-length, version and metadata guards and skill evals for organization artifacts; the community-to-organization promotion flow; the pricing command that gives `model-prices.org.json` an effect; the organization-author format reference and the authoring skill, which the sub-spec designs under R38 (name, triggers, reference split, scaffold and the generation of the reference). A new sub-spec; amends spec 0315 by delta.

    Every new sub-spec SHALL secure its id with `scripts/reserve-spec-id.ts --issue <N>` and every delta-spec of an existing spec SHALL reuse its parent's id (R22). When a sub-spec decides that a row of its scope stays out of 1.0.0, it SHALL NOT drop the row: the exclusion is a change of the bar and is made only by an amendment of this spec (R33).

33. **R33 (parity matrix: the committed acceptance artifact).** A parity matrix SHALL be committed on the release branch at `docs/distribution-parity-matrix.md`, in a pull request of its own that merges before the first parity implementation pull request. It is repository documentation, not one of the four public surfaces of R12, and carries no SemVer promise. It SHALL be one Markdown table with one row per capability and exactly these columns: `id` (stable, unique), `capability`, `tier`, `mode A source` (where fork mode provides it: a path, a `task` target or a script), `mode B surface` (the launcher command, file or spec requirement that provides it in the distribution model, or `none`), `status` and `evidence`. `status` SHALL be exactly one of `open`, `covered` and `excluded`. `tier` SHALL be exactly one of `1.0`, `1.1` and `n/a`, by this criterion: a capability is tier `1.0` when a colleague of an organization repository needs it to install, update and work with the framework, and tier `1.1` when it is tooling for the authors of the organization (authoring, extending, scaffolding and promoting its content); `n/a` is the tier of an `excluded` row, which is never delivered in mode B, and no other row carries it. A row without a tier, or added later without one, SHALL be treated as tier `1.0`. Moving a row from tier `1.0` to tier `1.1`, or from `n/a` to a delivered tier, is a change of the bar and is made only by an amendment of this spec. A `covered` row SHALL name as evidence the requirement of the implemented spec or delta-spec that defines the behavior, the merged pull request, and the check that shows it (a test or a command a reader can run against the release-branch head). An `excluded` row SHALL name its reason and SHALL be one of the rows of R34. The matrix SHALL be seeded with every capability of the inventory of issue #2232, colleague-facing and organization-author, and with each excluded row of R34. A row SHALL be seeded `covered` only when its three evidence items (the requirement, the merged pull request and the runnable check) all resolve at seeding time, and SHALL otherwise be seeded `open`. A row SHALL NOT be deleted; a row found missing SHALL be added as `open`. The implementation pull request that covers a row SHALL flip it to `covered` in the same pull request. The matrix is complete for 1.0.0 when no tier-1.0 row is `open`, every `covered` row's evidence resolves on the release-branch head, and every `excluded` row appears in R34; a tier-1.1 row MAY stay `open` at 1.0.0, and its package is done after 1.0.0 (organization hooks, WP11 (#2116), before adopters move off the fork). A matrix whose evidence cannot be resolved is not complete; a row whose evidence is missing SHALL be treated as `open`.

34. **R34 (parity bar, owner decisions and excluded rows).** The parity bar has two tiers (R33): `crewrig-v1.0.0` and the last integration of R29 are blocked by every `open` tier-1.0 row, the colleague-facing gaps, and by none of the tier-1.1 rows, which are organization-author tooling and MAY stay `open` at 1.0.0. Organization hooks (WP11, #2116) are tier 1.1, to be done after 1.0.0 and before adopters move off the fork, as are the remaining rows of WP15 (#2237). Colleagues of an organization repository SHALL NOT receive CrewRig's own role and lifecycle skills and agents, which encode CrewRig's own development process. The excluded skills are exactly architect, developer, doc-writer, github-actions, gitlab-ci, idea, pr-logbook, pr-reviewer, security, spec-author and tester. The excluded agents are exactly architect, developer, pr-logbook, pr-reviewer, security and tester. A core skill or agent added later is excluded too, unless an amendment of this spec ships it, so the set stays closed; this spec ships one such skill, the authoring skill of R38. Colleagues SHALL keep receiving everything the archive ships today, the `library` tier and the `init-*` skills of `scripts/lib/framework-release/manifest.txt`, and the archive SHALL NOT drop any of them; `init-expertise` is a configuration skill, not one of CrewRig's role and lifecycle skills, and SHALL be shipped alongside them. Colleagues SHALL also receive the authoring skill, installed at user scope by `setup` like the `init-*` skills, and the organization-author format reference, which the archive ships and `init` does not copy (R38). Only the following rows are fork-specific by nature and are `excluded` from parity, each for the reason given; the list is closed, and a row is added to it only by an amendment of this spec:

    1. Upstream sync (`sync-from-upstream` and adopt-on-edit): replaced by the pin and `update`.
    2. Link mode: it would write into the read-only version cache (spec 0315 R2, R12).
    3. `npm install` of the framework's dependencies: the dependencies are vendored in the archive.
    4. The Copilot workspace settings file of the CrewRig checkout: specific to that checkout (spec 0315 R6).
    5. The `specs/org` and `docs/org` sync carve-outs: they exist only for the sync of row 1.
    6. The CrewRig repository's own development tooling: the spec linter, spec-id reservation, ticket-pickup, the end-to-end tests, the cli-matrix, the pre-push hook and release publishing.
    7. Committed build outputs: an organization repository ignores `dist/` and `build` regenerates it.
    8. CrewRig's role and lifecycle skills and agents: they encode CrewRig's own development process and depend on CrewRig's repository files (`AGENTS.md`, `docs/`, `specs/`), which an organization repository does not hold. The row `core-skills-agents` of the matrix reads `excluded` under this item; the row `init-expertise-skill` stays `open`, owned by WP13.

35. **R35 (design constraints on the sub-specs).** Every sub-spec and delta of R32 SHALL satisfy these constraints, and a spec-PR that does not SHALL be returned with a `spec`-class finding. (a) The organization-root resolution of `scripts/lib/setup/org-roots.ts` SHALL own every organization overlay: the closed list `ORGANIZATION_OWNED` and the functions `sourceRoot` and `overlayTiersOf` today limit what `setup` reads from the organization directory, and `compileOrganization` compiles only the `org` tier; the fix SHALL be one rule that covers every overlay of P-overlays, not one patch per file. (b) New launcher commands SHALL be grouped into a few command families (`extension`, `mempalace`, `history`, `usage` and the like) and not one command per `task` target; the launcher forwards any command to the framework entry (spec 0314 R5), so no change of the launcher is needed, but the entry point's own command dispatch (`dispatch` and `isOrgCommand` in `scripts/crewrig-cli.ts`) refuses any command outside its accepted list, so that list grows only through a sub-spec. (c) The launcher stays the only public command surface; `task` and its `Taskfile.yml` targets stay optional and internal (ADR-0022, owner decision of 2026-12-03 on #2156). (d) Each new command, pin member or configuration key is a public surface under R12, and the implementation pull request that adds it SHALL update the matching rows of ADR-0022's *Public surfaces* table in place, with one dated change-log line, as WP3 and WP4 do. (e) A behavior that a parity row relies on SHALL have a defined result when its input is absent (an organization with no overlay file, no extension, no hook), and SHALL name the permitted route, not only the refusal.

36. **R36 (owners of the setup-time rows of the matrix).** The eight setup-time rows that have no check in mode B (the launcher, the pinned archive and an organization directory) SHALL each have an owner inside an R32 scope, and the scopes of R32 SHALL read as follows for them. (a) The package of P-artifacts SHALL also own the mode-B verification of the surfaces the archive already ships, that is, the rows `core-rules`, `library-skills`, `core-hooks`, `mcp-core`, `mempalace-install`, `validation-backend` and `statusline`: for each, a check run against an organization directory that shows it installed or wired by `setup`; where the check fails, the same package fixes the gap. (b) WP9 SHALL own the row `feedback-routing`, next to the GitLab feedback row: the check that the harness curator routes friction to the `feedback_repo` that `init` records. (c) A row whose capability the archive does not ship yet keeps the package that R32 already names for it. (d) A row with no mode-B check yet SHALL stay `open` and name its owner in `evidence`; it SHALL NOT be seeded or flipped `covered` without a check. The matrix SHALL carry the moved owners in the pull request that implements this requirement.

37. **R37 (what an organization can do without the role and lifecycle skills).** An organization that wants a role or lifecycle skill or agent of its own SHALL be able to author it in its organization tier and have `build` and `setup` install it (spec 0315 R5, R6); the framework archive supplies none of CrewRig's own role and lifecycle skills or agents, and a colleague's setup SHALL NOT fail or warn because they are absent.

38. **R38 (the format reference and the authoring skill: constraints).** (a) The archive SHALL ship an organization-author format reference, generated from the same source as `artifacts/FORMAT.md`; it SHALL cover what `build` validates for `artifacts/org/` and SHALL NOT carry the CrewRig-repository sections named in the Intent. It SHALL be versioned with the pin: after a pin bump it describes the format of the pinned version. `init` SHALL NOT copy it into the organization repository, so the pinned archive is its only copy and cannot go stale in the repository. (b) The archive SHALL ship exactly one authoring skill, with one reference per component type that `build` accepts for the organization tier (whether `command` is among them is left to the WP15 sub-spec, which reads spec 0315 R5 and R6); a type that a later work package adds (P-overlays, P-hooks) adds a reference to that skill and no second skill. Its scaffold SHALL place the component under `artifacts/org/`, and its last step SHALL run `node crewrig build` and report the result: a component that `build` rejects SHALL be reported with the build's own message and SHALL NOT be presented as done. (c) `setup` SHALL install the skill at user scope, as it does the `init-*` skills, for every colleague of the organization directory. (d) The format reference and the skill (its `SKILL.md` and its per-type references) SHALL be self-contained under one rule over three classes of path. A path of the organization directory (`artifacts/org/...`, `crewrig.pin.json`, `crewrig.config.toml`, `config/...`, the build output `dist/`) is allowed, since the author writes to it. A CrewRig repository path (`docs/`, `specs/`, `AGENTS.md`, ADRs, `artifacts/core/...`, `artifacts/community/...`, `scripts/...`) is not allowed anywhere in the text, in a kept section or elsewhere. A path internal to the archive is allowed only when it exists in the pinned archive. (e) When `artifacts/org/` does not exist yet in the directory, the skill SHALL create the path it needs and go on, and SHALL NOT stop on its absence. When the format reference cannot be found in the pinned archive, the skill SHALL say so and name the pin to check, and SHALL NOT write the component from memory. (f) The implementation of WP15 SHALL carry an automated check that the fields and their types that the reference documents match what `build` validates for `artifacts/org/`, and that check SHALL fail CI on divergence. (g) The per-type references of the skill SHALL be derived from the format reference or point into it: the field rules have one source, and the skill SHALL NOT carry a second hand-written copy of them. (h) An organization author SHALL be able to read the format reference without an assistant, by a route the WP15 sub-spec chooses (a launcher command, a printed path or a rendered copy in `dist/`), with no copy committed by `init`; when the route finds no reference for the pin, it SHALL say so and name the pin.

39. **R39 (distribution code is inert for a fork-mode adopter).** Before each integration of R29 merges, and again after it lands, an automated check SHALL verify that nothing new executes for an organization that adopts in fork mode: with no stable framework release pinned, the integration SHALL NOT add or change anything that such an adopter runs through the commands, hooks and setup steps of `docs/adoption-guide.md`, or through a workflow that triggers on `main` or on a pull request to `main`; the prerelease workflow of R26 meets this by its tag-push trigger and its guards. "Executes" also covers the fork-mode sync: the check SHALL verify that running `sync-from-upstream` (`scripts/sync-from-upstream.ts`) against the integrated `main` brings into a fork no file that runs, among the files that sync copies per `.crewrig/core-paths.txt` (an added or changed script, hook, workflow, setup step or command that the fork would execute). The check SHALL run on the integration pull request, against the result of merging it into `main`, before the merge, and a finding SHALL block that merge (R29 (e)); it SHALL run again on `main` once the integration has landed. The check SHALL report its result on epic #1822: a pass names the integration it checked, and a finding names each new executable path. While a finding is open, the integration pull request SHALL NOT be merged and no further integration SHALL be opened, until it is fixed on the release branch or the owner accepts it in a comment on #1822. An integration that adds nothing executable passes with no further action. The release notes of each integration (the description of its pull request, and the notes of any release published from it) SHALL state that the distribution code it brings is inert, active only for an organization repository that pins a stable framework version (R4). The mechanism of the check is left to the plan. The report of the check on #1822, a pass and a finding alike, SHALL carry a section "CI cost" that gives, for each tier that `task ci:ci-budget` checks (today draft, ready and queue; spec 0147 R43, `scripts/lib/ci-budget/tiers.ts`), the critical path in seconds and the runner-minutes (a) before the integration, (b) after it and (c) the delta, with the budget of the tier and a mark when the "after" figure exceeds it. "Before" is the first parent of the integration (the base of the check: `HEAD^1` before the merge, which is `main`, and the same first parent after the landing); "after" is the checked head. The figures SHALL be taken from the `--json` output of `scripts/ci-budget-check.ts` (the program behind `task ci:ci-budget`), run with its base set to that first parent through the `BASE_REF` environment variable it honours; the check SHALL NOT compute a critical path or a runner-minute figure itself, so that a later change of the model (spec 0147 R43, issue #2444) reaches the report without a change of the check. The section is informative: it SHALL NOT change the verdict of the check (a pass stays a pass, a finding stays a finding, and the exit code is unchanged). When the figures cannot be obtained (the program fails, prints no JSON, or reports its base as not available), the section SHALL read `not available (<reason>)` instead of being omitted, and the verdict is unchanged. A tier over its budget is shown as such; blocking an over-budget pull request stays the job of the `ci-budget` check that runs on the integration pull request like on any other (ADR-0030 decision 12).

## Scenarios

**Scenario:** First run downloads, verifies, caches and runs the pinned version

Given an organization config repository whose pin file names version `X.Y.Z` with the digest of `crewrig-X.Y.Z.tgz`, no mirror configured, and an empty `~/.crewrig/versions/`
When a colleague runs `node crewrig setup` on Windows
Then the launcher downloads `https://github.com/crewrig/crewrig/releases/download/crewrig-vX.Y.Z/crewrig-X.Y.Z.tgz`, finds its digest equal to the pin, extracts it into `~/.crewrig/versions/X.Y.Z/` with the digest recorded, and runs `setup` from there; nothing else under `~/.crewrig/` changes.

**Scenario:** A cached version runs offline

Given `~/.crewrig/versions/X.Y.Z/` is complete and records the pinned digest
When the colleague runs `node crewrig build` with no network access
Then the command runs from the cache and no download is attempted.

**Scenario:** A digest mismatch is refused

Given a pin file naming `X.Y.Z` with digest `D1`, and a base URL serving an archive whose digest is `D2`
When any command is run
Then the launcher prints `D1`, `D2` and the URL, deletes the download, exits non-zero, caches nothing and executes nothing, and no flag, variable or configuration key makes it proceed.

**Scenario:** A corporate mirror takes the same path

Given the organization repository configures the base URL of an Artifactory generic remote that proxies `github.com`
When a colleague behind a proxy that blocks `github.com` runs `node crewrig setup`
Then the archive is fetched from `<mirror>/crewrig-vX.Y.Z/crewrig-X.Y.Z.tgz` with no path rewrite, and is verified against the pin exactly as from the default base.

**Scenario:** The runtime floor is not met

Given a machine with Node.js 22
When the user runs `node crewrig setup`
Then one sentence names Node.js 24 as the floor and 22 as the version found, the exit code is non-zero, and nothing is downloaded.

**Scenario:** The organization repository declares an ES module package

Given the organization config repository has a `package.json` declaring `"type": "module"`
When the user runs `node crewrig setup`
Then the launcher behaves exactly as in a repository with no `package.json`.

**Scenario:** A work package lands on the release branch and its sub-ticket is closed by hand

Given the release branch exists under the active `release-protected` ruleset, the ADR has merged on `main` and been synced, and the WP2 spec-PR has merged on the release branch with `status: approved`
When the WP2 implementation PR, cut from `origin/release/1822-distribution`, is approved, found 0 commits behind that branch with every check green on the approved head, and merged there with the user's permission
Then the agent closes the WP2 sub-ticket by hand with a comment naming the pull request, the epic table shows WP2 as merged on the release branch and not on `main`, and no per-work-package pull request toward `main` is opened for WP2: it reaches `main` with the next integration.

**Scenario:** A work-package pull request is opened against `main` by mistake

Given the release branch exists and a WP3 pull request has `main` as its base
When a reviewer audits it
Then the reviewer raises a finding naming R16 and R18, the pull request is retargeted to `release/1822-distribution`, and it is not merged on `main`.

**Scenario:** A precondition of the regime is missing

Given this spec has merged and the release branch exists, but the ADR of R15 has not merged on `main`
When an agent picks up WP2
Then it opens no pull request against the release branch, reports the missing precondition to the owner, and does not fall back to `main`.

**Scenario:** A sync with nothing to carry

Given `main` has no commit that the release branch lacks
When the weekly sync date arrives
Then no sync pull request is opened and the no-op is recorded on the epic.

**Scenario:** A prerelease tag is pushed on the release branch

Given WP2 has merged on the release branch, whose tree carries the prerelease workflow, whose head is not on `main`, and WP2's verification record of R31 exists on #1822
When a maintainer pushes the tag `crewrig-v1.0.0-next.1` on the head of `release/1822-distribution`
Then the workflow of the tagged commit runs, all three guards pass, and a GitHub Release `crewrig-v1.0.0-next.1` is created, marked prerelease and not latest, carrying `crewrig-1.0.0-next.1.tgz` and its digest; no stable `crewrig-v1.0.0` tag exists.

**Scenario:** A prerelease tag on a commit outside the release branch is refused

Given a commit that carries the prerelease workflow but is not an ancestor of `origin/release/1822-distribution` (a feature branch not yet merged)
When a maintainer pushes `crewrig-v1.0.0-next.2` on it
Then the job fails before creating any release or uploading any asset, and nothing is published.

**Scenario:** A malformed prerelease tag is refused

Given the release branch carries the prerelease workflow
When a maintainer pushes `crewrig-v1.0.0-next.01` or `crewrig-v1.0-next.1` on its head
Then the job fails and publishes nothing.

**Scenario:** A prerelease tag on an integrated commit is refused

Given an integration has landed on `main` with a merge commit, and `release/1822-distribution` lives on
When a maintainer pushes `crewrig-v1.0.0-next.9` on a commit of the release branch that the integration carried to `main`
Then guard 3 finds the tagged commit an ancestor of `origin/main`, fails, and nothing is published.

**Scenario:** No prerelease before WP2's verification record

Given WP2 has merged on the release branch, but no comment on #1822 records WP2's verification of R31
When a maintainer is about to push `crewrig-v1.0.0-next.1`
Then no tag is pushed, and the missing record is reported to an administrator.

**Scenario:** End-to-end tests never touch a real release

Given a pull request of WP3 to the release branch
When CI runs the launcher's end-to-end tests on Linux and on `windows-latest`
Then each test serves a locally built archive through the base URL override, no request leaves the runner, and the mismatch, offline-cache, unreachable-base and malformed-pin cases each pass.

**Scenario:** The last integration is attempted before the acceptance run

Given WP2 to WP4 have merged on the release branch and the maintainer names the integration as the last one, but no recorded run of R28 has completed the shared-skill loop
When an agent proposes to merge the release branch into `main`
Then the pull request is not opened, or is not merged, and the release branch stays.

**Scenario:** The last integration

Given every tier-1.0 row of the parity matrix is `covered` or `excluded` (tier-1.1 rows may be `open`), every spec whose implementation has merged records `status: implemented` on the release branch, a person unfamiliar with CrewRig has played both roles of the shared-skill loop from a `crewrig-v1.0.0-next.N` that meets parity and the run is recorded on #1822, that prerelease is tagged on a commit reachable from the branch head, the last sync has landed and every check is green
When the user gives formal permission
Then exactly one pull request merges the whole release branch into `main` with a merge commit, the prerelease-tagged commits are reachable from `main`, the pull request closes neither epic #1822 nor any other issue, its release notes say that the distribution code is inert, the branch is frozen, the `release-protected` ruleset stays, and the first stable `crewrig-v1.0.0` release can be made from `main`.

**Scenario:** A parity work package lands on the release branch

Given R32 is in force and the sub-ticket of P-overlays exists
When the owner opens the spec-PR of P-overlays
Then it targets `release/1822-distribution`, its worktree is cut from `origin/release/1822-distribution` (R23), its sub-ticket is closed by hand after the merge, and no pull request toward `main` is opened for it.

**Scenario:** A parity pull request is opened against `main` by mistake

Given WP10 (#2156) is a parity work package under R32
When a pull request of WP10 is opened against `main`
Then it is retargeted to `release/1822-distribution` or closed, and nothing of it reaches `main` except through an integration of R29; the 2026-12-03 placement "on `main`, after R29" no longer applies.

**Scenario:** A capability is covered

Given row `mempalace-operations` of the matrix is `open` and the implementation pull request of P-commands has merged with the command family and its check
When that pull request flips the row
Then the row reads `covered` and names the requirement of the P-commands sub-spec, the merged pull request and a command run against the release-branch head.

**Scenario:** A capability is excluded without an amendment

Given a sub-spec author judges that history import stays out of 1.0.0
When the author sets the row to `excluded` in a pull request
Then the pull request is returned, since the excluded rows are the closed list of R34 and the exclusion is a change of the bar that only an amendment of this spec makes; the row stays `open` until then.

**Scenario:** A tier-1.0 row is open at the last integration

Given WP2 to WP4 and every package of a tier-1.0 row have merged and R28 was satisfied on a prerelease, but one tier-1.0 row of the matrix is `open`
When an agent proposes to open the pull request of the last integration
Then it is not opened, and the release branch stays.

**Scenario:** A tier-1.1 row stays open at 1.0.0

Given every tier-1.0 row is `covered` or `excluded`, row `org-hooks` (tier 1.1) is `open`, and R28 is recorded
When the maintainer proposes the last integration
Then the open tier-1.1 row does not block it, `crewrig-v1.0.0` can be made from `main` afterwards, and the work of `org-hooks` continues on `main` after 1.0.0.

**Scenario:** A run before parity does not count

Given a run of the shared-skill loop was recorded on a prerelease whose tagged commit holds a matrix with an `open` tier-1.0 row
When the maintainer checks R28 before the pull request of the last integration
Then R28 is not satisfied; the tier-1.0 rows are covered or excluded, a new prerelease `crewrig-v1.0.0-next.N` is tagged on a release-branch commit holding that matrix, and the loop is run and recorded on #1822 again.

**Scenario:** A matrix row names evidence that does not resolve

Given a `covered` row cites a requirement that is absent from the spec on the release-branch head
When the matrix is checked for completeness
Then the row is treated as `open` and the matrix is not complete.

**Scenario:** A fork-mode capability that is excluded

Given row `sync-from-upstream` is `excluded` with the reason "replaced by the pin and `update`", as row 1 of R34
When the matrix is checked for completeness
Then that row does not block the last integration, and no work package is opened for it.

**Scenario:** A role skill is absent from a colleague's setup

Given an organization directory pinned to a release built to this spec
When a colleague runs `node crewrig setup --cli claude`
Then no CrewRig role or lifecycle skill or agent (for instance `spec-author` or `developer`) is installed, `setup` exits without error or warning about their absence, and the colleague can still add a skill of their own through the organization tier (R37).

**Scenario:** The library and the init skills are still installed

Given the same organization directory
When the colleague runs `node crewrig setup --cli claude`
Then the `library` tier skills and agents and the `init-team`, `init-soul` and `init-personal-profile` skills are installed as before, `init-expertise` is installed too once the package of P-artifacts ships it, and nothing removes one of them from the archive.

**Scenario:** The excluded row does not block the last integration

Given row `core-skills-agents` is `excluded` with the reason of item 8 of R34, every other row is `covered` or `excluded`, and R28 is satisfied
When an agent checks the matrix before proposing the last integration of R29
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

**Scenario:** An author asks the assistant to create an agent

Given an organization directory pinned to a release built to this spec, set up by `node crewrig setup --cli claude`
When the author asks the assistant to create an agent for their organization
Then the authoring skill guides them through the agent's reference, writes the component under `artifacts/org/`, runs `node crewrig build`, and the build accepts it.

**Scenario:** The authored component is rejected by the build

Given the same directory and an author whose agent lacks a required universal field
When the skill runs `node crewrig build` at its last step
Then the skill reports the build's message, does not present the component as done, and helps correct it.

**Scenario:** The format reference follows the pin

Given an organization directory pinned to version V1 whose format reference lists a field set
When a maintainer bumps the pin to version V2, whose format differs, and runs `node crewrig setup`
Then the format reference the author reads is that of V2, with no step to refresh it by hand, since it ships in the archive and `init` never copied it.

**Scenario:** The reference names no CrewRig repository path

Given the format reference and the skill of a release
When a reviewer checks every path they name
Then each path is a path of the organization directory or exists in that release's framework archive, and none is a CrewRig repository path such as `docs/`, `scripts/` or `artifacts/core/skills/<name>/`, in a kept section as elsewhere; a path found otherwise returns the implementation pull request.

**Scenario:** The reference diverges from what `build` validates

Given a change to the validation of `artifacts/org/` that adds a required field, and a reference that does not list it
When CI runs the check of R38 (f)
Then the check fails and names the field, and the pull request cannot merge until the reference matches.

**Scenario:** An author reads the reference without an assistant

Given an organization directory pinned to a release built to this spec
When the author uses the route the sub-spec chose (R38 (h))
Then the format reference of the pinned version is shown, and `init` has committed no copy of it.

**Scenario:** A colleague has the skill after setup

Given an organization directory pinned to a release built to this spec, and a colleague who did not author any component
When the colleague runs `node crewrig setup --cli claude`
Then the authoring skill is installed at user scope, as are the `init-*` skills, and the colleague can ask the assistant to create a skill without an extra step.

**Scenario:** The organization directory has no `artifacts/org/` yet

Given an organization directory with no `artifacts/org/`
When the author asks the assistant to create a skill
Then the skill creates the path it needs, writes the skill, and runs `node crewrig build` (R38 (e)); the absence of the directory is not an error.

**Scenario:** An intermediate integration follows its prerelease

Given `main` advanced, the sync of R20 landed first and produced the release-branch head S, which is not on `main`, and tier-1.0 rows are still `open`
When a maintainer tags `crewrig-v1.0.0-next.3` on S (after the sync, never before), then opens a pull request merging the release branch into `main`, and the user gives formal permission
Then the guards of R26 pass, the pull request merges the whole branch with a merge commit and carries no closing keyword, its release notes say that the distribution code is inert, no stable tag is created, and the release branch lives on.

**Scenario:** An integration is proposed with no prerelease behind it

Given the release-branch head has no `crewrig-v1.0.0-next.<N>` tag on it or on an ancestor that `main` lacks
When an agent proposes an integration
Then the pull request is not opened, and the maintainer tags a prerelease on the branch first.

**Scenario:** An integration changes what a fork-mode adopter executes

Given an integration has merged and adds a workflow that triggers on a push to `main`, or a script that `sync-from-upstream` copies into a fork per `.crewrig/core-paths.txt` and that the fork would run
When the check of R39 runs on the integration pull request before it merges, including a `sync-from-upstream` run against the merge result
Then it fails and names the workflow or the file on #1822, the pull request is not merged, and no integration is opened or merged until the finding is fixed on the release branch or accepted by the owner; had the pull request been merged, the same check on `main` after the landing reports the finding and blocks the next integration.

**Scenario:** An integration adds nothing that executes

Given an integration whose changes add no command, hook, setup step or workflow that a fork-mode adopter runs, and a `sync-from-upstream` run against the merge result that copies no file that runs
When the check of R39 runs on the integration pull request, and again after the merge
Then it passes both times, names the integration it checked on #1822, and no further action is required.

**Scenario:** An integration raises the CI cost of the queue tier

Given an integration whose merge result raises the critical path and the runner-minutes of the queue tier, so that the "after" figure exceeds the queue budget
When the check of R39 reports on #1822, whether it passes or finds
Then the comment carries a "CI cost" section giving, for the draft, ready and queue tiers, the critical path in seconds and the runner-minutes before the integration, after it and as a delta, with the queue tier marked as over its budget, the figures come from the `--json` output of `scripts/ci-budget-check.ts` run with `BASE_REF` set to the first parent, and the verdict is the one the executable-path check alone would have given.

**Scenario:** The CI cost figures cannot be obtained

Given `scripts/ci-budget-check.ts` fails, prints no JSON, or reports its base as not available
When the check of R39 reports on #1822
Then the "CI cost" section reads `not available (<reason>)` and is not omitted, and the verdict and the exit code are the same as without the section.

## Out of scope

- The release-integrity design (tag creation, immutability, credentials, authenticity and their mechanism): moved to WP2 of epic #1822 by owner decision on 2026-11-10, after the SPECS review reached its iteration guardrail ([#1839 logbook](https://github.com/crewrig/crewrig/issues/1839#issuecomment-6777205179)); R31 lists the topics WP2's spec must cover.
- Implementing the framework release unit, the launcher, `crewrig init`, `setup`, `build` and `update`: WP2 to WP4, each under its own spec.
- The exact path and syntax of the pin file, the names of the mirror configuration key and environment variable, and the v1 command list: fixed by the specs of WP3 and WP4 within the surfaces of R12.
- Publishing on npm and reserving the `@crewrig` npm scope (optional, later; R11 only constrains the content if it happens).
- Signature verification (Sigstore/cosign) and the standalone binary (B2, WP8). Adding a signature later is expected to be an additive change to the pin file.
- Authenticated mirrors (credentials for an Artifactory or Nexus remote); v1 assumes the base URL is readable without credentials.
- Restricting the base URL's scheme or host: integrity rests on the pinned digest of R7 whatever the transport.
- Pruning or garbage-collecting `~/.crewrig/versions/`.
- A mechanical check that fails a pull request changing a public surface without the matching SemVer bump.
- A Renovate configuration that bumps the pin file; a candidate for WP3.
- Migrating existing forks (WP5), deprecating fork-as-default (WP6), `crewrig contribute` (WP7), and the one-command setup for non-technical users (WP8).
- The epic's "open question for WP1" on whether the friction curator runs per user or against a shared organization palace: it is not in the scope of issue #1839 and stays on the epic.
- The design of every command, file, hook format and scaffold content named in R32: each package's sub-spec or amendment of spec 0310, 0314 or 0315 owns it (R35).
- A tool that checks the matrix mechanically, and a change to the spec linter for it; the matrix is checked by the reviewers and by the maintainer before the last integration of R29.
- The choice of a package manager or CI vendor for the scaffolded pipeline of WP9.
- A way to ship CrewRig's development process to an organization (a trimmed, self-contained variant of the role skills): a later amendment of this spec, if the owner wants it.
- The design of the mode-B checks of R36: the sub-spec of the owning package.
- The name, triggers, reference split and scaffold of the authoring skill, and the way the format reference is generated: the sub-spec of WP15 (R35).
- The choice of the human route of R38 (h) and of the mechanism of the check of R38 (f): the sub-spec of WP15.
- Shipping the format reference by a copy that `init` writes, or an authoring skill for each type: both refused by the owner decisions recorded in R38.
- The interim pointer of the template README to `artifacts/FORMAT.md` at the pinned tag (#2242): a separate ticket.
- Authoring skills for P-overlays and P-hooks types: they add a reference to the same skill when those packages ship their formats. The reference for hooks is delivered by issue #2237, which creates the skill (spec 0324 R22).
- Spheres (#2060, ADR-0027): out of the scope of epic #1822, of the release-branch regime and of the parity matrix.
- The first stable framework release job and the tier-1.1 work after 1.0.0 (organization hooks, the remaining rows of WP15): they follow the last integration and run on `main` under the ordinary process.

## Open questions

None. The four questions of the first draft were answered by the owner on 2026-11-10 ([#1839 logbook](https://github.com/crewrig/crewrig/issues/1839#issuecomment-6776506553)) and are recorded in R9 and R25 (first stable version `1.0.0`), R26 (prerelease trigger by tag push and its guards), R28 (an unfamiliar person plays both roles) and R29 (merge-commit method for each integration). The friction-curator question stays out of scope (see *Out of scope*). The owner decisions of 2026-12-11 to 2026-12-13 (incremental integration, two tiers, the inertness check, R28 kept on the last integration, spheres out of scope) are recorded in R16, R20, R26, R29, R33, R34 and R39.
