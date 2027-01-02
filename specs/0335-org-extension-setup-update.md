---
id: "0335"
slug: org-extension-setup-update
status: approved
complexity: large
interaction-mode: INTERMEDIATE
related-issue: 2665
version: 1.2.0
---

# Choose organization extensions in setup, keep them current and list them (slice 3B of epic 2662)

## Intent

A colleague who runs `setup` sees the extensions the organization has published as one checklist, with the forced ones already ticked for good, and gets exactly what is ticked: new ones installed after consent, installed ones brought to the locked version, unticked ones removed without losing a change made by hand to a copy that can be checked. One extension that fails does not spoil the rest of the run. `update` does the same for its assistant and says which other assistants are behind, and the organization's component list shows the published extensions and stays current when a publication proposes a new lock.

## Requirements

Parent specs: `specs/0334-org-extension-install-engine.md`, `specs/0315-org-build-setup-update-commands.md` (R6, R9), `specs/0331-org-repo-component-list.md`, `specs/0333-org-extension-publish.md` (R5, R6, R8) and `specs/0332-org-extension-author-and-lock.md`. Wherever this spec is silent they govern. The terms of specs 0332 and 0334 apply. The **selected assistant** is the one `--cli` names. An extension is **offered** when the lock holds it and it supports the selected assistant, as spec 0334 R3 reads that support. It is **installed** when the record of the selected assistant holds it from the publication place of the declarations. It is **forced** when `forced` of the declarations names it.

