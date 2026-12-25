---
id: "0215"
slug: shell-to-typescript-migration
status: implemented
complexity: large
interaction-mode: INTERMEDIATE
related-issue: 1231
version: 4.3.3
---

# Shell-to-TypeScript migration (parent spec)

## Intent

A user on Windows, macOS or Linux installs CrewRig and runs every part of it —
setup, install, build, hooks, skill-bundled tools, CI checks and tests — with
the same commands and the same observable behaviour on the three operating
systems, and without a POSIX compatibility layer (Windows Subsystem for Linux
or Git Bash). At the end of the migration no shell script remains in the
repository, the four supported CLIs keep working on all three operating
systems, and at no point during the migration does a script lose behaviour or
does the shell footprint grow back.

Every migrated script is also readable and understandable with a low cognitive
load: small, well-decomposed, strongly typed modules let a maintainer grasp one
file at a time, and they are cheaper and more reliable for lighter coding
models to read and edit, because each change needs fewer tokens of context.

This is the parent spec of a `large`-tier ticket. It states the invariants of
the whole migration and declares its decomposition into sub-specs; it does not
specify how any individual script is rewritten. Its requirements encode the
seven bindings resolved unanimously in IDEA session issue #1192 (parent study
issue #1191) and are not open to re-negotiation at sub-spec level, with one
narrowing agreed at the SPECS stage and recorded in requirement 13: the oracle
rule (binding 4) admits bounded exceptions for tests that call a sourced shell
library in-process and for shell-only assertions such as syntax checks.

## Requirements

1. **Runtime and distribution (binding 1).** Every CrewRig script that this
   spec migrates SHALL be authored in TypeScript and SHALL run on Node.js 24
   LTS directly from its `.ts` source, through Node's built-in type stripping,
   with no compilation, bundling or transpilation step between the repository
   checkout and execution.

2. **TypeScript conventions and code quality (binding 1 and user gate).** (a)
   *Erasable syntax — blocking.* Migrated TypeScript sources SHALL use erasable
   syntax only — no construct that type stripping cannot remove without code
   generation (`enum`, `namespace` with runtime content, parameter properties,
   legacy decorators, `import =` aliases). A CI check SHALL reject any
   non-erasable construct, and a CI check SHALL type-check every TypeScript
   source, because type stripping executes code without checking types. (b)
   *Strict typing — blocking.* Every TypeScript source SHALL be type-checked in
   the compiler's strict mode. A CI check SHALL fail the build on any explicit
   `any` — including `as any` and `any` used as a generic argument — on any
   `@ts-ignore` or `@ts-nocheck` directive, and on any `@ts-expect-error`
   directive that does not carry a written justification on the same line.
   Every value entering at a trust boundary — the result of `JSON.parse`,
   `Response.json()` or a YAML parse, command-line arguments, environment
   variables, subprocess output — SHALL be typed `unknown` explicitly at that
   boundary, and every `unknown` value SHALL be narrowed before use. The same
   check SHALL also fail on any unsafe use of an implicitly `any`-typed value
   (assignment, member access, call, argument or return), which covers library
   declarations such as `JSON.parse` that return `any`; the `no-unsafe-*` rule
   family of typescript-eslint is one existing implementation, and sub-spec A
   chooses the tool. (c) *File size — non-blocking.* Every TypeScript source
   file, tests included, SHOULD stay at or under 300 lines, every line counted
   (comments and blank lines included), through functional decomposition. A CI
   check SHALL report every TypeScript file over 300 lines as a warning naming
   the file and its line count, and SHALL NOT fail the build on that ground:
   the limit is a review signal, not a gate. The JavaScript files tracked when
   the ratchet lands (requirement 16) SHALL be exempt from this check until
   each is converted to TypeScript. The lint tooling these checks need SHALL be
   a `devDependency` only, never a runtime dependency (requirement 6), and
   SHALL be chosen by sub-spec A.

3. **Runtime and distribution (binding 1).** The supported distribution channel
   SHALL be the repository checkout: every migrated script SHALL run from a
   path inside a cloned CrewRig repository, and no migrated script SHALL be
   placed under a `node_modules` directory (Node refuses type stripping there).

4. **Runtime and distribution (binding 1).** Every migrated user-facing entry
   point SHALL verify, before modifying any file, that the running Node.js
   major version is 24 or later; when it is not, the entry point SHALL exit
   non-zero with a diagnostic naming the detected version, the required floor,
   and where to obtain a supported release, and SHALL leave the filesystem
   unmodified. The check SHALL run and emit that diagnostic on Node.js releases
   that cannot execute TypeScript at all, so it SHALL NOT depend on type
   stripping; how it achieves this is left to sub-spec A.

5. **Runtime and distribution (binding 1).** The prerequisites for a first
   install SHALL be limited to Git, Node.js 24 LTS together with the npm that
   ships with it, the Python toolchain MemPalace already requires, and the
   target CLI itself. A first install SHALL need network access to the npm
   registry, for the dependency step of requirement 6, in addition to the
   network access the CLI and MemPalace installs already need. A POSIX shell
   SHALL NOT be a prerequisite on any operating system once the
   setup/install/manage step (step (c) after the reorder of requirement
   8) of the strangler order (requirement 8) has shipped, which under
   the release-branch regime means has reached `main` through the final merge of requirement 37
   and not merely merged on the release branch.

