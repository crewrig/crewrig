---
id: "0315"
slug: org-build-setup-update-commands
status: approved
complexity: standard
interaction-mode: FULL
related-issue: 2234
version: 1.5.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Decides, at the plan gate of issue #2234 (user decision, comment 7593457030), that the check of an organization mapping file in a two-root run is the original checker of spec 0199, shipped in the archive, and not a port of it. Delta-04 R17 and R22 leave the meaning of "malformed" for `model-mappings/<target>.org.yml` to "not valid YAML, or whose structure spec 0199 refuses"; this delta fixes the test that decides it and the archive content it needs. Pointers read at `origin/release/1822-distribution` @ `07144f7f` on 2026-12-10.

Evidence. The checker is `checkFile(file, target, isOrg, fail)` of `scripts/lib/model-mappings/check-file.ts`. The modules it loads (the transitive closure of its imports, read on that commit) are, under `scripts/lib/model-mappings/`: `check-file.ts`, `nodes.ts`, `pass-grounds.ts`, `pass-guard.ts`, `pass-offerings.ts`, `pass-org.ts`, `pass-projection.ts`, `pass-shape.ts`, `pass-surfaces.ts`, `pass-totality.ts`, `select.ts`, `surface-find.ts`, `types.ts` and `vocab.ts`; under `scripts/lib/yq-accessors/`: `index.ts`, `load.ts` and `render.ts`; and `scripts/lib/model-resolve/ladders.ts`, which the manifest already ships through `scripts/lib/model-resolve`. Neither `scripts/lib/model-mappings` nor `scripts/lib/yq-accessors` is in `scripts/lib/framework-release/manifest.txt`, so a command run from the archive cannot load the checker. Its one external dependency is `js-yaml`, which `scripts/lib/yq-accessors/load.ts:34` imports by the bare name `js-yaml`; the archive has no `node_modules` (its `package.json` is the two-member object of delta-03 R11) and ships js-yaml only as the vendored build `dist/vendor/js-yaml/js-yaml.mjs` (`scripts/lib/framework-release/vendor.ts`), which `compileOrganization` already loads for the build. A bare import therefore does not resolve from the cache directory of a version.

Cumulative effect: the archive-content statement of the preamble of delta-04 and its R27 are amended in place (R29), and the R10 closure test is extended to the checker; R17 and R22 of delta-04 are amended in place, for the one sentence that defines "malformed" for a mapping file (R30); R31 is added. Every other requirement and scenario of the parent and of delta-01 to delta-04 is unchanged, in particular R16 to R21 and R23 to R26 and R28 of delta-04, the merge of spec 0199 and the degrade of R22 of delta-04.

## ADDED

**R29 (the archive ships the checker of spec 0199).** The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL list, file by file, exactly the files of the closure of `checkFile` that it does not already ship: under `scripts/lib/model-mappings/`, `check-file.ts`, `nodes.ts`, `pass-grounds.ts`, `pass-guard.ts`, `pass-offerings.ts`, `pass-org.ts`, `pass-projection.ts`, `pass-shape.ts`, `pass-surfaces.ts`, `pass-totality.ts`, `select.ts`, `surface-find.ts`, `types.ts` and `vocab.ts`; under `scripts/lib/yq-accessors/`, `index.ts`, `load.ts` and `render.ts`. `scripts/lib/model-resolve/ladders.ts` is already shipped through `scripts/lib/model-resolve`. The other files of those two directories (`entry.ts`, `pass-selection.ts` and `targets.ts`, and `comments.ts`) are not loaded by `checkFile` and SHALL NOT be listed, so the archive holds no module of the CrewRig repository beyond that closure. In a run from the extracted archive (the version root of a two-root run), the checker SHALL obtain js-yaml from the vendored build of the version root (`dist/vendor/js-yaml/js-yaml.mjs`, the one `compileOrganization` loads) and SHALL NOT depend there on a bare `js-yaml` specifier, on a `node_modules` directory, or on any file outside the version root, so that it runs from `~/.crewrig/versions/<version>/` under any ancestor `package.json` (delta-03 R11). In a checkout run, including the `check-model-mappings` gate of CI (`scripts/check-model-mappings.ts`), js-yaml SHALL keep resolving as it does today, and the checker's behavior and results SHALL be identical in both runs. The checker's behavior and its results SHALL otherwise be those of the original, unchanged: this delta authorizes no change to a pass, a message or a rule of spec 0199, only how js-yaml reaches the module that reads the file. The closure check of R10 SHALL cover the checker: a test SHALL run `checkFile` from an archive built from the manifest alone, with no `node_modules` anywhere above the extracted version, on one valid file and on one refused file, and SHALL assert that every shipped file of the two lists above has all its imports resolved within the archive, failing on any missing file or unresolved import.

