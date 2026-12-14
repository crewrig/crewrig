# Distribution parity matrix

<!-- crewrig-doc: published=false -->

This matrix is the acceptance artifact of fork-mode parity for epic #1822. It
lists every capability an organization gets in fork mode and says whether the
distribution model (mode B: the launcher, the pinned framework archive and an
organization repository) offers it. The maintainer and the reviewers read it to
check the condition of spec 0288 R29 for the last integration: no tier-1.0 row
is `open`. The contract is spec 0288 R33, R34, R36 and R38
([specs/0288-distribution-model.md](../specs/0288-distribution-model.md));
it carries no SemVer promise and is not one of the public surfaces of R12.

Tier rule (R33, R34): every row carries a `tier`. Tier `1.0` is a capability a
colleague of an organization repository needs to install, update and work with
the framework; only an `open` tier-1.0 row blocks `crewrig-v1.0.0` and the last
integration. Tier `1.1` is tooling for the authors of the organization
(authoring, extending, scaffolding, promoting); a tier-1.1 row may stay `open`
at 1.0.0 and is done after it (organization hooks, WP11 #2116, before adopters
move off the fork). An `excluded` row carries `n/a`: it is never delivered in
mode B, so no release tier applies to it. A row without a tier counts as tier
1.0. Moving a row from tier 1.0 to 1.1, or giving a tier to an `n/a` row, is a
change of the bar made only by an amendment of spec 0288.

Rules (R33):

- `status` is exactly one of `open`, `covered` and `excluded`; `tier` is exactly
  one of `1.0`, `1.1` and `n/a` (`n/a` only on an `excluded` row).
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
- The matrix is complete for 1.0.0 when no tier-1.0 row is `open`, every `covered` row's evidence
  resolves on the release-branch head, and every `excluded` row appears in R34.

