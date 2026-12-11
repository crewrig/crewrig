---
id: "0255"
slug: install-manage-link-typescript
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2272
version: 1.5.0
---

# Install, manage and link scripts in TypeScript

*Delta 05 of `specs/0255-install-manage-link-typescript.md`. Source: ticket 2272,
follow-up of ticket 2263, from finding `s1-F1` of the `specs/2263` seat on spec-PR 2269
(delta 04), with the deferral of finding `i1-F1` of seat `review/2263` (PR 2274) folded
in. It runs under the release-branch regime of `specs/0288-distribution-model.md`
(epic 1822): its spec-PR targets `release/1822-distribution`. Delta 04 (version 1.4.0,
implemented) made a copy made by `copyTreeDereferenced` land at `source mode & 0o755`,
and listed, as out of scope, the writers that place into a CLI home without that export:
"Extending the mask to them is a separate ticket against their own specs." They keep the
source mode, so the exposure delta 04 closed for `66-org-rules.md` stays open for the
same bytes placed by another writer: an organization directory unpacked under a
permissive umask (files at `0666`, directories at `0777`) still lands world-writable
skills and agents in `~/.claude` and `~/.gemini` (`replaceDirectory` and the agents copy of
`scripts/lib/setup/tier-install.ts`, `:57-59` and `:116`), in the Antigravity customization
root (`scripts/lib/setup/antigravity-tier.ts`, `:53` and `:118`), world-writable stamped
rules and system-context files (`installStampedFile` and `installStampedDir` of
`scripts/lib/setup/files.ts`, `:76-88` and `:102-124`, where `fs.chmodSync(stage,
fs.statSync(src).mode & 0o777)` keeps the group and other write bits, and where the
staging directory of `installStampedDir` is created by `mkdirSync` at the process umask,
so under umask `0` a `0755` source directory lands `0777`), and a world-writable Copilot
settings file (`scripts/lib/setup/steps-copilot.ts:20`, `copyFileSync` keeps the source
mode). The Copilot skill copy through `installDir` is masked, so the CLIs are
inconsistent. This delta extends the rule to every such writer and states it over the
behaviour, so a writer added later is bound too.*

*What the rule covers, and what it does not. It binds a deployment: a file or directory
whose bytes and mode come from a source tree (a framework component, a template, an
organization directory) and that setup or manage places into a CLI home, whatever the
primitive that writes it. The writers known today, each verified against the working
tree, are the enumeration and not the boundary.*

*In scope, masked today by the dereferencing export (delta 04, no change):
`placeCopy` and the fallback copy of `linkOrCopy` (`scripts/lib/link-or-copy.ts:77`,
`:88`) through `copyTreeDereferenced` (`scripts/lib/extension/tree-copy.ts:188-189`,
`:207-210`), reached by `installFile`, `installDir` (`scripts/lib/setup/files.ts:38`),
the authored-tier placement (`scripts/lib/setup/tier-authored.ts:266`), the manage
placement (`scripts/lib/manage/place.ts:59`) and the extension install
(`scripts/lib/install/extension.ts:77`).*

*In scope, not masked today, changed by this delta: `installStampedFile` and
`installStampedDir` (`files.ts:76`, `:102`; the `.md` files at `:116-117`, the other
entries by `cpSync` at `:119`, and the staging directory at `:111`);
`replaceDirectory` (`scripts/lib/setup/tier-install.ts:57`, `cpSync` at `:59`, called at
`:98`) and the agents copy (`tier-install.ts:116`, `copyFileSync`, with no removal of an
existing destination first); the skill copy (`scripts/lib/setup/antigravity-tier.ts:53`)
and the agent copy (`:118`, `copyFileSync`) of the Antigravity tier; the settings
template copy (`scripts/lib/setup/steps-copilot.ts:20`). Node.js gives each of these the
source mode, not the umask: on Node.js 24 with umask `0`, `cpSync` of a `0777` directory
holding a `0666` file lands `0777` and `0666`, and `copyFileSync` onto an existing
destination re-applies the source mode, so an overwrite is a write like any other. The
destination of the last one is `.github/copilot/settings.json` of the repository the user
runs setup in, the Copilot CLI's own workspace configuration; the ticket and delta 04
list it as a setup writer, so it counts as a CLI home for this rule.*

