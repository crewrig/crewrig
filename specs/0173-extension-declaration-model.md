---
id: "0173"
slug: extension-declaration-model
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1004
version: 2.0.1
---

# Extension declaration model and shared render and drift pipeline

## Intent

An extension author declares everything an extension offers — its identity and
each declaration subject: commands, skills, agents, hooks, MCP servers, context
— exactly once, in one generic root manifest, and every file a specific
command-line tool consumes is produced from that single declaration: committed
next to its source for the tool that reads the extension tree in place,
ephemeral for the tools that build a plugin. A file named after a command-line
tool is always a build output, never a hand-maintained source, and one guard
proves on every change that each committed generated file still matches its
declaration. Where a well-formed declaration has no counterpart on a target
tool, the absence surfaces as a build warning and a durable, diff-reviewable
gap record — never as a silent omission and never as a broken build. This
first sub-spec of the issue #725 redesign (second child family of the spec
0041 lifecycle) fixes the declaration model and the shared machinery; the
per-subject vocabularies plug in behind it.

## Requirements

1. **(Single generic root manifest)** An extension SHALL declare its entire
   cross-CLI surface in exactly one generic root manifest, `extension.json`,
   at the extension root, and each declaration subject — commands, skills,
   agents, hooks, MCP servers, context — SHALL be declared as a generic
   top-level section of that manifest, never inside a per-CLI section.
2. **(Irreducible per-CLI remainder)** A per-CLI top-level section of the root
   manifest SHALL carry only keys that pass the irreducibility test of
   requirement 3; a key whose meaning generalizes across command-line tools
   SHALL live in a generic section.
3. **(Normative irreducibility test)** A manifest key SHALL be admissible in a
   per-CLI section only when it is irreducible: the concept it configures
   exists on that one command-line tool alone, or its value cannot be derived
   from the generic sections, the extension's identity, or knowledge the
   render already holds about the target tool. A per-CLI key that fails the
   test SHALL be rejected as a manifest validation error, so per-CLI sections
   do not re-accrete.
4. **(A CLI-named file is a build output)** A file inside an extension source
   tree whose name designates a specific command-line tool SHALL be a build
   output produced from the declarations, never a hand-authored source, and SHALL
   NOT be committed on the primary branch. A committed, hand-authored file of
   that shape whose subject is a declaration subject this spec does not yet
   generalize SHALL remain admissible until that subject's sub-spec lands —
   mirroring the interim this spec grants to per-CLI manifest keys in its *Out
   of scope* — and the capability of requirement 10 SHALL NOT charge it while the
   interim holds; requirement 4 binds it from the moment that sub-spec lands.
5. **(Enablement follows presence)** The generic schema SHALL NOT carry a
   subject enablement toggle: a declaration subject SHALL be enabled solely
   through the presence of its generic top-level section, an absent section
   SHALL mean the subject is absent, and subject-scoped options SHALL live
   inside the subject's own section. The current `components.*` toggle block
   SHALL NOT survive in the generic schema, and an extension declaring no
   subject at all SHALL remain valid, rendering only its per-CLI manifests.
6. **(Shared render pipeline)** One shared render entry point SHALL walk an
   extension's declarations and produce every CLI-native file for all four
   supported command-line tools — Claude Code, Gemini CLI, GitHub Copilot
   CLI, and Antigravity CLI — and the addition of a new declaration subject
   SHALL NOT require a second entry point or a second drift guard.
7. **(Ephemeral dispatch, delivery by publication)** The pipeline SHALL
   dispatch every output, for every target tool, to one form only: an ephemeral
   build output written into a build directory outside the committed source tree.
   For the tool that loads the extension tree in place, the build directory SHALL
   hold the complete installable tree — the rendered files together with every
   file the source tree carries — and that tool's adopters SHALL be served
   through the delivery paths of requirement 20 rather than through a committed
   rendered file.
8. **(Validation failure versus mapping gap)** The pipeline SHALL distinguish
   a manifest validation error — a malformed declaration or an inadmissible
   per-CLI key, which SHALL fail the build — from an unmappable declaration —
   a well-formed declaration with no expressible counterpart on a declared
   target tool, which SHALL follow the policy of requirement 12 and SHALL NOT
   fail the build.
