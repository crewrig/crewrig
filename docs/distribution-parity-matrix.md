# Distribution parity matrix

<!-- crewrig-doc: published=false -->

This matrix is the acceptance artifact of fork-mode parity for epic #1822. It
lists every capability an organization gets in fork mode and says whether the
distribution model (mode B: the launcher, the pinned framework archive and an
organization repository) offers it. The maintainer and the reviewers read it to
check the final-merge condition of spec 0288 R29: no row is `open`. The
contract is spec 0288 R33, R34, R36 and R38 as amended by delta-05
([specs/0288-distribution-model.delta-05.md](../specs/0288-distribution-model.delta-05.md),
over [delta-04](../specs/0288-distribution-model.delta-04.md) and
[delta-03](../specs/0288-distribution-model.delta-03.md));
it carries no SemVer promise and is not one of the public surfaces of R12.

Rules (R33):

- `status` is exactly one of `open`, `covered` and `excluded`.
- A `covered` row names, in `evidence`, the requirement of the implemented spec
  that defines the behavior, the merged pull request, and a check a reader can
  run against the release-branch head. A row whose evidence is missing is
  `open`.
- An `excluded` row names its reason and is one of the eight rows of R34; the
  list is closed and grows only by a delta-spec of spec 0288.
- An `open` row names its owning work package in `evidence`. A row with no
  mode-B check yet stays `open`; it is not flipped `covered` without one (R36).
- A row is never deleted. A capability found missing is added as `open`.
- The pull request that covers a row flips it to `covered` in the same diff.
- The matrix is complete when no row is `open`, every `covered` row's evidence
  resolves on the release-branch head, and every `excluded` row appears in R34.

