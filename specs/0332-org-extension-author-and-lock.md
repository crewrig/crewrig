---
id: "0332"
slug: org-extension-author-and-lock
status: approved
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2663
version: 1.0.0
---

# Check, package and record organization extensions (slice 1 of epic 2662)

## Intent

The author of an organization repository can declare how the organization publishes its extensions, check the extensions held under `extensions/org/`, turn each one into a single installable artifact that needs nothing but Node.js to run, and record in the repository which published artifact colleagues are to receive, with no checkout of the framework and no `task`. Today nothing reads `extensions/org/` in an organization repository. Publishing, installing and removing those extensions are later slices of the same epic.

## Requirements

Parent specs: `specs/0315-org-build-setup-update-commands.md` (R16, R24), `specs/0320-organization-author-tooling.md` (R1, R11, R12), `specs/0321-launcher-extension-install-core-library.md` (R8, R12) and `specs/0288-distribution-model.md` (R13). Wherever this spec is silent they govern. An **organization extension** is a directory `extensions/org/<name>/` of the organization directory that holds an `extension.json`, in the format of the `core` and `library` extensions of the pinned version. The **assistants** are `claude`, `gemini`, `copilot` and `antigravity`. The **declarations** are the file `extensions/org/crewrig-extensions.json`. The **lock** is the file `extensions/org/crewrig-extensions.lock.json`.