9. **(Built Gemini manifest)** `gemini-extension.json` SHALL be a build output
   derived from the generic root manifest and SHALL NOT be committed on the
   primary branch, and a committed instance of it — hand-authored or a copied
   render — SHALL fail the capability of requirement 10.
10. **(No-committed-generated-output guard, one CI capability)** A single
    check mode SHALL assert, for every extension, that (a) no file of the
    generated output class is committed anywhere in the extension's source tree,
    (b) a fresh render of the extension's declarations succeeds, and (c) that
    render produces exactly the file set the declarations declare — no declared
    output missing, no undeclared output produced. It SHALL fail while naming each
    offending file or extension, and SHALL run as exactly one
    continuous-integration capability covering every extension and every subject
    later introduced. The capability SHALL be non-vacuous: committing a file of
    the generated output class, and a render that omits a declared output, SHALL
    each turn it red.
11. **(Version lockstep preserved on the built manifest)** The built
    `gemini-extension.json` SHALL declare the same version as the extension's
    single authoritative version declaration at the moment it is rendered, and the
    lockstep assertion SHALL be made against the built manifest — at release time
    included, so that a release-time version bump yields a built manifest that
    agrees with the authoritative declaration. The assertion SHALL be
    non-vacuous: a built manifest whose version disagrees with the authoritative
    declaration SHALL fail it. The change that realizes this requirement SHALL
    carry that assertion, because the existing manifest-version guard's
    committed-sibling arm (spec 0044) goes silent for `gemini-extension.json` the
    moment the file stops being committed, and a property that is merely unchecked
    SHALL NOT be reported as green.
12. **(Unmappable-declaration policy)** A well-formed declaration with no
    expressible counterpart on a declared target tool SHALL produce a build
    warning and an entry in a generated gap report; it SHALL NOT fail the
    build and SHALL NOT be dropped silently.
13. **(Durable gap inventory, declared not generated)** The gap inventory
    SHALL be a hand-authored, committed declaration of the gaps an extension's
    maintainers have accepted, and the render SHALL emit the gap set it actually
    observes as a build output. The capability of requirement 10 SHALL compare the
    emitted set against the committed declaration and SHALL fail while naming
    every gap observed but undeclared and every declared gap no longer observed,
    so the inventory stays reviewable in diffs rather than ephemeral in logs. An
    extension whose declarations all map on every target SHALL declare no gap. The
    render itself SHALL still warn and SHALL NOT fail, per requirement 12: the
    comparison is an assertion of the requirement 10 capability, not a render
    outcome.
14. **(Path form pinned with evidence from the built tree)** The built
    `gemini-extension.json` SHALL carry path values in the one form the target
    tool demonstrably resolves when loading an extension installed from a rendered
    build tree, and that form SHALL be pinned with recorded evidence obtained from
    the installed tool against a rendered tree installed from a local path, before
    the first built manifest is delivered through any path of requirement 20.
15. **(Commands conformance proof, build against build)** The commands subject
    SHALL be produced through the shared pipeline with outputs unchanged relative
    to the current render, proved by comparing the tree the pipeline builds
    against the tree the pre-change render produces from the same declarations —
    byte-identical for the in-place tool's command form, identical for the
    plugin-side renders. No committed command form serves as the baseline, since
    the companion amendment of spec 0042 de-commits it. Any command declaration a
    target tool cannot express SHALL be recorded through the requirement 12 policy
    rather than silently omitted.
16. **(Orphan manifest removed)** The skeleton's unconsumed Copilot manifest
    file, `extension-skeleton/base/.github/copilot/extension.json`, SHALL be
    removed, and any future native Copilot manifest surface SHALL be delivered
    as a generated output under requirement 4, never as a restored
    hand-authored file.
17. **(Documentation co-maintenance)** The change that realizes requirements 1
    through 22 SHALL update, in the same change, the extension format
    documentation; the CLI-matrix rows describing the extension build scripts, the
    per-CLI manifests, and the extension install and link task surface; the layer
    classification of generated extension outputs, recording that the class is
    produced into a build directory and committed nowhere; and the supported and
    unsupported delivery paths of requirements 20 and 21 — so the documented model
    and the enforced model do not drift.
