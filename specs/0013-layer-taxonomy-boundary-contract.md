---
id: "0013"
slug: layer-taxonomy-boundary-contract
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 227
version: 1.4.0
---

# Layer Taxonomy and Boundary Contract

## Intent

CrewRig gains a normative document — `docs/layers.md` — that classifies every
top-level repository path as belonging to the `core`, `overlay`, or `examples`
layer. This document is the single authoritative boundary contract that makes the
two-layer adoption model legible: any developer, any adopting organization, and
any downstream sub-specification implementation can consult it to know, without
ambiguity, which paths are frozen upstream territory and which paths belong to
the organization.

## Requirements

1. The repository SHALL contain a normative document at `docs/layers.md` that
   serves as the authoritative boundary contract for the three-layer adoption
   model.
2. `docs/layers.md` SHALL classify every top-level path in the repository, and
   every critical sub-path where top-level classification alone is insufficient
   to resolve the layer, into exactly one of three layers: `core`, `overlay`, or
   `examples`.
3. `docs/layers.md` SHALL define the `core` layer as the bounded set of paths
   controlled exclusively by the upstream CrewRig project, which adopting
   organizations SHALL NOT modify.
4. `docs/layers.md` SHALL define the `overlay` layer as the bounded set of paths
   reserved for adopting organizations' identity, server integrations, and
   internal components, which upstream updates SHALL NOT touch.
5. `docs/layers.md` SHALL define the `examples` layer as the set of
   illustrative, template-intended paths that adopting organizations may copy and
   adapt, but that are not part of the upstream contract and are not intended to
   be extended in place.
6. `docs/layers.md` SHALL classify as `core`, at minimum: `AGENTS.md`,
   `CLAUDE.md`, `docs/`, `scripts/`, `specs/`, `artifacts/FORMAT.md`, the SDLC
   lifecycle skill set under `artifacts/core/skills/` (`spec-author`,
   `pr-logbook`, `pr-reviewer`), the SDLC lifecycle agent set under
   `artifacts/core/agents/` (`spec-author`, `pr-logbook`, `pr-reviewer`,
   `architect`), the operational role skills under `artifacts/core/skills/`
   enumerated in spec 0012 R8 (as amended by delta-04): `architect`, `developer`,
   `tester`, `astro`, `frontend`, `doc-writer`, `security`, `web-tester`,
   `github-actions`, `copywriting`; the operational role agents under
   `artifacts/core/agents/` enumerated in spec 0012 R8 (as amended by delta-04):
   `accessibility-auditor`, `accessibility-tester`, `astro-developer`,
   `ci-configurator`, `ci-debugger`, `copywriter`, `designer`, `developer`,
   `doc-writer`, `frontend-developer`, `regression-sentinel`, `scenario-author`,
   `security`, `seo-specialist`, `tester`, `visual-regression-tester`,
   `web-conformity-checker`; and the harness skill set under
   `artifacts/library/skills/` (`harness-report`, `harness-curator`) and the
   harness agent set under `artifacts/library/agents/` (`harness-curator`).
7. `docs/layers.md` SHALL classify as `overlay`, at minimum, paths covering the
   categories named in spec 0012 R7 (as amended by delta-02):
   `crewrig.config.toml`, `config/ORGANIZATION.md`, `config/TOOLS.md`,
   `config/claude/`, `config/gemini/`, `config/copilot/`, `extensions/`,
   `artifacts/community/mcp-servers/`, `artifacts/community/hooks/`, and the two
   organization-owned artifact tiers — `artifacts/community/` (sandbox for
   experimentation and new development) and `artifacts/organisation/` (validated,
   production-ready components) — each containing `skills/` and `agents/`
   sub-directories owned exclusively by the adopting organization.
8. `docs/layers.md` SHALL classify as `examples`, at minimum: the persona and
   context starting-point directories `config/level/`, `config/expertise/`, and
   `config/teams/`; and the identity template files `config/SOUL.md.template` and
   `config/PROFILE.md.template`. The operational role skills and agents formerly
   enumerated here are now classified as `core` under `artifacts/library/` per
   spec 0012 R8 (as amended by delta-03) and SHALL be listed under the core layer
   in `docs/layers.md`.
9. For paths not yet present in the repository at authoring time — notably the
   `artifacts/` directory and its four sub-directories `core/`, `library/`,
   `community/`, and `organisation/`, defined by spec 0012 R11 (as amended by
   delta-03) and introduced by the directory-restructuring sub-specification —
   `docs/layers.md` SHALL note that these paths are forthcoming and reference
   the sub-specification that introduces them.
10. `docs/layers.md` SHALL provide a classification structure (table, enumerated
    list, or equivalent) that allows a reader to determine the layer of any given
    repository path without requiring prior knowledge of the adoption model beyond
    what the document itself states.
11. Any committed path in the repository that `docs/layers.md` does not classify
    SHALL be treated as a documentation gap, not as implicitly `core` or
    implicitly `overlay` — the document SHALL be complete at the time it is
    introduced. Gitignored, user-generated files that are derived from
    examples-layer templates (e.g. `config/SOUL.md` generated from
    `config/SOUL.md.template`) carry no layer classification and SHALL be noted
    in the document's user-local section alongside runtime-ephemeral paths.

## Scenarios

**Scenario:** Developer identifies the layer of an org-specific config path

Given a developer at an adopting organization who wants to know whether they may
customize `config/SOUL.md`
When they consult `docs/layers.md`
Then they find `config/SOUL.md` listed under the `overlay` layer with a
description confirming it is reserved for the organization's identity.

**Scenario:** Contributor verifies that `docs/` is frozen upstream territory

Given a contributor considering whether to add a documentation file directly to
`docs/` in their organization's repository
When they consult `docs/layers.md`
Then they find `docs/` listed under the `core` layer, understanding that any
addition there must originate from an upstream CrewRig pull request, not a local
org-side edit.

**Scenario:** Reviewer detects a path missing from the classification

Given `docs/layers.md` has been written but a top-level path (e.g., `tests/`)
was omitted from the classification
When a reviewer cross-references the document against the repository tree
Then the gap is immediately visible — the path appears in the tree but is absent
from the document's enumeration — and no ambiguity remains about whether the
omission is intentional.

## Out of scope

- Restructuring or moving existing paths to match the taxonomy — covered by
  sub-specs B, C, and D of spec 0012.
- Creating the `examples/` directory and populating it — covered by the
  directory-restructuring sub-spec.
- Implementing the synchronization mechanism that enforces core-layer immutability
  at sync time — covered by sub-spec D.
- Authoring the adoption guide that describes how an organization populates the
  overlay layer — covered by sub-spec E1.
- Updating `AGENTS.md` to cross-reference `docs/layers.md` — the implementation
  PR for this sub-spec MAY include it, but it is not normatively required here.

## Open questions

(none)
