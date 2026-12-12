---
id: "0319"
slug: launcher-runtime-command-families
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2236
version: 1.0.0
---

# Launcher command families for the runtime operations of fork mode (P-commands, WP14 of epic 1822)

## Intent

A colleague of an organization repository, who has the launcher, the pinned framework version and no checkout of the framework, can operate the same machine-level services that a fork user operates with `task`: look after the shared MemPalace daemon (diagnose it, switch every assistant to it, rotate its token, repair, restart and remove it), register the Playwright MCP server, import the history of the four assistants and prune old transcripts, record and read usage and its reports, and check the shell for aliases that stop an agent. They do it through a few command families of the launcher, with no `task` and no `Taskfile.yml`. A user behind a corporate certificate authority sets `CREWRIG_TLS_CA` and `setup` and `update` honour it as they do in a checkout. Every message and every shipped instruction that told a user to run a `task` target or a repository script now tells an organization user a command that exists for them, and keeps telling a fork user the `task` form. No command writes into the read-only version cache or into the organization directory, no secret reaches a command line, a log or a child process that does not need it, and no text that comes from outside the framework can move or hide a line on the user's terminal.

## Requirements

Parent specs: `specs/0288-distribution-model.md` (with its deltas up to delta-05: R32 packages, R33 matrix, R34 exclusions, R35 design constraints, R36 mode-B verification), `specs/0314-org-template-launcher-pin-init.md` and `specs/0315-org-build-setup-update-commands.md` (with its deltas up to delta-10; delta-12 amends it for this spec). Wherever this spec is silent, 0314 R1 to R11 govern the launcher and 0315 R1 to R4, R10 to R12 apply unchanged. Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11. This spec, like every parity spec, lands on `release/1822-distribution` only (0288 R16, R32).

Shared definitions. The **launcher form** of a command is `node crewrig <family> <subcommand> [arguments...]`, run from the organization directory, where the launcher file sits (0315 R9). The **task form** is the `task <target>` or `node scripts/<name>.ts` of a checkout of the framework (the fork mode of the matrix). The **version root** is as in 0315. A **module** is the code under the version root that a subcommand runs; the modules already exist and already serve the task form, so this spec adds a dispatch, an environment policy, an output rule and a shipped-content rule around them and changes none of their behaviour except where a requirement below says so.

1. **R1 (four families, one dispatch; 0288 R35 b).** The framework entry point SHALL serve the commands `mempalace`, `history`, `usage` and `machine`, in addition to `init`, `build`, `setup` and `update`, and SHALL keep refusing every other command, and an invocation with no command, with exit code 2 and its own message that lists the commands. The launcher SHALL NOT change (0314 R5). The families are named for what they act on: `mempalace` the shared memory service, `history` the transcripts of the four assistants, `usage` the usage records, `machine` two checks and registrations that act on the user's machine and fit no other family. No other command, family or alias SHALL be added by this spec, and no subcommand SHALL exist for a `task` target that R2 does not map.
2. **R2 (the closed subcommand table).** Each family SHALL accept exactly the subcommands of the table, each mapped to the task form it replaces, and SHALL refuse any other subcommand, a missing subcommand, and `--org-dir` (these commands act on the machine, not on an organization directory; the exception that a later spec may name for one subcommand is stated in R3) with exit code 2 and a message that lists what is accepted; the refusal writes nothing. The table is the inventory of this work package: a task target of the rows named in the matrix that the table does not map is a gap of this spec and SHALL be added by a delta-spec before its row is flipped.

   | Launcher form | Task form it replaces | Arguments the family accepts |
   |---|---|---|
   | `mempalace doctor` | `task mempalace:doctor` | none |
   | `mempalace status` | `task mempalace:status` | none |
   | `mempalace switch-http` | `task mempalace:switch-http` | none |
   | `mempalace rotate-token` | `task mempalace:rotate-token` (`switch-mempalace-http.ts --rotate`) | none; `--rotate` and `-r` are refused on `switch-http`, so one spelling exists |
   | `mempalace repair` | `task mempalace:repair` | none, `--restore-backup` or `--reset-none` (at most one) |
   | `mempalace stop` | `task mempalace:stop` | none |
   | `mempalace uninstall-daemon` | `task mempalace:uninstall-daemon` | none |
   | `history import <cli>` | `task import-<cli>-history` | `<cli>` one of `claude`, `gemini`, `copilot`, `antigravity`; no option; interactive (two yes/no questions on standard input, which the family leaves inherited; an end of input is never consent) |
   | `history prune` | `task prune-transcripts` | `--days <n>`, `--apply`, `--project <name>`, `--help`, as the module reads them |
   | `usage query` | `task usage:query` | forwarded to the module (`--session`, `--period`, `--cli`, `--task-key`, `--rollup`, `--combined` and the others of `docs/usage-storage.md`) |
   | `usage price` | `task usage:price` | forwarded (`--period`, `--cli`, `--currency`, `--as-of-today`, `--rollup`, `--refresh-pricelist`, `--refresh-fx`, `--cross-check`, `--sha`, `--fx-mirror`) |
   | `usage task <set\|show\|clear>` | `task usage:task`, `node scripts/usage-task.ts` | forwarded after the verb (`--channel`, `--task-key`, `--asset`, `--session`) |
   | `usage attribute <add\|list\|explain>` | `task usage:attribute` | forwarded after the verb |
   | `usage prune` | `task usage:prune` | forwarded (`<cli> <YYYY-MM> [--force \| --unprune]`) |
   | `usage inventory [list\|delete]` | `task usage:inventory` | forwarded |
   | `usage mirror` | `task usage:mirror` | forwarded (`--reconcile`) |
   | `usage drain` | `task usage:drain` | none |
   | `usage dashboard [serve\|report]` | `task usage:dashboard`, `usage:dashboard:serve`, `usage:dashboard:report` | forwarded (filters, `--out`, `--port`, `--json`); no verb means the page |
   | `usage backfill` | `task usage:backfill` | forwarded (`--reset-cursors`) |
   | `machine playwright-mcp` | `task setup:playwright-mcp` | none |
   | `machine doctor-shell` | `task doctor-shell` | `--strict` |

   A subcommand whose arguments the table says are forwarded passes them, as an argument vector and never through a shell, to the module that reads them; the family SHALL refuse, before it runs any module and with exit code 2 (R4), an option the subcommand does not accept, an option with a missing value and a repeated option that the module reads once, judged against a closed option set per subcommand that the implementation derives from the module's own usage text and pins with a test per subcommand. A usage error is therefore `2` on every subcommand of the family, `usage price` included, and a later spec that gives `usage price` more options (spec 0320 R14) keeps that code unless a delta of this spec changes it. A subcommand whose arguments are `none`, or a closed set, SHALL be refused by the family with exit code 2 on any other argument.