18. **(A generated output is a build output)** Every generated output SHALL be a
    build output produced into an extension's build directory; no generated output
    SHALL be committed on the primary branch for any command-line tool.
19. **(The requirement 10 capability)** Every reference in this spec to "the
    drift guard of requirement 10" or "the capability of requirement 10" SHALL be
    read as a reference to the single continuous-integration capability that
    requirement 10 defines, and no such reference SHALL be read as reinstating a
    comparison against a committed generated output.
20. **(Supported delivery paths for the in-place tool)** The rendered tree for
    the command-line tool that loads an extension in place SHALL reach an adopter
    through exactly one of three paths, and through no other: a versioned release
    artifact carrying the rendered tree, which SHALL be the default operating mode
    for an install; the project's own extension install script, installing the
    rendered tree from the build directory; or a development link pointed at the
    build directory through a dedicated task of the project's extension task
    surface, which SHALL be documented as a debugging path and SHALL NOT be
    presented as an install path.
21. **(Documented unsupported native path)** An extension install performed by
    the target tool's own install command directly against the project's primary
    branch SHALL be documented as unsupported, with the maintainer decision of
    2026-08-23 recorded as the evidence for the choice, and no requirement of this
    spec SHALL be read as obliging that path to work.
22. **(Release-side boundary)** The render SHALL emit into the build directory a
    tree complete enough to be installed or packaged with no second render, so
    that publication is a packaging step; the publication of that tree as a
    versioned release artifact and the install-from-release experience SHALL be
    specified by the migration sub-spec S5 (issue #1008) rather than here. This
    spec SHALL NOT foreclose that specification, and S5 SHALL NOT omit it.

## Scenarios

**Scenario:** One declaration yields every CLI-native file

```text
Given an extension declares its whole surface once in the generic root manifest
When  the shared pipeline renders the extension
Then  every output lands in a build directory outside the committed source tree
And    the build directory holds a complete installable tree for the tool that
      loads an extension in place
And    the committed source tree gains no generated file
```

**Scenario:** The commands re-route is behavior-preserving

```text
Given the reference extension's commands are declared in the generic manifest
When  the generalized pipeline renders the commands subject
Then  the Gemini command files it builds are byte-identical to the ones the
      pre-change render builds from the same declarations
And    the plugin-side command renders are identical to the previous render
```

**Scenario:** The generated manifest stays version-locked across a release

```text
Given gemini-extension.json is built from the generic root manifest
When  a release bumps the extension's authoritative version
Then  the built manifest declares the new version
And    the lockstep assertion runs against the built manifest and passes
And    it fails when the built manifest and the authoritative declaration
      disagree
```

**Scenario:** A hand edit to a generated manifest is caught as drift

```text
Given gemini-extension.json is a build output committed nowhere
When  a contributor commits a copy of it in an extension source tree and the
      requirement 10 capability runs
Then  the capability fails and names the committed file
And    the failure message points at the delivery paths of requirement 20
      rather than at regenerating a committed file
```

**Scenario:** A reducible per-CLI key is rejected

```text
Given a root manifest carries a per-CLI key whose concept generalizes across
      command-line tools, failing the irreducibility test
When  the pipeline validates the manifest
Then  the build fails with a manifest validation error naming the inadmissible
      key
```

**Scenario:** An unmappable declaration warns and lands in the gap report

```text
Given an extension declares a subject entry with no expressible counterpart on
      one declared target tool
When  the pipeline renders the extension
Then  the build succeeds with a warning
And    the emitted gap set names the declaration and the target
And    the requirement 10 capability fails until that gap is recorded in the
      extension's committed gap declaration
And    nothing is silently dropped
```

**Scenario:** A stale gap entry is drift

```text
Given a committed gap declaration carries an entry the render no longer observes
When  the requirement 10 capability runs
Then  the capability fails and names the stale declared gap
```

**Scenario:** A release artifact carries the rendered tree

```text
Given a versioned release carries the rendered tree of an extension
When  an adopter installs that extension from the release artifact
Then  the tool loads the extension from the rendered tree
And    no file of the generated output class was read from the primary branch
```

**Scenario:** The debugging link points at the build directory

```text
Given a contributor has rendered an extension into its build directory
When  the contributor runs the dedicated development link task
Then  the tool loads the extension from the build directory
And    the task is documented as a debugging path and not as an install path
```

**Scenario:** A native install against the primary branch is unsupported

```text
Given an adopter points the target tool's own install command at the project's
      primary branch
When  the tool fetches the extension source tree
Then  the extension lacks the files that tool needs, because none is committed
And    the documentation names that path as unsupported, cites the maintainer
      decision as its evidence, and names the supported paths instead
```

**Scenario:** An interim hand-authored context file is not charged

```text
Given an extension commits a hand-authored context file whose name designates a
      specific command-line tool, for a declaration subject no sub-spec has
      generalized yet
When  the requirement 10 capability runs
Then  the capability passes
And    the file stays outside the generated output class
```

## Out of scope

- The hook, MCP-server, and context declaration vocabularies and their
  translators — sibling sub-specs S2/S3/S4 of the issue #725 decomposition.
  This spec fixes where subjects are declared and how their outputs are
  dispatched and guarded, not what each subject's declaration says. Existing
  per-CLI manifest keys belonging to those not-yet-generalized subjects
  remain readable until their sub-spec lands; the irreducibility test binds
  them from that point on.
- Per-subject instantiation of the gap policy — which hook events, MCP
  fields, or context divergences are unmappable on which tool — S2/S3/S4.
- Full skeleton and reference-extension migration, the clean-break removal of
  the previous manifest shape, the migration tooling, and the removal of the
  dual-shape manifest fallback chains in the plugin builds — S5. Until S5
  lands, the previous shape remains readable where the interim requires it. S5
  also owns the publication of the rendered tree as a versioned release
  artifact and the install-from-release experience, per requirement 22: this
  spec's implementation stops at a complete installable tree in the build
  directory, the install script that consumes it, and the debugging link task.
- Re-specification of the release driver and the manifest-version guard for
  the generated-manifest world — the spec 0044 amendment, owned by S5. This spec
  constrains only that the generated manifest stays lockstep-clean
  (requirement 11) under the unchanged driver.
- The extension-authoring documentation surface under `docs/` — S6.
- Workspace- and user-level surfaces: the per-CLI transcript hooks and the
  org MCP declaration channel (spec 0091) — consumed as precedents, not
  modified.
- Any change to the rendering of `artifacts/` components — their
  pivot-to-CLI compilation is unchanged.
- Enforcement on third-party extension repositories — they follow the same
  contract, but continuous-integration enforcement runs in their
  repositories, not this one.
- The four hand-authored context files of the reference extension
  (`extensions/core/hello-world/CLAUDE.md`, `GEMINI.md`,
  `copilot-instructions.md`, `.geminiignore`) and the skeleton's equivalents —
  their subject is the context declaration vocabulary of sub-spec S4 (issue
  #1007). They stay hand-authored and committed under the requirement 4 interim
  until S4 lands, and the requirement 10 capability does not charge them.

## Open questions

- [GROUNDING:] The two reference-extension manifests disagree on the MCP path
  form today (`extensions/core/hello-world/extension.json` carries
  `${extensionPath}/dist/index.js`; the hand-maintained
  `gemini-extension.json` carries `dist/index.js`) — the exact ambiguity
  requirement 14 exists to close. Resolved in-spec: requirement 14 mandates
  the evidence probe that pins the correct form before the first generated
  manifest is committed; the interim hand-alignment of the drifted value
  belongs to the standalone fix ticket S0 of the issue #725 decomposition,
  not to this spec.
- [GROUNDING:] Observed toggle usage diverges from the drafted requirement 5:
  `components.hooks` is read by no script, while
  `components.{commands,skills,agents}` options (`enabled`, `location`,
  `convertToSkills`) are read by the three plugin build scripts. Resolved
  in-spec: requirement 5 relocates the read, subject-scoped options into each
  subject's generic section and requirement 15 pins the relocation as
  behavior-preserving; the dead `components.hooks` toggle disappears with the
  block.
