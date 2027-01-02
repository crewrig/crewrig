---
id: "0256"
slug: setup-entry-points-typescript
status: implemented
complexity: standard
interaction-mode: MINIMAL
related-issue: 1335
version: 1.12.0
---

# Setup entry points in TypeScript

*Sub-spec F1 of the `large`-tier ticket #1231, row F1 of the architect
decomposition
(<https://github.com/crewrig/crewrig/issues/1231#issuecomment-5857477069>).
Parent spec: `specs/0215-shell-to-typescript-migration.md` (requirements 4, 5, 6, 9,
13, 14, 15, 17, 19, 21, 22 and 23, row F, as ordered by
`specs/0215-shell-to-typescript-migration.md`), under the release-branch
regime of `specs/0215-shell-to-typescript-migration.md` (requirements
27-38): this spec-PR and its implementation pull requests target
`release/1231-ts-migration`, "shipped" means merged there, not reached `main`, and
the base ref wherever a protocol names `main` is `origin/release/1231-ts-migration`
(requirement 34). Requirement 23 of the parent applies as narrowed by
`specs/0215-shell-to-typescript-migration.md`. Depends on sub-specs D
(`specs/0252-windows-service-management.md`, implemented: `scripts/lib/service/*`),
A2 (`specs/0240-runtime-foundations-shared-ts-modules.md`: `scripts/lib/paths.ts`,
`line-endings.ts`, `tmp-file.ts`, `require-dependency.ts`, `node-floor-guard.js`
and the `windows-latest` job conventions), G1a
(`specs/0250-component-build-core-typescript.md`: `component-resolve.ts`,
`render-command.ts`, `model-resolve.ts`, `build-components/*`), G1b
(`specs/0254-extension-plugin-builders-typescript.md`: `scripts/lib/org-mcp.ts`),
F2 (`specs/0255-install-manage-link-typescript.md`: the entry form, the
link-or-copy module, `scripts/lib/install/`, `scripts/lib/manage/`), F3
(`specs/0253-history-import-operational-commands-typescript.md`: the line-queue
prompt of `scripts/lib/history-import/prompt.ts`), C1
(`specs/0243-usage-capture-hooks-typescript.md`: the usage-capture hook
rewrite and recognition modules) and C3
(`specs/0247-mempalace-transcript-hook-typescript.md`: the transcript hook
modules and the `tls-env.ts` reader). It inherits the behavioural contracts of
`specs/0084-custom-root-ca-support.md` (custom-CA trust delegation),
`specs/0158-verify-mcp-listener-owner.md` and `specs/0252` (the MemPalace HTTP
daemon), and the four shell setup flows themselves, and preserves them except for
the deviations of requirement 44. Line
references are to `release/1231-ts-migration` at `2ed0086`.*

## Intent

An adopter on Windows, macOS or Linux installs CrewRig for Claude Code, Gemini
CLI, GitHub Copilot CLI or Antigravity CLI by running one command from the shell
that operating system ships, with no POSIX shell, `fzf` or `jq` on the machine:
on Windows from PowerShell, on macOS and Linux as today. The run offers the same
choices in the same order, deploys the same rules, skills, agents, hooks and MCP
registrations, writes the same files, prints the same messages a script or a
test reads, and exits with the same statuses, except for the few listed changes.
The choices are asked as numbered questions on any terminal, and every question
can be answered ahead of time on the command line, so that an installation
can be scripted and a run with no terminal and no answer refuses to guess,
stopping at the first question it could not ask and naming it, instead of
continuing on a default nobody chose. Re-running setup after an update still
refreshes every installed hook command and every dependency without asking
again.

<!-- markdownlint-disable MD029 -->

## Requirements

### Entries and structure

1. **Entry points.** Four TypeScript entries SHALL replace the behaviour of four
   shell scripts, each at the path of its predecessor with `.sh` changed to `.ts`
   (parent requirement 9, spec 0240 requirement 11), runnable as a direct `node`
   command line and written to the conventions of parent requirement 2 (erasable
   syntax, strict typing, every value entering from a file, the environment, a
   subprocess, a prompt answer or the command line typed `unknown` and narrowed
   before use): `scripts/setup-claude-interactive.ts` (571 lines of shell),
   `scripts/setup-gemini-interactive.ts` (528), `scripts/setup-copilot-interactive.ts`
   (512) and `scripts/setup-antigravity-interactive.ts` (671). Each `.sh` SHALL be
   reduced to a forwarding shim (requirement 36) in the pull request that
   switches the references.

2. **Entry form, floor and silence.** Each entry SHALL use the entry form of spec
   0255 requirement 3 (no top-level `import` or `export`, the `warning` listeners
   removed as the first statement, the module graph loaded with `import()` inside
   one asynchronous wrapper that reports an uncaught error as one `Error:` line
   with control characters escaped and sets `process.exitCode`), so that
   `node scripts/<entry>.ts` writes no Node.js warning on any Node.js 24 release
   with no flag and no environment variable. As user-facing entry points (parent
   requirement 4) they SHALL be documented behind the floor-guard step (`node
   scripts/lib/node-floor-guard.js`, then the entry, as two separate steps) and
   SHALL leave the filesystem unmodified on a Node.js below the floor. The
   repository root SHALL be derived from the entry's own location, never by
   searching upward for a `.git` entry.

3. **One module graph, symmetric setups.** The four entries SHALL share one module
   graph under `scripts/lib/setup/`, one concern per file, no TypeScript file this
   ticket adds exceeding the 300-line warning threshold of spec 0238, and each
   entry a thin wrapper of at most 300 lines that supplies a per-CLI descriptor.
   The four setups SHALL stay symmetric (parent requirement 19): the common flow
   (banner, `--link` warning, prerequisites, identity check, rules, validation
   backend, TLS offer, dependency step, MCP, picks, tier install, hooks, summary)
   lives once; the per-CLI differences that exist today (home directories, rule
   file names, the `/init-soul` invocation string, the order of the picks, whether
   agents are installed, the MCP target and writer, which hook channels exist)
   SHALL be data or a strategy supplied by the descriptor, never a copy of the
   flow. The plan names the files.

4. **Reuse, no redefinition.** The build reuses what ships on the release branch
   and redefines none of its primitives; where one needs a new export, the export
   is added and the existing behaviour is untouched. At authoring these exist:
   `scripts/lib/paths.ts`, `line-endings.ts`, `tmp-file.ts`, `jsonc.ts`,
   `escape-control.ts`, `link-or-copy*.ts` (`linkOrCopy`, `placeCopy`,
   `removePlaced`, `summarizeFallbacks`), `node-floor-guard.js`,
   `require-dependency.ts`; `scripts/lib/install/` (`ctx.ts`, `spawn.ts`) and
   `scripts/lib/manage/` (`entry.ts`, `confirm.ts`, `place.ts`, `mcp-json.ts`,
   `mcp-claude.ts`, `overlay-loop.ts`); `component-install.ts`,
   `component-resolve.ts`, `component-roots.ts`, `component-overlay.ts`,
   `antigravity-migrate.ts`, `render-command.ts`, `model-resolve.ts`,
   `build-components/*` (the build is callable in-process);
   `mempalace-python.ts`, `mempalace-pin.ts`, `mempalace-registration.ts`,
   `org-mcp.ts`, `playwright-mcp*.ts` with `scripts/setup-playwright-mcp.ts` (an
   existing setup entry with injected dependencies); `worktree-claim/launch-windows.ts`
   (PATHEXT and `.cmd` launch); `hook-rewrite.ts`, `hook-config.ts`,
   `hook-command.ts`, `hook-registry.ts`, `hook-recognition.ts`,
   `transcript-recognition.ts`, `hook-statusline.ts`, `hook-guard-manifest.ts`,
   `hook-transcript-manifest.ts`, `hook-transcript-cli.ts`, `hook-antigravity*.ts`,
   `session-check-config.ts`, `scripts/hook-wiring.ts`,
   `scripts/session-check-hooks.ts`; `service/*` (row D); `tls-env.ts` (reader);
   `history-import/prompt.ts` (a pattern to follow, not to edit). The plan SHALL
   fix, by reading those files, which of them each entry imports and which need
   a new export.

5. **What this row adds.** Because the shell functions below have no TypeScript
   twin, the row SHALL write them, for one reason and no other: they are
   dependencies of the four setups. `scripts/lib/common.sh` (retired by row J4),
   `scripts/lib/gemini-settings.sh` and `scripts/lib/tls-exec.sh` SHALL stay
   byte for byte except for comment lines, other shell consumers keep calling the
   shell originals, and the existence of the twins SHALL NOT be cited as precedent
   for retiring them here: `install_file`, `install_dir`, `backup_file`,
   `pick_catalogue_entry`, `ensure_tier_built`, `install_production_dependencies`,
   `offer_tls_delegation` and its writer, `configure_validation_backend`,
   `print_store_access_guidance`, `warn_if_linked_worktree`,
   `offer_mempalace_install`, `mempalace_version_in_range`, `install_chroma_daemon`,
   the MemPalace registration glue around `ensure_mempalace_http`,
   `merge_preexisting_mcp_servers`, `read_org_mcp_manifest`, `apply_org_mcp_servers`,
   `register_org_mcp_claude`, `write_json_config_secure` and
   `write_json_config_secure_from`, the settings merge of `gemini-settings.sh`
   (`gemini_settings_write`), every `usage_capture_*` function,
   `render_session_recording_manifest`, `merge_session_recording_hooks`,
   `install_antigravity_tier_to_home`, `install_tls_exec_wrapper` and the four
   entries.

### Observable contract and oracle

6. **Contract preserved.** Each entry SHALL preserve the observable contract of
   its shell predecessor (parent requirement 14): the one flag `--link` (every
   other argument ignored, as today, except the `--answer` flag of requirement 13),
   the environment it reads (`HOME`, `CREWRIG_USAGE_ROOT` in the Antigravity
   setup, `TLS_DELEGATION=on|off`, and the `VALIDATION_*` bypass of
   `configure_validation_backend`, `common.sh:2325`), the order of the steps listed
   in requirement 3, every message on standard output and standard error that a
   script or a test reads, the exit statuses and the files written, except for the
   deviations of requirement 44.

7. **The black-box oracle is written first.** No test runs any setup script end to
   end today (the suites extract fragments, source `common.sh` or grep text). A
   black-box harness SHALL therefore land before any TypeScript entry exists, in a
   pull request that leaves the four scripts and the two libraries byte-identical
   (an empty diff, asserted in its description): a sandboxed `HOME` and
   `USERPROFILE`, a stub `fzf` that answers by the `--header` it receives, stub
   `claude`, `npm` and `pipx` (and `agy`), a real `jq` on Linux, a root
   `package.json` and the fixture closure the shell needs, and golden outputs
   (`.golden` fixtures) recording standard output, standard error, exit status and
   the written tree for each of the four setups over a matrix: default answers, a
   decline everywhere, `--link`, an existing context file kept and refreshed, an
   empty catalogue, the tier opt-ins, a missing prerequisite, a missing identity
   file and a cancelled prompt. The suite runs the unchanged shell first and the
   TypeScript entry after over the same sandbox, and plays the oracle role of
   parent requirement 13 for scripts that have no Bash test of their own.

8. **Oracle rules.** No pull request SHALL both migrate a script and edit a Bash
   assertion of its tests (parent requirement 13). The existing Bash suites SHALL
   stay unchanged in their assertions and pass through the shims of requirements
   36 and 37 on Linux and macOS. A suite that mutates the shell implementation in
   a sandbox to prove that it fails on a regression SHALL, from the pull request
   that adds the TypeScript twin, mutate the twin as well, so that the oracle
   cannot pass vacuously against code it no longer exercises (the oracle mutation
   rule of spec 0255).

9. **Static-read retarget carve-out.** Many Bash and TypeScript suites assert a
   property of a setup script's text rather than its behaviour (they extract a
   function body or a block, grep for a call and its order, or read a message). A
   pull request that migrates no script MAY retarget such an assertion, so that it
   reads a TypeScript declaration or the observed behaviour of the entry, on
   five conditions: the pull request lists each retarget as before and after;
   each retargeted assertion keeps a vacuity guard (the test fails when the
   declaration it now reads is removed or emptied); the retarget lands after the
   dark modules that hold the declaration it reads (requirement 45), so that the
   declaration exists when the assertion is retargeted, and before the switch,
   never in the pull request that reduces a script to a shim; the list names, for
   each retarget, the cell of the golden matrix of requirement 7 or the unit
   assertion that still pins the same property against the unchanged shell scripts
   (a call order, a message, the content of a block), because a retargeted suite no
   longer reads the shell and would otherwise pass whatever the shell does, and a
   retarget with no such pin is held back until one exists; and a retarget that
   reads a declaration lands after the dark module that holds it, while a retarget
   that reads the observed behaviour of an entry (an order, a message) lands after
   the entries pull request and before the switch. The shell setups, which stay
   the real implementation until the switch, are thereby never left unguarded.
   The starting list is that of the design notes of this ticket: the suites
   `test-setup-mcp-merge.sh`, `test-setup-catalogue-picker.sh`,
   `test-setup-usage-capture-optin.sh`, `test-setup-gemini-md-cleanup.sh`,
   `test-artifact-build-install-scope.sh`, `test-mcp-daemon.sh`,
   `test-component-tier-resolution.sh`, `test-setup-claude-transcript.sh`,
   `test-setup-gemini-transcript.sh`, `test-setup-copilot-transcript.sh`,
   `test-setup-antigravity-transcript.sh`, `test-check-gemini-overlay-enrollment.sh`,
   `test-setup-validation-backend.sh`, `test-tls-delegation.sh`,
   `test-setup-org-mcp.sh`, `test-setup-ensure-tier-built.sh`,
   `test-setup-mempalace-rc-guard.sh`, `test-setup-init-command-instructions.sh`,
   `test-system-context-store.sh`, `test-mempalace-doctor.sh`,
   `test-antigravity-component-install.sh`, `test-setup-gemini-settings-merge.sh`,
   and the TypeScript suites `hook-transcript-floor.test.ts`,
   `hook-guard-setup.test.ts`, `setup-dependency-step.test.ts`,
   `mempalace-registration.test.ts`, `mempalace-registration-agreement.test.ts`,
   `mempalace-session-check.test.ts` and `scripts/tests/lib/session-check-harness.ts`.
   Non-test code that names a script (`scripts/check-gemini-overlay-enrollment.sh`
   reading the `NN_NAME.md` tokens, the warning text of `mempalace-registration.ts`,
   the hint of `require-dependency.ts`) follows the same rule. The PLAN completes
   the list by running every suite that reads a setup script's text and records
   the result.