**R30 (what "malformed" means for a mapping file, and what is left to the merge).** A file `model-mappings/<target>.org.yml` of the organization directory SHALL be malformed under R17 of delta-04 when, and only when, (a) its name is not one of the four targets `claude`, `gemini`, `copilot` and `antigravity` (the filename rule of R22 of delta-04, kept), or (b) `checkFile(file, target, true, fail)` reports at least one failure through `fail`, or (c) it throws, the call being made on that file alone with `isOrg` set to true and no merge performed, so that the failure is the one spec 0199 gives a lone organization file. The second channel is a `ModelMappingsError` that `checkFile` raises for a document the reader refuses outright (`check-file.ts:26`: a multi-document file, an unknown tag, a duplicate key), for any error inside a pass (`check-file.ts:50-51`, which wraps what is not already a `ModelMappingsError`, a non-integer rank raised by `select.ts:45` among them) and for the readers of `nodes.ts` (`:50`, `:61`); a file that only fails to parse as YAML is reported through `fail` (rule A0), not thrown. The preflight of R17 SHALL print each failure that `checkFile` reports and the message of an exception that it throws, in the form the original prints it and with the file named, and SHALL end the command with code 1 before any write, as R17 says; an exception SHALL NOT escape the preflight as an unhandled error or a stack trace. The merge itself is unchanged: once a file passes the preflight, the merge of spec 0199 runs as R22 of delta-04 says, with its own handling of what it cannot use (the degrade of `mappingInForce` and the fallbacks of spec 0250 R20), and the preflight SHALL NOT add a test of the merged result. An absent file, or one that holds nothing but comments or an empty mapping that `checkFile` accepts without failure or exception, SHALL follow R17 of delta-04 (the absent case, or a valid file that declares nothing).

**R31 (internal surfaces, and what is unaffected).** The files of R29, the checker's functions and the way js-yaml reaches it are internal modules of the archive: they are not a public surface of spec 0288 R12, they carry no SemVer promise, and ADR-0022 *Public surfaces* gains no row for them (R13 and R27 of delta-04 are otherwise unchanged). The exclusions of spec 0288 delta-04 R34 are unaffected: the files of R29 hold no role or lifecycle skill or agent and no organization-owned file, and the archive stays free of any file under `artifacts/community/` and `artifacts/org/` (R18 of delta-04) and of the framework's own `config/ORGANIZATION.md` and `config/TOOLS.md` (R10).

### Scenario "a refused mapping file is reported by the original checker"

```text
Given an organization directory whose `model-mappings/claude.org.yml` is valid YAML that spec 0199 refuses (for instance a duplicated rank), and a version root extracted from an archive built from the manifest alone, with no `node_modules` above it
When  the user runs `node crewrig build`, then `node crewrig setup --cli claude`
Then  each command exits 1 naming `model-mappings/claude.org.yml` and printing the failure that `checkFile` reports for it, nothing is written (the `.gitignore` of R7 and the `dist/` of a previous build unchanged), and no message says that a module or `js-yaml` could not be found.
```