3. **R3 (mode B runs from the archive alone).** Every subcommand of R2 SHALL run from the version root of the pinned archive, with no `task`, no `Taskfile.yml`, no checkout, no `node_modules` of the framework and no file of the organization directory. The family SHALL load or start only files that the manifest ships (R12), SHALL start any child Node.js process from the version root with the current Node.js executable and an argument vector (`shell: false`), and SHALL NOT read the configuration of the organization directory, that is `crewrig.config.toml`, `crewrig.pin.json`, `config/`, `artifacts/` or any other file of it: the launcher has already resolved the version from the pin (0314 R7 to R9). The one thing a subcommand MAY derive from the directory it is run in is the checkout identity that the usage modules already use to key a declaration's scope and a record's wing (the nearest ancestor holding `.git`, and `git rev-parse --git-common-dir` run there, which reads no file's content and writes nothing); that identity is wanted, since the launcher form runs from the organization directory. A later spec or delta of this family MAY name an exception for one subcommand and one named file of the organization directory (spec 0320 R14 does so for `usage price` and `model-prices.org.json`); without such a naming the rule holds, and an exception does not widen R5, which still forbids every write there. Where a subcommand needs a value that fork mode reads from the checkout, it SHALL read it from the version root (for example the MemPalace pin of `scripts/lib/mempalace-pin.json`) and the home of the user.
4. **R4 (exit codes).** Each subcommand SHALL exit with exactly one of: `0` success; `1` any failure other than a usage error, which includes a report that finds a divergence or a warning where the task form exits non-zero (`mempalace doctor`, `mempalace status`, `machine doctor-shell --strict`), and an unsupported operating system; `2` a usage error (R1, R2, including the refusals of arguments that R2 says the family makes before it runs a module). A code that a module or a child process ends with, other than 0, SHALL be reported as `1`, so that no code from 10 to 14 ever comes from these commands (0315 R3, 0314 R10). Every failure SHALL print one message that names the file, path, service or step at fault and SHALL NOT print a credential, a signed query string or a stack trace.
5. **R5 (the version cache and the organization directory are read-only).** No subcommand SHALL create, modify or delete any file beneath `~/.crewrig/versions/` or beneath the organization directory, and none SHALL modify `crewrig.pin.json` or `crewrig.config.toml`. The `.git` metadata of the organization directory is not a file of the directory for the test of this rule (R14 compares the working tree). The files that a subcommand writes are those that the task form writes, all under the user's home or at an explicit user-given path: the service unit and launcher of the shared daemon and their backups, the configuration files of the four assistants (`mempalace switch-http`, `rotate-token`, `repair`, `machine playwright-mcp`), `~/.crewrig/` (the usage root, the token files, the trust file), and the output file of `usage dashboard --out`. A `--out` path that resolves, once symbolic links in its existing ancestors are resolved, to a place beneath the version cache SHALL be refused with exit code 1 and a message that names the path, before anything is written. A path baked into a file the subcommand writes (the daemon launcher's repository path, the wrapper path of the Playwright entry) SHALL name the version root of the running version; a later `update` leaves the old placement naming the previous cached directory, which no command deletes (0315 R12), and a later run of `mempalace status` SHALL report the drift as it reports any other, naming the command that converges it (`mempalace switch-http`, `machine playwright-mcp` or `node crewrig setup --cli <name>`, in launcher form).
6. **R6 (environment policy per family).** Before any module is loaded, and so before any child process inherits the environment, the entry SHALL remove from its environment every variable of the classes of 0315 delta-01 R12 (every `CREWRIG_*` other than `CREWRIG_RELEASE_BASE_URL`; every `MEMPALACE_*`; `MCP_DAEMON_REPLACE_DEADLINE`) except the variables that the table below allows for the family being run; the family is read from the first argument of the entry, and an unknown command keeps stripping every class. The table is closed and changes only by a delta of this spec. `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `HOME`, `USERPROFILE`, `PATH`, the temporary-directory variables and the standard variables of the assistants' own sessions are not in these classes and are unaffected.

   | Family | Variables passed through | Why |
   |---|---|---|
   | `mempalace`, `history` | the six of delta-01 R12 (`MEMPALACE_MCP_HOST`, `MEMPALACE_MCP_PORT`, `MEMPALACE_CHROMA_HOST`, `MEMPALACE_CHROMA_PORT`, `MEMPALACE_PALACE_PATH`, `MEMPALACE_PYTHON`) | documented settings that `setup` wrote into the service and that the hooks and the wrapper read again at run time, so that a command that stripped one would act on another endpoint than the daemon serves (the argument of delta-01 R12) |
   | `usage` | exactly these, one decision each: `CREWRIG_USAGE_ROOT`, `CREWRIG_USAGE_OFFLINE`, `CREWRIG_USAGE_WING`, `CREWRIG_USAGE_ALLOW_PRUNED`, `CREWRIG_USAGE_MIRROR`, `CREWRIG_USAGE_MIRROR_BACKOFF_MS`, `CREWRIG_USAGE_MIRROR_LOCK_STALE_MS`, `CREWRIG_USAGE_MIRROR_WAIT_MS`, `CREWRIG_USAGE_MIRROR_TOOL_ERROR_BREAKER`, `CREWRIG_USAGE_DRAIN_BUDGET_MS`, `CREWRIG_USAGE_DRAIN_LOCK_STALE_MS`, `CREWRIG_USAGE_TMP_STALE_MS`, `CREWRIG_USAGE_INVENTORY_CONCURRENCY`, `CREWRIG_SESSION_ID`, `CREWRIG_TASK_DECLARATION_TTL_MS`, and the six of delta-01 R12 | each is a user setting that a `usage` subcommand reads at run time: `CREWRIG_SESSION_ID` selects the session scope of `usage task`, the Session Start call of every organization session (R11), and stripped it would silently land a declaration in project scope; the capture hooks read `CREWRIG_USAGE_ROOT` and `CREWRIG_USAGE_WING` at run time, so the reports and the backfill must read the same values; the mirror, drain, inventory, prune and backfill reach MemPalace and the spool |
   | `machine` | none | neither subcommand reads a user setting of these classes |

   The variables stripped for every family, because they are test seams or secrets and not user settings, are: every `CREWRIG_TEST_*`; `MEMPALACE_MCP_EVICT_CMD`, `MEMPALACE_MCP_EXPECTED_PID`, `MEMPALACE_MCP_LISTENER_PID`, `MEMPALACE_MCP_LABEL`, `MEMPALACE_MCP_UNIT`, `MEMPALACE_MCP_LAUNCHER_PATH`, `MEMPALACE_TLS_EXEC_PATH`; `MCP_DAEMON_REPLACE_DEADLINE`; and the two secrets `MEMPALACE_MCP_HTTP_TOKEN` and `MEMPALACE_MCP_TOKEN_FILE`, which the daemon reads in its own environment: the token a subcommand uses SHALL come from the owner-only file that the service modules own and SHALL NOT come from the environment of the command. A variable of the allowlist that is unset or empty leaves the default behaviour. For the `usage` family the closed stripped list is: `CREWRIG_USAGE_CAPTURE_TEST` and `CREWRIG_USAGE_CAPTURE_CLI` (the test-only override of the capture hook, which runs the script that the second names); `CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD` (it loosens the guard on a wide `usage inventory delete`, a destructive guard that the command line, `--commit` with `--confirm-count`, already lets the user pass deliberately, so the environment SHALL NOT loosen it); `CREWRIG_TASK` and `CREWRIG_FORGE_HOSTS` (read by the capture hooks in the assistant's own environment; no subcommand reads them, and a backfill that read `CREWRIG_TASK` would stamp history with the task of the moment); `CREWRIG_TEST_*` (every name with that prefix) and `CREWRIG_TLS_CA`. This stripped list is closed: at run time every `CREWRIG_*` variable outside the allowed list is stripped, as the first paragraph of this requirement says, but the drift check below counts only the names written in the two lists, so a name it finds that is in neither fails it. The allowed list and the stripped list of this family SHALL be tested by a drift check, not by a reading of the documents: the test collects every `CREWRIG_[A-Z0-9_]+` name in `docs/usage-storage.md`, `docs/usage-attribution.md`, `docs/usage-organization.md` and `docs/usage-pricing.md` and in the source of the module trees that the `usage` subcommands run, and fails when a name is in neither the allowed list nor the stripped list, so that a newly documented or newly read variable fails the test until a delta of this spec places it. `CREWRIG_TLS_CA` is stripped for every family (R10). This replaces nothing in 0315 R12 for `build`, `setup` and `update` except what delta-12 amends. With `CREWRIG_USAGE_ROOT` set, `setup` keeps writing the Antigravity status-line marker under the default usage root (0315 delta-01, accepted limit): this spec does not change `setup`'s handling of that variable.
7. **R7 (no secret reaches a command line, a log or an unrelated process).** No subcommand SHALL place in an argument vector, in a line written to standard output or standard error, in a file that the task form does not already write it to, or in the environment of a child process: the bearer token of the shared daemon or any part of it, the content of a token file, the content of a transcript, the content of the certificate file named by `CREWRIG_TLS_CA` under `setup` and `update` (R10; only its path may be printed), or the value of a header or `env` member of an assistant's configuration. `mempalace rotate-token` and `switch-http` SHALL keep the contract of spec 0176 (the token is minted and held in owner-only files; the registration of an assistant refers to the file or to the daemon, never carries the token in an argument vector), and `mempalace status` SHALL report whether authentication is enforced without printing the token. The token files SHALL keep the permissions that the service modules give them (owner-only), and a subcommand that finds a token file readable by another user SHALL say so and name the file without printing it. A transcript or usage record that a subcommand reads SHALL be read from a location the module derives from the user's home and its fixed per-assistant layout, never from a path given in an argument (`history import` accepts none), and its content SHALL be passed only to the MemPalace tool that mines it, by file path, never on a command line.
8. **R8 (terminal-safe output).** Every line that a subcommand writes and that carries a string from outside the framework's own text SHALL have each character of U+0000 to U+001F other than the terminating line feed, U+007F and U+0080 to U+009F written as `\x` followed by two lower-case hexadecimal digits, and each bidirectional control character (U+202A to U+202E and U+2066 to U+2069) written as `\u` followed by four lower-case hexadecimal digits, so that no printed line holds a character that a terminal acts on or that reorders it (0315 delta-09 R44, extended to these surfaces). The strings that count as coming from outside are a path, a file name, a project name, a transcript or session identifier, a configuration key or value of an assistant, an environment value, and the text of an error of the operating system, of a child process or of a library. The family SHALL achieve this for the modules it runs, whether they run in the process or in a child, by writing their standard output and standard error through one writer, so that a module need not be changed to be covered. The classification is per stream and per subcommand, never by parsing a line, since a project name can shape a line: the JSON lines are the standard output of `usage query` and of `usage price` (both always write JSON lines), and the standard output of `usage inventory` and of `usage dashboard report` when `--json` is given; `usage price` has no `--json` option. Every line on standard error, of every subcommand, and every other line on standard output is text. On those lines the writer SHALL write every character of the classes above, DEL, C1 and the bidirectional controls included, as the JSON escape `\u` followed by four lower-case hexadecimal digits, which inside a string literal parses back to the same value and, unlike `\x`, is valid JSON; the document stays one valid JSON document whose parsed value is unchanged, and no other byte changes. Every other line is text and uses `\x` and `\u` as stated first, so no line takes both forms. A prompt that a subcommand writes without a terminating line feed is flushed as it is written and escaped like any line. The HTML page of `usage dashboard` is a file, not a terminal line, and stays under its own spec.
9. **R9 (absent input has a defined result, with the permitted route; 0288 R35 e).** Where the capability a subcommand acts on is not installed or has no data, the subcommand SHALL say so in one line that names what is absent and the launcher-form command that provides it, and SHALL exit with the code the task form exits with (R4 maps it): MemPalace not installed or the daemon not installed (`doctor`, `status`, `stop`, `uninstall-daemon`: the route is `node crewrig setup --cli <name>`, which owns the install offer, matrix row `mempalace-install`); no transcript of an assistant on the machine (`history import <cli>`: exits 0 and says that nothing was found, as the task form does); no usage record (`usage query` and the reports: an empty result, exit 0); no pinned price list (`usage price`, `usage dashboard`: the message names `node crewrig usage price --refresh-pricelist`); an assistant whose CLI is not installed (`machine playwright-mcp`: that assistant is skipped with one line, the others are registered). A subcommand SHALL NOT create the thing it found absent unless the task form does.
10. **R10 (`CREWRIG_TLS_CA` is honoured by `setup` and `update`; row `tls-ca`).** `CREWRIG_TLS_CA` SHALL be read by `node crewrig setup` and by the run that `node crewrig update` starts, exactly as the TLS step of fork mode reads it (`scripts/lib/setup/tls-detect.ts`: the variable counts as a custom-trust context and as a candidate bundle after the standard bundle variables), so that a user behind a corporate authority sets `CREWRIG_TLS_CA` in the launcher form as in the task form and gets the offer and the trust file `~/.crewrig/tls-env.sh` that the MCP servers and the supervised daemon read at run time through the wrapper `scripts/tls-exec.ts`. That is the whole of the variable's effect in the checkout, and so it is here: no subcommand of R2 reads `CREWRIG_TLS_CA` (R6 strips it for every family), because in the task form none of them does either (the price list and exchange-rate fetches of `usage` run in a bare Node.js process that reads `NODE_EXTRA_CA_CERTS` at start only; `machine playwright-mcp` starts no network tool, and the `npx` it registers runs later through the wrapper). A user who needs a custom authority for those fetches sets `NODE_EXTRA_CA_CERTS` before the command, as in the task form, and the families leave that variable and `SSL_CERT_FILE` unaffected. The value SHALL be used only as a path: it SHALL be a non-empty string with no character of U+0000 to U+001F, U+007F, U+0080 to U+009F or a bidirectional control character, naming a regular file that the user can read; a value that is not, or a file that is not readable, SHALL be ignored with one warning line on standard error that names the variable and the defect (the value written as R8 states) and never the file's content, and SHALL NOT change the exit code. The file SHALL be opened for reading only and its content SHALL never be printed, copied or written elsewhere than by the existing writer of the trust file, which writes a path, quoted, never content. `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` keep their meaning and take precedence in the order of the TLS step. The download of the archive by the launcher itself, before the entry point exists, is not covered (open question 2).
11. **R11 (no dead instruction in mode B; row `dead-instructions`).** Every message that a module of the archive prints, and every instruction in a file of the archive, SHALL name only a command that exists where it runs. Where the archive's text or a message names a task form of the table of R2 or `node scripts/usage-task.ts`, it SHALL (a) in a file of the archive that is read by an assistant or a user (a rule, a system-context file, a skill or agent text, a reference), name both forms, the task form for a checkout of the framework and the launcher form for an organization repository, in the same sentence or list item, and (b) in a message printed by a module, name the form that exists where the module runs, decided by one shared function and not by a literal in each message: the launcher form when the root of the running version holds no `Taskfile.yml` (the archive ships none), the task form otherwise. The mapping from task form to launcher form is the table of R2. The patterns are exactly the task forms listed in the table of R2 (the targets themselves, such as `task mempalace:status` or `task usage:price`, never a glob over a prefix), with `task import-<cli>-history` expanded to `task import-claude-history`, `task import-gemini-history`, `task import-copilot-history` and `task import-antigravity-history`, and `node scripts/usage-task.ts`; a pattern matches a whole target, that is, only when the next character is not a letter, a digit, `-`, `_` or `:`, so that `task usage:dashboard` does not match inside `task usage:dashboard:serve`, which is its own pattern; so that a text that merely resembles one, such as `task usage:capture`, which is not a target, is not a match; fixtures under a directory named `evals` or `tests` that the archive may carry are outside the scan; the targets belong to the rows `mempalace-operations`, `usage-reporting`, `history-import`, `transcript-pruning`, `playwright-mcp` and `doctor-shell`; a task form of another row (for example `task harness-curate`, owned by `feedback-routing`, or a path absent from the archive, owned by `shipped-components-self-contained`) is neither made correct nor flagged by this requirement, and its own package decides. The instruction for the Session Start usage declaration in the core rules (`node scripts/usage-task.ts set --task-key <handoff_key> --channel protocol`, and the floor guard that precedes it) SHALL name, for an organization repository, `node crewrig usage task set --task-key <handoff_key> --channel protocol`, whose launcher enforces the Node.js floor itself (0314 R6); a bare `node scripts/...` form SHALL NOT remain as the only form in any shipped file. The edit of a shipped rule, system-context file or skill text carries the version bump of `AGENTS.md` → *Version Bump Convention*.
12. **R12 (archive content and its closure test).** The archive SHALL contain, in addition to what 0315 R10 and its deltas list, every file that the subcommands of R2 load at run time, and SHALL NOT contain `Taskfile.yml`, `taskfiles/` or any entry script `scripts/<name>.ts` that the family does not start. The implementation SHALL add to `scripts/lib/framework-release/manifest.txt` the module trees and files that are named for it in the plan and that the closure test (below) shows are loaded, among which the trees `scripts/lib/history-import`, `scripts/lib/usage-dashboard` and `scripts/lib/usage-price`, the Python helper of `history prune`, and the files `scripts/lib/usage-wrapper.ts`, `scripts/lib/usage-headless.ts`, `scripts/lib/usage-record-validator.js`, `scripts/lib/doctor-shell.ts` and the `scripts/lib/playwright-mcp*.ts` files. The manifest is the source of truth for the list; the entry scripts of the task form (`scripts/switch-mempalace-http.ts` and the others) stay out of the archive unless the plan shows a module needs one, in which case it is mapped under its own path and named in the plan. A test SHALL extract an archive built from the manifest alone into a fresh directory, set `HOME` to a fresh directory holding the fixtures each subcommand needs, and run each subcommand of R2 from that directory, failing on any missing file, any module-type warning on standard error (0315 R11) and any write beneath the extracted version root. This is a change of the archive content that spec 0310 R3 leaves to the manifest, so no delta of spec 0310 is needed.
13. **R13 (matrix rows, `docs/cli-matrix` rows, surfaces).** The implementation pull requests SHALL flip in the same diff, each for the rows it makes true and with the evidence that 0288 R33 requires (this spec's requirement, the merged pull request and a runnable check against the organization directory and the archive): `mempalace-operations`, `playwright-mcp`, `history-import`, `transcript-pruning`, `usage-reporting`, `tls-ca`, `doctor-shell` and `dead-instructions`. The row `usage-reporting` lists `price`: this spec covers the computation against the pinned price list; the effect of `model-prices.org.json` on it is the price command of WP15 (row `model-prices-org`), which amends this spec by delta, and no `covered` evidence of `usage-reporting` shall claim it (open question 1). The pull requests SHALL also update, in place with one dated change-log line each, the *Public surfaces* rows of `docs/adr/0022-distribution-model.md` for the four commands, their exit codes and the environment variables of R6 and R10 (0288 R35 d), and the `docs/cli-matrix/rows/` rows that name a task form of a subcommand of R2, namely `7c`, `7d`, `7g-2`, `8d`, `10`, `10b`, `11`, `16` and `44`, then rebuild `docs/cli-matrix.md`. `doctor-shell` has no row in `docs/cli-matrix/rows/` today and none is added, since it touches no assistant integration point (the row `doctor-shell` of `docs/distribution-parity-matrix.md` is flipped as stated above). `docs/runbooks/custom-ca-tls-trust.md` SHALL be corrected as delta-12 states.
14. **R14 (tests, named by behaviour).** The implementation SHALL carry, each failing before and passing after and each run on the extracted archive and a fixture home (R12), never on the checkout: the dispatch and refusal rows of R1 to R4 (every family with no subcommand, an unknown subcommand, `--org-dir`, an argument on a subcommand that takes none, `--rotate` on `switch-http`, a child that ends with 10, 11, 12, 13 and 14); the environment rows of R6 (each allowed variable reaching its module, each stripped class and each seam having no effect, the `MEMPALACE_MCP_EVICT_CMD` marker never created); the secrets rows of R7 (a sentinel token, a sentinel transcript line and a sentinel certificate body, with no sentinel in any output line, in the recorded argument vectors and environments of every spawned child, or in any file outside the token and trust files); the terminal rows of R8 (C0, DEL, C1 and U+202E in a project name, a path and a child's error text, and in a JSON line that still parses to the same value); the cache rows of R5 (a digest of the version root and of the organization directory identical before and after each subcommand, and the refused `--out` through a symbolic link); the absent-input rows of R9; the TLS rows of R10 (under `setup` and `update`: an accepted file, a missing file, a directory, a value with a line feed or a U+202E, the precedence over `SSL_CERT_FILE`; under each family: the variable stripped and a missing file producing no warning); the `history import` rows (stdin inherited, a prompt flushed and escaped, an end of input without an answer never taken as consent, with the exit code of the task form, which the test records); the environment rows of R6 for `usage` (the drift check above, each allowed variable reaching its module, each stripped variable of the family having no effect, in particular `CREWRIG_USAGE_CAPTURE_CLI` running nothing and `CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD` not loosening the guard, and `CREWRIG_SESSION_ID` selecting the session scope of `usage task`); and the two-mode rows of R11 (the same failing situation of each subcommand names the launcher form from an extracted archive and the task form from a checkout, and a scan of the extracted archive finds no occurrence of a pattern of R11 that lacks its launcher form).

## Scenarios

### Scenario "a colleague checks the shared memory service"

```text
Given an organization directory pinned to a release that carries this spec, an archive in the version cache, and a fixture home whose shared MemPalace daemon is installed and serving with authentication enforced
When  the user runs `node crewrig mempalace status`
Then  the command exits 0, the report says that the daemon serves and that authentication is enforced, no output line contains the token, and the digest of the version root and of the organization directory is the same as before.
```

### Scenario "a divergent daemon makes doctor fail"

```text
Given the same layout, where the registration of one assistant names another endpoint than the daemon serves
When  the user runs `node crewrig mempalace doctor`
Then  the command exits 1, names the assistant, its configuration file and the divergence, and says which launcher-form command converges it (`node crewrig mempalace switch-http`); no line names a `task` target.
```

### Scenario "the token is rotated and never leaves its file"

```text
Given a fixture home whose daemon token file holds the sentinel SENTINEL-TOKEN-1 and whose four assistants are registered for the daemon
When  the user runs `node crewrig mempalace rotate-token`
Then  the command exits 0, the token file holds a new value with owner-only permissions, and neither SENTINEL-TOKEN-1 nor the new value appears in any output line, in the argument vector or the environment of any child process, or in any configuration file of an assistant.
```

### Scenario "a task spelling is refused"

```text
Given the same layout
When  the user runs `node crewrig mempalace switch-http --rotate`, then `node crewrig mempalace`, then `node crewrig mempalace status --verbose`, then `node crewrig mempalace stop --org-dir .`
Then  each run exits 2 with a message that lists the accepted subcommands or arguments, and nothing is written, in the home, the version root or the organization directory.
```

### Scenario "an unknown family is refused"

```text
Given the same layout
When  the user runs `node crewrig extension install`
Then  the command exits 2 with the entry point's own message that lists the commands, and no launcher code from 10 to 14 is produced.
```

### Scenario "a child that ends with a launcher code is reported as 1"

```text
Given a fixture module of a subcommand that ends with code 12
When  the user runs that subcommand
Then  the command exits 1 and its message names the step, so that code 12 stays the launcher's.
```

### Scenario "history import finds nothing"

```text
Given a fixture home with no Gemini CLI transcript
When  the user runs `node crewrig history import gemini`
Then  the command exits 0, says in one line that no transcript was found under the Gemini CLI location, and writes nothing in the home.
```

### Scenario "history prune is a dry run until told otherwise"

```text
Given a fixture MemPalace holding transcript drawers older and newer than 30 days, one of them in a project whose name holds U+202E
When  the user runs `node crewrig history prune --days 30`, then the same with `--apply`
Then  the first run exits 0, deletes nothing and lists what it would delete with the project name written with `‮`; the second deletes exactly the older drawers.
```

### Scenario "usage task is the Session Start declaration of the core rules"

```text
Given a fixture home and the Session Start text of the shipped core rule, as installed by `node crewrig setup --cli claude`
When  the user runs the launcher form that the text names, `node crewrig usage task set --task-key 2236 --channel protocol`, then `node crewrig usage task show`
Then  the first run exits 0 and the second prints the declaration with task key 2236; the shipped rule names this launcher form for an organization repository and the `node scripts/usage-task.ts` form for a checkout.
```

### Scenario "a usage report without a price list names the route"

```text
Given a fixture home with usage records and no pinned price list
When  the user runs `node crewrig usage price --period 2026-12`
Then  the command exits 1 and its message names `node crewrig usage price --refresh-pricelist`, not `task usage:price`.
```

### Scenario "the dashboard cannot be written into the version cache"

```text
Given the version root `~/.crewrig/versions/<version>/` and a symbolic link in the fixture home that points to it
When  the user runs `node crewrig usage dashboard --out <link>/out.html`
Then  the command exits 1, names the path, and writes no file beneath the version root.
```

### Scenario "the Playwright MCP entry names the running version"

```text
Given a fixture home with Claude Code and Gemini CLI configuration files and no Copilot CLI or Antigravity CLI
When  the user runs `node crewrig machine playwright-mcp`
Then  the command exits 0, registers the entry for the two assistants through `<version root>/scripts/tls-exec.ts`, skips the other two with one line each, and a second run changes nothing.
```

### Scenario "doctor-shell finds an interactive alias"

```text
Given a fixture shell whose `alias rm='rm -i'` is set
When  the user runs `node crewrig machine doctor-shell`, then the same with `--strict`
Then  the first run exits 0 and warns, the second exits 1, and neither names `docs/agent-shell-environment.md`, which the archive does not ship.
```

### Scenario "CREWRIG_TLS_CA is honoured under setup"

```text
Given a fixture home, `CREWRIG_TLS_CA` naming a readable PEM file, none of `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and the other standard bundle variables set, and the answer that consents to the TLS offer
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 0, `~/.crewrig/tls-env.sh` holds the export lines that name that path, no output line holds the content of the file, and the same run in a checkout with the task form writes the same lines.
```

