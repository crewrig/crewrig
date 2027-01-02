---
id: "0334"
slug: org-extension-install-engine
status: implemented
complexity: large
interaction-mode: INTERMEDIATE
related-issue: 2665
version: 2.6.0
---

# List and install published organization extensions (slice 3A of epic 2662)

## Intent

A colleague of an organization repository can see the extensions the organization has published and install one by name into the assistants present on their machine, on the four of them, with no checkout of the framework and no `task`. What is installed is exactly what the organization locked, everything an extension launches is there to run, and the workstation remembers what was put where, so that it can later be updated or removed without losing a change made by hand to a copy it can check. A Gitea organization can publish and install with either of the two Gitea command-line tools. Installing an extension runs its publisher's code, so the colleague is asked first, with what the extension declares; the review of the organization repository and of its lock is what protects them.

## Requirements

Parent specs: `specs/0332-org-extension-author-and-lock.md`, `specs/0333-org-extension-publish.md`, `specs/0321-launcher-extension-install-core-library.md`, `specs/0324-org-hooks-format-and-per-cli-wiring.md` (R16) and `specs/0319-launcher-runtime-command-families.md`. Wherever this spec is silent they govern. The terms **organization directory**, **organization extension**, **assistants**, **declarations**, **publication place**, **artifact**, **lock** and **launched command** are those of spec 0332. A **locked extension** is one that the lock holds. An **installed copy** is the set of files the install flow puts in place, or hands to an assistant, for one extension and one assistant. A **record** is what the workstation keeps about the installed copies of one assistant (R8).

1. **R1 (every launched file).** For every organization extension, an installed copy SHALL hold, for each assistant that receives the launched command, the launched file and every file it loads through a relative path, wherever they sit in the extension directory. This includes a language server's files when the extension declares no MCP server, a hook's files outside `hooks/` and an MCP entry point outside `dist/`. What is built for an organization extension whose launched files are already delivered, and for any `core` or `library` extension, SHALL NOT change. The freeze covers the output of the builders: the hook file of an assistant's plugin is written by the flow when it installs, not by a builder. *Amended (1.3.0):* the Gemini build delivers such a file the same way, copied back from the artifact when its generated class stripped it, except the files the Gemini CLI loads as its own (`gemini-extension.json`, the context file, `commands/*.toml`, `skills/*-context/SKILL.md`) and the flow's `crewrig-provenance.json`, which the build refuses, naming the file (an organization artifact may not supply them).
2. **R2 (the root token).** In an installed copy of an organization extension, `${extensionRoot}` in a launched command, a language server's included, SHALL be replaced by the form under which that assistant finds the installed copy. A launched command an assistant cannot receive SHALL be named on one line, per extension and assistant, and SHALL NOT be dropped in silence.

