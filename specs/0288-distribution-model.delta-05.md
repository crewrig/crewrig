---
id: "0288"
slug: distribution-model
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2243
version: 1.5.0
---

# Distribution model and release-branch regime (parent spec of epic 1822)

## ADDED

Intent of this delta. Owner decisions of 2026-12-10 (issue #2243), prompted by the co-maintainer's test of an organization repository: "how do I write my skills and agents, is there no particular format?". Dated record, read on `release/1822-distribution` at the head of PR #2241: `artifacts/FORMAT.md` is neither in the framework archive (`scripts/lib/framework-release/manifest.txt`) nor scaffolded by `init`, and the template README gives only a minimal front matter, so an organization author has no reference for what `build` accepts in `artifacts/org/`. This delta ships two things to organization repositories. First, a format reference: an organization-author version of `artifacts/FORMAT.md`. It covers what `build` validates for `artifacts/org/`: the universal fields, the per-CLI overrides, `metadata.model`, `metadata.tools`, the resource subfolders of a skill and the build outputs. It leaves out what only the CrewRig repository uses: the section *Provenance & Forks* with its subsections (placeholder resolution, the forking workflow, the generated markers of extension skills and agents, the version semantics and the components without a provenance block), the `artifacts/core/...` and `artifacts/community/...` paths, and the parts of *Parser Requirements* that concern the CrewRig extension builders. It is generated from the same source as `artifacts/FORMAT.md`, so that the field rules have one source, and it is self-contained (the constraint of #2235, R32; R38 (d) defines the rule). The kept sections of `artifacts/FORMAT.md` today still cite CrewRig repository files (`docs/model-mapping-format.md`, `scripts/check-agent-profiles.ts`, `docs/cli-matrix.md`, headings under `artifacts/core/skills/`), so omitting whole sections is not enough to make the reference self-contained. Second, one authoring skill, not one skill per component type, with one reference per type, each derived from or pointing into the format reference, that guides the author, scaffolds the component under `artifacts/org/` and ends by running `node crewrig build`. Setup installs it at user scope, like the `init-*` skills, so every colleague has it, not only the author. This delta reverses nothing of delta-04: the authoring skill is not one of CrewRig's role and lifecycle skills, since it depends on no CrewRig repository file; and the closed set of delta-04 R34 needs a delta-spec of this spec to ship a new core skill, which this is. This delta designs neither the skill (its name, triggers, reference split and scaffold) nor the generation mechanism of the reference: R35 sends both to the sub-spec of WP15 (P-authoring, #2237).

Cumulative effect on the parent: the P-authoring bullet of R32 and R34 are amended in place below; R38 is added. No other requirement changes. The `standard` tier covers only the implementation of this delta, the edits to `docs/distribution-parity-matrix.md`. Version: MINOR (`1.4.0` to `1.5.0`), because the change is additive and no in-flight implementation is invalidated: the WP15 sub-spec is not written and nothing ships the reference or the skill yet.

**R38 (the format reference and the authoring skill: constraints).** (a) The archive SHALL ship an organization-author format reference, generated from the same source as `artifacts/FORMAT.md`; it SHALL cover what `build` validates for `artifacts/org/` and SHALL NOT carry the CrewRig-repository sections named in the Intent. It SHALL be versioned with the pin: after a pin bump it describes the format of the pinned version. `init` SHALL NOT copy it into the organization repository, so the pinned archive is its only copy and cannot go stale in the repository. (b) The archive SHALL ship exactly one authoring skill, with one reference per component type that `build` accepts for the organization tier (whether `command` is among them is left to the WP15 sub-spec, which reads spec 0315 R5 and R6); a type that a later work package adds (P-overlays, P-hooks) adds a reference to that skill and no second skill. Its scaffold SHALL place the component under `artifacts/org/`, and its last step SHALL run `node crewrig build` and report the result: a component that `build` rejects SHALL be reported with the build's own message and SHALL NOT be presented as done. (c) `setup` SHALL install the skill at user scope, as it does the `init-*` skills, for every colleague of the organization directory. (d) The format reference and the skill (its `SKILL.md` and its per-type references) SHALL be self-contained under one rule over three classes of path. A path of the organization directory (`artifacts/org/...`, `crewrig.pin.json`, `crewrig.config.toml`, `config/...`, the build output `dist/`) is allowed, since the author writes to it. A CrewRig repository path (`docs/`, `specs/`, `AGENTS.md`, ADRs, `artifacts/core/...`, `artifacts/community/...`, `scripts/...`) is not allowed anywhere in the text, in a kept section or elsewhere. A path internal to the archive is allowed only when it exists in the pinned archive. (e) When `artifacts/org/` does not exist yet in the directory, the skill SHALL create the path it needs and go on, and SHALL NOT stop on its absence. When the format reference cannot be found in the pinned archive, the skill SHALL say so and name the pin to check, and SHALL NOT write the component from memory. (f) The implementation of WP15 SHALL carry an automated check that the fields and their types that the reference documents match what `build` validates for `artifacts/org/`, and that check SHALL fail CI on divergence. (g) The per-type references of the skill SHALL be derived from the format reference or point into it: the field rules have one source, and the skill SHALL NOT carry a second hand-written copy of them. (h) An organization author SHALL be able to read the format reference without an assistant, by a route the WP15 sub-spec chooses (a launcher command, a printed path or a rendered copy in `dist/`), with no copy committed by `init`; when the route finds no reference for the pin, it SHALL say so and name the pin.

**Scenario:** An author asks the assistant to create an agent

Given an organization directory pinned to a release that carries this delta, set up by `node crewrig setup --cli claude`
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

Given an organization directory pinned to a release that carries this delta
When the author uses the route the sub-spec chose (R38 (h))
Then the format reference of the pinned version is shown, and `init` has committed no copy of it.

**Scenario:** A colleague has the skill after setup

Given an organization directory pinned to a release that carries this delta, and a colleague who did not author any component
When the colleague runs `node crewrig setup --cli claude`
Then the authoring skill is installed at user scope, as are the `init-*` skills, and the colleague can ask the assistant to create a skill without an extra step.

**Scenario:** The organization directory has no `artifacts/org/` yet

Given an organization directory with no `artifacts/org/`
When the author asks the assistant to create a skill
Then the skill creates the path it needs, writes the skill, and runs `node crewrig build` (R38 (e)); the absence of the directory is not an error.

## MODIFIED

### R32 (P-authoring bullet)

The bullet gains the format reference and the authoring skill in its scope. Every other part of R32 (as delta-03 and delta-04 left it) is byte-identical.

Original bullet:

```text
- **P-authoring, organization-author tooling.** Quality lint, description-length, version and metadata guards and skill evals for organization artifacts; the community-to-organization promotion flow; the pricing command that gives `model-prices.org.json` an effect. A new sub-spec; amends spec 0315 by delta.
```

Replacement bullet:

```text
- **P-authoring, organization-author tooling.** Quality lint, description-length, version and metadata guards and skill evals for organization artifacts; the community-to-organization promotion flow; the pricing command that gives `model-prices.org.json` an effect; the organization-author format reference and the authoring skill, which the sub-spec designs under R38 (name, triggers, reference split, scaffold and the generation of the reference). A new sub-spec; amends spec 0315 by delta.
```

### R34 (parity bar, owner decisions and excluded rows)

Two changes in the R34 paragraph as delta-04 left it: the closed-set sentence records that this delta ships the authoring skill, and the sentence on what colleagues keep receiving gains the authoring skill and the format reference. Every other sentence, and the list of excluded rows, are byte-identical.

Original sentences:

```text
A core skill or agent added later is excluded too, unless a delta-spec of this spec ships it, so the set stays closed. Colleagues SHALL keep receiving everything the archive ships today, the `library` tier and the `init-*` skills of `scripts/lib/framework-release/manifest.txt`, and the archive SHALL NOT drop any of them; `init-expertise` is a configuration skill, not one of CrewRig's role and lifecycle skills, and SHALL be shipped alongside them.
```

Replacement sentences:

```text
A core skill or agent added later is excluded too, unless a delta-spec of this spec ships it, so the set stays closed; delta-05 of this spec ships one such skill, the authoring skill of R38. Colleagues SHALL keep receiving everything the archive ships today, the `library` tier and the `init-*` skills of `scripts/lib/framework-release/manifest.txt`, and the archive SHALL NOT drop any of them; `init-expertise` is a configuration skill, not one of CrewRig's role and lifecycle skills, and SHALL be shipped alongside them. Colleagues SHALL also receive the authoring skill, installed at user scope by `setup` like the `init-*` skills, and the organization-author format reference, which the archive ships and `init` does not copy (R38).
```

## REMOVED

(none)

The matrix: the implementation pull request of this delta-spec SHALL add to `docs/distribution-parity-matrix.md` two rows, `authoring-format-reference` and `authoring-skill`, each `open` with owner WP15 (#2237) named in `evidence`, and SHALL flip this delta-spec to `status: implemented`, as R33 requires of the pull request that implements a matrix delta. A row stays `open` until the pull request that ships the reference or the skill, with its mode-B check, flips it (R33, R36 (d)).

The out-of-scope list of the parent and of earlier deltas is not edited. Added out of scope, for this delta:

- The name, triggers, reference split and scaffold of the authoring skill, and the way the format reference is generated: the sub-spec of WP15 (R35).
- The choice of the human route of R38 (h) and of the mechanism of the check of R38 (f): the sub-spec of WP15.
- Shipping the format reference by a copy that `init` writes, or an authoring skill for each type: both refused by the owner decisions above.
- The interim pointer of the template README to `artifacts/FORMAT.md` at the pinned tag (#2242): a separate ticket.
- Authoring skills for P-overlays and P-hooks types: they add a reference to the same skill when those packages ship their formats.

Open questions: none.