1. **R1 (where it applies).** A `setup` run on an organization directory, and so `update`, SHALL handle the organization extensions of the selected assistant and of no other. When nothing is offered and nothing is installed, the run SHALL ask no question about extensions, need no forge tool and no network for them, and behave as before this spec, apart from the lines of R4 and R10. When the selected assistant is absent from the machine, no extension SHALL be installed or removed, and one line SHALL say so. A `setup` in a CrewRig checkout or a fork SHALL NOT change.
2. **R2 (the checklist).** The run SHALL show one list of every offered extension, with its name, its locked version, the installed version when there is one, and whether it is ticked. Forced extensions SHALL be ticked, marked as forced, and SHALL NOT be unticked by any answer. Installed extensions SHALL be ticked. All others SHALL be unticked. One answer SHALL give the whole set to keep ticked, by number or by name, `none` meaning no optional extension; an empty line SHALL keep the list as shown, and so SHALL the end of the input, on a terminal or not; this is an exception to spec 0256 R14 and R15. A line of input that is not a terminal SHALL answer the checklist as it answers any other question. An invalid answer SHALL be treated as spec 0256 R15 says.
3. **R3 (answering without a terminal).** The set SHALL also be answerable in advance with `--answer extensions=<name>[,<name>...]` or `--answer extensions=none`, which `update` passes on. A name that is not offered SHALL be a usage error (exit 2) that lists the offered names, before any file is modified. A run with no terminal, no such answer and no further input line SHALL keep the list as shown and say so on one line that names the answer: it removes none, places the forced extensions, and updates only what needs no new consent. An installed optional extension that would be placed and has no consent answer SHALL stay unchanged and count as failed (R5).
4. **R4 (forced extensions).** A forced extension SHALL need no question and no answer: being forced gives the consent of spec 0334 R11 to the whole extension, and what the extension declares SHALL be printed before it is placed. A forced name that is not offered SHALL give one line saying why (not published, or not supported by the selected assistant) and SHALL NOT fail the run.
5. **R5 (consent to the others).** Each ticked extension that is not forced and that the run would place SHALL be asked for as spec 0334 R11 asks: one question for the whole extension, with the same printed information and default of no. All these questions SHALL come before the first write or removal of any extension. The answer SHALL also be givable in advance with `--answer extension-consent.<name>=yes` or `=no`. A refusal SHALL leave the extension as it was, installed at its previous version or absent, SHALL NOT remove it, and SHALL NOT fail the run. With no terminal, no such answer and no further input line, what the extension declares SHALL be printed, the extension SHALL be left as it was, one line SHALL name the answer to give, and it SHALL count as failed (R8); the run SHALL NOT stop there, an exception to spec 0256 R14. Ctrl-C at a question about extensions SHALL stop the run with no extension installed or removed, with the status of spec 0334 R11: 1 when the entry is run directly, and shell status 130 through `crewrig`.
6. **R6 (nothing to do).** A ticked extension whose record holds the locked version and digest, whose copy can be checked and matches the record, and which the assistant still holds as registered where it can be asked, SHALL be left as it is: no download, no question, no write, one line saying that it is up to date.
7. **R7 (install and update).** Every other ticked extension SHALL be placed at the locked version as `node crewrig extension install` places it for the selected assistant, with the download, verification, cache, record and saving of spec 0334 R6 to R9.
8. **R8 (one failure does not stop the others).** Each extension SHALL be obtained, checked, placed or removed on its own. A failure of one SHALL leave its previous installed copy working, or say plainly that it could not, and SHALL NOT stop the other extensions or the rest of `setup`. The run SHALL end by naming each failed extension with its reason, and SHALL exit 1. When the declarations or the lock are invalid (spec 0334 R5), or the record of the selected assistant cannot be read, no extension SHALL be installed or removed, the rest of `setup` SHALL complete, the file and the fault SHALL be named, and the run SHALL exit 1. With no lock and no record of the selected assistant, a fault in the declarations SHALL instead give one line naming the file and the fault, SHALL leave the exit status unchanged, and SHALL leave the run as R1 describes it otherwise.
9. **R9 (unticking removes).** An installed extension that is offered and left unticked SHALL be removed from the selected assistant only: every location and registration its record holds. A registration that the assistant can only disable, as GitHub Copilot CLI does for a plugin of this kind, SHALL be left disabled, and the line that reports the removal SHALL say that the extension is disabled and stays listed, not that it is removed. It SHALL need no consent, no forge tool and no network. Before the removal, every file changed or added by hand SHALL be saved as spec 0334 R9 saves one, and the run SHALL say where; for a copy that cannot be checked, one line SHALL say that changes made to it by hand cannot be saved, and the removal SHALL go on. When the save fails, nothing SHALL be removed. The record SHALL drop the extension only once the removal is complete; a failed removal is a failure of R8. A copy that is already gone SHALL be dropped from the record with one line. One line SHALL report each removal.
10. **R10 (what setup leaves alone).** A copy recorded for an extension that the lock no longer holds, that no longer supports the selected assistant, or that came from another publication place SHALL be neither listed in the checklist, changed nor removed, and SHALL be named on one line saying which of the three applies. When the lock offers a name that the record holds from another publication place, it SHALL stay in the checklist and placing it SHALL be refused as spec 0334 R9 says, for that extension alone (R8). The message SHALL name the place it came from and what to remove by hand before a new run: each location and registration the record holds, and the entry of that extension in the record file. The placements that spec 0315 R25 removes SHALL NOT include organization extensions.
11. **R11 (update names what is behind).** Once its pull has succeeded, `update` SHALL, whatever the outcome of its `setup` except an interrupted one (Ctrl-C stops `update` itself, and no line follows it), name each other assistant whose record holds, from the publication place, an extension at a version or digest that the lock no longer names for it, with each extension, both versions and the command `node crewrig update --cli <name>`. An extension that the lock no longer holds at all is not outdated. This SHALL write nothing, contact no network and not change the exit status. A record that cannot be read SHALL be named on one line.
12. **R12 (the component list).** `CREWRIG-COMPONENTS.md` SHALL list every locked extension that supports at least one assistant, with its name, its locked version, its origin as the organization, the assistants that receive it, and the installation mode of spec 0331 R4: by default when forced, else on request. Its description, its assistants and its source link SHALL come from the `extension.json` of the organization directory; when the directory holds none, the description and link SHALL show the empty marker and the assistants SHALL be those of the declarations. Unpublished extensions, and `core` and `library` extensions, SHALL NOT be listed. With no locked extension the file SHALL be the same as before this spec. Invalid declarations or an invalid lock SHALL be the failure of spec 0331 R12.
13. **R13 (the lock request carries the list).** When `author publish --propose` proposes a lock and the default branch holds `CREWRIG-COMPONENTS.md`, its commit SHALL hold the lock and the list as `node crewrig components` writes it for the tree of that commit, and no other file, so that the checks of the request accept it. A default branch without the file SHALL receive the lock only. When the list cannot be computed, what was published SHALL stay published, no request SHALL be opened or updated, and the run SHALL exit 1 naming the fault and how to propose by hand. Without `--propose`, `publish` SHALL NOT change the list, and SHALL print one line naming `node crewrig components` when it is out of date.
14. **R14 (amendments and documents).** The implementation SHALL amend in place the merged specs whose statements this spec changes: at least spec 0315 (R6, the question ids; R9, the lines of `update`; R24, `setup` now reads `extensions/org/`), spec 0256 (R12, the two new ids and their cancel behaviour; R14 and R15, the exceptions of R2 and R5), spec 0331 (R2, R4, R22), spec 0333 (R6, R8) and spec 0334 (R9, the refusal is per extension in `setup`; R10, one failure stops `install` but not `setup`; R11, the consent inside `setup`). It SHALL update the *Public surfaces* table of `docs/adr/0022-distribution-model.md`, with a dated line of its change log, for the reading of `extensions/org/` by `setup` and for the two new answers. It SHALL document the checklist, the two answers, removal, the saved files and the list in the README of the organization template and in `docs/layers.md`, update the affected rows under `docs/cli-matrix/rows/` and rebuild `docs/cli-matrix.md`, and mark the row `ext-org` of `docs/distribution-parity-matrix.md` as covered, naming the removal of withdrawn extensions as left to #2666.
15. **R15 (tests and real runs).** R1 to R13 SHALL be tested on Linux and `windows-latest` with no network and stand-ins for the forge tools and the assistants. The implementation SHALL record on the logbook issue which assistants and forges were exercised for real, and which were not.

