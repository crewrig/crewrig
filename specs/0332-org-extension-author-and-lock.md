---
id: "0332"
slug: org-extension-author-and-lock
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2663
version: 1.1.4
---

# Check, package and record organization extensions (slice 1 of epic 2662)

## Intent

The author of an organization repository can declare how the organization publishes its extensions, check the extensions held under `extensions/org/`, turn each one into a single installable artifact that needs nothing but Node.js to run, and record in the repository which published artifact colleagues are to receive, with no checkout of the framework and no `task`. Today nothing reads `extensions/org/` in an organization repository. Publishing, installing and removing those extensions are later slices of the same epic.

## Requirements

Parent specs: `specs/0315-org-build-setup-update-commands.md` (R16, R24), `specs/0320-organization-author-tooling.md` (R1, R11, R12), `specs/0321-launcher-extension-install-core-library.md` (R8, R12) and `specs/0288-distribution-model.md` (R13). Wherever this spec is silent they govern. An **organization extension** is a directory `extensions/org/<name>/` of the organization directory that holds an `extension.json`, in the format of the `core` and `library` extensions of the pinned version. The **assistants** are `claude`, `gemini`, `copilot` and `antigravity`. The **declarations** are the file `extensions/org/crewrig-extensions.json`. The **lock** is the file `extensions/org/crewrig-extensions.lock.json`.

