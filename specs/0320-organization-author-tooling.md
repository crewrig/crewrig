---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2237
version: 4.5.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

## Intent

An organization author who works in an organization config repository, with no clone of the framework, can do everything that an author in fork mode does around a component. They can read the format that the build accepts, ask their assistant to create a skill, an agent, a command or a hook and have it built, run the quality, description-length, version and metadata checks and the skill evals on their own components, promote a component from the sandbox tier to the validated tier of the organization after review, and see the organization's own model prices take effect in the price reports. Every colleague receives the authoring skill at setup, the format reference always matches the pinned framework version and is never a copy that can go stale in the repository, and nothing the author reads, runs or is told depends on a file that only the CrewRig repository holds.

## Requirements

Parent specs: `specs/0288-distribution-model.md` (R32 to R38), and `specs/0315-org-build-setup-update-commands.md` (R16 to R23 in particular). Sibling specs: `specs/0319-launcher-runtime-command-families.md` (WP14, issue #2236), which owns the command family `usage` and its dispatch entry, and R51 to R54 of 0315 that carry it, next to spec 0318 (WP13, issue #2235) with R48 to R50 of 0315 and R19 and R20 of 0310, whose self-contained check R5 of that spec also scans the `library` tier that carries the authoring skill (R5 below). This spec adds to them and amends spec 0315 in place, 0315 itself carrying the amendments of its own requirements (the command list, the write rule, the archive content, the surfaces). Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11. Like every parity package, it lands on `release/1822-distribution` only (0288 R16, R32). The complexity tier is `standard`: the package is delivered as several pull requests on this one ticket (R19).

Definitions. The **organization directory**, the **version root** and **framework data** are those of spec 0315. A **component** is a skill (`skills/<name>/SKILL.md`), an agent (`agents/<name>/AGENT.md`) or a command (`commands/<name>.md`) of the tier `org` or the tier `community` of the organization directory. The **format reference** is the organization-author version of `artifacts/FORMAT.md` (0288 R38).

1. **R1 (the `author` family).** The framework entry point SHALL serve one new command family, `author`, with the subcommands `format`, `check`, `evals`, `promote`, `pack`, `lock` and `publish` (R4, R11, R13, R15; spec 0332 R6, R10, R13; spec 0333 R1). Each is run as `node crewrig author <subcommand>`, accepts `--org-dir <path>` at most once with the meaning of 0315 R2, applies the organization directory check of 0315 R4 first, and ends with exactly one of the codes `0` success, `1` any failure other than a usage error, `2` a usage error (an unknown subcommand, an unknown option, a missing option value, a repeated option, a missing positional argument: the arguments of each subcommand are a closed set, which spec 0319 R2 also refuses with `2`). No code from 10 to 14 SHALL come from these commands (0315 R3). Every message SHALL name no `task` target and no path that is neither a path of the organization directory nor a path of the pinned archive (0288 R38 (d)). This spec adds no subcommand to the family `usage` and creates no dispatch entry for it: that family, its closed subcommand table, its exit codes and its environment policy belong to spec 0319 (R14 below amends one subcommand of it).
2. **R2 (what the author commands write).** `author format`, `author check` and `usage price` SHALL write nothing in the organization directory. `author evals` SHALL write only beneath `dist/` of the organization directory, by default beneath `dist/evals/<skill>/` (R13). `author promote` SHALL write only the two paths of R15. `author pack` SHALL write only beneath `dist/extensions/` of the organization directory, and `author lock` only the lock file of spec 0332 R5 (0332 R13). `author publish` SHALL write those same two places (spec 0333 R2, R5), and on the forge only the releases, assets and dedicated-branch request of spec 0333 R3 and R6, through the forge's own command-line tool and git plumbing that moves neither the index nor the checked-out branch. `usage price` MAY write the user-level price store that fork mode writes (spec 0209), as spec 0319 R5 allows. No command SHALL modify `crewrig.pin.json` or `crewrig.config.toml`. The `author` commands SHALL read no CrewRig-specific environment variable other than the ones 0315 R12 allows; `usage price` reads the variables of the `usage` row of the table of spec 0319 R6 and no other.

3. **R3 (generated from one source).** The archive SHALL ship the format reference, generated from the same source as `artifacts/FORMAT.md`, so that the field rules have one source (0288 R38 (a), (g)). The source SHALL mark, in `artifacts/FORMAT.md` itself and in a form that does not change how it reads when rendered, the regions the reference omits and the replacement text the reference carries where a kept region cites a path that only the CrewRig repository holds; a region without a marker is kept as written. The generator SHALL omit at least the section *Provenance & Forks* with its subsections, every `artifacts/core/...` and `artifacts/community/...` path used as an example of where a source lives (the reference says `artifacts/org/...`), and the parts of *Parser Requirements* that concern the CrewRig extension builders. It SHALL fail, writing nothing, when a marker is unbalanced or unknown. Every citation that survives in a kept section (`docs/model-mapping-format.md`, `scripts/check-agent-profiles.ts`, `docs/cli-matrix.md` and the like) SHALL carry replacement text that states the rule inline or names the command that exposes it, so that the reference is self-contained.
4. **R4 (where it ships, how it is read).** The generated file SHALL be written under `dist/` of the framework tree, at the archive path `dist/reference/organization-format.md`, by the compile step that the release build job already runs (0310 R16), so that no step is added to the release workflows and R17 of that spec holds; the manifest SHALL list it. It is versioned with the pin: the archive of version V holds the reference of V. `init` SHALL NOT copy it (0288 R38 (a)). `node crewrig author format` SHALL print it on standard output and exit 0; `--path` SHALL print the absolute path of the file in the version root instead; `--section <slug>` SHALL print the one section whose heading slug it is, and exit 1 naming the slugs when none matches. When the file is absent from the version root the command SHALL exit 1 with one message that says the reference is missing and names the `version` member of the pin of the organization directory. The build of an archive SHALL fail when the generated reference holds a path that R5 forbids.
5. **R5 (self-containment, one rule over three classes of path).** Every path named in the format reference, in `SKILL.md` of the authoring skill and in each of its references and scripts SHALL be in one of three classes, and an automated check SHALL fail on any other. Allowed: a path of the organization directory (`artifacts/org/...`, `crewrig.pin.json`, `crewrig.config.toml`, `config/...`, `model-mappings/...`, `model-prices.org.json`, `dist/`). Allowed: a path internal to the archive, only when it exists in the archive built from the manifest, and, in the skill only, a path relative to the skill's own root (`scripts/`, `references/`, `assets/` of the skill itself). Forbidden anywhere in the text, in a kept section or elsewhere: `docs/`, `specs/`, `AGENTS.md`, ADR files, `artifacts/core/...`, `artifacts/community/...` (spec 0288 R38 (d) lists it; the texts call that tier the sandbox tier of the organization and name the command that promotes from it, never its path), a `scripts/...` path of the CrewRig repository, and the paths of the CrewRig repository in general. The check SHALL run on the generated reference and on the compiled skill for each of the four CLIs. The skill is a source of `artifacts/library`, which the check of spec 0318 R5 (`findSelfContainedViolations`) already scans under the rule of its R3: the two rules agree on the skill (an organization path is allowed, `artifacts/community/` and every other path of the CrewRig repository is a finding, a `scripts/` or `references/` path inside the skill is allowed), and the skill's scaffold script SHALL import nothing outside the skill root; the check of this requirement adds the generated reference, which lies beneath `dist/reference/` outside that shipped set.
6. **R6 (reference and build do not diverge).** An automated check SHALL fail CI when the fields and field types that the reference documents differ from what `build` reads or validates for the tiers `org` and `community`, in either direction, naming the field and the direction (documented as read by `build` but not read, read by `build` but not documented, documented with another type, documented as not read by `build` but read). The generated reference SHALL give, for each field of its field tables, the type and whether `build` reads it, in the form that R22 fixes, which the check parses; a field of the format that `build` does not read, such as `type`, is documented as such and is not a divergence. The check SHALL read the documented fields from the field tables of the generated reference and the fields `build` reads or validates from an inventory that the modules of `build` which read or validate a source field export and themselves consume (the name check, the provenance, the tool vocabulary, the shared references and the emitters), not from a second list written for the check. It SHALL run on the source tree and on the generated file of the built archive (0288 R38 (f)).

7. **R7 (one skill, in the `library` tier).** The archive SHALL ship exactly one authoring skill, `org-authoring`, as a source of the tier `library` (`artifacts/library/skills/org-authoring/`), so that the `library` tier that `setup` already installs at user scope for each of the four CLIs carries it, for every colleague of the organization directory, with no new setup step (0288 R38 (c)). It SHALL NOT be a role or a lifecycle skill of 0288 R34 and the assertion by name of 0315 R27 SHALL still hold. Its description SHALL be at most 1024 characters and its triggers SHALL name the creation of a skill, an agent, a command or a hook for the organization, and the promotion of a component.
8. **R8 (which types: `command` is one).** Spec 0315 R19 already makes `commands` an authored type of both tiers, which `build` compiles into `dist/<tier>/` for the four CLIs; this spec confirms that `command` is a type of the organization tier. The skill SHALL therefore carry one per-type reference for each type that `build` compiles, `references/skill.md`, `references/agent.md` and `references/command.md`, and one for organization hooks, `references/hook.md`, whose format spec 0324 defines and whose authoring content its R22 assigns to this package. It SHALL carry no other per-type reference. The authored types that `setup` copies or registers without compiling (`policies`, `mcp-servers`, `themes`) get no reference in this version; a later package that gives one a format adds a reference to this skill and no second skill (0288 R38 (b)).
9. **R9 (references point into the format reference).** A per-type reference SHALL be a short procedure (the questions to ask, the naming rule, the scaffold call, the checks to run) that names the sections of the format reference to read, by `node crewrig author format --section <slug>`; it SHALL NOT reproduce a field table, a field list or a row of the reference (0288 R38 (g)), and an automated check SHALL fail when a line of a field table of the format reference appears in the skill. For a hook the same prohibition and the same check SHALL cover the manifest key table of the *Hook manifest* section of the format reference.
10. **R10 (behaviour of the skill).** The skill SHALL: (a) begin by running `node crewrig author format`, and when that fails, or the entry refuses the subcommand as unknown, say that the reference of the pinned version cannot be read, name the `version` of `crewrig.pin.json`, and stop, writing no component from memory (0288 R38 (e)); (b) scaffold the component under `artifacts/org/skills/`, `artifacts/org/agents/` or `artifacts/org/commands/`, creating the directories it needs, so that an absent `artifacts/org/` is not an error; the scaffold script SHALL write the universal fields and a body placeholder only, every other field being added by the author from the reference; (c) run `node crewrig author check <name>` and correct what it reports; (d) end with `node crewrig build` and report its result as R21 says: a component that `build` rejects or skips with a warning SHALL be reported with the build's own line and SHALL NOT be presented as done (0288 R38 (b)). It SHALL refuse to overwrite an existing component of that name. For a hook the skill SHALL differ in two points and in no other: in (b) the scaffold script SHALL write `artifacts/org/hooks/<name>/` with a manifest that holds the required keys only and a script that objects to nothing; and in place of (c), since `author check` and `author promote` serve skills, agents and commands only (R12, R15), the skill SHALL say that they do not cover a hook and rely on the validation of `node crewrig build` (spec 0324).

11. **R11 (`author check`).** `node crewrig author check [<name>...] [--strict] [--json] [--base <ref>]` SHALL run the checks of R12 on the components of the tiers `org` and `community` of the organization directory (or on the named components, a name matching a component of either tier, an unknown name being a usage error), and SHALL print one line per finding, `ERROR|WARN <file>[:<line>] [<rule>] <message>`, then a summary line; with `--json` it SHALL print one object `{ok, data, findings}` on standard output and the text on standard error. It SHALL exit 1 when at least one finding is an error and 0 otherwise; `--strict` turns every warning into an error, and a version check that was skipped is an error too (R25). An organization with no component SHALL say so, and SHALL exit 0 unless the component list comparison of spec 0331 R15 fails. Run without a component name, the command SHALL also check `CREWRIG-COMPONENTS.md` as spec 0331 R15 to R18 state. The command SHALL NOT require `build` to have run, nor any file of the CrewRig repository, and SHALL read framework data from the version root only. With organization extensions, declarations or a lock beneath `extensions/org/`, the command also checks them as spec 0332 R8 states, and a name may then be a component, an organization extension or a lock entry (0332 R8).
12. **R12 (the checks, mode B form).** (a) *Description length*: a `description` of more than 1024 characters in a component source, or in a compiled output beneath `dist/` when present, is an error. (b) *Quality*: the skill-authoring lint of fork mode on each skill, with its severity rule unchanged (a skill that ships `evals/evals.json` is protected and its findings are errors, any other skill warns, the description cap and an invalid evals file are always errors, a missing evals file always warns); a cited shared reference resolves against the version root. (c) *Versions*: for a component source whose version in the base carries `metadata.provenance.version`, a modification that does not change that line is an error; the base is `--base <ref>`, else the upstream of the current branch; an added, deleted or renamed source is ignored (so a promotion by move needs no bump); a directory that is not a git work tree, or with no base, skips the check with one notice and does not change the code, unless `--strict` makes the skip an error; an odd path of the base tree is handled as R25 says. (d) *Metadata*: the `metadata.model` of an agent SHALL be a capability profile that the framework mapping of the version root accepts, with the rules of the fork-mode profile checker, and a `metadata.provenance.version` SHALL be a SemVer `MAJOR.MINOR.PATCH`. (e) *Mapping files*: each `model-mappings/<target>.org.yml` of the organization directory is checked by the checker that the preflight already runs (0315 R29), reported through the same finding format. (f) *Not built*: a skill, an agent or a command that `build` skips because it reads no `name` in it (no front matter, one that the reader of `build` cannot parse, or an absent, empty or null `name`) is an error, decided by the function that `build` uses, without its output; it is reported beside the findings of the other checks, never in place of them. No finding names a `task` target.
13. **R13 (`author evals`).** `node crewrig author evals <skill> [--mock] [--out <dir>]` SHALL run the evals of `artifacts/<tier>/skills/<skill>/evals/evals.json` with the runner of fork mode, `<skill>` naming a skill of either tier; the output directory is `dist/evals/<skill>/` unless `--out` names a path inside `dist/`, and the command SHALL refuse any other `--out`. Without `--mock` it SHALL refuse, as R24 says; `--mock` needs neither Claude Code nor a login and exits with the outcome of the mock executor, so that CI can exercise the wiring offline. A skill with no evals file SHALL exit 1 naming the expected path. The attestation gate of fork mode, which reads a pull request, is a CI gate and is not part of this command.

14. **R14 (`usage price`: the organization table takes effect, an exception to spec 0319).** Spec 0319 owns `usage price`: its dispatch, its forwarded options, its environment policy (0319 R6) and its output rule. This requirement amends it in one respect and is the exception for one subcommand and one named file of the organization directory that 0319 R2 and R3 allow a later spec to name, and name for `usage price` and `model-prices.org.json`, and that R51 of spec 0315 admits ("take `--org-dir` only where a spec names an exception"): for `usage price` alone, this spec carries that exception and no delta of 0319 is opened. `usage price` SHALL accept `--org-dir <path>` at most once. The organization directory is the `--org-dir` value, else the working directory; the command SHALL NOT apply the check of 0315 R4 and SHALL NOT read `crewrig.config.toml`, `crewrig.pin.json` or any file of that directory other than `model-prices.org.json`, so that the exception covers that one named file only; an `--org-dir` that names no directory is exit 1 naming it. It SHALL read the organization price table through the resolver of 0315 R23 and validate it as R23 defines, from `model-prices.org.json` of that directory, never from the version root or a checkout path, with no second path rule. Exit codes follow spec 0319 R2 and R4, which refuse an option the subcommand does not accept, an option with a missing value and a repeated option with exit code `2` and keep that code for `usage price` when a later spec gives it more options: so an unknown option, a missing option value and a repeated option, `--org-dir` included, SHALL exit `2`; every failure after parsing (a malformed table, an `--org-dir` that is no directory, no pinned snapshot) SHALL exit `1`. An entry of the table that shares an identifier with the pinned primary source SHALL be the one a price is computed from, a price so computed SHALL carry provenance that names the table, and `copilot.plan` SHALL be honoured (spec 0209 R7, R8, R20, R21); the resolution step (`org-exact`, `org-added`, `exact`, `family`, `unpriced`) and the entry reached are recorded in the stored price, which is the offline way to observe them. An absent table file is the primary source alone, with the one line of 0315 R17 and no error; a malformed one is exit 1 naming the file (0315 R23). Network access is unchanged from spec 0209: `--refresh-pricelist` and `--refresh-fx` fetch, and `--cross-check`, the human-initiated comparison of spec 0209 R5, reads the third-party model list; every other option reads none, and with no pinned snapshot the command exits 1 naming `node crewrig usage price --refresh-pricelist` (0319 R9). A usage record with no model, or with no table entry and no primary entry, SHALL be reported unpriced, never as a price of zero.
15. **R15 (community to organization).** `node crewrig author promote <skill|agent|command> <name> [--dry-run]` SHALL move one component from `artifacts/community/` to `artifacts/org/` of the organization directory. It SHALL, in this order and writing nothing before the last step: (a) refuse, exit 1 naming the path, when the source does not exist, when the destination exists (no overwrite, no merge), when a path of the component is a symbolic link or resolves outside the organization directory (the link rule of 0315 R16), or when a component of the same name and type already exists in the destination tier; (b) run the checks of R12 on that component, and refuse when one reports an error, printing the findings; (c) with `--dry-run`, print the move and exit 0; (d) otherwise create `artifacts/org/<type>s/` when absent and move the component as a whole in one step, so that no second copy remains in the sandbox tier and the landing-zone collision of the format cannot arise. It SHALL NOT change the component's text or bump its version (a move is not a content change, R12 (c)), and it runs no git command that changes state (R26); it SHALL print the four next steps: run `node crewrig build`, run `node crewrig components` (spec 0331 R21), commit the move for review, and run `node crewrig setup --cli <cli>` again, with `<cli>` one of `claude`, `gemini`, `copilot` and `antigravity` (0315 R2), whose install record removes the sandbox placement and installs the organization one (0315 R25). The review that precedes a promotion is the organization's own pull request review; the command enforces the checks, not the review.

16. **R16 (archive content).** The manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the generated reference of R4 and every module the new commands load (the checks of R12, the evals runner and its schema and the promotion; the price modules are those that spec 0319 R12 ships), each file by file or as a whole tree the closure enters, and the archive-closure test of 0315 R10 SHALL run each subcommand of R1 from an archive built from the manifest alone and fail on any missing file. The archive SHALL ship no file beneath `artifacts/org/` or `artifacts/community/` (0315 R18). No amendment of spec 0310 is needed: R3 of that spec enumerates no file, the manifest is the list of contents, and the generation runs inside the compile step that 0310 R16 already orders, so no step of the release workflows changes.
17. **R17 (surfaces and documents).** The implementation pull requests SHALL, in the same diffs, update the rows of ADR-0022 *Public surfaces* in place with one dated change-log line each (the command `author` with its subcommands, options and the codes of R1, and, for `usage price`, only the `--org-dir` exception of R14, the rest of that row being spec 0319's, the organization paths `artifacts/org/` and `artifacts/community/` as the subject of the checks and the promotion, and `dist/evals/`), add to the README of the template one short table of the author commands, state in `docs/layers.md` how the tiers are read by them, and rebuild `docs/cli-matrix.md` from `docs/cli-matrix/rows/` only if a row source changes: the family is neutral to the four CLIs and the skill is a `library` skill compiled for each of them like the others, so no row is expected to change, and the pull request SHALL say so in its body after checking rows 3, 10 and 27.
18. **R18 (rows of the matrix and checks).** Each implementation pull request SHALL flip, in its own diff, the rows it covers, each with the requirement, the merged pull request and the check; every check SHALL build the archive from the manifest, extract it, run the command through the launcher against a fixture organization directory with a temporary `HOME`, never the checkout, on Linux and `windows-latest`. `authoring-format-reference` by R3 to R6 (0288 R38 (a), (d), (f), (h)), check `scripts/tests/crewrig-author-format.test.ts`; `authoring-skill` by R7 to R10, check `scripts/tests/crewrig-author-skill.test.ts`; `authoring-checks` by R11 to R13, check `scripts/tests/crewrig-author-check.test.ts`; `community-promotion` by R15, check `scripts/tests/crewrig-author-promote.test.ts`; `model-prices-org` by R14 together with 0315 R23, in the pull request that lands after spec 0319's implementation (R19), check `scripts/tests/crewrig-usage-price-org.test.ts`. Rows owned by other packages SHALL NOT be touched: `ext-*`, `feedback-*`, `org-hooks`, `ci-scaffold`.
19. **R19 (delivery in several pull requests; merge order of the specs).** The specs merge in the order 0318, 0319, 0320, each delta of 0315 after its parent. The implementation SHALL be delivered as pull requests of one ticket, in this order: (1) the format reference generator, its markers in the source, the divergence and self-containment checks and `author format`; (2) `author check` and `author evals`; (3) `author promote`; (4) the authoring skill, whose steps and triggers name `author check` and promotion and so follow the pull requests that serve them; (5) the amendment of `usage price` (R14), which follows the implementation of spec 0319. Each pull request SHALL carry its own manifest entries, tests and matrix rows; none SHALL leave a command in the dispatch list without its behaviour, and none SHALL ship a skill that names a subcommand not yet served.
20. **R20 (the reference says what `build` enforces).** For each rule of *Validation Rules* of `artifacts/FORMAT.md`, the generated reference SHALL state, by replacement text (R3) in that source and not by editing the rule for the checkout, whether `build` enforces it, with this content at the least. `build` refuses with exit 1: a `name` that is a `..` segment or holds a control character; a `metadata.tools` value outside the vocabulary of the format; two components that claim one landing zone (rule 6). `build` skips with one warning and exit 0 a component with no `name`. `build` does not read `type`, and reads `description` and the body without refusing an absent or empty one. The reference SHALL then say that rules 1 to 3 (`name`, `description`, `type`, a non-empty body) are rules of the format that an author follows, which the authoring skill applies and `author check` reports in part (R12 (b): for a skill, a malformed `name`, a `name` that differs from its directory, a missing or empty `description`; and (f): for a skill, an agent or a command, a `name` that `build` does not read); it SHALL say that no check reports an agent or a command with no `description` or `type` or with an empty body, until a later delta adds one (open question 1). The source text of those rules in `artifacts/FORMAT.md` SHALL NOT change for the checkout reading. The markers of R3 therefore carry a second kind of replacement text beside the CrewRig-repository citations they replace: statements about what `build` does; R3 is read with this clause.
21. **R21 (a component that `build` skips is not done).** The skill of R10 SHALL read the output of the `node crewrig build` it ends with, and a component that `build` rejects (exit 1) or skips with a warning (the warning that names the component's file) SHALL be reported with the build's own line and SHALL NOT be presented as done; the skill SHALL help correct it and run `build` again. A build that exits 0 with no line naming the component's file is the only success the skill reports. For a hook, the line by which `build` says that the hook cannot be wired on a CLI that lacks its event (spec 0324 R10) is neither a rejection nor a skip: the skill SHALL report the line as it is, name the CLIs on which the hook does not run, and MAY then present the hook as done.
22. **R22 (the per-field marking, and the form the check reads).** (a) *Which tables.* A field table is a Markdown table whose header row begins with the cell `Field` or `Key` followed by the cell `Type`. In `artifacts/FORMAT.md` there are four: the universal fields, the `claude:` section, the `metadata.model` axes and the `tuning` keys; every other table (the output locations, the tool classes, the resource subfolders, the version bumps) is not a field table, and the generator and the check ignore it. (b) *The marker.* Each field table of the source SHALL be preceded, a blank line allowed between, by one marker comment `<!-- org-format: fields prefix=<path> not-read=<key>,<key> -->`, invisible when rendered; `prefix` is the dotted path under which the table's keys sit (`claude`, `metadata.model`, `metadata.model.tuning`; absent for the top level), and `not-read` lists the keys that `build` does not read (`type` in the universal table); both are optional. The generator SHALL fail naming the table when a field table has no marker. (c) *The generated form.* For a marked table the generator SHALL write the header `Field`, `Type`, `Read by build`, then the table's other columns; each row's first cell becomes the full path in backticks (the prefix, a dot and the source key, or the key alone with no prefix), the `Type` cell is copied, and `Read by build` is `no` for a listed key and `yes` for every other. The source table, and so the checkout's reading, is unchanged. (d) *Fields with no source table.* The fields that the source documents only in prose or in a YAML example (the entries of `metadata.provenance`, `metadata.tools`, and any other field in the inventory that no table lists, such as the optional `license` of a skill) SHALL get their rows from an output-only table, written in the generated form of (c) directly, by replacement text (R3); a field of the inventory that has no row in the generated reference is a divergence. (e) *The inventory and the check.* The inventory of R6 SHALL be a module of `build` that exports, for each field `build` reads or validates, its path and type, and the modules that read or validate a source field SHALL take their field paths from it. The check SHALL read the generated reference only, parse every table whose header begins `Field` or `Key` then `Type`, fail naming the table and the row when such a table lacks the first three columns `Field`, `Type`, `Read by build` or holds a `Read by build` cell other than `yes` or `no`, and compare each row with the inventory, reporting: `yes` with no inventory entry, `no` with an inventory entry, a `Type` that differs from the inventory's, and an inventory entry with no row marked `yes`.
23. **R23 (how 0288 R38 (f) is read).** Spec 0288 R38 (f) requires that the fields and types the reference documents "match what `build` validates". This is a reading and not an amendment: R38 (f) is read with R6 as amended and R22, so that a field the reference marks `Read by build: no` and documents as such is a match, since the reference then says precisely what `build` does; every field marked `yes` SHALL match the inventory in name and type, as R38 (f) requires. R38 (a), that the reference covers what `build` validates, still holds, the reference covering it and the fields `build` does not read. No requirement of spec 0288 is edited by this requirement.
24. **R24 (a real evals run is refused, and says so).** `author evals` without `--mock` SHALL, after the checks below have passed and before the runner starts, exit 1 with one message, write nothing, start no child process and run no file of the organization directory. The message SHALL say that a real evals run is not offered from an organization repository in this version and that `--mock` checks the wiring offline; it SHALL promise nothing about where else evals run, name no option the command does not accept, no `task` target and no path that is not an organization-directory path (0288 R38 (d)). The order of the refusals is fixed so that an author sees the first real problem: (1) a usage error is exit 2; (2) a failed organization-directory check is exit 1; (3) an unknown skill, or a skill name that exists in both tiers (an ambiguous one), is exit 2, an extension of the usage errors of R1 on the model of R11, where an unknown component name is a usage error too: the argument names nothing the command can act on; (4) an `--out` that is not inside `dist/` is exit 1 (R13); (5) a skill with no evals file is exit 1 naming the expected path; (6) only then the refusal of a real run. Steps (1) to (5) apply with or without `--mock`, so that `author evals ghost --mock` is exit 2 as `author evals ghost` is. The content of an existing evals file is not read before the refusal: an invalid file is reported by a `--mock` run, which runs the checks of the runner.
25. **R25 (component locations, odd names and a skipped version check).** A **component location** is a path beneath `artifacts/<tier>/skills/`, `artifacts/<tier>/agents/` or `artifacts/<tier>/commands/` with `<tier>` one of `org` and `community`. A path of the base tree is **odd** when it starts with the double-quote character `"`, or holds a Unicode control character (category Cc: the C0 controls, which include the tab, the line feed and the carriage return, DEL and the C1 controls) or the replacement character U+FFFD, which is also what a byte that is not valid UTF-8 decodes to, because git cannot name such a path unambiguously to the commands that judge it. The version check of R12 (c) SHALL NOT compare an odd path outside every component location and SHALL give no notice for it: the rest of the tree is compared as usual, so an unbumped modified source is still an error. When an odd path lies beneath a component location, the check SHALL be skipped as a whole with one notice that names the reason. These rules apply to a run that selects at least one component: with no component to check the version check does not run, and gives no notice and no finding, `--strict` included. A skipped version check, whatever its reason (not a git work tree, no base, an unresolvable base, a git command that the check needs failing (listing the base tree, reading the attributes of the working files, or hashing them), or an odd path beneath a component location), SHALL with `--strict` also give one error finding of rule `versions-skipped` and the exit code 1, and SHALL in the default run give the notice only and leave the exit code unchanged; with `--json` the finding is in `findings`, the notice stays in `data.notices`, `ok` is false under `--strict`, and `data.base` is null whenever the check was skipped, including when a base had been resolved and the check was then skipped (an odd path beneath a component location, or a failing git command), as well as when no base was resolved. **Organization extensions (spec 0332 R8).** An **extension location** is a path beneath `extensions/org/<name>/`. An odd path beneath an extension location skips the version comparison of the organization extensions as a whole, with one notice that names the reason, and an error under `--strict` like any skipped check; it does not skip the component comparison. An odd path in neither location is not compared and gives no notice.
26. **R26 (what `author promote` may run, which names it takes, and the order of its refusals).** `author promote` SHALL run no git command that changes state (`add`, `mv`, `rm`, `commit`, `stash`, `checkout`, `reset`, `restore` or any other that writes the index, the work tree or the object store); the version check of R12 (c), which the checks of R15 (b) include, reads git through read-only plumbing only (`rev-parse`, `ls-tree`, `check-attr`, `hash-object`, `cat-file`), with `GIT_OPTIONAL_LOCKS=0`, so that `.git` is byte-identical before and after a run, whatever its outcome (R2). The `<name>` of a promotion SHALL be a single path segment made of ASCII letters, digits, `.`, `_` and `-`, starting with a letter or a digit, not ending with a dot, and not a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9` and `LPT1` to `LPT9`, in any letter case, with or without an extension), so that it cannot name a path outside the component directory; a `<name>` that breaks that rule is a usage error, exit 2, writing nothing, which extends the usage errors of R1 as R24 does for an unknown skill. A community component whose name falls outside that rule is therefore not promoted by this version, even when `author check` accepts it; the author renames it first (open question 1). The collision rule of R15 (a) is this: a promotion is refused when the directory of the same type in `artifacts/org/` holds an entry whose name, with a `.md` suffix removed for a command, equals `<name>` after Unicode normalization to NFC or to NFD and conversion to lower case, and, because a command and a skill claim one landing zone (rule 6 of the format), when the directory of the other of these two types in `artifacts/org/` or in `artifacts/community/` holds such an entry; this makes `Foo` and `foo` collide even on a case-sensitive file system. The refusals come in this order, each exit 1 naming the path and writing nothing unless said otherwise: (1) a usage error, exit 2 (R1 and the name rule); (2) the organization-directory check; (3) a source that does not exist; (4) a link or a junction on the source path or inside the component, or a realpath outside the organization directory, then any entry of the component that is neither a regular file nor a directory (a pipe, a device, a socket) and any regular file that has more than one name (a hard link; not applied on a platform that does not report link counts); (5) a destination that exists or sits behind a link; (6) a name collision as above; (7) an error among the findings of the checks of R15 (b); only then a dry run prints the move and exits 0, or the move happens.

## Scenarios

**Scenario:** The author reads the reference of the pinned version

```text
Given an organization directory pinned to version V and set up
When  the author runs `node crewrig author format`
Then  the reference of V is printed, it names no path of the CrewRig repository, `init` committed no copy of it, and the exit code is 0.
```

**Scenario:** The pin moves, the reference follows

```text
Given a directory pinned to V1 whose reference lists one field set, and a V2 whose format differs
When  a maintainer bumps the pin to V2 and runs `node crewrig setup --cli claude`, then `node crewrig author format`
Then  the reference printed is that of V2, with no step to refresh it by hand.
```

**Scenario:** The reference is missing for the pin

```text
Given a version root whose archive lacks the generated reference
When  the author runs `node crewrig author format`
Then  the exit code is 1 and the message says the reference is missing and names the pinned version.
```

**Scenario:** The reference diverges from the build

```text
Given a change to the validation of `build` that makes a new field required, and a reference that does not list it
When  the divergence check runs in CI
Then  it fails and names the field and the direction "validated but not documented".
```

**Scenario:** A colleague receives the skill, the author creates an agent

```text
Given a colleague who authored nothing, in a directory with no `artifacts/org/`
When  they run `node crewrig setup --cli claude` and ask the assistant for an agent
Then  `org-authoring` is installed at user scope, the skill creates `artifacts/org/agents/<name>/AGENT.md`, runs `author check` then `build`, and `build` accepts it.
```

**Scenario:** The build skips a component with no name

```text
Given an agent source under `artifacts/org/agents/` with no `name`
When  the skill ends with `node crewrig build`
Then  `build` exits 0 and prints the warning that names the file and says it skips the component; the skill reports that line, does not present the component as done, and helps add the `name`.
```

**Scenario:** The build rejects a name that leaves its folder

```text
Given a skill whose `name` is `..` or holds a control character
When  the skill ends with `node crewrig build`
Then  `build` exits 1 naming the file, the skill reports the build's message, does not present the component as done, and helps correct it.
```

**Scenario:** The author creates a hook that one CLI cannot run

```text
Given an organization directory with no `artifacts/org/hooks/`
When  the author asks the skill for a `pre-tool` hook, completes it from the *Hooks* section of the reference, and the skill runs `node crewrig build`
Then  the build exits 0 and prints one line that names the hook and GitHub Copilot CLI
And   the skill reports that line, says that the hook does not run on GitHub Copilot CLI, and presents the hook as done
And   it says that `author check` and `author promote` do not cover a hook
```

**Scenario:** The build rejects a hook

```text
Given a hook whose `hook.json` names a script that does not exist
When  the skill runs `node crewrig build`
Then  the build exits 1 and names the file
And   the skill reports the build's own line and does not present the hook as done
```

**Scenario:** The reference cannot be read

```text
Given a pin that names a version predating `author format`
When  the skill runs `node crewrig author format`
Then  the entry refuses the subcommand, the skill names the pinned version, says the reference cannot be read, and writes no component.
```

**Scenario:** A quality error blocks only the protected skill

```text
Given two skills with a body of the same defect, one of which ships `evals/evals.json`
When  the author runs `node crewrig author check`
Then  the protected one reports an error, the other a warning, and the code is 1; with the unprotected skill alone it is 0, and 1 under `--strict`.
```

**Scenario:** A modified component keeps its version

```text
Given a committed component whose `metadata.provenance.version` is 1.0.0 and an edit that leaves it
When  the author runs `node crewrig author check --base main`
Then  an error names the file, and after the bump to 1.0.1 the check passes.
```

**Scenario:** A component that `build` skips fails the check

```text
Given a skill, an agent and a command that have no front matter, or whose front matter holds no `name`
When  the author runs `node crewrig build`, then `node crewrig author check`, without `--strict`
Then  `build` exits 0 with one warning for each, and `author check` reports one `not-built` error for each, still prints the findings of the other components, and exits 1.
```

**Scenario:** The check runs without a git work tree

```text
Given an organization directory that is not a git work tree
When  the author runs `node crewrig author check`
Then  the versions check prints one notice that it was skipped and the code is not changed by it.
```

**Scenario:** Evals run offline with the mock executor

```text
Given a skill with a valid `evals/evals.json`
When  the author runs `node crewrig author evals <skill> --mock`
Then  the results are written beneath `dist/evals/<skill>/` and nothing else of the directory changes; with `--out ../x` the command exits 1 and writes nothing.
```

**Scenario:** Promotion moves, checks, and leaves one copy

```text
Given a skill under `artifacts/community/skills/s/` that passes the checks and no `artifacts/org/`
When  the author runs `node crewrig author promote skill s`
Then  `artifacts/org/skills/s/` holds it byte for byte, `artifacts/community/skills/s/` no longer exists, the next steps are printed, a later `author check` reports no version error, and after `build` and `setup` only the organization placement is installed.
```

**Scenario:** Promotion refuses

```text
Given a community skill with an error finding, or a destination that already exists, or a component that holds a symbolic link out of the directory
When  the author runs `node crewrig author promote skill s`
Then  the exit code is 1, the findings or the path are named, and no byte of the directory changed.
```

**Scenario:** The organization price takes effect

```text
Given a fixture price-list snapshot, `model-prices.org.json` with an entry for a model M that the snapshot also lists, and a usage record for M
When  the author runs `node crewrig usage price --period <YYYY-MM>` with no network option
Then  the stored price of the record is computed from the organization entry, its resolution step is `org-exact`, its provenance names the table, and no network access occurred.
```

**Scenario:** Prices with no organization file or a malformed one

```text
Given an organization directory with no `model-prices.org.json`, then one holding `[]`
When  the author runs `node crewrig usage price --period <YYYY-MM> --org-dir <dir>` each time
Then  the first run prices from the primary source with one line and exit 0, and the second exits 1 naming the file.
```

**Scenario:** A refused option of `usage price` is a usage error

```text
Given a fixture home with a pinned price-list snapshot
When  the author runs `node crewrig usage price --period <YYYY-MM> --org-dir a --org-dir b`, then `node crewrig usage price --bogus`, then `node crewrig usage price --period <YYYY-MM> --org-dir <a file>`
Then  the first two exit 2 and write nothing, and the third exits 1 naming the path, since it is a failure after parsing.
```

**Scenario:** The check reads the marking of each field

```text
Given the generated reference whose field table marks `type` as `Read by build: no` and `name` as `yes`, and an inventory that lists `name`
When  the divergence check runs
Then  it passes; and when a row marks `type` `yes`, or the inventory gains `type`, or a row's `Type` cell differs from the inventory's, it fails naming the field and which of the four cases it is.
```

**Scenario:** The reference says `build` does not read `type`

```text
Given the generated reference of a release
When  a reader looks up `type` and the *Validation Rules* 1 to 3
Then  the reference says that the format requires them, that `build` does not read `type`, does not refuse an absent `description` or an empty body, and skips a component with no `name` with a warning; and the checkout's `artifacts/FORMAT.md` still reads as before.
```

**Scenario:** A real run is refused

```text
Given an organization directory with a skill that ships a valid `evals/evals.json`
When  the author runs `node crewrig author evals <skill>` without `--mock`
Then  the command exits 1 with one message that says a real run is not offered here and that `--mock` checks the wiring, starts no child process, and the tree of the organization directory, `.git` included, is unchanged.
```

**Scenario:** The refusal comes after the other checks

```text
Given an organization directory with no skill named `ghost`, and a skill with no `evals/evals.json`
When  the author runs `node crewrig author evals ghost`, then `node crewrig author evals <that skill>`, both without `--mock`
Then  the first exits 2 naming the unknown skill, the second exits 1 naming the expected evals path, and neither prints the refusal of a real run; and `--out ../x` with a valid skill and no `--mock` exits 1 with the `--out` refusal, not the refusal of a real run.
```

**Scenario:** An odd name outside a component does not disable the gate

```text
Given a git organization directory whose base tree holds `docs/a<TAB>b` and an unbumped, modified `artifacts/org/skills/alpha/SKILL.md` that carried a provenance version at the base
When  the author runs `node crewrig author check --base <ref>`
Then  the output holds the error of the version check of R12 (c) for that source (the version is not bumped), no notice, and the exit code is 1.
```

**Scenario:** An odd name beneath a component skips the check, and `--strict` fails it

```text
Given the same directory, with the odd name at `artifacts/org/skills/alpha/refs/a<TAB>b.md`
When  the author runs `node crewrig author check --base <ref>`, then the same command with `--strict`
Then  the first prints one `versions: skipped (...)` notice and exits 0, and the second also prints an error of the rule `versions-skipped` and exits 1.
```

**Scenario:** A directory that is not a git work tree under `--strict`

```text
Given an organization directory that is not a git work tree and holds at least one component
When  the author runs `node crewrig author check --strict`
Then  the notice `versions: skipped (...)` and an error `[versions-skipped]` are printed, and the exit code is 1; without `--strict` the notice alone is printed and the code is 0.
```

**Scenario:** A promotion runs no state-changing git

```text
Given an organization directory that is a git work tree with a community skill that passes the checks, and a git shim on the PATH that records its calls
When  the author runs `node crewrig author promote skill <name>`
Then  every recorded git call is one of `rev-parse`, `ls-tree`, `check-attr`, `hash-object` and `cat-file`, `.git` is byte-identical after the run, and the skill is moved.
```

**Scenario:** A non-ASCII name is not promoted

```text
Given a community skill whose directory name holds a non-ASCII letter and that `author check` accepts
When  the author runs `node crewrig author promote skill <that name>`
Then  the command exits 2 as a usage error and writes nothing; the same skill under an ASCII name is promoted.
```

**Scenario:** A name that differs only by case collides

```text
Given an organization directory whose `artifacts/org/skills/` holds `Foo` and a community skill `foo` that passes the checks
When  the author runs `node crewrig author promote skill foo`
Then  the command exits 1 naming `artifacts/org/skills/Foo`, and nothing is written; the same holds for a command `foo.md` in `artifacts/org/commands/` against the skill `foo`.
```

**Scenario:** A component holding a pipe or a hard link is not promoted

```text
Given a community agent whose directory holds a named pipe, and a community skill holding a regular file with a second name
When  the author runs `node crewrig author promote` for each
Then  each exits 1 naming the entry and writes nothing, and no entry is opened.
```

**Scenario:** The printed next steps work

```text
Given a successful promotion
When  the author runs the third printed step with one of the four CLI names in place of `<cli>`
Then  `node crewrig setup --cli <cli>` is accepted by the setup command (it is not a usage error).
```

## Out of scope

- The family `usage`, its dispatch entry, its other subcommands, its exit codes and its environment policy, history import and every dead-instruction fix: spec 0319 (WP14, #2236). This spec amends only the effect of the organization price table on `usage price` (R14).
- Authoring references for `policies`, `mcp-servers` and `themes`: R8.
- `author check` and `author promote` for organization hooks: R10. The hook format, its validation and its wiring are spec 0324 (#2116).
- A CI scaffold, and the attestation gate that reads a pull request: `ci-scaffold` and the CI of the template, not this package.
- A skill or agent folder that holds no `SKILL.md` or `AGENT.md` under that exact name: neither `build` nor `author check` sees it as a component, and neither reports it.
- Enforcing the review before a promotion, a promotion from `org` back to `community`, and a promotion that copies: R15.
- Extensions (`ext-*`, #2156) and feedback routing (`feedback-*`, #2155).
- Running real evals from an organization repository (R24): they need a usage declaration, a ticket and a Unix host that an organization repository does not have; this version offers no way to run them, and a later delta of this spec may add one.

## Open questions

- **Resolved by the coordinator, the `usage` family.** Spec 0319 owns the family and its dispatch entry and keeps `usage price` with no claim on the organization table; this spec carries the exception of R14 and merges after it (R19). No question remains.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] the version rule for the tier `org`.** Fork mode governs `core`, `library` and `community`, not `org`, and governs every modified source. Proposal (R12 (c)): govern both tiers but only a component whose base already carries `metadata.provenance.version`, since an organization author is not required to write provenance. Alternative: the strict fork rule on both tiers, which would force a provenance block on every edited component.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] no key restriction on `metadata`.** Fork mode closes the keys of `metadata` on `core` and `library` only, and adopter tiers are not bound. Proposal (R12 (d)): keep them unbound and check only `metadata.model` and the SemVer of the provenance version. Alternative: close the keys for the tier `org` too.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] the home of the skill.** Proposal: the tier `library` (R7), which setup installs at user scope already. Alternative: a new core skill, refused because `core` skills compile into the CrewRig repository's own project tree and 0288 R34 keeps `core` closed.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] no amendment of 0310.** Proposal: none (R16), generation inside the existing compile step. If the review prefers an explicit amendment, an amendment of 0310 would add the generation to the ordered step list of its R16 and nothing else.
- **[RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] `author check` does not report an agent or a command with no `description`, no `type` or an empty body, and `build` accepts it.** Proposal: leave it out of this delta, which changes no behaviour and states the gap in the reference (R20); a later delta of 0320 adds a sixth check of the universal fields (`name`, `description`, `type`, a non-empty body, for the three types) if the owner wants the format enforced for an author, and nothing in this delta prevents it. Alternative: add that check now as R12 (f), which widens the package by one check.
- **[RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] Spec 0288 holds two scenarios ("The authored component is rejected by the build" and the agent scenario of R38 (b)) that read as if `build` refuses a missing required field.** Proposal: no amendment of 0288; its requirement R38 (b) says a component `build` rejects is reported, which holds, and 0320 R21 states the case of a skipped component. Its R38 (f) is settled separately, by R23, as a reading. Alternative: an amendment of 0288 that restates the scenario.
- **[RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed (option B)] real evals runs from an organization repository.** Proposal: refuse them (R24) in this version, as decided. Alternative, for a later delta if the owner asks: the command declares the usage through the version root's usage command run from the organization directory, accepts an optional `--ticket`, and states the Unix-only constraint.
- **[RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] names outside ASCII.** Proposal: refuse them in this version (R26 limits a promoted name to ASCII; the comparison of R26 defines how an existing entry collides with it). Alternative, for a later delta: accept non-ASCII names for a promotion, which would need the rules of the format for such names.