## Scenarios

**Scenario:** first setup with a forced and an optional extension

Given a lock holding `guard`, which is forced, and `audit`, and a workstation with neither
When the colleague runs `setup`, keeps the list as shown and it finishes
Then the list showed `guard` ticked and `audit` unticked, what `guard` declares was printed with no question, only `guard` is installed and the exit code is 0

**Scenario:** ticking an optional extension

Given `audit` offered and not installed
When the colleague ticks it and answers yes to its question
Then `audit` is installed at the locked version and recorded

**Scenario:** unticking an installed extension with a hand-edited file

Given `audit` installed, with one file edited by hand
When the colleague unticks it
Then the edited file is saved, its location is printed, `audit` is removed from the selected assistant and stays on the others

**Scenario:** one extension fails

Given `audit` installed at `1.0.0`, the lock holding `audit` `1.1.0` and `guard`, and the release asset of `audit` not matching the lock
When `setup` runs with both ticked and consented
Then `audit` stays at `1.0.0`, `guard` is installed, the rest of `setup` completes, `audit` is named as failed and the exit code is 1

**Scenario:** unattended run

Given a run with no terminal, no answer about extensions, a forced `guard`, and `audit` installed with a newer locked version
When `setup` runs
Then `guard` is installed, `audit` stays as it was with its declarations and the answer to give printed, nothing is removed and the exit code is 1

**Scenario:** nothing published

Given an organization with no locked extension and a workstation with no record
When `setup` runs and `components` runs
Then no question about extensions is asked and the component list is unchanged

**Scenario:** update names another assistant

Given `audit` installed on two assistants and a newer locked version after the pull
When the colleague runs `update` for one of them and accepts
Then that one is updated and the other is named with both versions and the command that updates it

**Scenario:** a lock request with a current list

Given a default branch holding the component list and a newly published version
When `publish --propose` runs
Then the request holds the lock and the regenerated list, and `author check` passes on it

**Scenario:** the list cannot be computed

Given an organization component that stops the list from being computed
When `publish --propose` publishes a new version
Then the release stays, no request is opened, and the exit code is 1

## Out of scope

- The `uninstall` command and the removal policy for extensions the organization withdrew: #2666.
- Installing or updating several assistants in one `setup` or `update` run.
- A version other than the locked one, and pinning an installed extension to an older one.
- Listing `core` and `library` extensions in the checklist or the component list.
- Any change to `node crewrig extension install` and `list`, and any consent remembered from an earlier run.
- Removing saved files or cached artifacts.

## Open questions

- None.
