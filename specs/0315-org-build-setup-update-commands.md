---
id: "0315"
slug: org-build-setup-update-commands
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2114
version: 1.21.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

## Intent

An organization author, and every user who clones the organization config repository, can run `node crewrig build`, `node crewrig setup` and `node crewrig update` there and get a working CrewRig installation that combines the pinned framework version with the organization's own skills, agents, teams, roles, levels, identity and rules, without ever cloning the framework. `build` compiles the organization's components and shows the author what would be installed, `setup` installs the framework and the organization content for one CLI from the directory it is run in, and `update` brings the repository up to date, fetches whatever version the repository now pins and installs it, in one command. Personal files (identity and profile) stay on the user's machine and out of the repository, the interview skills that create them work in the cloned repository, running `setup` leaves that clone exactly as it was so that the next `update` is never blocked, and the framework version runs correctly whatever `package.json` happens to sit above the user's cache directory. Each command ends with a code that tells a user at once whether the failure is the command's own or the launcher's, and this spec fixes the command surface, the codes and the archive content that the organization adopts, which are the public surfaces that WP4 completes (spec 0288 R12).

Beyond the three commands, the same organization directory carries optional overlays that every command reads from it and never from the version root: `AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json`, `model-mappings/<target>.org.yml`, the tiers `org` and `community` with their authored types, and `extensions/org/` (R16 to R28). A malformed overlay stops the run before any write, and a link that leaves the organization directory is refused for every path the commands read (R16, R32, R38). The organization MCP server declarations get one translation for every CLI and both channels (R33 to R37, R39 to R41, R47). The entry point also serves the `catalog` command (R48 to R50), the command families of spec 0319 (R51 to R54) and the `author` family of spec 0320 (R55 to R58), and the environment that the commands read is a closed list (R12, R52).

## Requirements

Parent specs: `specs/0288-distribution-model.md` and `specs/0314-org-template-launcher-pin-init.md`. This spec adds to them and changes none of their requirements: wherever it is silent, 0314 R1 to R11 govern the launcher and 0288 R2 to R9 and R27 apply unchanged. It supplies what 0314 R10, R17, R18 and the *Out of scope* list of 0314 leave to WP4. Pointers read at `origin/release/1822-distribution @ 914caad2` on 2026-11-22. This spec, like every WP4 pull request, lands on `release/1822-distribution` only (0288 R16, R18).

Shared definitions. The **organization directory** is the directory that holds `crewrig.config.toml`; it is the working directory of the command unless `--org-dir` names another. The **version root** is the verified directory of the pinned version under `~/.crewrig/versions/`, the root of the archive. An **organization file** is a path of the organization directory that 0314 R15 creates or that R7 and R8 below name; **framework data** is every other file a command reads, and it comes from the version root only.