10. **Parity proof.** The pull request that ships the entries SHALL carry a Linux
    differential test running the unchanged shell setups and the TypeScript entries
    over the matrix of requirement 7 and comparing exit status, standard output,
    standard error (temporary names normalised, `LC_ALL=C`) and the written trees
    and JSON byte for byte, each expected difference tagged with the letter of
    requirement 44 so that an unlisted difference fails; unit suites for each new
    module; a test table that pins the prompt ids, option order, defaults and
    messages of requirements 11 to 16; and a differential test of every TypeScript
    twin of a shell library function (`tls-env` writer against the shell writer,
    the settings merge against `gemini-settings.sh`, the usage-capture functions
    against `usage-capture-optin.sh`) over a fixture matrix, Linux only and retired
    with the shell libraries. The shell setups are retired too (amendment of issue #2495):
    the four `scripts/setup-*.sh` shims are gone and `AVAILABLE` in
    `scripts/tests/lib/setup-sandbox.ts` is `["ts"]`, so no Linux differential capability
    can run this proof, and the capability `setup-differential`, which carried it on every
    pull request, is removed. The proof is the one-time check of the pull request that shipped
    the entries; the absolute behaviour of the setups is asserted by the TypeScript golden
    suites. The usage-twin clause is now the node-floor suite
    `scripts/tests/setup-usage-capture-node-floor.test.ts`, and the comparison of two results
    of one setup cell is pinned by `scripts/tests/setup-leg-comparison.test.ts`. Re-arming: if `AVAILABLE`
    gains an entry, a differential capability SHALL read `config/**`, `hooks/**`,
    `artifacts/FORMAT.md` and `artifacts/core/system-context/**` again.

### Prompt layer

11. **One prompter, no `fzf`.** Every question the shell asked through `fzf` or
    `read` SHALL be asked by one prompt module built on the Node.js standard
    library, in line mode, with one code path on every operating system and every
    terminal state: the input forms of requirement 15 are the same everywhere, and
    only the behaviours that requirements 14 and 15 tie to the terminal state
    differ. No setup SHALL spawn `fzf`, and the `command -v fzf` and `command -v jq`
    prerequisite guards SHALL be removed (requirement 44). The prompt module SHALL
    offer the options in the order the shell listed them, so that a blank answer on
    an interactive terminal selects the first option, as pressing Enter did on
    `fzf` (yes/no questions that list `yes` first default to yes; the opt-ins that
    list `no` first default to no, except `overlay.org` in a two-root run, which lists `yes`
    first: see requirement 12 and spec 0315 R6). It SHALL read from one line queue shared by every
    question of the run (the pattern of `scripts/lib/history-import/prompt.ts`,
    which is not edited here).

12. **Prompt ids: the complete inventory.** Every question SHALL carry a stable
    identifier, a public surface (requirement 13) pinned by a test table. The ids
    follow one scheme, lower-case kebab words with an optional `.detail` suffix, and
    are shared by the four setups wherever the question is the same. The inventory
    is closed: the table below lists every question the four shell setups ask,
    with its options (the first is the default), the setups that ask it, the
    condition and the cancel class of requirement 15 (`decline` continues as a
    decline or a skip, `default` takes the first option, `abort` exits 130; the one-key `link-confirm` has no class and exits 1 as the
    shell does). The PLAN SHALL verify each row against the shell and the golden matrix of
    requirement 7 and MAY refine a condition, but SHALL NOT add, rename or drop an
    id; a later change is an amendment of this spec.

    | Id | Options | Setups | Asked when | Cancel |
    |---|---|---|---|---|
    | `link-confirm` | `no`, `yes` | Claude, Gemini, Antigravity | `--link` is given | none: a one-key question (requirement 16), any answer but `y` and any cancel exit 1 |
    | `rules-action` | `keep`, `refresh` | all four (Copilot: its instruction files) | context files already installed | abort |
    | `validation.backend` | `internal`, `plannotator` | all four | none of the four `VALIDATION_*` variables is set | default |
    | `validation.translate` | `off`, `on` | all four | as above | default |
    | `validation.pedagogy` | `contextual`, `simple`, `professor` | all four | as above | default |
    | `validation.illustration` | `off`, `on` | all four | as above | default |
    | `tls-delegation` | `no`, `yes` | all four | detection fires and `TLS_DELEGATION` is unset | decline |
    | `mempalace-install` | `no`, `yes` | all four | MemPalace not found and `pipx` present | decline |
    | `install-seqthink` | `yes`, `no` | none: retired id (issue #2551) | never | none |
    | `legacy-mcp-removal` | `no`, `yes` | Claude | `~/.claude/mcp.json` exists | abort |
    | `install-settings` | `yes`, `no` | Claude | `~/.claude/settings.json` absent | abort |
    | `catalogue.team`, `catalogue.expertise`, `catalogue.level` | the catalogue entries, or the empty value for no selection | all four | rules not kept and the catalogue is not empty | decline (no selection) |
    | `profile-method` | `keep-local`, `overwrite` | Claude, Gemini, Antigravity | the profile destination exists and differs from `config/PROFILE.md` after the rules-action step | abort |
    | `overlay.community` | `no`, `yes` | all four | the built tier directory exists | abort |
    | `overlay.org` | `no`, `yes` in fork mode; `yes`, `no` in a two-root run (spec 0315) | all four | the built tier directory exists | abort |
    | `overlay.hooks` | `no`, `yes` | all four | two-root run only, a selected tier holds at least one valid organization hook (spec 0324 R16) | abort |
    | `transcripts` | `no`, `yes` | all four | always | decline (Claude, Gemini, Copilot); abort (Antigravity) |
    | `transcripts-confirm` | `yes`, `no` | all four | `transcripts` answered yes | as `transcripts` |
    | `usage-capture` | `no`, `yes` | all four (Antigravity: its statusline channel) | no capture registered | as `transcripts` |
    | `usage-capture-keep` | `keep`, `remove` | all four (Antigravity: its statusline action) | a capture registered | as `transcripts` |

    The id `install-seqthink` is retired: no setup asks the question any more, since none
    registers the Sequential Thinking server. The id stays accepted, its value is still
    checked against `yes` and `no` (requirement 13), and a pre-answer is ignored with the
    warning of requirement 13 that the question was not asked.

    The Copilot setup parses `--link` and asks no `link-confirm` question
    (requirement 16). The id stays in the inventory, so `--answer link-confirm=...`
    given to that setup is a known id whose question is not asked (requirement 13).

    In a two-root run (spec 0315), the `overlay.org` question lists `yes` first, so that
    a blank answer installs the organization's tier, and its header names the
    organization's skills and agents (for example `Install your organization's skills and
    agents to ~/.claude/skills?`) instead of the fork-mode header `Install 'org' components
    to ~/.claude/skills? (opt-in)`. Fork mode and `overlay.community` keep `no` first, and
    that change adds, renames or drops no id. The id `overlay.hooks` comes from spec 0324 R16;
    it is asked in a two-root run only, on every run where its condition holds.

    Observed reachability of `profile-method`, for the plan's inventory test: in the
    three setups the question is asked only when the destination exists and differs
    from `config/PROFILE.md` once the rules-action step has run. That step lists the
    regular files and symbolic links that match the rules pattern, the profile
    destination among them, and either keeps them, which skips the whole profile step
    (`SKIP_RULES_CONFIG=1`), or deletes those CrewRig installs, after the backup of
    requirement 46; the profile step follows. A regular file
    at the destination, in a rules directory that is a real directory, is therefore
    either kept, with no profile step, or deleted, so the profile is placed as a new
    file; the branch is reachable only when the destination survives that step, for
    example a directory at that path, or when the rules directory is itself a symbolic
    link (`find` without a trailing slash lists nothing in it, so `rules-action` is
    not asked and a differing profile file reaches the profile question). The
    TypeScript twin keeps the branch faithfully (requirement 6), and the inventory
    test of the plan pins it. The Copilot setup has no such question: it places
    `30-profile.instructions.md` with `install_file` among the other instruction files
    and asks nothing about a differing profile, and no other question of the inventory
    is asked by a different set of setups than its row says.

    *Amended (1.12.0):* two ids of spec 0335 are outside this table: `extensions`, the checklist of the organization extensions, and
    `extension-consent.<name>`, the consent to one of them. Only a two-root `setup` asks them, and only for the extensions it offers (spec 0335 R2,
    R5). Their cancel classes are those of spec 0335: the end of the input keeps the list at the checklist and is no answer at a consent, and
    Ctrl-C ends the run.

13. **Pre-answers.** Each entry SHALL accept the repeatable flag `--answer
    <id>=<value>`, forwarded by the shims, that answers the question with that
    identifier without asking it and echoes `[answer] <id>=<value>`. A value is an
    option name, case-insensitive, or, for the catalogue questions, an entry name
    or the empty value. *Amended (1.12.0):* for `extensions` a value is `none` or a
    comma-separated list of the names offered (spec 0335 R3), and for
    `extension-consent.<name>` it is `yes` or `no` (spec 0335 R5); an organization run
    accepts both ids for the names it offers, and a checkout refuses them as unknown.
    A malformed flag (no `=`, an empty id), an id outside the
    inventory of requirement 12, an id given twice with different values or a value
    that is not one of the question's options SHALL be a usage error that exits 2
    before any file is modified. A known id whose question the run does not ask (its
    condition does not hold) is accepted and ignored, and one warning on standard
    error names it after the run. Every other unknown argument stays ignored, as
    today.

14. **Fail closed.** When a question has no pre-answer, standard input is not a
    terminal and holds no further line (a closed pipe, `/dev/null`), the entry SHALL
    stop at that question: exit 2 with a diagnostic naming the question's id and
    suggesting `--answer`, run no step after it, and answer no question by default,
    because defaulting would auto-confirm questions whose first option is yes. The
    entry SHALL NOT pre-flight: the steps that precede the first question run as
    they do in the shell (the Claude setup writes its shared rules and the
    system-context store before it asks its first question), so the guarantee is that
    no default is ever chosen for the user and that nothing runs after the question
    that could not be asked. A scripted run passes `--answer` for every question of
    the inventory whose condition holds and then asks nothing, which makes it
    deterministic on a machine with no terminal. *Amended (1.12.0):* the checklist and the consent of the organization extensions are the
    exception of spec 0335 R2 and R5: the end of the input is a kept list, or no answer, and not an error there.

15. **Input forms and cancel.** A question SHALL accept the option's number or its
    name, case-insensitive; a leading U+FEFF and a trailing carriage return SHALL be
    stripped (PowerShell 5.1 pipes). On a terminal an invalid answer is asked again
    up to three times and a blank line selects the first option. On input that is
    not a terminal a blank line and an invalid answer are the same error, exit 2
    naming the id and listing the options, because an explicit input source never
    defaults. Cancelling a question (end of input on an interactive terminal) SHALL
    follow the class the shell's behaviour gives that site, recorded in the table of
    requirement 12: `decline` sites end in `|| true` or are called under
    `|| true` today and continue as a decline or a skip; `default` sites are the four
    validation-backend questions, which fall back to their first option; `abort`
    sites abort with the shell's status 130 and the line
    `Setup cancelled at: <header>` on standard error. Ctrl-C keeps its default behaviour. *Amended (1.12.0):* a checklist
    answer (a set of numbers or names, spec 0335 R2) accepts a comma-separated list or `none` and is an exception to this requirement's
    number or name form; a blank line there keeps the list as shown, also without a terminal. At the two extension questions Ctrl-C
    ends the run with exit 1 when the entry is run directly, and with shell status 130 through `crewrig`, whose launcher the signal ends
    (spec 0334 R11).

16. **The `--link` warning and stdin ownership.** The `--link` mode SHALL print the
    warning of the setup scripts (`WARNING: You are using symlink mode for system
    context files.` to `For production use, prefer copy mode (the default).`) and ask
    the one-key question with the prompt `Continue with symlink mode? [y/N]`, both
    verbatim; they are not those of `linkWarningLines` or of `CONTINUE_PROMPT` in
    `scripts/lib/manage/confirm.ts`, which are the manage scripts' texts. The
    question SHALL be asked by a new additive export of `scripts/lib/manage/confirm.ts`,
    with `confirmContinue` and its behaviour untouched, that takes the prompt text and
    returns the key AND the unread remainder of the stream, because `read -n 1` leaves
    the rest of a pipe in place where `readKey` takes the first chunk and pauses
    standard input. The rule is defined on the stream and not on a chunk, and applies
    to input that is not a terminal (on a terminal the question returns on the first
    keypress and nothing is discarded): when the key is not itself a line terminator,
    the rest of its line, up to and including its terminator (LF or CRLF) or the end of
    input, whichever comes first, is discarded wherever a chunk boundary falls, and
    what follows is the remainder; when the key is a line terminator (a blank answer),
    nothing further is discarded; the line queue of requirement 11 SHALL serve that
    remainder first. The exit and the pre-answer are unchanged (exit 1 with `Aborted.
    Run without --link for secure copy mode.` unless the key is `y` or `Y`; the
    `--answer link-confirm=yes` pre-answer of requirement 13 stands for the key, `no`
    for any other key); the line-mode prompter SHALL be created only after that
    question, so the two readers never contend for standard input. The warning and the
    question are those of the Claude, Gemini and Antigravity setups alone. The GitHub
    Copilot setup parses `--link` and nothing else (it sets `INSTALL_MODE="link"`),
    prints no warning, asks no question and cannot exit 1 for it; it places its files
    through the link-or-copy module (requirement 22) as the shell's `install_file`
    places a symbolic link under `INSTALL_MODE=link`, with the copy fallback of
    deviation (i), and `--answer link-confirm=...` given to it is a known id whose
    question is not asked (requirement 13), accepted and ignored with the warning that
    requirement names. This asymmetry already exists in the shell and the twin keeps
    it; an adopter who wants the warning on Copilot asks for it in an amendment of this
    spec. A child process the setup spawns (npm, the build, pipx, a CLI) SHALL NOT read
    the answer queue: its standard input is ignored, or the queue is paused for the
    call.

17. **Catalogue picker.** The team, expertise and level picks (and the overlay-tier
    picks) SHALL list the entries of the catalogue directory sorted ordinally, and
    SHALL accept `?N` to print the first 20 lines of entry N in place of the `fzf`
    preview. An empty catalogue SHALL short-circuit before any question and print the
    two messages of `pick_catalogue_entry` verbatim on standard error (`No … catalogue
    entries found`, `No … selected`) with its status. The order of the picks per CLI
    is unchanged (the Copilot setup asks level, expertise, then team).

### TLS delegation

18. **Offer.** The TLS delegation step SHALL keep its detection (the eight
    environment variables that name a bundle, then the three operating-system bundle
    paths, each only if it is a file; a custom-CA context is the twelve variables
    non-empty or a non-empty anchors directory), its `TLS_DELEGATION=on|off` bypass
    (any other value an error with status 1), its guidance when no bundle is found
    and its position: after the validation backend and before the production
    dependency step, so that the order `offer_tls_delegation` < dependency step <
    tier build stays what `setup-dependency-step.test.ts` pins.

19. **Writer and format.** The writer SHALL live in `scripts/lib/tls-env.ts` beside
    the reader, and the format of `~/.crewrig/tls-env.sh` SHALL stay the shell format
    (Decision record): three comment lines, six `export NAME=<quoted path>` lines in
    the order `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE`,
    `PIP_CERT`, `GIT_SSL_CAINFO`, `CURL_CA_BUNDLE`, then `export UV_SYSTEM_CERTS=true`,
    LF only, no mode change, written atomically next to the target and removed on
    failure, a decline writing nothing and leaving an existing file untouched. The
    quoting SHALL be accepted by the shell (`.`) and by the reader of `tls-env.ts`,
    and SHALL follow the shell writer's `printf %q` for printable ASCII: a character
    that `%q` leaves bare and that the reader's special set does not contain stays
    bare, every other printable ASCII character is escaped with a backslash, and a
    leading `#` or `~` is escaped; the exact bare alphabet is not copied from this
    text but measured by the PLAN over the 95 printable ASCII characters on the Linux
    and macOS runners and pinned by the differential test, which claims byte equality
    with the shell writer for printable ASCII only. A control character, a newline or
    DEL is written as a `$'...'` word with octal escapes, a non-ASCII character is
    written so that it round-trips through the reader (byte equality is not claimed:
    `printf %q` differs between Bash 3.2 and 5 and between locales, as the reader
    already documents), the empty value is `''`, a single-quoted word is never
    written, no verification-disabling variable is ever written, and a NUL is
    rejected. The bundle path is written as the operating system or the user gave
    it: a Windows path with a drive letter keeps its backslashes, escaped by the rule
    above (so that it round-trips), which is the one place where requirement 38's `/`
    does not apply, the value being copied and not built. After writing, the
    entry SHALL read the file back with the reader; a file the reader rejects is a
    fatal error. It SHALL then place the variables in its own environment so that
    every child it spawns inherits the bundle with no wrapper, and print the written
    configuration, each line indented by four spaces. A file already installed is
    valid input and SHALL NOT be migrated; it is rewritten only on a later run whose
    user consents. A later change of the format SHALL change the reader, the service
    trust wrapper and `tls-exec.sh` together under a deprecation cycle.

### Production dependencies

20. **Dependency step.** After the TLS step and before importing any third-party
    package (parent requirement 6), each entry SHALL run `npm ci --omit=dev
    --workspaces=false` at the repository root on every run, gated as today on the
    SHA-256 of `package-lock.json` recorded in `.crewrig-state/production-deps.sha256`
    after the last successful run; a hit skips the install as the shell does, and
    prints the one line that the shell's `install_production_dependencies` prints for
    it, byte for byte: `Production dependencies: skipped — package-lock.json unchanged
    since the last successful install (sha256 <12 hex characters>). Delete
    .crewrig-state/production-deps.sha256 to force a re-install.`, a miss installs, and a failure prints the npm diagnostic and exits non-zero
    with no further step and no partial install. Everything before this step SHALL
    use the Node.js standard library alone. The children inherit the CA variables of
    requirement 19. On Windows `npm` SHALL be launched through the platform lookup
    (`npm.cmd`) with arguments as an array and never through a shell. A script that
    still cannot resolve a third-party package SHALL name the package and tell the
    user to re-run setup (`require-dependency.ts`), never print a module-resolution
    error. The step has no TypeScript twin today (row 36 of `docs/cli-matrix.md`);
    this row adds it.

### Prerequisites, identity and rules

21. **Prerequisites and identity.** The prerequisite checks SHALL be those of the
    shell minus `fzf` and `jq` (requirement 44): `claude` for the Claude setup,
    `agy` first for the Antigravity setup, and for the Copilot setup only the warning
    when neither `gh copilot` nor `copilot` is found; the lookup SHALL use the
    platform's executable resolution (`PATHEXT` on Windows). The identity check
    SHALL require `config/SOUL.md` and `config/PROFILE.md`, print the list of missing
    files and the per-CLI invocation string (`claude /init-soul`, `gemini /init-soul`,
    `copilot -i "/init-soul"`, `agy -i "/init-soul" --new-project`, and the profile
    counterpart), and exit as the shell does.

22. **Rules deployment.** Each setup SHALL deploy its CLI's rule files (Claude
    `~/.claude/rules/{20-organization,60-tools,65-org-tools,00-soul,50-team,40-expertise,10-level,30-profile}.md`;
    Gemini `~/.gemini/NN_*.md` including `66_ORG_RULES` from `AGENTS.org.md`;
    Copilot `~/.copilot/instructions/*.instructions.md`; Antigravity the files under
    its home and the generated `~/.gemini/config/AGENTS.md` with its
    `<!-- crewrig-section: <name> -->` headers), the system-context store to
    `~/.crewrig/system-context`, and the `.selected_{team,expertise,level}` marker
    files, with the keep-or-refresh and keep-local-or-overwrite questions, the
    backup-first behaviour of the shell and the protection of requirement 46. Under `--link` every file and directory
    SHALL be placed through the link-or-copy module of spec 0255 (a refused symbolic
    link places a copy, reported once at the end, requirement 44(i)); the removal of
    a legacy `~/.gemini/GEMINI.md` carrying `<!-- crewrig-section:` SHALL stay, after
    the backup of requirement 46.

23. **Validation backend.** `configure_validation_backend` SHALL be reproduced with
    its `VALIDATION_*` bypass, its configuration file and its messages unchanged.

24. **Tier install and build.** The library tier SHALL install automatically and the
    community and org tiers each behind their opt-in question and only when the
    built tier directory exists. The build SHALL be run through the in-process entry
    of `scripts/build-components.ts` and never through `bash
    scripts/build-components.sh` (parent requirement 23). Skills, agents and the
    Copilot skills-only rule, the Gemini `.gemini` staging with flat agents and the
    Antigravity install and supersession migration SHALL be placed as today, through
    `component-install.ts` and `antigravity-migrate.ts`.

### MemPalace and MCP

25. **MemPalace flow.** Each setup SHALL keep the flow: detect the Python
    interpreter, offer the install when none, check the installed version against the
    range (a version outside the range, an empty version or an unparsable one exits 1
    with the two `ERROR` lines of the shell), install the Chroma daemon, and register
    or converge the MemPalace MCP entry for the CLI. The range check is evaluated by
    the setup, not by `packaging` in the MemPalace environment (deviation (r)). A
    failure of the Chroma daemon install exits 1 after the install's own `ERROR:`
    lines, and no later step runs. On Windows the Chroma daemon is registered as a
    scheduled task through `scripts/lib/service/*`, with the rollback `installDaemon`
    provides, where the shell stops with `ERROR: unsupported OS` (deviation (n)). The
    HTTP registration SHALL go through `registerAssistant` of
    `scripts/lib/service/assistant-config.ts`, after a backup of the file and with the
    `claude` remover launched through the platform lookup; the stdio registration is
    written by the setup's own writer; `scripts/lib/mempalace-registration.ts`, which
    writes nothing, classifies the result and supplies the warning text. The stdio
    launch is wrapped with the trust wrapper unconditionally, as the shell does (the
    wrapper does nothing when no TLS file exists): `bash <repo>/scripts/lib/tls-exec.sh`
    on POSIX, and on win32 `node <home>/.crewrig/tls-exec.ts` followed by the wrapped
    command, the program being installed (`installTrustWrapperProgram`,
    `scripts/lib/service/program-install.ts`) before the entry is written (deviation
    (m)). On Windows the messages that name the Chroma binary or the pipx installation
    use the Windows forms (deviation (q)).

26. **The daemon contract.** The result of `ensure_mempalace_http` (return code 0:
    HTTP endpoint ready, keep; 1: no usable serving daemon; 2: the daemon verified
    serving but the registration could not be completed) SHALL be preserved for each
    CLI as the arm the shell runs for it in `setup-claude-interactive.sh`,
    `setup-gemini-interactive.sh`, `setup-copilot-interactive.sh` and
    `setup-antigravity-interactive.sh`:

    | Return code | Claude | Gemini, Copilot, Antigravity |
    |---|---|---|
    | 0 | the entry is kept and counted installed, nothing printed | prints `MemPalace reaches shared memory through the HTTP daemon.` |
    | 1 | removes the user-scope entry, registers the stdio entry, prints `Converged mempalace to the stdio http-wrapper entry (no serving daemon available).` or, when even that fails, `ERROR: could not register even the stdio fallback for mempalace.` | prints `WARNING: mempalace stays on the stdio arrangement — no shared`, `daemon could be established. Sessions will contend for`, `the palace writer lock until the daemon is up.` |
    | 2 | keeps an existing entry and prints `Existing mempalace registration kept (the daemon is verified serving).`, or prints `WARNING: no mempalace registration could be written although the daemon is verified serving.` when there is none | prints the four-line `LOCKOUT WARNING: the daemon is verified serving but registration` text of the shell |

    Every message is printed with the indentation the shell prints: two leading
    spaces, and the continuation lines of a multi-line warning aligned under the first
    line's text. The prompt of the one-key question ends with one space.

    For Gemini, Copilot and Antigravity the stdio entry is written BEFORE the daemon
    is ensured, as `test-mcp-daemon.sh` pins, and return codes 1 and 2 write nothing
    further; only Claude removes and re-registers. The bearer token of the probe is
    never sent to a non-loopback host, as `scripts/lib/service/probe.ts` refuses (spec
    0252): a run configured with `MEMPALACE_MCP_HOST` set to such a host takes return
    code 1 (deviation (o)). The daemon is installed through the service layer of spec
    0252 (`installMcpDaemon`), which supervises the TypeScript launcher: the mapping
    SHALL leave on the machine everything the shell's daemon install leaves except
    what deviation (s) of requirement 44 lists, and SHALL be pinned by the unchanged
    `test-setup-mempalace-rc-guard.sh` after its retarget (requirement 9) and by the
    golden cells `ensure-http-rc0`, `ensure-http-rc1` and `ensure-http-rc2`; only
    `ensure-http-rc1`, the cell that installs the daemon, runs on the TypeScript leg
    with tag (s), and the other two run without it.

27. **MCP registration per CLI.** The Claude setup SHALL register servers through
    the `claude` CLI (`claude mcp list`, `add --scope user`, `remove`), skip an
    already registered name, and launch `claude` through the platform lookup with
    `PATHEXT` and `.cmd` handling (the `launch-windows.ts` precedent). The Gemini
    setup SHALL merge `~/.gemini/settings.json` as `gemini-settings.sh` does (return
    code 0 ok, 2 incomplete exits 1, any other exits 1). The Copilot and Antigravity
    setups SHALL write `~/.copilot/mcp-config.json` and
    `~/.gemini/config/mcp_config.json`, capturing the pre-existing servers before the
    overwrite and merging them back, replacing the `__CREWRIG_REPO_DIR__`
    placeholder. Every written JSON file SHALL be backed up first, written
    atomically and, where the shell restricted it, mode 0600; on win32 the mode is
    not set, the profile ACL applying as in spec 0252 (`scripts/lib/service/assistant-config.ts`,
    `scripts/lib/service/token.ts`; deviation (p)).

28. **Organisation MCP and the retired Sequential Thinking server.** The organisation MCP declaration
    SHALL be folded into each CLI's configuration through `org-mcp.ts` (for Claude,
    through `claude mcp add`). No setup SHALL register the Sequential Thinking server
    or ask about it; each setup SHALL remove, before the organisation channels run, the
    entry of spec 0089 R12 (the shell-wrapper and Node-wrapper shapes an earlier setup
    wrote, never the direct `npx -y` form) with the backup line and the
    `claude mcp remove` failure report that requirement states. On win32 a stdio command the setup registers SHALL name
    `node <home>/.crewrig/tls-exec.ts` followed by the wrapped command in place of
    `bash <repo>/scripts/lib/tls-exec.sh`, the setup installing that program before it
    writes the first entry; on POSIX the entry is unchanged, and a carrier file still
    holds one wrapper reference (deviation (m)).