*In scope, already satisfied, no change: the settings template copy of
`scripts/lib/setup/mcp-claude-flow.ts:176`, published by `writeFileAtomic`
(`scripts/lib/tmp-file.ts:96`), which creates its file at `0600`. Requirement 35 states a
bound, not an equality: a deployed file or directory carries no mode bit outside
`source mode & 0o755`. A writer that publishes narrower than its source, as this one
does for a `0644` template, stays compliant, and so does a source already at `0600`. This
covers every `0600` file of spec 0263 and of the specs that require `0600` (0165, 0214,
0243, 0247 and others), which no writer of the enumeration widens.*

*Out of scope by nature, with the reason. Generated files have no source mode: the JSON
configuration merges (`writeJsonKeepingMode` of `scripts/lib/install/write-mode.ts:36`
for `scripts/lib/manage/mcp-json.ts:97` and `scripts/lib/install/marketplace.ts:77`, the
backup copy of `mcp-json.ts:85`, the initial file of `:84`) follow the rule delta 02
states ("an existing file keeps its mode; a new file takes `0666` less the process
`umask`", parity with the shell redirect), and every other JSON writer (`writeJsonConfig`
of `scripts/lib/hook-config.ts:137`, `writeJsonConfigSecure` of
`scripts/lib/setup/json-secure.ts:165`, the install record, the backups, the session
recording config) ends at `0600` already. The aggregated Antigravity context file
(`scripts/lib/setup/steps-agy.ts:223-224`), the selection markers
(`scripts/lib/setup/steps-rules-pick.ts:52`) and the directories that `mkdirSync` creates
as containers (`tier-install.ts:95`, `:106`, `:131`; `antigravity-tier.ts:46`, `:110`;
`scripts/lib/manage/overlay-loop.ts:148`; `scripts/lib/install/extension.ts:64`) take the
process umask and are not touched. The exposure this delta closes is a mode inherited
from a source tree that someone else produced (an organization directory unpacked under
a permissive umask); a generated file inherits no such mode, only the umask of the user
who runs setup, which is that user's own policy for every file they create. The JSON
merges are, in addition, bound by the delta 02 statement and its shell-parity oracle,
which this delta does not amend. No follow-up ticket is needed for them. Writers
outside a CLI home are out of scope too: the service files of spec 0252
(`scripts/lib/setup/validation-backend.ts:109`, `chroma-unit.ts:120`,
`scripts/lib/service/program-install.ts:101-102`, modes `0644` and `0755` fixed by that
spec), the dependency stamp in `.crewrig-state` (`scripts/lib/setup/deps-step.ts:103`),
the build writers (`scripts/lib/extension/plugin-*.ts`, `gemini-render.ts`, `copyTree`,
`scripts/lib/build-components/write.ts`, spec 0250 requirement 16), which place into
`dist/` and `build/` and never into a CLI home, and the plugin installers, which spawn
the CLI's own command and write nothing themselves.*

*Cross-spec check (one-file rule: no other spec is edited). Spec 0316 requirement 11
(deploy-time stamping) governs the first-line marker and the failure when a source has no
version; it says nothing of modes, and the mask applies to the written file after its
bytes are fixed, so it stays satisfied. Spec 0250 requirement 15 (skill-resource copy)
governs the build's copy into `artifacts/` (an execute bit "granted under the process
umask", "no bit SHALL ever be cleared"), a build writer, not a placement into a CLI
home; it is untouched. Spec 0263's `0600` assertions concern files that stay at `0600`,
see above. Spec 0258 delta-03 requirement 41 ("File mode bits (the executable bit of a
script) SHALL be preserved") is satisfied: the mask keeps `0o755`, hence every execute
bit; its parenthetical names the execute bit only. Re-checked by a search of `specs/`
for mode, executable bit, permission, umask and `chmod`: spec 0254 requirement 14 and spec
0257 delta-02 (executable bit kept where the system has one) govern `copyTree` and the
build output; spec 0257 (the archive modes of its packaging requirement and the manifest sync of
delta-01) govern the packaging output; spec 0256 and 0243/0247/0248 require `0600` for configuration
and backups; spec 0252 requires `0755` and `0644` for the service files; spec 0261
delta-02 (l) governs the end-to-end harness twins of `cp`; spec 0194 requires `0700` and
`0600` for the persisted authentication bundle of the harness; none requires a group or
other write bit on a deployment into a CLI home. No contradiction, so no other spec needs
a delta.*

