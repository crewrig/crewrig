---
id: "0323"
slug: feedback-routing-in-mode-b
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2334
version: 1.1.0
---

# Feedback routing in mode B

## Intent

A colleague who works in an organization repository created from the template (mode B) and meets a friction on an organization-owned component sees that friction reach the organization's own feedback repository, the `feedback_repo` that `node crewrig init` recorded, and never the public upstream repository. The route is proven by a runnable check that needs no CrewRig checkout, no network and no forge account. The route holds for a GitHub and for a GitLab `feedback_repo`; what does not hold on GitLab is written down in the places a maintainer reads, so that the asymmetry is explicit instead of silent. This spec covers the row `feedback-routing` of `docs/distribution-parity-matrix.md` (tier 1.0 of the 1.0.0 bar, owner decision of 2026-12-11 to 2026-12-13 recorded on epic #1822) and, since issue #2155, the row `feedback-gitlab` (tier 1.1). Issue #2334 carried the first version.

## Requirements

Grounding, read on `release/1822-distribution` at `e7a13851`: the curator opens issues on the host of each cluster's target through `gh`, `glab` or `tea` (`artifacts/library/skills/harness-curator/scripts/apply.py`); `harness-report` prints the direct-filing command for the same three forges (`friction.ts forge`); shipped library components route feedback upstream by rule (spec 0030, `scripts/check-feedback-routing.ts`); a two-root `setup` never lets the organization's `crewrig.config.toml` reroute the library tier (`scripts/lib/setup/library-provenance.ts`); no test shows the end-to-end route for an organization directory.

