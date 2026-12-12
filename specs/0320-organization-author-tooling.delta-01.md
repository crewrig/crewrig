---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 1.1.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

Delta 01 of [spec 0320](0320-organization-author-tooling.md), raised by the cold plan seat of issue #2237 (finding v1-F1, class `spec`). Pointers read at `origin/release/1822-distribution` @ `9796a2c6` on 2026-12-11.

Evidence. Spec 0320 R6 compares the fields the reference documents with "what `build` validates", and R10 (d) with its scenario "The build rejects what the skill wrote" has the skill report a component that `build` rejects for a missing required universal field. `artifacts/FORMAT.md` *Validation Rules* 1 to 3 and its *Universal Fields (required)* table do say that `name`, `description`, `type` and a non-empty body are required. `build` does not enforce them. `componentName` in `scripts/lib/build-components/tiers.ts` answers a missing `name` with `Warning: <file> missing 'name' field, skipping` and exit 0; no module under `scripts/lib/build-components/` reads `type`, and `emit-skills.ts`, `emit-commands.ts` and `emit-agents.ts` read `description` and the body without refusing an absent one. What `build` refuses with exit 1 is a `name` that is a `..` segment or holds a control character (`componentName`), a `metadata.tools` value outside the vocabulary (`agent-tools.ts`), two components that claim one landing zone (`collisions.ts`, *Validation Rules* 6) and a malformed placeholder configuration (`config.ts`). The quality lint of fork mode (`scripts/lib/skill-quality/text-rules.ts`, `frontRules`) does report a skill whose `name` is malformed or differs from its directory and a missing or empty `description`; no check reports an agent or a command with no `description`, no `type` or an empty body. As written, the divergence check of R6 would fail on its first run on `type`, `description` and the body, and the scenario of R10 (d) could not pass.

Decision (the coordinator, on behalf of the owner, 2026-12-11): `build` keeps its behaviour and its outputs, so no existing organization repository breaks. The reference says what `build` does, the check of R6 compares what `build` reads or validates, and the place where the rules of the format are enforced for an author is the authoring skill and `author check`, not `build`. The source `artifacts/FORMAT.md` is not made wrong for a checkout: its text stays as it is, and the generated reference carries replacement text (R3) where the two readings differ.

Cumulative effect: R6 and R10 (d) are amended in place below, with the scenario of R10 (d); four requirements are added, R20 to R23. Spec 0288 delta-05 R38 (f) is read with the amended R6 (R23); no requirement of spec 0288 is edited. Every other requirement and scenario of spec 0320 is unchanged, in particular R3 (the markers), R5, R11 to R13 and R19. Version: MINOR (`1.0.0` to `1.1.0`): additive and narrowing, and nothing of the implementation exists yet. The `small` tier covers only the edits this delta makes in spec 0320's own text; the implementation stays in the pull requests of 0320 R19.

## ADDED

**R20 (the reference says what `build` enforces).** For each rule of *Validation Rules* of `artifacts/FORMAT.md`, the generated reference SHALL state, by replacement text (R3) in that source and not by editing the rule for the checkout, whether `build` enforces it, with this content at the least. `build` refuses with exit 1: a `name` that is a `..` segment or holds a control character; a `metadata.tools` value outside the vocabulary of the format; two components that claim one landing zone (rule 6). `build` skips with one warning and exit 0 a component with no `name`. `build` does not read `type`, and reads `description` and the body without refusing an absent or empty one. The reference SHALL then say that rules 1 to 3 (`name`, `description`, `type`, a non-empty body) are rules of the format that an author follows, which the authoring skill applies and `author check` reports in part (R12 (b): for a skill, a malformed `name`, a `name` that differs from its directory, and a missing or empty `description`); it SHALL say that no check reports an agent or a command with no `description` or `type` or with an empty body, until a later delta adds one (open question 1). The source text of those rules in `artifacts/FORMAT.md` SHALL NOT change for the checkout reading. The markers of R3 therefore carry a second kind of replacement text beside the CrewRig-repository citations they replace: statements about what `build` does; R3 is read with this clause.