*Why ADDED and not MODIFIED. Requirement 16 governs the link-or-copy module and its
dereferencing export, and its amended clause (delta 04) stays correct and untouched.
Widening it to the setup writers would put their behaviour into the requirement of
another module. The new requirement 35 is the general rule; requirement 16 is its
instance for the shared export.*

*Version and numbering. The version is a MINOR bump: a new requirement narrows what the
writers named out of scope by delta 04 write, no in-flight implementation is invalidated,
and the implementation pull request of ticket 2272 updates shipped code. Requirements 35
to 37 are the next free numbers (the parent has 1 to 33 and delta 04 added 34). Delta 04
noted that requirement 22 as delta 03 left it reserves "the next delta of this spec that
is not already taken", and that the reservation then pointed to delta 05; this delta
takes 05, so that reservation now points to delta 06, without an edit. This delta changes
no other requirement and opens no question. Complexity stays `small` for the
implementation: the change is one mask applied at the in-scope writers of four setup
modules, tests, and the rewording of four statements, with no new contract.*

## ADDED

<!-- markdownlint-disable MD029 -->

35. **Group and other write bits are never deployed into a CLI home.** Every file and
    every directory that setup or manage deploys into a CLI home from a source tree
    SHALL carry no mode bit outside `source mode & 0o755`, whichever writer places it
    and whether the destination was absent or already existed: no group or other write
    bit, no setuid, setgid or sticky bit, and no bit the source does not have. A
    directory is covered at its root and at every level below it, including a staging
    directory swapped in whole. This is a bound, not an equality: a writer whose
    primitive gives the destination the source mode (every writer enumerated below) SHALL
    land exactly `source mode & 0o755`, so read and execute bits are kept; a writer that
    publishes narrower than its source (a `0600` file) stays compliant, and a source
    already narrower than the mask lands no wider than it is. The mode of a destination
    that existed before the placement never widens the result. A symbolic link found
    inside a copied tree and kept as a link (`verbatimSymlinks`) is left as is: the mask
    applies to the files and directories the writer itself creates, and SHALL never be
    applied through a link, so no `chmod` follows a link to its target, inside or
    outside the CLI home.
    The known writers are `installStampedFile` and `installStampedDir`
    (`scripts/lib/setup/files.ts`, spec 0316 requirement 11), `replaceDirectory` and the
    agents copy of `scripts/lib/setup/tier-install.ts`, the skill and agent copies of
    `scripts/lib/setup/antigravity-tier.ts`, and the settings template copy of
    `scripts/lib/setup/steps-copilot.ts`, with the placements already masked by
    requirement 16; the list enumerates and does not bound the rule, so a writer added
    later is bound as these are. The rule does not apply to a symbolic-link placement
    (a component placed as a link, out of scope as in delta 04), nor to a generated
    file, which has no source mode (see Out of scope). A source that is absent or an
    empty directory changes nothing in this respect: an empty source directory is still
    created at its masked mode. On `win32` the behaviour is
    unchanged, as in requirement 16.