1. **R1 (publication place).** The declarations SHALL name the kind of forge (`github`, `gitlab` or `gitea`), the host and the repository where the organization publishes its extensions. A missing or unknown value SHALL be an error of R8 once the organization directory holds at least one organization extension.
2. **R2 (supported assistants).** The declarations SHALL be able to name the assistants that the organization's extensions support; when they name none, all four are supported. An extension SHALL be able to name its own list in its `extension.json`, which replaces the organization's list for that extension. An empty list, an unknown value or a repeated value SHALL be an error of R8. Naming its own list SHALL NOT change what any installer writes for a supported assistant.
3. **R3 (forced extensions).** The declarations SHALL be able to name the extensions that the organization forces on every colleague. A forced name that no organization extension holds SHALL be an error of R8. Absent means that no extension is forced.
4. **R4 (removal policy).** The declarations SHALL be able to state what a workstation does with an installed extension that the lock no longer holds: `report` (the default when nothing is stated), `ask` or `auto`, for all extensions and, overriding that, for one extension by name. A policy for a name that no organization extension holds SHALL be accepted, since it describes a removed extension. Any other value SHALL be an error of R8. This spec only fixes the declaration; a later slice acts on it.
5. **R5 (content).** For each published organization extension the lock SHALL record its name, its version, the release tag `<name>-v<version>`, the artifact file name and the SHA-256 of that artifact. The lock is the only statement of what colleagues receive: a version of an extension that the lock does not hold is not offered to them, and an extension that the lock does not hold is, for them, not offered at all. An absent lock SHALL mean that nothing is published, and SHALL NOT be an error.
6. **R6 (writing the lock).** `node crewrig author lock <name>...` SHALL write, for each named extension, the entry of R5 computed from the artifact that R10 produced for the version the extension declares, leaving every other entry unchanged. When that artifact is absent it SHALL exit 1 naming the expected file and write nothing for any name. A name that the lock holds and that no organization extension holds SHALL remove that entry. A name that neither holds SHALL be a usage error. Running it twice on the same artifacts SHALL leave the lock byte-identical.
7. **R7 (stale entries).** A lock entry whose version differs from the version the extension declares SHALL be a warning of R8, since publication follows the change. A lock entry for a name that no organization extension holds, a duplicate name, an unknown member type or a digest that is not 64 lowercase hexadecimal characters SHALL be an error of R8.
8. **R8 (`author check` covers extensions).** `node crewrig author check` SHALL, besides its checks of spec 0320 R11 and R12 and with the same output, exit codes and `--strict` behaviour, check the declarations, the lock and every organization extension, or only the named ones when names are given. For an extension it SHALL report an error when: its `extension.json` cannot be read or is invalid; its name differs from its directory name; the version of its `extension.json` differs from that of its `package.json`; its name is also the name of a `core` or `library` extension of the pinned version; or, when `--base` allows the comparison of spec 0320 R12 (c), its content changed and its version did not. A name held both by an extension and by a skill or agent of the organization SHALL be accepted, and a name given to the command that matches both SHALL check both. With no organization extension, no declarations and no lock, the command SHALL report nothing about extensions.
9. **R9 (no code of the extension is run).** The commands of this spec SHALL NOT run a script of an extension, install a dependency or compile a source. The author, or the organization's CI, builds the extension with the extension's own tooling before packaging it.
10. **R10 (`author pack`).** `node crewrig author pack [<name>...]` SHALL write, for each named organization extension, or for every one when none is named, one artifact `<name>-<version>.tgz` beneath `dist/extensions/` of the organization directory, the same artifact whatever the supported assistants. It SHALL hold the files that spec 0321 R8 lists for an extension tree, and no `node_modules` directory, source or document outside that list. An existing artifact of the same name SHALL be replaced. With no organization extension it SHALL say so in one line and exit 0. An unknown name SHALL be a usage error.
11. **R11 (self-contained).** `author pack` SHALL write an artifact only when every file that its MCP servers and hooks launch is present in it and needs no module other than those built into Node.js and those inside the artifact. A failure SHALL exit 1 naming the extension, the file and what is missing. Every named extension SHALL be checked before the first artifact is written, and one failure SHALL leave none written. An extension that launches no file SHALL be packaged without this condition. The check SHALL run no code of the extension.
12. **R12 (refusal before writing).** `author pack` and `author lock` SHALL refuse, exit 1 and write nothing when R8 would report an error for a named extension or for the declarations.
13. **R13 (command conventions).** `pack` and `lock` SHALL belong to the `author` family: they accept `--org-dir <path>` at most once, exit 0, 1 or 2 (a usage error) and follow the environment and output rules of that family. No command of this spec SHALL contact a network or change anything outside `dist/extensions/` and the lock.
14. **R14 (public surfaces).** The declarations (path, members and meanings), the lock (path and members), the artifact name and content, the release tag form and the commands `author pack` and `author lock` SHALL be added to the *Public surfaces* table of `docs/adr/0022-distribution-model.md`, with a dated line of its change log.
15. **R15 (amendments and documents).** The implementation pull request SHALL amend in place the merged specs whose statements this spec changes, at least spec 0315 R24 (`extensions/org/` is read by the `author` commands; `build` and `setup` still do not read it) and spec 0320 (the `author` family), and SHALL document the declarations, the lock and the two commands in the README of the organization template and in `docs/layers.md`. The matrix row `ext-org` of `docs/distribution-parity-matrix.md` SHALL stay `open` until colleagues can install, and SHALL name the tickets of epic 2662.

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

### Edge: removed extension

- **Given** a lock entry and a removal policy for an extension whose directory was deleted,
- **When** the author runs `author check`, then `author lock <name>`,
- **Then** the check reports the stale entry as an error, and `lock` removes it while the policy stays accepted.

## Out of scope

- Creating releases, uploading artifacts, the lock pull request and the example CI for GitHub, GitLab and Gitea: slice 2 (#2664).
- Listing, downloading, installing and updating extensions, the `setup` checklist and private-repository authentication: slice 3 (#2665).
- Acting on the removal policy and uninstalling: slice 4 (#2666).
- One artifact per assistant: not retained; its long-term impact is assessed in #2667.
- Building an extension on the author's behalf, and scaffolding one (matrix row `ext-authoring`).
- Artifact signatures, and byte-reproducible packaging across machines.
- Any change to the `core` and `library` extensions, to `build` and `setup`, or to fork mode.

## Open questions

- None.