6. **Runtime and distribution (binding 1, narrowed, closure
   corrected).** The first-install entry point SHALL use the
   Node.js standard library alone up to and including the step where it
   installs the repository's lockfile-pinned production dependencies —
   `npm ci --omit=dev` or an equivalent npm command fixed by sub-spec A —
   and no migrated script SHALL import a third-party package before that
   step has run. That step SHALL install every package reachable through
   the transitive closure of the root package's own `dependencies`, and
   SHALL install no package reachable ONLY through the transitive closure
   of the root package's `devDependencies` (the release and lint tooling)
   and no package reachable ONLY through a workspace's own dependencies
   under `extensions/`; a package reachable through both a root
   `devDependencies` entry and some workspace's own dependencies — an
   overlap package — MAY be present after the step runs, and such a
   package is tolerated and is not a supported runtime dependency.
   Sub-spec A SHALL verify the chosen command against the root
   `package.json` workspaces and SHALL name it. Release tooling and other
   `devDependencies` SHALL NOT be required at runtime. Every third-party
   runtime dependency SHALL be declared under `dependencies`, pinned by
   the lockfile and justified in the sub-spec that introduces it; at
   authoring time the root package declares none, so a sub-spec that
   needs no third-party package SHALL rely on the Node.js standard
   library alone. When the dependency step fails, the entry point SHALL
   exit non-zero with the npm diagnostic and SHALL NOT continue with a
   partial install. Setup SHALL run this dependency step when the current
   checkout holds no record of a previously successful run of that step,
   or when the content hash of the committed `package-lock.json` differs
   from the hash recorded at that prior successful run; otherwise it
   SHALL skip the step and report to the user, by name, that the step was
   skipped and why. When a migrated script nevertheless cannot resolve a
   third-party package — typically after a `git pull` that added a
   runtime dependency without setup being re-run — it SHALL exit non-zero
   with a diagnostic naming the missing package and instructing the user
   to re-run setup, never with an unhandled module-resolution error. For a
   script wired at a CLI integration point (requirement 15), that failure
   SHALL NOT block the CLI beyond what the CLI's own semantics for a
   failing hook or statusline command impose; sub-specs A and C decide
   how.

   This narrows the re-run condition that PR #1239's own SPECS review
   added to requirement 6 (finding s2-F4, addressed at `072db8e`) to
   encode binding 1's runtime requirement; binding 1 as voted in issue
   #1192 did not itself specify a re-run cadence. The narrowing was
   decided by @hcross on issue #1324 (PLAN review
   finding v1-F2 of sub-spec A2,
   `specs/0240-runtime-foundations-shared-ts-modules.md`, comment
   <https://github.com/crewrig/crewrig/issues/1324#issuecomment-5866754935>),
   after the plan review found that `npm ci` deletes `node_modules` and
   needs the network on every invocation even though the root package
   declares no runtime dependency at authoring time, which wipes every
   contributor's development toolchain (installed by sub-spec A1's own
   `devDependencies`) on every single setup run for no benefit on the
   common case where nothing changed. The residual missing-dependency
   diagnostic for a script that cannot resolve a package after an
   un-refreshed `git pull` is unchanged by this narrowing: gating the
   dependency step on a content-hash comparison does not remove that
   failure path, since a pull that adds a runtime dependency also changes
   `package-lock.json`'s content and therefore its hash, so the next setup
   run still re-installs; the diagnostic still covers the window between
   such a pull and the next setup run.

   This further corrects the closure clause itself, which is not part of
   binding 1 as voted in issue #1192 — that vote said nothing about
   `devDependencies` or workspace packages. The clause was added during
   the SPECS-stage review of pull request #1239 as the remedy to finding
   s1-F3 (`class: spec`, "R5, R6 and the first Scenario do not fit
   together"; addressed at commit `de2a5b5`), which asked for a
   whole-migration invariant on how a pinned runtime dependency reaches
   the checkout, not for the "no `devDependencies`" wording specifically.
   `0240` requirement 4
   (`specs/0240-runtime-foundations-shared-ts-modules.md`)
   already reworded the child sub-spec's own copy of this property, after
   PLAN review finding v1-F2 (issue #1324, comment
   <https://github.com/crewrig/crewrig/issues/1324#issuecomment-5866754935>)
   measured that the real lockfile carries no `dev` flag on 94
   `node_modules/*` entries while only 22 are actually installed, because
   `ajv` and `ajv-formats` — both root `devDependencies` — are also
   reachable through a workspace's own production closure. The disjoint
   fixture v1-F2 used (root `dependencies: {ms}`, `devDependencies:
   {semver}`, a workspace depending on `is-number`) installs only `ms`,
   matching this closure property both before and after this correction;
   the overlapping fixture (the workspace depends on `semver` instead)
   installs `semver`, `lru-cache` and `yallist`, which the original "no
   `devDependencies`" wording forbade outright and which this correction
   now names as a tolerated overlap, not a supported runtime dependency.
   PLAN review finding v2-F1 (issue #1324, comment
   <https://github.com/crewrig/crewrig/issues/1324#issuecomment-5870564394>)
   found that `0240` reworded only the child sub-spec's copy of
   the property and left this parent sentence saying "no
   `devDependencies`" verbatim, so the child's own requirement 4 already
   discharged a property the parent no longer stated identically; this
   correction closes that gap by bringing the parent's wording to the same
   shape as the child's.

7. **Scope and strangler order (binding 2).** The migration scope SHALL be
   every tracked shell script in the repository — measured by issue #1191 at
   258 files and about 78,000 lines on `main @ ab480c0`, and at 268 tracked
   `*.sh` source files and 84,588 lines at `main @ 3cbe519` when authoring this
   spec (both counts exclude the built copies under `.claude/`, `.gemini/`,
   `.github/` and `.agents/`) — including hook scripts, `scripts/lib/`
   libraries, CI checks, the Bash test suites, the scripts bundled with skills
   under `artifacts/**/skills/*/scripts/`, and the scripts shipped with
   `extensions/` and `extension-skeleton/`. The end state SHALL contain no
   tracked shell script and no shipped command line that invokes `bash` or
   `sh`.

8. **Scope and strangler order (binding 2, reordered).** The
   migration SHALL proceed incrementally, with shell and TypeScript
   coexisting, in this order: (a) hooks; (b) build scripts; (c) setup,
   install, manage and import entry points; (d) skill- and
   extension-bundled scripts; (e) CI checks and tests, ending with the
   removal of the last shell file. A shared `scripts/lib/` shell library
   SHALL be retired in the same step as its last consumer, not earlier. A
   sub-spec MAY migrate a script ahead of its step only when that script is
   a dependency of a script in the current step, and SHALL name that
   dependency.

   This reorders binding 2 as voted in issue #1192 (comment
   <https://github.com/crewrig/crewrig/issues/1192#issuecomment-5835891931>:
   "Strangler order: hooks → setup, install and manage → build →
   skill-bundled scripts → CI checks and tests"), which put setup, install
   and manage ahead of build. The reorder was decided by @hcross on the
   parent ticket (issue #1231), after the architect-led decomposition
   (comment
   <https://github.com/crewrig/crewrig/issues/1231#issuecomment-5857477069>)
   found that every setup and install entry point invokes
   `scripts/build-components.sh` or the extension and plugin builders, and
   that requirement 23's bar on a migrated script spawning a POSIX-only
   utility reaches a pre-migration Bash interpreter — a TypeScript setup or
   install script cannot shell out to a build script that has not migrated
   yet. The decomposition had already reached this order in practice
   through the named-dependency clause above (two build sub-specs declared
   as dependencies of the setup and install sub-specs); this reorder
   promotes that practical necessity into the declared order so a later
   sub-spec no longer needs the named-dependency clause to justify it.

9. **Scope and strangler order (binding 2).** When a script migrates, its
   previous `.sh` path SHALL either be removed in the same pull request or be
   reduced to a forwarding shim that only invokes the TypeScript version; a
   shim SHALL remain on the ratchet allowlist (requirement 10) and SHALL be
   removed no later than the final sub-spec. Every documentation page,
   `Taskfile.yml` task, workflow step and skill instruction that names the old
   invocation SHALL be updated in the same pull request that migrates the
   script.

10. **Ratchet (binding 3).** From the first pull request that migrates a
    script, a CI check SHALL fail when a tracked shell script — a `*.sh` file,
    or any file whose shebang names `bash` or `sh` — exists outside a committed
    allowlist. The allowlist SHALL list exactly the shell files present when
    the check lands, SHALL only shrink, and the check SHALL fail when a pull
    request adds an entry or leaves an entry whose file no longer exists. Built
    copies regenerated from an allowlisted source SHALL be covered through
    their source and SHALL NOT need their own entry.

11. **Ratchet (binding 3).** The same check SHALL fail when a pull request adds
    a tracked Python file that does not import the `mempalace` Python library,
    or adds a tracked JavaScript file (`*.js`, `*.mjs`, `*.cjs`) outside the
    set present when the check lands (requirement 16). The only JavaScript
    files a pull request MAY add are the Node.js floor guard of requirement 4
    and a configuration file whose third-party tool requires JavaScript; each
    SHALL enter the allowlist with its justification in the sub-spec that
    introduces it.

12. **Ratchet (binding 3).** The ratchet check itself, and every new CI check
    the migration introduces, SHALL be written in TypeScript under requirements
    1–3.

13. **Oracle rule (binding 4, narrowed at the SPECS stage).** A script and its
    Bash test SHALL NOT migrate in the same pull request. While the script
    migrates, its existing Bash test SHALL remain unchanged in its assertions
    and SHALL pass against the TypeScript version on Linux CI; the test SHALL
    migrate only in a later pull request, after the TypeScript version has
    merged green — on the branch that pull request targets, which under
    the release-branch regime is `release/1231-ts-migration` — on Linux CI and on its
    `windows-latest` job (requirement 17).
    A script with no Bash test SHALL gain a black-box test before or with its
    migration, and that test SHALL then play the oracle role. A *sourced shell
    library* is any tracked shell file that callers `source` rather than
    execute, wherever it lives (at authoring time, among others,
    `scripts/lib/common.sh`, `scripts/lib/model-resolve.sh`,
    `scripts/e2e/lib/auth-common.sh` and the files under `tests/e2e/lib/`). The
    oracle of a sourced library SHALL be the black-box tests of the scripts
    that consume it. A Bash test that sources such a library to call its
    functions in-process cannot run against a TypeScript module, so, as a first
    bounded exception to this rule, it MAY migrate or be retired in the same
    pull request as the library, on two conditions: before that pull request,
    every behaviour it asserts SHALL be covered by an unchanged black-box test
    of a consumer script, and the sub-spec SHALL list each such test and name
    its substitute consumer-level tests. An assertion that checks a property
    only a shell file has — such as the `bash -n` syntax check in
    `scripts/tests/test-e2e-auth-scripts.sh` — is not an oracle, has no
    TypeScript equivalent, and SHALL be removed in the pull request that
    migrates the file it checks. These two exceptions narrow binding 4 as voted
    in issue #1192, which had none; both were introduced at the SPECS stage of
    issue #1231, the first recorded with the co-owner notified in pull request
    #1239 (comment 5840136187), the second added in the revision answering that
    pull request's second review pass. The end-to-end harness — `tests/e2e/`
    (`run.sh`, `lib/`, `scenarios/`) and `scripts/e2e/` (the `auth-*.sh`
    account-setup scripts, `publish-probe-verdict.sh` and `lib/`) — SHALL be
    classified as tests, not scripts, and SHALL migrate in step (e). Within it,
    an executable file that has its own Bash test (for example
    `scripts/e2e/publish-probe-verdict.sh`, exercised by
    `scripts/tests/test-e2e-probes.sh`) SHALL follow the ordinary rule above, a
    sourced library SHALL follow the sourced-library rule, and the oracle of
    the harness as a whole SHALL be that every scenario returns the same
    verdict for each CLI before and after its migration.

14. **Oracle rule (binding 4).** A migrated script SHALL preserve the
    observable contract of the script it replaces — command-line arguments,
    exit codes, standard output, standard error and files written — except
    where its sub-spec lists a deviation explicitly and justifies it.

15. **Hooks and other CLI integration points (binding 5).** Every command line
    that setup wires into a CLI to run a CrewRig script — the hooks in
    `hooks/*-transcript-hooks.json` and `hooks/*-usage-capture-hooks.json`, the
    statusline command that `scripts/setup-antigravity-interactive.sh` wires to
    `hooks/antigravity-statusline-shim.sh`, and any integration point added
    later — SHALL, once its script migrates, be a direct `node
    "<path>/<script>.ts"` command line, with no dispatcher and no intermediate
    CrewRig entry point. Setup SHALL rewrite already-installed command lines to
    the new form on its next run. Each sub-spec that migrates such a script
    SHALL set a per-script latency budget — stated as an upper bound on
    wall-clock time from process start to exit, Node.js start-up included, over
    a stated number of runs — and a timing assertion in that script's
    `windows-latest` CI job SHALL fail the build when the budget is exceeded. A
    script on a hot path SHALL keep a cheap guard in its entry module and SHALL
    load the rest of its module graph through a lazy `import()` only when the
    guard finds work to do. No such script SHALL migrate before its budget is
    set.

16. **Permitted languages (binding 6).** The code base SHALL contain only three
    kinds of scripting code: TypeScript, which SHALL be the only language for
    new code; the JavaScript already tracked when the ratchet lands (at
    authoring time 51 source files, including the usage subsystem under
    `scripts/lib/usage-*` and `scripts/lib/spec-linter.js`), which already runs
    on Node.js, MAY be typed in place when a change touches it, and SHALL NOT
    grow beyond the exceptions of requirement 11; and code that imports the
    `mempalace` Python library, the sole exception to "Node only" — at
    authoring time `scripts/lib/mempalace-http-wrapper.py`,
    `scripts/lib/mempalace_pin.py`,
    `artifacts/library/skills/harness-curator/scripts/curate.py` and
    `artifacts/library/skills/harness-curator/scripts/apply.py`. The other
    tracked Python files (`scripts/lib/check-figure-labels.py`,
    `scripts/lib/en_us_sweep.py`) SHALL migrate to TypeScript. Invoking the
    excepted Python files from a migrated script is permitted.

17. **Parity proof (binding 7).** Every migrated script SHALL ship, in the pull
    request that migrates it, with a `windows-latest` CI job that invokes it
    from a non-POSIX command interpreter (PowerShell or `cmd.exe`) and asserts
    its observable outcome; the job SHALL pass before the pull request merges.

18. **Parity proof (binding 7).** Before the first hook migrates,
    `docs/cli-matrix.md` SHALL carry a row, backed by empirical reproduction on
    Windows, that records for each of the four CLIs which command interpreter
    parses a hook command line and how it treats quoting, environment-variable
    expansion (`$CLAUDE_PROJECT_DIR`, `${GEMINI_PROJECT_DIR}` and their
    equivalents) and path separators. A CLI that cannot run hooks on Windows
    SHALL be recorded as a parity gap with evidence per
    `docs/cli-matrix-maintenance.md`, never omitted.

19. **Multi-CLI parity.** Every migrated component SHALL keep working on Claude
    Code, Gemini CLI, GitHub Copilot CLI and Antigravity CLI on Windows, macOS
    and Linux; any (CLI × operating system) cell where it cannot SHALL be
    recorded as a parity gap with concrete evidence in `docs/cli-matrix.md` in
    the same pull request.

20. **Cross-cutting — OS service management.** The per-user background services
    CrewRig manages today through macOS LaunchAgents (`config/launchd/`) and
    Linux user units (`config/systemd/`) SHALL gain a Windows equivalent that
    offers the same lifecycle operations (install, start, stop, status,
    uninstall) and the same per-user scope, without requiring administrator
    elevation. When the Windows mechanism is unavailable, the operation SHALL
    exit non-zero with a diagnostic naming the missing capability, and SHALL
    leave no partially registered service behind.

21. **Cross-cutting — Symbolic links.** Every place that creates a symbolic
    link SHALL attempt the link and, when the operating system refuses it
    (Windows without Developer Mode or elevation), SHALL fall back to a copy,
    SHALL report the fallback to the user, and SHALL refresh the copy on every
    later run of the same operation so that it cannot silently go stale.

22. **Cross-cutting — Paths, line endings and case.** Migrated scripts SHALL
    build every path with platform-aware path handling and SHALL accept input
    files with either LF or CRLF line endings. Every generated file that is
    committed to the repository SHALL be byte-identical whichever operating
    system generated it, with LF line endings. No migrated script SHALL depend
    on two paths that differ only by letter case.

23. **Cross-cutting — External POSIX tools (narrowed).** A migrated
    script SHALL NOT spawn `jq`, `yq`, `awk`, `sed`, `grep`, `mktemp`, `curl`,
    `ln`, `lsof`, `ss` or any other POSIX-only utility, except as the next
    sentence but one allows. Spawning Git, npm, the forge CLIs (`gh`, `glab`,
    `tea`), the four supported CLIs, the Python toolchain for the `mempalace`
    exception, and the host operating system's service manager is permitted.
    For process and socket inspection only, and only where Node.js offers no
    equivalent (the listing of the running tasks of the operating system's own
    task scheduler, which is service-manager state read through the `powershell`
    tool, counts as process inspection), a migrated script MAY spawn exactly these
    tools on exactly these operating systems: on macOS, `netstat` and `ps`; on Windows, `netstat` and
    `powershell`; on Linux, none (the `/proc` file system answers, and no process is
    spawned). The list is closed: a tool or an operating system not named here is
    refused until this spec is amended in place, with a version bump and a trace, to name it. Every spawn of a tool of this
    list SHALL go through one module, `scripts/lib/service/os-inspect.ts`, which no
    script bypasses and which a script of another row imports instead of spawning
    the tool itself; the module resolves each tool at the operating system's own
    absolute path and not through the search path, passes an argument array with no
    shell, runs `powershell` only with `-NoProfile` and `-NonInteractive` and a
    constant script that carries no caller-supplied text, bounds the run in time,
    never passes a credential, and returns the output for the caller to
    parse in process, so no output is piped to another tool. JSON handling SHALL use
    the Node.js standard library. YAML handling SHALL use `js-yaml`, the library
    already pinned in the lockfile (as a `devDependency` at authoring time; the
    first sub-spec that needs it at runtime SHALL move it to `dependencies` under
    requirement 6); a sub-spec MAY replace it only with a written justification,
    and SHALL then migrate every existing use so that one YAML library remains.

24. **Decomposition and termination.** This ticket SHALL be delivered through
    sub-specs, each a separate ticket with its own spec file, spec-PR and
    implementation PR, and each citing this spec as its parent. Normative
    changes to this parent SHALL be made by amending `0215` in place, with a version bump and a trace. The proposed
    decomposition below SHALL be confirmed or amended by the `architect`-led
    decomposition on the parent ticket before any `developer` is spawned; an
    amendment that reorders the strangler steps of requirement 8 or drops a
    cross-cutting concern SHALL require an in-place amendment of this spec.

    | # | Proposed sub-spec | Covers | Depends on |
    |---|---|---|---|
    | A | Foundations | Ratchet and allowlist (R10–R12); dependency step re-run gated on the lockfile content hash, its npm command and the missing-dependency diagnostic (R6, as narrowed); TypeScript conventions: type-check, erasable-syntax check, strict-typing check and non-blocking 300-line size warning, with their `devDependency`-only lint tooling (R2); Node floor check (R4); `windows-latest` CI scaffolding and timing harness (R15, R17); shared path, line-ending and temporary-file handling (R22) | — |
    | B | Windows hook command lines | Measured `docs/cli-matrix.md` row for the four CLIs (R18) | A |
    | C | Hooks and CLI integration points | `usage-capture`, `worktree-git-guard`, `mempalace-transcript` (hook JSON) and `antigravity-statusline-shim` (statusline); command-line rewiring and installed-command rewrite; per-script budgets (R15) | A, B |
    | D | OS service management | Windows equivalent of LaunchAgents and user units (R20) | A |
    | E | Symbolic links | Link-or-copy fallback (R21) | A |
    | G | Build | `scripts/build-*.sh` and their helpers; byte-identical outputs (R22) | C |
    | F | Setup, install, manage and import | The 18 `scripts/{setup,install,manage,import}-*.sh` entry points and their helpers | C, D, E, G |
    | H | Skill- and extension-bundled scripts | `artifacts/**/skills/*/scripts/`, `extensions/`, `extension-skeleton/`; `js-yaml` reuse (R23) | G |
    | I | CI checks | `scripts/check-*.sh` and the remaining non-`mempalace` Python (R16) | H |
    | J | Tests and final removal | The Bash test suites under `scripts/tests/` and `tests/`, including the end-to-end harness under `tests/e2e/` and `scripts/e2e/` (R13); retirement of shell-specific conventions; `Taskfile.yml` tasks rewritten to permitted commands (R25); empty allowlist | I |

25. **Decomposition and termination.** The parent ticket SHALL terminate only
    when all of the following hold on `main`: the ratchet allowlist is empty;
    no tracked shell script exists; no hook file, CLI integration point,
    `Taskfile.yml` task, workflow step, documentation page or skill instruction
    invokes a shell script; every sub-spec carries `status: implemented`; and
    every migrated user-facing entry point has a green `windows-latest` job.
    `Taskfile.yml` SHALL remain as a contributor convenience, and each of its
    tasks SHALL invoke only commands that requirement 23 permits — `node`,
    `npm`, Git and the other listed tools — never a shell script or a
    POSIX-only utility. Keeping it is the simpler option: the task runner
    interprets `cmds:` with its own embedded, cross-platform interpreter, so,
    like the workflow `run:` steps excluded under *Out of scope*, it needs no
    POSIX shell. No user-facing install or run path SHALL require the task
    runner.

26. **New requirement (R26) — Shell-only tooling exception (binding 2,
    narrowed).** A tracked script whose sole purpose is to
    lint, check, or guard shell syntax or shell-specific portability
    checks a property that no longer exists once the last shell file is
    removed. Such a script SHALL NOT migrate to TypeScript. It SHALL
    instead be retired — deleted, together with any CI wiring and Bash
    test it has — in the same pull request that removes the last tracked
    shell file (the terminal act of requirement 8's step (e)). At
    authoring time this covers `scripts/check-bash32-portability.sh`,
    `scripts/check-pipefail-grep.sh` and `scripts/lib/bash32-array-guard.sh`
    — each with its own CI wiring and its own dedicated Bash test — and
    the skill-bundled `artifacts/core/skills/pr-reviewer/scripts/lint-shell.sh`,
    which has neither: it runs as part of the `pr-reviewer` skill's own
    logic (row H, step (d) of requirement 24's decomposition table), not
    as a top-level CI check, and carries no dedicated Bash test. This
    narrows binding 2 as voted in issue #1192, which required every
    tracked shell script to migrate with no such carve-out. The narrowing
    was decided by @hcross on issue #1231, following the architect-led
    decomposition's finding (comment
    <https://github.com/crewrig/crewrig/issues/1231#issuecomment-5857477069>)
    that porting this tooling into TypeScript ahead of the shell files it
    checks would ship a replacement immediately deleted at step (e) — a
    throwaway migration with no runtime benefit.

27. **New requirement (R27) — Release branch and scoped derogation (release-branch regime).** All
    remaining work of epic #1231 SHALL land on the branch
    `release/1231-ts-migration`, cut from `main` once this amendment has merged, and
    on no other branch. "Remaining work" is every sub-ticket row of the epic
    that has not merged on `main` when this amendment merges — at authoring time
    C1 #1326 through J4 #1344 — plus any row the epic adds later; rows A1
    #1321, A2 #1324 and B #1322 are already on `main` and are not concerned.
    For those tickets only, the ordering rule of `specs/0003-spec-pr-workflow.md`
    and `docs/spec-pr-workflow.md` (*Ordering rule*: the spec merged on `main`
    before the implementation branch is cut) reads with
    `release/1231-ts-migration` in place of `main`. This is a derogation scoped
    to epic #1231: it SHALL NOT be read as an amendment of spec 0003, SHALL NOT
    be generalised to any other ticket, and sunsets at the final merge of
    requirement 37. A ticket that is not a row of epic #1231 keeps flowing
    through `main`, unchanged, for the whole life of the branch.

28. **New requirement (R28) — Branch protection and sequencing.** A repository ruleset targeting
    `refs/heads/release/**` SHALL be active before the first pull request
    targets the release branch, carrying at least the `deletion` and
    `non_fast_forward` rules and the required status checks `ratchet` and
    `lint-typescript` — the same three rules `main-protected` (ruleset id
    16466901) carries, verified with `gh api repos/crewrig/crewrig/rulesets`,
    whose `conditions.ref_name.include` is `~DEFAULT_BRANCH` only and therefore
    leaves the release branch unprotected without it. Creating that ruleset is a
    repository-administration act performed by the owner or the orchestrating
    session holding admin rights, never by a `spec-author`, `developer` or
    reviewer agent. No sub-ticket branch SHALL be cut and no pull request SHALL
    be opened against the release branch until, in this order: this amendment has
    merged; the branch exists; the ruleset is active; the epic body table of
    requirement 32 reads in the new form. When any of these does not hold, an
    agent SHALL stop and report the missing precondition to the owner instead
    of opening the pull request against `main` as a fallback.

29. **New requirement (R29) — Targeting, lifecycle and merge authorisation.** Every pull request of a
    row of epic #1231 — spec-PR, delta-spec PR and implementation PR alike —
    SHALL target `release/1231-ts-migration`. Branch prefixes and names keep
    their existing conventions (`spec/<NNNN>-<slug>`, `feat/<NNNN>-<slug>`, and
    the like); only the branch each is cut from and merged into changes. The
    one-file rule of a spec-PR is unchanged. A spec reaches `status: approved`
    when its spec-PR merges on the release branch and `status: implemented`
    when its implementation PR merges there (`docs/spec-format.md` → *Lifecycle
    states*, which names `main` in both triggers, reads accordingly for these
    tickets). The rule of `AGENTS.md` → *Branching Strategy* that no pull
    request merges without the user's formal permission, asked immediately
    before the merge, applies to every merge into the release branch exactly as
    to a merge into `main`.

30. **New requirement (R30) — Up-to-date merge precondition.** For a row of epic #1231, the
    up-to-date precondition of `AGENTS.md` → *Branching Strategy* reads:
    immediately before `gh pr merge`, the pull request's head SHALL be 0 commits
    behind `origin/release/1231-ts-migration`, every check
    SHALL be green on that head, and that head SHALL be the head the reviewer
    approved. When the release branch has advanced, the agent SHALL update the
    pull request's branch and re-verify before merging. A pull request's own
    feature branch is private to its author and MAY be rebased onto the release
    branch; the release branch itself is shared and SHALL NEVER be rebased,
    reset or force-pushed.

31. **New requirement (R31) — Drift control — `main` is merged into the release branch.** `main`
    SHALL be merged into `release/1231-ts-migration` after every row that
    lands on the release branch, and at least once every seven days for as
    long as the branch exists. Each sync SHALL go through a pull request of its
    own, from a branch named `chore/1231-sync-main-<YYYYMMDD>`, targeting the
    release branch, and SHALL be merged with the **merge commit** method — never
    squash, never rebase — because a squash would copy the content of `main`
    without making its commits ancestors of the release branch, and the final
    merge would then re-conflict on every file already reconciled. The pull
    request is required rather than a direct push because the release
    ruleset of requirement 28 requires the `ratchet` and `lint-typescript`
    checks on every commit that reaches the branch, and a merge commit made
    locally carries none (the same constraint `docs/github-release-pr.md`
    records for `main`); the repository allows the merge-commit method
    (`gh api repos/crewrig/crewrig` → `allow_merge_commit: true`). When `main`
    has no commit the release branch lacks, no sync pull request SHALL be
    opened and the sync is a recorded no-op. Conflicts SHALL be resolved inside
    the sync pull request. A change made on `main` to a shell script that the
    release branch has already migrated, removed or reduced to a shim SHALL be
    ported to the TypeScript version in the same sync pull request, or, when it
    cannot be ported there, SHALL be named in that pull request with a
    follow-up ticket — it SHALL NOT be dropped. A conflict on a
    `metadata.provenance.version` field (`AGENTS.md` → *Version Bump
    Convention*) SHALL resolve to the next SemVer step above the higher of
    the two values, so that the version-bump check still passes on the final
    merge.

32. **New requirement (R32) — Issue closing and epic tracking.** GitHub closes an issue through a
    closing keyword only when the pull request merges into the repository's
    default branch, so a row merged on the release branch closes nothing by
    itself. The agent that merges a row's pull request SHALL close that row's
    sub-ticket manually, immediately after the merge, with a closing comment
    that names the pull request — `AGENTS.md` → *Logbook Issues* Rule C is
    unchanged in its obligation and only changes its mechanism. A row's pull
    request MAY still carry its usual closing keyword, which is inert on the
    release branch; no pull request of the epic other than the final one of
    requirement 37 SHALL carry a closing keyword for #1231, per
    `docs/spec-pr-workflow.md` → *Independence rule*. The orchestrating session
    SHALL keep the epic body table *Decomposition seams (tracking)* current at
    every row state change (a standing requirement of the co-owner), and from
    the moment the release branch exists that table SHALL distinguish, for each
    row, *merged on the release branch* from *on `main`*; the line of specs
    present SHALL likewise name which are on `main` and which only on the
    release branch.

33. **New requirement (R33) — Spec ids stay collision-free.** (Script names and
    line numbers in this requirement are those of `main @ 982a657`; the scripts
    it names are now the `.ts` files of the same base name.) New sub-spec files live only on the
    release branch until the final merge, so the `<remote>/main` tree that
    `scripts/reserve-spec-id.sh` reads as the first of the three sources of its
    allocated set (`scripts/reserve-spec-id.sh:344`, `merged_spec_paths`) does
    not contain them. What keeps their ids from being handed out twice is the
    other two sources, the reservation refs `refs/spec-ids/*` and
    `refs/tags/spec-id/*`, which the tool reads on every run
    (`load_allocated_ids`). Nothing in the tool deletes a reservation on the
    remote — the only refs it deletes are its own local scratch probes
    (`find_issue_reservation_in`) — and the documented contract is "no expiry, no
    reclamation pass, no release protocol" (`docs/spec-pr-workflow.md:55-56`).
    Therefore no reservation ref SHALL be deleted, pruned or reclaimed, by hand
    or by any cleanup, before the final merge of requirement 37 has landed and
    every spec file of the epic is present on `main`. A sub-spec author SHALL
    secure its id with `scripts/reserve-spec-id.sh --issue <N>` exactly as
    today, with `BASE_REF` left unset; a delta-spec of a sub-spec reuses its
    parent's id and secures nothing. `scripts/check-spec-id-reserved.sh`, run
    with `BASE_REF` set to the pull request's target branch
    (`.github/workflows/build.yml:1252`), needs no change: it reads the same
    reservation refs.

34. **New requirement (R34) — Base ref for every agent.** For every agent working a row of epic
    #1231 — whatever CLI runs it and whichever co-owner's session it belongs
    to — the base ref is `origin/release/1231-ts-migration` wherever the
    protocol names `main`: the worktree of the ticket is created from it
    (`docs/agent-team-protocol.md:144`, `git worktree add -b <branch>
    .worktrees/<ticket-id> <remote>/release/1231-ts-migration`); a
    `pr-reviewer` reads the pull request's actual `baseRefName` rather than
    assuming `main`, and diffs against it
    (`docs/agent-team-protocol.md:192`, the inspection recipe
    `git diff <remote>/main...<remote>/<branch>` becomes
    `git diff <remote>/release/1231-ts-migration...<remote>/<branch>`); and the
    pre-push rebase of a feature branch
    (`docs/agent-team-protocol.md:216`) targets it. An orchestrator briefing a
    sub-agent SHALL state the base ref in the brief, except for a
    reviewer-seat brief, whose closed reference list
    (`docs/reviewer-seat.md`) is unchanged: the seated `pr-reviewer` derives
    the base from the pull request itself.

35. **New requirement (R35) — CI coverage of the release branch.** The release branch SHALL rely on
    the checks that already trigger on it, and the gaps below are recorded, not
    silently accepted. Verified at the cited lines of `main @ 982a657`:

    - Run on a pull request to, or a push on, `release/**`: `build.yml`
      (`.github/workflows/build.yml:3-9`), which carries the required
      `ratchet` (`:1010`) and `lint-typescript` (`:1037`), `lint-specs`
      (`:1142`), `check-skill-versions` (`:1199`), `check-extension-version-bump`
      (`:1215`), `check-spec-id-reserved` (`:1231`) and the `windows-latest`
      job (`:1116-1117`) that requirement 17 depends on; and
      `scripting-conventions.yml`, `release-notes.yml`, `release-tests.yml`,
      `windows-hook-probe.yml` and the `usage-*.yml` workflows, each of which
      lists `release/**` beside `main`.
    - Do not run on the release branch: `pages.yml` (push on `main`,
      `communication/**` only), `release-monorepo.yml` (push on `main` and manual
      dispatch, see requirement 36), and `security-mcp.yml` (pull request to `main` only).
      `release-rehearsal.yml` is `workflow_dispatch`-only and can be dispatched
      on any ref by hand; `claude.yml` and `copilot.yml` react to comments and
      do not depend on a branch. `pages.yml` is not a gap: it publishes a site
      and its first run after the final merge deploys whatever
      `communication/**` then holds. `security-mcp.yml` **is** a gap: its
      `npm audit --audit-level=critical` guards changes to `package.json`,
      `settings.json`, `mcp.json`, `mcp.json.template` and `extension.json`, and
      without a trigger on the release branch it first runs on the final pull
      request. Until a pull request adds `release/**` to that workflow's
      `pull_request.branches`, a row that adds or changes a dependency
      (requirements 6 and 23) SHALL run that same audit command locally and
      record its result on its logbook comment.
    - Base-ref behaviour: `ratchet` and `lint-specs` take the pull request's
      target branch as `BASE_REF` on a pull request (`:1029`, `:1173`), so each
      row is measured against the release branch; on a push they fall back to
      `<remote>/main`, where their diff-based arms are cumulative against `main`
      and still meaningful, and the pull-request run stays authoritative for the
      merge. `scripts/ci-changeset-coverage.sh` falls back to `origin/main` on
      GitHub (`:49-57`), which over-approximates the changed files and so runs
      more of the suite, never less. `scripts/check-skill-versions.sh` diffs
      against `BASE_REF`, which `build.yml:1209` sets to
      `origin/<pull request target>`; it SHALL work unchanged against the
      release branch, and its rule that a modified component source bumps
      `metadata.provenance.version` is measured against the release branch.

36. **New requirement (R36) — No release during the migration.** `release-monorepo.yml` runs on a
    push to `main` and on manual dispatch
    (`.github/workflows/release-monorepo.yml:3-8`), and a push to the release
    branch starts no run of it, so the release branch produces no tag, no GitHub release and no release pull
    request — this is intended, and no release of the migrated content SHALL be
    made from it. Releases of changes that are not part of the epic continue
    from `main` exactly as before, and the version commits they produce reach
    the release branch through the sync of requirement 31. The first push to
    `main` after the final merge is the first release opportunity for the
    migrated content, and the release pull request it opens is computed from
    all the commits the final merge brings.

37. **New requirement (R37) — Single final merge and sunset.** (Done on
    2026-10-18 by #1718, which ended the release-branch regime of requirements
    27 to 38 for this epic and its sub-specs.) After J4 #1344 has merged on the
    release branch, exactly one pull request SHALL merge
    `release/1231-ts-migration` into `main`. There SHALL be no milestone or
    partial merge of the release branch. That pull request is the downstream
    pull request that `docs/post-merge-flow.md` (step 2, an "intermediate
    integration branch that must eventually reach `main`") requires after every
    merge into the release branch; step 3 of that flow, for a merge into the
    release branch, is satisfied by this standing statement, and an agent SHALL
    NOT open a per-row pull request toward `main`. The final pull request SHALL
    be opened only when: every termination condition of requirement 25 holds on
    the release branch head; the branch is 0 commits behind `main` (a last
    sync of requirement 31 has landed); every check is green, the `windows-latest`
    jobs included; and the user's formal permission is asked immediately before
    the merge. Its merge method SHALL be a merge commit, never a squash and never a rebase,
    so that `cad08ac64d30dcd3ed96b4aadaf156ed7673abae` and
    `3ef0e4d03c443736efe75a659a0751478ab377a8` are ancestors of `main`
    (`git merge-base --is-ancestor <commit> <merge result>` exits 0 for each). It carries the
    closing directive for #1231, being the pull request on which the epic's
    termination (requirement 25) becomes true on `main`. When the conditions do
    not hold, the pull request SHALL NOT be opened, and the release branch
    stays. After the final merge the derogation of requirement 27 ends: no pull
    request SHALL target the release branch any longer, the ruleset of
    requirement 28 and the branch are removed by the owner, and worktrees and
    base refs revert to `main`. Reservation refs are kept (requirement 33).

38. **New requirement (R38) — Reading of `main` in the parent requirements.** During the life of the
    release branch, a reference to `main` in the *process* rules that
    requirements 27-37 name (stage ordering, lifecycle status triggers, the
    up-to-date precondition, worktree and review base, the ratchet's and the
    linters' comparison base) reads as the branch the pull request targets.
    A reference to `main` as what *users, releases and termination* see is not
    changed: requirement 5's "shipped", requirement 25's "on `main`" and the
    installed checkout a user clones keep their meaning, and are satisfied for
    the whole migration only by the final merge. In particular, before that
    merge `main` still requires a POSIX shell to install CrewRig, and coexisting
    shell and TypeScript (requirement 8) is a property of the release branch.

## Scenarios

**Scenario:** Windows user installs CrewRig without a POSIX layer

Given a Windows machine with network access and Git, Node.js 24 LTS (with its
npm), Python and Claude Code installed, and neither Git Bash on the `PATH` nor
WSL enabled
When the user clones the repository and runs the Claude Code setup entry point
from PowerShell after step (c) of the strangler order has shipped on
`main` (requirement 38)
Then setup installs the lockfile-pinned production dependencies before any
migrated script imports a third-party package, installs no `devDependencies`,
completes with exit code zero, deploys the rules, skills and agents, wires every
hook as a `node "…/<hook>.ts"` command line, and a new Claude Code session runs
those hooks without error.

**Scenario:** Migrated hook stays within its latency budget

Given the `usage-capture` hook migrated with a budget set by sub-spec C
When its `windows-latest` CI job runs the hook the stated number of times with
nothing to capture
Then the timing assertion passes, and only the entry module's guard runs
before the process exits.

**Scenario:** A hook regression breaks its budget

Given a pull request that makes a migrated hook load its full module graph
before its guard runs
When the hook's `windows-latest` CI job runs the timing assertion
Then the job fails, naming the hook, its budget and the measured time, and the
pull request cannot merge.

**Scenario:** An oversized TypeScript file warns without failing

Given a pull request that adds a 350-line TypeScript source file
When CI runs the file-size check
Then the check reports a warning naming the file and its 350-line count, and
the build still passes on that ground.

**Scenario:** An explicit `any` fails the strict-typing check

Given a pull request that introduces `as any` in a TypeScript source file
When CI runs the strict-typing check
Then the check fails, naming the file, the line and the forbidden construct,
and the pull request cannot merge.

**Scenario:** A new shell script is rejected by the ratchet

Given the ratchet check is active on the branch the pull request targets
(`main`, or `release/1231-ts-migration` under the release-branch regime)
When a pull request adds `scripts/check-new-thing.sh`, or adds an entry to the
allowlist
Then the ratchet check fails, naming the offending file or entry.

**Scenario:** A new non-TypeScript source file is rejected

Given the ratchet check is active on the branch the pull request targets
(`main`, or `release/1231-ts-migration` under the release-branch regime)
When a pull request adds a Python file that does not import `mempalace`, or a
new `*.mjs` helper script that is neither the Node.js floor guard nor a
tool-mandated configuration file
Then the ratchet check fails, naming the file and the permitted languages of
requirement 16.

**Scenario:** A script and its Bash test migrate together

Given a pull request that replaces `scripts/foo.sh` with `scripts/foo.ts` and
also rewrites `scripts/tests/test-foo.sh`
When the pull request is reviewed
Then the reviewer rejects it as a violation of the oracle rule, and the test
rewrite is split into a later pull request.

**Scenario:** A sourced library migrates with its unit test

Given `scripts/lib/model-resolve.sh` is sourced by consumer scripts and by a
Bash test that calls its functions in-process
When the pull request that migrates the library also retires that test
Then it is accepted only if every behaviour the test asserted is already
covered by an unchanged black-box test of a consumer script, and the sub-spec
names those substitute tests; otherwise the reviewer rejects it under the
oracle rule.

**Scenario:** Dependency step fails at first install

Given a first install on a machine that cannot reach the npm registry
When setup reaches the production-dependency step
Then setup exits non-zero with the npm diagnostic, imports no third-party
package, and does not continue with a partial install.

**Scenario:** A pulled change adds a runtime dependency

Given an installed checkout, and a `git pull` that brings a migrated hook
importing a newly added runtime dependency
When the CLI fires that hook before the user re-runs setup
Then the hook exits non-zero with a diagnostic naming the missing package and
telling the user to re-run setup, shows no unhandled module-resolution error,
and does not block the CLI beyond the CLI's own semantics for a failing hook;
and the next setup run installs the dependency, after which the hook succeeds.

**Scenario:** Unsupported Node.js version

Given a machine where `node --version` reports Node.js 20, which cannot execute
TypeScript
When the user runs any migrated setup entry point
Then the floor check still runs, the entry point exits non-zero with a
diagnostic naming version 20, the required floor 24 and where to obtain a
supported release, no module-loading or syntax error is shown instead, and no
file is modified.

**Scenario:** Symbolic link refused on Windows

Given a Windows account without Developer Mode or elevation
When setup reaches a step that creates a symbolic link
Then it copies the target instead, tells the user the copy fallback was used,
and a later setup run refreshes the copy.

**Scenario:** Windows service mechanism unavailable

Given a Windows machine where the chosen per-user service mechanism cannot be
used
When the user asks CrewRig to install the MemPalace MCP HTTP daemon as a
service
Then the operation exits non-zero with a diagnostic naming the missing
capability and leaves no partially registered service.

**Scenario:** Build output is platform-independent

Given the build step has migrated
When the same commit is built on Windows, macOS and Linux
Then every generated, committed file is byte-identical across the three runs.

**Scenario:** Shell-only tooling is retired instead of migrated

Given the pull request that removes the last tracked shell script and
closes step (e) of the strangler order
When that pull request lands
Then `scripts/check-bash32-portability.sh`, `scripts/check-pipefail-grep.sh`,
`scripts/lib/bash32-array-guard.sh` and their Bash tests are deleted along
with it, `artifacts/core/skills/pr-reviewer/scripts/lint-shell.sh` is
deleted alongside them, no TypeScript replacement for any of the four is
added, and the CI wiring of the first three is removed in the same pull
request.

**Scenario:** A row lands on the release branch and its sub-ticket is closed
by hand

Given the release branch and its ruleset exist, and the C1 spec-PR has merged on
the release branch with `status: approved`
When the implementation PR of C1 is cut from `origin/release/1231-ts-migration`,
reviewed, found 0 commits behind that branch with every check green on the
approved head, and merged there with the user's permission
Then the agent closes the C1 sub-ticket by hand with a comment naming the pull
request, the epic body table shows C1 as merged on the release branch and not on
`main`, and no pull request toward `main` is opened for C1.

**Scenario:** A row's pull request is opened against `main` by mistake

Given the release branch exists and a row of the epic has an open pull request
whose base is `main`
When a reviewer audits it
Then the reviewer raises a finding naming requirements 27 and 29, the pull
request is retargeted to `release/1231-ts-migration` (`gh pr edit --base`), and
it is not merged on `main`.

**Scenario:** The release ruleset is missing

Given this amendment has merged and the branch exists, but no ruleset targets
`refs/heads/release/**`
When an agent picks up C1
Then it opens no pull request against the branch, reports the missing
precondition to the owner, and does not fall back to `main`.

**Scenario:** A weekly sync carries a change made on `main` to a migrated script

Given a fix merged on `main` to `scripts/foo.sh`, and the release branch has
migrated that script to `scripts/foo.ts` and reduced `scripts/foo.sh` to a shim
When the sync pull request `chore/1231-sync-main-<YYYYMMDD>` is prepared
Then the fix is ported to `scripts/foo.ts` in that same pull request or named in
it with a follow-up ticket, the pull request merges as a merge commit and not as
a squash or a rebase, and the release branch is never force-pushed.

**Scenario:** A sync with nothing to carry

Given `main` has no commit that the release branch lacks
When the weekly sync date arrives
Then no sync pull request is opened and the no-op is recorded on the epic.

**Scenario:** Two sub-specs never receive the same id

Given a sub-spec of C2 exists only on the release branch and its id is reserved
under `refs/spec-ids/*`, and a ticket outside the epic starts a spec on `main`
When the second `spec-author` runs `scripts/reserve-spec-id.sh --issue <N>`
Then the tool returns an id that is neither on the `main` tree nor among the
reservation refs, and no cleanup has deleted a reservation before the final
merge.

**Scenario:** The final merge

Given J4 #1344 has merged on the release branch and every condition of
requirement 25 holds on its head
When the last sync has landed, every check is green and the user gives formal
permission
Then exactly one pull request merges the release branch into `main` and closes
the epic (#1231), the first push on `main` runs the release workflow for the migrated
content, and the ruleset and branch are then removed.

**Scenario:** The final merge is attempted before the epic is complete

Given a row of the epic is not merged on the release branch, or a check is red
When an agent or a contributor proposes to merge the release branch into `main`
Then the pull request is not opened, or is not merged, and the release branch
stays unmerged.

**Scenario:** The final pull request is merged with the merge commit method

Given the final pull request of requirement 37 is ready and the user has given formal
permission
When it is merged with the merge commit method
Then both commits are ancestors of `main`, and
`git checkout cad08ac64d30dcd3ed96b4aadaf156ed7673abae -- scripts/sync-from-upstream.sh`
resolves on a clone of `main`.

## Out of scope

- Publishing CrewRig on npm, or any distribution channel other than the
  repository checkout (a later, separate decision).
- A self-contained binary per operating system (Bun, Deno or Node single
  executable application) and the associated code signing and notarization.
- A mandatory conversion of the existing JavaScript (the usage subsystem under
  `scripts/lib/usage-*`, `scripts/lib/spec-linter.js` and similar) to
  TypeScript: it already runs on Node.js and does not block the "no shell"
  end state; requirement 16 lets a change type it in place and forbids it to
  grow.
- Replacing MemPalace, or rewriting the four `mempalace`-importing Python
  files.
- Inline commands in GitHub Actions workflow `run:` steps that the runner's
  default shell interprets; only their invocations of tracked shell scripts are
  in scope (requirement 9).
- The shell content that skills teach users to write for their own projects
  (for example the `github-actions` and `gitlab-ci` skills' guidance); only
  scripts CrewRig itself executes are in scope.
- Supporting Windows through WSL or Git Bash as an alternative path once the
  relevant step has shipped; they are neither required nor forbidden.
- Node.js version management on the user's machine (nvm-windows, fnm, Volta);
  CrewRig checks the floor (requirement 4) but does not install Node.js.
- The implementation of any individual script, the concrete latency budget
  values, the Windows service mechanism and any justified replacement of the
  `js-yaml` library that requirement 23 imposes — each belongs to the sub-spec
  named in requirement 24.

## Open questions