36. **The statements of the copy mode say what the copy does.** The implementation pull
    request of ticket 2272 SHALL reword "mode bits kept" to say that read and execute
    bits are kept and group and other write bits are dropped, in the doc comment of
    `placeCopy` (`scripts/lib/link-or-copy.ts`: "dereferenced, mode bits kept. An
    existing destination of any kind is replaced once the copy of"), in
    `docs/cli-matrix.md` and in its row source `docs/cli-matrix/rows/3.md` (both:
    "skill directory (`SKILL.md`, `scripts/`, `references/`, `assets/`, mode bits kept, a
    prior install replaced) into"). `docs/cli-matrix.md` SHALL be rebuilt from the row
    source (`task cli-matrix:build`) so that `task cli-matrix:check` passes, never edited
    by hand alone. The comment of `scripts/lib/setup/tier-install.ts` that reads "mode
    bits kept;" states the same fact and SHALL be reworded alike. This closes the deferral
    of finding `i1-F1` of seat `review/2263`.

37. **Regression test of the mask at every writer.** For each writer of requirement 35
    that is in scope, a test SHALL place a source into a temporary directory (never a
    real CLI home) and assert the effective mode (`statSync(dest).mode & 0o777`): a
    source at `0666` lands `0644`, a source at `0755` keeps `0755`, a source at `0644`
    stays `0644`, and, where the writer creates directories, a source directory at
    `0777` lands `0755` (the root of a stamped directory included); a settings template
    at `0600` stays `0600`. For `installStampedDir` the cases SHALL cover both of its
    paths: a `.md` entry, written stamped, and a non-`.md` entry inside a nested
    subdirectory, copied as is. Where a writer keeps symbolic links verbatim
    (`replaceDirectory`, the Antigravity skill copy), one case SHALL place a tree holding
    a link to a file outside the destination at `0666` and assert that the target keeps
    `0666` after the placement. The source mode SHALL be set with `chmodSync` before the
    run, so the assertion does not depend on the process umask; where a writer
    overwrites an existing destination, one case SHALL overwrite a destination at `0666`
    and assert the same result. The tests run in the setup suites
    (`scripts/tests/setup-*.test.ts`), and in the manage suites
    (`scripts/tests/manage-*.test.ts`) for a manage writer, and SHALL be skipped on
    `win32` with the reason "NTFS has no POSIX mode bits". The tests respect the size
    cap of the setup modules and test files: they go into files of their own where an
    existing one cannot take them.

<!-- markdownlint-enable MD029 -->

**Scenario:** A world-writable source lands without group or other write bits, whichever writer

Given a source file at mode `0666` on a POSIX host and a process umask of `0`
When setup places it into a CLI home through a stamped rule file, a stamped directory,
a tier skill directory, a tier agent file, an Antigravity skill or agent, or the Copilot
settings template
Then each deployed file has mode `0644` and its bytes are those the writer is specified
to write (stamped where it stamps), and the source keeps mode `0666`.

**Scenario:** An executable script keeps its execute bits

Given a script at mode `0755` inside a skill directory and a stamped directory on a
POSIX host
When setup places each by its writer into a CLI home
Then the deployed script has mode `0755`.

**Scenario:** A world-writable source directory lands without group or other write bits

Given a source directory at mode `0777` holding a subdirectory at `0777` on a POSIX
host and a process umask of `0`
When setup places it as a stamped directory or as a tier skill directory
Then the deployed directory and its subdirectory have mode `0755`.

**Scenario:** An overwrite is masked like a first write

Given an agent file already deployed at mode `0666` and a source agent file at `0644`
When setup places the source again by the agents copy of a tier
Then the deployed file has mode `0644`.

**Scenario:** A file tighter than the mask stays tight

Given a settings template at mode `0600` on a POSIX host
When setup places it into a CLI home
Then the deployed file has mode `0600`, and no placement widens a mode.

Added to `## Out of scope`:

- **Generated files.** A file that setup or manage writes from no source file takes the
  mode its own writer gives it: the JSON configuration merges keep the rule of delta 02
  (an existing file keeps its mode, a new file takes `0666` less the umask), the
  Antigravity aggregated context file, the selection markers and the directories created
  as containers take the process umask, and the writers that publish at `0600` keep
  `0600`. They inherit no mode from a source tree, so the exposure requirement 35
  closes does not arise for them.
- **win32.** Behaviour is unchanged there: Node.js maps only the owner write bit to the
  read-only attribute, and the mask keeps that bit.
- **Writers outside a CLI home.** The service files of spec 0252, the dependency stamp
  and the build outputs are not bound by requirement 35.

## MODIFIED

None.

## REMOVED

Removed from `## Out of scope` (added by delta 04, superseded by requirement 35):

> - **Copies into a CLI home that do not go through the dereferencing export.** These
>   writers keep the source mode too and are not bound by requirement 16:
>   `installStampedFile` and `installStampedDir` of `scripts/lib/setup/files.ts` (spec
>   0316 requirement 11), `replaceDirectory` and the agents copy of
>   `scripts/lib/setup/tier-install.ts`, the skill and agent copies of
>   `scripts/lib/setup/antigravity-tier.ts`, and the settings template copy of
>   `scripts/lib/setup/steps-copilot.ts`. Extending the mask to them is a separate
>   ticket against their own specs.

The other two entries delta 04 added to `## Out of scope` stay: link placements, and
existing deployed files (corrected by the next placement, no migration pass; this holds
for requirement 35 as it did for requirement 16).
