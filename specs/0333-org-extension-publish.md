---
id: "0333"
slug: org-extension-publish
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2664
version: 1.0.0
---

# Publish organization extension releases and propose the lock that names them

## Intent

An organization's continuous integration publishes each new version of its extensions as a release on its forge, on GitHub, GitLab or Gitea, and then proposes, for review, the lock that names exactly what was published. Nothing already published is ever replaced, and nothing reaches colleagues before the organization merges the lock. This is the second slice of epic 2662; installing is the third.

## Requirements

Terms: the **organization directory**, **organization extension**, **declarations**, **publication place**, **artifact** and **lock** are those of spec 0332. The **release** of a version is the release of the publication place whose tag is `<name>-v<version>`. Its **asset** is the file `<name>-<version>.tgz` attached to it.

1. **R1 (the command).** `node crewrig author publish` SHALL publish every organization extension, with the options `--dry-run` and `--propose` only, and `--org-dir` as the other `author` commands take it. It SHALL follow the conventions of that family (exit codes `0`, `1` and `2`; a named error without a stack trace). With no organization extension it SHALL say so in one line, change nothing and exit 0.
2. **R2 (checks before any write).** Before it writes anything on a forge or in the organization directory, `publish` SHALL run the checks of spec 0332 R8 except the version comparison, and SHALL pack every extension whose release holds no asset, under spec 0332 R10 and R11. An error of either SHALL end the run with code 1 and nothing written. Like `pack`, it SHALL run no script of an extension and compile nothing: an extension is built before the command is run.
3. **R3 (what it publishes).** For each organization extension, when the release of its declared version does not exist, `publish` SHALL create it with its tag and attach the asset; when the release exists and holds no asset of that name, as an interrupted run leaves it, it SHALL attach the asset; when the release holds the asset, it SHALL publish nothing for that extension. It SHALL never replace, delete or move an asset, a release or a tag, and it SHALL NOT mark a release of an extension as the latest release of the publication place when the forge lets it choose.
4. **R4 (the publication place and the tools).** The forge, host and repository SHALL be those of the declarations. `publish` SHALL reach the forge through its command-line tool (`gh`, `glab` or `tea`), authenticated by that tool's session or by the token variable the tool itself reads. A missing tool, a missing authentication or a refused call SHALL end the run with code 1 and a message naming the tool, the extension and the operation, never printing a token. A rerun after a failure SHALL complete what is missing and repeat nothing.
5. **R5 (the lock names what is published).** After publishing, `publish` SHALL write the lock entry of every organization extension from the asset that its release holds, computing the digest from the bytes of that asset as downloaded from the publication place, never from a local file built again. It SHALL remove the entries of names no organization extension holds. A lock that is already right SHALL be left byte-identical.
6. **R6 (proposing the lock).** With `--propose`, and when the lock or `CREWRIG-COMPONENTS.md` changed, `publish` SHALL commit these two files and no other on one dedicated branch of the organization repository, push it, and open a pull request (merge request) against the default branch, or update the open one. It SHALL never push to the default branch, and it SHALL NOT merge. When the proposal fails, what was published stays published, the run exits 1, and the message says how to propose by hand. Without `--propose` it SHALL leave the changed files in the work tree and run no `git` command that changes state. The organization repository is the one the run is in, which need not be the publication place.
7. **R7 (dry run).** With `--dry-run`, `publish` SHALL print, for each extension, what it would publish, and whether the lock would change as far as that is known without publishing; it SHALL write nothing on the forge or in the organization directory.
8. **R8 (component list).** `CREWRIG-COMPONENTS.md` SHALL list each organization extension that the lock holds, with its name, locked version and description, in a part of its own, and SHALL be unchanged for an organization whose lock holds none. `publish` SHALL regenerate it when it writes the lock, with the generator of spec 0331. `node crewrig components` and `author check` SHALL treat that part as they treat the rest of the file.
9. **R9 (example pipelines).** The framework SHALL ship one example publication pipeline for GitHub, one for GitLab and one for Gitea, beside the pipelines that `init` copies, and SHALL NOT have `init` or any command copy them. Each SHALL: run on a push to the default branch; build each extension that declares a build in its `package.json`; then run `node crewrig author publish --propose`; never run two publications at once; give the job only the rights it needs to create releases, push the dedicated branch and open the request; and name no secret value in the file. Each SHALL also run `node crewrig author check --base <target branch>` on every pull request or merge request, so that a changed extension whose version did not change is refused before it is merged.
10. **R10 (documents and amendments).** The README of the organization template SHALL document the command, the three example files and how to copy them, the rights and secrets each needs, and that a colleague receives a version only after the lock request is merged. The implementation pull request SHALL amend in place the merged specs whose statements this spec changes, at least spec 0315 (the `author` family and what it writes), spec 0320 (the `author` family) and spec 0331 (the component list), and SHALL add the command, the options, the tag and release form and the new part of the component list to the *Public surfaces* table of `docs/adr/0022-distribution-model.md`, with a dated line of its change log.
11. **R11 (tests).** The behaviour of R1 to R8 SHALL be tested on Linux and `windows-latest` with no network, the forge tools replaced by stand-ins. The implementation pull request SHALL record on the logbook issue which of the three forges the command and the example pipeline were run against for real, and which were not.

## Scenarios

### Happy path

- **Given** an organization with a built extension `audit` at version `1.0.0` that was never published,
- **When** the pipeline runs `node crewrig author publish --propose` after a merge,
- **Then** the publication place holds the release `audit-v1.0.0` with its asset, and a request against the default branch proposes the lock entry whose digest is that of the published asset, with the component list naming `audit`.

### Edge: nothing new

- **Given** every declared version already released with its asset and a lock that matches,
- **When** the command runs,
- **Then** it publishes nothing, changes no file, opens no request and exits 0.

### Edge: interrupted publication

- **Given** a release `audit-v1.0.0` that exists with no asset,
- **When** the command runs,
- **Then** it attaches the asset and locks its digest.

### Failure path: proposal refused

- **Given** a job whose token may create releases and may not open a request,
- **When** the command runs with `--propose`,
- **Then** the release is published, the run exits 1 and says how to propose the lock by hand, and nothing is pushed to the default branch.

### Failure path: one extension is invalid

- **Given** two extensions, one of which launches a file that is not built,
- **When** the command runs,
- **Then** it exits 1 naming it, and neither is published.

## Out of scope

- Listing, downloading, installing and updating extensions, and reading a release with the forge session on a colleague's workstation: slice 3 (#2665).
- Acting on the removal policy: slice 4 (#2666).
- Building extensions on the author's behalf, and release notes beyond the name and version.
- Scaffolding the publication pipeline through `init`, artifact signatures, attestations and mirrors.
- Removing or yanking a published version.
- Any change to the releases of CrewRig itself.

## Open questions

None.