### Hooks and usage capture

29. **Installed commands are rewritten on every run.** Every run SHALL rewrite the
    already-installed command lines of the guard hooks, the transcript hooks, the
    usage-capture hooks and the Antigravity statusline to the form of parent
    requirement 15 (a direct `node "<path>/<script>.ts"` line), even when the user
    declines the corresponding question and before the session-recording question
    is asked, using `hook-rewrite.ts`, `hook-statusline.ts` and
    `hook-antigravity*.ts`. The statusline marker string
    `crewrig-setup-antigravity-interactive` stays.

30. **Session recording and usage capture.** The session-recording opt-in SHALL keep
    its steps (render the manifest, merge, and for Claude the environment patch
    `MEMPALACE_TRANSCRIPT_ENABLED=1` and `MEMPALACE_PYTHON` only when the
    transcript hooks were wired), the Copilot `disableAllHooks` warning and the
    Antigravity transcript deployment. The usage-capture opt-in SHALL keep its
    states (keep, enable, remove, reinject, apply and the disclosure text), its
    deduplication and repointing of installed entries, its pruning, its path-safety
    rejection of a path holding a quote, `$`, a backtick or a newline, and of a
    backslash everywhere but on Windows, where the physical path of the capture
    script is written with forward slashes as every hook command line of
    `scripts/lib/hook-command.ts` is (deviation (t) of requirement 44), and the grouped hook shape for Claude and Gemini and the flat shape for Copilot.
    The unchanged `test-setup-usage-capture-optin.sh` is its oracle (requirement 8).
    The Antigravity usage channel (the statusline, with its marker state file under
    `$CREWRIG_USAGE_ROOT/state/`) SHALL stay a separate path from the
    hooks-file channel.

