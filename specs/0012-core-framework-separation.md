---
id: "0012"
slug: core-framework-separation
status: implemented
complexity: large
interaction-mode: INTERMEDIATE
related-issue: 224
version: 1.4.0
---

# Core Framework Separation

## Intent

CrewRig exposes a formal two-layer adoption model that makes it consumable
by any organization without the risk of merge conflicts on organization-owned
files. A **core layer** — bounded and exclusively owned by the upstream
CrewRig project — encompasses the lifecycle machinery, harness skills, and
build tooling that every adopter receives unchanged. An **overlay layer**
encompasses each adopting organization's identity, server integrations, and
internal components, and is never touched by upstream updates. Illustrative
role skills currently collocated with core harness skills move to a dedicated
examples area so their demonstrative nature is immediately legible to
newcomers. Organizations that consume CrewRig receive upstream updates that
land cleanly on the core layer without touching their overlay.

## Requirements

1. The repository SHALL distinguish a formal **core layer** — a documented,
   bounded set of paths whose content is controlled exclusively by the upstream
   CrewRig project and that adopting organizations SHALL NOT modify.
2. The repository SHALL distinguish a formal **overlay layer** — a documented,
   bounded set of paths reserved for adopting organizations' identity,
   integrations, and internal components.
3. **R3 — removed** (see #224).
4. A synchronization mechanism SHALL allow an adopting organization's
   repository to receive upstream core-layer updates without modifying any
   overlay-layer path.
5. The synchronization mechanism SHALL refuse to proceed and SHALL report the
   offending paths when any core-layer path has been locally modified in the
   adopting organization's repository, before applying any upstream change.
6. The core layer SHALL include, at minimum: the lifecycle governance files
   (`AGENTS.md`, `docs/`), the build and install scripts (`scripts/`), the
   specification history (`specs/`), the format contract (`artifacts/FORMAT.md`),
   the `artifacts/core/` directory containing the SDLC lifecycle skill set
   (`artifacts/core/skills/spec-author/`, `artifacts/core/skills/pr-logbook/`,
   `artifacts/core/skills/pr-reviewer/`), the SDLC lifecycle agent set
   (`artifacts/core/agents/spec-author/`, `artifacts/core/agents/pr-logbook/`,
   `artifacts/core/agents/pr-reviewer/`, `artifacts/core/agents/architect/`),
   and the operational role skills and agents enumerated in R8; and the
   `artifacts/library/` directory containing the harness skill set
   (`artifacts/library/skills/harness-report/`,
   `artifacts/library/skills/harness-curator/`) and the harness agent set
   (`artifacts/library/agents/harness-curator/`).
7. The overlay layer SHALL provide designated locations for: organization
   identity (`crewrig.config.toml`, `config/ORGANIZATION.md`, `config/TOOLS.md`),
   CLI-specific overlay configuration (`config/claude/`, `config/gemini/`,
   `config/copilot/`), MCP server declarations and lifecycle hooks
   (`artifacts/community/mcp-servers/`, `artifacts/community/hooks/`), and two
   tiers of organization-specific component areas:
   `artifacts/community/` (sandbox — experimentation and new development) and
   `artifacts/organisation/` (validated — production-ready components approved
   for use across the organization). Both tiers follow the same internal
   structure (`skills/`, `agents/`) and are owned exclusively by the adopting
   organization.
8. The `artifacts/core/` directory SHALL include, in addition to the SDLC
   lifecycle components listed in R6, the operational role skill directories
   `architect`, `developer`, `tester`, `astro`, `frontend`, `doc-writer`,
   `security`, `web-tester`, `github-actions`, `copywriting`; and the
   operational role agent directories `accessibility-auditor`,
   `accessibility-tester`, `astro-developer`, `ci-configurator`, `ci-debugger`,
   `copywriter`, `designer`, `developer`, `doc-writer`, `frontend-developer`,
   `regression-sentinel`, `scenario-author`, `security`, `seo-specialist`,
   `tester`, `visual-regression-tester`, `web-conformity-checker`. These
   components are project-scoped, built into the per-repo CLI output
   directories, and serve as reference implementations that adopting
   organizations may copy into their `artifacts/community/` or
   `artifacts/organisation/` tiers. `artifacts/library/` SHALL contain
   exclusively the harness skill set and harness agent set enumerated in R6.
9. The assembled deployed configuration SHALL integrate content from both the
   core layer and the overlay layer, such that an adopting organization's
   installed CLI tools receive both framework-provided and
   organization-specific components.
10. An adoption guide SHALL describe how a new organization creates its own
    repository that consumes CrewRig's core layer and populates the overlay
    layer without modifying the core.
11. The `artifacts/` directory SHALL reside at the root of the repository and
    SHALL contain exactly four subdirectories — `core/`, `library/`,
    `community/`, and `organisation/` — plus a top-level `FORMAT.md` file. No
    other top-level entries are permitted inside `artifacts/`. The
    `community-config/` directory is deprecated and SHALL be removed once all
    its contents have been migrated into the appropriate `artifacts/`
    subdirectory.
12. `crewrig.config.toml` SHALL be part of the overlay layer; the core layer
    SHALL provide a versioned template file from which adopting organizations
    initialize their own configuration.

## Scenarios

**Scenario:** Adopter synchronizes with upstream without conflicts

Given an organization repository that has placed all its customizations in the
overlay layer and has never modified a core-layer path
When the organization runs the synchronization mechanism against the latest
upstream core
Then all core-layer paths are updated to the upstream version, all overlay-layer
paths are untouched, and the mechanism exits with a zero status code.

**Scenario:** New developer finds an example skill to copy

Given a developer new to CrewRig browsing the repository to build a
team-specific `developer` skill
When they look for a starting point in the repository
Then they find an illustrative `developer` skill in `artifacts/core/skills/developer/`,
visually distinct from the harness components in `artifacts/library/`, with a
notice indicating it is a template to adapt rather than a component to extend
in place.

**Scenario:** Synchronization blocked on modified core file

Given an organization repository where a contributor has edited a core-layer
file (e.g. `scripts/build-components.sh`)
When the organization runs the synchronization mechanism
Then the mechanism halts before applying any upstream change, lists the
modified core-layer paths, and emits guidance on how to migrate the
modification into the overlay layer instead.

## Out of scope

- Automated migration of existing CrewRig forks to the new two-layer
  structure; migration is each adopting organization's responsibility.
- The extension mechanism (`extension-skeleton/`, `scripts/install-extension.sh`)
  — a distribution channel that remains unchanged by this spec.
- Publishing the CrewRig core as a versioned installable package (npm, pip,
  or equivalent).
- The concrete upstream-tracking mechanism (git subtree, sparse checkout, or a
  bespoke sync script) — delegated to the PLAN stage and its sub-specifications.
- Detailed sub-specifications for each implementation area — produced by the
  PLAN stage's architect-led decomposition, per the `large` complexity tier.

## Open questions
