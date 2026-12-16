---
id: "0321"
slug: launcher-extension-install-core-library
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2156
version: 1.1.0
---

# Install the core and library extensions from an organization directory (WP10 of epic 1822, tier 1.0)

## Intent

A colleague of an organization config repository, who has the launcher, the pinned framework version and no checkout of the framework, can install the CrewRig core extension (`hello-world`) and any library extension into the assistants present on their machine, and see which extensions are available, with no `task` and no clone of the framework. Today only the fork mode serves this, through `task` targets, and the distribution documents never mention extensions, so the rows `ext-core` and `ext-library` of the parity matrix stay `open`. When the library ships no extension, which is the case today, the user is told so plainly and nothing fails. The organization's own extensions (`ext-org`) and extension authoring (`ext-authoring`) belong to a later tier and are not covered here.

## Requirements

Parent specs: `specs/0288-distribution-model.md` (R12, R13, R33, R35, R36), `specs/0314-org-template-launcher-pin-init.md` (R5, R10), `specs/0315-org-build-setup-update-commands.md` (R3, R9, R12, R16 and R24) and `specs/0319-launcher-runtime-command-families.md` (R1, R2, R6). Wherever this spec is silent they govern; the launcher itself does not change (0314 R5). Pointers read in the worktree of this ticket at `release/1822-distribution` @ `277699e3` on 2026-12-15, and those of the amendment 1.1.0 at `35819ae1` on 2026-12-16. This spec lands on `release/1822-distribution` only (0288 R16, R18). Its tier is 1.0 of the owner's two-tier bar of 2026-12-11; `ext-org` and `ext-authoring` are tier 1.1 (see Out of scope).

Shared definitions. The **install flow** is the way a user of an organization directory installs and lists extensions; its invocation form is `node crewrig extension install <name>... [--cli <claude|gemini|copilot|antigravity>]...` and `node crewrig extension list` (the option table is R9), an **internal** launcher family (owner decision 2026-12-13): it is not listed in the ADR-0022 *Public surfaces* table and carries no SemVer promise. The family name `extension` is added to the entry point's dispatch beside the families of spec 0319 R1, and the launcher itself does not change (0314 R5). The **task form** is the `task` target of a checkout of the framework. The **tiers** are the `core` and `library` directories under `extensions/` that the framework owns. The **entry point** of an extension is each file that the `command` or the `args` of a member of the `mcpServers` of its `extension.json` name beneath `${extensionRoot}` (`${extensionRoot}/dist/index.js` for `hello-world`): it is the file an installed extension launches. The scripts of its `hooks` are shipped as sources and are not entry points of this definition. `<gemini home>` is `<home>/.gemini`, where `<home>` is the user's home directory: the per-assistant installer modules the flow reuses (R11) use that path for Gemini CLI and Antigravity (`scripts/lib/install/ctx.ts`, `antigravity-tokens.ts`), and the flow does not honour `GEMINI_HOME`, which only the umbrella of the task form reads and which the flow does not reuse (R5). An extension whose `extension.json` declares no MCP server has **no entry point**, and installing it is not an error. The `main` member of `package.json` does not define the entry point: no installer reads it.

**Assumptions.**

- A one-day spike before the PLAN stage SHALL confirm that the extension's runtime dependencies can be made self-contained (R12). **Satisfied on 2026-12-16**: one bundled entry point of `hello-world` ran a full MCP session with Node.js alone and no `node_modules` (evidence: https://github.com/crewrig/crewrig/issues/2156#issuecomment-7771214346). R12 stands as decided.
- **Risk, Copilot direct installs.** Copilot CLI 1.0.127 announces that installs from a local directory, a repository or a URL will be dropped in favour of `plugin@marketplace` installs. The flow reuses that placement through R11 and SHALL keep it isolated in the one installer module that holds it, so that its replacement touches that module only. Moving Copilot to a marketplace install is ticket #2379 (it also affects fork mode) and is out of scope here.

**Decision record (owner decision 2026-12-13, after the architect study).** The retained option bundles each extension's entry point with its runtime dependencies at release time, with esbuild as a development dependency of the build host only. Options not retained, with approximate measurements dated 2026-12-13: (a) vendor `node_modules` in the archive, rejected for its weight, about 17.6 MB and about 3.7 thousand files for the one extension; (b) fetch the `<ext>-v<version>` release assets, rejected because those assets carry no runtime dependencies (`scripts/lib/extension/gemini-render.ts` copies the tree without `node_modules`) and the option needs a second download path and a frozen pin member or digest table.

