---
id: "0310"
slug: framework-release-unit-and-integrity
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2235
version: 1.3.0
---

# Framework release unit and release integrity (WP2 of epic 1822)

Delta 03 of [spec 0310](0310-framework-release-unit-and-integrity.md), raised by [#2235](https://github.com/crewrig/crewrig/issues/2235) (WP13, spec 0318). The archive content changes in two ways: it gains the compiled skill `init-expertise` for the four CLIs (R19), and the build refuses an archive whose shipped components point to a path of the CrewRig repository (R20). Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11: `scripts/lib/framework-release/manifest.txt` lists `init-team`, `init-soul` and `init-personal-profile` compiled for the four CLIs and no `init-expertise`; `scripts/lib/framework-release/build-main.ts` calls `writeFrameworkArchive` from `archive.ts` after it has staged the archive tree.

The version is MINOR (1.2.0 to 1.3.0): R19 and R20 are additive, and no published archive is affected (the final merge of 0288 R29 has not happened). Delta 01 holds R16 to R18, so the next free requirement id is R19.

## ADDED

**R19 (archive content: `init-expertise`).** The manifest of R3 SHALL list the four compiled directories of the skill `init-expertise`, `.claude/skills/init-expertise`, `.gemini/skills/init-expertise`, `.github/skills/init-expertise` and `.agents/skills/init-expertise`, next to the entries of `init-team`, `init-soul` and `init-personal-profile`, so that the archive carries them and no other file changes of the archive. The rule of R3 stands: a listed entry absent from the build output fails the build, and the skill is shipped only because git tracks its compiled files. No other entry of the manifest changes in this delta; the sources and compiled files of CrewRig's own role and lifecycle skills and agents stay out of the archive (0288 delta-04 R34). The modules that spec 0318 adds beneath `scripts/lib/crewrig-cli` (the `catalog` command) and the check of R20 are covered or excluded by the existing entries: `scripts/lib/crewrig-cli` is a directory entry, and the check lives in `scripts/lib/framework-release`, which the archive does not carry (the release tooling is not an organization surface, 0288 R34 item 6). The first release built after this delta carries the change in its asset and its digest block (R3, R4); no digest of an earlier release is altered (R5, R10).

**R20 (the build refuses a non-self-contained archive).** After the archive tree is staged and before the archive is written, the build job SHALL run the self-contained check of spec 0318 R5 over the staged tree and SHALL fail, exit non-zero and write no archive, when it reports a finding; the failure message SHALL list every finding (archive path, line, token, rule), one per line, sorted as that requirement says. The check SHALL read only the staged tree, SHALL need no network and no dependency installation, and SHALL run in the build job under the read-only token of R16, before any step that holds a credential (R17 forbids an install or a compile step where a privilege is held; the check is neither). The publish job SHALL NOT repeat it: the archive it downloads is the archive the build job checked, by the digest comparison of R16. The check's own tests are part of the guard tests of R12 and SHALL run offline in a local temporary directory: an archive tree with no finding builds, a tree with one finding of each class of spec 0318 R3 fails the build and writes no archive, and a build whose manifest is wrong fails at R3 with its own message, not the check's.

### Scenario "the build refuses a dangling reference"

```text
Given a staged archive tree whose `artifacts/core/rules/60-memory.md` contains the text "see docs/mempalace-sweep-rationale.md"
When  the build job runs
Then  it exits non-zero, writes no `crewrig-<version>.tgz`, and its message lists `artifacts/core/rules/60-memory.md:<line>: docs/mempalace-sweep-rationale.md` and any other finding.
```

### Scenario "the archive carries init-expertise"

```text
Given the manifest of R19 and a build output that holds the four compiled `init-expertise` directories
When  the archive is built
Then  its file list holds `.claude/skills/init-expertise/SKILL.md` and the same skill for `.gemini`, `.github` and `.agents`, and the build of an output lacking one of the four directories fails with the R3 message naming it.
```

## MODIFIED

(none)

## REMOVED

(none)

Out of scope.

- The definition of the shipped set, of a CrewRig repository path and of the finding format: spec 0318 R3 and R5.
- The checks for the mode-B behaviour of `setup` (spec 0318 R6), and any change to the release workflows other than the one step of R20.
- Signing, attestation, tags and rulesets (R4 to R11).

Open questions.

- [AUTO-PARKED] Whether R20 should also run in the prerelease guard job of R6 on every push of a `crewrig-v*-next.*` tag. Proposal: no; the build job it already contains runs the check, and a separate run would add a job to a workflow whose job list R16 fixes.