**R21 (a component that `build` skips is not done).** The skill of R10 SHALL read the output of the `node crewrig build` it ends with, and a component that `build` rejects (exit 1) or skips with a warning (the warning that names the component's file) SHALL be reported with the build's own line and SHALL NOT be presented as done; the skill SHALL help correct it and run `build` again. A build that exits 0 with no line naming the component's file is the only success the skill reports.

**R22 (the per-field marking, and the form the check reads).** (a) *Which tables.* A field table is a Markdown table whose header row begins with the cell `Field` or `Key` followed by the cell `Type`. In `artifacts/FORMAT.md` there are four: the universal fields, the `claude:` section, the `metadata.model` axes and the `tuning` keys; every other table (the output locations, the tool classes, the resource subfolders, the version bumps) is not a field table, and the generator and the check ignore it. (b) *The marker.* Each field table of the source SHALL be preceded, a blank line allowed between, by one marker comment `<!-- org-format: fields prefix=<path> not-read=<key>,<key> -->`, invisible when rendered; `prefix` is the dotted path under which the table's keys sit (`claude`, `metadata.model`, `metadata.model.tuning`; absent for the top level), and `not-read` lists the keys that `build` does not read (`type` in the universal table); both are optional. The generator SHALL fail naming the table when a field table has no marker. (c) *The generated form.* For a marked table the generator SHALL write the header `Field`, `Type`, `Read by build`, then the table's other columns; each row's first cell becomes the full path in backticks (the prefix, a dot and the source key, or the key alone with no prefix), the `Type` cell is copied, and `Read by build` is `no` for a listed key and `yes` for every other. The source table, and so the checkout's reading, is unchanged. (d) *Fields with no source table.* The fields that the source documents only in prose or in a YAML example (the entries of `metadata.provenance`, `metadata.tools`, and any other field in the inventory that no table lists, such as the optional `license` of a skill) SHALL get their rows from an output-only table, written in the generated form of (c) directly, by replacement text (R3); a field of the inventory that has no row in the generated reference is a divergence. (e) *The inventory and the check.* The inventory of R6 SHALL be a module of `build` that exports, for each field `build` reads or validates, its path and type, and the modules that read or validate a source field SHALL take their field paths from it. The check SHALL read the generated reference only, parse every table whose header begins `Field` or `Key` then `Type`, fail naming the table and the row when such a table lacks the first three columns `Field`, `Type`, `Read by build` or holds a `Read by build` cell other than `yes` or `no`, and compare each row with the inventory, reporting: `yes` with no inventory entry, `no` with an inventory entry, a `Type` that differs from the inventory's, and an inventory entry with no row marked `yes`.

**R23 (how 0288 R38 (f) is read).** Spec 0288 delta-05 R38 (f) requires that the fields and types the reference documents "match what `build` validates". This is a reading and not an amendment: R38 (f) is read with R6 as amended and R22, so that a field the reference marks `Read by build: no` and documents as such is a match, since the reference then says precisely what `build` does; every field marked `yes` SHALL match the inventory in name and type, as R38 (f) requires. R38 (a), that the reference covers what `build` validates, still holds, the reference covering it and the fields `build` does not read. No requirement of spec 0288 is edited by this delta.

**Scenario:** The build skips a component with no name

```text
Given an agent source under `artifacts/org/agents/` with no `name`
When  the skill ends with `node crewrig build`
Then  `build` exits 0 and prints the warning that names the file and says it skips the component; the skill reports that line, does not present the component as done, and helps add the `name`.
```

**Scenario:** The build rejects a name that leaves its folder

```text
Given a skill whose `name` is `..` or holds a control character
When  the skill ends with `node crewrig build`
Then  `build` exits 1 naming the file, the skill reports the build's message, does not present the component as done, and helps correct it.
```

**Scenario:** The check reads the marking of each field

```text
Given the generated reference whose field table marks `type` as `Read by build: no` and `name` as `yes`, and an inventory that lists `name`
When  the divergence check runs
Then  it passes; and when a row marks `type` `yes`, or the inventory gains `type`, or a row's `Type` cell differs from the inventory's, it fails naming the field and which of the four cases it is.
```

**Scenario:** The reference says `build` does not read `type`

```text
Given the generated reference of a release
When  a reader looks up `type` and the *Validation Rules* 1 to 3
Then  the reference says that the format requires them, that `build` does not read `type`, does not refuse an absent `description` or an empty body, and skips a component with no `name` with a warning; and the checkout's `artifacts/FORMAT.md` still reads as before.
```

## MODIFIED

### R6 (reference and build do not diverge)

The check compares what `build` reads or validates, and the reference states, for each field, whether `build` reads it. Every other part of R6 is byte-identical.

Original:

```text
6. **R6 (reference and build do not diverge).** An automated check SHALL fail CI when the fields and field types that the reference documents differ from what `build` validates for the tiers `org` and `community`, in either direction, naming the field and the direction (documented but not validated, validated but not documented). The check SHALL read the documented fields from the field tables of the generated reference and the validated fields from an inventory that the validation of `build` exports and itself reads, not from a second list written for the check. It SHALL run on the source tree and on the generated file of the built archive (0288 R38 (f)).
```

Replacement:

```text
6. **R6 (reference and build do not diverge).** An automated check SHALL fail CI when the fields and field types that the reference documents differ from what `build` reads or validates for the tiers `org` and `community`, in either direction, naming the field and the direction (documented as read by `build` but not read, read by `build` but not documented, documented with another type, documented as not read by `build` but read). The generated reference SHALL give, for each field of its field tables, the type and whether `build` reads it, in the form that R22 fixes, which the check parses; a field of the format that `build` does not read, such as `type`, is documented as such and is not a divergence. The check SHALL read the documented fields from the field tables of the generated reference and the fields `build` reads or validates from an inventory that the modules of `build` which read or validate a source field export and themselves consume (the name check, the provenance, the tool vocabulary, the shared references and the emitters), not from a second list written for the check. It SHALL run on the source tree and on the generated file of the built archive (0288 R38 (f)).
```

### R10 (d) and its scenario (behaviour of the skill)

Clause (d) of R10 and the scenario "The build rejects what the skill wrote" change as follows; every other clause of R10 is byte-identical.

Original clause (d):

```text
(d) end with `node crewrig build` and report its result: a component that `build` rejects SHALL be reported with the build's own message and SHALL NOT be presented as done (0288 R38 (b)).
```

Replacement:

```text
(d) end with `node crewrig build` and report its result as R21 says: a component that `build` rejects or skips with a warning SHALL be reported with the build's own line and SHALL NOT be presented as done (0288 R38 (b)).
```

Original scenario:

```text
Given an agent whose required universal field was removed by the author
When  the skill ends with `node crewrig build`
Then  it reports the build's own message, does not present the component as done, and helps correct it.
```

Replacement: the scenario is replaced by the two scenarios "The build skips a component with no name" and "The build rejects a name that leaves its folder" added above; 0288 delta-05 R38 (b) is unchanged and is read with R21.

## REMOVED

(none)

Out of scope, for this delta: any change to what `build` accepts, refuses or writes, since existing organization repositories must keep building; a check of the universal fields for agents and commands (open question 1); an amendment of spec 0288: its R38 (f) is read with R6 as amended (R23), and its delta-05 scenarios, which assume a build that rejects a missing field, are read with R21.

## Open questions

- [RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] 1. `author check` does not report an agent or a command with no `description`, no `type` or an empty body, and `build` accepts it. Proposal: leave it out of this delta, which changes no behaviour and states the gap in the reference (R20); a later delta of 0320 adds a sixth check of the universal fields (`name`, `description`, `type`, a non-empty body, for the three types) if the owner wants the format enforced for an author, and nothing in this delta prevents it. Alternative: add that check now as R12 (f), which widens the package by one check.
- [RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] 2. Spec 0288 delta-05 holds two scenarios ("The authored component is rejected by the build" and the agent scenario of R38 (b)) that read as if `build` refuses a missing required field. Proposal: no delta of 0288; its requirement R38 (b) says a component `build` rejects is reported, which holds, and 0320 R21 states the case of a skipped component. Its R38 (f) is settled separately, by R23, as a reading. Alternative: a delta of 0288 that restates the scenario.