1. **R1 (core extension, no checkout).** From an organization directory with the launcher and a pin, a user SHALL be able to install the core extension `hello-world` for the assistants named by `--cli` (R9), or for every present assistant when none is named, through the install flow, with no `task` and no checkout of the framework. The result SHALL be, for each present assistant and at the pinned version, the same content written or handed to the assistant as the task form `install-extension-all` gives, minus the files that R8 does not ship (the task form of Gemini copies the whole extension tree, `README.md`, sources and compiler output included, while the archive tree holds only the files R8 lists); the bytes of the entry point MAY differ (the archive ships the bundle of R12, the task form the compiled one). The placement is the same as the task form's for Gemini CLI (`<gemini home>/extensions/<name>`) and for Antigravity (`<gemini home>/config/plugins/<name>`, the name being that of the rendered `plugin.json`). It is deliberately different for two assistants, because those key an installed entry on where the render sits, and the flow's render sits elsewhere than the task form's (R12): for Copilot CLI the flow makes a direct install of the rendered plugin from the flow's stable render path (R12), not from `<repo>/dist-copilot-plugin/<name>`; for Claude Code it installs the plugin `<name>` of the marketplace below. For Claude Code the flow SHALL register the extension through a marketplace home of its own and a marketplace name of its own, fixed, and not of the form `<folder>-local`: both are distinct from the home `local-marketplace` and from the name `<checkout folder>-local` that the fork mode uses, so that the flow never replaces, renames or unregisters the marketplace or the entry that the fork mode created (R13). The flow SHALL NOT read Claude Code's own registry files (such as `known_marketplaces.json`), and the fork mode keeps its home and its name unchanged (R11). The home is persistent and lies outside the version root (R12). A user who names an extension that no tier holds SHALL get exit code 1 and one message naming it and listing the extensions that are available; nothing is written, for any named extension and any assistant (R6).
2. **R2 (library extensions).** The install flow SHALL install any extension of the `library` tier by the same path as R1, with no rule of its own. The library ships empty today (`extensions/library/README.md` is its only file): when it holds no extension, the install flow SHALL say so in one line on standard output and the empty tier SHALL contribute nothing, so that `install all` installs the extensions of the other tiers and none for the library, and so that, when no tier holds an extension to install, the flow exits 0 and writes nothing. A library extension added later SHALL become installable by adding its directory, with no change to the flow's code. A test SHALL show this with a fixture library extension.
3. **R3 (list).** The install flow SHALL offer a read-only listing that names, for each extension of the `core` and `library` tiers, its tier, its name and its version, and, for each assistant, whether it is installed on this machine. "Installed" means an entry at the placement of the flow (R1), not one of the fork mode's: for Claude Code and Copilot CLI an entry that the fork mode placed does not count; for Gemini CLI and Antigravity the placement is the same as the fork mode's, so a copy there counts whichever mode placed it. The listing SHALL write nothing and SHALL exit 0 on success, including when the library holds no extension (one line saying so, as R2); its failures are those of R4 (exit 1 when `dist/extensions` is missing) and R7 (exit 2 on a usage error).
4. **R4 (source and version).** The extensions the flow installs SHALL be those shipped inside the framework archive of the pinned version (R12), never a different version fetched at install time. The pin's single SHA-256 covers them, since they are archive content (0314 R7), and the base URL of the pin (0314 R8) SHALL remain the only network location used: the flow adds no download, no pin member and no digest of its own. An archive whose extension tree was altered after the release fails the existing integrity check of the launcher (0314 R8, R10). That check does not catch an archive built without `dist/extensions` whose digest matches the pin: for such an archive `install` and `list` SHALL exit 1 with one message naming the missing tree `dist/extensions`, and write nothing (an absent `dist/extensions/library` alone is the empty library of R2, R12). An extension named by the user that the archive does not hold SHALL be refused as R1 says, installing nothing and leaving the user's assistants unchanged.
5. **R5 (opt-in, idempotent, no surprise).** The install flow SHALL install an extension only when the user names it (or names `all`); `setup` SHALL NOT install the core demonstration extension as a side effect (owner decision 2026-12-13: the core demonstration extension is opt-in only and never installed implicitly). Running the flow twice for the same extension and version SHALL leave the files it wrote byte-identical and exit 0. An assistant that is present is installed when `--cli` names it or when no `--cli` is given; an assistant that is absent from the machine SHALL be skipped with one line naming it, as the task form `install-extension-all` reports `[SKIPPED]`, and SHALL NOT make the run fail; when every assistant is absent the run SHALL say so and exit 0 with nothing written. The checks of R6 (names, entry points, `dist/extensions`) run first, whether or not an assistant is present: a missing entry point exits 1 even when no assistant is present, and it is a failure, not a skip. This exit 0 is a deliberate difference from the task form `install-extension-all`, which exits non-zero when every target is skipped: the flow treats "nothing to do on this machine" as a success, like the empty library of R2, and an organization user running it from a script or a fresh machine is not told of a failure; it applies to the flow only, and the task form keeps its exit status (R11).
6. **R6 (prerequisites).** Installing an extension of the pinned version SHALL need Node.js and the assistant's own tools only, which is what the launcher already needs: it SHALL NOT require `task`, a compiler, a package manager run, a `node_modules` directory or a network access beyond R4. The installed tree SHALL run with Node.js alone because its entry point, when it has one, is self-contained (R12). An entry point is required only for an extension whose `extension.json` declares an MCP server: an extension that declares none has no entry point, has nothing to bundle, and installs normally, whether or not its `package.json` declares `main`. Where the `extension.json` of an extension's tree in the archive declares an MCP server and a file that its `command` or `args` name beneath `${extensionRoot}` is missing from the tree, the flow SHALL fail with exit code 1 and a message naming the extension and the missing file, rather than install a tree that does not run. **Scope of the stop.** The flow SHALL resolve and check every extension that the run names (every extension of every tier when `all` is used), the entry points included, before it writes anything. A failure of those checks (an unknown name, a missing entry point, a missing `dist/extensions`) SHALL stop the whole run, with exit code 1 and nothing written for any assistant or extension, including the extensions of the same run that passed their checks. The guarantee covers the checks made before the first write: a failure while placing is reported as R7 says, naming the assistant and the step, and this spec promises no rollback of what was placed before it.
7. **R7 (exit codes and environment).** The install flow SHALL exit with exactly one of `0` success (including the empty library of R2 and the all-skipped case of R5), `1` any failure other than a usage error, and `2` a usage error (an unknown or missing subcommand or option, a repeated identical `--cli` value, or any other case that R9 lists); no code from 10 to 14 SHALL ever come from it (0314 R10, 0315 R3). Every failure SHALL print one message naming the extension, assistant or step at fault, and SHALL NOT print a credential, a signed query string or a stack trace. The flow SHALL run under the environment policy of spec 0319 R6: the closed per-family table gains a row for the `extension` family that allows no variable, so that the entry strips every class before any module loads and the extension scripts the flow runs inherit no `CREWRIG_*` variable other than the base URL, no `MEMPALACE_*` variable and no `MCP_DAEMON_REPLACE_DEADLINE`. Spec 0319 R7 (no secret on a command line, in a line written or in a child's environment) and R8 (terminal-safe output, which covers the extension name the user typed when a message echoes it) govern the family as they govern the others; R9 (absent input) is met by the messages of R1, R2, R4 and R5, which name what is absent, and no route beyond `node crewrig extension list` is named, since no command provides an extension the archive lacks.
8. **R8 (shipped content is self-contained; the check is the source of truth).** The framework archive SHALL gain exactly one manifest line, `dist/extensions`, in `scripts/lib/framework-release/manifest.txt`, covered by the archive-closure check. The built tree of an extension under `dist/extensions` SHALL ship every file that the installer modules of R11 read from an extension tree to give the placements of the task form (R1), and no other: the extension manifest, the package manifest that carries the extension's name and version for its provenance markers and sidecar, the self-contained entry point (R12) that its `extension.json` names (when it declares an MCP server) and the content directories the manifest names (commands, skills, agents, hooks and the context source); its `README.md`, `CHANGELOG.md`, documents and sources SHALL NOT ship. The dependency members of the package manifest are inert once the entry point is self-contained (R12), and no `node_modules` directory ships. Every shipped file of the tree, the manifest included, SHALL name no CrewRig repository path and no `task` target: a file that names one SHALL be rewritten by the build step, or covered by a named entry of the check's interim exemption list, which holds file, token and owner ticket for each entry and is not a list written in a spec (it lives in the check's code, `INTERIM_EXEMPTIONS` in `scripts/lib/framework-release/`, and in the matrix row `shipped-components-self-contained`). A file of a shipped extension SHALL be rewritten by the build whenever it can be; an entry is for text that cannot be rewritten, and its ticket is the one that removes it. The self-contained check (0310 R20, 0318 R5) SHALL be the source of truth for which files each applies to. The check SHALL gain an exemption class for bundled third-party code (the self-contained entry point, when there is one, as defined above), which is a class of 0318 R5 and not an entry of the interim list, and SHALL still refuse shipped text that names a repository path or a `task` target. The implementation pull request SHALL make these amendments in place, with a `version` bump and no delta-spec (ADR-0029): spec 0310 (R3, the archive contents, and R20, the check, folded into the base by #2335, which left 0310 with no delta-spec), spec 0318 (R3, the shipped set gains `dist/extensions`, and R5, the exemption class, the requirement that the new exemption entries and the new class amend; it has no delta-spec), spec 0319 (R1, R6 and R12: the internal `extension` family extends the accepted commands, gains its row of the closed environment table and extends the closure test; R7 to R9 are not amended, they apply as written (R7 of this spec); fold its `delta-01` first, as the fold-on-touch rule requires) and spec 0288 (R8, the archive contents; its deltas were folded by #2335). A spec among these that still has a delta-spec on the release branch at that time SHALL be folded in the same pull request.
9. **R9 (internal surface, closed option table, documented as unstable).** The `extension` family SHALL NOT be added to the ADR-0022 *Public surfaces* table, and the implementation pull request SHALL say so (0288 R13: a surface absent from the table is internal). The family SHALL accept exactly the following, and SHALL refuse anything else with exit code 2, one message that lists what is accepted, and nothing written (the closed-table rule of spec 0319 R2): `install <name>... [--cli <name>]...`, where `<name>` is one or more extension names or the single word `all`, and `--cli` takes one of `claude`, `gemini`, `copilot` or `antigravity` (the names of `setup --cli`), may repeat with different values, and, when omitted, means every assistant present on the machine; and `list`, which takes no option and no argument. An unknown or missing subcommand, `install` with no name, an unknown option, `--org-dir`, a value outside the four names and a repeated identical `--cli` value are usage errors. `docs/layers.md` and the README of the organization template SHALL say how an organization user installs an extension, naming the launcher form first and stating that the family is unstable and may change without a SemVer promise.
10. **R10 (matrix rows).** The implementation pull request SHALL flip the rows `ext-core` and `ext-library` of `docs/distribution-parity-matrix.md` to `covered` in its own diff, each with the requirement, the merged pull request and the check, and each check SHALL run the flow on a fixture organization directory with no checkout and no `task` on `PATH`, on Linux and `windows-latest`. The rows `ext-org` and `ext-authoring` SHALL stay `open`, their evidence rewritten to name tier 1.1 and the issue that owns them. The row `ext-library` SHALL cite the fixture library extension of R2, since the library ships empty. The same pull request SHALL update `docs/cli-matrix/rows/14.md` for the new install locations (the Claude marketplace home and name of the flow beside the shared `local-marketplace` of the task form, and the stable render paths of the flow for Copilot CLI, Antigravity and Gemini CLI, with a line for the flow, as row 16 does for its modes) and rebuild `docs/cli-matrix.md` in the same diff (AGENTS.md, *CLI Matrix Maintenance*).
11. **R11 (fork mode unchanged).** The `task` targets of fork mode (`install-extension-all` and the per-assistant install targets of `taskfiles/extensions.yml`) SHALL keep working with no change to their behavior, and the install flow SHALL reuse the same installer modules under `scripts/lib/install/` rather than a second implementation, so that a fix to one serves both. The reuse holds through new optional inputs of those modules (where the extension tree is read from, where the render is written, the Claude marketplace home and name, and the YAML parser), each with a default equal to today's value: a call that passes none of them behaves as before, which is what keeps fork mode unchanged. The umbrella flow of the task form `install-extension-all` is not reused, because its exit status differs (R5); the per-assistant modules are. The defaults of fork mode (where a checkout installs from, `extensions/<tier>/<name>/` rendered under the repository, the Claude home `local-marketplace` and the name `<checkout folder>-local`) SHALL stay as they are: the archive location of R12, the marketplace home and the marketplace name of R1 are used by the install flow of the launcher alone.
12. **R12 (extensions ship inside the archive, built at release; owner decision 2026-12-13 after the architect study).** The framework release SHALL build the `core` and `library` extensions and place each as a ready-to-run tree under `dist/extensions/<tier>/<name>/` of the archive. The entry point of each tree that declares one (R6) SHALL be self-contained: it runs with Node.js alone, with its runtime dependencies included, so that neither the archive nor the user's machine needs a `node_modules` directory or a network access. When the `library` tier holds no extension the release SHALL still succeed and the archive SHALL hold an empty `dist/extensions/library`, or none, with the install flow answering as R2 says. Independent update of an extension, outside a framework release, is deferred: should it come, it would be a table of digests inside the archive, never a member of the pin. The spike of the Assumptions confirmed this requirement on 2026-12-16. The install flow SHALL read the trees from `<version root>/dist/extensions` and SHALL NOT write into the version root, which stays read-only content, whatever the assistant; where the flow renders is an input of the shared installer modules (R11), and the task form's default render location (under the repository) is unchanged. The render location depends on the assistant, because the assistants differ in where they read an installed extension (probe of 2026-12-16, https://github.com/crewrig/crewrig/issues/2156#issuecomment-7771854638 and https://github.com/crewrig/crewrig/issues/2156#issuecomment-7772028228):

    - **Claude Code** reads the plugin from its marketplace home, so the flow SHALL render into the persistent per-user marketplace home of R1, outside the version root, and that render SHALL NOT be removed at the end of the run (with the home gone, Claude Code reports the plugin as failed to load with a cache miss). Running the flow again replaces the render in place.
    - **Gemini CLI, Copilot CLI and Antigravity** copy the extension on install, so their render MAY be removed after the install, whatever its outcome. For Gemini CLI the flow SHALL use the copy placement (`placeCopy`, to `<gemini home>/extensions/<name>`) and never the link placement, so that removing the render cannot break the install, and its render, which the task form puts at `build/extensions/<name>` under the repository, SHALL sit outside the version root. The render of each of the three SHALL sit at a stable path per extension and assistant, the same for every run, and never at a random or per-run temporary name: Copilot CLI keys an installed entry by the full source path, so a new path adds an entry (see the note after R13). Installing the same extension twice SHALL pass the same render path to the assistant both times.
    - **Every assistant**: a render directory already present at the start of a run, such as one left by an earlier run that crashed, SHALL NOT make the run fail and SHALL NOT leak its content into the new render or into what is installed from it.

13. **R13 (both modes on one machine).** The install flow SHALL use its own Claude Code marketplace (R1) and its stable render paths (R12), SHALL NOT alter any entry, marketplace or file that the fork mode created, and neither mode SHALL fail because the other was used first. A test with stubbed assistants SHALL show the flow's calls to each assistant and the files it writes, and that the files of the fork mode are left untouched. What each assistant then does with two entries of one extension is that assistant's own behaviour; the note below records it, and it is not a requirement. Collapsing the differences (for Copilot CLI, a marketplace install) is ticket #2379 and out of scope here.

### Observed behaviour of the assistants (non-normative, dated 2026-12-16)

This note is not a requirement: the project does not control these programs and its tests stub them, so it may stop being true with their versions.

- **Claude Code 2.1.348** (live probe, isolated `HOME`, https://github.com/crewrig/crewrig/issues/2156#issuecomment-7772400357): a fork-style marketplace and a marketplace with its own home and name, both offering `hello-world`, were installed side by side, both enabled, each read from its own home; uninstalling one left the other. Not tested and not specified here: the runtime behaviour of two enabled copies that declare the same MCP server name (the runbook `docs/runbooks/extension-mcp-token-probe.md` suggests an id clash, `plugin:hello-world:default`).
- **Copilot CLI 1.0.127** (live probe, https://github.com/crewrig/crewrig/issues/2156#issuecomment-7772028228): the identity of an installed entry is the full source path, so two source paths gave two entries on disk; `plugin list` showed a single `hello-world`, and `plugin uninstall hello-world` removed one of the two, with no way for the user to choose which.
- **Gemini CLI and Antigravity**: the destinations are keyed by name (`<gemini home>/extensions/<name>`, `<gemini home>/config/plugins/<plugin.json name>`). That a later install replaces the earlier one comes from reading the code and the runbook, not from an observation; nobody has checked whether a second `agy plugin install` from another path replaces the copy, adds an import or refuses.

## Scenarios

### Happy path: core extension from an organization directory

- **Given** an organization directory with the launcher and a valid pin, no checkout of the framework, no `task` on `PATH`, and Claude Code and Gemini CLI present,
- **When** the user installs `hello-world` through the install flow, with `--cli claude --cli gemini`,
- **Then** the extension is installed for each of the two assistants (R1): for Gemini CLI at `<gemini home>/extensions/hello-world`, the same path as the task form; for Claude Code as the plugin `hello-world` of the flow's own marketplace home and fixed name, not of `local-marketplace` and `<folder>-local`; in both, the content is the task form's minus the files that R8 does not ship (the entry point bytes may differ). One line names each, the exit code is 0, and running the flow again leaves the files it wrote byte-identical. The same scenario run with `--cli copilot` calls `copilot plugin install` with the flow's stable render path, and with `--cli antigravity` the flow places the plugin at `<gemini home>/config/plugins/<name>`.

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

- **Given** a tree of the archive whose `extension.json` declares an MCP server with the launch argument `${extensionRoot}/dist/index.js` and that lacks that file (whatever its `package.json` says of `main`),
- **When** the user installs that extension,
- **Then** the exit code is 1, one message names the extension and the missing file, and the assistants are unchanged (R6).

### Failure path: one failing extension stops the whole run

- **Given** `hello-world` with its entry point present and a second extension, named in the same run or reached by `all`, whose entry point is missing (or a second name that no tier holds),
- **When** the user installs both, or runs `install all`,
- **Then** the exit code is 1, one message names the failing extension, and nothing is written for any assistant or for `hello-world` either (R6).

### Edge: extension without an entry point

- **Given** a tree of the archive whose `extension.json` declares no MCP server (its `package.json` may or may not declare `main`),
- **When** the user installs that extension,
- **Then** it is installed for the present assistants, no entry point is required or looked for, and the exit code is 0 (R6).

### Happy path: install all with an empty library

- **Given** a library tier that holds no extension and the core extension present,
- **When** the user runs `install all`,
- **Then** the core extension is installed, one line says the library holds none, nothing is installed or written on the library's account, and the exit code is 0 (R2). When no tier holds an extension to install, nothing is written and the exit code is 0.

### Edge: Claude Code beside a fork-mode install

- **Given** a machine where the fork mode already registered a Claude Code marketplace (the home `local-marketplace`, the name `<checkout folder>-local`) holding an extension,
- **When** the user installs an extension through the install flow for Claude Code, then installs again through the fork mode,
- **Then** the flow used its own marketplace home and its own fixed marketplace name, the entries and the manifest of the fork mode's marketplace are unchanged by the flow, and the flow made no call that removes or renames the fork mode's marketplace or entry (R1, R11, R13).

### Edge: reinstall for an assistant that copies on install

- **Given** Gemini CLI, Copilot CLI or Antigravity present and an extension already installed through the flow,
- **When** the user installs the same extension again, whether the run before succeeded or not,
- **Then** the render sits at the same path as in the first run and outside the version root, the flow passed that same path to the assistant both times, the exit code is 0, and nothing was written beneath the version root (R12).

### Edge: Claude Code render persists

- **Given** an extension installed through the flow for Claude Code,
- **When** the run has ended,
- **Then** the render in the marketplace home still exists, beneath no temporary directory and outside the version root, and the flow has not removed it (R12).

### Edge: both modes on one machine

- **Given** an extension already installed through the task form for an assistant, with the stubbed assistant recording its calls,
- **When** the user installs the same extension through the install flow,
- **Then** the flow calls the assistant with its own render path (R12) and, for Claude Code, its own marketplace (R1); the files and the marketplace entries that the task form created are byte-identical to before; no call removes or renames them; and the exit code is 0 (R13).

### Edge: stale render directory from a crashed run

- **Given** a render directory for an extension and an assistant, left by an earlier run that stopped before its cleanup, holding a marker file that no render produces,
- **When** the user installs that extension again,
- **Then** the run succeeds with exit code 0, and neither the render nor the content installed from it holds the marker file (R12).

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
- Moving the Copilot CLI placement from a direct install to a `plugin@marketplace` install, for the flow and for fork mode: ticket #2379 (the risk is recorded in the Assumptions).

## Open questions

None. The source of extensions was settled by the owner on 2026-12-13 on the architect study (R12); the logbook comment on issue #2156 records it.