3. **R3 (list).** The organization directory of `extension list` and `extension install` SHALL be the working directory, checked as spec 0315 R4 checks it for `build`, `setup` and `update`; `--org-dir` stays refused. As the exception that spec 0319 R3 allows, both subcommands MAY read of it `crewrig.config.toml`, the declarations, the lock and the `extension.json` of each locked extension, and no other file, none through a link that leaves it. In a directory without `crewrig.config.toml`, both SHALL serve `core` and `library` as today, and an `install` of any other name SHALL exit 1 saying that this is not an organization directory. In an organization directory, `node crewrig extension list` SHALL show, after the `core` and `library` extensions, each locked extension with the tier `org`, its name, the locked version, and for each assistant the states of spec 0321 R3, with the version that the assistant's record holds, plus `unsupported` for an assistant that the declarations, or the `extension.json` of its directory when it names its own list, do not support. The assistants an extension supports are those its `extension.json` names: `list` reads them from the directory's copy and, with no directory, from the declarations. A copy recorded from another publication place SHALL name that place. It SHALL contact no network, need no forge tool and write nothing. A record from the publication place of the declarations holding an extension that the lock no longer holds SHALL be shown as such; a record from another place that the lock does not name SHALL NOT be shown. An organization directory with no organization extension, no declarations and no lock SHALL give the output of today; otherwise an absent lock SHALL give one line saying that the organization has published nothing.
4. **R4 (install).** `node crewrig extension install <name>...` SHALL install a locked extension, at the locked version, for the assistants `--cli` names, or for every present one, and `all` SHALL cover the locked extensions with the others. A name that no `core` or `library` extension and no lock entry holds SHALL be refused as not published, even when its directory exists, listing the available names. A locked name that a `core` or `library` extension of the pinned version also holds SHALL be refused, naming the clash. An assistant that the extension does not support (spec 0332 R2) or that is absent SHALL be skipped with one line, and SHALL NOT fail the run. `install` reads the assistants an extension supports from the `extension.json` of its artifact. *Amended (2.2.0):* the artifact carries no organization assistant list, so when that `extension.json` names none, `install` takes the list of the declarations, as spec 0332 R2 gives it, and no other source; when it names one, that list alone applies.
5. **R5 (invalid organization files).** When a present `crewrig.config.toml` fails the check of R3, or the declarations or the lock cannot be read or break spec 0332 R1, R3, R4 or R5, `list` SHALL still show the other tiers, and `list` and `install` SHALL exit 1 naming the file and the fault. A declarations file that is absent while the lock exists breaks spec 0332 R1. A forced name that no organization extension holds is not a fault of this spec, since the install reads no forced list. An `install` that names only `core` or `library` extensions SHALL succeed regardless.