1. **R1 (commands).** The framework entry point SHALL serve the commands `build`, `setup`, `update` and `catalog` (R49), and the four families `mempalace`, `history`, `usage` and `machine` of spec 0319 (R51), in addition to `init` (0314 R5), and the command `components` (spec 0331 R11), and SHALL keep refusing any other command, and an invocation with no command, with exit code 2 and its own message that lists the commands. The launcher SHALL NOT change: it forwards these commands like any other (0314 R5).
2. **R2 (options).** The three commands SHALL accept `--org-dir <path>`, at most once, naming the organization directory (a relative path read from the working directory); without it the working directory is the organization directory. `setup` and `update` SHALL accept `--cli <name>`, with `<name>` one of `claude`, `gemini`, `copilot`, `antigravity`, and `--answer <id>=<value>`, repeatable, with the meaning that spec 0256 gives it for the per-CLI setups. `build` SHALL accept no other option. An unknown option, a missing option value, a repeated `--org-dir` or `--cli`, a `--cli` value outside the list, an absent `--cli` on `setup` or `update` (the message lists the four values), and `--link` (a version directory is a cache, so a link into it is refused; the copy is the only mode) SHALL exit with code 2 and write nothing.
3. **R3 (exit codes).** Each of the three commands SHALL exit with exactly one of: `0` success; `1` any failure other than a usage error; `2` a usage error (R1, R2). No code from 10 to 14 SHALL ever come from these commands, whatever a child process, a tool or a library ends with, so that a code in that range always identifies the launcher (0314 R10). Every failure SHALL print one message that names the file, path or step at fault, and SHALL NOT print a credential, a signed query string or a stack trace.
4. **R4 (organization directory check).** Before reading anything else, each command SHALL check that the organization directory exists, that its `crewrig.config.toml` is not an escaping link under R38, that it holds `crewrig.config.toml`, and that the file is valid TOML with the two string keys of 0314 R16. Otherwise it SHALL exit with code 1 naming the directory or the file and the defect, and write nothing. A directory that is not a git work tree SHALL be accepted by `build` and `setup`.
5. **R5 (`build`).** `build` SHALL compile the components of the tiers `org` and `community` of the organization directory (R18: skills and agents under `artifacts/org/` and `artifacts/community/`, and the commands of R19), for the four CLIs, with the framework data it needs read from the version root and the organization overlays of R16 (the model mappings of R22) read from the organization directory, and SHALL write its output beneath `dist/` of the organization directory, a preview for the author that no other command reads: nothing under the version root, under `~/.crewrig/versions/`, or elsewhere in the organization directory (the `.gitignore` of R7 excepted). It SHALL run the preflight of R17 first, before any write, the `.gitignore` of R7 included. The same compile is the one `setup` runs (R6), so that what `build` shows is what `setup` installs. When both homes hold nothing but `.gitkeep`, `build` SHALL exit 0 and say that the organization defines no component; it SHALL NOT create a failure for an empty organization. `build` SHALL ensure the lines of R7 after the preflight of R17 has passed and before the compile starts. When the preflight ends the command with code 1, the `.gitignore` SHALL be left as it was, since R17 protects every write; once the compile has started, a failure leaves the lines in place, as R7 says. A component that fails validation SHALL exit with code 1 naming the source file, and SHALL leave the `dist/` of the previous successful `build` unchanged. `build` SHALL be repeatable: two runs on unchanged sources leave identical output. The hooks of both tiers, under `artifacts/<tier>/hooks/`, SHALL be checked by the preflight of R17 as spec 0324 R7 says and previewed under `dist/<tier>/hooks/` as spec 0324 R8 says, with one line for each gap (spec 0324 R10).
6. **R6 (`setup`).** `setup --cli <name>` SHALL install the framework and the organization content for that CLI into the user's home and the CLI's configuration, with the result that spec 0256 specifies for a checkout, except that the repository it reads from is the pair of the organization directory and the version root: the choices it offers (teams, roles, levels), the organization identity, rules and tools, the organization's skills and agents (the compile of R5, which `setup` runs itself into a temporary directory outside the organization directory and removes when it ends, whatever its outcome, so that no `build` run is required beforehand and the organization directory is untouched) come from the organization directory, and the rules, system context, compiled framework skills and agents, hook scripts, CLI settings templates and memory-server service files come from the version root. The hooks of both tiers SHALL be checked by the preflight that `setup` shares with `build` (R17, spec 0324 R7), so a defective hook ends `setup` with code 1 before anything is installed. `setup` SHALL wire the hooks of the framework, from the version root, and, for the selected tiers and only with the consent of the question `overlay.hooks`, the organization's hooks as spec 0324 R9 to R17 say. An organization file that the framework requires and that is absent (`config/ORGANIZATION.md`, `config/TOOLS.md`) SHALL end `setup` with code 1 naming it, before anything is installed. The files `config/SOUL.md` and `config/PROFILE.md` SHALL be read from the organization directory when present, and their absence SHALL NOT fail `setup`. The hook commands that `setup` writes SHALL name the scripts of the version root of the running version, so that a later `setup` from another pinned version rewires them. `setup` SHALL also read from the organization directory every overlay of R16 and install it as R18 to R25 say, and the order of its checks SHALL be: first the check of the files the framework requires (`config/ORGANIZATION.md`, `config/TOOLS.md`; an absent one ends `setup` with code 1 naming it), then the preflight of R17, then any write or install. The preflight never runs when the first check has failed, and nothing is installed when either has failed. In a two-root run, the question that installs the organization tier (the id `overlay.org` of spec 0256) SHALL list `yes` first, so that `yes` is its default and a user who accepts every default has the skills and agents of the organization tier (`artifacts/org/`) installed, and its header SHALL name the organization's skills and agents, not `'org' components` nor an opt-in; fork mode and the question `overlay.community` (which keeps `no` first, so the community tier stays opt-in) are unchanged, and the inventory of question ids of 0256 gains `overlay.hooks` only (spec 0324 R16). `setup` SHALL be idempotent: a second run with the same answers changes nothing. An organization run SHALL take the step list of the same CLI's checkout run with two changes, and a checkout run SHALL take neither. (a) It SHALL skip the step `deps-install`, which runs `npm ci` and records its stamp in `.crewrig-state/` inside the version root (a cached version, which R12 forbids altering), and the step `copilot-workspace-files`, which writes `.github/copilot/settings.json` from its template into the version root; R12 forbids both writes, and both steps serve the workspace of a CrewRig checkout, not the user's projects. The checkout's compile needs `js-yaml`, which `deps-install` supplies there; in an organization run it comes from the archive's own vendored copy (0314 R18; 0315 R10). (b) It SHALL add the step `distribution-skills` right after the `tiers` step, or immediately before the last step (the summary) when the CLI's step list has no `tiers` step. That step SHALL install the skills `init-team`, `init-soul` and `init-personal-profile` for the CLI from the compiled outputs of the version root, as R8 requires; for Gemini CLI, `init-team` is installed as a skill and `init-soul` and `init-personal-profile` as TOML commands. When a source file of the pinned version is missing, the step SHALL end `setup` with code 1 naming it; the targets that the step installed before the missing one, and the steps before it, stay installed. In a two-root run, the `package` field of every marker (0316 R2), whether written by the compile of R5 or by the rule and system-context stamping of `setup` (0316 R11), SHALL be the `name` of the `package.json` at the version root, the framework root; it SHALL NOT be read from the temporary out root of the compile nor from the organization directory, and a version root whose `package.json` has no non-empty `name` SHALL end the command with code 1 naming that file. In a two-root run, the placeholders of the markers written by `setup` (`${CANONICAL_REPO}` and the `feedback` rule of spec 0030) SHALL be resolved from the `crewrig.config.toml` of the organization directory, the same file the compile of R5 reads, so that no literal placeholder remains in a deployed marker, except when the organization directory has no `crewrig.config.toml`: the existing warning then applies and the placeholders stay literal, exactly as in the compile; the version root's own `crewrig.config.toml` is not read for this purpose, and the file is only read, never written (R12). In a checkout run both sources remain the repository root. *Amended (1.21.0):* an organization run also reads `extensions/org/` for the organization extensions of the selected assistant, as spec 0335 R1 to R10 say: the checklist, the consent, the placement and the removal of the copies run as the step `org-extensions`, after the install record, and only when the run offers, records, forces or faults an extension. The answers `extensions` and `extension-consent.<name>` are the ids of spec 0256 R12 and R13.
7. **R7 (personal layers).** `build` SHALL ensure that the `.gitignore` of the organization directory holds the lines `config/SOUL.md`, `config/PROFILE.md` and `dist/`, one per line: an absent file is created with those lines; a present file keeps every existing byte and gains the missing lines at its end, each on its own line, preceded by a line feed when the file does not end with one; a present line is never duplicated, reordered or removed, and a line counts as present when it equals the path or the path with a leading `/`, trailing spaces ignored. `build` is therefore the one command that writes a `.gitignore`, an act of the organization author, whose commit reaches every clone; it does so after the preflight of R17 has passed and before the compile starts: when the preflight ends the command with code 1, the `.gitignore` is left as it was, since R17 protects every write, and once the compile has started, a failure leaves the lines in place. `setup` SHALL NOT create or modify any `.gitignore`: it SHALL read the file of the organization directory and, when the file is absent or lacks `config/SOUL.md` or `config/PROFILE.md`, print one warning that names each missing line and says that `build` adds it, then continue; the warning SHALL NOT change the exit code. This is the `.gitignore` that 0314 R17 defers to WP4: `init` stays as 0314 R15 and R17 fix it and creates no `.gitignore`, and no delta of 0314 is needed. Neither command SHALL create `config/SOUL.md` or `config/PROFILE.md`.
8. **R8 (identity and profile commands).** `setup` SHALL NOT write any template anywhere: not into the organization directory, and not into a user-level location. The commands `init-soul` and `init-personal-profile`, run with the organization directory as working directory, SHALL read `config/SOUL.md.template` and `config/PROFILE.md.template` from the organization directory when the file exists there (an organization may commit its own edited template), and otherwise read-only from the version root, `~/.crewrig/versions/<version>/config/SOUL.md.template` and `~/.crewrig/versions/<version>/config/PROFILE.md.template`, where `<version>` is the `version` member of the `crewrig.pin.json` of that organization directory (the version root carries both files, R10). When the pin file cannot supply a version, or that version is not cached, or the cached version lacks the file, a command SHALL stop with one message that tells the user to run `node crewrig setup --cli <name>` (which fetches the pinned version) and SHALL write nothing, in particular not the personal file from nothing. The commands read the pin member `version` only, with no environment variable. The commands SHALL write `config/SOUL.md` and `config/PROFILE.md` in the organization directory, where git ignores them once the `.gitignore` of R7 is in the repository. The two commands need the scripts of the `init-team` skill (the scaffold and the lint script) and stop without them, so `setup` SHALL install the `init-team` skill together with both commands for every CLI of R2 that supports them, and their instructions SHALL describe the lookup order of this requirement. `setup` SHALL also install the `init-expertise` skill for those CLIs (R48); no command depends on it.
9. **R9 (`update`).** `update` SHALL, in this order: (a) require the organization directory to be a git work tree whose current branch has an upstream, and a `crewrig` launcher file at its root, otherwise exit 1 naming what is missing and change nothing; (b) update the checkout with a fast-forward-only pull, git being run directly and not through a shell, and never with a merge, a rebase, a reset, a stash or a clean, so that, on a clone where `setup` has run and nothing else was changed, the pull has no local change to conflict with, and a diverged branch, a conflict with local changes, an unreachable remote or any other pull failure ends with code 1, the message names the failure, and no step after it runs (the message states that `setup` alone still installs the version already pinned); (c) run the launcher file of the organization directory, with the current Node.js executable and the organization directory as working directory, passing `setup` and the `--cli` and `--answer` options it received, so that the pin file as the pull left it decides the version, fetched and verified by the launcher (0314 R7 to R9) or reused from the cache with no network; (d) exit 0 when that run exits 0. A pull that finds nothing new SHALL still run step (c). When the run of (c) ends with any code other than 0, `update` SHALL exit with code 1; when that code is from 10 to 14 the message SHALL state it as the launcher's own code with its meaning from 0314 R10, and SHALL name `crewrig.pin.json` for 11, so that the launcher's diagnosis reaches the user and the code range stays the launcher's (R3). `update` SHALL NOT modify `crewrig.pin.json`: the pin changes only through a reviewed commit that the pull brings (0288 R4). *Amended (1.21.0):* after (c), whatever its code, `update` SHALL name each extension that another assistant holds behind the lock, with both versions and the command that updates that assistant, as spec 0335 R11 says. An interrupted run (Ctrl-C) prints nothing after the interruption; its exit status is unchanged.
10. **R10 (archive content).** The archive SHALL contain, in addition to what 0314 R18 lists, everything the three commands read from the version root: `config/SOUL.md.template`, `config/PROFILE.md.template`, the directories `config/claude`, `config/gemini` and `config/copilot` (the settings templates), the memory-server service files (`config/launchd`, `config/systemd`, `config/windows`), and every module that `build`, `setup` and `update` load at run time. The framework's own `config/ORGANIZATION.md`, `config/TOOLS.md` and organization-owned directories SHALL stay out of the archive (0314 R18 unchanged). The archive SHALL also contain the `artifacts/library/` sources (R22, R27), so that the closure test covers a `setup` that recompiles the `library` tier. A test SHALL run each of the three commands, and a hook script, from an archive built from the manifest alone, and fail on any missing file. The archive SHALL also contain what spec 0319 R12 requires for the subcommands of its four families, and the test of this requirement SHALL run each of them as spec 0319 R12 states (R54).
11. **R11 (module type, issue 2105).** The archive SHALL contain, at its root, a file `package.json` that is one JSON object with exactly two members, `name`, whose value is `crewrig` (the `name` of the framework's root `package.json`), and `type`, whose value is `module`, and that is not a copy of the repository's own `package.json`. The module-type behaviour of the rest of R11 is unchanged: `name` has no effect on how a file loads. With any ancestor `package.json` of the version directory (in the user's home, `~/.crewrig` or `~/.crewrig/versions`) declaring `"type": "commonjs"`, declaring `"type": "module"`, declaring no `type`, or absent, the entry point (every command of R1), and every hook script that `setup` wires, run from the version directory SHALL behave identically: same exit code, no module-type error, and no module-type warning on standard error. This completes 0314 R18 for the archive root and leaves 0314 R6 and R12 as they are (R12 bans a `package.json` from the template repository only).
12. **R12 (no other write, no launcher change).** `setup` and `update` SHALL write nothing in the organization directory, whether tracked or not, so that `git status` of the clone is the same before and after them; `build` SHALL write there only `dist/` (R5) and the `.gitignore` (R7). No command SHALL modify `crewrig.pin.json` or `crewrig.config.toml`, and none SHALL delete or alter a cached version under `~/.crewrig/versions/`. `setup` MAY write the user-level locations that the per-CLI setups of spec 0256 write today, `~/.crewrig/org-hooks/` for the copies of the organization's hooks (spec 0324 R14), and the temporary directory of R6, which it removes. The three commands SHALL read, from their environment, no variable of the following classes, and SHALL remove them from their own environment before any other step and so from the environment of every child process they start, including the run that `update` starts in step (c) of R9: (a) every variable whose name begins with `CREWRIG_`, other than `CREWRIG_RELEASE_BASE_URL`, which only the launcher reads, and `CREWRIG_TLS_CA`, which `setup` and `update` read for the TLS step only (R52); this covers `CREWRIG_USAGE_ROOT` and every `CREWRIG_TEST_*`; (b) every variable whose name begins with `MEMPALACE_`, other than the closed allowlist below; this covers the other settings named in the table below, the test seams `MEMPALACE_MCP_EXPECTED_PID`, `MEMPALACE_MCP_LISTENER_PID` and `MEMPALACE_MCP_EVICT_CMD` (which the daemon-replacement code runs as a shell command), and the daemon names `MEMPALACE_MCP_LABEL` and `MEMPALACE_MCP_UNIT`; (c) `MCP_DAEMON_REPLACE_DEADLINE`. The closed allowlist of documented user settings, which the three commands SHALL pass through unchanged, is exactly `MEMPALACE_MCP_HOST`, `MEMPALACE_MCP_PORT`, `MEMPALACE_CHROMA_HOST`, `MEMPALACE_CHROMA_PORT`, `MEMPALACE_PALACE_PATH` and `MEMPALACE_PYTHON`: the criterion is a setting that a runbook or ADR documents, that `setup` reads, and that code outside `setup` reads again at run time (the hooks read the memory-server host and port, ADR-0027; the Chroma wrapper reads the Chroma host and port, ADR-0006), so that stripping it in `setup` alone would install a daemon on the default endpoint while the run-time readers target the user's endpoint, a silent loss of memory capture. A variable of the allowlist that is unset or empty SHALL leave the default behaviour. The allowlist changes only by an amendment of this spec. The runtime's resolution of the home directory (`HOME`, `USERPROFILE`, 0314 R11), the lookup of `git` and `node` on `PATH`, the temporary-directory resolution of the runtime, and the standard trust variables `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` are not in these classes and are unaffected.

    Decision per `MEMPALACE_*` variable and for `MCP_DAEMON_REPLACE_DEADLINE`, by the criterion above (documented, read by `setup`, and read at run time outside `setup` means allowlisted; setup-independent, setup-only tuning or test-only means stripped):

    | Variable | Decision | Reason |
    |---|---|---|
    | `MEMPALACE_MCP_HOST`, `MEMPALACE_MCP_PORT` | allowlisted | Documented; baked in by `setup`; read by the hooks at run time. |
    | `MEMPALACE_CHROMA_HOST`, `MEMPALACE_CHROMA_PORT` | allowlisted | Documented (`docs/runbooks/chroma-http-server.md`, ADR-0006); read by `setup` (daemon install, Chroma endpoint); read again by the Chroma wrapper at run time. |
    | `MEMPALACE_PALACE_PATH`, `MEMPALACE_PYTHON` | allowlisted | Owner decision: documented settings that `setup` and the run-time code share. |
    | `MEMPALACE_MCP_CHROMA_WAIT` | stripped | Documented, but read only by the daemon launcher in the service manager's environment, not by `setup`: stripping changes nothing `setup` does. |
    | `MEMPALACE_CHROMA_MAX_CONNECTIONS`, `MEMPALACE_CHROMA_MAX_KEEPALIVE_CONNECTIONS`, `MEMPALACE_CHROMA_ULIMIT_FLOOR` | stripped | Documented, but read only at run time by the wrapper and the Chroma start script, not by `setup`. |
    | `MEMPALACE_MCP_HTTP_TOKEN`, `MEMPALACE_MCP_TOKEN_FILE`, `MEMPALACE_MCP_IDLE_HOURS`, `MEMPALACE_LAUNCHER_KILL_AFTER_MS` | stripped | Daemon launcher settings, read in the daemon's own environment, not by `setup`. |
    | `MEMPALACE_MCP_LAUNCHER_PATH`, `MEMPALACE_TLS_EXEC_PATH` | stripped | Not documented in `docs/runbooks/`; relocation overrides used by tests. |
    | `MEMPALACE_MCP_LABEL`, `MEMPALACE_MCP_UNIT` | stripped | Not documented in `docs/runbooks/`: read by `scripts/lib/service/names.ts` and used by tests to isolate a daemon. |
    | `MEMPALACE_MCP_EXPECTED_PID`, `MEMPALACE_MCP_LISTENER_PID`, `MEMPALACE_MCP_EVICT_CMD`, `MCP_DAEMON_REPLACE_DEADLINE` | stripped | Test seams; `MEMPALACE_MCP_EVICT_CMD` is run as a shell command. |

13. **R13 (ADR rows and surfaces).** The implementation PR SHALL complete in place, with exactly these items and one dated line appended to the change log, the rows of the *Public surfaces* table of `docs/adr/0022-distribution-model.md` that read "WP4 part pending", and add no section (the spec-PR edits no ADR):
    - surface 2, commands: `build`, `setup` and `update` with `--org-dir`, `--cli` and `--answer` and the refusals of R2 (replacing "further commands: WP4 spec, pending");
    - surface 2, exit codes: `0`, `1` and `2` of the three commands, and the rule that `update` maps a launcher code from 10 to 14 to `1` (R3, R9) (replacing "codes of further commands: WP4 spec, pending");
    - surface 2, environment variables: the statement that the three commands add none, that they strip the classes of R12 (so that `CREWRIG_USAGE_ROOT`, every `CREWRIG_TEST_*` and every `MEMPALACE_*` outside the allowlist have no effect on them), that they pass through exactly the six variables of the R12 allowlist, and that `setup` and `update` read `CREWRIG_TLS_CA` for the TLS step only (R52), replacing "any further variable: WP4 spec, pending";
    - surface 4, organization directories: `config/SOUL.md` and `config/PROFILE.md` (personal, ignored, written by the user's skills), `config/SOUL.md.template` and `config/PROFILE.md.template` (optional, organization-owned, read first by the commands of R8), `.gitignore` with the three lines that `build` ensures (R7), and `dist/` as the ignored output of `build`, and the statement that `artifacts/community/hooks/` is reserved and not read in v1 (true until spec 0324, whose R24 replaced that statement in the ADR), replacing "any further path the framework reads from them: WP4 spec, pending", and gaining the overlay paths of R16 (`AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json`, `model-mappings/<target>.org.yml`, `artifacts/community/` and `artifacts/org/` with the types of R19, `extensions/org/`), each optional, and the statement of R24 that `extensions/org/` is resolvable and read by WP10;
    - nothing for the archive layout, the module that each command loads, the compiled output's content, or the archive `package.json` (R11): they stay internal (0288 R12).
14. **R14 (end-to-end tests, 0288 R27).** Tests SHALL cover, on Linux and `windows-latest`, with no network beyond a local server and a local git repository as the upstream, run in a copy of the template whose pin names a locally built archive: `build` on an empty organization and on one with a skill and an agent, and on a defective component (code 1, previous `dist/` unchanged, the `.gitignore` lines present); `build` and `setup` on an organization that holds a valid hook (the preview of `build`; at `setup`, with the consent of `overlay.hooks`, the copy and the wiring; spec 0324 R21 lists the full set) and on one that holds a defective hook (code 1 naming the file, nothing installed, `dist/` unchanged); a fully equipped organization on the four CLIs, an organization with no overlay, one malformed file of each kind of R20 to R23 (code 1, nothing written, the previous `dist/` unchanged), the symbolic link of R16, the extension of R24, the re-run of R25 with an added, an edited and a deleted component, and the two tests of R16 on the path-class table; `setup` leaving no temporary directory behind, on success and on a compile failure; `setup` for each CLI, run twice (idempotent), with an absent `config/ORGANIZATION.md` (code 1, nothing installed), with `--link`, with no `--cli`, and with an unknown option (code 2 each, nothing written); `setup` on a clone that is a git work tree, checked with `git status --porcelain` (empty before and after, a `.gitignore` byte-identical), with an absent `.gitignore`, with one lacking only `config/PROFILE.md`, and with a complete one (a warning naming the missing lines, none for the complete file, exit code 0 in each); R7 for `build` on an absent, a complete and a partial `.gitignore` (existing bytes kept, no duplicate, a file with no final line feed, the `/`-prefixed form accepted); the template lookup of R8 with a template committed in the organization directory (it wins), with none there (read-only from the version root of the pinned version, which a check shows unchanged, including after an `update` moved the pin), two clones pinned to different versions each reading their own, and with the pinned version not cached (one message naming `node crewrig setup --cli <name>`, nothing written), with an absent or invalid `crewrig.pin.json` (the same stop), and with a `setup` that left no template anywhere outside the version root; the commands `init-soul` and `init-personal-profile`, installed with `init-team` by `setup` for each CLI, writing their file in the organization directory and git ignoring it after `build`; `update` on a clone where `setup` already ran, with a clean tree before the pull, after a commit that moves the pin to a second local archive (the new version is fetched and the hooks are rewired to it) and one that changes the `.gitignore`, with nothing new to pull, with a diverged branch, with no upstream, with an unreachable remote, with no `crewrig` file, and with a pull that brings a defective pin (code 1, message naming `crewrig.pin.json` and the launcher's code 11) and one that brings a digest the archive does not match (code 1, launcher code 13 named); a check across all of them that no exit code from 10 to 14 occurs; the hostile-`package.json` matrix of R11 for the entry point and one hook; the closure test of R10; and the environment test of R12: with each of the six allowlisted variables set to a non-default value, `setup` writes the configuration carrying that value; with `MEMPALACE_MCP_EVICT_CMD` set to a command that creates a marker file (the marker SHALL NOT appear), and with each other seam and stripped variable of R12 set, `setup` and `build` produce the same output and exit code as with none set; `update` passes `CREWRIG_RELEASE_BASE_URL` to the launcher and strips the rest; `CREWRIG_TLS_CA` pointing at a nonexistent file does not fail `setup`; and, `CREWRIG_TEST_SERVICE_PLATFORM` and `CREWRIG_TEST_SERVICE_BIN_DIR` being stripped, every `setup` run of the tests stays off the host's service manager by placing stub service-manager executables first on `PATH`, or by an equivalent isolation that leaves no unit, task or daemon on the host, which the test verifies. These cases run on Linux and `windows-latest` with no network beyond what this requirement allows, and they are the checks that the rows of R28 cite.
15. **R15 (TLS documentation line).** The line that this requirement added is replaced, as R53 states, by one line saying that `CREWRIG_TLS_CA` is honoured under the commands of the launcher and that only the launcher's own download reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` alone. The line SHALL NOT remove or reword the existing `CREWRIG_TLS_CA` guidance, which stays correct for a checkout of the framework.
16. **R16 (one rule for every organization overlay, 0288 R35 a).** The organization-root resolution of `scripts/lib/setup/org-roots.ts` SHALL own every organization overlay through one declarative table of path classes, and `sourceRoot`, `overlayTiersOf`, the compile of R5 and the validation of R17 SHALL all derive from that table and from nothing else: no overlay SHALL be read from the organization directory by code that names that overlay's file. In a two-root run a source path SHALL resolve to the organization directory when it belongs to one of these classes, and to the version root otherwise: (i) the entries that `ORGANIZATION_OWNED` lists today (`config/ORGANIZATION.md`, `config/TOOLS.md`, `config/SOUL.md`, `config/PROFILE.md`, `config/teams`, `config/expertise`, `config/level`), which become rows of the table; (ii) a path whose last segment has the form `<name>.org.<extension>`, at the root or inside `model-mappings/` (so `AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json` and `model-mappings/<target>.org.yml`); (iii) every path under `artifacts/community/` and `artifacts/org/`; (iv) every path under `extensions/org/`. The counterpart of an organization overlay that the framework owns (`model-mappings/<target>.yml`) SHALL keep resolving to the version root, and the version root's own file of class (ii) or (iii) (the empty `*.org.*` files that the archive carries) SHALL NOT be read in a two-root run, so that an organization with no overlay gets the framework's behavior and never the framework's placeholder. A source path of class (i) to (iv) SHALL be refused, as R32 states for class (i), with the code 1 and a message naming the file, when it is, or passes through, a symbolic link that resolves outside the organization directory; a path of class (ii) to (iv) that does not exist is the absent case of R17. In a checkout run every path SHALL keep resolving to the repository root. The table SHALL be exported in a form a test can extend, and a test SHALL add a path class that has no code of its own (for instance `extensions/org/` replaced by a new `policies.org.yml`) and show that `sourceRoot` resolves it to the organization directory with no other change; a second test SHALL list every path of class (ii) that the framework reads (found by a search of the setup and build modules for the `.org.` form) and show that each one is matched by the table.
17. **R17 (absent and malformed overlays: no silent skip, no error for absence).** Before `setup` or `build` writes anything, a preflight SHALL read every overlay of R16 that the run uses and give each exactly one of three results. Present and valid: it is used (R18 to R23). Absent (the file, or the directory, does not exist, or holds nothing but `.gitkeep`, or the file is empty or only whitespace): the run SHALL continue with the framework's behavior for that overlay and SHALL print on standard output one line that names each absent overlay file and says that nothing was deployed for it, the exit code SHALL be unaffected, and the line SHALL be printed on every run, so that an organization author who mistyped a name sees it. Present and malformed (R20 to R23 define malformed for each file; for `model-mappings/<target>.org.yml` the definition is that of R30, and the failures printed are those of the original checker): the command SHALL end with code 1 naming the file and the reason, before any file of the user's home or of a CLI configuration is written (the `dist/` of the previous successful `build` stays unchanged, as R5 says). The fork-mode rule that a malformed `mcp-servers.org.json` degrades to a warning and an empty result (`org-mcp-fold.ts`) SHALL NOT apply in a two-root run; a checkout run is unchanged. The preflight SHALL be one function shared by `build` and `setup`, so that what `build` reports as valid is what `setup` installs. In `build` the preflight SHALL run before every write, the `.gitignore` of R7 included: a malformed overlay ends `build` with code 1 and leaves the `.gitignore` as it was (R7 is amended below).
18. **R18 (the community tier, from the organization directory only).** `build` and `setup` SHALL compile the tiers `org` and `community` from the organization directory, in one compile that the two commands share (R5): the components of `artifacts/community/skills/`, `artifacts/community/agents/` and the authored types of R19, next to those of `artifacts/org/`. `overlayTiersOf` SHALL offer both tiers in a two-root run (today only `org`), and `setup` SHALL install each tier it built for the selected CLI. The tier `community` here means exactly the `artifacts/community/` directory of the organization directory (0314 R15); the `artifacts/community/` of the version root SHALL NOT be read, and the archive SHALL NOT ship any file under `artifacts/community/` or `artifacts/org/`, so that nothing CrewRig-owned is reintroduced: the role and lifecycle skills and agents that spec 0288 R34 excludes are not in that directory in the archive and are installed by no tier. The tiers `core` and `library` stay those the archive ships. The type `hooks` of both tiers is one of the authored types of R19: spec 0324 defines its format, and R5 and R6 say what `build` and `setup` do with it. A tier directory that is absent or holds only `.gitkeep` SHALL follow R17 (the absent case), and the message of R5 that the organization defines no component SHALL be said when neither tier holds a component of any type. A component of either tier that fails validation SHALL end the command with code 1 naming the source file, as R5 says.
19. **R19 (the authored types of a tier).** For each of the tiers `org` and `community`, `setup` SHALL install the authored types `commands`, `policies`, `mcp-servers` and `themes` that the organization directory holds under `artifacts/<tier>/<type>/`, next to the skills and agents of R18, to the destination that fork mode gives each pair of type and CLI (`docs/cli-matrix.md`, row 12, component management, with row 10 for the setup entries: Claude Code `policies` to its rules home and `mcp-servers` through its MCP registration; Gemini CLI all four types in its home and settings; Copilot CLI `commands` to its skills home and `mcp-servers` to its MCP configuration; Antigravity `policies` to its rules home and `mcp-servers` to `~/.gemini/config/mcp_config.json`, the file of R21 (the destination is the one of spec 0255 requirement 22, deviation (n)), so that a tier server and a server of `mcp-servers.org.json` land in the same file), and `build` SHALL compile `commands` into `dist/<tier>/` for the four CLIs as it compiles skills. The type `hooks` is authored in the same place, `artifacts/<tier>/hooks/`, but has no fork-mode destination: `build` previews it (R5), and its installation is the one that spec 0324 defines, not the one of this requirement. Any other pair of type and CLI that fork mode has no destination for SHALL follow R26. The source of each type is the organization directory of R16 (iii); the install SHALL write nothing in the organization directory (R12). The directory `artifacts/community/mcp-servers/` holds the implementation code of a server the organization develops, as `docs/layers.md` says, and is installed by the same flow as in fork mode, its `<name>.json` declarations translated as R33 states; the declaration channel of third-party servers is the file of R21, a different path.
20. **R20 (`AGENTS.org.md` reaches every CLI).** When the organization directory holds `AGENTS.org.md`, `setup` SHALL deploy it for the selected CLI so that the CLI loads it in every session, whatever repository the user works in: Gemini CLI as `66_ORG_RULES.md` and Copilot CLI as `66-org-rules.instructions.md` and Antigravity as `66_ORG_RULES.md` (the existing descriptors), and Claude Code as a rule file of the rules home that `setup` already writes for it, at the priority 66 after the organization tools. The mechanism that fork mode uses for Claude Code, a native `@AGENTS.org.md` import from a file of the repository, does not exist for a user who is not working inside the organization directory, so the Claude Code descriptor gains the rule file; the deployed copy is taken at `setup` time, as the other three are, and a change of the file reaches the user at the next `update` (R9). The file is Markdown and any text is valid: it is malformed only when it cannot be read as a regular file, which is the code 1 of R17. The descriptors SHALL read the file through R16 and SHALL NOT name an `optional` skip: the absent case is R17.
21. **R21 (`mcp-servers.org.json` is folded for every CLI).** When the organization directory holds `mcp-servers.org.json`, `setup` SHALL translate and fold it into the native MCP configuration of the selected CLI with the precedence of spec 0091 R10 and R11 (a framework-reserved name keeps its framework-managed configuration and the organization declaration is never applied silently in its place; an organization server wins over an operator-added entry of the same non-reserved name, and the warning naming the server that R11 requires SHALL be kept, not dropped): Claude Code through its MCP registration, Gemini CLI and Antigravity in their settings file, Copilot CLI in its MCP configuration. A file that is not valid JSON, whose root is not an object, whose `mcpServers` is present and not an object, or one of whose servers the translator of `scripts/lib/org-mcp.ts` refuses or that R35 refuses, SHALL be malformed under R17, naming the file and the server; in a checkout run such a manifest folds nothing, with one warning on standard error naming the file and the server (spec 0091). A valid file with no `mcpServers` member, or an empty one, is valid and folds nothing, with no warning; a sibling `_example` or `_note` key stays inert (spec 0091). A server that the file declares under a reserved name SHALL be reported as the translator reports it today (spec 0091 R10), not silently dropped.
22. **R22 (`model-mappings/<target>.org.yml` is merged for every CLI).** When the organization directory holds `model-mappings/<target>.org.yml` for `<target>` one of `claude`, `gemini`, `copilot` and `antigravity`, the compile of R18 SHALL merge it over the framework's `model-mappings/<target>.yml` of the version root with the merge of spec 0199 (R8, R9, R15 to R17, R20 to R28 of that spec, unchanged), so that every component that `build` and `setup` compile from the organization directory carries the model that the merged mapping resolves for that CLI. The same mapping SHALL decide the model of every component that `setup` installs for that CLI, the precompiled tier `library` of the archive included: when at least one file of this class declares something (spec 0199 R9), `setup` SHALL compile that tier from the `artifacts/library/` sources that the archive ships (R27) into its temporary directory with the merged mapping, instead of installing the precompiled `dist/library`; when none does, the archive's `dist/library` is installed as today, and no recompile happens. A file `model-mappings/<target>.org.yml` SHALL be malformed under R17 as R30 defines: refused by `checkFile(file, target, true, fail)` on that file alone (a failure it reports or an exception it throws), or named after none of the four targets. A file `model-mappings/<name>.org.yml` whose `<name>` is none of the four targets SHALL end with code 1 naming the file and the four names, since a typo would otherwise be an overlay that never applies (the filename rule of R30). An absent file is the framework mapping alone (spec 0199 R8), with the line of R17.
23. **R23 (`model-prices.org.json` is resolved and validated).** This requirement makes `model-prices.org.json` of the organization directory the single source that the price-list reader of `scripts/lib/usage-price/` (spec 0209) takes its organization overrides from in a two-root run, through R16 and not through the path of a checkout, and SHALL validate it in the preflight of R17: it is malformed when it is not valid JSON, when its root is not an object, or when `entries` or `copilot` is present and not an object, and the code 1 names the file. An absent file is the primary source alone (spec 0209), with the line of R17. This requirement adds no command, no pricing computation and no change to the format of the file: the command that computes prices from it belongs to WP15 (#2237, spec 0288 R32), which SHALL read the file through the resolver of this requirement and the validation of R17 and SHALL NOT add a second path rule.
24. **R24 (`extensions/org/`: the boundary with WP10).** This requirement makes `extensions/org/` resolvable through the class (iv) of R16, so that the work package of the extensions (WP10, #2156) reads organization extensions from the organization directory with no rule of its own. This requirement SHALL NOT read the contents of `extensions/org/`, build, validate or install an extension, define the extension format, or add a command, and `build` and `setup` SHALL print no notice and take no action because that directory exists or does not exist. The rows `ext-org`, `ext-core`, `ext-library` and `ext-authoring` stay owned by WP10, and the install flow of an organization extension is that package's requirement. Spec 0332 (R8, R13) makes the `author` commands `check`, `pack` and `lock` read `extensions/org/` (the declarations, the lock and the organization extensions), and spec 0333 (R1 to R6) makes `author publish` read it too; `build` still does not read it, prints no notice and takes no action because that directory exists or does not exist. *Amended (1.21.0):* `setup` reads it too, for the selected assistant, as spec 0335 R1 to R10 say; the sentence above about `setup` no longer holds.
25. **R25 (per-component install and removal: the row `component-install-unlink`).** The per-component install of fork mode (`install-component TYPE NAME`) SHALL be served in a two-root run by `setup`, which is idempotent (R6): a component added to either tier, or edited in place, SHALL be installed or replaced at the next `setup` run for the selected CLI, and a component that is unchanged SHALL leave its installed copy byte-identical; no command naming one component is added (0288 R35 b: the launcher is the only public surface and `task` targets are not forwarded). The per-component removal of fork mode (`unlink-component`) SHALL be served by the same run through an install record: for each CLI, `setup` SHALL write a record under the user's `~/.crewrig/` (never in the organization directory and never in the CLI's home) that lists every placement of the tiers `org` and `community` that it made for that CLI, namely the files and directories it placed (skills, agents, commands, policy files, the organization-rules file of R20, the hook copies of spec 0324 R14) and the entries it wrote into settings, hook or MCP files (the servers of R19 and R21, the themes of R19, the hook entries of spec 0324 R9). A hook placement SHALL also be removed when its consent is withdrawn or when the run replaced it (spec 0324 R17), under the same digest rule. On a later run, `setup` SHALL remove each recorded placement whose source the organization directory no longer holds, print one line per removal, and update the record to what it now holds. Only a recorded placement SHALL ever be removed: a file or entry that the record does not list, whatever its place and name, and every placement of the tiers `core` and `library` and of the `init-*` skills, SHALL be left untouched. A recorded placement that cannot be removed safely (its current digest differs from the recorded one, or it is gone) SHALL be named in one line and left as it is, and SHALL leave the record. A first run with no record SHALL remove nothing and SHALL write the record; an absent record is that case, not an error. A record that is not valid or not of the expected shape SHALL be treated as empty: the run SHALL say so in one line naming the record file, remove nothing, and write a new record, so that a damaged record never causes a deletion. For each placement the record SHALL hold its path or entry name and a SHA-256 digest of what `setup` wrote: of the content of the file or directory, or of the entry exactly as written into the settings or MCP file. A digest is not a secret, and the record SHALL hold no configuration value in clear. A recorded placement SHALL be removed only when its current digest equals the recorded one; on a mismatch it is left in place, named in one line, and stays in the record. The record's location and format are not a public surface beyond the statement of R27. *Amended (1.21.0):* the copies of an organization extension (spec 0334, spec 0335) are not placements of this record: `setup` SHALL neither list them in it nor remove them through it, and spec 0335 R9 removes them.
26. **R26 (no silent asymmetry between the four CLIs).** For each overlay of R19 to R23 and each of the four CLIs, `setup` SHALL either produce the effect that R19 to R22 name for that CLI, or print one line that names the overlay, the CLI and the reason nothing was installed, with an exit code unaffected, and the pair SHALL be recorded in `docs/cli-matrix.md` in the row of the overlay, so that a gap is a documented `[GAP]` and never an omission. Where fork mode has no destination for a pair of type and CLI, the same gap applies and is recorded, not widened: Claude Code `themes`, Copilot CLI `policies` and `themes`, and Antigravity CLI `themes` (`docs/cli-matrix.md` row 12; the registry is `scripts/lib/manage/descriptors.ts`, read by `scripts/lib/setup/tier-authored.ts`). The type `agents` is no gap on any of the four CLIs: `setup` installs the compiled agents of every tier it installs with the skills, Copilot CLI to `~/.copilot/agents` (spec 0258 R42), so no `Not installed` line names `agents`.
27. **R27 (template, documents and surfaces).** The template `templates/org-repo/` SHALL gain no overlay file and no placeholder directory: absence is the defined state of R17, and a placeholder `mcp-servers.org.json` or `AGENTS.org.md` would be an organization file the author has to delete before it means something. The README of the template SHALL gain one short table naming the overlay paths of R16 and what each does, with the line that each is optional. The implementation pull request SHALL update, in the same diff: ADR-0022 *Public surfaces* table, surface 4 (organization directories), with the overlay paths of R16 and the statement that `extensions/org/` is resolvable and read by WP10 (R24), plus one dated change-log line (R13, 0288 R35 d); `docs/layers.md`, so that the rows of the overlay files say how a two-root run reads them; and `docs/cli-matrix.md` through the row sources under `docs/cli-matrix/rows/` (the file is generated): row 12 (components, where the gaps of R26 sit), row 10 (setup entries), row 7e (`AGENTS.org.md`: Claude Code now deploys a rule file in a two-root run), row 7h (organization-declared MCP servers) and row 35 (the organization mapping, including the `library` tier of R22). The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the `artifacts/library/` sources, which R22 compiles, and the files of the closure of `checkFile` under `scripts/lib/model-mappings` and `scripts/lib/yq-accessors` (the list of R29), which the preflight of R17 and R30 needs; the archive-closure check of R10 SHALL cover them. This does not reopen the exclusion of spec 0288 R34: the `library` tier is one the archive already ships compiled and R34 says colleagues keep receiving, and the sources hold none of the excluded role and lifecycle skills and agents, which a check SHALL assert by name. ADR-0022 *Public surfaces* SHALL also gain, in the same dated line, the statement that `setup` writes an install record per CLI under `~/.crewrig/` (R25). A module that the implementation of R16 to R28 adds under `scripts/lib/` and that a command loads SHALL be listed in `scripts/lib/framework-release/manifest.txt` and covered by the archive-closure check that already exists, and the archive SHALL stay free of any path of the CrewRig repository in shipped content (0288 R38 path classes): a message that a new line of R16 to R28 prints SHALL name no `task` target.
28. **R28 (rows of the matrix and checks, 0288 R33 and R36).** The implementation pull request SHALL flip these rows of `docs/distribution-parity-matrix.md` to `covered` in its own diff, each with the requirement, the merged pull request and the check, and each check SHALL run a two-root run on a fixture organization, on Linux and `windows-latest` (R14): `agents-org` by R20 and R26; `community-tier` by R18 and R16; `authored-types` by R19 and R26; `mcp-org` by R21; `model-mappings-org` by R22; `component-install-unlink` by R25 (its check runs the re-run scenario with an added, an edited and a deleted component, and shows that a core skill and an operator's own file are untouched). The row `model-prices-org` SHALL stay `open`, its evidence rewritten to say that the read, resolution and validation are covered by R23 (with the check that proves them) and that the command is owned by WP15; WP15's pull request flips it, citing R23 and its own requirement. The row `ext-org` is not touched by R16 to R28 (R24).
29. **R29 (the archive ships the checker of spec 0199).** The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL list, file by file, exactly the files of the closure of `checkFile` that it does not already ship: under `scripts/lib/model-mappings/`, `check-file.ts`, `nodes.ts`, `pass-grounds.ts`, `pass-guard.ts`, `pass-offerings.ts`, `pass-org.ts`, `pass-projection.ts`, `pass-shape.ts`, `pass-surfaces.ts`, `pass-totality.ts`, `select.ts`, `surface-find.ts`, `types.ts` and `vocab.ts`; under `scripts/lib/yq-accessors/`, `index.ts`, `load.ts` and `render.ts`. `scripts/lib/model-resolve/ladders.ts` is already shipped through `scripts/lib/model-resolve`. The other files of those two directories (`entry.ts`, `pass-selection.ts` and `targets.ts`, and `comments.ts`) are not loaded by `checkFile` and SHALL NOT be listed, so the archive holds no module of the CrewRig repository beyond that closure. In a run from the extracted archive (the version root of a two-root run), the checker SHALL obtain js-yaml from the vendored build of the version root (`dist/vendor/js-yaml/js-yaml.mjs`, the one `compileOrganization` loads) and SHALL NOT depend there on a bare `js-yaml` specifier, on a `node_modules` directory, or on any file outside the version root, so that it runs from `~/.crewrig/versions/<version>/` under any ancestor `package.json` (R11). In a checkout run, including the `check-model-mappings` gate of CI (`scripts/check-model-mappings.ts`), js-yaml SHALL keep resolving as it does today, and the checker's behavior and results SHALL be identical in both runs. The checker's behavior and its results SHALL otherwise be those of the original, unchanged: this requirement authorizes no change to a pass, a message or a rule of spec 0199, only how js-yaml reaches the module that reads the file. The closure check of R10 SHALL cover the checker: a test SHALL run `checkFile` from an archive built from the manifest alone, with no `node_modules` anywhere above the extracted version, on one valid file and on one refused file, and SHALL assert that every shipped file of the two lists above has all its imports resolved within the archive, failing on any missing file or unresolved import.
30. **R30 (what "malformed" means for a mapping file, and what is left to the merge).** A file `model-mappings/<target>.org.yml` of the organization directory SHALL be malformed under R17 when, and only when, (a) its name is not one of the four targets `claude`, `gemini`, `copilot` and `antigravity` (the filename rule of R22, kept), or (b) `checkFile(file, target, true, fail)` reports at least one failure through `fail`, or (c) it throws, the call being made on that file alone with `isOrg` set to true and no merge performed, so that the failure is the one spec 0199 gives a lone organization file. The second channel is a `ModelMappingsError` that `checkFile` raises for a document the reader refuses outright (`check-file.ts:26`: a multi-document file, an unknown tag), for any error inside a pass (`check-file.ts:50-51`, which wraps what is not already a `ModelMappingsError`, a non-integer rank raised by `select.ts:45` among them) and for the readers of `nodes.ts` (`:50`, `:61`); a file that only fails to parse as YAML is reported through `fail` (rule A0), not thrown. The preflight of R17 SHALL print each failure that `checkFile` reports and the message of an exception that it throws, in the form the original prints it and with the file named, and SHALL end the command with code 1 before any write, as R17 says; an exception SHALL NOT escape the preflight as an unhandled error or a stack trace. The merge itself is unchanged: once a file passes the preflight, the merge of spec 0199 runs as R22 says, with its own handling of what it cannot use (the degrade of `mappingInForce` and the fallbacks of spec 0250 R20), and the preflight SHALL NOT add a test of the merged result. An absent file, or one that holds nothing but comments or an empty mapping that `checkFile` accepts without failure or exception, SHALL follow R17 (the absent case, or a valid file that declares nothing).
31. **R31 (internal surfaces, and what is unaffected).** The files of R29, the checker's functions and the way js-yaml reaches it are internal modules of the archive: they are not a public surface of spec 0288 R12, they carry no SemVer promise, and ADR-0022 *Public surfaces* gains no row for them (R13 and R27 are otherwise unchanged). The exclusions of spec 0288 R34 are unaffected: the files of R29 hold no role or lifecycle skill or agent and no organization-owned file, and the archive stays free of any file under `artifacts/community/` and `artifacts/org/` (R18) and of the framework's own `config/ORGANIZATION.md` and `config/TOOLS.md` (R10).
32. **R32 (no class of the table is exempt).** In a two-root run, a source path of class (i) of R16 SHALL be refused under the same rule as the classes (ii) to (iv): each entry listed in class (i), and any path beneath `config/teams`, `config/expertise` or `config/level` (a catalogue entry, or the directory itself), SHALL be refused when it is, or passes through, a symbolic link (or a Windows junction) that resolves outside the organization directory. "Escaping" has the meaning of R16: a link in the middle of the path counts as much as the last segment, a dangling link is judged by the place it names, and a link that loops is refused. The refusal ends the command with code 1 and a message naming the path (relative to the organization directory, control characters escaped), and nothing is read through the link. The refusal SHALL be raised before `setup` writes anything, by the preflight of R17, so that no file from before or after the refused one is installed either: nothing from a refused path SHALL be written into the CLI rules home or anywhere else, and no partial install of it remains. A link that resolves inside the organization directory (for instance `config/TOOLS.md -> shared/tools.md`) SHALL remain accepted and be read as a regular file; a class (i) path that does not exist SHALL keep its former behavior, unchanged: the preflight inspects class (i) for the link refusal only and prints NO absent line of R17 for a class (i) path (this covers `config/SOUL.md` and `config/PROFILE.md`, whose absence stays permitted by R6 of the parent, and an absent `config/teams`, `config/expertise` or `config/level`); the absent line of R17 stays for the classes (ii) to (iv), and the absence of a required file (`config/ORGANIZATION.md`, `config/TOOLS.md`) keeps its existing "is missing" message. The required-files check that R6 orders before the preflight of R17 SHALL NOT report as missing a path that is a link, dangling or not, resolving outside the organization directory: the refusal of this requirement is reported instead (code 1, the escaping-link message naming the path, no "missing" line), so that the two checks never disagree; for every other path the order of R6 is unchanged. No class of the table of R16 SHALL be exempt from the refusal: a test SHALL assert, for every row of the exported table, that a path of that row which is a link to a file outside the organization directory is refused, so that a row added later cannot regress silently, and a test SHALL assert the three results above (escaping refused, inside accepted, absent unchanged with no absent line) for class (i), including a single entry that is an escaping link beneath a regular catalogue directory (for example `config/teams/ops.md`) and a dangling escaping link at a required file.
33. **R33 (one translation for both organization MCP channels).** Each `<name>.json` of `artifacts/<tier>/mcp-servers/`, in fork mode (`scripts/manage-<cli>-component.ts`, `task install-component`) and in a two-root `setup`, SHALL be read as one neutral server of the vocabulary of R21 (`docs/org-mcp-declaration.md`, Schema) named `<name>`. For Gemini CLI, Copilot CLI and Antigravity it SHALL be written as `orgMcpToNative(<cli>, {<name>: <declaration>})` produces it; for Claude Code it SHALL be registered with `orgMcpClaudeArgv(<name>, <declaration>)`, the whole declaration, stdio and remote, so that a remote tier declaration registers on Claude Code, which it does not today. The result SHALL be byte-identical to what R21 writes for that CLI for the same server under the same name. The verbatim merge SHALL remain for the type `themes` only. The refusals of spec 0091 R10 and R11 (reserved names, operator collision), the destinations of R19 and the install record of R25 are unchanged. The translator contract of spec 0254 R3 is unchanged: this requirement adds callers of the translator and does not edit its byte output.

    The break. Today channel (a) accepts any native shape verbatim, as `docs/cli-matrix/rows/7h.md` documents: Gemini CLI `{"httpUrl": ...}` or `{"url": ...}`, Copilot CLI `{"type":"http","url": ...}`, Antigravity `{"serverUrl": ...}`. A tier declaration SHALL be in the neutral vocabulary only (R21, spec 0254 R3): `transport` and `url` (and `headers`, `timeout`) for a remote server; `command` (and `args`, `env`, `cwd`, `timeout`) for a stdio server. A native remote declaration stops working for every CLI: it has no `transport`, so it is read as a stdio server with no `command`, and R35 refuses it (two-root: code 1 before any write; fork mode: an `Error:` line, status 1, siblings installed; checkout `setup`: the whole manifest folds nothing, with one warning on standard error); and R34 would drop `httpUrl`, `serverUrl` and `type`. When the refusal of R35 or the warning of R34 recognises a known native remote key (`httpUrl`, `serverUrl`, `type` with the value `http` or `sse`, or `url` without `transport`), its line SHALL name the neutral replacement (for example: use "transport": "http" and "url"). Why neutral only: the same `<name>.json` is installed for every CLI that fork mode or `setup` runs for (`scripts/manage-*-component.ts`, `installDeclaration` in `scripts/lib/setup/tier-authored.ts`), and the four native remote shapes differ, so a verbatim native remote declaration was only ever correct for the one CLI whose shape it uses, and Claude Code never registered it (`registerClaudeMcp` requires `command`). The stdio shape `{command, args, env}` is common to the four CLIs and stays valid. Migration: rewrite the declaration in the neutral vocabulary; `docs/org-mcp-declaration.md` (R36) carries the migration note.
34. **R34 (members outside the vocabulary).** A member that the vocabulary of R21 does not define for the server's transport SHALL NOT be written to any CLI configuration, in either channel (a tier declaration of R33 and `mcp-servers.org.json` of R21), and SHALL NOT reach the arguments of any `claude mcp add`. The run SHALL print on standard output, the stream of the warnings of spec 0091 R10 and R11, one line that starts with `WARNING:` and names the source (the declaration file's path relative to the organization directory, or `mcp-servers.org.json`), the server and the names of the dropped members, control characters escaped, and never their values. The line SHALL be printed exactly once per server and per run. The preflight of R17, one function shared by `build` and a two-root `setup` (R17), prints it as a non-fatal line, in `build` and in a two-root `setup`; the translation step prints it only in the runs that have no preflight, that is fork mode (at each install of the declaration) and a checkout `setup` (at each CLI's translation), so that a two-root `setup` never prints it twice. The exit code SHALL be unaffected. This requirement changes channel (b) (R21), which today drops such members silently, so that both channels behave the same way. A server that declares no such member prints no line. This requirement is the single place where the policy for an unknown member is stated; the policy was decided at the owner gate (open question 1).
35. **R35 (a server with no endpoint).** A stdio server with no non-empty string `command`, or a remote server with no non-empty string `url`, SHALL be refused by a pure check placed beside `checkOrgMcpServer`, in both channels, before the translator of spec 0254 R3 runs. Two-root run: the declaration is malformed under R17, so the command ends with code 1 before any write, naming the file and the server. Fork mode: that declaration is not installed, one `Error:` line names it, the entry ends with status 1, and the sibling declarations are still installed. Checkout `setup`: R35 applies to the manifest `mcp-servers.org.json` only, because a checkout run installs tier `mcp-servers` declarations as fork-mode installs and not through `tier-authored.ts`, which is two-root only; a manifest that holds a server R35 refuses folds nothing, with one warning on standard error naming the file and the server, as a manifest the translator refuses does today (`refusedOrgMcpManifest`, spec 0091), so no delta of spec 0091 is needed. The Claude Code fork handler follows the same rule as the other handlers: for a declaration with no endpoint it prints one `Error:` line naming the declaration and the server, spawns nothing and returns status 1, in place of the line `<name>: missing 'command' field, skipping`. Channel (b) today writes `"command": null` or spawns `claude mcp add ... -- null`, which no CLI can use, and channel (a) installs the declaration verbatim (Claude Code skips it); a native remote declaration (R33, "the break") is refused by this requirement, and its message names the neutral replacement. A server that has its endpoint is unaffected.
36. **R36 (surfaces).** The implementation diff that carries R33 to R35 SHALL update, in the same pull request: `docs/org-mcp-declaration.md` (the sentence "delivered as declared" is replaced by the drop-and-warn rule of R34, and the document states that a tier declaration of R33 uses the same schema); the rows of `mcp-servers` in `docs/layers.md`; `docs/cli-matrix/rows/12.md` and `docs/cli-matrix/rows/7h.md`, then `docs/cli-matrix.md` regenerated from them; the list `scripts/lib/framework-release/manifest.txt` for any new module; a parity test that compares the two channels for the four CLIs, for a stdio server and for an `http` server, run on Linux and on `windows-latest`; and the Copilot golden `scripts/tests/fixtures/install-golden/mcp-merge/copilot.json.golden`, regenerated (Copilot CLI gains `"type": "stdio"`). Tests SHALL cover R34 and R35 in both channels and in the three runs (fork, two-root, checkout), and the `build` preflight line.
37. **R37 (precedence over spec 0255 R8).** For the type `mcp-servers`, R33, R34 and R35 take precedence over two sentences of spec 0255 requirement 8. First, the `claude` sentence, in its fragments "spawn the `claude` binary (`claude mcp list`, then `claude mcp add --scope user <name> -- <command> <args…>`)" and "`<name>: missing 'command' field, skipping` (indented by two spaces)" and "return the shell's statuses": the argv is replaced by `orgMcpClaudeArgv(<name>, <declaration>)` (stdio and remote), and the `missing 'command' field, skipping` line is replaced by the refusal of R35 (one `Error:` line, status 1). Second, the sentence "The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into `~/.copilot/mcp-config.json`, `~/.gemini/config/mcp_config.json` and `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the shell's `jq` expression does" (the path of `antigravity` as deviation (n) of spec 0255 requirement 22 sets it): the entry is replaced by what `orgMcpToNative` produces (R33), minus the members R34 drops, and a declaration with no endpoint is refused (R35). Unchanged and still as requirement 8 states them: the lines `<name>: already registered, skipping`, `<name>: registered (scope=user)` and `<name>: FAILED — re-run manually: claude mcp add …`, and the error for an absent `claude` binary (`Error: 'claude' CLI required to register MCP servers.`, exit 1). The departures that follow (Copilot CLI gains `"type": "stdio"`, members outside the vocabulary are dropped with the warning of R34, Claude Code registers a remote declaration, a declaration with no endpoint is refused with an `Error:` line instead of the `missing 'command' field, skipping` line, native remote declarations are refused) are deviations of spec 0255 requirement 22 owned by this spec. The type `themes` keeps requirement 8 as written. The rest of requirement 8 (the files written as requirement 12 states, the backup, the atomic write, the `Merged:` line) is unchanged.

    For the type `mcp-servers`, this requirement also narrows the out-of-scope line of spec 0091 "Validating, health-checking, deduplicating, or normalizing org-declared servers — they are delivered as declared, never audited": the shape of a declaration is normalized (R33, R34) and checked for an endpoint (R35); R39 to R41 add the key rules of `env` and `headers` (R41), the refusal of control characters in their values (R39) and the type checks of `cwd`, `timeout`, `args`, `env` and `headers` (R40); apart from those, the content of `command`, `args`, `env`, `url` and `headers` stays unaudited, and no health check or deduplication is added.
38. **R38 (the configuration file is not exempt).** In a two-root run (`node crewrig build`, `setup` or `update`), `crewrig.config.toml` at the root of the organization directory SHALL be refused under the same rule as the overlay paths of R16 and R32: when it is, or passes through, a symbolic link (or a Windows junction) that resolves outside the organization directory. "Escaping" has the meaning of R16: the file itself or a link in its path counts, a dangling link is judged by the place it names, a link that loops is refused. The refusal SHALL happen at the organization-directory check of R4 of the parent, which every one of the three commands runs first, so before anything else is read or written: the command exits 1 with a message naming the path (control characters escaped), nothing is read through the link, and nothing is written (no `.gitignore` change in `build`, no `dist/`, nothing in the CLI homes for `setup`, no pull for `update`). A dangling escaping link SHALL be reported as the escaping-link refusal, never as "crewrig.config.toml is missing". A link that resolves inside the organization directory (for instance `crewrig.config.toml -> shared/crewrig.config.toml`) SHALL be accepted and read as a regular file; an absent file keeps its existing "is missing" message. A dangling link whose target stays inside the organization directory is not an escaping link: `refuseEscapingLink` accepts it, the read then fails, and the command exits 1 with the existing "is missing" message, as for an absent file. The check SHALL use the existing `refuseEscapingLink` of `scripts/lib/setup/org-roots.ts`; no second link check SHALL be added. The single-root (checkout) run is unchanged. Regression tests SHALL cover, in the suites that already cover links and junctions (`scripts/tests/crewrig-org-roots.test.ts`, `scripts/tests/crewrig-org-preflight.test.ts`): a POSIX symbolic link outside (refused, code 1, path named, nothing written), a link inside (accepted), a dangling escaping link (refused as escaping), and, where those suites already run a junction case, a Windows junction outside (refused).
39. **R39 (no control character in a header or `env` value).** A `headers` value and an `env` value SHALL be refused when it holds a character of U+0000 to U+001F (CR, LF, NUL and TAB included), U+007F (DEL) or U+0080 to U+009F (C1). The refusal SHALL be made by the pure check that R35 places beside `checkOrgMcpServer` and `checkOrgMcpEndpoint` in `scripts/lib/setup/org-mcp-claude-argv.ts`, in every place that check runs, so that it holds on both channels (a tier `mcp-servers` declaration of R33 in fork mode and in a two-root `setup`, and `mcp-servers.org.json` of R21 in a two-root `setup` and a checkout `setup`) and for the four CLIs (Gemini CLI, Copilot CLI, Antigravity, Claude Code) alike, before the translator of spec 0254 R3 runs. It is a malformed declaration handled exactly as R35 handles one: two-root run, code 1 before any write, naming the file and the server; fork mode, no install of that declaration, one `Error:` line, status 1, siblings installed; checkout `setup`, the manifest folds nothing, with one warning on standard error naming the file and the server. The message SHALL name the server and the member (`env.<KEY>` or `headers.<Name>`, the key with control characters escaped) and SHALL NOT contain the value, which may be a secret. C1 is refused with C0 and DEL for consistency with `escapeControl`, which treats the three ranges as one class of character that a terminal may act on (U+009B is a CSI). A value with no such character, an empty string and a null value (which `joined` reads as a bare key) stay accepted as today. The set is the same on POSIX and on Windows, so that the same declaration is accepted or refused on both.
40. **R40 (member types).** The same check SHALL refuse, for the four CLIs alike: a `cwd` that is not a string; a `timeout` that is not a JSON number, or a number that is not an integer, or negative; an `args` that is not an array, or that holds an element that is not a string (`{}`, `null`, `3`, `false`); an `env` or a `headers` that is not an object, or one of whose values is neither a string nor null. A member that is absent, null or false SHALL stay "not declared", as `addIfTruthy` reads it today, and be accepted; `timeout: 0` and an empty `cwd` string, `args` array or `env` object stay accepted as declared. The check applies to the stdio members for a stdio server and to `headers` and `timeout` for a remote one; a member of the other transport is a member outside the vocabulary, which R34 drops, and it SHALL NOT be type-checked. The refusal is handled as R39 states, and its message names the server and the member (`cwd`, `timeout`, `args[<index>]`, `env.<KEY>`, `headers.<Name>`) and the expected type, never the value. Claude Code receives no `timeout`, but a `timeout` of the wrong type SHALL be refused for it too, so that one declaration is accepted by all four CLIs or by none.

    The break. A declaration accepted today is refused after R39 and R40: a header or `env` value that holds a control character, TAB and LF included, so that a TAB in a header value and a multi-line `env` value such as a PEM private key are refused (written as is by Gemini CLI, Copilot CLI and Antigravity today), and a `cwd`, `timeout` or `args` of the wrong type, or a fractional `timeout` (written as is by the same three CLIs). This is deliberate: a CR or LF in a header value splits the HTTP request line of a CLI that writes it unescaped, a NUL or other control character is read differently by each CLI, and four CLIs that disagree on one declaration are the defect of finding S5 (R33). Migration: rewrite the value without control characters (a multi-line value must be removed or encoded by the server, for example in base64); give `timeout` as a JSON integer at least 0, `cwd` as a string and `args` as an array of strings (write `3` as `"3"`). `docs/org-mcp-declaration.md` (R46) carries the migration note.
41. **R41 (key rules, on every CLI).** A `headers` key SHALL be an RFC 7230 token, that is, be one or more of the characters ``! # $ % & ' * + . ^ _ ` | ~ -``, digits and ASCII letters (`HEADER_NAME`), and an `env` key SHALL match `/^[A-Za-z_][A-Za-z0-9_]*$/` (`ENV_KEY`), as `joined` enforces for `claude mcp add` today. A key that fails SHALL be refused by the shared check, for the four CLIs and in every place R39 lists, as a malformed declaration handled as R39 states; the message names the server and the key with control characters escaped. The empty key, a key with a colon, a space, a non-ASCII character or a NUL fails the header rule; the empty key, a key with `=`, a leading digit or a leading `-` fails the env rule. Why: `claude mcp add --header "K: V"` splits at the first colon, and `-e K=V` at the first `=`, so a key outside these sets changes the meaning of the argument; the other three CLIs write a key as is, and one declaration SHALL NOT be valid for some CLIs only. This requirement states a rule that exists in code since `cb3a3228` and in no spec; where the check of a channel did not run it for a CLI before (the checkout fold of the other three CLIs), this requirement extends it, a break of the same kind as R39.
42. **R42 (frozen vocabulary lists).** `STDIO_KEYS` and `REMOTE_KEYS` of `scripts/lib/extension/validate-mcp.ts` SHALL be typed `readonly string[]` and SHALL be frozen (`Object.freeze`), since they decide which members the R34 line names; no caller SHALL be able to add to, remove from or reorder them at run time. Their contents and order are unchanged. The extension channel (`validateMcpShape`) reads them as before.
43. **R43 (Windows launch planner).** In `scripts/lib/worktree-claim/launch-windows.ts`, inside an argument that the planner wraps in quotes (`allowSpaces: true`), the characters refused SHALL be those `UNSAFE_PATH` refuses today (U+0000 to U+001F and `% ! " & | < > ^`) plus U+007F (DEL) and U+0080 to U+009F (C1); the same set SHALL apply to the resolved path of a `.cmd` or `.bat`, which `UNSAFE_PATH` also tests. A refused argument yields the `refused` plan of today and nothing is spawned. `createSpawner` (`scripts/lib/setup/spawner.ts`) SHALL pass `allowSpaces: true` to `planWindowsLaunch`, as `runClaude` does, so that on Windows a header value with a space (`Authorization: Bearer x`) or a path with spaces, given to a `.cmd` or `.bat` such as an npm `claude.cmd`, is quoted and spawned instead of refused, on the R21 channel as in fork mode. `planWindowsLaunch` has six callers: `scripts/lib/setup/spawner.ts:61` (`createSpawner`), `scripts/lib/manage/mcp-claude.ts:99` (`runClaude`), `scripts/lib/packaging/spawn-sync.ts:35`, `scripts/lib/worktree-claim/launch.ts:43`, `scripts/lib/install/spawn.ts:46` and `scripts/lib/monorepo-release/spawn.ts:41`. For every caller, a resolved `.cmd` or `.bat` path or an argument that holds DEL or C1 is newly refused (`UNSAFE_PATH` also judges the resolved path, `launch-windows.ts:172`). Effect on the other callers of `createSpawner` (`flow.ts`, `prerequisites.ts`, `hooks-rewrite.ts`, `session-recording.ts`, `usage-capture*.ts`), which receive the spaces and parentheses widening: the planner still refuses every `cmd.exe` metacharacter, control character, DEL and C1, and an argument that ends in a backslash; the only change is that a space or a parenthesis inside an argument, which a `.cmd` or `.bat` launch refused, is now quoted. A `.exe` or `.com` launch is unaffected (it is spawned without `cmd.exe`). This widening is accepted for all callers: within the quotes the wrapper adds, a space and a parenthesis are literal, as the comment of `UNSAFE_PATH` states.
44. **R44 (bidirectional controls in the R34 line).** The R34 line of `droppedOrgMcpWarning` SHALL write each bidirectional control character of the source, the server name and the member names (U+202A to U+202E and U+2066 to U+2069) as `\u` followed by four lower-case hexadecimal digits (U+202E as the six characters `\u202e`), in addition to the escaping of C0, DEL and C1 (`\xNN`) that the line carries today, so that the printed line holds no character that reorders it. This is limited to the R34 line: `escapeControl` and every other printed line keep their behavior, and a bidi character in a name stays valid there. The line carries no value, as R34 states.
45. **R45 (names the catalogue does not offer).** On POSIX a backslash is an ordinary byte of a file name, and only `path.sep` separates path segments. `catalogueEntries` (`scripts/lib/setup/catalogue.ts`) SHALL nevertheless, on every platform, omit from the entries it returns any `*.md` name that holds a backslash or a character of U+0000 to U+001F or U+007F, so that the choice made on one platform is the one made on the others, a backslash being a separator on Windows. The omission is deliberate and silent: no warning, no error, no change of an exit code, and the other entries are offered as before. A name with a C1 or bidi character is not omitted (it is escaped when printed, spec 0250 R35). This states what `UNSAFE_NAME` does and does not amend R32, which governs links.
46. **R46 (surfaces).** The implementation diff that carries R39 to R45 SHALL update, in the same pull request: `docs/org-mcp-declaration.md` (Schema: the header-name rule, the env-key rule, the refusal of control characters in values, the member types, and the migration note of "the break"); and the tests below, in two groups. (1) Regression tests for new behaviour, each failing before the fix and passing after: MALFORMED rows in `scripts/tests/manage-mcp-json.test.ts` (fork mode) and `scripts/tests/setup-org-mcp-channel-parity.test.ts` (both channels, the four CLIs) for CR, LF, NUL and DEL in a header value and in an `env` value, a C1 character in a value, a `cwd` object, a `timeout` string, a negative `timeout`, a fraction `timeout` (`1.5`), and an `args` holding `{}`, `null` and `3`, each asserting that no value appears in the message; the same rows in the checkout fold; the header-name rows (a colon, the empty key, a non-ASCII key, a NUL) and the env-key rows (`=`, a leading digit) on the checkout fold of `mcp-servers.org.json` for Gemini CLI, Copilot CLI and Antigravity, which `scripts/lib/setup/org-mcp-fold.ts:155` leaves unchecked today (it runs `checkOrgMcpEndpoint` only); Windows planner tests in `scripts/tests/manage-mcp-claude-windows.test.ts` for DEL and a C1 character inside a quoted argument; a `createSpawner` test on `win32` for a header value with a space and a path with spaces to a `.cmd` (`allowSpaces`); a bidi-escape test of the R34 line (U+202E in a member name and in the server name); and a test that `STDIO_KEYS` and `REMOTE_KEYS` are frozen and reject a `push`. (2) Characterization tests for behaviour that already exists, which pass before and after the fix and pin it: the header-name and env-key rules in fork mode and in the two-root preflight (`joined` at `scripts/lib/setup/org-mcp-claude-argv.ts:44`, called through `scripts/lib/manage/mcp-json.ts:99`, `scripts/lib/setup/org-preflight.ts:116` and `scripts/lib/setup/tier-preflight.ts:95`; rows exist at `scripts/tests/manage-mcp-json.test.ts:253-263`, to be completed with the colon, empty, non-ASCII, NUL and leading-digit cases); the refusal of each `cmd.exe` metacharacter `% ! " & | < > ^` by the Windows planner (`UNSAFE_PATH`, existing test `scripts/tests/manage-mcp-claude-windows.test.ts:70`); and a `catalogueEntries` test that a backslash name and a control-character name are omitted on POSIX with no output (R45). `docs/cli-matrix/rows/7h.md` SHALL be updated, and `docs/cli-matrix.md` regenerated from it, only if the implementation changes a behavior that row lists (that row states the vocabulary, the R34 line and the shared translation, so a sentence on the refusals of R39 to R41 is added there); no other CLI integration row changes.
47. **R47 (a record written before the move stays readable).** The pair (`.gemini/antigravity-cli/settings.json`, key `mcpServers`), the file and key that `ANTIGRAVITY.mcp.file` named before deviation (n) of spec 0255 requirement 22 moved it, SHALL stay an accepted legacy shape of the Antigravity install record (R25), for reading only: the shapes of the record SHALL accept it in addition to the pair derived from the descriptor, so that an Antigravity record written before the move is not treated as empty and every other placement it lists (skills, agents, commands, policies, the organization-rules file, the entries of `mcp_config.json`) is kept and handled as R25 says. A recorded entry at the legacy pair is a recorded placement like any other: it SHALL be removed from `~/.gemini/antigravity-cli/settings.json` only when the organization directory no longer holds its source and its current digest equals the recorded one (a mismatch is named in one line and left, as R25 says), and nothing else in that file SHALL be touched. While its source is still held, the run SHALL write and record the entry in `~/.gemini/config/mcp_config.json` (R19 as amended below), SHALL leave the old entry in place, and SHALL keep the legacy placement (the old pair, with the digest recorded earlier) in the record it writes, since the old file still holds what an earlier `setup` wrote there (R25: "update the record to what it now holds"). When the source is later gone, both placements are removed under the R25 digest rule, each digest-checked: a mismatch is named in one line and left, as R25 says. The legacy shape SHALL be written only by carrying over a placement read from an earlier record, never for a new placement, and SHALL NOT be accepted for any other CLI.

    The implementation pull request SHALL record the move where R26 requires it: `docs/cli-matrix/rows/12.md` (lines 58 to 63, the Antigravity paragraph that names `mcp-servers` to `settings.json`) SHALL name `~/.gemini/config/mcp_config.json` as the `mcp-servers` destination, then `docs/cli-matrix.md` SHALL be rebuilt from `docs/cli-matrix/rows/`. This follows R36, which already ties those rows to the same pull request.
48. **R48 (`init-expertise` is a distribution skill).** The distribution skills of R8 and R6 SHALL be four: `init-team`, `init-soul`, `init-personal-profile` and `init-expertise`. For each CLI, `setup` SHALL install `init-expertise` from the compiled output of the version root to the user-level skills directory where it installs `init-team` (Claude Code `~/.claude/skills`, Copilot CLI `~/.copilot/skills`, Antigravity CLI the skills directory of its home, Gemini CLI `~/.gemini/skills`; Gemini CLI receives it as a skill directory, not as a command), SHALL name it in the line that announces the distribution skills, and SHALL leave its placement out of the install record of R25 (never recorded, never removed), as for the three others. When the pinned version lacks its source, `setup` SHALL print the message it prints for a missing distribution skill, exit 1 and install nothing of that skill. The skill SHALL need no file of the version root: it writes `config/expertise/<name>.md` of the organization directory, and an organization with no `config/expertise/` receives the directory from the skill's scaffold. Row `init-expertise-skill` of `docs/distribution-parity-matrix.md` flips to `covered` in the implementing pull request. The archive content that this requires is spec 0310 R19.
49. **R49 (`catalog`: the update path of the catalogs).** The entry point SHALL serve a fifth command, `catalog`, with the subcommands `status` and `adopt`; any other subcommand, a missing subcommand, an unknown option, a repeated `--org-dir`, a missing option value, and `--overwrite` on `status` SHALL exit with code 2 and write nothing, listing the two subcommands. Both subcommands accept `--org-dir <path>` as R2 defines it, take the organization directory check of R4, and read the pinned version root as R8 does for the templates (the `version` member of `crewrig.pin.json`; a pin that supplies no version, an uncached version, or a cached version lacking `config/teams`, `config/expertise` or `config/level` stops with the one message of R8 that names `node crewrig setup --cli <name>`, exit 1, nothing written). `catalog` is a command of the entry point like `build`, `setup` and `update`, so the statements of R2 (`--org-dir`), R3 (exit codes 0, 1 and 2 only, never 10 to 14, one message that names the file or step and no credential or stack trace) and R10 (framework data read from the version root only) that speak of "the three commands" apply to it as well; they are read so by this requirement. The command SHALL use no environment variable, no network and no `git` process. The three **catalogs** are `config/teams`, `config/expertise` and `config/level`; an **entry** is a regular file directly inside one of them whose name is accepted by the catalogue picker of `setup` (a `.md` file, no leading dot, no backslash or control character in its name); any other file of the pinned catalogs is ignored. Both subcommands refuse, before reading or writing anything, a catalog directory or an entry of the organization directory that is a link, or lies behind a link, resolving outside the organization directory, as R32 refuses it (exit 1, the path named, nothing read through the link and nothing written). An organization entry that is a link resolving inside the organization directory is compared by the bytes it resolves to, and `adopt` never writes through it nor replaces it: it names it on a `Left` line.

    - `status` SHALL write nothing. For each catalog in the order `teams`, `expertise`, `level`, and for each entry in ascending byte order of its name, it SHALL print one line `new <catalog>/<file>` when the pinned version holds the entry and the organization directory does not, `changed <catalog>/<file>` when both hold it with different bytes after every carriage return that precedes a line feed is read as a line feed on both sides (so a checkout that converted line endings is not reported as changed), and no line when the bytes are equal or only the organization holds the entry; then it SHALL print one summary line `Catalogs: <n> new, <c> changed, <s> same, <o> organization-only.`, and exit 0 whether or not a difference was found.
    - `adopt` SHALL copy every `new` entry into the organization directory, creating a missing catalog directory; SHALL replace a `changed` entry only when `--overwrite <catalog>/<file>` (repeatable) names it; SHALL print `Wrote <catalog>/<file>` for each file it wrote and `Left <catalog>/<file> (changed upstream; --overwrite names it)` for each `changed` entry it did not replace; and SHALL never delete, rename or modify an organization-only entry, an unnamed `changed` entry, or any path outside the three catalogs. A `--overwrite` value that does not name a `changed` entry of the pinned version (an unchanged, an absent or an organization-only entry, or a malformed value) SHALL exit with code 2 before anything is written. Each file SHALL be written whole or not written (a sibling temporary file renamed over the target), a second run with the same arguments and no `--overwrite` SHALL write nothing, and a repeated `--overwrite` of an entry that is now equal SHALL exit with code 2 as the previous sentence says, and `adopt` SHALL NOT stage or commit anything. A failure while writing SHALL exit 1 naming the file, leaving every file written before it in place and no partial file.
    - An organization directory with no catalog directory at all SHALL see every entry of the pinned catalogs as `new`; `status` and `adopt` SHALL NOT treat the absence as an error.

    No run of `build`, `setup` or `update` SHALL create, modify or delete a file of the catalogs. Row `catalog-updates` of the parity matrix flips to `covered` in the implementing pull request. This requirement adds one command to the public surfaces of ADR-0022 (surface 2, launcher commands), updated in place with a dated change-log line (0288 R35 (d)).
50. **R50 (`setup` points to the catalogs).** At the end of its summary, a `setup` run (and therefore an `update` run) SHALL print the single line `Catalogs: <n> new and <m> changed upstream; run node crewrig catalog status.` when `n + m` is above zero, `n` and `m` counted as `catalog status` counts `new` and `changed`, and SHALL print nothing when both are zero or when the catalogs cannot be compared; that comparison SHALL write nothing and SHALL NOT change the exit code of `setup`.
51. **R51 (the entry serves the families of spec 0319).** The framework entry point SHALL serve, in addition to `init` and the commands of R1 (`build`, `setup`, `update` and `catalog`), the four commands `mempalace`, `history`, `usage` and `machine`, whose subcommands, arguments, exit codes (`0`, `1`, `2`, never 10 to 14), environment policy and output rule are those of spec 0319 (R1 to R9). R2 and R3 of this spec govern `build`, `setup` and `update`, and R49 `catalog`; the families take no `--cli` and no `--answer`, take `--org-dir` only where a spec names an exception (spec 0319 R2, R3), and read the configuration of the organization directory only as that spec states. The list in the message of an unknown command and of an empty invocation SHALL name every command the entry serves, so that it stays correct whatever the number of commands.
52. **R52 (`CREWRIG_TLS_CA` is read by `setup` and `update` for the TLS step).** `setup` and `update`, and the run that `update` starts in step (c) of R9, SHALL NOT remove `CREWRIG_TLS_CA` from their environment, and SHALL read it as the TLS step of fork mode reads it, as spec 0319 R10 states (a path used only as a path, a value outside the allowed form or an unreadable file ignored with one warning on standard error that never prints the file's content, no change of the exit code, the standard bundle variables first). `build` reads no TLS setting and SHALL keep removing `CREWRIG_TLS_CA` from its environment, like every other variable of the classes of R12 that this requirement does not release. Every other variable of the classes of R12 stays stripped, in particular `CREWRIG_USAGE_ROOT`, every `CREWRIG_TEST_*` and every `MEMPALACE_*` outside the allowlist, and the allowlist stays closed. The stripping SHALL still run before any module loads, so that no module sees a stripped variable.
53. **R53 (the runbook line is reversed).** The implementation pull request SHALL replace, in `docs/runbooks/custom-ca-tls-trust.md`, the one line that R15 required by exactly one line saying that `CREWRIG_TLS_CA` is honoured under `node crewrig setup`, `update` and the other commands of the launcher, as in a checkout of the framework, and that the launcher's own download of the archive, before any of them runs, reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` only. The existing `CREWRIG_TLS_CA` guidance for a checkout stays.
54. **R54 (archive content and surfaces).** The archive SHALL contain what spec 0319 R12 requires for the subcommands of the families, and the closure test of R10 SHALL run each subcommand of spec 0319 R2 as spec 0319 R12 states. The change-log line of `docs/adr/0022-distribution-model.md` (*Public surfaces*) for the four families (surface 2: commands, exit codes `0`, `1` and `2`, and the per-family environment allowlist) is written by the implementation pull requests of spec 0319 (its R13), once per pull request that adds a subcommand, and is not written by a second pull request of R51 to R54; the implementation of R51 to R54, which has no command of its own, SHALL update in place only the surface-2 environment-variable statement of R13 for `CREWRIG_TLS_CA` (read by `setup` and `update`, not stripped) with one dated line, and SHALL add no section.
55. **R55 (the entry serves the `author` family; one exception for `usage price`).** R1 SHALL read as serving, in addition to `init`, `build`, `setup`, `update` and the commands that R49 (`catalog`) and R51 (`mempalace`, `history`, `usage`, `machine`) add, the command `author` with the subcommands `format`, `check`, `evals`, `promote`, `pack`, `lock` and `publish` (spec 0320 R1, spec 0332 R13, spec 0333 R1). The refusal of R1 for any other command, and its message listing the commands, are unchanged and the list SHALL name every command the entry serves, `author` included. R2 to R4 apply to `author` as 0320 R1 states: `--org-dir` at most once, the organization directory check of R4 first, the codes `0`, `1` and `2` of R3, and never a code from 10 to 14. A subcommand that an implementation pull request of 0320 has not yet shipped SHALL NOT be in the accepted list (0320 R19). The family `usage`, its dispatch entry and its other subcommands are those of R51 and spec 0319, and this requirement adds none. Spec 0319 R2 and R3 refuse `--org-dir` for the families and forbid reading the organization directory, 0319 R3 allowing a later spec to name an exception for one subcommand and one named file of that directory, which spec 0320 R14 does for `usage price` and `model-prices.org.json`, and R51 says the families "take `--org-dir` only where a spec names an exception"; `usage price` is that one exception, as spec 0320 R14 states: it accepts `--org-dir` and reads the one file `model-prices.org.json` of the organization directory, applying no check of R4 and reading no `crewrig.config.toml`. This requirement restates the exception so that 0315 holds no two requirements that disagree; spec 0320 carries it, with no delta of spec 0319.
56. **R56 (what the author commands write).** R12 SHALL read as admitting, besides `dist/` and the `.gitignore` for `build`, only these writes in the organization directory, and only by these commands: `author promote` the move of one component from `artifacts/community/` to `artifacts/org/` (0320 R15), `author evals` files beneath `dist/`, by default beneath `dist/evals/<skill>/` (0320 R13), `author pack` the archives beneath `dist/extensions/` (0332 R10), and `author lock` the lock `extensions/org/crewrig-extensions.lock.json` (0332 R5, R6); `author publish` writes the same two places, `dist/extensions/` and the lock, and on the forge only what spec 0333 R3 and R6 name (0333 R2, R5, R6). `author format` and `author check` SHALL write nothing there, and `usage price` writes nothing there either (it MAY write the user-level price store that fork mode writes). `setup` and `update` are unchanged: they write nothing in the organization directory.
57. **R57 (archive content).** R10 SHALL read as also requiring the archive to contain the generated format reference at `dist/reference/organization-format.md` (0320 R4), the library skill `org-authoring` in both its source and its compiled forms (the `artifacts/library` entry and `dist/library` already shipped by R27 cover them), and every module the `author` commands of R55 load, listed in `scripts/lib/framework-release/manifest.txt` file by file or as the tree the closure enters. The archive-closure test of R10 SHALL run each subcommand of the `author` family from an archive built from the manifest alone and fail on any missing file; the run of `usage price` belongs to the test of spec 0319 R12. The archive SHALL still ship nothing beneath `artifacts/org/` or `artifacts/community/` (R18), and the assertion by name of R27 that no excluded role or lifecycle skill or agent is shipped SHALL still pass with the new skill.
58. **R58 (surfaces and documents).** The implementation pull requests of 0320 SHALL update in place, with one dated change-log line each, the rows of the *Public surfaces* table of `docs/adr/0022-distribution-model.md` for surface 2 (the command `author` with its subcommands, options and exit codes of R55, and, for `usage price`, only the `--org-dir` exception, the rest of that row being that of R51 and R54) and surface 4 (`dist/evals/` as an output of `author evals`, and `artifacts/org/` and `artifacts/community/` as the subject of the checks and the promotion); SHALL add to the README of the template `templates/org-repo/` one short table of the author commands, each marked optional; and SHALL state in `docs/layers.md` how the two tiers are read by them. The matrix rows of 0320 R18 flip in the pull requests that cover them; the row `model-prices-org` flips citing R23 and 0320 R14, as R28 said.

## Scenarios

### Happy path

**Scenario:** setup installs the organization content from the cloned repository

```text
Given a clone of an organization config repository whose pin names a cached framework version, with one organization skill and a config/ORGANIZATION.md
When  the user runs `node crewrig setup --cli claude`
Then  the organization's teams, roles and levels are offered, the organization skill and the framework content are installed for Claude Code, the hooks name the scripts of the pinned version, no template was written anywhere and no temporary directory remains, the organization directory is unchanged (`git status` is empty), config/SOUL.md and config/PROFILE.md do not exist, and the exit code is 0.
```

**Scenario:** update picks up a new pin and installs it

```text
Given a clone whose upstream holds a commit that changes crewrig.pin.json to a version that is not cached yet, and a local server serving its archive
When  the user runs `node crewrig update --cli claude`
Then  the checkout is fast-forwarded, the launcher fetches and verifies the new version, `setup` runs from it and rewires the hooks to its directory, and the exit code is 0.
```

**Scenario:** the personal files stay out of the repository

```text
Given a repository whose committed .gitignore holds the lines that `build` ensures, on which `setup` has run, and a user who then runs the init-soul and init-personal-profile commands with the repository as working directory
When  the user runs `git status`
Then  config/SOUL.md and config/PROFILE.md exist, were written from the organization's own committed templates when it has them, and otherwise from the version root of the pinned version, and are not listed.
```

**Scenario:** build makes the personal files ignored

```text
Given an organization directory with a .gitignore that holds only node_modules
When  the author runs `node crewrig build`
Then  the file keeps node_modules and gains config/SOUL.md, config/PROFILE.md and dist/, each on its own line, and a second run changes nothing.
```

**Scenario:** update on a clone where setup already ran

```text
Given a clone where `setup` has run, whose `git status` is empty, and an upstream commit that changes .gitignore and moves the pin
When  the user runs `node crewrig update --cli claude`
Then  the fast-forward pull succeeds with no local change in its way, the new version is fetched, `setup` runs from it, and the exit code is 0.
```

**Scenario:** a hostile ancestor package.json does not break the framework

```text
Given a package.json declaring "type": "commonjs" in the user's home directory and the version directory under ~/.crewrig/versions/
When  the user runs `node crewrig build` and a wired hook runs
Then  both behave as with no such file: the same exit code, no module-type error and no warning on standard error, because the archive root holds a package.json with {"type":"module"}.
```

**Scenario:** build on an empty organization

```text
Given an organization directory whose artifacts/org/skills and artifacts/org/agents hold only .gitkeep
When  the author runs `node crewrig build`
Then  the exit code is 0, a message says that no organization component exists, and the .gitignore holds the three lines of R7.
```

**Scenario:** an allowlisted setting reaches setup

```text
Given a copy of the template with a locally built archive, and the environment holds MEMPALACE_MCP_HOST=127.0.0.2, MEMPALACE_MCP_PORT=8765, MEMPALACE_CHROMA_HOST=127.0.0.3, MEMPALACE_CHROMA_PORT=8011, MEMPALACE_PALACE_PATH=<a temporary path> and MEMPALACE_PYTHON=<a stub interpreter>
When  the user runs `node crewrig setup --cli claude`
Then  the memory-server and Chroma configuration that setup writes, and the interpreter and palace path it uses, carry those six values, and the endpoint recorded in what setup writes equals the endpoint that a hook, and the Chroma wrapper, resolve from the same environment.
```

**Scenario:** a test seam has no effect on setup

```text
Given the environment holds MEMPALACE_MCP_EVICT_CMD set to a command that creates a marker file, and MEMPALACE_MCP_EXPECTED_PID, MEMPALACE_MCP_LISTENER_PID, MCP_DAEMON_REPLACE_DEADLINE, MEMPALACE_MCP_LABEL, MEMPALACE_MCP_UNIT, CREWRIG_USAGE_ROOT and a CREWRIG_TEST_* variable all set
When  the user runs `node crewrig setup --cli claude`, then `node crewrig build`
Then  the marker file does not exist, the daemon label and unit are the defaults, no usage directory is created under CREWRIG_USAGE_ROOT, the result is byte-identical to a run with none of these variables set, and the exit code is the same.
```

**Scenario:** update strips the same variables for the run it starts

```text
Given the environment of the previous scenario plus CREWRIG_RELEASE_BASE_URL naming a local server
When  the user runs `node crewrig update --cli claude`
Then  the launcher run of step (c) of R9 reaches the local server through CREWRIG_RELEASE_BASE_URL, and the setup it starts behaves as in the previous scenario.
```

In addition, `update` passes `CREWRIG_TLS_CA` to the run it starts (R52), as the scenario "CREWRIG_TLS_CA reaches the TLS step of setup" shows for `setup`.

**Scenario:** an organization run skips two steps and adds one

```text
Given the setup step list of each CLI descriptor (claude, copilot, gemini, antigravity), as a checkout run takes it
When  the step list of an organization (two-root) run is derived from it
Then  it contains neither `deps-install` nor `copilot-workspace-files`; it contains `distribution-skills` exactly once, immediately after `tiers`; every other step of the checkout list is present in the same order; and the step list of a checkout run is identical to the descriptor's, with no `distribution-skills` in it.
```

```text
Given a descriptor whose step list has no `tiers` step
When  the step list of an organization run is derived
Then  `distribution-skills` is placed immediately before the last step (the summary).
```

**Scenario:** the archive package.json holds the name and the type

```text
Given the framework release archive built from a checkout whose root package.json declares workspaces and no `type`
When  its root `package.json` is read
Then  it is one JSON object with exactly two members, `name` with the value `crewrig` and `type` with the value `module`, and it is not a copy of the repository's `package.json`.
```

```text
Given the archive-root file and the repository's own root `package.json`
When  the two are compared
Then  the `name` of the archive file equals the `name` of the repository file, so that a rename of the framework's root package fails a check instead of drifting.
```

**Scenario:** build under any ancestor module type stamps package crewrig

```text
Given an organization directory with one skill and a pinned version root whose `package.json` is the archive's, and an ancestor `package.json` of the version root declaring "type": "commonjs" (a second run: "type": "module")
When  the user runs `node crewrig build`
Then  it exits 0 with no module-type error and no warning on standard error, and every marker in `dist/`, the organization's own skill included, carries `package="crewrig"`, read from the `package.json` of the version root and never from the temporary out root.
```

```text
Given the same organization and a version root whose `package.json` has no `name`
When  the user runs `node crewrig build`
Then  it exits 1 with a message naming the version root's `package.json` and the missing `name`, and the `dist/` of a previous successful build is unchanged.
```

**Scenario:** setup in a two-root run stamps rules with the organization's configuration

```text
Given an organization directory whose `crewrig.config.toml` sets `canonical_repo`, a pinned version root whose `package.json` is the archive's and that holds no `crewrig.config.toml`, and a rule whose authored provenance has `canonical: ${CANONICAL_REPO}`
When  the user runs `node crewrig setup --cli <name>` for each of the four CLIs
Then  the `rules-shared` step succeeds, every deployed rule marker carries `package="crewrig"`, and its `canonical` and `feedback` hold the configured repository with no `${...}` text left.
```

```text
Given the same run where the organization directory has no `crewrig.config.toml`
When  `setup` stamps the rules
Then  the step behaves as `crewrig build` does for the same organization (same resolution outcome for the placeholders), reads nothing from the version root's configuration, and leaves the organization directory unchanged.
```

**Scenario:** the checkout flow is unchanged for the package name and the placeholders

```text
Given a checkout of the repository, whose root `package.json` carries the `name` `crewrig`, and a single-root run of `build` and of `setup --cli <name>`
When  both run
Then  the `package` of every marker is the `name` of that root `package.json`, the placeholders resolve from the checkout's `crewrig.config.toml`, and the output is byte-identical to the run before the rules of R6 and R11 on the package name and the configuration root.
```

**Scenario:** a fully equipped organization reaches all four CLIs

```text
Given an organization directory with a valid `AGENTS.org.md`, a valid `mcp-servers.org.json` declaring one server, `model-mappings/claude.org.yml` declaring one override, a skill and a command under `artifacts/community/`, a policy file under `artifacts/org/policies/`, and a pinned version root whose archive holds no file under `artifacts/community/`
When  the user runs `node crewrig setup --cli <name>` for each of the four CLIs in turn
Then  each run exits 0, installs the organization rules at the CLI's destination of R20 (Claude Code at a rule file of its rules home), folds the server into the CLI's MCP configuration with the precedence of R21, installs the community skill and command and the organization policy at the destinations of R19, compiles every organization component with the merged mapping for the Claude Code run, and writes nothing in the organization directory.
```

**Scenario:** a path class added to the table needs no code

```text
Given the table of R16 extended in a test with the class `policies.org.yml` and no other change
When  `sourceRoot` is asked for `policies.org.yml` in a two-root context
Then  it returns the organization directory, and the same path in a checkout context returns the repository root.
```

```text
Given every file of class (ii) of R16 that the setup and build modules read
When  the table is compared with that list
Then  each file is matched by a class, and a file read by name in the modules and absent from the table fails the check naming it.
```

**Scenario:** an organization with no overlay is unchanged and says so

```text
Given an organization directory with no overlay file, no `artifacts/community/` content and no `model-mappings/`
When  the user runs `node crewrig setup --cli <name>` for each CLI
Then  each run exits 0, the framework's behavior applies for every overlay (the core mapping alone, no organization rules, no organization server, the primary price list), one line on standard output names the absent overlay files, and the placeholder `*.org.*` files of the version root are read by nobody.
```

**Scenario:** accepting every default installs the organization's skills

```text
Given an organization directory whose `artifacts/org/skills/` holds one skill, and a colleague who answers every question of `setup` with the default
When  the user runs `node crewrig setup --cli claude` on an interactive terminal
Then  the question for the organization tier is headed by the organization's skills and agents and offers `yes` first, the skill is installed in the Claude Code home, and a fork-mode `setup` still offers `no` first for its `overlay.org` question.
```

**Scenario:** the community tier is the organization's own

```text
Given an organization directory whose `artifacts/community/skills/` holds one skill, and an archive whose version root holds no `artifacts/community/`
When  the user runs `node crewrig build` then `node crewrig setup --cli claude`
Then  `dist/community/` of the organization directory holds the compiled skill, it is installed in the Claude Code home, and none of the role or lifecycle skills of spec 0288 R34 appears in `dist/` or in the home.
```

```text
Given `artifacts/community/hooks/` holding a file that is not a hook directory
When  `build` or `setup` runs
Then  the command names the file and the reason, the exit code is 1, `dist/` is unchanged and nothing is installed.
```

**Scenario:** extensions/org is resolvable and otherwise untouched

```text
Given an organization directory with a file under `extensions/org/`
When  `build` and `setup` run
Then  `sourceRoot` for that path resolves to the organization directory, no extension is built or installed, no notice is printed about it, and the exit code is 0.
```

**Scenario:** re-running setup is the per-component install and removal

```text
Given a completed `setup` for a CLI, whose install record lists the organization and community placements it made, and then a new community skill added, one organization skill edited, and one previously installed community skill deleted from the organization directory
When  the user runs `node crewrig setup --cli <name>` again
Then  the new skill is installed, the edited skill is replaced, the unchanged ones are byte-identical, the deleted skill's installed copy is removed with one line naming it, and the record lists exactly the placements that remain.
```

```text
Given the same home holding a file that the operator placed in the same directory without `setup`, a `library` skill and `init-team`
When  the user runs `node crewrig setup --cli <name>` again after the deletion above
Then  the operator's file, the `library` skill and `init-team` are untouched, because none of them is in the record.
```

```text
Given a first `setup` run on a home with no install record, and a home whose record is not valid JSON
When  the user runs `node crewrig setup --cli <name>` on each
Then  the first run removes nothing and writes the record; the second run removes nothing, prints one line naming the record as unreadable and treated as empty, writes a new record, and exits 0.
```

```text
Given a recorded placement whose installed file was changed by the operator after the last run, and whose source the organization directory no longer holds
When  the user runs `node crewrig setup --cli <name>`
Then  the file is left in place, one line names it, and it stays in the record.
```

```text
Given an organization directory with a malformed overlay and a `.gitignore` that lacks the lines of R7
When  the user runs `node crewrig build`
Then  it exits 1 naming the overlay and the `.gitignore` is unchanged.
```

**Scenario:** the checkout flow is unchanged for the overlay paths

```text
Given a checkout of the repository and a single-root run of `build` and of `setup --cli <name>`
When  both run
Then  the paths resolve to the repository root, a malformed `mcp-servers.org.json` still degrades to a warning, and the output is byte-identical to the run before the overlay rules of R16 to R28.
```

**Scenario:** a valid mapping file passes and the merge is unchanged

```text
Given an organization directory whose `model-mappings/claude.org.yml` declares one override that `checkFile(file, "claude", true, fail)` accepts, and the same archive
When  the user runs `node crewrig build`
Then  the preflight reports no failure for it, the merge of spec 0199 applies the override to the components compiled from the organization directory exactly as before the preflight of R30, and the exit code is 0.
```

**Scenario:** the checkout resolves js-yaml as before

```text
Given a checkout of the repository, with its `node_modules`
When  `task check-model-mappings` (the CI gate) runs on the committed mapping files
Then  it resolves js-yaml as it did before R29 and reports exactly the results of the run before R29.
```

**Scenario:** the checker runs from the archive alone

```text
Given an archive built from the manifest alone, extracted under a cache directory whose ancestors hold a `package.json` declaring "type": "commonjs" and no `node_modules`
When  `checkFile` is run on a valid and on a refused file
Then  it returns no failure for the first and the original failure for the second, and no import fails.
```

**Scenario:** an overlay linked inside the organization directory is accepted

```text
Given an organization directory whose `config/TOOLS.md` is a symbolic link to `shared/tools.md`, a regular file of the same directory
When  the user runs `node crewrig setup --cli claude`
Then  the command reads `config/TOOLS.md` as it would a regular file, installs its content, and exits 0.
```

**Scenario:** an absent personal file is unchanged

```text
Given an organization directory without `config/SOUL.md` and without `config/PROFILE.md`
When  the user runs `node crewrig setup --cli claude`
Then  the behavior is what it was before R32: the command does not fail on the absence, prints no absent line of R17 for either file, and exits 0.
```

**Scenario:** build is unchanged

```text
Given an organization directory whose `config/TOOLS.md` is a symbolic link to a file outside it, and no other defect
When  the user runs `node crewrig build`
Then  the exit code and the output are those of a run before R32, because `build` reads no class (i) path; the refusal is that of `setup`.
```

**Scenario:** a native key never reaches the CLI

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["a"]}
When  the user runs, in separate runs, fork mode `node scripts/manage-workspace-component.ts install mcp-servers acme` (Gemini CLI), `manage-copilot-component.ts`, `manage-antigravity-component.ts` and `manage-claude-component.ts` with the same arguments, and, in a two-root layout holding the same file, `node crewrig setup --cli <cli>` for each of gemini, copilot, antigravity and claude
Then  `.mcpServers.acme` is {"command":"acme"} for Gemini CLI, {"command":"acme","type":"stdio"} for Copilot CLI and {"command":"acme"} for Antigravity; the Claude Code argv is `claude mcp add --scope user acme -- acme`, with no `trust` or `includeTools`; and each run prints one warning of R34.
```

**Scenario:** both channels write the same bytes

```text
Given a stdio server {"command":"acme","args":["serve"],"env":{"TOKEN":"x"}} and a remote server {"transport":"http","url":"https://x.example","headers":{"Authorization":"Bearer x"}}, each declared once as a tier file `<name>.json` and once in `mcp-servers.org.json` under the same name
When  each is installed for Gemini CLI, Copilot CLI, Antigravity and Claude Code, by fork mode, by a two-root `setup` and by the fold of R21
Then  for each CLI the configuration entry (or the `claude mcp add` argument list) of the tier file is byte-identical to the one of `mcp-servers.org.json`.
```

**Scenario:** a dropped member is named, its value is not

```text
Given a two-root layout whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["SENTINEL-VALUE-7f3a"],"x-note":"SENTINEL-VALUE-9c2e"}, and whose `mcp-servers.org.json` declares the same members for a server `acme2`
When  the user runs `node crewrig setup --cli gemini`, then, in fork mode, `node scripts/manage-workspace-component.ts install mcp-servers acme`
Then  the `setup` run prints on standard output exactly two `WARNING:` lines, one per server: the first names `artifacts/community/mcp-servers/acme.json`, the server `acme` and the dropped members `includeTools`, `trust` and `x-note`, the second names `mcp-servers.org.json`, the server `acme2` and the same members; the fork-mode run prints exactly one line, for `acme`; no output line contains `SENTINEL-VALUE`; each line is printed once per server and per run; and the exit code is 0.
```

**Scenario:** build reports a dropped member without failing

```text
Given an organization directory whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true}
When  the user runs `node crewrig build`
Then  the preflight of R17 prints one `WARNING:` line naming `acme.json`, `acme` and `trust`, and the exit code is 0.
```

**Scenario:** a two-root setup warns once

```text
Given a two-root layout whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true}
When  the user runs `node crewrig setup --cli gemini`
Then  exactly one `WARNING:` line naming `acme.json`, `acme` and `trust` is printed in the whole run, by the preflight of R17, and none by the translation step.
```

**Scenario:** the themes stay verbatim

```text
Given `artifacts/community/themes/acme.json` holds {"name":"acme","type":"custom"}
When  the user installs the type `themes` for Gemini CLI
Then  the entry written under `acme` is {"name":"acme","type":"custom"}, as before R33, with no warning.
```

**Scenario:** a remote tier declaration registers on Claude Code

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}
When  the user runs `node scripts/manage-claude-component.ts install mcp-servers jira`
Then  `claude mcp add --scope user --transport http jira https://jira.example/mcp --header "Authorization: Bearer x"` is spawned, where it printed `missing 'command' field, skipping` before R33 to R35.
```

**Scenario:** a configuration file linked inside the organization directory is accepted

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `shared/crewrig.config.toml`, a regular file of the same directory
When  the user runs `node crewrig build`
Then  the command reads the file as it would a regular file and exits 0.
```

**Scenario:** an organization directory reached through a link is not refused

```text
Given a regular organization directory `/real/org` with a regular `crewrig.config.toml`, and the command run with `--org-dir /link/org`, a symbolic link to `/real/org`
When  the user runs `node crewrig build`
Then  the command is not refused: the organization directory is resolved physically and only a link beneath it that leaves it is judged, so `crewrig.config.toml` is inside and the command exits 0.
```

**Scenario:** a checkout run is unchanged for the configuration file

```text
Given a CrewRig checkout (single-root run) whose `crewrig.config.toml` is a symbolic link to a file elsewhere
When  the maintainer runs the checkout build (`node scripts/build-components.ts`) or the checkout `setup` of the CLI
Then  the behavior is what it was before the check was added: `loadConfig` of the repository root judges no link.
```

**Scenario:** a bidi override in a member name is escaped in the R34 line

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","a\u202eb":1} (a JSON escape: the member name holds U+202E between `a` and `b`)
When  the user runs `node crewrig build`
Then  the one `WARNING:` line of R34 contains the six characters `\u202e` (backslash, u, 2, 0, 2, e) between `a` and `b`, no U+202E character, and the exit code is 0.
```

**Scenario:** a header value with a space reaches a Windows .cmd claude

```text
Given a Windows run where `claude` resolves to an npm `claude.cmd`, and `mcp-servers.org.json` declares {"mcpServers":{"jira":{"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}}}
When  the R21 channel spawns `claude mcp add` through `createSpawner`
Then  the plan is `%ComSpec% /d /s /c` with the argument `"Authorization: Bearer x"` quoted, the process is spawned, and the run registers `jira`, where `createSpawner` refused such an argument before it quoted it.
```

**Scenario:** a backslash name is not offered

```text
Given `config/teams/` holds `ops.md` and, on POSIX, a file named `a\b.md`
When  the user runs `setup` and reaches the team choice
Then  only `ops` is offered, on Linux, macOS and Windows alike, and no line mentions `a\b.md`.
```

**Scenario:** a tier server and an organization server land in the same Antigravity file

```text
Given a two-root layout whose `artifacts/org/mcp-servers/a.json` holds {"command":"a"} and whose `mcp-servers.org.json` declares a server `b` {"command":"b"}, and a fixture home whose `~/.gemini/antigravity-cli/settings.json` holds a statusline entry
When  the user runs `node crewrig setup --cli antigravity`
Then  `<home>/.gemini/config/mcp_config.json` holds both `a` and `b` under `mcpServers`, and `<home>/.gemini/antigravity-cli/settings.json` gains no `mcpServers` key and is otherwise byte-identical to its prior content.
```

**Scenario:** a record written before the move stays readable and a legacy entry is removed when its source is gone

```text
Given an Antigravity install record written before the move that lists a skill placement `s` and a tier MCP entry `a` at (`.gemini/antigravity-cli/settings.json`, `mcpServers`) with the digest of what was written, a fixture home whose `~/.gemini/antigravity-cli/settings.json` holds that entry `a` unchanged and a statusline entry, and a two-root layout that no longer holds `artifacts/org/mcp-servers/a.json` nor the source of the skill `s`
When  the user runs `node crewrig setup --cli antigravity`
Then  no line reports the record as unreadable or treated as empty, the skill placement `s` is removed (it is still known to the record), the entry `a` is removed from `<home>/.gemini/antigravity-cli/settings.json`, that file keeps its statusline entry and is otherwise unchanged, and the record written by the run lists neither placement.
```

Variant: with the source of `a` still held, the same run writes `a` into `<home>/.gemini/config/mcp_config.json`, leaves the old entry in `settings.json`, and writes a record that lists both the new placement and the legacy one (with its earlier digest); once the source is gone, a later run removes both entries, each digest-checked.

**Scenario:** a new upstream catalog entry is found and adopted

```text
Given an organization directory whose `config/teams` holds `ATLAS.md` and `OPS.md` (its own), pinned to a version whose `config/teams` holds `ATLAS.md` (equal bytes) and `FORGE.md`, and whose other two catalogs equal the pinned ones
When  the user runs `node crewrig catalog status`
Then  the output is the line `new teams/FORGE.md` and the summary `Catalogs: 1 new, 0 changed, <s> same, 1 organization-only.`, exit code is 0, and no file changed.
When  the user then runs `node crewrig catalog adopt`
Then  `config/teams/FORGE.md` exists with the bytes of the pinned file, `OPS.md` is unchanged, the output reports `Wrote teams/FORGE.md`, and a second `adopt` prints no `Wrote` line.
```

**Scenario:** an edited entry is left unless it is named

```text
Given a `config/level/EXPERT.md` that the organization edited, and a pinned version holding a different `EXPERT.md`
When  the user runs `node crewrig catalog adopt`
Then  the file keeps its bytes and the output says `Left level/EXPERT.md (changed upstream; --overwrite names it)`.
When  the user runs `node crewrig catalog adopt --overwrite level/EXPERT.md`
Then  the file now has the bytes of the pinned file, with exit code 0.
```

**Scenario:** init-expertise is installed with the others

```text
Given a pinned archive that holds `.claude/skills/init-expertise` and an empty temporary home
When  the user runs `node crewrig setup --cli claude`
Then  `<home>/.claude/skills/init-expertise/SKILL.md` exists, exit code is 0, and the install record lists no placement for it.
```

**Scenario:** CREWRIG_TLS_CA reaches the TLS step of setup

```text
Given a copy of the template with a locally built archive, a fixture home, `CREWRIG_TLS_CA` naming a readable PEM file, none of the other standard bundle variables set, and `MEMPALACE_MCP_EVICT_CMD`, `CREWRIG_USAGE_ROOT` and `CREWRIG_TEST_SERVICE_PLATFORM` set
When  the user runs `node crewrig setup --cli claude --answer tls-delegation=yes`
Then  the command exits 0 and `<home>/.crewrig/tls-env.sh` holds the export lines that name that path; the file's content appears in no output line; and `MEMPALACE_MCP_EVICT_CMD`, `CREWRIG_USAGE_ROOT` and `CREWRIG_TEST_SERVICE_PLATFORM`, set in the same environment, still have no effect.
```

**Scenario:** The entry serves an author subcommand and refuses a missing one

```text
Given an entry built from a release that ships `author format` and not yet `author promote`
When  the user runs `node crewrig author format`, then `node crewrig author promote skill s`
Then  the first exits 0, the second exits 2 with the message of R1 listing the commands that exist, and no code from 10 to 14 occurs.
```

**Scenario:** `author check` leaves the directory untouched

```text
Given a clone that is a git work tree whose `git status --porcelain` is empty
When  the user runs `node crewrig author check` and `node crewrig author format`
Then  the status is still empty, and `dist/` was not created.
```

**Scenario:** The archive holds what the author commands load

```text
Given an archive built from the manifest alone, and a fixture organization directory holding a valid skill with `evals/evals.json` and a community skill that passes the checks
When  the closure test runs `author format`, `author check`, `author evals <skill> --mock` and `author promote skill <name> --dry-run`
Then  each exits 0 (`author promote --dry-run` writes nothing and prints the move), and removing one listed module or the generated reference makes the test fail naming it.
```

**Scenario:** `usage price` reads the organization table, the one exception of the `usage` family

```text
Given a fixture price-list snapshot pinned in a temporary home, and an organization directory whose `model-prices.org.json` prices a model M
When  the user runs `node crewrig usage price --period <YYYY-MM> --org-dir <dir>` and then a run of any other `usage` subcommand with `--org-dir`
Then  the first exits 0 and prices M from the organization entry, and any other `usage` subcommand with `--org-dir` is refused as spec 0319 R2 says.
```

**Scenario:** An author command in an organization directory with no component

```text
Given an organization directory whose tiers hold only `.gitkeep`
When  the user runs `node crewrig author check`
Then  the exit code is 0 and the message says the organization defines no component.
```

### Failure path

**Scenario:** update stops when the pull fails

```text
Given a clone whose branch has diverged from its upstream
When  the user runs `node crewrig update --cli claude`
Then  the exit code is 1, the message names the failed pull and says that `setup` alone installs the pinned version already present, no setup ran, and no file was merged, reset or stashed.
```

**Scenario:** a launcher refusal inside update never surfaces as a launcher code

```text
Given a clone whose upstream commit moves the pin to a version whose archive does not match the pinned digest
When  the user runs `node crewrig update --cli claude`
Then  the launcher's run ends with code 13, `update` exits with code 1, and its message says that the launcher ended with code 13, a digest mismatch, so that no code from 10 to 14 comes from `update` itself.
```

**Scenario:** a failed build still ensures the ignore lines

```text
Given an organization directory without a .gitignore and a skill that fails validation
When  the author runs `node crewrig build`
Then  the exit code is 1 naming the source file, the .gitignore holds config/SOUL.md, config/PROFILE.md and dist/, and no dist/ is created.
```

**Scenario:** organization hooks are previewed by build and installed by setup with consent

```text
Given an organization directory whose artifacts/community/hooks holds one valid hook directory
When  the user runs `node crewrig build` then `node crewrig setup --cli claude` and answers `yes` to `overlay.community` and `overlay.hooks`
Then  `dist/community/hooks/` holds the hook and its generated wiring, the hook is copied under `~/.crewrig/org-hooks/` and wired in the Claude Code settings after the framework hooks, the install record lists both placements, and both exit codes are 0.
```

**Scenario:** setup warns about a missing ignore line and goes on

```text
Given a clone whose .gitignore lacks config/PROFILE.md
When  the user runs `node crewrig setup --cli claude`
Then  one warning names config/PROFILE.md and says that `build` adds it, the installation completes, the .gitignore is byte-identical, and the exit code is 0.
```

**Scenario:** setup refuses a link and a missing CLI

```text
Given a clone with a cached pinned version
When  the user runs `node crewrig setup --link --cli claude`, and then `node crewrig setup`
Then  each run exits with code 2 with a message (the second one listing claude, gemini, copilot and antigravity), and nothing is installed or written.
```

**Scenario:** the directory is not an organization directory

```text
Given a directory without crewrig.config.toml
When  the user runs `node crewrig setup --cli claude --org-dir <that directory>`
Then  the exit code is 1, the message names crewrig.config.toml, and nothing is written.
```

**Scenario:** the archive misses a file a command reads

```text
Given an archive built from the manifest alone
When  the closure test runs build, setup and update, and one hook, from it
Then  each of them completes, and the test fails naming the file when any is absent from the archive.
```

**Scenario:** a malformed overlay stops the run before any write

```text
Given an organization directory whose `mcp-servers.org.json` is not valid JSON and a home directory with a previous successful setup
When  the user runs `node crewrig setup --cli <name>`
Then  the command exits 1 with a message naming `mcp-servers.org.json` and the reason, no file of the home directory or of the CLI configuration has changed, and `node crewrig build` on the same directory exits 1 with the same message and leaves the `dist/` of the previous build unchanged.
```

```text
Given an organization directory with `model-mappings/claud.org.yml` (a misspelling)
When  the user runs `node crewrig build`
Then  it exits 1 naming the file and the four valid targets.
```

```text
Given an organization directory whose `model-prices.org.json` has `entries` set to a list
When  the user runs `node crewrig setup --cli <name>`
Then  the command exits 1 naming the file, whereas the same file absent exits 0 with the line of R17.
```

```text
Given an overlay path of the organization directory that is a symbolic link to a file outside that directory
When  `build` or `setup` runs
Then  it exits 1 naming the path and installs nothing from it.
```

**Scenario:** a CLI with no destination for a type says so

```text
Given a community `policies` directory with one policy file and a `setup --cli copilot` run
When  the run reaches the type `policies`, for which fork mode has no destination for Copilot CLI
Then  one line names the type, the CLI and the reason, the exit code is 0, and `docs/cli-matrix.md` records the same gap.
```

```text
Given a community `agents` directory with one agent and a `setup --cli copilot` run
When  the run installs the tier
Then  the compiled agent is installed at `~/.copilot/agents/<name>.md`, no line says that `agents` was not installed for Copilot CLI, and the exit code is 0.
```

**Scenario:** a refused mapping file is reported by the original checker

```text
Given an organization directory whose `model-mappings/claude.org.yml` is valid YAML that spec 0199 refuses (for instance a duplicated rank), and a version root extracted from an archive built from the manifest alone, with no `node_modules` above it
When  the user runs `node crewrig build`, then `node crewrig setup --cli claude`
Then  each command exits 1 naming `model-mappings/claude.org.yml` and printing the failure that `checkFile` reports for it, nothing is written (the `.gitignore` of R7 and the `dist/` of a previous build unchanged), and no message says that a module or `js-yaml` could not be found.
```

**Scenario:** a file that makes the checker throw is refused, not crashed

```text
Given an organization directory whose `model-mappings/claude.org.yml` is a two-document YAML file (a second run: a file with an unknown tag; a third: an offering whose rank is not an integer), and the same archive
When  the user runs `node crewrig build`, then `node crewrig setup --cli claude`
Then  each command exits 1 naming the file and printing the message that `checkFile` throws for it, with no stack trace, and nothing is written.
```

**Scenario:** the filename rule is kept

```text
Given a file `model-mappings/claud.org.yml` (a misspelling) with valid content
When  the user runs `node crewrig build`
Then  it exits 1 naming the file and the four valid targets, and `checkFile` is not called on it.
```

**Scenario:** a committed link to a credentials file is refused

```text
Given an organization directory whose `config/TOOLS.md` is a committed symbolic link to `~/.aws/credentials`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/TOOLS.md`, and nothing is written into the CLI rules home or the rest of the CLI configuration, including the files that precede `config/TOOLS.md` in the install order.
```

**Scenario:** a link in the middle of the path is refused

```text
Given an organization directory whose `config/teams` is a symbolic link to a directory `/elsewhere/teams` outside it
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/teams`, and no team file is offered, read or installed from it.
```

**Scenario:** a dangling escaping link at a required file is refused, not reported missing

```text
Given an organization directory whose `config/ORGANIZATION.md` is a dangling symbolic link to `/nonexistent/outside/ORGANIZATION.md`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/ORGANIZATION.md` as an escaping link, prints no "missing" line for it, and writes nothing.
```

**Scenario:** a single catalogue entry that is an escaping link is refused

```text
Given an organization directory whose `config/teams` is a regular directory and whose `config/teams/ops.md` is a symbolic link to `/etc/passwd`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/teams/ops.md`, and nothing is installed, including the other entries of `config/teams`.
```

**Scenario:** a server with no command is not installed

```text
Given `artifacts/community/mcp-servers/broken.json` holds {"args":["serve"]} and `artifacts/community/mcp-servers/acme.json` holds {"command":"acme"}
When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` (the JSON handlers: also `manage-copilot-component.ts` and `manage-antigravity-component.ts`)
Then  no `"command": null` entry is written for `broken`, one `Error:` line names `broken.json`, `acme` is installed, and the exit status is 1; in a two-root `setup` the same file ends the command with code 1 before any write, naming `broken.json` and `broken`.

When  the user runs `node scripts/manage-claude-component.ts install mcp-servers` instead
Then  no `claude mcp add` is spawned for `broken` (so no `-- null`), one `Error:` line names `broken.json` where `broken: missing 'command' field, skipping` was printed before R33 to R35, `claude mcp add --scope user acme -- acme` is spawned, and the exit status is 1.
```

**Scenario:** a native remote declaration is refused with its neutral replacement named

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"httpUrl":"https://x.example/mcp"}
When  the user runs `node crewrig setup --cli gemini` in a two-root layout holding that file
Then  the command exits with code 1 before any write, and the message names the file `jira.json`, the server `jira`, the member `httpUrl` and the neutral replacement ("transport": "http" and "url").

When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` instead
Then  one `Error:` line carries the same names, siblings are installed, and the exit status is 1.
```

**Scenario:** setup refuses a configuration file linked outside

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `/tmp/outside/secrets.env`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `crewrig.config.toml`, reads nothing through the link, and writes nothing into the CLI rules home or the rest of the CLI configuration.
```

**Scenario:** build refuses a configuration file linked outside

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `/tmp/outside/secrets.env`
When  the user runs `node crewrig build`
Then  the command exits 1 naming `crewrig.config.toml`, `.gitignore` is unchanged and no `dist/` is created or modified.
```

**Scenario:** a dangling escaping link is refused, not reported missing

```text
Given an organization directory whose `crewrig.config.toml` is a dangling symbolic link to `/nonexistent/outside/crewrig.config.toml`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `crewrig.config.toml` as an escaping link, prints no "is missing" line, and writes nothing.
```

**Scenario:** a dangling link inside the organization directory is reported missing

```text
Given an organization directory whose `crewrig.config.toml` is a dangling symbolic link to `shared/absent.toml`, a path inside the same directory
When  the user runs `node crewrig build`
Then  the command is not refused as escaping, exits 1 with the existing "is missing" message for `crewrig.config.toml`, and writes nothing.
```

**Scenario:** a CR in a header value is refused in two-root setup and in fork mode

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer SENTINEL-7f3a\r\nX-Evil: 1"}} and `artifacts/community/mcp-servers/acme.json` holds {"command":"acme"}
When  the user runs `node crewrig setup --cli gemini` in a two-root layout holding both files
Then  the command exits with code 1 before any write, and the message names `jira.json`, the server `jira` and the member `headers.Authorization`; no output line contains `SENTINEL-7f3a`.

When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` instead
Then  one `Error:` line names `jira.json`, `jira` and `headers.Authorization`, `acme` is installed, the exit status is 1, and no line contains `SENTINEL-7f3a`.
```

**Scenario:** a timeout that is a string is refused for the four CLIs

```text
Given `mcp-servers.org.json` declares {"mcpServers":{"acme":{"command":"acme","timeout":"soon"}}}, and `artifacts/community/mcp-servers/acme.json` holds the same declaration
When  the user runs, in separate runs, `node crewrig setup --cli <cli>` for gemini, copilot, antigravity and claude
Then  each run refuses the declaration the same way, naming the file, the server `acme` and the member `timeout`, and writes nothing, where today Gemini CLI, Copilot CLI and Antigravity write "soon" and Claude Code ignores it.
```

**Scenario:** a header name with a colon is refused

```text
Given `mcp-servers.org.json` declares {"mcpServers":{"jira":{"transport":"http","url":"https://jira.example/mcp","headers":{"X-A: b":"c"}}}}
When  the user runs `node crewrig setup --cli copilot` in a checkout holding `mcp-servers.org.json`
Then  the manifest folds nothing and one warning on standard error names `mcp-servers.org.json` and the server `jira` (R35 checkout handling), where today the declaration is written as is; a header name that is empty, holds a non-ASCII character or holds a NUL is refused the same way.
```

**Scenario:** DEL in a Windows quoted argument is refused

```text
Given a Windows run where `claude` resolves to a `claude.cmd`, and an argument that holds a space and a U+007F character
When  `planWindowsLaunch` plans it with `allowSpaces: true`
Then  the plan is `refused` and nothing is spawned; the same holds for a character of U+0080 to U+009F and for each of `% ! " & | < > ^`.
```

**Scenario:** a catalog behind a link that leaves the organization directory

```text
Given a `config/teams` that is a link to a directory outside the organization directory
When  the user runs `node crewrig catalog status`, or `node crewrig catalog adopt`
Then  each run exits 1, the output names `config/teams`, nothing was read through the link, and nothing was written.
```

**Scenario:** a bad CREWRIG_TLS_CA does not fail setup

```text
Given the environment holds only CREWRIG_TLS_CA=/nonexistent.pem
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 0 as it does without the variable, writes one warning line on standard error that names the variable and says that the file cannot be read, and writes nothing for it to `<home>/.crewrig/tls-env.sh`.
```

**Scenario:** the entry lists every command it serves

```text
Given the entry point
When  the user runs `node crewrig deploy`, then `node crewrig`
Then  each run exits 2 and its message names `init`, `build`, `setup`, `update`, `catalog`, `mempalace`, `history`, `usage`, `machine`, `author` and the internal `extension` (R55, spec 0321).
```

## Out of scope

- A bump of the template pin to a prerelease that carries `init` and these commands (0314 R13): a pull request of its own, before the 0288 R28 acceptance run.
- Issue 2110 (the path-ownership exemption), the transfer of the GitHub App `5864293` to the organization and the Write-role probes: separate items of epic 1822 sequenced before the first stable release.
- The fetch step that retrieves the organization configuration from a remote location, the standalone binary and the one-command setup for non-technical users (WP8): `setup` reads a directory only.
- The format of an organization hook, its checks and its wiring for each CLI: spec 0324 (issue #2116) owns them. This spec only says when `build` and `setup` apply them (R5, R6).
- Overlay path declarations and any `crewrig.config.toml` key beyond the two of 0314 R16.
- Any option of the existing scripts beyond R2 (`--link`, `--target`, `--tier`, `--check`, `--diagnostics`), setting up several CLIs in one run, uninstalling, and a `doctor` command.
- Organization files at the root of the repository that the framework repository holds, other than the overlays that R16 and R20 to R23 read from the organization directory in a two-root run (`AGENTS.org.md`, `mcp-servers.org.json` and `model-prices.org.json`, listed in surface 4 by R13): no other such file is read.
- Removing from git the tracking of a `config/SOUL.md` or `config/PROFILE.md` that an organization already committed: a `.gitignore` line does not untrack a tracked file.
- Pruning cached versions, signature verification and authenticated mirrors (0288 *Out of scope*).
- Editing `docs/adr/0022-distribution-model.md` in the spec-PR (R13 assigns it to the implementation PR), and any change on `main` before the final merge (0288 R16, R29, R30).
- The single-root (checkout) run for the refusal of a link that leaves the organization directory: every path keeps resolving to the repository root and no link is judged (R16, R32).
- The reading of the target of a link, and any rule on which files an organization may commit: only a link that leaves the organization directory is refused (R32).
- A deliberate escape hatch for a link to a file outside the organization directory (see the open questions).
- Widening the neutral vocabulary of an organization MCP server declaration (for example the Gemini CLI `includeTools` and `excludeTools`, which R34 drops with a warning), any change of the byte output of the translator (spec 0254 R3), and the type `themes` for R33 to R35 and R39 to R41.
- The format and content of `crewrig.config.toml` (spec 0314 R16), `sync-from-upstream` (`scripts/lib/sync-from-upstream/run.ts:43`), which runs on a checkout only, and any other overlay path (R16 and R32 already cover them).
- The extension channel (`validateMcpShape`), apart from reading the frozen lists of R42; bidi escaping on any printed line other than the R34 line, and any change of `escapeControl`; the content of `command`, `args` elements, `url` and `cwd` beyond the types of R40.
- The destination contract of the Antigravity `mcp-servers` itself (the descriptor value `ANTIGRAVITY.mcp.file`, the `.bak` copy, the `Merged:` line, deviation (n) of spec 0255 requirement 22), owned by deviation (n) of spec 0255 requirement 22; the placement of Antigravity `policies`, which stays in the rules home; and sweeping or migrating the entries that earlier installs wrote into `~/.gemini/antigravity-cli/settings.json`, beyond the removal through the path of R25 that R47 keeps.
- The mode-B checks, the self-contained rule and the matrix flips for the other rows of WP13 (spec 0318); the archive manifest entries and the build-time check of `init-expertise` (spec 0310 R19 and R20); automatic adoption of catalog entries that the organization did not edit, which needs a stored baseline of the previous pin (rejected in spec 0318 R2); a change of the launcher or of the content of the catalog files.
- Everything that spec 0319 owns (the subcommand table, the exit codes of the families, the per-family environment policy, the output rule, the shipped-instruction rule and the closure test of the families); a change of the launcher, and of its download behind a custom authority (spec 0319, open question 2); the environment handling of `init` (0314).
- The behaviour of every author command, which spec 0320 owns; the other `usage` subcommands (WP14, issue #2236); organization hooks (WP11) and the CI scaffold.

## Open questions

Resolved by the owner on 2026-11-22; recorded here with the alternatives rejected.

- `--cli` required on `setup` and `update` (R2): kept. Rejected: defaulting to all four CLIs in one run, which asks every question four times.
- `update` stops at a failed pull (R9): kept, with a message saying that `setup` installs the already pinned version offline. Rejected: warning and running `setup` on a stale checkout.
- The `.gitignore` is written by `build` only, and `setup` only warns (R7): `setup` runs in every user's clone, and rewriting a tracked file there leaves dirty clones and can make the fast-forward pull of `update` fail when upstream later changes it. Rejected: `setup` writing it; `init` writing it, which needs a delta of 0314 R15 and R17.
- No template is copied anywhere (R8): the commands read an organization's own committed template first, then the version root of the version that `crewrig.pin.json` names, read-only. Rejected: copying into `config/`, whose untracked files make the next pull fail; a user-level copy under `~/.crewrig/`, which duplicates state, adds a path nothing prunes, and mixes versions across clones; an environment variable naming the version root, a new public surface to document. The pin identifies the version, so no search of `~/.crewrig/versions/` is needed.
- [PLAN:] `scripts/lib/framework-release/manifest.txt` ships only git-tracked files under their repository paths, but R11 needs an archive-root `package.json` that is not the repository's own `package.json` (which declares workspaces and no `type`). The spec fixes the content and leaves the mechanism to the plan, which must settle how the manifest and the archive builder carry a file whose archive path and content differ from the tracked one, and the WP2 release guards (0288 R31) must accept it.
- [PLAN:] `scripts/setup-claude-interactive.ts` and its three siblings, `scripts/build-components.ts`, and the hook scripts `hooks/usage-capture.ts` (lines 33 to 37) and `hooks/antigravity-statusline-shim.ts` (lines 31 to 35), which call `require(...)`, are written in a deliberate CommonJS form (`__filename`, no top-level `import`) to avoid the module-type warning (specs 0250 R3, 0255 R3). Under the archive-root `"type": "module"` of R11 they load as ES modules and `__filename` is undefined. The commands of this spec must be served by entry code that works under that module type, so the plan must replace that form for the archive entries and for those two hooks without breaking the checkout flow that the same files serve.
- [PLAN:] The instructions of the commands `init-soul` and `init-personal-profile` (`artifacts/core/commands/`, provenance version `1.1.0`) change (R8), so each bumps its `metadata.provenance.version` in the implementation PR, and the `init-team` skill does too if its text changes.
- Organization hooks (R6): resolved by the owner, deferred to #2116 and now defined by spec 0324. Rejected: inventing a hook format inside a command spec.
- Overlays and tiers (R16 to R28), resolved by the user gate on 2026-12-10: the removal of a component that the organization no longer holds is in scope (R25), and the organization mapping applies to the `library` tier as well (R22). The review of the spec-PR #2249 changed only their mechanisms: R25 rests on an install record that `setup` writes under the user's `~/.crewrig/`, since the marker of spec 0316 is not carried by organization placements, and R22 rests on `artifacts/library/` sources that the archive ships, since the archive held only the compiled `dist/library`.
- [AUTO-PARKED, proposed resolution: no] Does an owner want an escape hatch for the personal files `config/SOUL.md` and `config/PROFILE.md`, symlinked to a dotfiles repository outside the organization directory? Proposed answer: no, the same rule applies and the user copies the file, since those files reach the model context too. A search of `docs/` found no mention of such a symlink workflow, so nothing shows it as an intended one; R32 applies to them.
- [RESOLVED 2026-12-11 at the owner gate] Which policy for a member outside the vocabulary? Decision: option B, drop with one `WARNING:` line on standard output per server and per run, naming the members and never their values, as R34 states. Rejected: option A, drop silently, which keeps full compatibility but gives no discoverability (an author does not learn that `includeTools`, which makes a server safer, was dropped); option C, refuse, which is fail-closed like the extension channel but breaks any extra member, even `_comment`, and would have needed a delta of spec 0091 (a per-server skip in a checkout `setup`).
- [RESOLVED 2026-12-11 at the owner gate] R35 (refusal of a missing endpoint) is separable and can be removed without touching R33 and R34. Decision: R35 is kept, with its MODIFIED sentence of R21. It is linked to question 4: without R35 a native remote declaration (read as a stdio server with no `command`) would be written as `{"command":null}` (channel b) or skipped (Claude Code), a silent non-working entry.
- [RESOLVED 2026-12-11 at the owner gate] Whether to cut a formal delta of spec 0255 instead. Decision: not cut; R37 states the precedence over requirement 8, since an amendment of one spec does not modify another spec.
- [RESOLVED 2026-12-11 at the owner gate] Accept the break of the native tier shapes (R33, "the break"), or keep a compatibility read that maps the known native remote keys (`httpUrl`, `serverUrl`, `type` plus `url`) into the neutral vocabulary with a deprecation warning? Decision: the break is accepted with the migration notice of R36, as R33 "The break" states; no compatibility read (it would add a second input grammar that is ambiguous per CLI, for example the Gemini CLI `url` means SSE, Copilot CLI `url` needs `type`). Linked to question 2.
- [RESOLVED 2026-12-11 at the owner gate] What type and range do the CLIs accept for `timeout`? The repository holds no evidence (see Evidence (b)); Gemini CLI documents milliseconds as a number, and Copilot CLI and Antigravity are unverified. Decision: a JSON integer at least 0; fractions refused.
- [RESOLVED 2026-12-11 at the owner gate] Is U+0080 to U+009F refused in values (R39)? R39 refuses it, for consistency with `escapeControl` and because U+009B is a CSI on terminals that read 8-bit controls; the cost is that a value with a C1 character, never valid in an HTTP header or an environment variable in practice, is refused. Decision: yes.
- [RESOLVED 2026-12-11 at the owner gate] Should R39 spare TAB and LF? Alternative: allow HTAB in header values (legal in an HTTP field value, RFC 7230 section 3.2) and LF, possibly TAB, in `env` values, so that a multi-line secret such as a PEM key keeps working, and refuse only NUL, CR and the other control characters. Gemini CLI, Copilot CLI and Antigravity write a JSON file that escapes such a character, and `claude mcp add -e K=V` receives one argv element with no shell. Trade-off: a narrower break and working multi-line secrets, against one uniform rule. A value with LF would still reach a Windows `.cmd` `claude`, where the planner refuses it anyway (`UNSAFE_PATH` refuses C0 inside a quoted argument, `launch-windows.ts` lines 179 and 202-203), so such a server would register on POSIX but not through a `.cmd` shim on Windows. Decision: keep R39 as written.
- [RESOLVED 2026-12-11 at the owner gate] Entries that earlier installs wrote into `~/.gemini/antigravity-cli/settings.json` are dead but harmless (Antigravity CLI never read them). Decision: no proactive sweep and no migration; recorded legacy entries are removed only through the R25 path (R47).
- [RESOLVED 2026-12-11 owner gate: approved as proposed] Whether `catalog adopt` should refuse when the organization directory has uncommitted changes under the catalogs. Proposal: no, since `adopt` never overwrites without `--overwrite` and runs no `git`; the user reviews the result with `git diff`.
- Accepted limit (R12): With `CREWRIG_USAGE_ROOT` set, `setup` writes the Antigravity status-line marker under the default usage root while the status-line shim reads the custom root. The variable is stripped (R12); a user who relocates the usage root uses a checkout of the framework.
- Accepted limit (R12): The allowlist is closed: the six variables are the only `MEMPALACE_*` settings that reach `setup`. A user who sets any other (for example `MEMPALACE_MCP_LABEL`, `MEMPALACE_MCP_UNIT`, or `MEMPALACE_MCP_CHROMA_WAIT`; the table of R12 gives the reason for each) gets the defaults from these commands; adding one needs an amendment of this spec.
- Accepted limit (R12, R52): Corporate certificate authorities are covered by `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and, for `setup` and `update`, `CREWRIG_TLS_CA` (R52). The launcher's own download of the archive reads the first two only (spec 0319, open question 2).
- Accepted limit: `build` writes `dist/` into the organization directory even though only the author reads it.
