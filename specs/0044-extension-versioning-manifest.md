---
id: "0044"
slug: extension-versioning-manifest
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 351
version: 2.0.0
---

# Extension versioning and manifest enforcement

## Intent

An extension skill or agent carries its own version that moves when the
component itself changes, on the same convention `artifacts/` components already
follow, so a contributor reads one uniform bump rule whether they touch an
artifact or an extension component. Separately, the version of a distributable
extension is declared once and the build refuses to let the extension's several
manifests drift apart. This third and final child of the extension artifact
lifecycle closes the versioning gap: today extension components have no bump
discipline and an extension's manifests can silently diverge.

## Requirements

1. **(Independent component version)** An extension skill's or agent's
   `metadata.provenance.version` SHALL track that component's own revisions
   independently of the extension's package version.
2. **(Bump on modification)** A change that modifies an extension skill or agent
   already shipped on the primary branch SHALL bump that component's
   `metadata.provenance.version` in the same change.
3. **(New-component exemption)** A newly introduced extension component SHALL NOT
   bump its `metadata.provenance.version` in-branch; it ships at its initial
   version until merged, mirroring the `artifacts/` version-bump convention.
4. **(Bump guard)** A continuous-integration guard SHALL fail the build when a
   modified upstream-owned extension skill or agent ships without the required
   `metadata.provenance.version` bump.
5. **(Package single source)** The version of a distributable extension SHALL
   have a single authoritative declaration across its manifests.
6. **(Divergence guard, over committed manifests)** A continuous-integration
   guard SHALL fail the build when a committed manifest of an extension declares
   a version divergent from that extension's single authoritative version
   declaration. The guard's scope SHALL follow the set of manifests an extension
   actually commits: a manifest that ceases to be committed SHALL have its arm
   removed from the guard in the same change that de-commits it, rather than
   retained in a form that passes because its subject is absent, and the property
   that arm asserted SHALL be carried by another assertion in that same change. A
   manifest that is not committed SHALL be asserted against the authoritative
   declaration where it is produced, not reported as green where it is absent.
7. **(Documentation co-maintenance)** The change that introduces requirements 2
   through 4 SHALL extend the `AGENTS.md` version-bump convention affected-paths
   list and `artifacts/FORMAT.md` to name the upstream-owned extension tiers, so
   the documented convention and the enforced guard do not drift.
8. **(The Gemini arm is removed, not left silent)** The requirement 6 guard's
   arm over a committed `gemini-extension.json` SHALL be removed in the same
   change that de-commits that file from an extension source tree — the
   implementation of spec 0173 as amended, on issue #1004 — and SHALL NOT be
   retained in a form that passes because its subject is absent. Where an
   extension already commits no `gemini-extension.json`, the obligation is
   discharged by the arm's removal alone and no other change to that extension is
   required.
9. **(The asserted property is carried, not retired)** The property the removed
   arm asserted — that the Gemini per-extension manifest declares the same
   version as the extension's single authoritative declaration — SHALL remain
   asserted with no interval in which nothing asserts it, carried on the built
   manifest by requirement 11 of
   `specs/0173-extension-declaration-model.delta-01.md` and shipped in the same
   change that removes the arm. No change SHALL remove the arm without that
   assertion in place, and the arm's removal SHALL NOT be read as retiring the
   property.
10. **(The `extension.json` arm stands)** The requirement 6 guard's arm over a
    committed `extension.json` SHALL keep its full force: that manifest remains a
    hand-authored, committed source manifest under the declaration model of
    `specs/0173-extension-declaration-model.delta-01.md`, and a committed
    `extension.json` whose version diverges from its extension's authoritative
    `package.json` declaration SHALL fail the build. An extension that commits no
    `extension.json` SHALL NOT be failed on that arm, and its authoritative
    declaration SHALL still be required by requirement 6.

## Scenarios

**Scenario:** A modified extension component bumps its version and passes

```text
Given an extension skill already shipped on the primary branch
When  a change modifies that skill and bumps its metadata.provenance.version
Then  the continuous-integration guard passes for that component
```