1. **R1 (declarations shape and publication place).** The declarations SHALL be a JSON object with the members `schemaVersion` (the number `1`), `publication`, and optionally `assistants`, `forced` and `removal`. `publication` SHALL hold `forge` (`github`, `gitlab` or `gitea`), `host` (a host name) and `repository` (the repository path on that host, which may hold more than two segments on GitLab), the place where the organization publishes its extensions. A missing or ill-typed required member, or a member this spec does not name, SHALL be an error of R8. Declarations SHALL be required once the organization directory holds at least one organization extension.
2. **R2 (supported assistants).** `assistants` SHALL be a list of the assistants that the organization's extensions support; absent means all four. An extension SHALL be able to name its own list in the member `assistants` of its `extension.json`, which replaces the organization's list for that extension. An empty list, an unknown value or a repeated value SHALL be an error of R8. Naming its own list SHALL NOT change what any installer writes for a supported assistant.
3. **R3 (forced extensions).** `forced` SHALL be a list of the names of the extensions that the organization forces on every colleague. A forced name that no organization extension holds SHALL be an error of R8. Absent means that no extension is forced.
4. **R4 (removal policy).** `removal` SHALL be an object with the optional members `default` and `byName` (an object from extension name to policy), stating what a workstation does with an installed extension that the lock no longer holds: `report` (the default when nothing is stated), `ask` or `auto`, the entry of `byName` overriding `default`. A name in `byName` that no organization extension holds SHALL be accepted, since it describes a removed extension. Any other value SHALL be an error of R8. This spec only fixes the declaration; a later slice acts on it.
5. **R5 (lock shape and content).** The lock SHALL be a JSON object with the members `schemaVersion` (the number `1`) and `extensions`, an object from extension name to an object with exactly the members `version`, `tag` (`<name>-v<version>`), `asset` (the artifact file name) and `sha256` (the SHA-256 of that artifact). The lock is the only statement of what colleagues receive: a version of an extension that the lock does not hold is not offered to them, and an extension that the lock does not hold is, for them, not offered at all. An absent lock SHALL mean that nothing is published, and SHALL NOT be an error.
6. **R6 (writing the lock).** `node crewrig author lock <name>...` SHALL write, for each named extension, the entry of R5 computed from the artifact that R10 produced for the version the extension declares, leaving every other entry unchanged. When that artifact is absent it SHALL exit 1 naming the expected file and write nothing for any name. A name that the lock holds and that no organization extension holds SHALL remove that entry. A name that neither holds SHALL be a usage error. Running it twice on the same artifacts SHALL leave the lock byte-identical.
7. **R7 (lock errors and stale entries).** A lock entry whose version differs from the version the extension declares SHALL be a warning of R8, since publication follows the change. A lock entry for a name that no organization extension holds, a missing, ill-typed or unnamed member, a tag or file name that does not match the entry's name and version, or a digest that is not 64 lowercase hexadecimal characters SHALL be an error of R8.
8. **R8 (`author check` covers extensions).** `node crewrig author check` SHALL, besides its checks of spec 0320 R11 and R12 and with the same output, exit codes and `--strict` behaviour, check the declarations, the lock and every organization extension, or only the named ones when names are given. For an extension it SHALL report an error when: its `extension.json` cannot be read or is invalid; its name differs from its directory name; its version is not SemVer; the version of its `extension.json` differs from that of its `package.json`; its name is also the name of a `core` or `library` extension of the pinned version; a launched command or file breaks R11; its `extension.json` declares `claude.bin`; or a version-controlled file of its directory changed since the base while its version did not. The base of that last comparison, and its skipping, SHALL be those of spec 0320 R12 (c). A name held both by an extension and by a skill or agent of the organization SHALL be accepted, and a name given to the command that matches both SHALL check both. With no organization extension, no declarations and no lock, the command SHALL report nothing about extensions. A launched file that is not yet built SHALL be a warning here and an error for `author pack`.
9. **R9 (no code of the extension is run).** The commands of this spec SHALL NOT run a script of an extension, install a dependency or compile a source. The author, or the organization's CI, builds the extension with the extension's own tooling before packaging it.
10. **R10 (`author pack`).** `node crewrig author pack [<name>...]` SHALL write, for each named organization extension, or for every one when none is named, one artifact `<name>-<version>.tgz` beneath `dist/extensions/` of the organization directory, the same artifact whatever the supported assistants. It SHALL hold the files that spec 0321 R8 lists for an extension tree, and every file of the extension that a launched command of R11 names, with the files it loads through a relative path, wherever they sit in the extension directory; it SHALL hold no `node_modules` directory, and no other source or document outside that list. An existing artifact of the same name SHALL be replaced. With no organization extension it SHALL say so in one line and exit 0. An unknown name SHALL be a usage error.
11. **R11 (self-contained).** A **launched command** is the `command` with its `args` of an MCP server of the manifest or of a language server of `claude.lsp`, and the `command` of a hook. It SHALL be `node` followed by one file of the artifact written beneath `${extensionRoot}`, then any arguments; any other launched command SHALL be an error. The file path may be quoted, and a hook command that chains, pipes or redirects to anything else SHALL be an error. A hook command SHALL be one line. A backslash, `%`, `^`, a backtick, `$(`, a double quote inside single quotes, or a shell operator that is not inside double quotes SHALL be an error, these being forms that a POSIX shell and `cmd` read differently; the check does not promise that every command it accepts reads alike in both. A server reached by a URL launches nothing. In each launched file, and in each file of the artifact it loads through a relative path, every module specifier written as a literal SHALL name a module built into Node.js or a file of the artifact, else it is an error; a specifier that is computed at run time, or that sits inside a `try` block or a loading promise with a rejection handler, SHALL be a warning naming the file. A file that a launched file loads through a relative path is part of the artifact (R10), so a build may split an entry point into several files; a dependency under `node_modules` is not, and SHALL be bundled. This is a check of what the files declare, not a proof that the artifact runs. `author pack` SHALL write an artifact only when the check reports no error: it SHALL exit 1 naming the extension, the file and what is missing, every named extension being checked before the first artifact is written, and one failure leaving none written. An extension that launches nothing SHALL be packaged without this condition. The check SHALL run no code of the extension.
12. **R12 (refusal before writing).** `author pack` and `author lock` SHALL refuse, exit 1 and write nothing when R8 would report an error for the declarations, for the shape of the lock or for a selected extension (every named one, or every one when none is named), the version comparison excepted, which `author check` alone runs. For a name that no organization extension holds, `author lock` SHALL NOT be refused by the stale entry it is asked to remove. An error about an extension that is not selected SHALL NOT block either command, and neither SHALL an error about a lock entry, selected or not, since `author lock` rewrites the entries it is asked for and `author check` reports the rest.
13. **R13 (command conventions).** `pack` and `lock` SHALL belong to the `author` family: they accept `--org-dir <path>` at most once, exit 0, 1 or 2 (a usage error) and follow the environment and output rules of that family. No command of this spec SHALL contact a network or change anything outside `dist/extensions/` and the lock.
14. **R14 (public surfaces).** The layout `extensions/org/<name>/`, the member `assistants` of its `extension.json`, the declarations (path, members and meanings), the lock (path and members), the artifact name and content, the release tag form and the commands `author pack` and `author lock` SHALL be added to the *Public surfaces* table of `docs/adr/0022-distribution-model.md`, with a dated line of its change log.
15. **R15 (amendments and documents).** The implementation pull request SHALL amend in place the merged specs whose statements this spec changes, at least spec 0315 R24 (`extensions/org/` is read by the `author` commands; `build` and `setup` still do not read it) and spec 0320 (the `author` family), and SHALL document the declarations, the lock, the two commands and the bundling of dependencies that R11 requires, with the launched files, which spec 0334 delivers to the workstation, in the README of the organization template and in `docs/layers.md`. The matrix row `ext-org` of `docs/distribution-parity-matrix.md` SHALL stay `open` until colleagues can install, and SHALL name the tickets of epic 2662.