31. **Settings files.** Every settings and hook file a setup writes SHALL be
    byte-identical to the shell's output for the inputs it handles, mode 0600 where
    the shell set it and the platform is not win32 (deviation (p)), backed up first
    (the rule of `backup_file`, which names the copy
    `<file>.bak.<YYYYMMDD-HHMMSS>[.NN]`), and written atomically (requirement 44(j));
    a file that is not valid JSON SHALL name the file in a one-line error
    (requirement 44(j)).

32. **Session check.** After the hook steps each setup SHALL run the floor guard and
    register the session-check hooks for its CLI exactly as `session-check-hooks.ts
    register <cli>` does today, and print the closing summary of the shell (the rules
    installed, the registered servers for the CLI and, for the Gemini and Copilot setups
    only, the store-access guidance, `print_store_access_guidance` being called by
    those two setups alone).

### The two library shims

33. **Function shims (Decision D3).** `scripts/lib/tls-delegation.sh` and
    `scripts/lib/usage-capture-optin.sh` SHALL become forwarding function shims in
    the switch pull request: each public function keeps its name, arguments,
    standard output and return code and forwards to the TypeScript implementation
    (one floor-guarded node entry per library), so that the unchanged Bash suites
    that source them in-process (`test-tls-delegation.sh`,
    `test-setup-usage-capture-optin.sh`,
    `test-setup-{claude,copilot,gemini}-transcript.sh`, the suites that source them
    through `scripts/tests/lib/bash-libs.ts`) become the oracle of the port. The
    shell variables the originals set (`SR_TRANSCRIPT_WIRED`, `SR_ALL_HOOKS_DISABLED`)
    SHALL travel back to the sourcing shell through a side channel the PLAN fixes;
    the shell `offer_tls_delegation` SHALL keep sourcing the written file in the
    calling shell. Both shims stay on `ci/shell-allowlist.txt` and retire with the
    last Bash test that sources them (rows J1b and J4). `common.sh`,
    `gemini-settings.sh` and `tls-exec.sh` are not edited.

