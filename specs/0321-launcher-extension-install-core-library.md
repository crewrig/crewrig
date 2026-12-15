---
id: "0321"
slug: launcher-extension-install-core-library
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2156
version: 1.0.0
---

# Install the core and library extensions from an organization directory (WP10 of epic 1822, tier 1.0)

## Intent

A colleague of an organization config repository, who has the launcher, the pinned framework version and no checkout of the framework, can install the CrewRig core extension (`hello-world`) and any library extension into the assistants present on their machine, and see which extensions are available, with no `task` and no clone of the framework. Today only the fork mode serves this, through `task` targets, and the distribution documents never mention extensions, so the rows `ext-core` and `ext-library` of the parity matrix stay `open`. When the library ships no extension, which is the case today, the user is told so plainly and nothing fails. The organization's own extensions (`ext-org`) and extension authoring (`ext-authoring`) belong to a later tier and are not covered here.

## Requirements

Parent specs: `specs/0288-distribution-model.md` (R12, R13, R33, R35, R36), `specs/0314-org-template-launcher-pin-init.md` (R5, R10), `specs/0315-org-build-setup-update-commands.md` (R3, R9, R12, R16 and R24) and `specs/0319-launcher-runtime-command-families.md` (R1, R2, R6). Wherever this spec is silent they govern; the launcher itself does not change (0314 R5). Pointers read in the worktree of this ticket at `release/1822-distribution` @ `277699e3` on 2026-12-15. This spec lands on `release/1822-distribution` only (0288 R16, R18). Its tier is 1.0 of the owner's two-tier bar of 2026-12-11; `ext-org` and `ext-authoring` are tier 1.1 (see Out of scope).

Shared definitions. The **install flow** is the way a user of an organization directory installs and lists extensions; its invocation form is `node crewrig extension install <name>... [--cli <claude|gemini|copilot|antigravity>]...` and `node crewrig extension list` (the option table is R9), an **internal** launcher family (owner decision 2026-12-13): it is not listed in the ADR-0022 *Public surfaces* table and carries no SemVer promise. The family name `extension` is added to the entry point's dispatch beside the families of spec 0319 R1, and the launcher itself does not change (0314 R5). The **task form** is the `task` target of a checkout of the framework. The **tiers** are the `core` and `library` directories under `extensions/` that the framework owns.

**Assumptions.**

- A one-day spike before the PLAN stage SHALL confirm that the extension's runtime dependencies can be made self-contained (R12). Fallback: if the spike shows they cannot, R12 is re-decided by the owner before the PLAN stage, and no implementation starts on R12 meanwhile.

**Decision record (owner decision 2026-12-13, after the architect study).** The retained option bundles each extension's entry point with its runtime dependencies at release time, with esbuild as a development dependency of the build host only. Options not retained, with approximate measurements dated 2026-12-13: (a) vendor `node_modules` in the archive, rejected for its weight, about 17.6 MB and about 3.7 thousand files for the one extension; (b) fetch the `<ext>-v<version>` release assets, rejected because those assets carry no runtime dependencies (`scripts/lib/extension/gemini-render.ts` copies the tree without `node_modules`) and the option needs a second download path and a frozen pin member or digest table.