1. **R1 (route of an organization friction).** A friction whose payload names the organization's `feedback_repo` as its `feedback` SHALL be clustered by the curator with that repository as the target of the issue it proposes, and `--apply` SHALL open the issue there, under the precedence that spec 0316 R16 fixes (`feedback`, then `canonical`; `pick_target_repo` in `artifacts/library/skills/harness-curator/scripts/curate.py`), which this spec does not restate or change. When a friction names neither `feedback` nor `canonical`, the curator SHALL keep its existing behaviour (parked, listed as a routing failure, never opened).
2. **R2 (provenance of an organization component; owner decision 2026-12-13: no default marker in the `init` scaffold, authors write `${FEEDBACK_REPO}`).** A component authored under `artifacts/org/` of an organization directory that declares `feedback: "${FEEDBACK_REPO}"` in its `metadata.provenance` SHALL, once built by `node crewrig build`, carry in its marker the `feedback_repo` of that directory's `crewrig.config.toml`, with no `${...}` text left (specs 0316 R2 and 0315 R5). A component that declares no provenance keeps its existing behaviour (no marker, specs 0316 R8); the attribution fallback of spec 0316 then applies, and this spec does not change it.
3. **R3 (the filing path).** The two ways a friction reaches the forge SHALL both honour R1 in mode B: the curator's `--apply`, and the direct filing of `harness-report` when MemPalace is unreachable (`friction.ts forge`, which targets the payload's `feedback`). For each, the permitted path is the `gh` CLI when the target host is a GitHub host, and the `glab` CLI when it is `gitlab.com`, a host whose name begins with `gitlab.`, or a host listed in `CREWRIG_GITLAB_HOSTS`.
4. **R4 (no checkout needed).** Every command that R1 to R3 rely on SHALL be runnable from the installed skill directory of an organization workstation, by the form `node <skill-dir>/scripts/<script>.ts`, which `harness-report` already names for the high-severity trigger. The shipped text of `harness-curator` SHALL name only forms that exist in an organization repository: it SHALL NOT name `task harness-curate`, which exists only in a CrewRig checkout (the Taskfile target stays for contributors). The scheduled mode (`schedule-curator.ts`) is not part of this requirement (see Out of scope).
5. **R5 (the mode-B check; row `feedback-routing`).** A test run by `node --test` SHALL show the route end to end with no network, no MemPalace, no forge CLI and no CrewRig checkout in the path of the scripts under test. It SHALL run the copies of `curate.ts` (with its `curate.py`) and `friction.ts` that the release build ships in the archive, under `dist/library/<cli>/skills/` (`harness-curator/scripts/` and `harness-report/scripts/`), copied to a directory that holds no CrewRig repository file, and NOT the sources under `artifacts/`; a run from the checkout would not prove R4. `python3` is a precondition of the test (the curator reads its stdin mode through it); the test SHALL fail naming the missing interpreter, never skip silently. The test creates an organization directory from the scaffold of `init` (spec 0314 R15) with a given `feedback_repo`, builds one organization component whose provenance declares `${FEEDBACK_REPO}` (R2), feeds a friction naming that component's marker `feedback` to the shipped `curate.ts` in its stdin test mode (`--from-stdin`, dry run), and asserts that the report's `target_repo` is the organization's `feedback_repo` and that the direct-filing command printed by the shipped `friction.ts forge` targets the same repository. The dry run without MemPalace suffices for tier 1.0 (owner decision 2026-12-13). The same test SHALL assert the negative case: a friction on a shipped library component (marker `feedback` equal to the upstream `canonical`) stays routed upstream and never to `feedback_repo`.
6. **R6 (matrix flip).** The pull request of issue #2334 SHALL flip the row `feedback-routing` of `docs/distribution-parity-matrix.md` to `covered` in the same diff, with evidence naming R1 to R5 of this spec (`status: implemented`), the pull request and the `node --test` command of R5 (spec 0288 R33 and R36, the rules that govern a `covered` row and the owner of `feedback-routing`). It SHALL NOT flip the row `feedback-gitlab`, which R7 governs.
7. **R7 (GitLab, tier 1.1, #2155).** The check of R5 SHALL also run with a `feedback_repo` on `gitlab.com`, and assert that the report's `target_repo` is that repository and that `friction.ts forge` prints a `glab issue create` command targeting it. The curator's `--apply` SHALL require the CLI of each target's forge and no other, so that a GitLab-only workstation needs no `gh`; a test SHALL show, against a stand-in `glab` and with no `gh`, that it opens the issue on that project. The pull request that implements this requirement SHALL flip the row `feedback-gitlab` of the parity matrix to `covered`, and SHALL reduce its entry in `docs/cli-matrix/parity-gaps.md` (the source of the generated `docs/cli-matrix.md`) to what still does not hold: a project in a GitLab subgroup is not accepted as `feedback_repo` (spec 0314 R14), a host that is neither `gitlab.com` nor `gitlab.*` needs an explicit `--feedback-repo` and `CREWRIG_GITLAB_HOSTS`, and any part of the route not run on a live GitLab.
8. **R8 (interim exemptions of the `task harness-curate` token; owner decision 2026-12-13).** The implementation SHALL remove from `INTERIM_EXEMPTIONS` (defined in `scripts/lib/framework-release/self-contained-exemptions*.ts`, re-exported by `scripts/lib/framework-release/self-contained.ts`) every entry whose token is `task harness-curate`, whose ticket is `#2155` and whose file is the `SKILL.md` of `harness-curator` (the source under `artifacts/library/skills/harness-curator/` and each built copy of it under `dist/library/`), in the same diff that edits the skill text per R4. The self-contained check (the `scripts/tests/framework-release-self-contained-*.test.ts` suites, which fail on a stale entry) is the source of truth: it SHALL pass after the removal, with no entry left for that token and no new entry added. Every other entry of `INTERIM_EXEMPTIONS`, including those of `schedule-curator.ts` that carry ticket `#2155`, relates to the scheduled mode or to another ticket: this spec SHALL NOT remove or add any. The pull request of #2155 SHALL change the owner that the `schedule-curator.ts` entries name to #2581, which owns their removal, and nothing else in them.
9. **R9 (no change to public surfaces).** The implementation of R1 to R8 for issue #2334 SHALL NOT add or change a launcher command, a file of the `init` scaffold or a key of `crewrig.config.toml`, so none of the surfaces of spec 0288 R12 and ADR-0022 *Public surfaces* changes and the release stays PATCH-level for them. The surfaces that #2155 adds belong to spec 0314 (R14, R15, R21). An edit of a shipped skill text carries the version bump of `AGENTS.md` -> *Version Bump Convention*.
10. **R10 (labels on GitLab).** `setup-labels.ts --repo https://<host>/<owner>/<repo>` SHALL create the labels, or update the color and description of those that exist, through `glab` when the host is a GitLab host as R3 defines it, with the same nine labels, the same exit codes and every label attempted before a failure is reported. When `glab` is absent it SHALL exit with code 1 naming it. A GitLab URL with a deeper path (a subgroup), or with a port other than 443, which `glab api --hostname` refuses, SHALL exit with code 1 and contact no forge. Any other `--repo` value, and an absent one, keep their existing behaviour through `gh`. `--dry-run` SHALL contact no forge in either case.

## Scenarios

### Happy path

- **Given** an organization directory scaffolded by `init` with `feedback_repo = https://github.com/acme/crewrig-config`, and an organization component whose provenance declares `feedback: "${FEEDBACK_REPO}"`,
- **When** `node crewrig build` runs and a friction naming that component's marker `feedback` is given to `curate.ts --from-stdin` as a dry run, and the payload is passed to `friction.ts forge`,
- **Then** the report's `target_repo` is `https://github.com/acme/crewrig-config`, the printed `gh issue create` command targets `acme/crewrig-config` with the `harness-feedback` label, and no step reads a CrewRig checkout or the network.

### Library friction stays upstream

- **Given** the same organization directory and a friction on a shipped library skill, whose marker `feedback` is the upstream repository,
- **When** the curator clusters it,
- **Then** `target_repo` is the upstream repository and not `acme/crewrig-config`, so the organization's repository never receives frictions about components it does not own.

### Failure path: no usable target

- **Given** a friction naming neither `feedback` nor `canonical`,
- **When** the curator runs `--check` or `--apply`,
- **Then** the cluster is listed as a routing failure and parked, no issue is opened blind, and the run exits as it does today.

### GitLab organization

- **Given** an organization repository on GitLab whose author ran `node crewrig init` with `origin` `git@gitlab.com:acme/crewrig-config.git` and no `--feedback-repo`,
- **When** the labels are created with `setup-labels.ts --repo https://gitlab.com/acme/crewrig-config` and a friction on an organization component is curated with `--apply`,
- **Then** `feedback_repo` is `https://gitlab.com/acme/crewrig-config` (spec 0314 R14), and the labels and the issue are created on that project through `glab`, never upstream.

## Out of scope

- Row `ci-scaffold` (forge-matched CI pipeline scaffolded by `init`): spec 0314 R21 to R24.
- A project in a GitLab subgroup as `feedback_repo`: tracked by its own issue.
- Removal of the `schedule-curator.ts` interim exemptions: issue #2581, once the scheduler script runs from an installed skill without the service layer of a CrewRig checkout.
- The scheduled mode of the curator in an organization (`schedule-curator.ts`): it still needs a CrewRig checkout, and on-demand runs plus the high-severity trigger of `harness-report` cover tier 1.0.
- Installing MemPalace and the Python package that the curator reads the wing with (row `mempalace-install`, WP13, #2235), and the library-skill installation check (row `library-skills`, WP13).
- Any new launcher command for the curator (for example `node crewrig curate`).
- A default feedback marker in the `init` scaffold (owner decision 2026-12-13).
- Dependabot or Renovate configuration, and the authoring guidance that tells an organization author to write `${FEEDBACK_REPO}` in a component's provenance (row `authoring-format-reference`, WP15, #2237).

## Open questions

None. The five questions of the first draft were closed by the owner at the gate of 2026-12-13: issue #2334 carries this spec and #2155 keeps `ci-scaffold`; the GitLab gap was recorded in `docs/cli-matrix/parity-gaps.md` until #2155 lifted it (R7); the `task harness-curate` exemptions go in the implementation PR (R4, R8); no default feedback marker in the scaffold (R2); the `--from-stdin` dry run without MemPalace suffices for tier 1.0 (R5).