6. **R6 (download).** An artifact SHALL be downloaded from the release that the lock names at the publication place of the declarations, through the forge's command-line tool: `gh`, `glab`, or `gt` or `tea` for Gitea. The tool SHALL be required whenever a download is needed. A token variable that the tool itself reads SHALL replace its login and nothing else; this spec adds no variable of CrewRig's own. *Amended (1.3.0):* a token SHALL reach a tool only for a host that spec 0333 R4 designates, and the declarations never designate it. A missing tool, a missing authentication, a missing release or asset, and a refused call SHALL each exit 1 with a message naming the tool, the extension and the operation, never printing a token.
7. **R7 (verify, then cache).** The SHA-256 of an artifact SHALL match the lock before any of its content is extracted or kept. A download that fails or does not match SHALL leave no file behind and nothing installed, whatever exit status the tool gave. An artifact holding an entry that would be written outside its own directory, or a link, SHALL be refused. The extracted `extension.json` SHALL bear the locked name and version, and every launched file SHALL be present, else the extension is refused. A verified artifact SHALL be kept in a per-user cache under `~/.crewrig/`, keyed so that another digest is another entry, checked against the lock again at each use and downloaded again when it no longer matches. A cached artifact SHALL be installable with no forge tool and no network. No script of an extension SHALL be run, and no dependency installed, at any step. *Amended (1.4.0):* a value of the artifact that a builder joins into a path SHALL be a path inside the extension (the location of skills, agents and commands, the context source and `claude.bin`), and the name of a command SHALL be one path segment; an artifact holding one that is not is refused before any build or write. *Amended (2.1.0):* the version of a locked entry SHALL be a strict semantic version (MAJOR.MINOR.PATCH), its tag and its asset SHALL each be one path segment that does not begin with a dash, and its digest SHALL be 64 lower-case hexadecimal characters; `install` SHALL refuse an entry that is not so before any download, write or cache access, and the download SHALL judge the same shapes before any tool runs (security re-check of #2665).

8. **R8 (the record).** The flow SHALL keep, under `~/.crewrig/` and outside the version root, one record per assistant. For each installed organization extension it SHALL hold: the name; the version; the artifact digest; the publication place it came from; every location the flow put or registered it, with the registration name the assistant knows it by; every file of the installed copy with its SHA-256, taken after the last write the flow makes to it; and the consent that was required, with what the extension declared (R11), but not how the consent was given. The record SHALL suffice, with no artifact and no organization directory, to tell an unchanged file from a changed, added or missing one and to know what to remove. When the flow cannot know where an assistant keeps its copy without reading a private file, the record SHALL say that this copy cannot be checked, and SHALL NOT report it as unchanged. A second install of the same artifact SHALL leave the record byte-identical. A record that cannot be read SHALL be named and left as it is, and a run that would write for that assistant SHALL exit 1 before writing to any assistant or record. `core` and `library` extensions SHALL still have no record. *Amended (2.2.0):* a copy that holds a link or a special file, which a record cannot hold, SHALL be refused before any write, naming the copy and the file; the flow SHALL NOT fail with an unnamed fault at the check of the copy.
9. **R9 (nothing made by hand is lost).** Before replacing files that differ from the record, or files of an organization extension found at a placement with no record, the flow SHALL save them under `~/.crewrig/`, say where, and then proceed. For a copy that cannot be checked (R8), the flow SHALL say on one line that changes made to it by hand cannot be saved, and then proceed. An earlier save SHALL NOT be overwritten. A name that the record of a selected assistant holds from another publication place SHALL be refused, naming that place, before any write to any assistant or record. For an organization extension, when Claude Code or Copilot CLI already lists a plugin of the same name that was installed by another route than this flow's placement, `install` SHALL refuse before any write to any assistant or record, naming that copy and the command of that assistant that removes it. When the plugin list of Claude Code or Copilot CLI gives no readable result, `install` SHALL refuse the same way, naming that assistant. *Amended (2.6.0):* in `setup` (spec 0335), the refusal of a name from another publication place is per extension: that extension is not placed, and the run names its place and what to remove by hand (each location and registration the record holds, and the entry of that extension in the record file), while the others go on (spec 0335 R10). A plugin of the same name that another route lists is refused the same way, for that extension alone.
10. **R10 (order and failure).** Every extension the run names SHALL be downloaded, verified and checked, the records of R8 and R9 included, before the first write to any assistant or record, and one failure SHALL stop the run with nothing placed; verified artifacts MAY stay in the cache. A failure while placing SHALL leave the previous installed copy of that extension working, or say plainly that it could not, and the record SHALL never claim a copy that did not complete. The result of each extension for each assistant SHALL be reported separately, so that a caller can continue with the others; `install` itself SHALL stop at the first failure and exit 1. The exit codes remain `0`, `1` and `2` of spec 0321 R7. *Amended (2.5.0):* a run ended by a signal runs no cleanup, so its staging folder may stay; the next run SHALL remove the staging folders whose run's process is gone, and SHALL keep a folder whose process is running or whose owner cannot be told. *Amended (2.6.0):* `setup` does not stop at the first failure: each organization extension is obtained, checked, placed or removed on its own, and the run ends by naming each failed extension with its reason and exits 1 (spec 0335 R8). `install` keeps the behaviour above.

11. **R11 (consent to an organization extension).** Every organization extension that a run would install for at least one selected assistant SHALL be asked for, on each run and before any write, unless the caller of the flow gives its consent, as a forced extension does in spec B of #2665. The default answer SHALL be no. Before the question, `install` SHALL print, for that extension, the statement that installing it runs its publisher's code with the privileges of the user, and what the extension declares: each hook with the assistant it reaches, its event and the command it launches; and each MCP server and each language server with the command it launches, or the address it reaches. The printed list SHALL say that it is not exhaustive, since skills, agents, commands and settings may run commands too. *Amended (2.2.0):* a server that declares an environment for its launch SHALL print it after the command, and each printed value, the name and the version included, SHALL be shown with the control and bidirectional characters of spec 0319 R8 in their escape form, so that no declared value adds or alters a line of the consent text. The end of the input at a question SHALL count as the default answer, for that question and each later one of the run. *Amended (2.4.0):* Ctrl-C at the consent question SHALL NOT count as an answer: the run SHALL stop there, exit 1 with one line saying that it was interrupted at the question and that nothing was installed, and SHALL ask no further question. The run SHALL install no handler for a signal at any other point: a SIGINT then ends the process, as an unhandled signal does, and what was placed before it is what R10 records. *Amended (2.5.0):* the question SHALL be written to the stream that carries the declarations, after them, as plain text with no terminal cursor sequence, so that a run through the launcher shows each declaration before its question; while the question waits, a SIGINT SHALL end it as a Ctrl-C does, and the listener for it SHALL exist only while the question waits. *Amended (2.5.1):* a Ctrl-C at the question ends the run without installing: with exit 1 when the entry is run directly, and with shell status 130 through `crewrig`, whose launcher the signal ends. An extension that declares none SHALL be asked for all the same. The consent SHALL inform and SHALL NOT sandbox: the review of the organization repository and of its lock is the barrier, and nothing in the framework verifies organization code. `--allow-code` SHALL give the consent without a question. A run with no terminal and no `--allow-code` SHALL print what each such extension declares and exit 2, naming the option, with nothing written to any assistant or record; verified artifacts MAY stay in the cache. A refusal SHALL leave that extension entirely uninstalled and unchanged, say so on one line, install the others and not fail the run. A consent given by the caller SHALL count, the same information being printed and no question asked. Each record SHALL keep that the consent was required and what was declared (R8). *Amended (2.6.0):* `setup` asks the consent of each ticked organization extension that it would place, one question per extension with the same printed information and the default no (spec 0335 R5). A refusal leaves that copy as it was and does not fail the run. The end of the input at such a question is no answer, and the copy then counts as failed, not refused (spec 0335 R5). Ctrl-C at such a question ends the run as stated above, with status 1 run directly and 130 through `crewrig`, and installs nothing.

12. **R12 (two tools, one choice).** For a Gitea publication place, `author publish` and the download of R6 SHALL accept `gt` of the Gitea project, version 2.3.0 or later, or `tea`, with the same results. Each run SHALL choose one tool once, before its first operation on the forge: `gt` when it is that program and is authenticated for the publication host, else `tea` under the same condition. The choice SHALL NOT change during the run, in particular after a write. A program named `gt` that is not the Gitea tool SHALL be treated as absent and SHALL receive no command beyond the one that identifies it. When neither serves, the message SHALL name both and what each lacks. No operation SHALL be accepted on the exit status of a tool that reports success after an HTTP error.

13. **R13 (internal surface).** The `extension` family SHALL stay internal (spec 0321 R9); the records, the cache and the saved files SHALL be internal too.
14. **R14 (amendments and documents).** The implementation pull requests, together, SHALL amend in place the merged specs whose statements this spec changes: at least spec 0321 (R1, R3 to R7 and R9: the single download source, the absence of a record, the tools needed and the closed option table hold for `core` and `library` only, and the table gains `--allow-code`), spec 0333 (R4, the Gitea tools) and spec 0332 (the statements that no installer delivers some launched files) and spec 0319 (R1 to R3: the family also installs and lists organization extensions, gains `--allow-code` and reads the organization files of R3). They SHALL update `docs/cli-matrix/rows/14.md` and rebuild `docs/cli-matrix.md`, and document the install, the tools, the consent (R11) and the saved files in the README of the organization template and in `docs/layers.md`, with the protection of the organization repository that the consent relies on. The row `ext-org` of `docs/distribution-parity-matrix.md` SHALL stay `open` until spec B of #2665 delivers updates. Neither implementation pull request closes #2665 before spec B of #2665 is delivered.
15. **R15 (tests and real runs).** R1 to R12 SHALL be tested on Linux and `windows-latest` with no network and stand-ins for the forge tools and the assistants. The implementation pull requests, together, SHALL record on the logbook issue which forges, which Gitea tools and which assistants were exercised for real, and which were not.

## Scenarios

### Happy path: install a published extension

- **Given** a lock holding `audit` `1.0.0`, an authenticated forge tool and two present assistants,
- **When** the colleague runs `node crewrig extension install audit` and answers yes to its question,
- **Then** the question first prints what `audit` declares and that the list is not exhaustive, the artifact is downloaded, verified and cached, both assistants receive it, each record names its files, digests and the consent, and the exit code is 0.

### Happy path: list without network

- **Given** `audit` installed at `1.0.0` and a lock now holding `1.1.0`,
- **When** the colleague runs `extension list` with no network,
- **Then** `audit` shows both versions and its state per assistant, and nothing is written.

### Happy path: language server without an MCP server

- **Given** a locked extension that declares only a language server whose file is outside `dist/`,
- **When** it is installed for Claude Code and the colleague answers yes,
- **Then** the question names the language server with its launch command, the file and what it loads are in the installed copy, the command names them with no literal `${extensionRoot}`, and each assistant that receives no language server is named on one line.

### Edge: outside an organization directory

- **Given** a working directory without `crewrig.config.toml`,
- **When** the colleague runs `extension list`, then `extension install audit`,
- **Then** the list shows `core` and `library` only, and the install exits 1 saying this is not an organization directory.

### Failure path: wrong digest

- **Given** a release asset whose content differs from the lock,
- **When** the colleague installs it,
- **Then** the exit code is 1, nothing is extracted, cached or installed, and no partial file remains.

### Failure path: tool succeeds on a missing asset

- **Given** a Gitea tool that exits 0 although the server answered 404 and left a partial file,
- **When** the colleague installs the extension,
- **Then** the exit code is 1, the file is removed and nothing is installed.

### Failure path: consent without a terminal

- **Given** a locked extension that declares no hook, and a run with no terminal,
- **When** `install` runs without `--allow-code`,
- **Then** what the extension declares is printed, the exit code is 2, the message names the option and nothing is written beyond verified artifacts kept in the cache (R11).

### Edge: consent refused

- **Given** two locked extensions, `audit` and `guard`, neither of which declares a hook,
- **When** the colleague installs both, answers yes for `audit` and no for `guard`,
- **Then** only `audit` is installed, one line says `guard` was not, and the exit code is 0.

### Edge: forced extension

- **Given** a caller of the flow that gives the consent of `audit` (a forced extension of spec B of #2665), and a run with no terminal,
- **When** `install` runs,
- **Then** what `audit` declares is printed, no question is asked, `audit` is installed and the exit code is 0.

### Edge: file changed by hand

- **Given** an installed copy with one edited file,
- **When** the extension is installed again and the colleague answers yes,
- **Then** the edited file is saved, its new location is printed and the locked content is installed.

### Edge: another program named `gt`

- **Given** a `gt` that is not the Gitea tool, and an authenticated `tea`,
- **When** an artifact is downloaded or published,
- **Then** `gt` is only asked to identify itself and `tea` does the whole run.

### Edge: cached and offline

- **Given** the locked artifact already in the cache and no forge tool,
- **When** the colleague installs it and answers yes,
- **Then** it installs from the cache with exit code 0.

### Failure path: a plugin of the same name from another route

- **Given** an organization extension `audit` and Copilot CLI already listing a plugin `audit` that was installed by another route than this flow's,
- **When** the colleague runs `node crewrig extension install audit`,
- **Then** nothing is written to any assistant or record, the message names that copy and the command that removes it, and the exit code is 1 (R9).

### Failure path: a plugin list that cannot be read

- **Given** an organization extension `audit` and a Claude Code whose plugin list gives no readable result,
- **When** the colleague runs `node crewrig extension install audit`,
- **Then** nothing is written to any assistant or record, the message names Claude Code, and the exit code is 1 (R9).

## Out of scope

- The `setup` checklist, forced extensions, uninstalling on untick, updates through `node crewrig update` and the component list of `CREWRIG-COMPONENTS.md`: spec B of #2665.
- The `uninstall` command and the removal policy: slice 4 (#2666).
- Removing saved files or cached artifacts.
- Installing an unpublished extension from the organization directory, or a version other than the locked one.
- Artifact signatures and mirrors.
- Creating organization hooks of spec 0324: the hooks of this spec are those an extension declares.
- Detecting every command route an assistant could run (front matter hooks, inline shell, pre-approved tools, Claude Code settings): the consent covers the whole extension, so the list printed in R11 is informative and not exhaustive.
- Sandboxing organization code: the consent informs, and the review of the organization repository and of its lock is the barrier.
- Any change to what the `core` and `library` extensions install, or to the tools of GitHub and GitLab.

## Open questions

- None.