1. **R1 (core extension, no checkout).** From an organization directory with the launcher and a pin, a user SHALL be able to install the core extension `hello-world` for the assistants named by `--cli` (R9), or for every present assistant when none is named, through the install flow, with no `task` and no checkout of the framework. The result SHALL be the one the task form `install-extension-all` gives for each present assistant: the same placements, per assistant, for the extension at the pinned version. A user who names an extension that no tier holds SHALL get exit code 1 and one message naming it and listing the extensions that are available; nothing is written.
2. **R2 (library extensions).** The install flow SHALL install any extension of the `library` tier by the same path as R1, with no rule of its own. The library ships empty today (`extensions/library/README.md` is its only file): when it holds no extension, the install flow SHALL say so in one line on standard output, exit 0, and write nothing. A library extension added later SHALL become installable by adding its directory, with no change to the flow's code. A test SHALL show this with a fixture library extension.
3. **R3 (list).** The install flow SHALL offer a read-only listing that names, for each extension of the `core` and `library` tiers, its tier, its name and its version, and, for each assistant, whether it is installed on this machine. The listing SHALL write nothing and SHALL exit 0, including when the library holds no extension (one line saying so, as R2).
4. **R4 (source and version).** The extensions the flow installs SHALL be those shipped inside the framework archive of the pinned version (R12), never a different version fetched at install time. The pin's single SHA-256 covers them, since they are archive content (0314 R7), and the base URL of the pin (0314 R8) SHALL remain the only network location used: the flow adds no download, no pin member and no digest of its own. An archive whose extension tree was altered after the release fails the existing integrity check of the launcher (0314 R8, R10). That check does not catch an archive built without `dist/extensions` whose digest matches the pin: for such an archive `install` and `list` SHALL exit 1 with one message naming the missing tree `dist/extensions`, and write nothing (an absent `dist/extensions/library` alone is the empty library of R2, R12). An extension named by the user that the archive does not hold SHALL be refused as R1 says, installing nothing and leaving the user's assistants unchanged.
5. **R5 (opt-in, idempotent, no surprise).** The install flow SHALL install an extension only when the user names it (or names `all`); `setup` SHALL NOT install the core demonstration extension as a side effect (owner decision 2026-12-13: the core demonstration extension is opt-in only and never installed implicitly). Running the flow twice for the same extension and version SHALL leave the installed copy byte-identical and exit 0. An assistant that is present is installed when `--cli` names it or when no `--cli` is given; an assistant that is absent from the machine SHALL be skipped with one line naming it, as the task form `install-extension-all` reports `[SKIPPED]`, and SHALL NOT make the run fail; when every assistant is absent the run SHALL say so and exit 0 with nothing written. This exit 0 is a deliberate difference from the task form `install-extension-all`, which exits non-zero when every target is skipped: the flow treats "nothing to do on this machine" as a success, like the empty library of R2, and an organization user running it from a script or a fresh machine is not told of a failure; it applies to the flow only, and the task form keeps its exit status (R11).
6. **R6 (prerequisites).** Installing an extension of the pinned version SHALL need Node.js and the assistant's own tools only, which is what the launcher already needs: it SHALL NOT require `task`, a compiler, a package manager run, a `node_modules` directory or a network access beyond R4. The installed tree SHALL run with Node.js alone because its entry point is self-contained (R12). Where an extension's tree in the archive lacks its bundled entry point, the flow SHALL fail with exit code 1 and a message naming the extension and the missing file, rather than install a tree that does not run.
7. **R7 (exit codes and environment).** The install flow SHALL exit with exactly one of `0` success (including the empty library of R2 and the all-skipped case of R5), `1` any failure other than a usage error, and `2` a usage error (an unknown or missing subcommand or option, a repeated identical `--cli` value, or any other case that R9 lists); no code from 10 to 14 SHALL ever come from it (0314 R10, 0315 R3). Every failure SHALL print one message naming the extension, assistant or step at fault, and SHALL NOT print a credential, a signed query string or a stack trace. The flow SHALL run under the environment policy of spec 0319 R6: the closed per-family table gains a row for the `extension` family that allows no variable, so that the entry strips every class before any module loads and the extension scripts the flow runs inherit no `CREWRIG_*` variable other than the base URL, no `MEMPALACE_*` variable and no `MCP_DAEMON_REPLACE_DEADLINE`. Spec 0319 R7 (no secret on a command line, in a line written or in a child's environment) and R8 (terminal-safe output, which covers the extension name the user typed when a message echoes it) govern the family as they govern the others; R9 (absent input) is met by the messages of R1, R2, R4 and R5, which name what is absent, and no route beyond `node crewrig extension list` is named, since no command provides an extension the archive lacks.
8. **R8 (shipped content is self-contained; the check is the source of truth).** The framework archive SHALL gain exactly one manifest line, `dist/extensions`, in `scripts/lib/framework-release/manifest.txt`, covered by the archive-closure check. The built tree of an extension under `dist/extensions` SHALL ship every file that the installer modules of R11 read from an extension tree to give the placements of the task form (R1), and no other: the extension manifest, the package manifest that carries the extension's name and version for its provenance markers and sidecar, the self-contained entry point and the content directories the manifest names (commands, skills, agents, hooks and the context source); its `README.md`, `CHANGELOG.md`, documents and sources SHALL NOT ship. The dependency members of the package manifest are inert once the entry point is self-contained (R12), and no `node_modules` directory ships. Every shipped file of the tree, the manifest included, SHALL name no CrewRig repository path and no `task` target: a file that names one SHALL be rewritten by the build step, or covered by a named entry of the check's interim exemption list, which holds file, token and owner ticket for each entry and is not a list written in a spec (it lives in the check's code, `INTERIM_EXEMPTIONS` in `scripts/lib/framework-release/`, and in the matrix row `shipped-components-self-contained`). A file of a shipped extension SHALL be rewritten by the build whenever it can be; an entry is for text that cannot be rewritten, and its ticket is the one that removes it. The self-contained check (0310 R20, 0318 R5) SHALL be the source of truth for which files each applies to. The check SHALL gain an exemption class for bundled third-party code (the self-contained entry point), which is a class of 0318 R5 and not an entry of the interim list, and SHALL still refuse shipped text that names a repository path or a `task` target. The implementation pull request SHALL make these amendments in place, with a `version` bump and no delta-spec (ADR-0029): spec 0310 (R3, the archive contents, and R20, the check, folded into the base by #2335, which left 0310 with no delta-spec), spec 0318 (R3, the shipped set gains `dist/extensions`, and R5, the exemption class, the requirement that the new exemption entries and the new class amend; it has no delta-spec), spec 0319 (R1, R6 and R12: the internal `extension` family extends the accepted commands, gains its row of the closed environment table and extends the closure test; R7 to R9 are not amended, they apply as written (R7 of this spec); fold its `delta-01` first, as the fold-on-touch rule requires) and spec 0288 (R8, the archive contents; its deltas were folded by #2335). A spec among these that still has a delta-spec on the release branch at that time SHALL be folded in the same pull request.
9. **R9 (internal surface, closed option table, documented as unstable).** The `extension` family SHALL NOT be added to the ADR-0022 *Public surfaces* table, and the implementation pull request SHALL say so (0288 R13: a surface absent from the table is internal). The family SHALL accept exactly the following, and SHALL refuse anything else with exit code 2, one message that lists what is accepted, and nothing written (the closed-table rule of spec 0319 R2): `install <name>... [--cli <name>]...`, where `<name>` is one or more extension names or the single word `all`, and `--cli` takes one of `claude`, `gemini`, `copilot` or `antigravity` (the names of `setup --cli`), may repeat with different values, and, when omitted, means every assistant present on the machine; and `list`, which takes no option and no argument. An unknown or missing subcommand, `install` with no name, an unknown option, `--org-dir`, a value outside the four names and a repeated identical `--cli` value are usage errors. `docs/layers.md` and the README of the organization template SHALL say how an organization user installs an extension, naming the launcher form first and stating that the family is unstable and may change without a SemVer promise.
10. **R10 (matrix rows).** The implementation pull request SHALL flip the rows `ext-core` and `ext-library` of `docs/distribution-parity-matrix.md` to `covered` in its own diff, each with the requirement, the merged pull request and the check, and each check SHALL run the flow on a fixture organization directory with no checkout and no `task` on `PATH`, on Linux and `windows-latest`. The rows `ext-org` and `ext-authoring` SHALL stay `open`, their evidence rewritten to name tier 1.1 and the issue that owns them. The row `ext-library` SHALL cite the fixture library extension of R2, since the library ships empty.
11. **R11 (fork mode unchanged).** The `task` targets of fork mode (`install-extension-all` and the per-assistant install targets of `taskfiles/extensions.yml`) SHALL keep working with no change to their behavior, and the install flow SHALL reuse the same installer modules under `scripts/lib/install/` rather than a second implementation, so that a fix to one serves both. The defaults of fork mode (where a checkout installs from, `extensions/<tier>/<name>/` rendered under the repository) SHALL stay as they are: the archive location of R12 is read by the install flow of the launcher alone.
12. **R12 (extensions ship inside the archive, built at release; owner decision 2026-12-13 after the architect study).** The framework release SHALL build the `core` and `library` extensions and place each as a ready-to-run tree under `dist/extensions/<tier>/<name>/` of the archive. The entry point of each tree SHALL be self-contained: it runs with Node.js alone, with its runtime dependencies included, so that neither the archive nor the user's machine needs a `node_modules` directory or a network access. The install flow SHALL read the trees from `<version root>/dist/extensions` and SHALL write its render for each assistant to a temporary work directory, removed at the end of the run whatever its outcome, never into the version root, which stays read-only content. When the `library` tier holds no extension the release SHALL still succeed and the archive SHALL hold an empty `dist/extensions/library`, or none, with the install flow answering as R2 says. Independent update of an extension, outside a framework release, is deferred: should it come, it would be a table of digests inside the archive, never a member of the pin. Implementation of this requirement SHALL NOT start before the spike of the Assumptions confirms it, and if it fails the owner re-decides R12 first.

## Scenarios

### Happy path: core extension from an organization directory

- **Given** an organization directory with the launcher and a valid pin, no checkout of the framework, no `task` on `PATH`, and Claude Code and Gemini CLI present,
- **When** the user installs `hello-world` through the install flow, with `--cli claude --cli gemini`,
- **Then** the extension is placed for each of the two assistants as the task form places it, one line names each, the exit code is 0, and running the flow again leaves both copies byte-identical.

### Happy path: list with an empty library

- **Given** the same directory and a library tier that holds no extension,
- **When** the user lists the extensions,
- **Then** `hello-world` of the `core` tier is shown with its version and its per-assistant state, one line says the library holds none, nothing is written, and the exit code is 0.

### Happy path: a library extension

- **Given** a fixture library extension in the library tier of the pinned version,
- **When** the user installs it by name,
- **Then** it is installed by the same path as the core extension, with no code change in the flow.

### Failure path: unknown extension

- **Given** an organization directory and the pinned version,
- **When** the user names an extension that neither the core nor the library tier holds,
- **Then** the exit code is 1, one message names the extension and lists the available ones, and no file of any assistant is written.

### Failure path: integrity

- **Given** a pinned archive whose extension tree was altered after the release,
- **When** the user runs any command, `extension install` included,
- **Then** the launcher refuses the archive with its own code 13 before the flow runs (0314 R10), nothing is installed, and the flow adds no digest of its own and never emits a code from 10 to 14.

### Failure path: bundled entry point missing

- **Given** a tree of the archive that lacks its self-contained entry point,
- **When** the user installs that extension,
- **Then** the exit code is 1, one message names the extension and the missing file, and the assistants are unchanged (R6).

### Failure path: archive without extension tree

- **Given** a pinned archive whose digest matches the pin but that holds no `dist/extensions`,
- **When** the user installs `hello-world` or lists the extensions,
- **Then** the launcher's integrity check passes, the flow exits 1 with one message naming the missing tree `dist/extensions`, and nothing is written (R4).

### Failure path: usage

- **Given** any directory,
- **When** the user runs the flow with an unknown subcommand, a missing subcommand, an unknown option, a `--cli` value outside the four names or a repeated identical `--cli` value,
- **Then** the exit code is 2, one message lists what is accepted, and nothing is written.

### Edge: no assistant present

- **Given** a machine with none of the four assistants,
- **When** the user installs `hello-world` with no `--cli`,
- **Then** each assistant is named as skipped, nothing is written, and the exit code is 0.

## Out of scope

- `ext-org` (organization extensions under `extensions/org/`, their pin or config member, their `build`, `test` and install): tier 1.1 of the owner's bar of 2026-12-11. Spec 0315 R24 keeps `extensions/org/` resolvable and unread, and that stays true here.
- `ext-authoring` (`create-extension`, `package`, `build-*-plugin`, `migrate-extension`): tier 1.1.
- Making Task a prerequisite: decided against (2026-12-03); Task stays optional.
- Any new public launcher command family or ADR-0022 row: new public families are frozen by owner decision until further notice; `extension` is internal.
- The scaffolded `Taskfile.yml` of the issue body (scope 3) and the amendment of spec 0314 R14, R15 and R19 that it needs: moved to a separate ticket (owner decision 2026-12-13).
- CI scaffold per forge, organization hooks (#2116), the `library-skills` row (WP13, #2235): separate packages.
- Unlinking or removing an installed extension, and the debugging `link-*` targets of fork mode.

## Open questions

None. The source of extensions was settled by the owner on 2026-12-13 on the architect study (R12); the logbook comment on issue #2156 records it.
