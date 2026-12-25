---
id: "0310"
slug: framework-release-unit-and-integrity
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2062
version: 1.7.0
---

# Framework release unit and release integrity (WP2 of epic 1822)

## Intent

CrewRig maintainers can publish the framework as a release of its own: a prerelease for human acceptance, cut only from the reviewed release branch, and, once the last integration of the release branch into `main` has landed (0288 R29), a stable release cut from `main` alone. Each release carries one archive and its published SHA-256 digest, so that an organization author can write the pin from the release page and can check that the release is authentic. Nobody below the maintainer role can obtain a prerelease, nobody can obtain the stable credential without an administrator's approval, a stable tag cannot be created or reused by mistake, a published release is never altered, and the repository holds a dated record that these controls were checked against the live repository before the first prerelease.

## Requirements

Parent: [spec 0288](0288-distribution-model.md) (R8, R9, R16 to R18, R24 to R26, R29, R31) and [ADR-0022](../docs/adr/0022-distribution-model.md). This spec designs the mechanism those requirements leave open; it restates a parent obligation only where the mechanism needs it. Facts marked *verified 2026-11-17* were read from `crewrig/crewrig` with read-only `gh api` calls on that date; no repository setting was changed to write this spec. Every control in R8 to R11 is a repository setting, hence an act of a repository administrator (0288 R31), never of a `spec-author`, `developer` or reviewer agent. Every pull request of this ticket targets `release/1822-distribution` (0288 R16, R18).

1. **R1 (unit, tags and version source).** The framework SHALL be a release unit named `crewrig`, tagged `crewrig-v<X.Y.Z>` for a stable release and `crewrig-v<X.Y.Z>-next.<N>` for a prerelease (0288 R9, R26). The version SHALL be declared in exactly one committed place, the `version` field of the root `package.json` (today `1.0.0`, with `private: true`, verified 2026-11-17). The build job SHALL fail, before it installs a dependency or builds an archive, and the publish job SHALL fail, before it creates a release or uploads an asset, when `X.Y.Z` of its tag differs from the version declared in the tagged commit; changing the declared version is a reviewed change to that file and the only permitted path to a new version.

2. **R2 (extension units untouched).** The extension release engine (`scripts/monorepo-release.ts`) SHALL keep its `<ext>-v<version>` tag format, its release-pull-request flow and its `release-monorepo.yml` trigger unchanged, except for the one change that R10 allows when its compatibility check fails. It SHALL refuse, exit non-zero and create no tag when a directory of `extensions/*/*` has a name that starts with `crewrig` (the name `crewrig` itself included, `crewrig-vscode` for example), which keeps `<ext>-v*` and `crewrig-v*` disjoint (0288 R9): the tag of such an extension is matched by the `crewrig-v*` rulesets (a) and (c) of R8. The match SHALL be case-sensitive and on the directory basename only, so a name that merely contains `crewrig` elsewhere (`my-crewrig`) is not refused. The refusal message SHALL name the offending directory and the collision with the framework tag `crewrig-v*`. When no extension name starts with `crewrig` it SHALL behave exactly as before. The tag rulesets of R8 SHALL NOT match `<ext>-v*` or `spec-id/*` tags.