Seeded from the inventory of issue #2232, read at `a9596a2b`. R33 as amended
allows a row to be seeded `covered` when its three evidence items (the
requirement, the merged pull request and the runnable check) all resolve; the
setup-time rows below have no mode-B check, so they are `open`, and their
evidence says what is missing. R36 fixes their owners: WP13 (#2235) for the
surfaces the archive already ships (R36 a), WP9 (#2155) for `feedback-routing`
(R36 b). CrewRig's own role and lifecycle skills and agents do not ship to an
organization (R34 item 8), so the matrix does not ask for them.

| id | capability | mode A source | mode B surface | status | evidence |
|---|---|---|---|---|---|
| setup-claude | Claude Code setup | task setup-claude-interactive | `node crewrig setup --cli claude` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-gemini | Gemini CLI setup | task setup-gemini-interactive | `node crewrig setup --cli gemini` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-copilot | Copilot CLI setup | task setup-copilot-interactive | `node crewrig setup --cli copilot` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-antigravity | Antigravity setup | task setup-antigravity-interactive | `node crewrig setup --cli antigravity` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| core-rules | Core rules, system-context, Claude profiles | setup-* from artifacts/core | none | open | open — owner WP13 (#2235) per R36 (a); setup stamps the rules (0315 delta-03 R6, crewrig-setup.test.ts) but no check was found for system-context or Claude profiles |
| personal-layers | SOUL / PROFILE personal layers | config/SOUL.md, PROFILE.md + /init-soul, /init-personal-profile | `node crewrig build` (`.gitignore` lines), `init-soul`, `init-personal-profile` | covered | specs/0315-org-build-setup-update-commands.md R7, R8 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts scripts/tests/crewrig-template-lookup.test.ts scripts/tests/crewrig-setup-clone.test.ts` |
| org-identity | ORGANIZATION.md / TOOLS.md | config/ templates | `config/ORGANIZATION.md`, `config/TOOLS.md` required by `node crewrig setup` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| catalog-selection | Teams/expertise/level selection | config/{teams,expertise,level} | `node crewrig setup` reads `config/{teams,expertise,level}` of the organization directory | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| catalog-updates | Upstream updates of teams/expertise/level catalogs | adopt-on-edit sync | `node crewrig catalog status` and `node crewrig catalog adopt [--overwrite <catalog>/<file>]`; `setup` prints one line when the pinned catalogs differ (copied once by `init`, 0314 R15, then owned by the organization) | covered | specs/0315-org-build-setup-update-commands.delta-11.md R49, R50 and specs/0318-shipped-components-self-contained.md R2 (`status: implemented`); PR #2307; `node --test scripts/tests/crewrig-catalog.test.ts` |
| init-team-skill | init-team skill | core skill | `init-team` installed by `node crewrig setup` | covered | specs/0315-org-build-setup-update-commands.md R8 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-template-lookup.test.ts` |
| init-expertise-skill | init-expertise skill | core skill | `init-expertise` installed by `node crewrig setup` with the other `init-*` skills, shipped in the archive | covered | specs/0315-org-build-setup-update-commands.delta-11.md R48 and specs/0318-shipped-components-self-contained.md R1 (`status: implemented`); PR #2307; `node --test scripts/tests/crewrig-setup-init-expertise.test.ts` |
| agents-org | AGENTS.org.md deployment | setup rule 66 / Claude @import | `node crewrig setup --cli <name>` deploys `AGENTS.org.md` of the organization directory as the rule 66 of each CLI (Claude Code: `rules/66-org-rules.md`) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R20, R26; PR #2262; `node --test scripts/tests/crewrig-setup-org-rules.test.ts` |
| org-skills-agents | Org skills and agents | artifacts/org + overlay.org | `artifacts/org/{skills,agents}` via `node crewrig build` and `setup` | covered | specs/0315-org-build-setup-update-commands.md R5, R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts scripts/tests/crewrig-setup.test.ts` |
| community-tier | Community skills and agents | artifacts/community + overlay.community | `artifacts/community/` of the organization directory, compiled by `node crewrig build` and `setup`, installed on `overlay.community` | covered | specs/0315-org-build-setup-update-commands.delta-04.md R18, R16; PR #2261; `node --test scripts/tests/crewrig-setup-community.test.ts scripts/tests/crewrig-org-roots.test.ts` |
| authored-types | Org/community commands, policies, mcp-servers, themes | install-component, install-claude-component, install-workspace | `node crewrig setup` installs the `commands`, `policies`, `mcp-servers` and `themes` of each accepted tier to the fork-mode destination of each CLI, one line per pair with none (`docs/cli-matrix.md` row 12) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R19, R26; PR #2261; `node --test scripts/tests/crewrig-setup-community.test.ts scripts/tests/setup-tier-authored.test.ts` |
| org-hooks | Organization/community hooks | install-component TYPE=hooks (Gemini only) | none (`artifacts/community/hooks/` reserved, 0315 R5, R6) | open | open — owner WP11 (#2116); directory reserved |
| core-skills-agents | Core role and lifecycle skills and agents | committed project-scope trees | none | excluded | R34 item 8: CrewRig's own role and lifecycle skills and agents encode its development process and need `AGENTS.md`, `docs/` and `specs/`, which an organization repository does not hold; the skills and agents are named in R34 |
| shipped-components-self-contained | Shipped skills, agents, rules and system-context reference no path absent from the archive | n/a (fork holds docs/, specs/, AGENTS.md) | none | open | open — owner WP13 (#2235); added 2026-12-10, see #2235 |
| library-skills | Library skills and agents (harness-report, harness-curator, user-validate) | setup auto install | none | open | open — owner WP13 (#2235) per R36 (a); no test names a library skill installed by setup |
| ext-core | Core extension install (hello-world) | task install-extension-all, install-*-extension | none | open | open — owner WP10 (#2156) |
| ext-org | Organization extensions | task org-extensions -- install\|build\|test | none | open | open — owner WP10 (#2156) |
| ext-library | Library extensions | same targets | none | open | open — owner WP10 (#2156); ships empty today |
| ext-authoring | Extension authoring (create-extension, package, build-*-plugin, migrate-extension) | taskfiles/extensions.yml | none | open | open — owner WP10 (#2156) |
| mcp-core | Core MCP servers, Chroma daemon, HTTP ensure | setup mcp step | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup MCP step for an organization directory found |
| mcp-org | mcp-servers.org.json | setup fold | `node crewrig setup --cli <name>` folds `mcp-servers.org.json` of the organization directory into each CLI's MCP configuration (spec 0091 R10, R11 warnings kept) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R21; PR #2262; `node --test scripts/tests/crewrig-setup-org-mcp.test.ts` |
| playwright-mcp | Playwright MCP setup | task setup:playwright-mcp | `node crewrig machine playwright-mcp`, registering the wrapper of the running version root | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| model-mappings-org | model-mappings/*.org.yml overrides | build merge (spec 0199) | `node crewrig build` and `setup --cli <name>` merge `model-mappings/<target>.org.yml` of the organization directory into the compile of the organization components, and `setup` recompiles the `library` tier with it when it declares something | covered | specs/0315-org-build-setup-update-commands.delta-04.md R22; PR #2271; `node --test scripts/tests/crewrig-setup-org-mappings.test.ts scripts/tests/crewrig-library-provenance.test.ts` |
| model-prices-org | model-prices.org.json | task usage:price | none | open | open — owner WP12 (#2234) / WP15 (#2237); the file is validated and its path named by the preflight (spec 0315 delta-04 R23, check `scripts/tests/crewrig-org-preflight.test.ts`); the price command is WP15's and flips this row |
| core-hooks | Core hooks (session recording, worktree guard, usage capture, session check) | setup wiring | none | open | open — owner WP13 (#2235) per R36 (a); only the usage-capture wiring has a test (row usage-capture); session recording, worktree guard and session check have none for mode B |
| mempalace-install | MemPalace install | task install-mempalace + setup offer | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup MemPalace offer for an organization directory found |
| mempalace-operations | MemPalace operations (doctor, switch-http, rotate-token, status, repair, stop, uninstall-daemon) | taskfiles/mempalace.yml | `node crewrig mempalace <doctor\|status\|switch-http\|rotate-token\|repair\|stop\|uninstall-daemon>`, run from the pinned archive with no `task` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2309; `node --test scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-writer.test.ts scripts/tests/crewrig-runtime-mempalace.test.ts scripts/tests/crewrig-runtime-closure.test.ts scripts/tests/crewrig-runtime-guard.test.ts` |
| dead-instructions | Shipped messages and rules name only commands that exist in mode B | n/a | none | open | open — owner WP14 (#2236); task mempalace:*, node scripts/usage-task.ts |
| history-import | History import (4 CLIs) | task import-*-history | `node crewrig history import <claude\|gemini\|copilot\|antigravity>`, run from the pinned archive | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| transcript-pruning | Transcript pruning | task prune-transcripts | `node crewrig history prune [--days <n>] [--apply] [--project <name>]`, dry run unless `--apply` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| validation-backend | Validation backend (~/.crewrig/validation.conf) | setup question | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup validation question found |
| statusline | Statusline (Antigravity usage) | setup | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup statusline step found |
| usage-capture | Usage capture hooks | setup usage-capture step | `node crewrig setup` wires `hooks/usage-capture.ts` of the version root | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts scripts/tests/crewrig-update.test.ts` |
| usage-reporting | Usage reporting (query, price, dashboard, backfill, drain, mirror, prune, inventory, attribute, task) | taskfiles/usage.yml | `node crewrig usage <query\|price\|task\|attribute\|prune\|inventory\|mirror\|drain\|dashboard\|backfill>`, run from the pinned archive; `usage price` reads the pinned price list only, not `model-prices.org.json` (row `model-prices-org`, WP15) | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R3, R4 to R9, R12 (`status: implemented`) and R15 of its delta-01 (`specs/0319-launcher-runtime-command-families.delta-01.md`, `status: implemented`); PR #2314; `node --test scripts/tests/crewrig-runtime-usage.test.ts scripts/tests/crewrig-runtime-usage-env.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts scripts/tests/crewrig-runtime-usage-security.test.ts` |
| tls-ca | Custom CA (CREWRIG_TLS_CA) | tls-offer + CREWRIG_TLS_CA | none (partial: `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE`) | open | open — owner WP14 (#2236); partial: NODE_EXTRA_CA_CERTS needed today |
| feedback-routing | Harness curator and friction routing to feedback_repo | crewrig.config.toml + task harness-curate | none | open | open — owner WP9 (#2155) per R36 (b); `init` records feedback_repo (0314 R14, crewrig-init.test.ts) but no check shows the curator routes to it in mode B |
| feedback-gitlab | GitLab feedback_repo / scp-style origins | fork origin | none | open | open — owner WP9 (#2155); refused by init (0314 R14) |
| component-build | Component build | node scripts/build-components.ts | `node crewrig build` | covered | specs/0315-org-build-setup-update-commands.md R5 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts` |
| authoring-checks | Authoring checks (quality lint, description length, versions, metadata, model-mappings check, skill evals) | taskfiles/governance.yml, tests.yml | none | open | open — owner WP15 (#2237); build validates format only |
| authoring-format-reference | Organization-author format reference, shipped in the archive and versioned with the pin | `artifacts/FORMAT.md` in the fork | none (interim: README link, #2244) | open | open — owner WP15 (#2237); delta-05 R38 |
| authoring-skill | One authoring skill, installed by setup at user scope | none shipped in the fork (the fork has no authoring skill; only `artifacts/FORMAT.md`) | none | open | open — owner WP15 (#2237); delta-05 R38 |
| community-promotion | Community-to-organization promotion flow | fork tiers | none | open | open — owner WP15 (#2237) |
| doctor-shell | doctor-shell | task doctor-shell | `node crewrig machine doctor-shell [--strict]` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| update-flow | Update flow | sync-from-upstream + rerun setup | `node crewrig update` | covered | specs/0315-org-build-setup-update-commands.md R9 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-update.test.ts` |
| ci-scaffold | CI for the organization repository | fork inherits CrewRig CI, ci/org/ | none | open | open — owner WP9 (#2155) |
| component-install-unlink | Per-component install/unlink | install-component, unlink-component | re-running `node crewrig setup --cli <name>` installs an added or edited component and removes, through the install record under `~/.crewrig/`, an unchanged placement whose source is gone; core, `library` and `init-*` placements and the operator's files are never removed | covered | specs/0315-org-build-setup-update-commands.delta-04.md R25; PR #2275; `node --test scripts/tests/crewrig-setup-install-record.test.ts scripts/tests/crewrig-install-record-guard.test.ts scripts/tests/crewrig-install-record-tamper.test.ts` |
| upstream-sync | Upstream sync and adopt-on-edit | sync-from-upstream.ts | none | excluded | R34 item 1: replaced by the pin and update |
| link-mode | Link mode | --link, link-* targets | none | excluded | R34 item 2: would write into the read-only version cache |
| npm-deps | npm install of framework dependencies | task install-deps | none | excluded | R34 item 3: dependencies vendored in the archive |
| copilot-workspace-file | Copilot workspace settings of the CrewRig checkout | copilot-workspace-files step | none | excluded | R34 item 4: specific to that checkout |
| specs-docs-org | specs/org and docs/org sync carve-outs | sync exclusions | none | excluded | R34 item 5: exist only for the sync of upstream-sync |
| crewrig-dev-tooling | CrewRig repository development tooling | spec linter, reserve-spec-id, ticket-pickup, e2e, cli-matrix, pre-push, release publishing | none | excluded | R34 item 6: governs the framework repository |
| committed-build-outputs | Committed build outputs | build-components outputs committed | none | excluded | R34 item 7: dist/ ignored and regenerated |