**Scenario:** The guard rejects a modified component without a bump

```text
Given an upstream-owned extension skill already shipped on the primary branch
When  a change modifies it without bumping its metadata.provenance.version
Then  the continuous-integration guard fails the build and names the component
```

**Scenario:** A newly added extension component is exempt from the bump

```text
Given a change that adds a brand-new extension skill at its initial version
When  the continuous-integration guard runs against the change
Then  the guard does not require a version bump for the new component
```

**Scenario:** The guard rejects divergent extension manifests

```text
Given an extension whose manifests declare different versions
When  the continuous-integration guard runs against the change
Then  the guard fails the build and identifies the divergent manifest
```

**Scenario:** The guard's scope follows the committed manifest set

```text
Given an extension commits package.json and extension.json, and its
      gemini-extension.json is a build output committed nowhere
When  the manifest-version guard runs
Then  the guard asserts the committed extension.json against the authoritative
      package.json version
And    the guard carries no arm for gemini-extension.json
And    the built manifest's version is asserted by requirement 11 of the spec
      0173 delta instead
```

**Scenario:** A divergent committed `extension.json` still fails

```text
Given an extension commits an extension.json whose version differs from its
      authoritative package.json version
When  the manifest-version guard runs
Then  the guard fails the build and names the divergent extension.json
```

**Scenario:** An arm kept after its subject disappears is a violation

```text
Given a change de-commits gemini-extension.json from every extension source
      tree and leaves the guard's arm over that file in place
When  the manifest-version guard runs
Then  the arm reports no failure because it finds no file to compare
And    no check asserts the Gemini manifest's version lockstep, while the guard
      reports green overall
And    requirement 8 forbids that state: the arm is removed, and requirement 11
      of the spec 0173 delta asserts the property on the built manifest in the
      same change
```

## Out of scope

- The presence of the `version` field in the `metadata.provenance` block —
  mandated by sibling sub-spec 0041-B (spec 0043). This spec governs only the
  field's bump dynamics, not its presence.
- The provenance block schema and the per-CLI metadata carrier — owned by spec
  0043 and spec 0042 respectively; cross-referenced, not re-mandated.
- The choice of which manifest is the single authoritative source for an
  extension's package version — HOW, deferred to this sub-spec's PLAN stage.
- Any change to the `artifacts/` version-bump convention itself — it is the
  template this spec mirrors, not a target of change beyond the affected-paths
  list extension in requirement 7.
- The extension release and tagging mechanism (semantic-release driver) — it
  consumes the package version and is unchanged by this spec.
- Re-specifying the manifest-version guard as a whole, and the release driver
  that writes an extension's next version back into each of its manifests at
  release time — the migration sub-spec S5 (issue #1008), where this spec's own
  *Out of scope* already places the release and tagging mechanism. Requirements 8
  through 10 remove one arm of one guard; they neither restate the guard nor
  re-specify which manifests the release driver writes.
- Where the built `gemini-extension.json` gets its version, and the shape of the
  assertion made against it — requirement 11 of
  `specs/0173-extension-declaration-model.delta-01.md`. Cited here as the
  property's carrier, not re-mandated here.

## Open questions

- [GROUNDING:] The bump guard (requirements 2-4) assumes extension skills and
  agents carry a `metadata.provenance.version` field; that field is delivered by
  spec 0043's implementation (the `greeter` back-fill), which is merged as a
  spec but whose implementation has not yet landed on the primary branch.
  Resolved as a DEV-sequencing dependency, already mandated by the #346 plan:
  this spec's implementation SHALL follow spec 0043's implementation, so the
  field exists before the guard keys on it.
- [GROUNDING:] The three `extensions/core/hello-world` manifests (`package.json`,
  `extension.json`, `gemini-extension.json`) currently all declare `0.1.0` and
  are consistent, so the divergence guard (requirements 5-6) passes as-is and no
  back-fill of existing manifests is required; the guard prevents future drift
  rather than repairing a current one.