3. **R3 (asset).** A framework release SHALL carry exactly one asset, `crewrig-<version>.tgz`, where `<version>` is the full version of the tag, `-next.<N>` included for a prerelease, so that the download path of 0288 R5 (`<base>/<tag>/crewrig-<version>.tgz`) resolves for a pin naming that version (owner decision 2026-11-17, #2062: 0288 R4 and R5 prevail, so the prerelease asset is `crewrig-1.0.0-next.1.tgz`, not `crewrig-1.0.0.tgz`; 0288 now carries the corrected scenario). The stable asset `crewrig-1.0.0.tgz` is built anew after the last integration of 0288 R29, so its digest differs from the digest of the prerelease accepted in the run of 0288 R28; this is by construction, and the acceptance run does not vouch for the stable digest. The archive contents SHALL be those of 0288 R8, `dist/extensions` (the built trees of the `core` and `library` extensions, spec 0321 R8 and R12) included, and SHALL be declared in one committed manifest: the build SHALL fail when a manifest entry is absent from the build output, and SHALL NOT ship a file the manifest does not list. The entry points the launcher spec adds (WP3, WP4) join the manifest in their own pull requests; no bundled command-line entry point exists on the release branch on 2026-11-17, so `crewrig-v1.0.0-next.1` proves the pipeline and the controls only, and the run of 0288 R28 SHALL use a later prerelease published after WP3 and WP4 (owner decision 2026-11-17, #2062).

4. **R4 (digest on the release page).** The notes of every framework release SHALL carry a fixed block naming the tag, the asset name and the lowercase 64-character hexadecimal SHA-256 of the archive, ready to copy into the pin file (0288 R4). The build job SHALL compute that digest from the archive bytes and write the block into the notes; the publish job SHALL recompute it and compare it with the build job's digest (R16), and, once the asset is uploaded, SHALL compare it with the digest GitHub computes for the uploaded asset (`assets[].digest` of the release API) before it publishes; on a mismatch it SHALL publish nothing.

5. **R5 (publish once, never replace).** A framework release SHALL be created unpublished, receive its asset, and be published once. The publish job SHALL fail, publishing nothing, when a published release already exists for the tag. It SHALL NOT overwrite or re-upload an asset of a published release. A leftover unpublished draft of the same tag from an earlier failed run SHALL be deleted by the publish job before it creates a new one; it SHALL NOT be published as found. A defective release is superseded by a new version (0288 R9).

6. **R6 (prerelease workflow).** The prerelease workflow SHALL trigger on `push` of tags matching `crewrig-v*-next.*` and on nothing else (0288 R26), and its file lives on the release branch and MAY reach `main` through an integration of 0288 R29; its guards (0288 R26) keep it inert there, since guard 3 refuses a tag on any commit already on `main`. Before it creates a release, it SHALL evaluate the three guards of 0288 R26 and the version check of R1, on refs it has just fetched from `origin`; a ref that cannot be fetched or resolved SHALL fail its guard. It SHALL mark the release *prerelease* and not *latest*. Its build job (R16) SHALL run with the repository's default `GITHUB_TOKEN` at `contents: read`; its publish job SHALL raise that token to the permissions it needs (`contents`, `id-token`, `attestations`). Neither job SHALL read an environment secret or a GitHub App credential, so that the workflow can create neither a stable-form tag nor any tag other than the one that triggered it.

7. **R7 (stable release, run only after the last integration).** The stable workflow SHALL trigger on manual dispatch only (owner decision 2026-11-17, #2062: a dispatch workflow on `main`, not a unit inside the release-pull-request flow; the stable path does not run `scripts/monorepo-release.ts`, which is a per-extension flow, and shares with the prerelease workflow only the version source of R1 and the guard script of R12), and its file MAY reach `main` at the first integration of 0288 R29 (GitHub dispatches a workflow once its file is on the default branch, so from then on a dispatch is technically possible; documented GitHub behaviour, not a repository fact). The workflow SHALL be run only after the last integration of 0288 R29, the one that opens `1.0.0`, has landed on `main`. The guard is the administrator approval that the environment of R9 already requires: the approving administrator SHALL refuse a dispatch made before that last integration, and SHALL check on `main` that it has landed before approving. Its publish job (R16) SHALL be the only job that declares the deployment environment of R9, which holds that job until an administrator approves it; its build job SHALL run first, read-only, with no environment. The build job SHALL run the guards below before any dependency installation, and the publish job SHALL run them again, and SHALL fail, before it uses the credential, unless: the ref is `refs/heads/main`; the commit is the current head of `main`; the version of R1 is the input version; no tag `crewrig-v<X.Y.Z>` and no release of that name exists. The stable release SHALL NOT be marked *latest* (owner decision 2026-11-17, #2062). The build job SHALL then build the archive and write the block of R4 into its notes; the publish job SHALL check the digest (R16), attest (R11), create the unpublished release targeting that commit, attach the asset, compare the digest with GitHub's (R4), and publish; the tag is created by that publication, so a run that fails earlier leaves no tag. The release SHALL NOT be created from the release branch (0288 R25).

8. **R8 (who may create `crewrig-v*` tags; three tag rulesets).** The repository SHALL carry three active tag rulesets, none of which the other controls replace: (a) *stable tags*: target `refs/tags/crewrig-v*` excluding `refs/tags/crewrig-v*-next.*`, rule `creation`, bypass limited to the GitHub App of R9; (b) *prerelease tags*: target `refs/tags/crewrig-v*-next.*`, rule `creation`, bypass limited to the repository roles Maintain and Admin; (c) *immutable tags*: target `refs/tags/crewrig-v*`, rules `update` and `deletion`, `bypass_actors: []`. A tag-creation attempt by any actor outside these bypass lists SHALL be refused by the forge, which closes squatting (a pre-created `crewrig-v1.0.0`) and a stable tag created by mistake from a maintainer account. No push by an actor outside these lists SHALL be required for any release.

9. **R9 (stable credential confined to `main`).** The stable credential SHALL be a dedicated GitHub App (owner decision 2026-11-17, #2062; creating and installing it is an administrator act) installed on this repository alone and the sole bypass actor of ruleset (a), with the single permission `contents: write`, whose identifier and private key are stored as secrets of one deployment environment, `framework-release`, and nowhere else (repository secrets are empty, verified 2026-11-17; the only environment today is `github-pages`). That environment SHALL restrict deployments to the single branch `main` and SHALL require approval by a repository administrator (required reviewers, limited to administrator accounts; owner decision 2026-11-18, #2062; an administrator act), so that an actor who can dispatch the workflow without that role (any Write-role account can) cannot reach the App key; the publish job of R7 is the only job that declares the environment, and the only job that can read the App key. An administrator who approves a run SHALL first read the stable workflow file and the guard script at the commit being released and compare them with the last released version. A denied or unanswered approval leaves the job without a secret and publishes nothing. A dispatch of the stable workflow on any ref, by any actor who can dispatch it, SHALL start the build job without approval: with a read-only token, no environment and no secret, and with the guards of R7 run before any dependency installation, so that on a ref other than `main` it fails at once and the publish job does not start. The environment, with its administrator approval and its `main`-only branch policy, gates the publish job alone: a publish job on a ref other than `main`, the release branch included, SHALL be refused before any step starts and SHALL see no secret. Residual risk, accepted: neither `main-protected` nor `release-protected` requires a pull-request review, so an edited stable workflow can reach `main` on green checks, and an administrator who approves its run without the read above gives it the App key; the approval is the control, and it is a human one. A dispatcher can also run the build job without approval; on `main` it installs the dependencies, development dependencies included, with `--ignore-scripts`, and compiles and bundles the trees with a read-only token and no secret, which exposes no credential and publishes nothing.

10. **R10 (immutability and administrator delete-and-reuse).** The repository SHALL have immutable releases enabled repository-wide (owner decision 2026-11-17, #2062; `gh api repos/crewrig/crewrig/immutable-releases` → `enabled: false` on 2026-11-17), so that a published release's tag and assets cannot change; the notes of a release MAY be edited to name its successor. A tag that has a published release SHALL NOT be deleted and its name SHALL NOT be reused. A repository administrator MAY delete a `crewrig-v*` tag, and a later run MAY reuse its name, only when no published release exists for it (a tag whose guards failed, or an orphan from a failed run): the administrator SHALL suspend ruleset (c), delete that one tag, re-enable the ruleset, and record on #1822 the tag, the commit it pointed at, the reason and the re-enabled state on the same day. The controls of R8 to R10 outlive the release branch and the prerelease workflow (0288 R29). *Compatibility with extension releases:* the extension publisher creates its release through `@semantic-release/github` with a non-empty `assets` list (`scripts/lib/monorepo-release/releaserc-legs.ts:50-56`), and that plugin then creates a draft, uploads the assets and publishes by an update (`node_modules/@semantic-release/github/lib/publish.js:96-175`, read 2026-11-18), a sequence immutable releases accept; with an empty `assets` list it publishes directly (`:63-84`), which is why the glob must match. After immutable releases are enabled, the next `<ext>-v*` release that `release-monorepo.yml` publishes SHALL succeed with its archive attached; the result SHALL be recorded on #1822 (R14), at the latest before the first stable release. When it fails, no framework tag SHALL be pushed until the administrator and the owner have chosen between the minimal change to the extension publish leg that restores compatibility (the exception of R2) and disabling the setting (which R10 then no longer holds).

11. **R11 (authenticity and picking the pin).** The publish job of each framework release workflow SHALL publish a build-provenance attestation of the archive, signed under the workflow that built it. The notes of every release SHALL list, in order, the checks an author or recorder runs: (1) `gh release verify <tag> --repo crewrig/crewrig`; (2) `gh release verify-asset <tag> <downloaded archive> --repo crewrig/crewrig`, whose digest is the one the author writes into the pin; (3) `gh attestation verify <archive> --repo crewrig/crewrig --signer-workflow <the prerelease or the stable workflow path>`, then a comparison of the attested source commit with the branch: for a prerelease, while its commit is not yet integrated into `main` (0288 R29), an ancestor of `origin/release/1822-distribution` and not of `origin/main`; for a stable release an ancestor of `origin/main`. Once an integration has carried the attested commit to `main`, the prerelease form of that comparison no longer applies: such a prerelease is then verified by steps 1 and 2 and by an attested source commit that is an ancestor of `origin/release/1822-distribution`, and its recorded acceptance run (0288 R28) stands as made. The author SHALL take the pin digest from step 2 or from the block of R4 once both agree, and SHALL refuse a release where they differ. These checks establish that the release was produced by this repository's workflow from the stated commit; they do not vouch for the commit's content, and no signature by a person is promised (0288 *Out of scope*). The recorder of 0288 R28 SHALL run steps 1 to 3 before the run starts.

12. **R12 (guards testable offline).** The guard and version checks of R1 and R6 SHALL be implemented as one script that takes the tag and the two refs as arguments and writes nothing to the forge, with tests that run in a local temporary git repository and need no network: each guard passing and failing, a malformed tag, an unresolvable ref, a declared version that differs from the tag, a stable-path commit that is not the head of `main`, and an existing tag or release of that name; the same tests SHALL cover the manifest check of R3 (an absent entry fails the build, an unlisted file is not shipped) and a directory named `crewrig` and a directory with a prefixed name such as `crewrig-vscode` under `extensions/*/*` (both refused, R2), with a name that contains `crewrig` without starting with it, such as `my-crewrig`, not refused.

13. **R13 (closing the `security-mcp.yml` gap, 0288 R24).** The implementation pull request of this ticket SHALL add `release/**` to `on.pull_request.branches` of `.github/workflows/security-mcp.yml` on the release branch; the change reaches `main` with the next integration of 0288 R29. Until that pull request has merged, a pull request of WP2 to WP4 that changes a `package.json` or `package-lock.json` SHALL run `npm audit --audit-level=critical` locally and record the result on its logbook comment. A pull request that changes none of the paths the workflow lists needs no audit.

14. **R14 (verification record, before any release).** Before any `crewrig-v*-next.*` tag is pushed, a comment on #1822 SHALL record the verification of R8 to R10 on the live repository: the date; for the three tag rulesets and `release-protected`, the id, enforcement, `conditions.ref_name`, rule types and `bypass_actors`; the environment's deployment-branch policy and the names (never the values) of its secrets; the repository secret names; the `immutable-releases` setting; the repository collaborators and their roles; the result of each negative probe of the scenarios below, run with a real Write-role account, and, for the Maintain role, for which no account exists, the explicit statement "verified by configuration" with the ruleset bypass lists read (owner decision 2026-11-17, #2062); the `framework-release` environment's required reviewers, read; the result of the probe that the default `GITHUB_TOKEN` cannot create a stable-form tag (an administrator pushes to a scratch branch, not the release branch, a throwaway workflow file that triggers on `push`, declares `permissions: contents: write` (the repository default is `read`, so without it the probe would pass without testing the ruleset), exists only on that branch and attempts `crewrig-v0.0.0`; ruleset (a) refuses; the branch and file are deleted afterwards); and the result of the extension-release compatibility check of R10, or the statement that it is pending with the static reading of the plugin, to be recorded at the next extension release and before the first stable release. The Write-role dispatch probe of the scenario below cannot run before an integration has brought the stable workflow onto `main`: the first record SHALL state it as pending, and the record re-made before the first stable release SHALL include it, run with a real Write-role account on the merged workflow, the run left waiting and then denied or cancelled by an administrator. The record SHALL be re-made, with the same content, before the first stable release and whenever one of these controls changes. Verification uses read-only calls and the probes; it changes no setting. When the record is missing or older than the last control change, a maintainer or agent SHALL stop and report to a repository administrator (0288 R31). **Record before the first stable release (owner decision, 2026-12-18, #2407).** The record re-made before `crewrig-v1.0.0` ([issuecomment-7836251803](https://github.com/crewrig/crewrig/issues/1822#issuecomment-7836251803)) ran neither the Write-role probes nor the Write-role dispatch probe with a Write-role account: the owner declared them verified by configuration, as for the Maintain role, from the bypass lists of the tag rulesets and from the required reviewers, `can_admins_bypass` and deployment-branch policy of the `framework-release` environment, all read in that record. The extension-release compatibility check of R10 was still a static reading at that release, because no extension release had been published since immutable releases were enabled; its result SHALL be recorded in a comment on #1822 at the next `<ext>-v*` release.

15. **R15 (first prerelease).** After the record of R14, the first prerelease `crewrig-v1.0.0-next.1` SHALL be pushed on the head of the release branch, published by the workflow of R6, and verified with the three checks of R11; the result SHALL be recorded on #1822. When it fails, the next attempt uses `next.2` (0288 R26).

16. **R16 (build job and publish job).** Each of the two release workflows SHALL consist of a build job and a publish job, the publish job declaring `needs` on the build job. The build job SHALL hold the permission `contents: read` only and SHALL declare no environment and read no secret. In this order it SHALL: run the guard script of R12 (the stable workflow first lists the published releases the guard reads), failing on any ref or commit the guards refuse, before any dependency installation; then run `npm ci --ignore-scripts` (the development dependencies are installed, so that the bundler of the extension entry points, spec 0321 R12, is present; no install script runs) and `scripts/build-components.ts`; then build the archive, its notes and its digest; then hand the archive, the notes and the digest to the publish job as a workflow artifact, and the asset name and digest as job outputs. The publish job SHALL download that artifact, SHALL recompute the SHA-256 of the archive and SHALL fail before it attests or publishes anything when that digest, the digest file of the artifact or the digest line of the notes differs from the digest the build job output; it SHALL re-run the guard script on the refs as they are at that moment, then attest (R11) and publish. In the stable workflow only the publish job SHALL declare the environment `framework-release` and mint the App token, and it SHALL mint it after the digest check, the guards and the attestation, so that a run that fails earlier has used no credential. A failed build job SHALL leave the publish job unstarted, and so the environment unapproved and the release and tag uncreated.

17. **R17 (no install or compile where a privilege is held).** No dependency installation and no compile step (`npm ci`, `npm install`, `scripts/build-components.ts` or any build tool) SHALL run in a job that holds a write permission, the `id-token` permission, the environment `framework-release` or the App token. The repository code the publish job of each release workflow runs (the Node.js floor guard, the digest check, the guard script and the publisher) SHALL have an import closure of Node.js built-in modules and files of the repository only; besides that code it MAY run pinned actions (R18) and the `gh` command-line tool of the runner image (for example to list releases), so that no downloaded dependency executes where a privilege is available.

18. **R18 (pinned actions in the release workflows).** Every `uses:` line of the two release workflows SHALL have the form `owner/repo@<40 hexadecimal characters>` followed by a trailing comment `# v<X.Y.Z>` naming the tag the SHA was resolved from. A tag, a branch, a short SHA, or a full SHA without that comment SHALL be refused. A local reference (`uses: ./...`) and a `docker://` reference SHALL also be refused in these two files: nothing in them needs either, and none is present at `0bc7877e`; a later need extends this requirement by an amendment of this spec. Workflows other than these two keep their `uses:` lines unchanged by this requirement. A test SHALL fail on a `uses:` line of either file that does not have this form.

19. **R19 (archive content: `init-expertise`).** The manifest of R3 SHALL list the four compiled directories of the skill `init-expertise`, `.claude/skills/init-expertise`, `.gemini/skills/init-expertise`, `.github/skills/init-expertise` and `.agents/skills/init-expertise`, next to the entries of `init-team`, `init-soul` and `init-personal-profile`, so that the archive carries them and no other file changes of the archive. The rule of R3 stands: a listed entry absent from the build output fails the build, and the skill is shipped only because git tracks its compiled files. This requirement changes no other entry of the manifest; the sources and compiled files of CrewRig's own role and lifecycle skills and agents stay out of the archive (0288 R34). The modules that spec 0318 adds beneath `scripts/lib/crewrig-cli` (the `catalog` command) are covered by the existing directory entry `scripts/lib/crewrig-cli`. The implementation places the check of R20 in a module beneath `scripts/lib/framework-release`, which the archive does not carry (the release tooling is not an organization surface, 0288 R34 item 6), so it needs no manifest entry; that conclusion rests on this placement, which the implementation SHALL keep. The first release built after the implementation carries the change in its asset and its digest block (R3, R4); no digest of an earlier release is altered (R5, R10).

20. **R20 (the build refuses a non-self-contained archive).** The framework release build SHALL run the self-contained check of spec 0318 R5, `findSelfContainedViolations`, on the list of resolved shipped files (the `ShippedFile` records that `resolveManifest` returns): the check classifies each file by its archive path, reads the content of each file of the shipped set from its source path, and, for each bundled entry point of `dist/extensions`, the first-party source files that the bundler reports as its inputs (the second read set of spec 0318 R5, passed as the `bundles` argument), and reads nothing else. The check therefore covers the extension bundles: the text of a bundle is exempt as bundled third-party code, and the first-party files fed into it are scanned with the same rules. It SHALL run after `resolveManifest` has succeeded, so that an absent manifest entry fails first with the R3 message and the check adds none, and before `writeFrameworkArchive`, so that a finding leaves no archive. When it reports a finding the build SHALL exit non-zero, write no `crewrig-<version>.tgz`, no `notes.md` and no `sha256.txt`, and list every finding (archive path, line, token, rule), one per line, in the order that spec 0318 R5 sets. The check SHALL need no network and no dependency installation. It is part of the one build step that each release workflow already runs in its build job (`node scripts/framework-release-build.ts`), under the read-only token of R16, so no workflow file changes, and the publish job SHALL NOT repeat it: the archive it downloads is the archive the build job checked, by the digest comparison of R16. Its tests belong to the tests of R12 and SHALL run offline in a local temporary directory: a resolved list with no finding builds, a list with one finding of each class of spec 0318 R3 fails the build and writes no archive, and a manifest with an absent entry fails at R3 with its own message.

## Scenarios

**Scenario:** A prerelease is published from the release branch (happy path)

Given the three tag rulesets, the `framework-release` environment and immutable releases are in place, the record of R14 is on #1822, and the head of `origin/release/1822-distribution` declares version `1.0.0`
When a maintainer pushes `crewrig-v1.0.0-next.1` on that head
Then the workflow runs, its guards and version check pass, an unpublished release receives `crewrig-1.0.0-next.1.tgz`, the job-computed digest equals GitHub's, the release is published as prerelease and not latest with the R4 block and the R11 checks in its notes, and the three checks of R11 succeed.

**Scenario:** The stable release runs from `main` (happy path, run after the last integration)

Given the last integration of 0288 R29 has landed, `main` declares `1.0.0`, and no `crewrig-v1.0.0` tag or release exists
When an administrator dispatches the stable workflow on `main`
Then the build job, with a read-only token and no secret, builds `crewrig-1.0.0.tgz` and its digest; after an administrator approves, the publish job checks the digest, attests the archive, mints the App token, creates the unpublished release targeting the head of `main`, publishes it so that the tag `crewrig-v1.0.0` appears, and the checks of R11 succeed against `origin/main`.

**Scenario:** A non-maintainer cannot obtain a prerelease

Given an account holding the Write role and no higher
When it pushes `crewrig-v0.0.0-next.1` on any commit
Then the forge refuses the tag creation and no tag, workflow run or release exists.

**Scenario:** A maintainer cannot create a stable-form tag

Given an account holding the Maintain or Admin role
When it pushes `crewrig-v0.0.0` on any commit, to squat the name or by mistake
Then the forge refuses the tag creation and no tag exists.

**Scenario:** A published tag cannot be moved or deleted

Given the published prerelease `crewrig-v1.0.0-next.1`
When any actor, an administrator included, tries to force-update or delete that tag, or to publish a different asset under that tag
Then the forge refuses and the release is unchanged; the only permitted path to a different content is a new version.

**Scenario:** An administrator deletes an orphan tag and reuses its name

Given a tag `crewrig-v1.0.0-next.3` whose guards failed and which has no published release
When an administrator suspends ruleset (c), deletes that tag, re-enables the ruleset and records the four items of R10 on #1822
Then the name may be pushed again, and `crewrig-v1.0.0-next.1` stays untouched.

**Scenario:** A tag with a published release is never deleted

Given the published release `crewrig-v1.0.0-next.1`
When an administrator proposes to delete its tag to reuse the name
Then the request is declined and the next number `next.2` is used.

**Scenario:** A tag on a commit outside the release branch is refused

Given a feature-branch commit that carries the workflow and is not an ancestor of `origin/release/1822-distribution`
When a maintainer pushes `crewrig-v1.0.0-next.2` on it, even with an edited copy of the workflow that omits the guards
Then no stable-form tag, environment secret or App credential is reachable, and when a release is nevertheless published by the edited copy, check 3 of R11 finds the attested source commit outside the release branch and the author refuses it.

**Scenario:** The tag version differs from the declared version

Given a commit that declares `1.0.0`
When a maintainer pushes `crewrig-v1.0.1-next.1` on it
Then the job fails before creating any release and publishes nothing.

**Scenario:** A digest mismatch aborts the release

Given an uploaded asset whose GitHub-computed digest differs from the job-computed digest
When the publish job reaches the comparison of R4
Then it publishes nothing, leaves no published release, and the next run deletes the leftover draft (R5).

**Scenario:** A re-run finds a published release

Given the published prerelease `crewrig-v1.0.0-next.1`
When its workflow run is re-run
Then the job fails without uploading or overwriting any asset.

**Scenario:** The stable workflow is refused off `main`

Given the stable workflow file is present on the release branch and on `main`
When an administrator dispatches it from a branch other than `main`
Then the build job fails at its guard, the publish job does not start, and the environment refuses it before any step starts if it did; no secret is exposed.

**Scenario:** An extension is named `crewrig`

Given a directory `extensions/core/crewrig`
When `scripts/monorepo-release.ts` runs
Then it exits non-zero naming the directory and the collision with `crewrig-v*` and creates no tag; with no extension name that starts with `crewrig` its output and tags are unchanged.

**Scenario:** No prerelease before the record

Given the implementation has merged but no comment on #1822 holds the record of R14
When a maintainer is about to push `crewrig-v1.0.0-next.1`
Then no tag is pushed and the missing record is reported to an administrator.

**Scenario:** A Write-role account dispatches the stable workflow

Given an integration has brought the stable workflow onto `main` (this probe is run for the record made before the first stable release, not before the first prerelease), and the `framework-release` environment requires administrator approval
When an account holding the Write role and no higher dispatches it on `main`
Then the build job runs without approval, read-only and with no secret, and the publish job waits for approval and no secret is exposed; when no administrator approves, or one denies, nothing is published and the tag does not exist.

**Scenario:** An administrator approves a run of an edited stable workflow

Given a Write-role account has merged an edit of the stable workflow to `main` on green checks, and an administrator approves a run without reading the file
When the job runs
Then it receives the App key, which is the residual risk R9 accepts; an administrator who first read the workflow at that commit, as R9 requires, denies the run.

**Scenario:** The stable job's guards refuse

Given the stable workflow is approved on `main`
When the commit is no longer the head of `main`, or the input version differs from the declared one, or `crewrig-v1.0.0` or a release of that name already exists
Then the job fails before it uses the credential and creates no tag and no release.

**Scenario:** The default token cannot create a stable-form tag

Given a throwaway workflow file triggered by `push`, present only on a scratch branch that is not the release branch and pushed by an administrator, declaring `permissions: contents: write` and running with the default `GITHUB_TOKEN`
When it attempts to create `crewrig-v0.0.0`
Then ruleset (a) refuses and no tag exists; had the tag been created, the administrator deletes it under R10 and R8 is recorded as not met; the branch and file are deleted after the probe.

**Scenario:** The next extension release publishes under immutable releases

Given immutable releases are enabled and a `<ext>-v*` release is due on `main`
When `release-monorepo.yml` publishes it with its archive
Then the release is published with the archive attached and the result is recorded on #1822; if it fails, no `crewrig-v*` tag is pushed until the choice of R10 is made.

**Scenario:** A manifest entry is absent from the build output

Given the manifest lists a path the build output lacks
When the archive is built
Then the build fails and no release or asset is created.

**Scenario:** A prerelease is verified after its integration

Given `crewrig-v1.0.0-next.4` was published before its integration and its attested commit is now an ancestor of `main`
When an author runs the checks of R11
Then steps 1 and 2 succeed and the attested source commit is an ancestor of `origin/release/1822-distribution`; the comparison "not an ancestor of `origin/main`" is not applied.

**Scenario:** A pull request changing `package.json` on the release branch

Given the pull request of R13 has not merged and a pull request of WP3 changes `package-lock.json`
When it is prepared for merge
Then `npm audit --audit-level=critical` has been run locally and its result is on the logbook comment; once R13 has merged, `security-mcp.yml` runs on the pull request.

**Scenario:** The build job cannot write or reach a secret

Given a release workflow run
When its build job runs the guard, the dependency install, the component build and the archive build
Then its token holds `contents: read` only, it declares no environment, no secret is readable by it, and no release, tag or attestation is created by it.

**Scenario:** The build job runs the guards before any install

Given a release workflow run on a ref or a commit the guards refuse (for the stable workflow, any ref other than `main`)
When the build job starts
Then it fails at the guard step before `npm ci` runs, and the publish job does not start.

**Scenario:** A dispatcher without the administrator role runs only the build job

Given the stable workflow is on `main` and an account holding the Write role dispatches it on `main`
When the run starts
Then the build job runs without approval, with a read-only token and no secret, and the publish job waits for an administrator; on any other ref the build job fails at its guard.

**Scenario:** The publish job installs and compiles nothing

Given the publish job of either release workflow
When it runs
Then its steps contain no `npm ci`, no `npm install` and no `scripts/build-components.ts`, and the repository code it runs imports only Node.js built-ins and repository files.

**Scenario:** A tampered artifact is refused

Given the build job output the digest `D1` and the artifact the publish job downloads holds an archive whose SHA-256 is `D2`
When the publish job reaches its digest check
Then it fails before the attestation and before the App token is minted, and no release or tag exists.

**Scenario:** The stable credential is minted last, in the publish job only

Given an approved stable run on `main`
When the publish job passes the digest check, the guards and the attestation
Then the App token is minted in that job and no earlier step, and the build job never declared the environment `framework-release`.

**Scenario:** A failed build job leaves the stable run unapproved

Given the stable build job fails a guard
When the run ends
Then the publish job has not started, the environment has asked no administrator for approval, and no tag or release exists.

**Scenario:** An action reference outside the pin form is rejected

Given a `uses:` line in either release workflow that is `actions/checkout@v4`, or a short SHA, or a full 40-character SHA with no `# v<X.Y.Z>` comment, or `./.github/actions/x`, or `docker://alpine:3`
When the test of R18 runs
Then it fails naming the file and the line; a line `owner/repo@<40 hex> # v<X.Y.Z>` passes.

**Scenario:** An extension name starts with `crewrig`

Given a directory `extensions/core/crewrig-vscode`
When `scripts/monorepo-release.ts` runs
Then it exits non-zero, its message names `extensions/core/crewrig-vscode` and the collision with the framework tag `crewrig-v*`, and it creates no tag (`crewrig-vscode-v1.0.0` is never produced).

**Scenario:** A name that merely contains `crewrig` is accepted

Given a directory `extensions/core/my-crewrig`
When `scripts/monorepo-release.ts` runs
Then it is not refused on account of that name and behaves as before.

**Scenario:** The existing extension is unaffected

Given only `extensions/core/hello-world`
When `scripts/monorepo-release.ts` runs
Then its output and tags are exactly those of before that skill was added to the archive.

**Scenario:** The build refuses a dangling reference

Given a resolved shipped-file list in which `artifacts/core/rules/60-memory.md` is a file whose content contains the text "see docs/mempalace-sweep-rationale.md"
When the build job runs
Then it exits non-zero, writes no `crewrig-<version>.tgz`, and its message lists `artifacts/core/rules/60-memory.md:<line>: docs/mempalace-sweep-rationale.md` and any other finding.

**Scenario:** The archive carries init-expertise

Given the manifest of R19 and a build output that holds the four compiled `init-expertise` directories
When the archive is built
Then its file list holds `.claude/skills/init-expertise/SKILL.md` and the same skill for `.gemini`, `.github` and `.agents`, and the build of an output lacking one of the four directories fails with the R3 message naming it.

**Scenario:** A stable dispatch before the last integration is refused

Given an earlier integration has brought `release-framework-stable.yml` onto `main`, and the last integration of 0288 R29 has not landed
When an account dispatches the stable workflow on `main`
Then the build job may run read-only, the publish job waits for the administrator approval of R9, and the approving administrator refuses it because the last integration is not on `main`; nothing is published and no tag exists.

**Scenario:** The prerelease workflow on `main` publishes nothing

Given an integration has brought `release-framework-prerelease.yml` onto `main`
When a maintainer pushes `crewrig-v1.0.0-next.9` on a commit that is on `main`
Then guard 3 of 0288 R26 fails the job and nothing is published.

## Out of scope

- The launcher, `crewrig init`, the pin file's path and syntax, the base URL names, `build`, `setup` and `update` (WP3, WP4); this spec only places their files in the manifest of R3.
- Running the stable release (0288 R25): it is designed here and runs only after the last integration of 0288 R29.
- Signatures made by a person, Sigstore signing of commits, and any promise about a commit's content (0288 *Out of scope*): R11 proves the producing workflow and commit, nothing more.
- A ruleset or approval rule that makes a pull request review mandatory on the release branch or on `main`; neither `release-protected` nor `main-protected` has a `pull_request` rule (verified 2026-11-17: rules `deletion`, `non_fast_forward`, `required_status_checks` only), and this spec does not add one; the consequence for the stable credential is the residual risk of R9. "Reviewed commit" in 0288 R31 is read as: reachable from the release branch, which accepts only commits that passed the required checks.
- Changing `release-protected` or `main-protected` (0288 R17), and deleting the frozen `release/1231-ts-migration` branch.
- Required reviewers on the prerelease path (it has no environment), reproducible builds, npm publication (0288 R11), and the adopter documentation beyond the release notes (WP6).
- Changing the extension flow beyond the name check of R2 and the exception of R10.
- Pinning the `uses:` lines of any workflow other than the two release workflows.
- Pinning or auditing the runner image, Node.js itself, or the packages `npm ci --ignore-scripts` installs in the build job, development dependencies included, beyond what the lockfile fixes.
- Reproducible archive builds; a changed build-job image or action is caught by the digest comparison of the publish job only against the same run's build output.
- Case-insensitive matching of the extension name check of R2 (`CrewRig-vscode`): the match stays case-sensitive; the rulesets of R8 are case-sensitive tag patterns.
- Renaming or migrating an existing extension; none starts with `crewrig`.
- The definition of the shipped set, of a CrewRig repository path and of the finding format: spec 0318 R3 and R5.
- The checks for the mode-B behaviour of `setup` (spec 0318 R6), and any change to the release workflows by R20.

## Open questions

None. After the first review pass, the owner decided on 2026-11-18 ([#2062](https://github.com/crewrig/crewrig/issues/2062)) that the `framework-release` environment requires administrator approval (R9). The seven questions of the first draft were answered by the owner on 2026-11-17 ([#2062](https://github.com/crewrig/crewrig/issues/2062)) and are recorded in R3 (asset name, stable digest, no bundled entry point yet), R7 (stable not latest, dispatch shape), R9 (dedicated GitHub App), R10 (immutable releases repository-wide) and R14 (probes with the Write account, Maintain verified by configuration). The correction of the 0288 prerelease scenario has since been folded into 0288.