### Scenario "a bad CREWRIG_TLS_CA is ignored with one warning, and a family never reads it"

```text
Given `CREWRIG_TLS_CA` set, in separate runs, to a missing file, a directory, a value that holds a line feed and a value that holds U+202E
When  the user runs `node crewrig setup --cli claude`, then `node crewrig usage query --period 2026-12`
Then  the `setup` run exits as it does with the variable unset, writes one warning on standard error that names the variable and the defect with the value escaped, and writes no line to `~/.crewrig/tls-env.sh` for it; the `usage` run exits as it does with the variable unset and writes no warning, since the family strips the variable.
```

### Scenario "a message names the form that exists where it runs"

```text
Given the same failing situation (the shared daemon registration is unrecognisable), once from an extracted archive and once from a checkout of the framework
When  the user runs `mempalace status`, in the launcher form and in the task form
Then  the first message names `node crewrig mempalace repair` and the second names `task mempalace:repair`; a scan of the extracted archive finds no file that names a pattern of R11 without its launcher form.
```

## Out of scope

- The rows owned by other packages: `ext-*` (WP10, #2156), `feedback-routing` and `feedback-gitlab` (WP9, #2155), `org-hooks` (P-hooks, #2116), `ci-scaffold`, and every setup-time row owned by WP13 (#2235), among them `mempalace-install`, `mcp-core`, `core-hooks`, `validation-backend`, `statusline` and `shipped-components-self-contained`. This spec calls the install route of `mempalace-install` and does not specify it.
- The effect of `model-prices.org.json` on `usage price` and on the dashboard: the price command of WP15 (#2237, row `model-prices-org`).
- A change to the launcher (0314), and the download of the archive by the launcher behind a custom authority (open question 2).
- A change of the behaviour of any module beyond R5 to R11: the service transaction, the repair rules, the import, the prune, the usage store and the price computation keep their specs (0108, 0113, 0165, 0176, 0206 to 0210, 0239, 0245, 0252, 0253).
- A `task`-form compatibility alias, a `task` target in the archive, or one command per task target (0288 R35 b, c).
- Removing the task form in a checkout of the framework: fork mode keeps it.
- A command to uninstall the framework from a machine, and to prune the version cache.

## Open questions

- [RESOLVED 2026-12-11 owner gate: approved as proposed] 1. `usage price` and the dashboard read a pinned price list only; `model-prices.org.json` has no effect (row `model-prices-org`, WP15). Proposal: this spec flips `usage-reporting` with a requirement that covers the price computation against the pinned list, and WP15 amends R2 and R13 by delta to give the organization file its effect; the two rows stay independent, as the matrix already states.
- [RESOLVED 2026-12-11 owner gate: approved as proposed] 2. Behind a corporate authority the launcher fails at its own download, before this spec's commands exist, and `CREWRIG_TLS_CA` is not read there; the user must set `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` for that one step. Proposal: leave the launcher unchanged in this spec (a change of the launcher is a public-surface change under 0314 and needs its own delta, owned by WP2 or WP3); R10 covers `setup` and `update`, as in the checkout, and the runbook line of delta-12 says so. If the owner wants the launcher covered, this is a delta of 0314.
- [RESOLVED 2026-12-11 owner gate: approved as proposed] 3. Family names. Proposal: keep `mempalace`, `history`, `usage` and `machine`. The alternative, `doctor shell` and `mcp playwright` as two more families, trades a vaguer `machine` for five families, against the "few" of R35 b. Only `machine` is a name this spec invents.
- [RESOLVED 2026-12-11 owner gate: approved as proposed] 4. `CREWRIG_USAGE_ROOT` is honoured by `usage` and by the capture hooks but stripped by `setup`, whose Antigravity status-line marker then sits under the default root (0315 delta-01, accepted limit). Proposal: keep the accepted limit and state it in the usage runbook; a later delta may let `setup` read the variable under the same criterion as R6.
- [RESOLVED 2026-12-11 owner gate: approved as proposed] 5. Latency: the Session Start declaration (`usage task set`) runs on every session through the launcher. Proposal: no change; the launcher makes no network call when the version is cached (0314 R9), and the plan measures a cached run and records the figure in the PR.