## Scenarios

### Happy path: check, package and record

- **Given** an organization directory with declarations naming a GitHub repository and the assistants `claude` and `gemini`, and one organization extension with an MCP server whose built entry point needs only Node.js,
- **When** the author runs `author check`, `author pack` and `author lock <name>`,
- **Then** the check passes, one artifact `<name>-<version>.tgz` exists beneath `dist/extensions/`, and the lock holds the name, version, tag, file name and SHA-256 of that artifact.

### Happy path: nothing to do

- **Given** an organization directory with no organization extension, no declarations and no lock,
- **When** the author runs `author check` and `author pack`,
- **Then** both exit 0, `pack` says in one line that there is nothing to package, and nothing is written.

### Failure path: dependency left outside

- **Given** an extension whose launched entry point imports a package that the artifact would not hold,
- **When** the author runs `author pack`,
- **Then** the exit code is 1, one message names the extension, the file and the missing package, no artifact is written for any extension of the run, and no script of the extension has run.

### Failure path: name already taken

- **Given** an organization extension named `hello-world`,
- **When** the author runs `author check`,
- **Then** it exits 1 with an error naming the clash with the `core` tier.

### Failure path: lock without artifact

- **Given** an extension whose declared version was never packaged,
- **When** the author runs `author lock <name>`,
- **Then** the exit code is 1, the expected artifact is named and the lock is unchanged.

### Failure path: server that needs another program

- **Given** an extension whose MCP server is declared as `npx -y some-server`,
- **When** the author runs `author check`,
- **Then** it exits 1 naming the server, since a launched command starts with `node` and a file of the artifact.

### Edge: removed extension

- **Given** a lock entry and a removal policy for an extension whose directory was deleted,
- **When** the author runs `author check`, then `author lock <name>`,
- **Then** the check reports the stale entry as an error, and `lock` removes it while the policy stays accepted.

## Out of scope

- Creating releases, uploading artifacts, the lock pull request and the example CI for GitHub, GitLab and Gitea: slice 2 (#2664).
- Listing, downloading, installing and updating extensions, the `setup` checklist and private-repository authentication: slice 3 (#2665).
- Acting on the removal policy and uninstalling: slice 4 (#2666).
- Delivering to a workstation the launched files that the current builders do not copy (a language server, a hook file outside `hooks/`, an MCP entry point outside `dist/`), and translating `${extensionRoot}` in a language server command: slice 3 (#2665). Spec 0334 delivers them: the install writes them into each installed copy, and the artifact holds them.
- One artifact per assistant: not retained; its long-term impact is assessed in #2667.
- Building an extension on the author's behalf, and scaffolding one (matrix row `ext-authoring`).
- Artifact signatures, and byte-reproducible packaging across machines.
- Any change to the `core` and `library` extensions, to `build` and `setup`, or to fork mode.

## Open questions

- None.
