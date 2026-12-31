# ADR 0022 — Distribution model

<!-- crewrig-doc: section=architecture-adr nav_order=220 published=true title="ADR 0022 — Distribution model" -->

**Status:** Accepted (issue #1839, epic #1822 WP1). Decided by
[spec 0288](../../specs/0288-distribution-model.md) R1 to R15 and the owner
decisions it records. **Nothing described here is available on `main` until the
final merge of spec 0288 R29; until then, adopting from `main` remains the fork
model of [`docs/adoption-guide.md`](../adoption-guide.md) (R30).**

## Context

Adopting CrewRig today means forking the whole framework and keeping the fork in sync ([epic #1822](https://github.com/crewrig/crewrig/issues/1822) section 1). Options A (npm package), B1 (committed launcher plus a JS release asset) and B2 (launcher plus a standalone binary) were compared in [this comment](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6417169946); the owner chose B1 in [this one](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6776004630).

- Goal: an organization repository carries a launcher and a pin; anyone who clones it and runs a command gets exactly the pinned framework version, verified, fetched once, reused offline.
- Constraints: Node.js 24 floor (`scripts/lib/node-floor-guard.js`); no shell, `.cmd` or `.ps1` file in the repository since epic #1231; corporate proxies may block `github.com`; the public contract stays minimal (the `crewrig init` scaffold).
- Non-goals: implementing the release unit, the launcher or `crewrig init` (WP2 to WP4); signatures; the standalone binary; authenticated mirrors.

## Decision

### Default channel and secondary channels

- **B1 is the default channel** (R1): a launcher and a pin file committed in the organization config repository. Documentation and the `crewrig init` scaffold present it, and no other, as the default.
- **npm is an optional secondary channel** (R11): if a version is published there, the package is built from the same build output as the archive and carries the same files. Publishing on npm is not required.
- **B2 (standalone binary) is deferred to WP8**, where it is the candidate answer to the Node.js prerequisite of non-technical users.
- Fork mode stays a permitted, non-default path (R1).

### Launcher

One Node.js file named `crewrig` at the root of the organization repository, invoked as `node crewrig <command> [arguments...]` on Linux, macOS and Windows (R2). The `#!/usr/bin/env node` shebang makes `./crewrig` a POSIX convenience, not the documented form. It uses only Node.js built-ins, enforces the Node.js 24 floor before any download (R3), and ships with no shell, `.cmd` or `.ps1` companion.

### Pin and integrity

The pin file records an exact SemVer version and the SHA-256 of that version's archive (R4). **A pinned SHA-256 is the v1 integrity guarantee**: the launcher refuses any download whose digest differs, and nothing can disable the check (R7). Signature verification (Sigstore/cosign) is deferred; adding it later is expected to be an additive change to the pin file (spec 0288 *Out of scope*). Verified versions are cached under `~/.crewrig/versions/<version>/` (R7).

### Release asset

The asset of a framework version is one archive, `crewrig-<version>.tgz` (R8), holding the bundled entry point, every data file `setup` deploys, and the hook scripts, which keep running as `node <script>.ts` from the extracted directory. The digest covers the whole archive.

### Release unit and tags

The framework becomes a release unit of its own, distinct from the extension units (R9). Stable tags are `crewrig-v<X.Y.Z>`, made from `main` only; prerelease tags are `crewrig-v<X.Y.Z>-next.<N>`, pushed by hand on the release branch (R26). The first stable version is `1.0.0`, released from `main` after the final merge (R9, R25). No extension may be named `crewrig`. A published asset is never replaced. SemVer applies to the public surfaces below alone (R10).

### Mirror base URL

The base URL defaults to `https://github.com/crewrig/crewrig/releases/download` (R6). An organization may set its own value in its repository, and an environment variable overrides it for one invocation. The path layout below the base is the GitHub Releases layout for every mirror, so an Artifactory or Nexus generic remote proxying `github.com` serves it unchanged. The launcher has one code path whatever the base.

### Release integrity and release-branch regime

Release integrity (prerelease provenance, credential confinement, tag creation, immutability, authenticity) is **specified and verified by WP2 of epic #1822, under spec 0288 R31**. WP2 to WP4 land on `release/1822-distribution` under the regime of spec 0288 R16 to R31, which this ADR does not restate.

### Where the public surfaces are enumerated

The single enumeration that R13 requires is the *Public surfaces* section of this ADR.

## Public surfaces (R12, R13)

**Nothing listed here is available on `main` until the final merge of spec 0288 R29; until then, adopting from `main` remains the fork model of [`docs/adoption-guide.md`](../adoption-guide.md) (R30).**

| Surface | Item | Fixed by |
|---|---|---|
| 1. Pin file | Path `crewrig.pin.json`; members `version` (exact version), `sha256` (64 lowercase hexadecimal characters) and `base_url` (base URL); the plain-URL, base-URL and exact-version grammars; unknown members ignored (spec 0314 R1 to R3) | WP3 spec |
| 2. Launcher | Invocation `node crewrig <command> [arguments...]` (R2); the forwarding rule (spec 0314 R5); the archive items `crewrig.entry.json`, its member `entry` and the spawn form (spec 0314 R6); the release build's self-contained check, which refuses an archive whose shipped components name a CrewRig repository path (spec 0310 R20, spec 0318 R5), and the generated format reference of spec 0320 R5 with it | spec 0288 R2; WP3 spec; spec 0310 R20; spec 0318 R5; spec 0320 R5 |
| 2. Launcher | Command `init` with `--feedback-repo <url>`, and without it the `origin` remote, which never designates `canonical_repo` (spec 0314 R14), and with `--ci <github\|gitlab\|none>`, and without it the forge detected from the host of `origin` (spec 0314 R21); environment variable `CREWRIG_GITLAB_HOSTS`, the GitLab hosts that `init` recognises beyond `gitlab.com` and `gitlab.*` (spec 0314 R14, R21); commands `build`, `setup` and `update` with `--org-dir`, `--cli` and `--answer`, and the refusals of spec 0315 R2 (`--link`, a repeated or unknown option, a missing `--cli`); command `catalog` with the subcommands `status` and `adopt`, `--org-dir`, and `--overwrite <catalog>/<file>` (`adopt` only, repeatable), which compares the entries of `config/teams`, `config/expertise` and `config/level` with those of the pinned version and adopts the new ones (spec 0315 R49) | WP3 spec; spec 0315 R1, R2; spec 0315 R1, R49 |
| 2. Launcher | Exit codes 10 to 14, the launcher's alone (spec 0314 R10); exit codes 1 and 2 of `init` (spec 0314 R14, R20); exit codes 0, 1 and 2 of `build`, `setup`, `update` and `catalog`, and `update`'s mapping of a launcher code from 10 to 14 to 1 (spec 0315 R3, R9, R49) | WP3 spec; spec 0315 R3, R9, R49 |
| 2. Launcher | Environment variable `CREWRIG_RELEASE_BASE_URL`, the base-URL override (spec 0314 R8, R11); the four commands (`build`, `setup`, `update` and `catalog`) add no variable, strip the classes of spec 0315 R12 (`CREWRIG_*` other than the base URL, `MEMPALACE_*` outside the six-name allowlist, `MCP_DAEMON_REPLACE_DEADLINE`) and pass exactly the six allowlisted `MEMPALACE_*` settings through (spec 0315 R12); `CREWRIG_TLS_CA` is the one variable of those classes that `setup` and `update` read, for the TLS step only, and do not strip, while `build` and every family strip it (spec 0315 R52, spec 0319 R10) | WP3 spec; spec 0315 R12 |
| 2. Launcher | Command family `mempalace` with the subcommands `doctor`, `status`, `switch-http`, `rotate-token`, `repair` (`--restore-backup` or `--reset-none`), `stop` and `uninstall-daemon`, and the refusals of spec 0319 R2 (an unknown or missing subcommand, `--org-dir` and any argument outside the closed set exit 2); exit codes 0, 1 and 2, a child's code 10 to 14 reported as 1; the environment of the family: `CREWRIG_*` and `MEMPALACE_*` stripped except the six-name allowlist of spec 0315 R12 (spec 0319 R1, R2, R4, R6) | WP14 spec |
| 2. Launcher | Command families `history` (`import <claude\|gemini\|copilot\|antigravity>`, no option; `prune` with `--days <n>`, `--apply`, `--project <name>`, each at most once) and `machine` (`playwright-mcp`; `doctor-shell` with `--strict`), the refusals of spec 0319 R2 (an unknown or missing subcommand, `--org-dir`, an option outside the closed set exit 2); exit codes 0, 1 and 2; the environment of the families: `history` keeps the six `MEMPALACE_*` settings of spec 0315 R12 and `machine` none, every other `CREWRIG_*` and `MEMPALACE_*` variable is stripped (spec 0319 R1, R2, R4, R6) | WP14 spec |
| 2. Launcher | Command family `usage` with the subcommands `query`, `price`, `task` (`set`, `show`, `clear`), `attribute` (`add`, `list`, `explain`), `prune`, `inventory` (`list`, `delete`), `mirror`, `drain`, `dashboard` (page, `serve`, `report`) and `backfill`, each with the closed option set of spec 0319 R2, and the refusals of that requirement (an unknown or missing subcommand or verb, `--org-dir` in every subcommand but `usage price`, an option outside the closed set exit 2; `usage price` alone takes `--org-dir <path>` at most once, the working directory when absent, spec 0320 R14); exit codes 0, 1 and 2; the environment of the family: the explicit allowed list of spec 0319 R6 (the documented `CREWRIG_USAGE_*`, `CREWRIG_SESSION_ID` and `CREWRIG_TASK_DECLARATION_TTL_MS` settings and the six `MEMPALACE_*` settings), every other `CREWRIG_*` and `MEMPALACE_*` variable stripped; `usage dashboard --out` refused beneath the version cache (spec 0319 R1, R2, R4 to R6) | WP14 spec |
| 2. Launcher | Command family `author` with the subcommands `format` (`--path` or `--section <slug>`, not together), `check` (`[<name>...] [--strict] [--json] [--base <ref>]`), `evals` (`<skill> [--mock] [--out <dir>]`, a real run refused) `promote` (`<skill\|agent\|command> <name> [--dry-run]`), `pack` (`[<name>...]`, the archives of surface 4), `lock` (`<name>...`) and `publish` (`[--dry-run \| --propose]`, which publishes each organization extension as a release of the publication place and proposes the lock that names it), `--org-dir <path>` at most once in each; exit codes 0, 1 and 2 (a usage error), never 10 to 14 (spec 0320 R1, R4, R11, R13, R15, R24; spec 0332 R6, R10, R13; spec 0333 R1 to R7) | spec 0320 R1, R4, R11, R13, R15, R24; spec 0332 R6, R10, R13; spec 0333 R1 to R7; spec 0315 R55 |
| 2. Launcher | Command `components` with `--org-dir <path>` at most once; exit codes 0, 1 and 2, never 10 to 14; the comparison of `author check`, run without a component name, with `CREWRIG-COMPONENTS.md`: a different file is an error, an absent one a notice (spec 0331 R11, R12, R15, R16). The content and layout of the file are not part of the surface | spec 0331 R11, R12, R15, R16, R20 |
| 1. Pin file | Member `base_url`, the per-organization base URL value (spec 0314 R2, R8) | WP3 spec |
| 3. `crewrig.config.toml` | Keys `canonical_repo` (`https://github.com/crewrig/crewrig`) and `feedback_repo` (a repository URL `https://<host>/<owner>/<repo>`, or a deeper path on a GitLab host), both strings, with their meaning; every line ends with a line feed (spec 0314 R16) | WP3 spec |
| 4. Organization directories | The paths of spec 0314 R15: `config/ORGANIZATION.md`, `config/TOOLS.md`, `config/expertise/`, `config/teams/`, `config/level/`, `artifacts/org/skills/`, `artifacts/org/agents/`, `artifacts/community/hooks/`, and at most one CI pipeline, `.github/workflows/crewrig.yml` or `.gitlab-ci.yml`, whose presence and path are part of the surface and whose content is not (spec 0314 R23); the catalogs that `init` copies are refreshed from the pinned version only by `catalog adopt`, and `config/expertise/<name>.md` is written by the `init-expertise` skill (spec 0315 R48, R49); `config/SOUL.md` and `config/PROFILE.md` (personal, git-ignored, written by the user's commands), `config/SOUL.md.template` and `config/PROFILE.md.template` (optional, organization-owned, read first), the `.gitignore` lines `config/SOUL.md`, `config/PROFILE.md` and `dist/` that `build` ensures, and `dist/` as the ignored output of `build`; `artifacts/community/hooks/` holds hooks in the format of the *hooks* row below (spec 0315 R5 to R8) | WP3 spec; spec 0315 R5 to R8 |
| 4. Organization directories (author commands) | `artifacts/org/` and `artifacts/community/` are the subject of `author check` and of `author promote`, which moves a component from the second to the first; `dist/evals/` holds the output of `author evals`; `author format` and `author check` write nothing in the organization directory (spec 0320 R2, R11, R13, R15); `dist/extensions/` holds the archives of `author pack` and `author lock` writes the lock of surface 4 (spec 0332 R6, R10, R13) | spec 0320 R2, R11, R13, R15; spec 0332 R6, R10, R13 |
| 4. Organization directories (extensions) | The layout `extensions/org/<name>/`, a directory holding an `extension.json` in the format of the `core` and `library` extensions (spec 0321 R8), with the optional member `assistants` (a non-empty list of `claude`, `gemini`, `copilot` and `antigravity`, which replaces the organization's list for that extension); the declarations `extensions/org/crewrig-extensions.json`, members `schemaVersion` (the number 1), `publication` (`forge` `github`, `gitlab` or `gitea`, `host`, `repository`), and optionally `assistants`, `forced` and `removal` (`default` and `byName`, each `report`, `ask` or `auto`); the lock `extensions/org/crewrig-extensions.lock.json`, members `schemaVersion` (the number 1) and `extensions` (from name to `version`, `tag` `<name>-v<version>`, `asset` `<name>-<version>.tgz` and `sha256`); the release of a version on the publication place, tag `<name>-v<version>` with the asset `<name>-<version>.tgz`, never replaced once published, and the request branch `crewrig/extension-lock` of the organization repository, one commit on the default branch that holds the lock (spec 0333 R3, R6); the artifact `dist/extensions/<name>-<version>.tgz`, a gzip-compressed ustar archive whose root is the extension root with no wrapper directory, holding the files of spec 0321 R8, every launched file and the files it loads through a relative path, and no `node_modules` (spec 0332 R1 to R10) | spec 0332 R1 to R10, R14; spec 0333 R3, R6 |
| 4. Organization directories (overlays) | The overlay paths of spec 0315 R16, each optional: `AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json` and `model-mappings/<target>.org.yml` for the four targets `claude`, `gemini`, `copilot` and `antigravity`; `artifacts/community/` and `artifacts/org/`, the tiers of the organization, each holding `skills/`, `agents/`, `commands/`, `policies/`, `mcp-servers/`, `themes/` and `hooks/`, which `build` compiles into `dist/<tier>/` and `setup` installs, on opt-in per tier, to the fork-mode destination of each type and CLI, printing one line for each pair that has none; `extensions/org/`, which `build` and `setup` resolve and do not read (read by WP10, R24). A two-root run reads them from the organization directory through one path-class table, refuses a link that leads out of that directory, and validates each present overlay before any write: one stdout line names the absent overlays, and a malformed file ends the command with code 1 naming it. Re-running `setup` is the per-component install and removal: for each CLI, `setup` writes an install record under the user's `~/.crewrig/` listing the `org` and `community` placements it made, and removes, with one line each, a recorded placement whose source the organization directory no longer holds and that is unchanged since it was written; the record's location and format are otherwise internal `extensions/org/` is read by the `author` commands (spec 0332 R8); `build` and `setup` do not read it (spec 0315 R24). | spec 0315 R13, R16 to R19, R24 to R27, R30 |
| 4. Organization directories (hooks) | The format of a hook under `artifacts/<tier>/hooks/<name>/`: the manifest `hook.json` and its closed key list (spec 0324 R3), the neutral events `pre-tool` and `session-end` (R4), the contract of the script (R5) and its input (R6). A new event, `tools` value, manifest key or input field is a minor change; removing or renaming one is major. The runner's command line, the location of the copies and the install record are internal | spec 0324 R3 to R6, R24 |
| 4. Organization directories (component list) | Path `CREWRIG-COMPONENTS.md` at the root, generated by `init` and `node crewrig components`; `build`, `setup` and `update` do not write it (spec 0331 R1, R13, R14) | spec 0331 R1, R13, R14 |

- **Rule (R13).** A surface absent from this table is internal, even when an organization depends on it. Adding or removing a surface is a change to this table recorded by an ADR or a spec.
- **Internal surfaces (R12).** `scripts/`, the `Taskfile.yml` targets, the archive's internal layout, the cache layout under `~/.crewrig/versions/`, specs, ADRs and the lifecycle carry no SemVer promise.
- **How the table changes.** The WP3 or WP4 implementation PR that ships a named item edits its row in place, on `release/1822-distribution`, and appends one dated line to the change log below. No amendment adds a dated section to this ADR, so the table stays the one place of R13. A one-file spec-PR never carries this edit.

Change log:

- 2026-11-10 — Table created with every item unnamed (issue #1839).
- 2026-11-22 — WP3 items named (issue #2101, spec 0314); the WP4 parts of the shared rows stay pending.
- 2026-11-22 — WP4 items named (issue #2114, spec 0315 as amended): the commands, their exit codes, the environment and the organization paths.
- 2026-12-10 — Organization overlay paths named (issue #2234, spec 0315 R16 to R17, R24, R27 and R30): the path-class table, the link refusal and the preflight of `build` and `setup`; the first of the five pull requests of WP12.
- 2026-12-10 — Organization tiers and authored types named (issue #2253, spec 0315 R18, R19, R26): `artifacts/community/` and `artifacts/org/` are compiled and installed from the organization directory with their `commands`, `policies`, `mcp-servers` and `themes`; the third of the five pull requests of WP12.
- 2026-12-10 — Install record stated (issue #2234, spec 0315 R25, R27): `setup` writes an install record per CLI under `~/.crewrig/`, through which a re-run removes the organization placements whose source is gone; the last of the five pull requests of WP12.
- 2026-12-11 — `catalog` named and the catalog update path stated (issue #2235, spec 0315 R48 to R50 and spec 0318 R2): `catalog status` and `catalog adopt`, their options and exit codes, and `init-expertise` written into `config/expertise/`.
- 2026-12-12 — Runtime command family `mempalace` named (issue #2236, spec 0319 R1, R2, R4, R6): the first of the pull requests of WP14; the families `history`, `machine` and `usage` follow in their own pull requests.
- 2026-12-12 — Runtime command families `history` and `machine` named (issue #2236, spec 0319 R1, R2, R4, R6): the second of the pull requests of WP14; the family `usage` follows.
- 2026-12-12 — Runtime command family `usage` named (issue #2236, spec 0319 R1, R2, R4 to R6): the third of the pull requests of WP14; `CREWRIG_TLS_CA` for `setup` and `update` and the dead instructions follow.
- 2026-12-26 — Component list named (issue #2630, spec 0331): the command `components`, the path `CREWRIG-COMPONENTS.md` and the comparison of `author check`.
- 2026-12-17 — `CREWRIG_TLS_CA` read by `setup` and `update`, not stripped (issue #2236, spec 0315 R52, R53, spec 0319 R10): the fourth of the pull requests of WP14; the launcher's own download of the archive still reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` only (spec 0319 open question 2); the dead instructions follow.
- 2026-12-11 — Self-contained check named as a build condition of the archive items (issue #2235, spec 0318 R5, spec 0310 R20): the release build refuses an archive whose shipped components name a CrewRig repository path.
- 2026-12-23 — CI pipeline of the organization repository named (issue #2155, spec 0314 R15, R21, R23): the option `--ci` of `init`, the detection from `origin`, a GitLab scp-style `origin` accepted as `feedback_repo`, and the two pipeline paths.
- 2026-12-23 — `usage price --org-dir <path>` named as the one exception to the refusal of `--org-dir` in the `usage` family (issue #2237, spec 0320 R14, R58): the organization's `model-prices.org.json` is read through the overlay resolver and validator of spec 0315 R16, R17 and R23.
- 2026-12-23 — Command family `author` named, with the organization paths of its checks and promotion (issue #2237, spec 0320 R1, R2, R4, R11, R13, R15, R17): `format`, `check`, `evals` and `promote`; the authoring skill and `usage price` follow in their own pull requests.
- 2026-12-23 — Organization hooks named under surface 4 (issue #2116, spec 0324 R24): the hook format becomes public, and `artifacts/community/hooks/` stops being reserved.
- 2026-12-24 — Authoring skill `org-authoring` named as a library skill (issue #2237, spec 0320 R7 to R10 and R21, spec 0324 R22): setup installs it at user scope with the other library skills; it writes organization components and hooks from the format reference of the pinned version, and `author check` and `author promote` do not cover hooks, which `build` checks.
- 2026-12-26 — GitLab subgroups and `CREWRIG_GITLAB_HOSTS` (issue #2580, spec 0314 R14, R16, R21): on a GitLab host `feedback_repo` may have more than two path segments, and `init` reads the variable that the curator already reads, for the feedback repository and for the pipeline.
- 2026-12-30 — Organization extensions named (issue #2663, spec 0332 R1 to R10, R13, R14): the layout `extensions/org/<name>/`, the declarations and the lock, the artifact and its tag, and the commands `author pack` and `author lock`; `build` and `setup` still do not read `extensions/org/`.
- 2026-12-31 — Organization extension releases named (issue #2664, spec 0333 R1 to R7): the command `author publish` with `--dry-run` and `--propose`, the release tag `<name>-v<version>` and asset `<name>-<version>.tgz` on the publication place, and the request branch `crewrig/extension-lock`; the listing and installing of extensions follow in #2665.

## Rejected alternatives

- **npm as the default channel (option A).** Rejected: one more prerequisite (npm) and one more command per user, a `package.json`, lockfile and `node_modules/` in every organization repository, and npm reads as foreign tooling to non-JavaScript teams ([comparison](https://github.com/crewrig/crewrig/issues/1822#issuecomment-6417169946)). Kept as the optional channel of R11.
- **B2 (standalone binary) from v1.** Rejected: a per-OS build matrix, macOS and Windows code signing, and hooks rewired through the binary, while the robustness of a Node.js single executable on the current code base is unmeasured. Deferred to WP8.
- **A shell/`.cmd` (or PowerShell) launcher pair.** Rejected: B1 already requires Node.js 24, and the repository has held no `.sh`, `.cmd` or `.ps1` file since epic #1231 (R2); a pair would add two scripts to maintain and test per platform.
- **A single-file bundle (`crewrig.mjs`).** Rejected: `setup` deploys data files and hooks run as `node <script>.ts` from the extracted version directory, which one JavaScript file cannot carry (R8).

## Consequences

- The framework gets its first release unit; WP2 adds it beside the extension units, whose tag format and flow stay unchanged (R9).
- An upgrade is a reviewed change to the pin file in the organization repository, the only path to a new version (R4).
- Integrity rests on one digest per version. A compromised release page could hand an author a matching pin for a malicious asset, which is why WP2 must specify release authenticity (R31) before any release ships.
- Node.js 24 stays a user prerequisite until WP8 decides on B2.
- `~/.crewrig/` gains a `versions/` cache that the launcher never prunes (R7; pruning out of scope).
- This ADR becomes a mutable registry: every future public surface edits its *Public surfaces* table.

## Devil's advocate

The strongest counter-argument: option A gets pinning, integrity, proxying and Renovate support for free from npm, and B1 rebuilds each of them (digest check, cache, mirror URL, regex Renovate manager) in a launcher that every organization then carries, for the gain of one command and one prerequisite. The answer: the rebuilt parts are small and testable without a network (R27), the mirror layout reuses what Artifactory and Nexus already proxy, and npm stays available from the same artifact, so an organization that prefers it loses nothing. A second objection concerns placement: an enumeration inside an ADR is prose, not a machine-readable manifest that a future SemVer check could read. That check is out of scope today; WP6, when adopter documentation exists, is the point to revisit the placement.