### Scenario "a file that makes the checker throw is refused, not crashed"

```text
Given an organization directory whose `model-mappings/claude.org.yml` is a two-document YAML file (a second run: a file with an unknown tag; a third: an offering whose rank is not an integer), and the same archive
When  the user runs `node crewrig build`, then `node crewrig setup --cli claude`
Then  each command exits 1 naming the file and printing the message that `checkFile` throws for it, with no stack trace, and nothing is written.
```

### Scenario "a valid mapping file passes and the merge is unchanged"

```text
Given an organization directory whose `model-mappings/claude.org.yml` declares one override that `checkFile(file, "claude", true, fail)` accepts, and the same archive
When  the user runs `node crewrig build`
Then  the preflight reports no failure for it, the merge of spec 0199 applies the override to the components compiled from the organization directory exactly as before this delta, and the exit code is 0.
```

### Scenario "the filename rule is kept"

```text
Given a file `model-mappings/claud.org.yml` (a misspelling) with valid content
When  the user runs `node crewrig build`
Then  it exits 1 naming the file and the four valid targets, and `checkFile` is not called on it.
```

### Scenario "the checkout resolves js-yaml as before"

```text
Given a checkout of the repository, with its `node_modules`
When  `task check-model-mappings` (the CI gate) runs on the committed mapping files
Then  it resolves js-yaml as it did before this delta and reports exactly the results of the run before this delta.
```

### Scenario "the checker runs from the archive alone"

```text
Given an archive built from the manifest alone, extracted under a cache directory whose ancestors hold a `package.json` declaring "type": "commonjs" and no `node_modules`
When  `checkFile` is run on a valid and on a refused file
Then  it returns no failure for the first and the original failure for the second, and no import fails.
```

## MODIFIED

### Delta-04 preamble, the archive-content sentence

Original sentence:

```text
The archive content of R10 changes in two ways only: it gains the `artifacts/library/` sources (R22, R27), and a module this delta adds under `scripts/lib/` that a command loads is shipped (R27). The excluded role and lifecycle skills and agents of spec 0288 delta-04 R34 stay excluded.
```

Replacement:

```text
The archive content of R10 changes in three ways only: it gains the `artifacts/library/` sources (R22, R27), the files of the closure of the checker of spec 0199 under `scripts/lib/model-mappings` and `scripts/lib/yq-accessors` (delta-05 R29), and a module this delta adds under `scripts/lib/` that a command loads is shipped (R27). The excluded role and lifecycle skills and agents of spec 0288 delta-04 R34 stay excluded.
```

### Delta-04 R27, the manifest sentence

Original sentence:

```text
The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the `artifacts/library/` sources, which R22 compiles; the archive-closure check of R10 SHALL cover them.
```

Replacement:

```text
The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the `artifacts/library/` sources, which R22 compiles, and the files of the closure of `checkFile` under `scripts/lib/model-mappings` and `scripts/lib/yq-accessors` (the list of delta-05 R29), which the preflight of R17 and R30 of delta-05 needs; the archive-closure check of R10 SHALL cover them.
```

### Delta-04 R22, the malformed-file sentence

Original sentence:

```text
A file that is not valid YAML, or whose structure spec 0199 refuses, SHALL be malformed under R17 naming the file.
```

Replacement:

```text
A file `model-mappings/<target>.org.yml` SHALL be malformed under R17 as R30 of delta-05 defines: refused by `checkFile(file, target, true, fail)` on that file alone (a failure it reports or an exception it throws), or named after none of the four targets. The sentence of R22 that follows it, on a name that is none of the four targets, is kept as the filename rule of that definition.
```

### Delta-04 R17, the malformed case

Original text:

```text
Present and malformed (R20 to R23 define malformed for each file)
```

Replacement: the text is kept; for `model-mappings/<target>.org.yml` the definition of malformed is that of R30 of delta-05, and the failures printed are those of the original checker.

## REMOVED

(none)