### Windows

34. **`windows-setup-entries` job (parent requirement 17).** A job on
    `windows-latest`, run from PowerShell with a sandboxed `HOME` and `USERPROFILE`
    and `.cmd` stubs for the CLIs, SHALL, after the production dependency step and
    the floor guard, run each of the four entries and assert the files and trees
    written, the standard output lines, the exit statuses and that no written file
    holds a carriage return. It SHALL include an end-to-end "install CrewRig from
    PowerShell" proof for at least the Claude entry, including a real `npm ci
    --omit=dev --workspaces=false` and a real `claude mcp` call against a stub, and
    these cases: a run driven only by `--answer` flags; a run with piped standard
    input (CRLF line ends and a byte-order mark); a run with closed standard input
    and no answers that asserts exit 2 and the diagnostic; a TLS opt-in that writes
    a file both readers accept; a `--link` run with the link-or-copy seam forced to
    refuse. A mismatch that is not a path or separator artefact stops the work and is
    a `spec`-class finding. The job follows the conventions of the existing Windows
    jobs (`portability: specific` with its evidence block in `ci/ci-capabilities.yml`,
    mirrored by hand in `.github/workflows/build.yml`, then `.gitlab-ci.yml`
    regenerated). The real-console path (interactive raw input) is covered by a
    fake-terminal unit test and one manual Windows check recorded on the logbook.

35. **Timings are printed, not asserted.** The job SHALL print the elapsed time of
    each step. Parent requirement 15's latency budgets apply to scripts wired into a
    CLI integration point and run on a hot path (a hook, a statusline); the setup
    entries are run by hand, once, and are dominated by `npm ci`, the MemPalace and
    Chroma installs and the user's answers, so no budget is set or asserted for them.

### Shims, references and cross-cutting

36. **Shims for the four setups.** Each of the four `.sh` SHALL be reduced, in the
    switch pull request, to a forwarding shim on the model of spec 0255 requirement
    25: with no `node` on the path one `Error:` line naming `node` and 24 and exit 1;
    otherwise the floor guard, then `exec node` of the sibling `.ts` with the
    arguments forwarded and standard input untouched. Each shim stays on
    `ci/shell-allowlist.txt` where it is today and the allowlist gains nothing
    except by requirement 33.

37. **Sandbox rule.** A setup writes into the real home directory. Every proof
    (differential, golden, Windows job, an agent's own run) SHALL run with `HOME`
    and `USERPROFILE` redirected to a temporary directory, and the author SHALL
    verify that the real `~/.claude`, `~/.gemini`, `~/.copilot` and `~/.crewrig`
    are unmodified after any run.

38. **Line endings, paths, case (parent requirement 22).** Every file a setup writes
    SHALL have LF line endings, including `tls-env.sh`, rules, settings and hook
    files; paths the setup builds SHALL be built with platform-aware handling and written
    inside a file with `/` (a value copied verbatim, such as the TLS bundle path of
    requirement 19, is written as given); no setup SHALL depend on two paths that differ only by letter
    case; and `HOME` on Windows SHALL resolve through `os.homedir()` when `HOME` is
    unset.

39. **No POSIX tool (parent requirement 23).** The entries SHALL spawn only `claude`,
    `agy`, `gh`, `git`, `npm`, `node`, the Python toolchain for the MemPalace
    install, and the service manager through `scripts/lib/service/*`, by name through
    the platform lookup with arguments as an array and never through a shell. They
    SHALL NOT spawn `fzf`, `jq`, `find`, `sed`, `awk`, `wc`, `diff`, `grep`, `ls`,
    `cp`, `mv`, `rm`, `mktemp`, `curl` or `bash`, and on win32 no stdio command they
    register SHALL name `bash` either, since the CLI that later spawns it has none
    (requirement 28). The two function shims and the
    four shims are the shell, and are the only files exempt.

40. **Ratchet, toolchain and CI.** No file outside the permitted languages SHALL be
    added; every new file SHALL satisfy the checks of spec 0238; the `.golden`
    fixtures SHALL be named as the repository's golden convention requires. The CI
    capabilities that execute a setup script SHALL declare Node.js 24 and the
    production dependency step before their first call, name the TypeScript entries
    and modules in their `paths:`, and a new portable capability SHALL run the
    TypeScript suites of requirements 7 to 10; each is mirrored by hand in
    `.github/workflows/build.yml` and `.gitlab-ci.yml` regenerated. Every existing
    job SHALL stay green.

41. **CLI matrix and parity (parent requirement 19).** `docs/cli-matrix.md` SHALL
    gain the new module names and the three-system parity in every row that names
    the setups (at authoring rows 7, 7b to 7g, 8c, 10, 16, 27 and 36), in the pull
    request that ships the entries, and a Windows parity statement. A parity gap is
    claimed only with evidence that the mechanism does not exist in the target CLI.
    One gap is expected and recorded: on Windows the operating-system CA bundle
    candidates of the TLS step are POSIX paths, so only an explicit `CREWRIG_TLS_CA`
    selects a bundle there (`docs/runbooks/custom-ca-tls-trust.md` already places
    Windows out of scope of spec 0084).

42. **Skills and provenance.** If a pull request of this ticket changes a skill or
    agent source under `artifacts/` (at authoring `user-validate/SKILL.md` names the
    script), its `metadata.provenance.version` SHALL be bumped
    (`docs/version-bump-convention.md`) and the built copies regenerated and staged
    in the same commit (`node scripts/build-components.ts`).

43. **References (parent requirement 9).** In the switch pull request, every
    documentation page, `Taskfile.yml` task, workflow step and skill instruction
    that tells a reader or an agent to run one of the four scripts SHALL name the
    TypeScript entry, as two separate steps (the floor guard, then `node` and the
    entry, never chained with `&&`) with no `fzf` precondition on the task, each page
    stating the Node.js 24 floor. At authoring the files that name them are
    `Taskfile.yml`, `.github/workflows/{build,usage-capture,mempalace-session-check}.yml`,
    `.gitlab-ci.yml` (regenerated by `scripts/build-ci.sh`), `ci/ci-capabilities.yml`,
    `ci/path-ownership-exemptions.txt`, `ci/shell-allowlist.txt`, `README.md`,
    `DEVELOPMENT.md`, `AGENTS.org.md`, `docs/adoption-guide.md`,
    `docs/usage-guide.md`, `docs/layers.md`,
    `docs/runbooks/{chroma-http-server,mempalace-mcp-server,custom-ca-tls-trust}.md`,
    `docs/cli-matrix.md` and `artifacts/library/skills/user-validate/SKILL.md`;
    ADRs and older specs are dated records and stay. The plan classifies each line as
    an instruction (rewritten) or a mention (kept) and lists the result. A new test
    with a committed allowlist `scripts/tests/fixtures/setup/old-invocation-allowlist.txt`
    (each entry carrying a reason; a stale or duplicate entry fails) SHALL fail when
    a tracked file outside it still tells a reader to run `bash
    scripts/setup-<cli>-interactive.sh`. The switch pull request SHALL also fix the
    stale entries that earlier rows left in
    `scripts/tests/fixtures/build-components/old-invocation-allowlist.txt` and the
    shell allowlist.

44. **Listed deviations (parent requirement 14).** The observable contract changes
    only as follows, each deviation tagged in the differential test: (a) a machine
    without `fzf` or `jq` works: the two `command -v` guards and their exits
    disappear; (b) questions are numbered line-mode questions instead of the `fzf`
    menu (no arrow keys, no incremental filter); (c) Esc is no longer a distinct
    input, since line mode cannot detect it (cancel is end of input); (d) the
    catalogue preview is `?N` instead of the `fzf` preview; (e) a run with no terminal
    and no pre-answer exits 2 naming the question, where `fzf` failed for lack of
    `/dev/tty`; (f) the new `--answer <id>=<value>` flag, its echo `[answer] …` and
    the prompt ids; (g) a cancel at an `abort` site of requirement 12 prints `Setup cancelled
    at: <header>` where the shell was silent (the status 130 is unchanged); (h)
    catalogue entries are sorted ordinally where the shell sorted by the glob under
    the user's locale (equal under the `C` locale); (i) in `--link` mode a refused
    symbolic link places a copy and reports it once where `ln -s` failed (spec 0255
    22(b)); (j) JSON files are written atomically and byte-identical to `jq`'s output
    except that a number is written as JavaScript writes it, and an invalid JSON file
    prints a one-line `Error:` naming the file (spec 0255 22(d)-(f)); (k) an absolute
    path in a message is the platform's physical form where it differs from `pwd`'s
    (spec 0255 22(h)); (l) the build runs in-process and the production dependency
    step puts the CA variables into the setup's own environment instead of running
    through `tls-exec.sh` (invisible on output). (m) on Windows the stdio MCP entries (the MemPalace
    entry) name the TypeScript trust wrapper
    `node <home>/.crewrig/tls-exec.ts` where the shell names
    `bash <repo>/scripts/lib/tls-exec.sh`; (n) on Windows the
    Chroma daemon is installed as a scheduled task where the shell stops with
    `unsupported OS` (a failure of the Chroma install exits 1 on every platform, as
    the shell's `set -e` does, so it is wording and not a deviation); (o) the
    MemPalace daemon probe never sends the bearer token to a non-loopback host (spec
    0252), so a run configured with such a host takes return code 1 where the shell
    probed with authentication (return code 1 means that no usable serving daemon
    could be verified, which is the truth here; on the Claude arm that replaces an
    existing HTTP entry with the stdio entry, the outcome the shell avoided only by
    sending the bearer to any host, and the `Converged mempalace to the stdio
    http-wrapper entry` line the Claude arm already prints is the only notice of it);
    (p) on win32 the mode of a written file is not set, and the `windows-setup-entries`
    job of requirement 34 does not assert one; (q) on win32 the pipx guidance and the
    Chroma binary path in messages are the Windows forms (`<venv>\Scripts\chroma.exe`,
    `py -m pip`, `scoop install pipx`) where the shell names `python3`, `brew` and
    `<py dir>/chroma`; (r) the supported-range check of the MemPalace version is
    evaluated by the setup and no longer needs `packaging` in the MemPalace
    environment, so the run that the shell stopped for lack of `packaging` now passes
    when the version is in range, while an empty or unparsable version stays out of
    range. The comparison follows the ordering of `packaging.version.Version` that the
    shell used (`min <= version < max`, `mempalace_version_in_range` in
    `scripts/lib/common.sh`): the release segment numerically, then the pre-release
    (`a`, `b`, `rc`), development (`.dev`), post-release (`.post`) and local
    (`+local`) suffixes as PEP 440 orders them, and the differential test pins the
    vectors `3.6.0rc1` out, `3.6.0.dev0` out, `3.6.0` in, `3.6.0.post1` in,
    `3.6.0+local` in, `3.6.99` in, `3.7.0.dev0` in, `3.7.0rc1` in, `3.7.0` out,
    `3.7.0.post1` out and an unparsable string out; (s) the supervised MemPalace
    daemon runs the TypeScript launcher installed by the service layer (spec 0252
    requirements 11 and 12): the files that the daemon install leaves under
    `~/.crewrig` (`mcp-daemon-launcher.*`, the `service-lib/` directory) and the
    supervisor unit (`mempalace-mcp-server.service` or its launchd plist) differ from
    the shell's, and the line `Installed launcher: ...` names the TypeScript launcher;
    nothing else of a run differs, and the test honours the tag for the cells that
    install the daemon and for no other; (t) on win32 the physical path of the
    usage-capture script is written with forward slashes where the shell, which has no
    Windows form, refuses a backslash; a quote, `$`, a backtick or a newline stay
    refused; (u) a refresh of the rule files deletes only what CrewRig installed and
    backs up what it did not write, as requirement 46 says, where the shell deleted
    every file matching the pattern with no copy; the message that follows the answer
    `refresh` says that the CrewRig files are refreshed, not that the existing files
    were removed; (v) the warnings of requirement 47 on standard error, which the
    differential test drops; (w) a retired `library` agent is not installed, and a copy
    that an earlier setup installed is backed up and removed, as requirement 48 says,
    where the shell installed whatever the compiled tier held and removed nothing.
    Letters (x) onward are reserved for deviations a later differential test discovers
    and an amendment of this spec records.

45. **Pull-request staging and branch prefix.** The PLAN fixes the real split; the
    principle is: oracle hardening (requirement 7, shell untouched) -> dark modules in
    layers (the prompt, files, catalogue, dependency and TLS modules; then MCP,
    MemPalace and organisation MCP; then hooks, usage capture and session recording),
    which also carry the declarations the retargets will read -> retargets of static
    reads that read a declaration (requirement 9, no script migrates) -> the four
    entries, the differential test and the `windows-setup-entries` job, dark behind
    the unchanged shell -> retargets of static reads that read the behaviour of an
    entry (requirement 9) -> the switch (shims
    of requirements 33 and 36, references, CI, CLI matrix, allowlists) -> the one-file
    status flip of this spec. The PLAN may split a stage into several pull requests
    and may land a retarget in the same pull request as the dark module whose
    declaration it reads, but never before it. Every pull
    request but the last targets `release/1231-ts-migration` and uses the branch
    prefix `test/1335-<slug>`, because the spec linter binds a `feat/` prefix to a
    `status: implemented` spec; the last uses `feat/1335-<slug>`.

46. **Protection of text CrewRig did not write.** On the four CLIs, in a checkout and
    in a two-root run:
    - (a) The answer `refresh` SHALL delete only files and links that CrewRig
      installed: those at a name the CLI's setup installs, and those a former setup
      recorded in the rules directory. A directory at such a name SHALL be left alone.
      Every other file or link matching the rules pattern SHALL stay in place, and the
      output SHALL name it.
    - (b) Each setup SHALL record a digest of every rule file it places and of the
      `~/.gemini/config/AGENTS.md` it generates. A file that no longer has its recorded
      digest, or has none, SHALL be backed up before it is deleted or overwritten. An
      absent, unreadable or invalid record SHALL lead to a backup, never to a deletion
      without one.
    - (c) A personal file (`config/SOUL.md`, `config/PROFILE.md`) is not under version
      control, so its installed copy may be the last one: an installed regular file
      SHALL be backed up unless it is identical to its present source, whatever its
      digest.
    - (d) An organization policy that a setup placed in the rules directory SHALL count
      as installed by CrewRig. A refresh from a checkout SHALL delete it, so that a
      withdrawn policy stops loading; in a two-root run the install record (spec 0315
      R25) SHALL drive its removal. This SHALL hold for a policy that only the install
      record names, whose digest there counts as the recorded one. An edited policy SHALL
      be backed up before a refresh deletes it and before a setup overwrites it.
    - (e) The same backup SHALL precede the rewrite of `~/.gemini/config/AGENTS.md`,
      whatever the answer to `rules-action` (spec 0061 R10), and the removal of a legacy
      `~/.gemini/GEMINI.md`. Replacing a file with identical content needs none.
    - (f) A backup SHALL lie in `~/.crewrig/backups/<cli>/<YYYYMMDD-HHMMSS>[.NN]/`,
      outside every directory a CLI loads, in a directory private to the user that no
      other run shares, two runs in the same second included. It SHALL keep the file
      name, the content and the mode of a file, and copy a link as a link with its text
      unchanged, never following it. The output SHALL name each file backed up and its
      copy. Setup SHALL NOT prune backups.
    - (g) When a backup fails, the setup SHALL exit 1 naming the file, and SHALL have
      deleted or overwritten none of the files that backup was protecting.
    - (h) No question and no answer id SHALL be added.

    Accepted limit: an unedited copy of any other source is replaced without a backup,
    because its source is versioned. The last copy of a team, expertise or level file
    that was never committed, or of an uncommitted change to `ORGANIZATION.md` or
    `TOOLS.md`, is therefore lost when its clone no longer exists.

47. **Warning about shipped content that is not the adopter's own.** On the four CLIs,
    in a checkout and in a two-root run:
    - (a) At the end of its summary, a setup SHALL read the organization, tools and
      team files installed in the CLI's rules directory, whatever the answer to
      `rules-action`, and SHALL print one warning on standard error for each one that
      (b) or (c) detects. The warning SHALL name the installed file, the source to
      edit under the root the run reads it from, and the next action: run the setup
      again and answer `refresh`.
    - (b) The organization file or the tools file is detected when one of its whole
      lines equals a placeholder line that CrewRig ships or has shipped for that file,
      in the file itself or in the template that `init` copies. A partly edited file that still
      holds such a line is detected, and the warning quotes the line. A placeholder
      that the adopter mentions within a line of their own is not detected.
    - (c) The team file is detected when its whole content is that of a sample team
      that CrewRig ships or has shipped, and the warning names the sample. A file that
      differs from every sample is not detected.
    - (d) A CRLF line ending SHALL read as LF in (b) and (c). An absent or unreadable
      file yields no warning.
    - (e) The warning SHALL NOT change the files deployed, the exit status or the
      questions, and no marker SHALL be added to a deployed file to support it.
    - (f) A placeholder line or a sample team added to or changed in the shipped files
      SHALL fail a test of the framework repository until the detection covers it.

48. **Retired `library` agents.** The framework keeps a list of the `library` agents it no
    longer ships (today `harness-curator`). On the four CLIs, in a checkout and in a
    two-root run:
    - (a) A retired agent found in the compiled `library` tier, as in a `dist/library`
      built before the retirement, SHALL NOT be installed. The `community` and `org` tiers
      are not filtered.
    - (b) After the tiers are installed, the setup SHALL look in the CLI's agents
      directory for `<name>.md` and, except on Copilot CLI, which never had it, for the
      older layout `<name>/`. A copy is CrewRig's when it is a regular file that carries
      CrewRig provenance, in the frontmatter or, on Gemini CLI, in the
      `crewrig-provenance` comment that follows it, or a directory that holds only such an
      `AGENT.md`. Each such copy, edited or not, SHALL be backed up as requirement 46 (f)
      says and then removed. Every backup SHALL precede the first removal.
    - (c) The output SHALL name each copy removed, say that the skill of the same name
      stays, and say that an edited copy has to be restored under another name, because the
      next setup would move it again.
    - (d) Anything else at those paths (no provenance, a link, a directory with another
      entry) SHALL stay, and the output SHALL name it.
    - (e) An agent of that name that the `community` or `org` tier holds compiled, or that
      the install record lists, SHALL stay, with no line. A directory reached through a
      link is skipped as every placement is.
    - (f) When a backup fails, the setup SHALL exit 1 naming the file and SHALL have
      removed nothing.
    - (g) No question and no answer id SHALL be added, and a home with no such copy gets no
      line.

    This differs from spec 0313 requirement 10, which gives setup no deletion step for the
    web components: their names were generic and no backup existed then.

### Decision record

**Decision D1: `~/.crewrig/tls-env.sh` keeps the shell format; the writer is added
next to the reader (two independent `architect` passes agreed).**

Adopted: requirements 18 and 19. The format is read by several TypeScript readers
(`mempalace-transcript/run.ts`, `service/chroma-launch.ts`, the trust wrapper
`service/launcher/trust-wrapper.ts` and `history-import/prune-env.ts`) and by the shell `tls-exec.sh`, which sources it. The header
of `tls-env.ts` already says F1 either keeps the format or changes the reader in the
same pull request; F1 keeps it.

Rejected alternatives:

- *JSON or dotenv with a migration.* It breaks every reader, makes `tls-exec.sh` need
  a parser (a `jq` or `node` dependency in a thin wrapper that stays until J4), the
  service bundle installed at `~/.crewrig/service-lib/tls-env.ts` would parse a new
  file as malformed and silently start the daemon without the CA until the service
  is reinstalled, and the oracle `test-tls-delegation.sh` pins the shell format.
- *Writing both formats.* Two sources of truth.
- *A Node-based `tls-exec` replacing the shell wrapper now.* That is row J4's scope
  and would break the oracle.

**Decision D2: the prompt layer is one stdlib `readline` prompter, answered by
`--answer` (two independent passes agreed on the architecture; the details are the
author's).**

Adopted: requirements 11 to 17. Rejected alternatives:

- *Spawning `fzf` when present.* It is absent on Windows, is not a prerequisite of
  parent requirement 5, and needs `/dev/tty`.
- *A raw-mode arrow-key selector.* It cannot be exercised on `windows-latest` and is
  a large state machine.
- *Defaulting when there is no terminal.* `Apply these changes?` lists `yes` first,
  so end of input would auto-confirm.
- *Environment variables `CREWRIG_ANSWER_<KEY>` for pre-answers.* A second
  mechanism, invisible in shell history.
- *A `--yes` take-the-defaults flag.* An installer that silently mutates `~/.claude`
  in CI is the wrong default.
- *An answers file.* A new schema to document and validate.
- *Normalising every cancel to a decline (including Antigravity).* An unrequested
  behaviour change; aborting before anything else mutates is the conservative
  outcome, so the shell's asymmetry (requirement 15) is kept.

**Decision D3: the two shell libraries become forwarding function shims, not
deletions.**

Adopted: requirement 33. Rejected alternative: delete both and retire their Bash
suites in the same pull request under the sourced-library exception of parent
requirement 13. That exception requires every asserted behaviour to be covered by an
unchanged black-box test of a consumer, and no black-box test of the setups exists
today; the unchanged suites stay the oracle until J1b.

<!-- markdownlint-enable MD029 -->

## Scenarios

**Scenario:** Windows user installs from PowerShell with no POSIX shell

Given Windows with Node.js 24, npm, Git and the `claude` CLI, and no `bash`, `fzf`
or `jq` on the path, and `config/SOUL.md` and `config/PROFILE.md` present
When `node scripts/setup-claude-interactive.ts --answer rules-action=refresh` runs
from PowerShell with the remaining `--answer` flags the plan lists
Then the production dependencies are installed with `npm ci --omit=dev
--workspaces=false`, the rules, skills and MCP registrations are written under the
user's profile directory, no written file holds a carriage return, and the exit
status is 0.

**Scenario:** Re-running setup rewrites the installed hook commands

Given an installed usage-capture hook command in the old form and the user declines
every opt-in
When any setup runs again
Then the installed command lines of the guard, transcript, usage-capture hooks (and
the Antigravity statusline) are rewritten to the direct `node "<path>/<script>.ts"`
form, and nothing else about the opt-ins changes.

**Scenario:** A run with no terminal and no answer fails closed

Given standard input is closed and no `--answer` flag is given
When `node scripts/setup-gemini-interactive.ts` reaches its first question
Then it exits with status 2, names the question's id and suggests `--answer`, and
runs no step after that question (the steps that precede it ran, as in the shell).

**Scenario:** `--answer` drives a full run

Given an `--answer <id>=<value>` flag for every question the run asks and a closed
standard input
When the entry runs
Then it prints `[answer] <id>=<value>` for each, asks nothing, and installs exactly
what the same answers selected through the shell's menu installed.

**Scenario:** Cancelling a question behaves per site

Given an interactive terminal and end of input at the transcript question of the
Claude setup, and then at the transcript question of the Antigravity setup
When each setup reaches that question
Then the Claude setup treats it as a decline and continues, and the Antigravity
setup prints `Setup cancelled at: <header>` on standard error and exits 130.

**Scenario:** `--link` falls back to a copy

Given `--link`, the key `y` on standard input and a platform that refuses the
symbolic link
When a setup places its rules
Then each destination is a copy, `Copied:` lines are printed, one notice on standard
error names every destination that became a copy, and the exit status is 0.

**Scenario:** A TLS opt-in writes a file both readers accept

Given a detected CA bundle and `TLS_DELEGATION=on`
When a setup runs
Then `~/.crewrig/tls-env.sh` holds the six `export` lines and `UV_SYSTEM_CERTS=true`
with LF line ends, the TypeScript reader returns the bundle path, sourcing the file
in a POSIX shell yields the same path, and the dependency step runs with the bundle
in its environment.

**Scenario:** A missing dependency gives a diagnostic

Given a `package-lock.json` whose hash differs from the recorded one and an
unreachable registry
When a setup runs
Then the npm diagnostic is printed, the exit status is non-zero, and no later step
ran.

**Scenario:** Unknown arguments are ignored as before

Given the argument `--frobnicate` and no `--link`
When a setup runs
Then it runs in copy mode exactly as it does without the argument.

**Scenario:** The Bash oracles pass through the shims

Given the shims and the two function shims installed
When the existing setup suites run on Linux and macOS
Then every assertion passes unchanged.

**Scenario:** A Windows stdio MCP entry names the TypeScript trust wrapper

Given Windows with no `bash` on the path, a Claude, Copilot or Antigravity setup that
registers the MemPalace stdio entry, and no
`~/.crewrig/tls-exec.ts` yet
When the setup runs
Then `~/.crewrig/tls-exec.ts` is installed before the first entry is written, each
stdio entry's command is `node` with `<home>/.crewrig/tls-exec.ts` as its first
argument followed by the wrapped command, no entry names `bash`, and the same run on Linux or macOS writes the
entries with `bash` and `scripts/lib/tls-exec.sh` exactly as the shell does.

**Scenario:** A rerun removes the Sequential Thinking entry an earlier setup wrote, and the retired id is ignored

Given a CLI configuration holding a `sequentialthinking` entry in the shell-wrapper or
Node-wrapper shape of spec 0089 R12, and the flag `--answer install-seqthink=yes`
When the setup of that CLI runs
Then the entry is removed after a backup, one line names the backup, no question about
the server is asked, and one warning on standard error names `install-seqthink` as an
id whose question was not asked.

**Scenario:** A failed Chroma daemon install stops the setup

Given a MemPalace installation that is in range and a Chroma daemon install that
returns failure after printing its `ERROR:` lines
When any of the four setups reaches the Chroma step
Then the exit status is 1, the `ERROR:` lines the install printed are the last output
of the run, no MemPalace registration is written and no later step runs.

**Scenario:** On Windows the Chroma daemon is a scheduled task

Given Windows and a MemPalace installation that is in range
When a setup reaches the Chroma step
Then the Chroma daemon is registered as a scheduled task through
`scripts/lib/service/*`, no `ERROR: unsupported OS` line is printed, and a failure of
that registration is rolled back by `installDaemon` and ends the run as the scenario
above does.

**Scenario:** The probe never sends the bearer to a non-loopback host

Given `MEMPALACE_MCP_HOST=0.0.0.0` and a local daemon
When the daemon contract of requirement 26 probes the endpoint
Then no request carries the `Authorization` header, the result is return code 1, and the
arm of requirement 26 for return code 1 runs for that CLI.

**Scenario:** The key `y` leaves the answers piped behind it unread

Given `--link` and standard input `y\nkeep\n` piped to a setup that asks `rules-action`
When the `link-confirm` question is asked
Then the key is `y`, the warning and the prompt `Continue with symlink mode? [y/N]` (followed by one space)
are the setup scripts' own, and the later `rules-action` question receives `keep` from
the line queue without a second read of the pipe.

**Scenario:** A Gemini, Copilot or Antigravity daemon failure writes nothing further

Given the stdio MemPalace entry already written and `ensure_mempalace_http` returning 1
or 2
When the Gemini, Copilot or Antigravity setup handles the result
Then the three-line `WARNING: mempalace stays on the stdio arrangement` (return code 1)
or the four-line `LOCKOUT WARNING` (return code 2) is printed, the entry is neither
removed nor rewritten, and only the Claude setup removes and re-registers it.

**Scenario:** The version range is judged without `packaging`

Given a MemPalace environment that holds no `packaging` module and an installed
version inside the supported range
When a setup checks the version
Then the check passes, and an empty or unparsable version prints the same two `ERROR`
lines as an out-of-range one and exits 1.

**Scenario:** A Copilot `--link` run asks nothing and places symlinks

Given the GitHub Copilot setup, the argument `--link`, one `--answer` for every
question of the inventory whose condition holds, and standard input closed
When the setup runs
Then it prints neither the `WARNING: You are using symlink mode` text nor the prompt
`Continue with symlink mode? [y/N]`, asks no `link-confirm` question, does not exit 1
with `Aborted. Run without --link for secure copy mode.`, places every rules file
and the system-context store as a symbolic link through the link-or-copy module
(`Linked:` lines for the files and a `Linked dir:` line for the system-context store,
`Install mode: link` in the summary), and exits 0; the same run
of the Claude, Gemini or Antigravity setup, given no `--answer link-confirm=...`, prints
that warning and asks the one-key question.

**Scenario:** A `link-confirm` pre-answer given to the Copilot setup is ignored

Given the GitHub Copilot setup and the arguments `--link --answer link-confirm=yes`
When the setup runs
Then the id is known and the value is one of its options, so there is no usage error,
no `[answer] link-confirm=yes` line is echoed because no question is asked, the run
places symbolic links as in the scenario above, and one warning on standard error names
`link-confirm` after the run (requirement 13).

**Scenario:** A `profile-method` pre-answer given to the Copilot setup is ignored

Given the GitHub Copilot setup, a `~/.copilot/instructions/30-profile.instructions.md`
that differs from `config/PROFILE.md`, and the arguments `--answer rules-action=refresh
--answer profile-method=overwrite`
When the setup runs
Then there is no usage error, the line `Local profile differs from repository version.`
is not printed, the destination holds the content of `config/PROFILE.md`, no
`30-profile.instructions.md.ori` exists, and one warning on standard error names
`profile-method` after the run.

**Scenario:** The profile question is reachable only when the destination survives the rules-action step

Given the Claude setup (and, for the same run on each, the Gemini and Antigravity
setups with their own destination) and a differing regular file at the profile
destination, so that the rules-action question is asked
When the answer to `rules-action` is `keep`
Then the profile step is skipped, no `profile-method` question is asked and the file
is untouched; and when the answer is `refresh` the file is backed up (requirement 46),
then deleted with the other CrewRig rules, the profile is placed as a new file, and no `profile-method` question is asked
either.

**Scenario:** A refresh leaves the user's own rule file in place

Given any of the four setups, already run once, and a file of the user's own that
matches the rules pattern under a name CrewRig does not install
When the setup runs again with the answer `refresh`
Then that file is unchanged and still in the rules directory, the output names it as left
in place, the CrewRig rule files are installed again, and no backup is made.

**Scenario:** A refresh backs up an edited CrewRig rule file

Given any of the four setups, already run once, and an installed rule file edited since
When the setup runs again with the answer `refresh`
Then the edited text is in a new directory under `~/.crewrig/backups/<cli>/`, the output
names the file and its copy, and the rules directory holds the CrewRig version.

**Scenario:** A personal file whose source changed or is gone is backed up

Given an installed `config/PROFILE.md` copy that nobody edited, and a run whose source
differs or, in a two-root run, is absent
When the answer to `rules-action` is `refresh`
Then the installed copy is backed up before it is deleted.

**Scenario:** A withdrawn organization policy stops loading

Given the Claude setup, a policy placed in `~/.claude/rules` by a two-root run, and a
later run from a checkout with the answer `refresh`
When the rule files are refreshed
Then the policy is deleted, and it is backed up first when it was edited.

**Scenario:** A failed backup deletes nothing

Given an edited CrewRig rule file and a `~/.crewrig/backups` where no directory can be
created
When the answer to `rules-action` is `refresh`
Then the setup exits 1 naming the file, and every rule file is still in place, unchanged.

**Scenario:** A retired library agent leaves the home with a backup

Given a home where an earlier setup installed `harness-curator.md`, which the user edited,
and a `dist/library` built before that agent was retired
When the setup of that CLI runs
Then the edited file is copied to `~/.crewrig/backups/<cli>/`, it is removed from the agents
directory and not installed again, and the output names the copy; a second run prints
nothing about it.

**Scenario:** A file of the user under a retired name stays

Given a file without CrewRig provenance at the path of a retired agent
When the setup runs
Then the file is unchanged and the output names it.

**Scenario:** A directory at the profile destination reaches the profile question

Given the Claude setup, a directory at `~/.claude/rules/30-profile.md` (no regular
file or symbolic link matching the rules pattern is in the rules directory, so the
rules-action question is not asked: `*.md` in `~/.claude/rules` for Claude,
`[0-9][0-9]_*.md` in `~/.gemini` and in the Antigravity home for the other two), and the argument `--answer profile-method=keep-local`
When the setup reaches the profile step
Then the line `Local profile differs from repository version.` is printed, the line
`[answer] profile-method=keep-local` is echoed, `Keeping local profile.` is printed
and the directory is left untouched; the Gemini and Antigravity setups behave the same
at `~/.gemini/30_USER_PROFILE.md` and `<agy home>/30_USER_PROFILE.md`.

**Scenario:** A dependency step hit prints the one line the shell prints

Given a repository whose `package-lock.json` SHA-256 equals the one recorded in
`.crewrig-state/production-deps.sha256`, and a `node_modules` directory
When any of the four setups reaches the dependency step
Then `npm` is not run and the single line
`Production dependencies: skipped — package-lock.json unchanged since the last successful install (sha256 <12 hex characters>). Delete .crewrig-state/production-deps.sha256 to force a re-install.`
is printed on standard output exactly as `install_production_dependencies` of
`scripts/lib/common.sh` prints it, and the run continues.

**Scenario:** The supervised MemPalace daemon runs the TypeScript launcher

Given a Linux or macOS machine on which the first accept probe of requirement 26 finds
no accepting MemPalace HTTP daemon, so that the setup of any CLI installs it
When the daemon is installed
Then the supervisor unit points at the TypeScript launcher that the service layer
installs (spec 0252 requirements 11 and 12), `~/.crewrig/service-lib/` and
`~/.crewrig/mcp-daemon-launcher.ts` are those of that launcher, the file
`~/.crewrig/mcp-daemon-launcher.sh` is the endpoint record that the service layer
writes at the legacy path and no longer the shell launcher, the line `Installed
launcher: <home>/.crewrig/mcp-daemon-launcher.ts` is printed, and the daemon, once
started, answers the authenticated accept probe of requirement 26; the shell setup
installed its own launcher `mcp-daemon-launcher.sh` and its unit instead, and the
daemon that either leaves behind serves the same endpoint with the same token.

**Scenario:** A Windows checkout is wired into the usage-capture command

Given the Windows setup of any CLI that keeps usage capture in a hooks file, a
repository whose physical path holds backslashes (`C:\work\crewrig`) and no quote,
`$`, backtick or newline, and the answer `yes` to the usage-capture question
When the capture script path is resolved
Then the path is written with forward slashes, as `scripts/lib/hook-command.ts` writes
every other hook command line on Windows, the capture hook is wired, and no
`the checkout path ... contains a character` error is printed; a path that holds a
quote, `$`, a backtick or a newline is refused on every platform with that error.

**Scenario:** An unfilled organization file is installed with a warning

Given a checkout whose `config/ORGANIZATION.md` is the shipped one, or an organization
directory whose `config/ORGANIZATION.md` and `config/TOOLS.md` are the templates that
`init` copied
When any of the four setups runs to its summary
Then the files are installed, standard error holds one warning per unfilled file that
quotes a placeholder line and names the file to fill in, and the exit status is 0.

**Scenario:** A sample team is installed with a warning

Given the shipped `config/teams/ATLAS.md`
When a setup runs and `ATLAS` is picked
Then the file is installed and standard error holds a warning that names the sample
`ATLAS` and the `config/teams` directory.

**Scenario:** The adopter's own files yield no warning

Given an organization file and a tools file with every placeholder line replaced, one of
which mentions `[Organization Name]` within a sentence, and a picked team that the
adopter wrote or that is an edited sample
When a setup runs
Then standard error holds none of the warnings of requirement 47.

**Scenario:** A placeholder already in the home is reported when the rules are kept

Given a home whose installed organization file still holds a shipped placeholder line
When a setup runs with `rules-action` answered `keep`
Then the installed file is unchanged and the warning is printed.

## Out of scope

- Retiring `scripts/lib/common.sh`, `scripts/lib/gemini-settings.sh` and
  `scripts/lib/tls-exec.sh` (row J4).
- Migrating any Bash test (row J1b, #1341); the black-box harness of requirement 7 is
  added beside them.
- Packaging and release scripts (row G2, #1336) and the scripts bundled with skills
  (row H, #1337).
- Converging the prompt module with that of spec 0253 (row J).
- A default operating-system CA bundle on Windows.
- A latency budget for the setup entries (requirement 35).
- Any change to the install flows, the supported CLIs, the catalogue content or the
  overlay tier set.

## Open questions

- How the return codes 0, 1 and 2 of `ensure_mempalace_http` (not ported; neither
  is `mcp-daemon-launcher.sh`) map onto `scripts/lib/service/*` (requirement 26).
- The side-channel protocol by which the function shims return `SR_TRANSCRIPT_WIRED`
  and `SR_ALL_HOOKS_DISABLED` to the sourcing shell (requirement 33): a file, a
  tagged line on standard output or a set of `eval` lines.
- Whether the atomic write of `tls-env.sh` and of the settings files needs a short
  retry on a Windows `EPERM` rename (unverified; to be measured on `windows-latest`).
- The condition of each row of the question inventory (requirement 12), to be verified
  against the shell and the golden matrix; the ids themselves are fixed.
- How each static-read suite of requirement 9 is retargeted (a node helper that
  evaluates a TypeScript declaration, as spec 0255 did, or a behavioural check), and
  the complete list of suites that read a setup script's text.
- Whether the sandbox harness for the shell side of requirement 7 must run under
  bash 3.2 (macOS) as well as bash 5 (Linux), given that `printf %q` and the locale
  differ between them.
- Whether `claude mcp list` output, which the shell parses with `grep -qE "^name:"`,
  is stable across the Claude Code releases the stub must model.
