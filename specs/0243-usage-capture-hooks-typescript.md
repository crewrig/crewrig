---
id: "0243"
slug: usage-capture-hooks-typescript
status: implemented
complexity: standard
interaction-mode: MINIMAL
related-issue: 1326
version: 3.4.1
---

# Usage-capture hook and Antigravity statusline in TypeScript

*Sub-spec C1 of the `large`-tier ticket #1231, row C1 of the architect
decomposition
(<https://github.com/crewrig/crewrig/issues/1231#issuecomment-5857477069>).
Parent spec: `specs/0215-shell-to-typescript-migration.md` (requirement 24),
under the release-branch regime of `specs/0215-shell-to-typescript-migration.md`
(requirements 27–38): this spec-PR and its implementation PR target
`release/1231-ts-migration`, and "shipped" means merged there, not reached
`main` (that branch merged into `main` on 2026-10-18, #1718). Discharges parent requirements 9, 14, 15, 17 and 19 for the two scripts
below, and builds the installed-command rewrite that the other hook rows reuse.
Depends on sub-spec A2, `specs/0240-runtime-foundations-shared-ts-modules.md` (the shared `scripts/lib/paths.ts`, `tmp-file.ts`,
`require-dependency.ts`, the `windows-latest` job template and
`scripts/check-timing-budget.ts`), and on sub-spec B,
`specs/0237-windows-hook-cli-matrix.md` (rows 37–37d of `docs/cli-matrix.md`,
the measured Windows command-line matrix). It inherits the behavioural
contracts of `specs/0206-capture-adapters.md`,
`specs/0211-usage-capture-opt-in.md` and
`specs/0241-antigravity-statusline-shim-prior-command.md` and preserves them
except for the deviations listed in requirement 27.*

## Intent

A user on Windows, macOS or Linux who has enabled usage capture keeps getting
exactly the records they got before, and the two things that produce them — the
capture hook that Claude Code, Gemini CLI and Copilot CLI fire at the end of a
turn or a session, and the status-line command that Antigravity CLI runs to
draw its status bar — no longer need a POSIX shell. Each of the four CLIs runs
a command line written in the form its own interpreter on Windows can parse. A
hook firing that has nothing new to capture costs a stated, small amount of
time, and a status line that had a prior command keeps showing that command's
output and never shows the raw payload. A machine that already has capture
installed is brought to the new form the next time the user runs setup, without
duplicating or disturbing any other hook the user or the framework registered,
and the mechanism that does so is the one the other hook migrations reuse.

## Requirements

1. **Two TypeScript entry points.** `hooks/usage-capture.ts` and
   `hooks/antigravity-statusline-shim.ts` SHALL replace the behaviour of
   `hooks/usage-capture.sh` and `hooks/antigravity-statusline-shim.sh`, each
   runnable as a direct `node` command line with no dispatcher and no
   intermediate CrewRig entry point (parent requirements 1 and 15), each at the
   path of its shell predecessor with `.sh` changed to `.ts` (parent
   requirement 9, spec 0240 requirement 11), and each written to the
   TypeScript conventions of parent requirement 2 (erasable syntax, strict
   typing, every value entering from standard input, the environment or a
   file typed `unknown` and narrowed before use, no file over the 300-line
   warning threshold).

2. **Forwarding shims.** `hooks/usage-capture.sh` and
   `hooks/antigravity-statusline-shim.sh` SHALL remain, each reduced to a
   forwarding shim that only invokes its TypeScript counterpart with the
   arguments and standard input it received, so an installation whose command
   line still names the `.sh` path keeps capturing until setup rewrites it.
   Each shim SHALL stay on the ratchet allowlist without adding an entry
   (parent requirement 10) and SHALL preserve the exit-zero contract of
   requirement 5: it exits zero and writes nothing to standard error on every
   failure, including a `node` executable that is missing from the search path.

3. **No intermediate hop.** On the default path, the capture derivation SHALL
   run inside the hook's own process, and `scripts/lib/usage-capture/cli.js`
   SHALL NOT be a process the hook spawns. The tracked JavaScript set SHALL NOT
   grow (parent requirements 11 and 16): `cli.js` SHALL either be retired or
   converted to TypeScript by this ticket's implementation PR, and the choice
   is the plan's. Its `--cli`, `--event`, `--payload-file` argument contract
   survives only as the test-only override contract of requirement 9.

4. **Arguments and payload.** `hooks/usage-capture.ts` SHALL take the CLI
   identifier (`claude-code`, `gemini-cli` or `copilot-cli`) and the firing
   event name as its first two positional arguments and the CLI's payload on
   standard input, and SHALL forward the event name to the capture step
   verbatim. It SHALL read the whole payload before it makes any decision, so
   the guard of requirement 6 can never consume bytes the capture step needs.

5. **Exit-zero and silence (spec 0206 requirement 15).** Whatever fails —
   an unreadable or malformed payload, a missing or unwritable usage root, a
   capture step that throws, a test override that does not exist — the hook
   SHALL exit with status zero and SHALL write zero bytes to standard output and
   standard error, including every warning Node.js itself would print while
   loading the entry file and the modules the entry loads lazily, on every
   Node.js 24 release, with no Node.js flag and no environment variable on the
   command line (requirement 16 fixes that form). A capture failure SHALL still
   reach the storage boundary as an `uncaptured` record (spec 0206 requirement
   16), never as output. The sole exception is requirement 12. The mechanism
   SHALL be the following, chosen because it was reproduced on Node.js 24.0.0,
   24.2.0, 24.3.0 and 24.13.1 under the repository's root `package.json`, which
   has no `"type"` field, and because it changes no tracked file: (a) each entry
   file carries no module syntax — no top-level `import` or `export` — so that
   under the typeless root Node.js loads it as CommonJS and prints no
   `MODULE_TYPELESS_PACKAGE_JSON` warning for it, reaching `node:` built-ins
   with `process.getBuiltinModule("node:<name>")` (cast, so the typed lint
   rules hold) and everything else, the CommonJS helper
   `scripts/lib/usage-capture/cursor.js` included, with a dynamic `import()`,
   never with `require()`, and declaring nothing at global scope; the entry
   file relies on no CommonJS-only binding (`require`, `module`, `exports`,
   `__filename`, `__dirname`), so that it also runs where its nearest
   `package.json` makes Node.js load it as an ECMAScript module (requirements
   40 and 41); (b)
   its first statement removes the process's `warning` listeners, which
   silences the deferred warnings of the entry itself (Node.js 24.0.0 prints a
   type-stripping `ExperimentalWarning` for it) and of every ECMAScript module
   the entry then loads lazily, such as the shared modules of spec 0240 under
   `scripts/lib/`, which the typeless root scope would otherwise warn about;
   (c) the listeners are removed before the first lazy `import()`. Blast radius:
   none on the tracked CommonJS files under `scripts/lib/usage-capture/` and
   `scripts/lib/`, whose module type is untouched; the cost is a form rule on the
   entry files only (and, by reuse, on the entry of every later hook row). The
   alternatives were rejected: `"type": "module"` in the root `package.json`
   would re-scope every tracked `.js` file; the same field in `scripts/lib/`
   would re-scope the CommonJS files there; the same field in `hooks/` leaves
   Node.js 24.0.0's `ExperimentalWarning` printed and adds a tracked file that
   re-scopes every future hook entry; an `.mts` entry changes the parent's
   `.ts` path and does not silence lazily loaded `.ts` modules; the
   `--disable-warning` flag the repository's CI uses is a command-line change
   parent requirement 15 rules out. The rejected alternative of `"type":
   "module"` in the repository's root `package.json`, or in `scripts/lib/` or
   `hooks/`, still holds: the archive root of spec 0315 is a different tree,
   and the scope files of requirement 41 declare `"commonjs"`, which
   re-scopes nothing. The sentence "it changes no tracked file" justifies the
   entry-file mechanism of this requirement only. The plan SHALL verify that
   the entry form passes the toolchain gates of spec 0238.

6. **Cheap guard before any work.** The entry module SHALL decide, using the
   Node.js standard library alone and without loading the capture module graph,
   whether there is anything to capture, and SHALL load that graph through a
   lazy `import()` only when the guard finds work (parent requirement 15). The
   guard SHALL exit zero without capture work if and only if all of the
   following hold: a source path was obtained — for `copilot-cli` the fixed
   path `<home>/.copilot/session-store.db`, for the other two the decoded value
   of the payload's top-level `transcript_path` string, or, when that value is
   falsy, of `transcriptPath` — the selection
   `scripts/lib/usage-capture/index.js` makes, so both keys present and
   different key the stamp on the value capture uses — taken from the payload
   parsed as JSON and never from its raw text, so that a
   Windows path written `C:\\Users\\x\\t.jsonl` in the payload is the string
   `C:\Users\x\t.jsonl` before any other decision; that path is absolute on the
   running platform; it names an existing file; a stamp file for it exists at
   `<usage root>/state/<cli>/<key>.stamp`; and the source is not newer than the
   stamp. `<key>` SHALL equal the `sourceKey()` of
   `scripts/lib/usage-capture/cursor.js` — the lowercase SHA-256 hex digest of the
   decoded source path, the very string the capture step wrote the stamp for —
   through one definition or through a test that proves the two equal on a shared
   corpus that includes escaped and Windows-style paths. A payload that does not
   parse as a JSON object, or whose key is absent, not a string or empty, SHALL
   fall through to capture, as SHALL any other condition in doubt: a wrong guess
   costs one capture run, never a lost record.

7. **Slow path.** When the guard finds work, the hook SHALL derive and store
   the records exactly as the shell wrapper's Node.js step did, through the
   spec 0207 storage boundary and the spec 0206 adapters, unchanged in what
   they write.

8. **Usage root and home.** The hook SHALL resolve the usage root as the value
   of `CREWRIG_USAGE_ROOT` when set, otherwise `.crewrig/usage` under the user's
   home directory as the platform defines it (not the `HOME` variable alone,
   which Windows does not set), through the same definition the JavaScript
   modules of the usage subsystem use, and SHALL derive the Copilot CLI store
   path from the same home directory.

9. **Test-only override.** When `CREWRIG_USAGE_CAPTURE_TEST` and
   `CREWRIG_USAGE_CAPTURE_CLI` are both non-empty, the slow path SHALL run the
   script named by `CREWRIG_USAGE_CAPTURE_CLI` as a separate Node.js process
   with `--cli <cli> --event <event> --payload-file <file>`, the payload staged
   in an owner-only temporary file (spec 0240 requirement 10) that is removed
   when the process returns. The override SHALL be ignored when
   `CREWRIG_USAGE_CAPTURE_TEST` is empty, so a wrong production value can never
   silently disable live capture.

10. **No staged payload on the default path.** The default path SHALL NOT write
    the payload, or any file holding it, to disk outside the usage root's own
    record files; this deviates from the shell wrapper's transient payload file
    and retires the hazard `docs/usage-capture.md` records for it.

11. **No third-party dependency.** Neither entry point SHALL import a
    third-party package (parent requirement 6, spec 0240 requirement 16); the
    usage subsystem's modules rely on the Node.js standard library alone today
    and SHALL keep doing so in this ticket.

12. **Missing-dependency diagnostic.** Should a package a later change adds
    become unresolvable when a hook fires, and the failure reach the entry
    module as the `MissingDependencyError` of spec 0240 requirement 7, the hook
    SHALL write that diagnostic — naming the package and telling the user to
    re-run setup — to standard error, SHALL exit with status 1 and never
    status 2, which some of the four CLIs give a blocking meaning, and SHALL
    show no unhandled module-resolution error. This is how parent requirement 6
    is discharged for a hook, and the only case in which requirement 5's
    exit-zero contract yields. The per-CLI check that status 1 does not block
    the turn is discharged: ticket #1398 measured it on every wired event on
    2026-10-01
    (<https://github.com/crewrig/crewrig/issues/1398#issuecomment-5935751970>).
    Writing to standard error does not by itself make the diagnostic reach the
    user. Requirement 37 records where it does and accepts the gap while
    requirement 11 holds, and requirement 38 binds the change that makes this
    path reachable.

13. **Prior command and payload.** `hooks/antigravity-statusline-shim.ts` SHALL
    read its whole standard input and then read
    `<usage root>/state/antigravity-statusline.json`. When that file parses as a
    JSON object whose `priorStatusLineCommand` is a non-empty string, the shim
    SHALL run that command through the default command interpreter of the
    running platform — the one Antigravity CLI would have used for a status
    line command — with the payload on its standard input, and SHALL copy the
    command's standard output to its own standard output byte for byte and let
    the command's standard error through unchanged. When the file is absent,
    unparsable, not an object, or holds an empty, missing or non-string value,
    the shim SHALL write nothing to standard output — never the raw payload
    (issue #1363, spec 0241 requirement 1).

14. **Prior command failure and capture.** A prior command that exits non-zero,
    cannot be started, or closes its standard input early SHALL NOT change the
    shim's exit status, its standard output or whether capture runs. In every
    configuration the shim SHALL then run the capture step for the `antigravity`
    CLI and the `statusline` event, in the shim's own process, adding to its own
    output the silence of requirement 5 (the prior command's standard error
    excepted), and SHALL exit with status zero (spec 0241 requirements 3 to 5).
    The shim SHALL name no interpreter of its own: it hands the prior command
    to the platform's default command interpreter, which on macOS and Linux is
    `sh`, and on Windows SHALL never be a POSIX shell (parent requirement 23).

15. **Budgets.** Each budget is an upper bound on wall-clock time from process
    start to process exit, Node.js start-up included, measured over 10
    consecutive runs on `windows-latest` by the harness of spec 0240
    requirement 13. The values below are initial and the rule that follows may
    only lower them: (a) `hooks/usage-capture.ts` on the fast path of requirement 6, with a
    fresh stamp and nothing to capture: 750 ms; (b) `hooks/usage-capture.ts` on
    the slow path, capturing one fixture payload into an empty temporary usage
    root: 2000 ms; (c) `hooks/antigravity-statusline-shim.ts` with no prior
    command, one fixture payload and an empty temporary usage root, prior-command
    time excluded because it is the user's own: 2000 ms. After the first green
    run of each job the implementation PR SHALL replace the budget with
    `max(3 x the largest observed run, 300 ms)` rounded up to the next 50 ms
    when that is lower than the initial value, and SHALL state the budget in
    the workflow next to its script. A run that exceeds a budget SHALL fail its
    job, naming the script, the budget and the measured time.

16. **Per-CLI command-line shape.** One shared TypeScript module under
    `scripts/lib/` (spec 0240 requirement 11) SHALL be the single source of the
    direct `node` command line each CLI receives, in the form the interpreter
    that CLI uses on Windows parses (rows 37–37f of `docs/cli-matrix.md`):
    (a) Claude Code (Git Bash) and, on macOS and Linux, all four CLIs:
    `node "<abs>" <args>`, path in double quotes; (b) Gemini CLI and Copilot CLI
    (Windows PowerShell 5.1): the same text, with the absolute path spelled out
    — never a `$GEMINI_PROJECT_DIR`, `${GEMINI_PROJECT_DIR}` or
    `${COPILOT_PROJECT_DIR:-$PWD}` token, which those CLIs do not expand
    correctly on Windows (row 37c), and never a `NAME=value` prefix (row 37c,
    `CommandNotFoundException`) — and for Copilot CLI only under the `command`
    or `powershell` key, never `bash` (row 37); (c) Antigravity CLI on Windows:
    `node <abs> <args>` with the path unquoted, because a double-quoted argument
    does not group in the `cmd.exe` that parses its hook command lines (row 37b).
    For its `statusLine.command` surface, which row 37e records with the same
    interpreter and quoting, the bare `node` of that form is resolved from the
    directory the user starts Antigravity CLI in, before `PATH` (CWE-427,
    row 37e, requirement 31). The module SHALL therefore produce for that
    surface only the **guarded form**
    `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>`, with the
    path unquoted. `cmd.exe` then leaves out its current-directory step. `set`
    is a builtin that no file can replace, and the variable lives only in that
    `cmd.exe` process and its children (requirement 35). The module SHALL
    produce the guarded form only under requirement 32(e), that is, when row
    37e and the entry of requirement 18 record a measurement of the guarded
    form under Antigravity CLI in which the real `node` ran and a planted one
    did not. In every other state it SHALL refuse with the single diagnostic
    of requirement 32, which names ticket #1392. The `&&` and the `=` belong to
    the template and are never judged as part of the path, which requirement
    17 judges for `cmd.exe` as before. The hooks surface, whose `cmd.exe` runs
    in `~\.gemini\config` (row 37), SHALL receive the same guarded form under
    requirement 33. The outcome for each surface is the one requirement 32
    gives in the state of that surface's own row and entry. In the states
    where requirement 32 gives the hooks surface the bare form of this item,
    that text is the module's output only, and no row writes it on Windows
    (requirement 33). Should row 37e
    ever record an interpreter or quoting other than row 37b's, the module
    refuses (requirement 18). Every absolute path SHALL use forward slashes on
    Windows (rows 37b and 37d) and be the physical path of the checkout. The
    null case: on macOS and Linux no form carries the guarded prefix.

17. **Unsafe path refusal.** The module SHALL refuse, with a diagnostic naming
    the character and the path and without writing anything, a checkout path
    that its target interpreter would read as syntax: `"`, `$`, a backtick or a
    newline for every interpreter, plus, for `cmd.exe`, whitespace and any of
    `& | < > ^ % ( )`. Only the checkout path is judged. The `&&` and `=` of
    the guarded prefix of requirement 16(c) belong to the template, which the
    module writes itself. Refusing is the null case of requirement 16(c) for
    both Antigravity CLI surfaces on Windows. For the hooks surface, and for
    the `statusLine.command` once requirement 32(e) applies, a checkout path
    containing a space cannot be wired. The implementation PR reports it as a
    parity gap per parent requirement 19 in `docs/cli-matrix.md`. The
    parity-gap entry SHALL name both surfaces in that case. While requirement
    32(e) does not apply, it SHALL state the statusline refusal of requirement
    32 as a separate case, with the evidence of row 37e and ticket #1392. It
    SHALL state the residual of requirement 36. When requirement 17 and a
    statusline refusal of requirement 32 would both refuse, the
    statusline diagnostic SHALL be the one reported, since it concerns the
    surface and precedes any judgement of the path. No command line that
    cannot launch, or that would launch the wrong program, is ever written.

18. **Statusline surface measured, guarded or refused.** Row 37 records how
    each CLI parses a
    hook command line in its hooks file; `statusLine.command` in
    `~/.gemini/antigravity-cli/settings.json` is a different surface whose
    Windows parsing was measured on ticket #1389
    (<https://github.com/crewrig/crewrig/issues/1389#issuecomment-5914514220>),
    and whose guarded form was measured on ticket #1392
    (<https://github.com/crewrig/crewrig/issues/1392#issuecomment-5934346722>).
    Row 37e of `docs/cli-matrix.md` SHALL record the interpreter,
    the quoting, the working directory and the path separators. It SHALL also
    record the planted-binary result of the bare form and the planted-binary
    result of the guarded form, each with its caveats (requirement 31). The
    module SHALL hold a constant with one entry per measured (CLI, surface,
    operating system) triple. Each entry SHALL carry the recorded interpreter
    and quoting rule, the planted-binary result of the bare form, the
    guarded-form result where one is recorded, and a status: `conforming` when
    the interpreter and quoting equal row 37b's for Antigravity CLI,
    `contradicting` when they differ. The implementation PR of ticket #1392
    SHALL add the guarded-form result to row 37e and to the entry in one diff
    with the code that produces the guarded form. It SHALL do the same, in
    that diff, for the Antigravity CLI hooks surface, through the row and the
    hooks entry of requirement 33.

    The module SHALL produce a Windows statusline command line only in state
    (e) of requirement 32. In each other state it SHALL refuse with the single
    diagnostic that requirement 32 chooses from the constant alone. It SHALL
    NOT read `docs/cli-matrix.md` at run time. When it refuses, setup SHALL
    change neither `statusLine.command` nor
    `<usage root>/state/antigravity-statusline.json`. It SHALL leave an
    existing statusline command as registered, without a backup, and SHALL
    report the refusal as requirement 26 reports a command it left. Every
    state that refuses is a parity gap recorded per requirement 17.

    A test, which does read the matrix, SHALL fail in each of these cases:
    the presence of row 37e and the presence of the entry disagree; the
    entry's recorded interpreter and quoting differ from row 37e's; or a
    planted-binary result disagrees as requirement 31 provides. An amendment of
    this spec, made in place, that changes the shape, or that resets it after a
    `contradicting` row, SHALL land in one diff with the row and the entry, so
    no head shows them out of step. macOS and Linux are unaffected.

19. **Rewrite on the next setup run.** On every run of
    `scripts/setup-claude-interactive.sh`, `scripts/setup-gemini-interactive.sh`,
    `scripts/setup-copilot-interactive.sh` and
    `scripts/setup-antigravity-interactive.sh`, when the CLI already has a
    registered capture command and the user does not choose to remove it, setup
    SHALL rewrite each such command to the shape of requirement 16, keeping its
    event, selector, key order, every other key and every other entry exactly as
    they were, except a command that carries an environment assignment, which
    the next paragraph leaves unchanged. For Antigravity CLI the same applies to
    `statusLine.command`, and
    the `installedStatusLineCommand` value in
    `<usage root>/state/antigravity-statusline.json` SHALL change in the same run,
    so the framework's own status line never reads as foreign; a crash between
    the two writes SHALL leave a state from which the next run still recognises
    the command as the framework's.

    **Environment assignment.** A recognised capture command whose prefix
    carries an environment assignment — one or more `NAME=value` words that
    precede any `env` or interpreter word, the grammar the signature of
    requirement 20 already accepts (`NAME=value … [env] [bash|sh|node] <path>
    <cli-id> <Event>`) — and which setup would otherwise rewrite, SHALL be left
    byte for byte as registered, because the direct form of requirement 16 has
    no place for the assignment (row 37c records `NAME=value` as unusable on
    Windows PowerShell 5.1) and dropping it would silently lose the operator's
    setting, such as `CREWRIG_USAGE_ROOT`, which moves the usage root
    (requirement 8). Leaving a command writes nothing, so it makes no backup.
    Setup SHALL report it as requirement 26 says. Such a command stays a
    capture command under requirement 20 for every purpose — keep,
    deduplication, re-pointing and removal (spec 0211 requirements 10 to 12,
    requirement 22) — with this paragraph changing neither requirement 20 nor
    requirement 22. Re-pointing a vanished path changes the path token only
    and keeps the prefix, and is written only
    where the prefix still launches: on Gemini CLI and Copilot CLI on Windows
    (Windows PowerShell 5.1, row 37c) setup SHALL leave the command as
    registered and report it instead, since the re-pointed line would carry a
    prefix that interpreter cannot launch; for Claude Code on every platform
    and for the other CLIs on macOS and Linux the re-point is written. A
    re-point that is written is a write like any other under requirement 23:
    backup-first, mode 0600, every other entry preserved. The null case: a
    prefix that holds only `env`, an interpreter (`bash`, `sh` or `node`) or
    nothing carries no assignment, and its command is rewritten as before. The
    permitted path to the direct form: the operator edits the assignment out
    of the registered command or chooses `remove` and enables capture again,
    and supplies the variable through the environment of the CLI; the next
    setup run then rewrites or registers the direct form. This paragraph
    concerns the hook commands that requirement 20 recognises and adds nothing
    for `statusLine.command`; a command whose assignment follows `env` is not
    recognised by requirement 20 and is outside this paragraph.

20. **Recognition by content.** A registered command is a capture command when
    its whole shape matches: an optional interpreter or environment prefix, a
    script path ending in `/hooks/usage-capture.sh` or `/hooks/usage-capture.ts`,
    quoted or not, and exactly `<cli-id> <Event>` — the recognition of spec 0211
    requirement 10 extended to the direct form. An operator's own hook that
    merely names a script called `usage-capture.sh` or `usage-capture.ts` with
    other arguments SHALL never be rewritten, kept, deduplicated, re-pointed or
    removed. The signature the Bash library recognises and the one the
    TypeScript module recognises SHALL accept and reject the same commands,
    proven by one shared fixture corpus run through both.

21. **Only where the target exists.** Setup SHALL rewrite a command whose path
    points at another checkout only when the `.ts` file sits next to the
    registered `.sh`. Otherwise it SHALL leave the command as it is — it still
    works through that checkout's own shell script — and say so.

22. **Idempotence and no duplicates.** A second run over an already rewritten
    configuration SHALL write nothing and create no backup. A configuration
    that holds a legacy and a direct capture command on one event SHALL end with
    exactly one, chosen by the live-path rule of spec 0211 requirement 11, and
    no combination of the capture question and the session-recording merge
    SHALL produce both forms or a duplicate. Re-pointing a vanished path
    (spec 0211 requirement 11) SHALL keep working for both forms.

23. **Write safety.** Every write SHALL be backup-first, end at file mode 0600,
    preserve every entry and non-hook key it does not own, refuse a
    configuration that is not a JSON object, and leave the file byte-identical
    when it fails. The content of a configuration file, which can hold a bearer
    token, SHALL NOT appear on the argument list of any process.

24. **Floor precondition.** Setup SHALL NOT rewrite any command to the direct
    form when the `node` it finds runs a major version below 24: it SHALL run
    the floor guard of spec 0240 requirement 1, print its diagnostic, and leave
    every installed command as it is.

25. **Reusable by the other hook rows.** The rewrite SHALL be parameterised by a
    hook descriptor (script basename, argument shape, per-CLI arguments) so
    that `worktree-git-guard` and `mempalace-transcript` (rows C2 and C3) register
    a descriptor without changing the mechanism; a fixture descriptor in this
    ticket's tests SHALL prove it. While the setups are Bash, they SHALL reach
    it through `node`; the mechanism SHALL spawn no POSIX-only utility (parent
    requirement 23).

26. **Wiring files and reports.** `hooks/claude-usage-capture-hooks.json`,
    `hooks/gemini-usage-capture-hooks.json` and
    `hooks/copilot-usage-capture-hooks.json` SHALL carry the direct `node …
    usage-capture.ts <cli-id> <Event>` form with the tokens they carry today,
    which setup always replaces with the absolute path; no command line that
    setup writes SHALL carry a token that row 37c records as unusable on its
    CLI, and a command left under requirement 19 is not one setup wrote, nor
    is a re-point that requirement 19 leaves unwritten. Setup
    SHALL tell the user, by name and count, which commands it rewrote, which it
    left and why, and the disclosure before enabling capture SHALL name the
    direct form. A command left for an environment assignment, by the rewrite
    or by a re-point, SHALL appear in that report with its event, its
    registered script path and the name of each variable the prefix assigns,
    SHALL say that rewriting would drop the setting (or, for a re-point, that
    the prefix cannot launch on that CLI's Windows interpreter), and SHALL
    never print a value, which can hold a secret; when another reason to leave
    the command also holds (requirement 21), the line SHALL name each reason.

27. **Deviations from the shell behaviour (parent requirement 14).** The
    observable contract of both scripts SHALL be preserved except for exactly
    these, each justified above: the command line each CLI runs
    (requirements 16 and 26); the removal of the transient payload file
    (requirement 10); the exit status 1 of requirement 12; the platform-aware
    absolute-path and home-directory tests (requirements 6 and 8), which on
    macOS and Linux behave as the shell tests did; and the reading of the
    transcript path from the parsed payload's top-level key rather than from the
    first textual match anywhere in it (requirement 6), so a path that occurs
    only nested in the payload now reaches capture instead of the fast path.

28. **`windows-latest` proof (parent requirement 17).** The implementation PR
    SHALL add jobs, copied from the template of spec 0240 requirement 12 and
    recorded in `ci/ci-capabilities.yml` as `portability: specific`
    (spec 0240 requirement 15). From a non-POSIX interpreter, the jobs SHALL:

    - (a) invoke `hooks/usage-capture.ts` and
      `hooks/antigravity-statusline-shim.ts` and assert that a record appears
      in a temporary usage root, that the prior command's output is forwarded,
      and that standard error is empty;
    - (b) run the command line the module produces for each CLI and surface
      through the invocation row 37 or row 37e records for it, and assert that
      the hook ran. The invocations are `bash -c` for Claude Code,
      `powershell.exe -NoProfile -NonInteractive -Command` for Gemini CLI and
      Copilot CLI, and, for both Antigravity CLI surfaces, the guarded form
      through `cmd /c` with the whole command in one pair of quotes and each
      inner `"` escaped as `\"` (rows 37e and 37f). Each leg proves the launch
      semantics of its interpreter. For the `statusLine.command` the jobs
      SHALL further assert (b1), and for both Antigravity CLI surfaces (b2)
      and (b3):
      - (b1) the module's result from a checkout path with a space, which is
        the refusal of requirement 17 naming the whitespace when requirement
        32(e) applies, and the single diagnostic of requirement 32 otherwise;
      - (b2) with a working directory holding a planted `node.cmd`, and
        separately with one holding a planted `node.bat`, the guarded form
        produced by the module for the surface runs the real `node` and not the planted one.
        When a planted one runs, the job SHALL fail naming the guard and the
        planted file;
      - (b3) from the same working directory, the bare `node <abs> <args>`
        text of requirement 16(c), used as a fixture and never produced by the
        module for this surface, still runs the planted `node.cmd` and not the
        real `node`. When it does not, the job SHALL fail naming the premise
        of the guard, so that the guard is revisited instead of staying on an
        outdated premise;
    - (c) enforce the budgets of requirement 15.

29. **Oracle (parent requirement 13).** The scripts `hooks/usage-capture.sh` and
    `hooks/antigravity-statusline-shim.sh` migrate here, so
    `scripts/tests/test-usage-capture.sh`,
    `scripts/tests/test-setup-usage-capture-optin.sh`,
    `scripts/tests/test-setup-antigravity-transcript.sh` and the other three
    `scripts/tests/test-setup-*-transcript.sh` suites SHALL stay Bash, SHALL NOT
    migrate in this pull request, and SHALL pass on Linux CI against the
    TypeScript version through the forwarding shims with their assertions
    unchanged, except the assertions whose expected value is a wired command
    text — the fragment and `statusLine.command` equalities to the
    `bash "<abs>/hooks/usage-capture.sh"` form or the bare `.sh` path — which
    SHALL change to the direct form, and which the implementation PR SHALL list.
    Requirement 21 keeps the assertions about handlers pointing at other
    checkouts valid unchanged. New black-box tests in TypeScript SHALL cover
    requirements 6, 13, 14 and 16 to 25.

30. **References updated in the same pull request (parent requirement 9).**
    Every documentation page, workflow path filter, capability entry and
    manifest that names the old invocation SHALL be updated, at least
    `docs/usage-capture.md`, `docs/usage-organization.md`, `docs/layers.md`,
    rows 8c and 9 of `docs/cli-matrix.md`, `.github/workflows/usage-capture.yml`,
    `.gitlab-ci.yml`, `ci/ci-capabilities.yml` and, when a listed core path
    changes, `.crewrig/core-paths.txt`. `docs/usage-capture.md` SHALL also state
    that these hooks need Node.js 24 or later when they fire, and that a Node.js
    downgraded after setup makes them fail with Node.js's own non-zero status
    until setup is re-run.

31. **Measurement record and caveats.** Row 37e of
    `docs/cli-matrix.md` SHALL record, for Antigravity CLI's `statusLine.command` on
    Windows, the four fields of requirement 18 as the source measurement states them
    — interpreter `cmd.exe` (the command wrapped by `agy.exe` as `cmd /c "<command>"`
    with each inner `"` escaped as `\"`, which `cmd.exe` does not honour, so a
    double-quoted argument does not group); quoting `cmd-no-grouping`; working
    directory the directory `agy` is started in (`ANTIGRAVITY_PROJECT_DIR` is not
    set); path separators both accepted — and a fifth,
    the planted-binary result: a `node.cmd` placed in that working directory ran on
    every status-line draw and the real `node` ran on none. The row and the
    constant's entry of requirement 18 SHALL carry these caveats, stated as the
    source states them, so that no reader takes the row as wider than it is:

    - The measurement ran on Windows 11 Pro 10.0.26200 **ARM64** in a virtual
      machine, whereas the CI job of requirement 28 runs on `windows-latest`, which
      is x64; it was not repeated on x64 hardware.
    - It ran on Antigravity CLI **1.2.14**, whereas row 37b was measured on
      **1.2.13**; the `conforming` verdict compares two versions.
    - It observed `statusLine.command` on the idle start-up screen of an
      interactive `agy` session, because the scripted prompt did not reach `agy`;
      the surface ran on every draw of that screen, and no turn was observed.
    - The bare-form planted-binary result was measured on ticket #1389 with
      `node.cmd` only, with `NoDefaultCurrentDirectoryInExePath` unset (the
      Windows default), and no alternative command form was measured there,
      whereas the #1392 measurement planted `node.cmd`, `node.bat` and `node.exe`
      for both the bare and the guarded form.

    The `windows-latest` leg of requirement 28(b) is the only repetition on x64
    that this ticket makes, and only for the planted-binary cases; it does not turn
    the row's ARM64 or version caveats into findings about x64 or about another
    Antigravity CLI release. The test of requirement 18 SHALL also fail when the
    planted-binary result recorded in row 37e and the one carried by the constant's
    entry differ, when the entry lacks the result whatever its status, or when the
    row lacks it while the entry carries it.

    **Guarded-form result.** Row 37e and the entry SHALL also
    carry the result of the guarded form of requirement 16(c), measured under
    Antigravity CLI from a working directory holding a planted binary. The result
    says whether the real `node` ran and the planted one did not. It comes with
    its caveats, stated as the source states them
    (<https://github.com/crewrig/crewrig/issues/1392#issuecomment-5934346722>).
    The recorded result: with a `node.cmd`, a `node.bat` or a `node.exe` planted
    in the working directory, the guarded form ran the real
    `C:\Program Files\nodejs\node.exe` on every draw (11, 7 and 9 draws) and the
    planted one on none, while the bare-`node` controls ran the planted one on
    every draw (12, 9 and 2 draws). The caveats:

    - Windows 11 Pro 10.0.26200 **ARM64** in a virtual machine, whereas
      `windows-latest` is x64; Antigravity CLI **1.2.14**, the release of the
      first row 37e measurement; Node.js 24.21.0.
    - `statusLine.command` was observed on the idle start-up screen only, as on
      #1389, and no turn was observed.
    - One plant was present per run, in the surface's working directory only.
      Nothing was planted earlier on `PATH` (requirement 36).
    - The measurement used a purpose-built marker probe, not the probe of spec
      0237: that probe hides the value of `NoDefaultCurrentDirectoryInExePath`.
      The parent command line was captured from inside `cmd.exe` through
      `%CMDCMDLINE%`, because `wmic` is no longer present on the host.
    - The `node.exe` bare control drew twice in 60 s, against 7 to 12 draws for
      every other case; the cause was not investigated.

    The test of requirement 18 SHALL fail when row 37e and the entry
    disagree on the guarded-form result or its caveats, and when one carries the
    result and the other does not.

    The null case: an entry that carries no guarded-form result is not malformed.
    It is the state before the guarded form was measured. When it also carries
    the bare result and is `conforming`, it is state (c) of requirement 32, and
    the module SHALL refuse the statusline under that state.
    A row or entry that omits the bare planted-binary result is still malformed,
    and the module SHALL treat a Windows `statusLine.command` entry that lacks it
    as unmeasured — whatever its status, `contradicting` included, and whatever
    guarded-form result it carries — and refuse under requirement 32(a). The
    permitted path for a reader who needs a different Windows, architecture or
    release coverage: a later in-place amendment that records its own measurement in a new
    row or a revised entry, in one diff, never a silent widening of this one.

32. **States of the Windows Antigravity CLI entries.** For each Antigravity CLI
    surface on Windows, the
    `statusLine.command` and the hooks surface, the module SHALL decide from the
    constant alone, by the state of that surface's entry, between exactly one
    refusal diagnostic, the bare form of requirement 16(c) and the guarded form.
    The state is read from four facts about the entry: whether it exists, whether
    it carries the bare planted-binary result, its status, and its guarded-form
    result, which is absent, holding or hijacked. A guarded-form result is
    **holding** only when every planted candidate it records was bypassed, so
    that the real `node` ran and no planted one did. A single hijack, even one
    among several candidates, makes the result **hijacked**.

    | State | Entry | `statusLine.command` | Hooks surface |
    |---|---|---|---|
    | (a1) | none | refusal: unmeasured | refusal: unmeasured |
    | (a2) | no bare result, a guarded-form result (malformed, requirement 31) | refusal: unmeasured | refusal: unmeasured |
    | (a3) | no bare result, no guarded-form result, `conforming` (malformed, requirement 31; transitional) | refusal: unmeasured | bare form |
    | (a4) | no bare result, no guarded-form result, `contradicting` (malformed, requirement 31; transitional) | refusal: unmeasured | refusal: the recorded shape |
    | (b) | bare result, `contradicting`, any guarded-form result | refusal: the recorded shape | refusal: the recorded shape |
    | (c) | bare result, `conforming`, no guarded-form result | refusal: the working-directory lookup, naming #1392 | bare form |
    | (d) | bare result, `conforming`, a hijacked guarded-form result | refusal: the guarded form was found hijacked, naming #1392 | refusal: the same, worded for the hooks surface |
    | (e) | bare result, `conforming`, a holding guarded-form result | guarded form | guarded form |

    The states are mutually exclusive and exhaustive by construction. (a1)
    takes the absent entries. (a2) to (a4) divide the entries without the bare
    result: those that carry a guarded-form result, then those that carry none,
    by status. (b) takes the `contradicting` entries among the rest. (c), (d) and
    (e) divide the `conforming` ones by their guarded-form result: absent,
    hijacked or holding. A reference elsewhere in this spec to requirement 32(a)
    means states (a1) to (a4). States (a2) to (a4) are all malformed under
    requirement 31, and the guard test fails on each of them once it covers the
    entry. None is a steady state. (a3) was the state of the hooks entry on the
    release branch until the implementation PR of ticket #1392 added row 37f
    and the hooks entry's results in one diff (requirement 33). Since then, the
    guard test of requirements 18 and 31 keeps both entries out of (a2) to (a4).
    The outcomes in the table are what the module returns if such an entry is
    met anyway. Three decisions are deliberate:

    - A `contradicting` entry refuses on both surfaces, even with a holding
      guarded-form result. The guarded form is the row 37b shape with a prefix,
      so an interpreter or quoting other than row 37b's leaves the template itself
      unproven, and an in-place amendment of this spec must set the shape (requirement 18).
    - The status line refuses in (a3) and (c), while the hooks surface yields the
      bare form there. This is not an exposure. No row writes the hooks surface
      on Windows unless its entry is in (e) (requirement 33), so in those states
      the bare form is only the module's text, as it stood for rows 37 to 37d,
      and never a command line written to `hooks.json`. Keeping it avoids
      changing an output the shipped implementation already returns.
    - (a4) on the hooks surface keeps the recorded-shape refusal that requirement
      18 gives every `contradicting` hooks triple.

    Each refusal comes before, and replaces, any judgement of the checkout path
    under requirement 17, because it concerns the surface and not the path. In
    those states a path that requirement 17 would refuse gives the same single
    diagnostic as one it would accept. Wherever the outcome is the bare form or
    the guarded form, requirement 17 then judges the path. The null case: on
    macOS and Linux, and for every CLI other than Antigravity CLI on Windows,
    none of these states applies, and requirements 16 and 17 apply as before.

33. **The hooks surface is measured and guarded on Windows.** Row 37 of
    `docs/cli-matrix.md` records the working
    directory of Antigravity CLI's hooks surface on Windows as `~\.gemini\config`,
    the directory holding `hooks.json` (Antigravity CLI 1.2.13, case I). The
    measurement on ticket #1392
    (<https://github.com/crewrig/crewrig/issues/1392#issuecomment-5934346722>)
    confirmed that directory under Antigravity CLI 1.2.14. On a `Stop` firing,
    with a `node.cmd`, a `node.bat` or a `node.exe` planted there, the bare
    `node` form ran the planted one each time and the guarded form ran the real
    `node` each time. The implementation PR of ticket #1392 SHALL record this in
    a row 37f of `docs/cli-matrix.md`, following the pattern of row 37e. The row
    SHALL carry one machine-parseable `[measured: …]` token with the interpreter,
    the quoting, the bare planted-binary result, the guarded-form result and the
    caveats, and it SHALL state the working directory and the caveats in prose.
    The caveats are those of requirement 31, except that the surface was fired
    once per run by `Stop`, from a non-interactive `agy --print` in the console
    session, the method of row 37. In the same diff, the hooks entry of the
    constant of requirement 18 SHALL carry the same values. The guard test of
    requirements 18 and 31 SHALL apply to row 37f and that entry as it applies to
    row 37e and the statusline entry.

    The module SHALL decide the hooks surface on Windows by the hooks-surface
    column of requirement 32: the guarded form in (e), the bare form in (a3) and
    (c), and the refusal of that column in every other state. Rows C2 and
    C3 SHALL wire the Antigravity CLI hooks surface on Windows only through this
    module and in the guarded form. That surface's working directory is the
    user's own configuration directory, not a repository, so a plant there needs
    write access to the user's home. The exposure is lower than on the status
    line, and this is not a reason to keep the bare form. No row SHALL write an
    Antigravity CLI hooks command line on Windows while the hooks entry is in a
    state other than (e).

    The null case: the release branch, before the guarded form was implemented,
    held the hooks entry in state (a3). In that state the module returns the
    bare form of requirement 16(c) for that surface, and no row
    wires the surface on Windows. On macOS
    and Linux nothing changes. The permitted path for a later measurement that
    contradicts this one: an in-place amendment of this spec that revises row 37f and the hooks
    entry in one diff, never a silent change of either.

34. **Recognition of the guarded form.** The guarded prefix is the
    exact text `set NoDefaultCurrentDirectoryInExePath=1&&` followed by one
    space. That is `set`, one
    space, the variable name in this letter case, `=1`, `&&` with no space before
    it, and one space after it, followed by `node`, one space, an unquoted
    forward-slash absolute path and the arguments of requirement 16(c). Setup SHALL
    recognise a command made of that prefix and the direct form of requirement 16(c)
    as the direct form of requirement 16, and treat it as it treats any
    direct-form command, for keep, remove and re-point. In particular:

    - keep: a recognised guarded command is already the direct form, so it writes
      nothing and creates no backup;
    - remove: restoring the prior command, which identifies the framework's status
      line by the equality of the marker of requirement 19, behaves as before;
    - re-point: the command is rebuilt from the registered path's checkout as a
      direct-form command would be.

    This recognition SHALL be distinct from the POSIX `NAME=value` prefix grammar
    that requirement 20 accepts and that the environment-assignment paragraph of
    requirement 19 leaves unchanged. The guarded prefix is not an environment
    assignment in the sense of requirement 19. A guarded command is never left or
    reported for carrying one. Requirement 19 neither widens nor narrows the
    POSIX grammar.
    The guarded prefix SHALL be accepted only for the descriptors whose command
    lines the module produces in that form: in this ticket, the Antigravity CLI
    statusline descriptor, and the Antigravity CLI hooks-surface descriptors that
    rows C2 and C3 register (requirement 33). The usage-capture
    signature of requirement 20 SHALL keep rejecting it in both twins. The shared
    fixture corpus SHALL gain rejection cases proving this, in the Bash library and
    in the TypeScript module alike.

    On Windows, a statusline command that setup recognises as the framework's, by
    the marker equality of requirement 19, and that has the bare
    `node <abs> <args>` shape of requirement 16(c) without the guarded prefix,
    SHALL be rewritten to the guarded form when requirement 32(e) applies, as
    requirement 19 rewrites any shape that is not current. It SHALL be left and
    reported otherwise. A bare `node` command line is never kept silently on
    Windows as if it were the current form.

    The null case: a command that differs from the guarded prefix by any byte is
    not the framework's guarded form, and setup SHALL NOT treat it as one. Examples
    are another variable (`set FOO=1&& node …`), a second `set` before or after
    ours, a space before `&&`, another letter case, a quoted path or other
    arguments. Setup leaves it as an unrecognised shape, rewrites, removes and
    deduplicates nothing on its strength, and reports it as requirement 26 reports
    a command it left. On macOS and Linux the module never produces the guarded
    form, and the shapes of requirement 16(a) are recognised as before. The
    permitted path for an operator who wants their own `set …&&` prefix: they keep
    it outside the framework's command, since setup only ever writes and recognises
    its own.

35. **Propagation of the variable is intended.** The variable set
    by the guarded prefix is inherited by the `node` process it launches and by
    every child process of it. That includes the prior command that
    `hooks/antigravity-statusline-shim.ts` hands to `%ComSpec%` under requirement 13
    (`priorStatusLineCommand`), and every process a hook started through the
    guarded form on the hooks surface launches (requirement 33). That prior command and anything it launches
    therefore no longer find a program in the current directory without a path.
    This SHALL be the intended behaviour, not a deviation to mitigate. A prior
    status line that relied on that lookup was exposed to the same hijack the guard
    closes.

    Setup SHALL report this in the install and rewrite messages for a Windows
    statusline when the marker records a non-empty `priorStatusLineCommand`. The
    implementation PR SHALL document it beside the guarded form in
    `docs/usage-capture.md` and in row 37e. The null case: with an empty or absent
    prior command nothing inherits the variable except the shim itself, and setup
    reports nothing more. On macOS and Linux nothing changes. The permitted path
    for an operator whose prior command needs a program in the current directory:
    they name that program by an explicit path in their prior command.

36. **What the guard does not cover.** The guard SHALL be
    described, in row 37e and in `docs/usage-capture.md`, as closing the implicit
    current-directory step of the `cmd.exe` search only. It does not close a `PATH`
    that itself names the current directory: a `.` entry, an empty entry, a
    relative entry, or an entry that the user can write and that comes before the
    real `node`. The module SHALL NOT read, rewrite or judge `PATH`. The null case:
    a `PATH` with no such entry leaves the real `node` as the only candidate the
    search can reach. The permitted path for a user whose `PATH` holds such an
    entry: they remove it. That is machine configuration and outside setup's
    writes.

37. **Visibility of the diagnostic, accepted as a gap.** Where the
    diagnostic of requirement 12 reaches the user was measured on 2026-10-01 on
    macOS, on every wired event, headless and interactive (ticket #1398):

    | CLI and version | Wired events | What the user sees |
    |---|---|---|
    | Claude Code 2.1.285 | `Stop`, `SessionEnd` | Once per event. `Stop`: the transcript notice `Stop hook error: Failed with non-blocking status code: <line>` (interactive only). `SessionEnd`: a terminal line `SessionEnd hook [<command>] failed: <line>` after exit |
    | Gemini CLI 0.46.0, interactive | `AfterModel` | A generic notice once per `AfterModel` firing: `⚠ Hook(s) [<name>] failed for event AfterModel. Press F12 to see the debug drawer for more details.` The diagnostic text itself (the package name and "re-run setup") appears only in the debug drawer behind F12 |
    | Gemini CLI 0.46.0, headless | `AfterModel` | The line itself on standard error, `Hook system message: Warning: <line>`, once per `AfterModel` firing |
    | Copilot CLI 1.0.87 | `agentStop`, `sessionEnd` | Nothing. The line reaches only `~/.copilot/logs/process-*.log` |

    On Gemini CLI, in both modes, `AfterModel` fires once per streamed chunk
    (three times for a one-word reply), so the notice or the line can repeat
    several times in one turn.

    This state SHALL be recorded as an accepted, explicit gap for as long as
    requirement 11 holds. While no entry point imports a third-party package, no
    firing takes the path of requirement 12, so no user can meet the gap. The
    measurement covers macOS only. Linux and Windows visibility was not measured.
    Antigravity CLI is out of this requirement's reach. No capture hook is wired
    for it, and its statusline shim always exits zero (requirement 14), so
    requirement 12 does not apply there.

38. **Obligation on the change that makes the path reachable.**
    The trigger is the first change that makes `hooks/usage-capture.ts`, or a module
    it loads, depend on a third-party package. That change is the first one under
    which a firing can take the path of requirement 12, and it must also amend
    requirement 11. In the same pull request, that change SHALL:

    - (a) make the diagnostic of requirement 12 reach the user on every CLI whose
      capture fragment wires `hooks/usage-capture.ts`, during the session or at its
      end. A line written only to a log file does not count. A generic notice
      that does not show the diagnostic text itself, the package name and the
      instruction to re-run setup, does not count either, such as the interactive
      Gemini CLI notice that defers it to a debug drawer. For a CLI where the
      change cannot reach the user, it SHALL instead record a per-CLI parity gap in
      `docs/cli-matrix.md` → *Parity gaps*, with evidence that the CLI offers no
      surface that reaches the user, as the multi-CLI parity rule of `AGENTS.md`
      requires;
    - (b) show the diagnostic at most once per turn on Gemini CLI, whatever the
      number of `AfterModel` firings in that turn;
    - (c) keep the exit-status contract of requirement 12: never status 2. Any
      exit status, or any standard-output content, that its mechanism adds on a
      wired event SHALL be probed on that event as #1398 did, and SHALL be shown
      not to block or alter the turn on that CLI;
    - (d) cite, from `docs/usage-capture.md` → *Exit status and blocking*, one
      probe result per wired CLI and event, recorded on its ticket, that shows the
      outcome of (a) and (b).

    This spec does not choose the mechanism. A sentinel read by a later hook or by
    the status line, a per-session marker under the usage root, or a CLI-native
    message field are all left to that change's plan. A setup or doctor check may
    complement an in-session surface, but it cannot satisfy (a) on its own,
    because it does not reach the user during the session or at its end. A
    review of that change SHALL treat a missing item (a) to (d) as unmet. This
    spec authorises no third-party import.

39. **Documentation of the accepted gap.** The
    implementation pull request SHALL change documentation only:

    - `docs/usage-capture.md` → *Exit status and blocking* SHALL state the per-CLI
      visibility of requirement 37 as an accepted gap, Claude Code included, citing
      ticket #1398. It SHALL also state the obligation of requirement 38. The
      existing paragraph that introduces "Two observed facts" and its two bullets
      already carry the Copilot CLI and Gemini CLI facts. They SHALL be reworded
      into that statement, not duplicated;
    - `docs/cli-matrix.md`, row 8c, already points to that section for the exit
      statuses. It SHALL gain one clause saying that where the diagnostic is
      visible differs per CLI, and that this difference is an accepted gap while
      requirement 11 holds;
    - `docs/cli-matrix.md` → *Parity gaps* SHALL gain one `[GAP]` entry. The entry
      names Copilot CLI (no notice, log only) and Gemini CLI. For Gemini CLI it
      names the interactive generic notice, which hides the diagnostic text behind
      F12, and the repetition once per streamed chunk in both modes. It cites the #1398 evidence, states that the gap is latent
      while requirement 11 holds, and points to requirement 38.

    No hook, setup script, manifest or test changes.

40. **The hook scripts of the archive work under every module type.** Each
    hook script the framework archive ships (`hooks/usage-capture.ts`,
    `hooks/antigravity-statusline-shim.ts`, `hooks/mempalace-transcript.ts`,
    `hooks/worktree-git-guard.ts`) SHALL do the same work, with the same exit
    status and the same streams, with no module-type error and no module-type
    warning, in two layouts: the repository checkout, whose root `package.json`
    has no `"type"` field; and the extracted archive, whose root `package.json`
    declares `"type": "module"` (spec 0315 requirement 11), under a hostile
    `package.json` in any ancestor of the version directory (declaring
    `"commonjs"`, declaring `"module"`, declaring no `type`, or absent). "The
    same work" is observable, because a failed `import()` does not show: the
    entries catch it and exit as if there were nothing to do (reproduced on
    Node.js 24.13.1 under a module root, code without requirement 41:
    `usage-capture.ts` reaches no capture step, the shim never runs its prior
    command, `mempalace-transcript.ts` never reaches its daemon call). Exit
    status and silence alone therefore cannot prove it. The observables are in
    the scenarios below. Where no ancestor `package.json` exists, the script
    takes the typeless case.

41. **The layout that lets the libraries load under the archive root.** The
    plan of #2114 probed, on Node.js 24.0.0 and 24.13.1, under a typeless root
    and a module root, with a nested CommonJS `.js` helper and an ECMAScript
    `.ts` module both loaded through `import()`: 8 of 8 runs exited 0 with
    empty standard error. Reaching the real libraries needs the layout below,
    which spec 0315 requirement 11 leaves to the plan. Enumeration, read at
    `origin/release/1822-distribution` @ `74e305d0` by walking every `import`,
    `import()` and `require` specifier from each script:

    | Hook script | CommonJS files it reaches | ECMAScript files it reaches |
    |---|---|---|
    | `usage-capture.ts`, `antigravity-statusline-shim.ts` | all `.js` under `scripts/lib/usage-capture/` (including `adapters/`) and `scripts/lib/usage-store/` (including `validator/`, which holds the vendored `ajv-formats-formats.js`) | `scripts/lib/usage-capture/hook-run.ts`, `scripts/lib/tmp-file.ts` |
    | `mempalace-transcript.ts` | `scripts/lib/usage-store/mcp.js`, through `daemon.ts` and `token.ts` | `scripts/lib/mempalace-transcript/*.ts`, `scripts/lib/worktree-claim/*.ts`, `scripts/lib/tls-env*.ts` |
    | `worktree-git-guard.ts` | none | `scripts/lib/worktree-claim/*.ts`, `scripts/lib/paths.ts` |

    The layout SHALL be the following, in the repository and in the archive
    (the archive carries the same files at the same paths, as 0288 requires of
    the manifest):

    - (a) a tracked file `package.json` whose content is the single member
      `"type": "commonjs"` in `scripts/lib/usage-capture/` and in
      `scripts/lib/usage-store/`. Their subdirectories inherit it. No other
      scope file is added by this requirement;
    - (b) no file with ECMAScript syntax that Node.js can load beneath either
      directory: no `.js`, `.mjs` or `.ts` file with `import`/`export` syntax.
      A `.d.ts` type declaration file is outside this clause, whatever syntax
      it uses: Node.js never loads it, it is read only by the TypeScript
      compiler, and it carries no module type. The four that exist
      (`scripts/lib/usage-capture/cursor.d.ts`,
      `scripts/lib/usage-capture/index.d.ts`,
      `scripts/lib/usage-store/layout.d.ts` and
      `scripts/lib/usage-store/mcp.d.ts`) stay in place, and a `.d.ts` file
      added beneath either directory later needs no move. The two ECMAScript
      files that exist move out: `scripts/lib/usage-capture/hook-run.ts` to
      `scripts/lib/usage-hook/hook-run.ts`, and
      `scripts/lib/usage-store/inventory.ts` to
      `scripts/lib/usage-inventory/inventory.ts`, with every importer updated:
      the two entries, the moved files' own relative specifiers
      (`./index.js`, `./mcp.js`, `./layout.js` and the like), the inventory
      command, and the tests that name them. The two target directories hold
      no scope file and take the archive root's module type, as `tmp-file.ts`
      does;
    - (c) a test, run in CI on Linux and `windows-latest`, walks the same
      specifier closure from each hook script the archive ships and fails
      unless every reached `.js` file that has CommonJS syntax resolves, in the
      archive layout, to a nearest `package.json` declaring `"commonjs"`, and
      every reached file with `import`/`export` syntax resolves to the archive
      root (`"module"`). Removing a scope file, or putting an ECMAScript file
      back in a scoped directory, SHALL make it fail;
    - (d) the archive SHALL contain the two scope files and the moved files,
      since its manifest ships tracked files only and the closure test of spec
      0315 requirement 10 walks the same set.

    The closure test of (c) walks the specifiers that a hook script, and the
    files it reaches, load or name (`scripts/tests/lib/closure-walk.ts`:
    `import`, `import()`, `require`, relative module-path strings). A `.d.ts`
    file that a specifier named explicitly would be outside (b) but not
    exempted by (c), and the walk would report it if it had ECMAScript syntax
    under a `commonjs` scope; today none is named. A `.js` specifier resolves
    to the `.js` file, and an extension-less one to `.js`, `.ts`, `.json` or
    `/index.js`, never to `.d.ts`, and no source file in `scripts/` or
    `hooks/` names a `.d.ts` path. A `.d.ts` file is therefore never in the
    reached set, so the test never inspects its syntax. Clause (d) is a
    statement about what the archive contains: the archive does ship the four
    `.d.ts` files (its manifest ships tracked files), and they sit under the
    `commonjs` scope files without effect.

    The checkout is unaffected: its root stays typeless, the `.js` files under
    the two directories are already CommonJS, and a `commonjs` scope changes
    nothing for them. The existing hook suites SHALL pass unchanged apart from
    the moved paths. The scope files are not a change to the mechanism of
    requirement 5 (a) to (c), which adds no file for the entries themselves.

## Scenarios

**Scenario:** Nothing new to capture, on the fast path

Given a Claude Code Stop payload naming an existing absolute transcript path,
and a stamp for it that is not older than the transcript
When `hooks/usage-capture.ts claude-code Stop` runs with the payload on standard
input
Then it exits zero having written no byte, the capture module graph is never
loaded, no override script is run, and on `windows-latest` its run stays within
its 750 ms budget over 10 runs.

**Scenario:** A healthy run is silent on an unmodified Node.js

Given the repository's root `package.json` with no `"type"` field, Node.js 24
started with no flag and no environment variable, and a fast-path payload, then
a slow-path payload whose capture lazily loads an ECMAScript module under
`scripts/lib/`
When `hooks/usage-capture.ts` and `hooks/antigravity-statusline-shim.ts` each
run through their real entry files
Then every run exits zero and writes zero bytes to standard error, on the
current Node.js 24 release and on Node.js 24.0.0 (which prints a type-stripping
warning for an entry that does not remove its listeners first), on Linux and
on `windows-latest`.

**Scenario:** A Windows-style escaped path takes the fast path

Given a payload whose text is `{"transcript_path":"C:\\Users\\x\\t.jsonl"}`
on Windows — and, on macOS and Linux, one whose text is
`{"transcript_path":"/tmp/a\/b.jsonl"}` — a stamp written by the capture step
for the decoded path, and a source not newer than that stamp
When the hook runs
Then the guard decodes the path before deciding, finds the stamp keyed on the
decoded string, exits zero without loading the capture module graph, and does
not fall through to capture.

**Scenario:** A payload that is not JSON goes to capture

Given a payload that does not parse as a JSON object, or whose path key sits
only inside a nested object
When the hook runs
Then it does not take the fast path, it runs capture, and it exits zero
silently.

**Scenario:** A payload that cannot be resolved goes to capture

Given the same stamp, and a payload with no path key, a relative path, or a path
to a missing file
When the hook runs
Then it does not take the fast path, it runs capture, and it still exits zero
silently.

**Scenario:** A changed transcript is captured in-process

Given a transcript newer than its stamp and an empty temporary usage root
When the hook runs
Then exactly one record appears in the root's journal, no other process is
spawned, no file holding the payload is left outside the usage root, and the
exit status is zero.

**Scenario:** A capture failure never reaches the CLI

Given `CREWRIG_USAGE_CAPTURE_TEST` set and `CREWRIG_USAGE_CAPTURE_CLI` naming
a script that throws, then one that does not exist, then a run with `node`
missing from the search path through the forwarding shim
When each is fired
Then every run exits zero and writes zero bytes to standard output and standard
error.

**Scenario:** A dependency is missing when a hook fires

Given a stand-in for a runtime dependency that is declared but not installed
When the hook loads it and the failure reaches the entry module
Then standard error carries one line naming the package and telling the user to
re-run setup, the exit status is 1, and no module-resolution error is shown.

**Scenario:** The statusline with no prior command shows nothing

Given usage capture installed with no `priorStatusLineCommand`, or a missing or
malformed marker file
When a payload is piped to `hooks/antigravity-statusline-shim.ts`
Then standard output is empty, the record is captured, and the exit status is
zero.

**Scenario:** The statusline keeps the prior command's display

Given a `priorStatusLineCommand` that prints a line and another that exits
non-zero after printing
When the payload is piped to the shim
Then the printed line reaches standard output unchanged in both cases, capture
still runs, and the exit status is zero.

**Scenario:** An existing installation is rewritten on the next setup run

Given a Claude Code settings file holding
`bash "/repo/hooks/usage-capture.sh" claude-code Stop` and
`bash "/repo/hooks/usage-capture.sh" claude-code SessionEnd`, and a checkout at
`/repo` that holds `hooks/usage-capture.ts`
When the user re-runs `scripts/setup-claude-interactive.sh` and keeps capture
Then both handlers read `node "/repo/hooks/usage-capture.ts" claude-code …`,
after a 0600 backup, with every other entry untouched and the rewrite reported;
and a second run writes nothing and creates no backup.

**Scenario:** A command that is not ours is never rewritten

Given a hook whose command is `node "/opt/tools/usage-capture.ts" other-tool
Stop`, and another that chains `bash /opt/prep.sh && bash
/repo/hooks/usage-capture.sh claude-code Stop`
When setup runs
Then neither is rewritten, kept, deduplicated or removed.

**Scenario:** A handler pointing at an older checkout is left alone

Given a capture command whose path is another checkout that has
`hooks/usage-capture.sh` but no `hooks/usage-capture.ts`
When setup runs
Then that command is unchanged, and setup says it was left because its
checkout holds no TypeScript hook.

**Scenario:** An unsupported Node.js version stops the rewrite

Given `node` on the search path reports major version 20 and a legacy capture
command is installed
When the user runs setup
Then setup prints the floor guard's diagnostic naming version 20 and the floor
24, rewrites nothing, and leaves the legacy command in place.

**Scenario:** Each CLI's command line launches on Windows

Given a `windows-latest` job with a temporary usage root
When it runs the command line the module produces for each CLI through that CLI's
interpreter invocation — for Antigravity CLI the hooks-surface shape of row 37b
only, since the module produces no `statusLine.command` on Windows
(requirement 18) — from a checkout path that has no space for Antigravity CLI
Then all four launch the hook and a record or a fast-path exit results.

**Scenario:** A Windows path with a space is refused for the statusline by
the surface, not by the path

Given row 37e records `cmd.exe` and unquoted-path parsing for
`statusLine.command`, the module's measured-surface constant carries the entry
with the status `conforming`, the bare planted-binary result and no
guarded-form result (requirement 32(c)), and a Windows checkout at
`C:/Users/Ana Diaz/crewrig`
When the module is asked for the Antigravity CLI `statusLine.command`
Then it writes nothing and reports the working-directory-lookup diagnostic of
requirement 32(c) naming #1392, without naming the space or the path as the
reason; and, when the module is asked instead for the Antigravity CLI hooks
surface from that same checkout, it writes nothing, names the space and the
path, and the gap is recorded in `docs/cli-matrix.md`.

**Scenario:** A Windows statusline line is not written before it is measured

Given the module's measured-surface constant holds no Windows statusline entry,
which is the state until the implementation PR adds row 37e
When setup is asked for a Windows Antigravity `statusLine.command`, from a
checkout path with or without a space
Then the module refuses with the diagnostic saying the surface is unmeasured —
not the unsafe-path one — and macOS and Linux still receive their command line;
and a test fails if the presence of the entry and of row 37e in
`docs/cli-matrix.md` disagree.

**Scenario:** Row 37e contradicts the hooks-surface shape

Given row 37e records that Antigravity CLI parses `statusLine.command` with an
interpreter or quoting other than row 37b's, and the constant's entry carries
that recorded shape and the planted-binary result with the status
`contradicting`
When setup is asked for a Windows `statusLine.command`
Then the module refuses with a diagnostic naming the recorded shape, no command
line is written, and the guard test passes; no command line is written until an
in-place amendment of this spec sets the shape, landing in one diff with the row and the
entry.

**Scenario:** A budget regression breaks the job

Given a change that makes the hook load its capture module graph before its
guard
When the `windows-latest` timing step runs the fast-path budget
Then the job fails, naming `hooks/usage-capture.ts`, 750 ms and the measured
time.

**Scenario:** Another hook row registers with the same mechanism

Given a fixture hook descriptor for a script with a different basename and
arguments
When the rewrite runs over a configuration holding its legacy command
Then it is rewritten and recognised exactly like a capture command, and the
mechanism itself is unchanged.

**Scenario:** A capture command with an environment prefix is left and reported

Given a Claude Code settings file holding
`CREWRIG_USAGE_ROOT=/Volumes/enc/usage bash "/repo/hooks/usage-capture.sh" claude-code Stop`
and `CREWRIG_USAGE_ROOT=/Volumes/enc/usage env bash "/repo/hooks/usage-capture.sh" claude-code SessionEnd`,
and a checkout at `/repo` that holds `hooks/usage-capture.ts`
When the user re-runs `scripts/setup-claude-interactive.sh` and keeps capture
Then both commands are byte-identical to what they were, setup creates no
backup for them, and its report lists each one by event and registered script
path with the reason that it carries the environment assignment
`CREWRIG_USAGE_ROOT` and that rewriting would drop it, without printing the
value `/Volumes/enc/usage`; setup offers `keep` or `remove` and not the enable
question, because both commands still count as capture commands under
requirement 20; a second run writes nothing; and choosing `remove` deletes
both.

**Scenario:** A vanished path on an assignment-prefixed command is re-pointed
only where the prefix still launches

Given a settings file whose capture command is
`CREWRIG_USAGE_ROOT=/Volumes/enc/usage bash "/old/hooks/usage-capture.sh" <cli-id> Stop`,
with `/old/hooks/usage-capture.sh` no longer existing, for Claude Code, and for
Gemini CLI and Copilot CLI on each platform
When the user re-runs setup for that CLI and keeps capture
Then for Claude Code, and for Gemini CLI and Copilot CLI on macOS and Linux,
the command is re-pointed at the current checkout's script with the prefix and
the arguments kept, after a 0600 backup; and for Gemini CLI and Copilot CLI on
Windows the command is left byte-identical, creates no backup, and is reported
with its vanished path, the variable name `CREWRIG_USAGE_ROOT` and the reason
that writing the prefix is unusable on Windows PowerShell 5.1 (row 37c), and no
value is printed.

**Scenario:** A conforming row 37e without a guarded-form result does not wire
a Windows statusline

Given row 37e recording `cmd.exe` and `cmd-no-grouping` for Antigravity CLI's
`statusLine.command` with the planted-binary result and no guarded-form
result, the constant's entry carrying the same values with the status
`conforming`, and a Windows checkout at `C:/Users/ana/crewrig` (then another
at `C:/Users/Ana Diaz/crewrig`)
When setup is asked for the Antigravity CLI `statusLine.command`, for a fresh
enable and for a configuration that already holds a statusline command
Then the module produces no command line, setup writes neither
`statusLine.command` nor `<usage root>/state/antigravity-statusline.json`,
creates no backup and leaves the existing command byte-identical; the single
diagnostic says that the bare `node` of the command resolves from the directory
the user starts Antigravity CLI in, before `PATH`, and names #1392, and it is
the same diagnostic for both paths, without naming the space; the refusal is
reported as a parity gap with its evidence in `docs/cli-matrix.md`; the
Antigravity CLI hooks surface and the other three CLIs keep the command lines of
requirement 16; and macOS and Linux still receive their `statusLine.command`.

**Scenario:** The planted-binary case pins the reason of the refusal

Given a `windows-latest` job, a temporary directory holding a `node.cmd` that
only appends a line to a file under another temporary directory, and the bare
`node <abs> <args>` text of requirement 16(c) used as a fixture and never
produced by the module for this surface
When the job runs that text through the invocation row 37e records — `cmd /c`
with the whole command wrapped in one pair of quotes and each inner `"` escaped
as `\"` — with the temporary directory as working directory
Then the planted `node.cmd` runs and the real `node` does not; and when the
planted one does not run, the job fails naming the premise of the refusal, so
the refusal is revisited instead of staying on an outdated premise.

**Scenario:** An entry without the planted-binary result is unmeasured

Given a constant whose Windows Antigravity `statusLine.command` entry has the
status `contradicting` (then `conforming`) and records no planted-binary result
When setup is asked for that `statusLine.command`, and when the guard test runs
Then the module produces no command line and reports the diagnostic that the
surface is unmeasured, not the recorded-shape one and not the
working-directory-lookup one, and the guard test fails naming the missing
planted-binary result.

**Scenario:** A measured guarded form wires the Windows statusline

Given row 37e and the constant's entry, `conforming`, carrying the bare
planted-binary result of requirement 31 and a guarded-form result recording
that the real `node` ran and the planted one did not, with no prior status line
(then one prior command `mytool --brief`), and a Windows checkout at
`C:/Users/ana/crewrig`
When setup is asked for the Antigravity CLI `statusLine.command`, for a fresh
enable
Then setup writes the command
`set NoDefaultCurrentDirectoryInExePath=1&& node C:/Users/ana/crewrig/hooks/antigravity-statusline-shim.ts`
to `statusLine.command` and records it as `installedStatusLineCommand` in the
marker, after a 0600 backup. With the prior command, setup's message also says
that `mytool --brief` now runs with the current-directory lookup disabled. A
second run, answering `keep`, writes nothing and creates no backup. Answering
`remove` restores the prior command.

**Scenario:** A path with a space is refused by the path for the statusline

Given the entry of the previous scenario and a Windows checkout at
`C:/Users/Ana Diaz/crewrig`
When setup is asked for the Antigravity CLI `statusLine.command`
Then the module produces no command line and reports the diagnostic of
requirement 17 naming the whitespace and the path, not a statusline diagnostic
of requirement 32. Setup writes nothing and creates no backup. The case is the
parity gap of requirement 17 recorded in `docs/cli-matrix.md`.

**Scenario:** An entry without a guarded-form result keeps the lookup refusal

Given row 37e and the entry, `conforming`, carrying the bare planted-binary
result and no guarded-form result, as the release branch recorded them before
the guarded form was implemented
When setup is asked for a Windows `statusLine.command`, from
`C:/Users/ana/crewrig` and from `C:/Users/Ana Diaz/crewrig`
Then the module produces no command line and reports, for both paths, the
single working-directory-lookup diagnostic of requirement 32(c) naming #1392.

**Scenario:** A guarded form that does not hold is refused

Given an entry whose guarded-form result records that the planted binary ran
When setup is asked for a Windows `statusLine.command`
Then the module produces no command line and reports the single diagnostic of
requirement 32(d), saying that the recorded measurement found the guarded form
hijacked and naming #1392. Setup writes nothing.

**Scenario:** Only the framework's own guarded prefix is recognised

Given a marker whose `installedStatusLineCommand` equals the current
`statusLine.command`, and that command being, in turn,
`set FOO=1&& node C:/repo/hooks/antigravity-statusline-shim.ts`,
`set NoDefaultCurrentDirectoryInExePath=1 && node C:/repo/hooks/antigravity-statusline-shim.ts`
and
`set NoDefaultCurrentDirectoryInExePath=1&& node C:/repo/hooks/antigravity-statusline-shim.ts`
When setup runs with `keep`
Then the first two are left byte-identical and reported as an unrecognised
shape, and the third is kept as the direct form, with nothing written in any of
the three cases. And when the usage-capture signature of requirement 20, in
both twins, is given
`set NoDefaultCurrentDirectoryInExePath=1&& node "/repo/hooks/usage-capture.ts" claude-code Stop`,
it rejects it. When the signature is given
`NoDefaultCurrentDirectoryInExePath=1 node "/repo/hooks/usage-capture.ts" claude-code Stop`,
it still recognises it, under the POSIX `NAME=value` grammar that the
environment-assignment paragraph of requirement 19 leaves unchanged.

**Scenario:** A framework statusline in the bare form is upgraded on Windows

Given a Windows `statusLine.command` equal to the marker's
`installedStatusLineCommand` and reading
`node C:/Users/ana/crewrig/hooks/antigravity-statusline-shim.ts`, and an entry
under which requirement 32(e) applies
When setup runs with `keep`
Then the command is rewritten to the guarded form in the three ordered writes
of requirement 19, after a 0600 backup, and the rewrite is reported. Under an
entry where requirement 32(e) does not apply, the command is left byte-identical
and reported with the statusline diagnostic of requirement 32.

**Scenario:** The hooks surface receives the guarded form once row 37f exists

Given row 37f and the constant's Antigravity CLI hooks entry, `conforming`,
carrying the bare planted-binary result and a guarded-form result recording
that the real `node` ran, and a descriptor registered by a later row (the
fixture descriptor of requirement 25 in this ticket's tests)
When the module is asked for that descriptor's Antigravity CLI hooks command
line on Windows, from `C:/Users/ana/crewrig` (then from
`C:/Users/Ana Diaz/crewrig`)
Then it produces `set NoDefaultCurrentDirectoryInExePath=1&& node <abs> <args>`
with the path unquoted and in forward slashes, and from the path with a space
it refuses with the diagnostic of requirement 17 naming the whitespace. When
the hooks entry carries no guarded-form result instead, the module produces
the bare form of requirement 16(c), and the guard test fails, because row 37f
carries a result that the entry does not.

**Scenario:** The guarded prefix is recognised on a hooks descriptor

Given the hooks entry in state (e) of requirement 32, and a Windows Antigravity
CLI `hooks.json` holding two entries for the fixture descriptor of requirement
25: the command the module produces for it,
`set NoDefaultCurrentDirectoryInExePath=1&& node C:/repo/hooks/<fixture>.ts <args>`,
and the same text with a space before `&&`
When setup runs over that file with `keep` (then with `remove`)
Then, with `keep`, the first entry is kept as the direct form and the second
is left byte-identical and reported as an unrecognised shape, with nothing
written and no backup created. With `remove`, the first entry is deleted after
a 0600 backup and the second is left byte-identical.

**Scenario:** A mixed guarded-form result is hijacked

Given a statusline entry, `conforming`, carrying the bare planted-binary result
and a guarded-form result whose `node.cmd` and `node.bat` plants were bypassed
but whose `node.exe` plant ran
When setup is asked for a Windows `statusLine.command`
Then the entry is in state (d) of requirement 32, and the module refuses with
that state's diagnostic.

**Scenario:** macOS and Linux are untouched

Given the entry of the first scenario and a checkout on macOS (then Linux)
When setup is asked for the Antigravity CLI `statusLine.command`
Then it writes `node "<abs>/hooks/antigravity-statusline-shim.ts"` as before,
without the guarded prefix.

**Scenario:** The accepted gap is documented

Given a checkout that holds the implementation of requirement 39
When a reader opens `docs/usage-capture.md` → *Exit status and blocking*
Then it states, for Claude Code, Gemini CLI and Copilot CLI, what the user sees
of the diagnostic of requirement 12 as measured on 2026-10-01, calls that an
accepted gap while no third-party package is imported, cites ticket #1398, and
states the obligation of requirement 38. Row 8c of `docs/cli-matrix.md` and one
`[GAP]` entry under *Parity gaps* say the same and point to that section.

**Scenario:** A third-party import that leaves Copilot CLI silent is incomplete

Given a pull request that makes a module loaded by `hooks/usage-capture.ts`
import a third-party package
And its diff leaves the Copilot CLI diagnostic in `~/.copilot/logs/` only, with
no *Parity gaps* entry giving evidence that no user-facing surface exists
When it is reviewed
Then requirement 38(a) is unmet and the review records it.

**Scenario:** The Gemini CLI repetition is bounded

Given the change of requirement 38 and a Gemini CLI turn whose reply streams in
three chunks, with the added package unresolvable
When the turn ends
Then the user has seen the diagnostic at most once in that turn, and the model's
response is kept.

**Scenario:** A change without a third-party import is not bound

Given a pull request that edits `hooks/usage-capture.ts` but adds no
third-party import to it or to any module it loads
When it is reviewed
Then requirement 38 does not apply, and requirement 37's gap stays accepted.

**Scenario:** The usage-capture entries do their work from the archive, under every hostile ancestor

Given the archive built by the release builder from its manifest and extracted
under a version directory, so that its root `package.json` is the module root
of spec 0315 requirement 11 and the files of requirement 41 are present, with
the real `hook-run.ts`, not a stub
And an ancestor of the version directory whose `package.json` declares
`"commonjs"`, then `"module"`, then no `type`, then is absent
And Node.js 24.0.0 and the current Node.js 24 release, started with no flag and
no environment variable, and `CREWRIG_USAGE_ROOT` naming an empty temporary
directory
When `usage-capture.ts claude-code Stop` runs with the payload of a Claude Code
transcript fixture that has no stamp, and then runs again with the same payload
And the shim runs with a marker file naming a prior status-line command that
prints a known line
Then every run exits zero and writes zero bytes to standard error
And the first `usage-capture.ts` run wrote the journal records of that
transcript and its stamp under the usage root, the second wrote no new record
(the stamp is current, the capture graph is not loaded), and the shim printed
the prior command's known line.

**Scenario:** The same entries on the checkout keep their behaviour

Given the repository checkout, whose root `package.json` has no `"type"` field
When the previous scenario's runs are repeated there, and the scenarios "A
healthy run is silent on an unmodified Node.js" and "A Windows-style escaped
path takes the fast path" run
Then they pass unchanged, with the same records, and no
`MODULE_TYPELESS_PACKAGE_JSON` warning is printed for an entry file.

**Scenario:** The old form is detected, not only forbidden

Given an edit to `hooks/usage-capture.ts` or
`hooks/antigravity-statusline-shim.ts` that reaches a built-in or `cursor.js`
with `require(...)`, or reads `__filename`, or a missing scope file of
requirement 41(a), or an ECMAScript file put back under `scripts/lib/usage-capture/`
When the archive scenario above runs
Then the entry still exits zero with empty streams, but no journal record is
written (and the shim does not print the prior command's line), so the
scenario fails, and the closure test of requirement 41(c) fails too.

**Scenario:** The transcript hook reaches its daemon call from the archive

Given the extracted archive of the first scenario, an ancestor of each of its
four types, and `MEMPALACE_TRANSCRIPT_ENABLED=1` with a `HOME` that holds no
daemon token file
When `mempalace-transcript.ts claude-code` runs with the payload
`{"hook_event_name":"UserPromptSubmit","prompt":"hello"}`
Then it exits zero and writes to standard error the two lines it writes in the
checkout (`DAEMON_UNREACHABLE: token file not found at …` and
`mempalace-transcript: FAILED to persist user-prompt (rc=4):` followed by a space). Both lines
reach standard error only if `daemon.ts` and `token.ts` loaded
`scripts/lib/usage-store/mcp.js`. The silent exit of the module-root run
without the scope files is the failure this scenario detects.

**Scenario:** The worktree guard decides from the archive

Given the extracted archive of the first scenario, an ancestor of each of its
four types, and a git repository with a ticket worktree under `.worktrees/T-1`
When `worktree-git-guard.ts claude` receives a payload whose command is
`git reset --hard` and whose `cwd` is that worktree, first with no claim
directory for `T-1`, then with one
Then the first run exits 1 with the refusal line on standard error and the
second exits 0 with no output, the same as in the checkout. The second
result is the one a failed `import()` of `claim-state.ts` cannot give, since
the guard refuses once it has identified the ticket and the import fails.

**Scenario:** The type declaration files do not trip the scope test

Given the repository at the state of requirement 41(b), with the four `.d.ts`
files named there present beneath `scripts/lib/usage-capture/` and
`scripts/lib/usage-store/` (the release archive ships them too, under the two
`commonjs` scope files)
When `scripts/tests/usage-archive-scopes.test.ts` runs, including the closure
test of requirement 41(c)
Then it passes, because no hook script reaches a `.d.ts` file through the
specifier closure
And putting a `.js` or `.ts` file with `import`/`export` syntax (such as the old
`hook-run.ts`) back beneath either directory, reached from a hook script, still
makes it fail with a finding that names the file and says its scope is not the
archive root.

## Out of scope

- `hooks/worktree-git-guard.sh`, `hooks/mempalace-transcript.sh` and the
  `hooks/*-transcript-hooks.json` manifests: rows C2 and C3. This spec builds
  the rewrite they reuse but registers no descriptor for them.
- Migrating `scripts/setup-*-interactive.sh` (row F), `scripts/lib/common.sh`,
  or retiring `scripts/lib/usage-capture-optin.sh` and `scripts/lib/gemini-settings.sh`;
  the latter is touched only if the rewrite needs it, and its merge already
  preserves hooks it does not own.
- Migrating the Bash tests named in requirement 29 (a later pull request,
  parent requirement 13), and migrating `scripts/lib/usage-headless.sh`,
  `scripts/usage-backfill.sh` or any other usage script.
- The capture adapters, the usage-record schema, the storage boundary, the
  Antigravity adapter and the wording or flow of the opt-in questions.
- Windows service management (row D), the symbolic-link fallback (row E), and
  re-measuring rows 37–37d, which stand as measured by sub-spec B.
- Making a hook work when `node` is missing or older than 24 at fire time; the
  floor is checked at setup (requirement 24) and the residual is documented
  (requirement 30).
- Windows behaviour of any CLI on a checkout path that a shipped interpreter
  cannot parse beyond refusing it (requirement 17).
- Node.js version management on the user's machine.
- An assignment placed after `env`, as in
  `env NAME=value bash "<abs>/hooks/usage-capture.sh" <cli-id> <Event>`: the
  signature of requirement 20 accepts assignments only before `env`, so that
  command is not recognised as a capture command, and the environment-assignment
  paragraph of requirement 19 neither widens the signature nor gives that form
  any treatment. Widening a positive signature that the Bash library and the
  TypeScript module share, and their fixture corpus, is a change to requirement
  20 for a later amendment to decide.
- Choosing, among several capture commands registered on one event, the one
  that carries an environment assignment: the live-path rule of spec 0211
  requirement 11 (requirement 22) is unchanged by the environment-assignment
  paragraph of requirement 19. It decides by the liveness of the registered path
  alone, so a duplicate that carries an assignment can still lose to one that
  carries none. Noted here so the gap is a recorded decision, not a silent one;
  a later amendment may close it.
- Any delta of spec 0215 that a form with an intermediate entry point would
  need. Requirement 16(c) sets the safe form of the Windows Antigravity CLI
  `statusLine.command` to the guarded form, which needs none. The rejected
  alternatives are recorded in an item below.
- Wiring the Antigravity CLI hooks surface, the work of rows C2 and C3: their
  descriptors, their entries in `hooks.json` and their setup flow. This spec
  sets the form that surface receives on Windows, its measurement record and
  its guard test (requirement 33). C2 and C3 consume that form through the
  module and do not redefine it.
- Reading, setting or unsetting the Windows
  `NoDefaultCurrentDirectoryInExePath` policy. The refusal does not depend on
  it: it is unconditional for the triple, decided from the constant alone, and
  setup changes no machine policy. The guarded prefix sets the variable only in
  the environment of the `cmd.exe` process that Antigravity CLI starts for each
  draw.
- Alternatives rejected for the safe form, recorded so the choice is a
  decision:
  - (A) An absolute interpreter path in its 8.3 short form, needed because a
    quoted spaced path does not launch under this wrapper (row 37e, Q0). 8.3
    names can be disabled per volume. The path would also be pinned at setup,
    so it breaks as soon as nvm-windows, volta or fnm switches the active
    Node.js.
  - (C) A generated `.cmd` shim at a fixed absolute path. It needs a delta of
    spec 0215 (requirements 1 and 15), since it adds an intermediate entry
    point. The shim's own path must contain no space. `C:\ProgramData` would be
    a new surface where a file could be planted. A naive shim that calls a bare
    `node` is itself hijacked: only `%~$PATH:` resolution protects it.
  - (D)+(A) The guarded form with an 8.3 fallback: two code paths for a risk
    that the measurement of the guarded form removes.
- Planting `node.exe`, or a candidate other than `node.cmd` and `node.bat`, in
  the `windows-latest` job of requirement 28(b). The CI leg plants those two
  text scripts only, and the bare-node control of (b3) plants `node.cmd` only.
  The wider coverage stays with the exploratory pre-check and the recorded
  measurement, as caveats of requirement 31 state.

## Open questions

None. Choices the design inputs left to this spec were decided above and marked
as deviations or verification duties: the exit status of requirement 12, the
initial budgets of requirement 15, the refusal rules of requirements 17, 18 and
24, and the fate of `cli.js` (the plan's choice, requirement 3). The parent's
example form `node "<path>/<script>.ts"` (requirement 15) is quoted for four of
the five shapes and unquoted for Antigravity CLI's hooks surface on Windows
because row 37b measured that `cmd.exe` does not group a double-quoted argument
(its statusline surface follows row 37e, requirements 16 to 18); the invariant
of the parent — a direct `node` command line with no dispatcher, no flag — holds,
including for the silence mechanism of requirement 5, which needs no change of
that form, and no delta of spec 0215 is needed.
