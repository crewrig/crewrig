---
id: "0315"
slug: org-build-setup-update-commands
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2235
version: 1.11.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Delivers the command-side of WP13 (spec 0318, ticket #2235): `setup` installs `init-expertise` with the other `init-*` skills, and a new command family `catalog` gives the teams, expertise and level catalogs an upstream update path. Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11.

Evidence. (a) R8 and delta-02 R6 name three distribution skills, `init-team`, `init-soul` and `init-personal-profile`; `DISTRIBUTION_SKILLS` in `scripts/lib/setup/steps-distribution.ts` holds exactly those, and the manifest lists no `init-expertise`, although its source `artifacts/core/skills/init-expertise/` and its four compiled copies are tracked (parity matrix row `init-expertise-skill`; 0288 delta-04 R34 keeps it owed). (b) `init` copies `config/expertise`, `config/teams` and `config/level` once (0314 R15; `COPIED_DIRS` in `scripts/lib/crewrig-cli/scaffold.ts`), `setup` reads them from the organization directory (R6, R16) and nothing compares them with the pinned version afterwards (row `catalog-updates`). (c) The entry point refuses every command outside `build`, `setup`, `update` and `init` (R1; `isOrgCommand` in `scripts/crewrig-cli.ts`), so a new command needs a requirement here (0288 R35 (b)).

Cumulative effect: R1 and the closing sentence of R8 are amended in place below; R48 to R50 are added (delta-10 holds R47). R2 to R7, R9 to R47 and every scenario of the parent and of delta-01 to delta-10 are unchanged, in particular the install record of R25, the lookup of the version root of R8, the refusal of a link leaving the organization directory (delta-06 R32) and the preflight. Version: MINOR (`1.10.0` to `1.11.0`): additive.

## ADDED

**R48 (`init-expertise` is a distribution skill).** The distribution skills of R8 and delta-02 R6 SHALL be four: `init-team`, `init-soul`, `init-personal-profile` and `init-expertise`. For each CLI, `setup` SHALL install `init-expertise` from the compiled output of the version root to the user-level skills directory where it installs `init-team` (Claude Code `~/.claude/skills`, Copilot CLI `~/.copilot/skills`, Antigravity CLI the skills directory of its home, Gemini CLI `~/.gemini/skills`; Gemini CLI receives it as a skill directory, not as a command), SHALL name it in the line that announces the distribution skills, and SHALL leave its placement out of the install record of R25 (never recorded, never removed), as for the three others. When the pinned version lacks its source, `setup` SHALL print the message it prints for a missing distribution skill, exit 1 and install nothing of that skill. The skill SHALL need no file of the version root: it writes `config/expertise/<name>.md` of the organization directory, and an organization with no `config/expertise/` receives the directory from the skill's scaffold. Row `init-expertise-skill` of `docs/distribution-parity-matrix.md` flips to `covered` in the implementing pull request. The archive content that this requires is spec 0310 delta-03 R19.

**R49 (`catalog`: the update path of the catalogs).** The entry point SHALL serve a fifth command, `catalog`, with the subcommands `status` and `adopt`; any other subcommand, a missing subcommand, an unknown option, a repeated `--org-dir`, a missing option value, and `--overwrite` on `status` SHALL exit with code 2 and write nothing, listing the two subcommands. Both subcommands accept `--org-dir <path>` as R2 defines it, take the organization directory check of R4, and read the pinned version root as R8 does for the templates (the `version` member of `crewrig.pin.json`; a pin that supplies no version, an uncached version, or a cached version lacking `config/teams`, `config/expertise` or `config/level` stops with the one message of R8 that names `node crewrig setup --cli <name>`, exit 1, nothing written). `catalog` is a command of the entry point like `build`, `setup` and `update`, so the statements of R2 (`--org-dir`), R3 (exit codes 0, 1 and 2 only, never 10 to 14, one message that names the file or step and no credential or stack trace) and R10 (framework data read from the version root only) that speak of "the three commands" apply to it as well; they are read so by this requirement, by addition and not by an in-place edit, so that the deltas of the parallel work packages that extend R1 do not conflict. The command SHALL use no environment variable, no network and no `git` process. The three **catalogs** are `config/teams`, `config/expertise` and `config/level`; an **entry** is a regular file directly inside one of them whose name is accepted by the catalogue picker of `setup` (a `.md` file, no leading dot, no backslash or control character in its name); any other file of the pinned catalogs is ignored. Both subcommands refuse, before reading or writing anything, a catalog directory or an entry of the organization directory that is a link, or lies behind a link, resolving outside the organization directory, as delta-06 R32 refuses it (exit 1, the path named, nothing read through the link and nothing written). An organization entry that is a link resolving inside the organization directory is compared by the bytes it resolves to, and `adopt` never writes through it nor replaces it: it names it on a `Left` line.

- `status` SHALL write nothing. For each catalog in the order `teams`, `expertise`, `level`, and for each entry in ascending byte order of its name, it SHALL print one line `new <catalog>/<file>` when the pinned version holds the entry and the organization directory does not, `changed <catalog>/<file>` when both hold it with different bytes after every carriage return that precedes a line feed is read as a line feed on both sides (so a checkout that converted line endings is not reported as changed), and no line when the bytes are equal or only the organization holds the entry; then it SHALL print one summary line `Catalogs: <n> new, <c> changed, <s> same, <o> organization-only.`, and exit 0 whether or not a difference was found.
- `adopt` SHALL copy every `new` entry into the organization directory, creating a missing catalog directory; SHALL replace a `changed` entry only when `--overwrite <catalog>/<file>` (repeatable) names it; SHALL print `Wrote <catalog>/<file>` for each file it wrote and `Left <catalog>/<file> (changed upstream; --overwrite names it)` for each `changed` entry it did not replace; and SHALL never delete, rename or modify an organization-only entry, an unnamed `changed` entry, or any path outside the three catalogs. A `--overwrite` value that does not name a `changed` entry of the pinned version (an unchanged, an absent or an organization-only entry, or a malformed value) SHALL exit with code 2 before anything is written. Each file SHALL be written whole or not written (a sibling temporary file renamed over the target), a second run with the same arguments and no `--overwrite` SHALL write nothing, and a repeated `--overwrite` of an entry that is now equal SHALL exit with code 2 as the previous sentence says, and `adopt` SHALL NOT stage or commit anything. A failure while writing SHALL exit 1 naming the file, leaving every file written before it in place and no partial file.
- An organization directory with no catalog directory at all SHALL see every entry of the pinned catalogs as `new`; `status` and `adopt` SHALL NOT treat the absence as an error.

No run of `build`, `setup` or `update` SHALL create, modify or delete a file of the catalogs. Row `catalog-updates` of the parity matrix flips to `covered` in the implementing pull request. This requirement adds one command to the public surfaces of ADR-0022 (surface 2, launcher commands), updated in place with a dated change-log line (0288 R35 (d)).

**R50 (`setup` points to the catalogs).** At the end of its summary, a `setup` run (and therefore an `update` run) SHALL print the single line `Catalogs: <n> new and <m> changed upstream; run node crewrig catalog status.` when `n + m` is above zero, `n` and `m` counted as `catalog status` counts `new` and `changed`, and SHALL print nothing when both are zero or when the catalogs cannot be compared; that comparison SHALL write nothing and SHALL NOT change the exit code of `setup`.

### Scenario "a new upstream catalog entry is found and adopted"

```text
Given an organization directory whose `config/teams` holds `ATLAS.md` and `OPS.md` (its own), pinned to a version whose `config/teams` holds `ATLAS.md` (equal bytes) and `FORGE.md`, and whose other two catalogs equal the pinned ones
When  the user runs `node crewrig catalog status`
Then  the output is the line `new teams/FORGE.md` and the summary `Catalogs: 1 new, 0 changed, <s> same, 1 organization-only.`, exit code is 0, and no file changed.
When  the user then runs `node crewrig catalog adopt`
Then  `config/teams/FORGE.md` exists with the bytes of the pinned file, `OPS.md` is unchanged, the output reports `Wrote teams/FORGE.md`, and a second `adopt` prints no `Wrote` line.
```

### Scenario "an edited entry is left unless it is named"

```text
Given a `config/level/EXPERT.md` that the organization edited, and a pinned version holding a different `EXPERT.md`
When  the user runs `node crewrig catalog adopt`
Then  the file keeps its bytes and the output says `Left level/EXPERT.md (changed upstream; --overwrite names it)`.
When  the user runs `node crewrig catalog adopt --overwrite level/EXPERT.md`
Then  the file now has the bytes of the pinned file, with exit code 0.
```

### Scenario "a catalog behind a link that leaves the organization directory"

```text
Given a `config/teams` that is a link to a directory outside the organization directory
When  the user runs `node crewrig catalog status`, or `node crewrig catalog adopt`
Then  each run exits 1, the output names `config/teams`, nothing was read through the link, and nothing was written.
```

### Scenario "init-expertise is installed with the others"

```text
Given a pinned archive that holds `.claude/skills/init-expertise` and an empty temporary home
When  the user runs `node crewrig setup --cli claude`
Then  `<home>/.claude/skills/init-expertise/SKILL.md` exists, exit code is 0, and the install record lists no placement for it.
```

## MODIFIED

### R1 (commands)

Original sentence:

```text
The framework entry point SHALL serve the commands `build`, `setup` and `update`, in addition to `init` (0314 R5), and SHALL keep refusing any other command, and an invocation with no command, with exit code 2 and its own message that lists the commands.
```

Replacement:

```text
The framework entry point SHALL serve the commands `build`, `setup`, `update` and `catalog` (R49), in addition to `init` (0314 R5), and SHALL keep refusing any other command, and an invocation with no command, with exit code 2 and its own message that lists the commands.
```

### R8 (identity and profile commands), the closing sentence on the installed skills

Original clause:

```text
so `setup` SHALL install the `init-team` skill together with both commands for every CLI of R2 that supports them, and their instructions SHALL describe the lookup order of this requirement.
```

Replacement:

```text
so `setup` SHALL install the `init-team` skill together with both commands for every CLI of R2 that supports them, and their instructions SHALL describe the lookup order of this requirement. `setup` SHALL also install the `init-expertise` skill for those CLIs (R48); no command depends on it.
```

## REMOVED

(none)

Out of scope.

- The mode-B checks, the self-contained rule and the matrix flips for the other rows of WP13: spec 0318.
- The archive manifest entries and the build-time check: spec 0310 delta-03.
- Automatic adoption of catalog entries that the organization did not edit (it needs a stored baseline of the previous pin; rejected in spec 0318 R2).
- A change of the launcher or of the catalog files' content.

Open questions.

- [RESOLVED 2026-12-11 owner gate: approved as proposed] Whether `catalog adopt` should refuse when the organization directory has uncommitted changes under the catalogs. Proposal: no, since `adopt` never overwrites without `--overwrite` and runs no `git`; the user reviews the result with `git diff`.