Seeded from the inventory of issue #2232, read at `a9596a2b`. R33 as amended
allows a row to be seeded `covered` when its three evidence items (the
requirement, the merged pull request and the runnable check) all resolve; the
setup-time rows below have no mode-B check, so they are `open`, and their
evidence says what is missing. R36 fixes their owners: WP13 (#2235) for the
surfaces the archive already ships (R36 a), WP9 (#2155) for `feedback-routing`
(R36 b). CrewRig's own role and lifecycle skills and agents do not ship to an
organization (R34 item 8), so the matrix does not ask for them.

| id | capability | tier | mode A source | mode B surface | status | evidence |
|---|---|---|---|---|---|---|
| setup-claude | Claude Code setup | 1.0 | task setup-claude-interactive | `node crewrig setup --cli claude` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-gemini | Gemini CLI setup | 1.0 | task setup-gemini-interactive | `node crewrig setup --cli gemini` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-copilot | Copilot CLI setup | 1.0 | task setup-copilot-interactive | `node crewrig setup --cli copilot` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| setup-antigravity | Antigravity setup | 1.0 | task setup-antigravity-interactive | `node crewrig setup --cli antigravity` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| core-rules | Core rules, system-context, Claude profiles | 1.0 | setup-* from artifacts/core | none | open | open — owner WP13 (#2235) per R36 (a); setup stamps the rules (0315 delta-03 R6, crewrig-setup.test.ts) but no check was found for system-context or Claude profiles |
| personal-layers | SOUL / PROFILE personal layers | 1.0 | config/SOUL.md, PROFILE.md + /init-soul, /init-personal-profile | `node crewrig build` (`.gitignore` lines), `init-soul`, `init-personal-profile` | covered | specs/0315-org-build-setup-update-commands.md R7, R8 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts scripts/tests/crewrig-template-lookup.test.ts scripts/tests/crewrig-setup-clone.test.ts` |
| org-identity | ORGANIZATION.md / TOOLS.md | 1.0 | config/ templates | `config/ORGANIZATION.md`, `config/TOOLS.md` required by `node crewrig setup` | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| catalog-selection | Teams/expertise/level selection | 1.0 | config/{teams,expertise,level} | `node crewrig setup` reads `config/{teams,expertise,level}` of the organization directory | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts` |
| catalog-updates | Upstream updates of teams/expertise/level catalogs | 1.0 | adopt-on-edit sync | `node crewrig catalog status` and `node crewrig catalog adopt [--overwrite <catalog>/<file>]`; `setup` prints one line when the pinned catalogs differ (copied once by `init`, 0314 R15, then owned by the organization) | covered | specs/0315-org-build-setup-update-commands.delta-11.md R49, R50 and specs/0318-shipped-components-self-contained.md R2 (`status: implemented`); PR #2307; `node --test scripts/tests/crewrig-catalog.test.ts` |
| init-team-skill | init-team skill | 1.0 | core skill | `init-team` installed by `node crewrig setup` | covered | specs/0315-org-build-setup-update-commands.md R8 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-template-lookup.test.ts` |
| init-expertise-skill | init-expertise skill | 1.0 | core skill | `init-expertise` installed by `node crewrig setup` with the other `init-*` skills, shipped in the archive | covered | specs/0315-org-build-setup-update-commands.delta-11.md R48 and specs/0318-shipped-components-self-contained.md R1 (`status: implemented`); PR #2307; `node --test scripts/tests/crewrig-setup-init-expertise.test.ts` |
| agents-org | AGENTS.org.md deployment | 1.0 | setup rule 66 / Claude @import | `node crewrig setup --cli <name>` deploys `AGENTS.org.md` of the organization directory as the rule 66 of each CLI (Claude Code: `rules/66-org-rules.md`) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R20, R26; PR #2262; `node --test scripts/tests/crewrig-setup-org-rules.test.ts` |
| org-skills-agents | Org skills and agents | 1.0 | artifacts/org + overlay.org | `artifacts/org/{skills,agents}` via `node crewrig build` and `setup` | covered | specs/0315-org-build-setup-update-commands.md R5, R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts scripts/tests/crewrig-setup.test.ts` |
| community-tier | Community skills and agents | 1.0 | artifacts/community + overlay.community | `artifacts/community/` of the organization directory, compiled by `node crewrig build` and `setup`, installed on `overlay.community` | covered | specs/0315-org-build-setup-update-commands.delta-04.md R18, R16; PR #2261; `node --test scripts/tests/crewrig-setup-community.test.ts scripts/tests/crewrig-org-roots.test.ts` |
| authored-types | Org/community commands, policies, mcp-servers, themes | 1.0 | install-component, install-claude-component, install-workspace | `node crewrig setup` installs the `commands`, `policies`, `mcp-servers` and `themes` of each accepted tier to the fork-mode destination of each CLI, one line per pair with none (`docs/cli-matrix.md` row 12) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R19, R26; PR #2261; `node --test scripts/tests/crewrig-setup-community.test.ts scripts/tests/setup-tier-authored.test.ts` |
| org-hooks | Organization/community hooks | 1.1 | install-component TYPE=hooks (Gemini only) | none (`artifacts/community/hooks/` reserved, 0315 R5, R6) | open | open — owner WP11 (#2116); directory reserved |
| core-skills-agents | Core role and lifecycle skills and agents | n/a | committed project-scope trees | none | excluded | R34 item 8: CrewRig's own role and lifecycle skills and agents encode its development process and need `AGENTS.md`, `docs/` and `specs/`, which an organization repository does not hold; the skills and agents are named in R34 |
| shipped-components-self-contained | Shipped skills, agents, rules and system-context reference no path absent from the archive | 1.0 | n/a (fork holds docs/, specs/, AGENTS.md) | the release build fails on an archive whose shipped components name a CrewRig repository path (nothing is written); a named interim exemption list holds the references that WP14 (#2236, 21 entries) and #2155 (25 entries) still own, each entry naming file, token and ticket, and a stale entry fails the build | covered | specs/0318-shipped-components-self-contained.md R3, R4, R5, R10 and specs/0310-framework-release-unit-and-integrity.delta-03.md R20 (`status: implemented`); PR #2319; `node --test scripts/tests/framework-release-self-contained-*.test.ts`; interim exemptions in `INTERIM_EXEMPTIONS` (`scripts/lib/framework-release/self-contained-exemptions*.ts`, re-exported by `self-contained.ts`), removed by #2236 and #2155 |
| library-skills | Library skills and agents (harness-report, harness-curator, user-validate) | 1.0 | setup auto install | none | open | open — owner WP13 (#2235) per R36 (a); no test names a library skill installed by setup |
| ext-core | Core extension install (hello-world) | 1.0 | task install-extension-all, install-*-extension | none | open | open — owner WP10 (#2156) |
| ext-org | Organization extensions | 1.1 | task org-extensions -- install\|build\|test | none | open | open — owner WP10 (#2156) |
| ext-library | Library extensions | 1.0 | same targets | none | open | open — owner WP10 (#2156); ships empty today |
| ext-authoring | Extension authoring (create-extension, package, build-*-plugin, migrate-extension) | 1.1 | taskfiles/extensions.yml | none | open | open — owner WP10 (#2156) |
| mcp-core | Core MCP servers, Chroma daemon, HTTP ensure | 1.0 | setup mcp step | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup MCP step for an organization directory found |
| mcp-org | mcp-servers.org.json | 1.0 | setup fold | `node crewrig setup --cli <name>` folds `mcp-servers.org.json` of the organization directory into each CLI's MCP configuration (spec 0091 R10, R11 warnings kept) | covered | specs/0315-org-build-setup-update-commands.delta-04.md R21; PR #2262; `node --test scripts/tests/crewrig-setup-org-mcp.test.ts` |
| playwright-mcp | Playwright MCP setup | 1.0 | task setup:playwright-mcp | `node crewrig machine playwright-mcp`, registering the wrapper of the running version root | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| model-mappings-org | model-mappings/*.org.yml overrides | 1.0 | build merge (spec 0199) | `node crewrig build` and `setup --cli <name>` merge `model-mappings/<target>.org.yml` of the organization directory into the compile of the organization components, and `setup` recompiles the `library` tier with it when it declares something | covered | specs/0315-org-build-setup-update-commands.delta-04.md R22; PR #2271; `node --test scripts/tests/crewrig-setup-org-mappings.test.ts scripts/tests/crewrig-library-provenance.test.ts` |
| model-prices-org | model-prices.org.json | 1.1 | task usage:price | none | open | open — owner WP12 (#2234) / WP15 (#2237); the file is validated and its path named by the preflight (spec 0315 delta-04 R23, check `scripts/tests/crewrig-org-preflight.test.ts`); the price command is WP15's and flips this row |
| core-hooks | Core hooks (session recording, worktree guard, usage capture, session check) | 1.0 | setup wiring | none | open | open — owner WP13 (#2235) per R36 (a); only the usage-capture wiring has a test (row usage-capture); session recording, worktree guard and session check have none for mode B |
| mempalace-install | MemPalace install | 1.0 | task install-mempalace + setup offer | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup MemPalace offer for an organization directory found |
| mempalace-operations | MemPalace operations (doctor, switch-http, rotate-token, status, repair, stop, uninstall-daemon) | 1.0 | taskfiles/mempalace.yml | `node crewrig mempalace <doctor\|status\|switch-http\|rotate-token\|repair\|stop\|uninstall-daemon>`, run from the pinned archive with no `task` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2309; `node --test scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-writer.test.ts scripts/tests/crewrig-runtime-mempalace.test.ts scripts/tests/crewrig-runtime-closure.test.ts scripts/tests/crewrig-runtime-guard.test.ts` |
| dead-instructions | Shipped messages and rules name only commands that exist in mode B | 1.0 | n/a | none | open | open — owner WP14 (#2236); task mempalace:*, node scripts/usage-task.ts |
| history-import | History import (4 CLIs) | 1.0 | task import-*-history | `node crewrig history import <claude\|gemini\|copilot\|antigravity>`, run from the pinned archive | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| transcript-pruning | Transcript pruning | 1.0 | task prune-transcripts | `node crewrig history prune [--days <n>] [--apply] [--project <name>]`, dry run unless `--apply` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| validation-backend | Validation backend (~/.crewrig/validation.conf) | 1.0 | setup question | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup validation question found |
| statusline | Statusline (Antigravity usage) | 1.0 | setup | none | open | open — owner WP13 (#2235) per R36 (a); no test of the setup statusline step found |
| usage-capture | Usage capture hooks | 1.0 | setup usage-capture step | `node crewrig setup` wires `hooks/usage-capture.ts` of the version root | covered | specs/0315-org-build-setup-update-commands.md R6 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-setup.test.ts scripts/tests/crewrig-update.test.ts` |
| usage-reporting | Usage reporting (query, price, dashboard, backfill, drain, mirror, prune, inventory, attribute, task) | 1.0 | taskfiles/usage.yml | `node crewrig usage <query\|price\|task\|attribute\|prune\|inventory\|mirror\|drain\|dashboard\|backfill>`, run from the pinned archive; `usage price` reads the pinned price list only, not `model-prices.org.json` (row `model-prices-org`, WP15) | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R3, R4 to R9, R12 (`status: implemented`) and R15 of its delta-01 (`specs/0319-launcher-runtime-command-families.delta-01.md`, `status: implemented`); PR #2314; `node --test scripts/tests/crewrig-runtime-usage.test.ts scripts/tests/crewrig-runtime-usage-env.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts scripts/tests/crewrig-runtime-usage-security.test.ts` |
| tls-ca | Custom CA (CREWRIG_TLS_CA) | 1.0 | tls-offer + CREWRIG_TLS_CA | none (partial: `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE`) | open | open — owner WP14 (#2236); partial: NODE_EXTRA_CA_CERTS needed today |
| feedback-routing | Harness curator and friction routing to feedback_repo | 1.0 | crewrig.config.toml + task harness-curate | none | open | open — owner WP9 (#2155) per R36 (b); `init` records feedback_repo (0314 R14, crewrig-init.test.ts) but no check shows the curator routes to it in mode B |
| feedback-gitlab | GitLab feedback_repo / scp-style origins | 1.1 | fork origin | none | open | open — owner WP9 (#2155); refused by init (0314 R14) |
| component-build | Component build | 1.0 | node scripts/build-components.ts | `node crewrig build` | covered | specs/0315-org-build-setup-update-commands.md R5 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-build.test.ts` |
| authoring-checks | Authoring checks (quality lint, description length, versions, metadata, model-mappings check, skill evals) | 1.1 | taskfiles/governance.yml, tests.yml | none | open | open — owner WP15 (#2237); build validates format only |
| authoring-format-reference | Organization-author format reference, shipped in the archive and versioned with the pin | 1.1 | `artifacts/FORMAT.md` in the fork | none (interim: README link, #2244) | open | open — owner WP15 (#2237); delta-05 R38 |
| authoring-skill | One authoring skill, installed by setup at user scope | 1.1 | none shipped in the fork (the fork has no authoring skill; only `artifacts/FORMAT.md`) | none | open | open — owner WP15 (#2237); delta-05 R38 |
| community-promotion | Community-to-organization promotion flow | 1.1 | fork tiers | none | open | open — owner WP15 (#2237) |
| doctor-shell | doctor-shell | 1.0 | task doctor-shell | `node crewrig machine doctor-shell [--strict]` | covered | specs/0319-launcher-runtime-command-families.md R1, R2, R4 to R9 (`status: implemented`); PR #2313; `node --test scripts/tests/crewrig-runtime-history.test.ts scripts/tests/crewrig-runtime-machine.test.ts scripts/tests/crewrig-runtime-dispatch.test.ts scripts/tests/crewrig-runtime-env.test.ts scripts/tests/crewrig-runtime-closure.test.ts` |
| update-flow | Update flow | 1.0 | sync-from-upstream + rerun setup | `node crewrig update` | covered | specs/0315-org-build-setup-update-commands.md R9 (`status: implemented`); PR #2119; `node --test scripts/tests/crewrig-update.test.ts` |
| ci-scaffold | CI for the organization repository | 1.1 | fork inherits CrewRig CI, ci/org/ | none | open | open — owner WP9 (#2155) |
| component-install-unlink | Per-component install/unlink | 1.0 | install-component, unlink-component | re-running `node crewrig setup --cli <name>` installs an added or edited component and removes, through the install record under `~/.crewrig/`, an unchanged placement whose source is gone; core, `library` and `init-*` placements and the operator's files are never removed | covered | specs/0315-org-build-setup-update-commands.delta-04.md R25; PR #2275; `node --test scripts/tests/crewrig-setup-install-record.test.ts scripts/tests/crewrig-install-record-guard.test.ts scripts/tests/crewrig-install-record-tamper.test.ts` |
| upstream-sync | Upstream sync and adopt-on-edit | n/a | sync-from-upstream.ts | none | excluded | R34 item 1: replaced by the pin and update |
| link-mode | Link mode | n/a | --link, link-* targets | none | excluded | R34 item 2: would write into the read-only version cache |
| npm-deps | npm install of framework dependencies | n/a | task install-deps | none | excluded | R34 item 3: dependencies vendored in the archive |
| copilot-workspace-file | Copilot workspace settings of the CrewRig checkout | n/a | copilot-workspace-files step | none | excluded | R34 item 4: specific to that checkout |
| specs-docs-org | specs/org and docs/org sync carve-outs | n/a | sync exclusions | none | excluded | R34 item 5: exist only for the sync of upstream-sync |
| crewrig-dev-tooling | CrewRig repository development tooling | n/a | spec linter, reserve-spec-id, ticket-pickup, e2e, cli-matrix, pre-push, release publishing | none | excluded | R34 item 6: governs the framework repository |
| committed-build-outputs | Committed build outputs | n/a | build-components outputs committed | none | excluded | R34 item 7: dist/ ignored and regenerated |
