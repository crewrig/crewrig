---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2237
version: 1.0.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

## Intent

An organization author who works in an organization config repository, with no clone of the framework, can do everything that an author in fork mode does around a component. They can read the format that the build accepts, ask their assistant to create a skill, an agent or a command and have it built, run the quality, description-length, version and metadata checks and the skill evals on their own components, promote a component from the sandbox tier to the validated tier of the organization after review, and see the organization's own model prices take effect in the price reports. Every colleague receives the authoring skill at setup, the format reference always matches the pinned framework version and is never a copy that can go stale in the repository, and nothing the author reads, runs or is told depends on a file that only the CrewRig repository holds.

## Requirements

Parent specs: `specs/0288-distribution-model.md` with its delta-03 (R32 to R36), delta-04 (R34 to R37) and delta-05 (R38), and `specs/0315-org-build-setup-update-commands.md` with its deltas (R16 to R23 of delta-04 in particular). Sibling specs: `specs/0319-launcher-runtime-command-families.md` (WP14, issue #2236), which owns the command family `usage` and its dispatch entry, and delta-12 of 0315 (R51 to R54) that carries it, next to spec 0318 (WP13, issue #2235) with delta-11 of 0315 (R48 to R50) and delta-03 of 0310, whose self-contained check R5 of that spec also scans the `library` tier that carries the authoring skill (R5 below). This spec adds to them and amends spec 0315 through its delta-13, which carries the amendments of 0315's own requirements (the command list, the write rule, the archive content, the surfaces). Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11. Like every parity package, it lands on `release/1822-distribution` only (0288 R16, R32). The complexity tier is `standard`: the package is delivered as several pull requests on this one ticket (R19).

Definitions. The **organization directory**, the **version root** and **framework data** are those of spec 0315. A **component** is a skill (`skills/<name>/SKILL.md`), an agent (`agents/<name>/AGENT.md`) or a command (`commands/<name>.md`) of the tier `org` or the tier `community` of the organization directory. The **format reference** is the organization-author version of `artifacts/FORMAT.md` (0288 R38).

1. **R1 (the `author` family).** The framework entry point SHALL serve one new command family, `author`, with the subcommands `format`, `check`, `evals` and `promote` (R4, R11, R13, R15). Each is run as `node crewrig author <subcommand>`, accepts `--org-dir <path>` at most once with the meaning of 0315 R2, applies the organization directory check of 0315 R4 first, and ends with exactly one of the codes `0` success, `1` any failure other than a usage error, `2` a usage error (an unknown subcommand, an unknown option, a missing option value, a repeated option, a missing positional argument: the arguments of each subcommand are a closed set, which spec 0319 R2 also refuses with `2`). No code from 10 to 14 SHALL come from these commands (0315 R3). Every message SHALL name no `task` target and no path that is neither a path of the organization directory nor a path of the pinned archive (0288 R38 (d)). This spec adds no subcommand to the family `usage` and creates no dispatch entry for it: that family, its closed subcommand table, its exit codes and its environment policy belong to spec 0319 (R14 below amends one subcommand of it).
2. **R2 (what the author commands write).** `author format`, `author check` and `usage price` SHALL write nothing in the organization directory. `author evals` SHALL write only beneath `dist/` of the organization directory, by default beneath `dist/evals/<skill>/` (R13). `author promote` SHALL write only the two paths of R15. `usage price` MAY write the user-level price store that fork mode writes (spec 0209), as spec 0319 R5 allows. No command SHALL modify `crewrig.pin.json` or `crewrig.config.toml`. The `author` commands SHALL read no CrewRig-specific environment variable other than the ones 0315 R12 allows; `usage price` reads the variables of the `usage` row of the table of spec 0319 R6 and no other.

3. **R3 (generated from one source).** The archive SHALL ship the format reference, generated from the same source as `artifacts/FORMAT.md`, so that the field rules have one source (0288 R38 (a), (g)). The source SHALL mark, in `artifacts/FORMAT.md` itself and in a form that does not change how it reads when rendered, the regions the reference omits and the replacement text the reference carries where a kept region cites a path that only the CrewRig repository holds; a region without a marker is kept as written. The generator SHALL omit at least the section *Provenance & Forks* with its subsections, every `artifacts/core/...` and `artifacts/community/...` path used as an example of where a source lives (the reference says `artifacts/org/...`), and the parts of *Parser Requirements* that concern the CrewRig extension builders. It SHALL fail, writing nothing, when a marker is unbalanced or unknown. Every citation that survives in a kept section (`docs/model-mapping-format.md`, `scripts/check-agent-profiles.ts`, `docs/cli-matrix.md` and the like) SHALL carry replacement text that states the rule inline or names the command that exposes it, so that the reference is self-contained.
4. **R4 (where it ships, how it is read).** The generated file SHALL be written under `dist/` of the framework tree, at the archive path `dist/reference/organization-format.md`, by the compile step that the release build job already runs (0310 delta-01 R16), so that no step is added to the release workflows and R17 of that delta holds; the manifest SHALL list it. It is versioned with the pin: the archive of version V holds the reference of V. `init` SHALL NOT copy it (0288 R38 (a)). `node crewrig author format` SHALL print it on standard output and exit 0; `--path` SHALL print the absolute path of the file in the version root instead; `--section <slug>` SHALL print the one section whose heading slug it is, and exit 1 naming the slugs when none matches. When the file is absent from the version root the command SHALL exit 1 with one message that says the reference is missing and names the `version` member of the pin of the organization directory. The build of an archive SHALL fail when the generated reference holds a path that R5 forbids.
5. **R5 (self-containment, one rule over three classes of path).** Every path named in the format reference, in `SKILL.md` of the authoring skill and in each of its references and scripts SHALL be in one of three classes, and an automated check SHALL fail on any other. Allowed: a path of the organization directory (`artifacts/org/...`, `crewrig.pin.json`, `crewrig.config.toml`, `config/...`, `model-mappings/...`, `model-prices.org.json`, `dist/`). Allowed: a path internal to the archive, only when it exists in the archive built from the manifest, and, in the skill only, a path relative to the skill's own root (`scripts/`, `references/`, `assets/` of the skill itself). Forbidden anywhere in the text, in a kept section or elsewhere: `docs/`, `specs/`, `AGENTS.md`, ADR files, `artifacts/core/...`, `artifacts/community/...` (spec 0288 delta-05 R38 (d) lists it; the texts call that tier the sandbox tier of the organization and name the command that promotes from it, never its path), a `scripts/...` path of the CrewRig repository, and the paths of the CrewRig repository in general. The check SHALL run on the generated reference and on the compiled skill for each of the four CLIs. The skill is a source of `artifacts/library`, which the check of spec 0318 R5 (`findSelfContainedViolations`) already scans under the rule of its R3: the two rules agree on the skill (an organization path is allowed, `artifacts/community/` and every other path of the CrewRig repository is a finding, a `scripts/` or `references/` path inside the skill is allowed), and the skill's scaffold script SHALL import nothing outside the skill root; the check of this requirement adds the generated reference, which lies beneath `dist/reference/` outside that shipped set.
6. **R6 (reference and build do not diverge).** An automated check SHALL fail CI when the fields and field types that the reference documents differ from what `build` validates for the tiers `org` and `community`, in either direction, naming the field and the direction (documented but not validated, validated but not documented). The check SHALL read the documented fields from the field tables of the generated reference and the validated fields from an inventory that the validation of `build` exports and itself reads, not from a second list written for the check. It SHALL run on the source tree and on the generated file of the built archive (0288 R38 (f)).

7. **R7 (one skill, in the `library` tier).** The archive SHALL ship exactly one authoring skill, `org-authoring`, as a source of the tier `library` (`artifacts/library/skills/org-authoring/`), so that the `library` tier that `setup` already installs at user scope for each of the four CLIs carries it, for every colleague of the organization directory, with no new setup step (0288 R38 (c)). It SHALL NOT be a role or a lifecycle skill of 0288 R34 and the assertion by name of 0315 delta-04 R27 SHALL still hold. Its description SHALL be at most 1024 characters and its triggers SHALL name the creation of a skill, an agent or a command for the organization, and the promotion of a component.
8. **R8 (which types: `command` is one).** Spec 0315 delta-04 R19 already makes `commands` an authored type of both tiers, which `build` compiles into `dist/<tier>/` for the four CLIs; this spec confirms that `command` is a type of the organization tier. The skill SHALL therefore carry exactly three per-type references, `references/skill.md`, `references/agent.md` and `references/command.md`, one for each type that `build` compiles. The authored types that `setup` copies or registers without compiling (`policies`, `mcp-servers`, `themes`) and the reserved `hooks` get no reference in this version; a later package that gives one a format adds a reference to this skill and no second skill (0288 R38 (b)).
9. **R9 (references point into the format reference).** A per-type reference SHALL be a short procedure (the questions to ask, the naming rule, the scaffold call, the checks to run) that names the sections of the format reference to read, by `node crewrig author format --section <slug>`; it SHALL NOT reproduce a field table, a field list or a row of the reference (0288 R38 (g)), and an automated check SHALL fail when a line of a field table of the format reference appears in the skill.
10. **R10 (behaviour of the skill).** The skill SHALL: (a) begin by running `node crewrig author format`, and when that fails, or the entry refuses the subcommand as unknown, say that the reference of the pinned version cannot be read, name the `version` of `crewrig.pin.json`, and stop, writing no component from memory (0288 R38 (e)); (b) scaffold the component under `artifacts/org/skills/`, `artifacts/org/agents/` or `artifacts/org/commands/`, creating the directories it needs, so that an absent `artifacts/org/` is not an error; the scaffold script SHALL write the universal fields and a body placeholder only, every other field being added by the author from the reference; (c) run `node crewrig author check <name>` and correct what it reports; (d) end with `node crewrig build` and report its result: a component that `build` rejects SHALL be reported with the build's own message and SHALL NOT be presented as done (0288 R38 (b)). It SHALL refuse to overwrite an existing component of that name.

11. **R11 (`author check`).** `node crewrig author check [<name>...] [--strict] [--json] [--base <ref>]` SHALL run the five checks of R12 on the components of the tiers `org` and `community` of the organization directory (or on the named components, a name matching a component of either tier, an unknown name being a usage error), and SHALL print one line per finding, `ERROR|WARN <file>[:<line>] [<rule>] <message>`, then a summary line; with `--json` it SHALL print one object `{ok, data, findings}` on standard output and the text on standard error. It SHALL exit 1 when at least one finding is an error and 0 otherwise; `--strict` turns every warning into an error. An organization with no component SHALL exit 0 and say so. The command SHALL NOT require `build` to have run, nor any file of the CrewRig repository, and SHALL read framework data from the version root only.
12. **R12 (the five checks, mode B form).** (a) *Description length*: a `description` of more than 1024 characters in a component source, or in a compiled output beneath `dist/` when present, is an error. (b) *Quality*: the skill-authoring lint of fork mode on each skill, with its severity rule unchanged (a skill that ships `evals/evals.json` is protected and its findings are errors, any other skill warns, the description cap and an invalid evals file are always errors, a missing evals file always warns); a cited shared reference resolves against the version root. (c) *Versions*: for a component source whose version in the base carries `metadata.provenance.version`, a modification that does not change that line is an error; the base is `--base <ref>`, else the upstream of the current branch; an added, deleted or renamed source is ignored (so a promotion by move needs no bump); a directory that is not a git work tree, or with no base, skips the check with one notice and does not change the code. (d) *Metadata*: the `metadata.model` of an agent SHALL be a capability profile that the framework mapping of the version root accepts, with the rules of the fork-mode profile checker, and a `metadata.provenance.version` SHALL be a SemVer `MAJOR.MINOR.PATCH`. (e) *Mapping files*: each `model-mappings/<target>.org.yml` of the organization directory is checked by the checker that the preflight already runs (0315 delta-05 R29), reported through the same finding format. No finding names a `task` target.
13. **R13 (`author evals`).** `node crewrig author evals <skill> [--mock] [--out <dir>]` SHALL run the evals of `artifacts/<tier>/skills/<skill>/evals/evals.json` with the runner of fork mode, `<skill>` naming a skill of either tier; the output directory is `dist/evals/<skill>/` unless `--out` names a path inside `dist/`, and the command SHALL refuse any other `--out`. Without `--mock` it needs Claude Code installed and logged in and, when it is not, exits 1 with one message naming the missing precondition; `--mock` needs neither and exits with the outcome of the mock executor, so that CI can exercise the wiring offline. A skill with no evals file SHALL exit 1 naming the expected path. The attestation gate of fork mode, which reads a pull request, is a CI gate and is not part of this command.

14. **R14 (`usage price`: the organization table takes effect, an exception to spec 0319).** Spec 0319 owns `usage price`: its dispatch, its forwarded options, its environment policy (0319 R6) and its output rule. This requirement amends it in one respect and is the exception for one subcommand and one named file of the organization directory that 0319 R2 and R3 allow a later spec to name, and name for `usage price` and `model-prices.org.json`, and that delta-12 R51 of spec 0315 admits ("take `--org-dir` only where a spec names an exception"): for `usage price` alone, this spec carries that exception and no delta of 0319 is opened. `usage price` SHALL accept `--org-dir <path>` at most once. The organization directory is the `--org-dir` value, else the working directory; the command SHALL NOT apply the check of 0315 R4 and SHALL NOT read `crewrig.config.toml`, `crewrig.pin.json` or any file of that directory other than `model-prices.org.json`, so that the exception covers that one named file only; an `--org-dir` that names no directory is exit 1 naming it. It SHALL read the organization price table through the resolver of 0315 delta-04 R23 and validate it as R23 defines, from `model-prices.org.json` of that directory, never from the version root or a checkout path, with no second path rule. Exit codes follow spec 0319 R2 and R4, which refuse an option the subcommand does not accept, an option with a missing value and a repeated option with exit code `2` and keep that code for `usage price` when a later spec gives it more options: so an unknown option, a missing option value and a repeated option, `--org-dir` included, SHALL exit `2`; every failure after parsing (a malformed table, an `--org-dir` that is no directory, no pinned snapshot) SHALL exit `1`. An entry of the table that shares an identifier with the pinned primary source SHALL be the one a price is computed from, a price so computed SHALL carry provenance that names the table, and `copilot.plan` SHALL be honoured (spec 0209 R7, R8, R20, R21); the resolution step (`org-exact`, `org-added`, `exact`, `family`, `unpriced`) and the entry reached are recorded in the stored price, which is the offline way to observe them. An absent table file is the primary source alone, with the one line of 0315 delta-04 R17 and no error; a malformed one is exit 1 naming the file (0315 delta-04 R23). Network access is unchanged from spec 0209: `--refresh-pricelist` and `--refresh-fx` fetch, and `--cross-check`, the human-initiated comparison of spec 0209 R5, reads the third-party model list; every other option reads none, and with no pinned snapshot the command exits 1 naming `node crewrig usage price --refresh-pricelist` (0319 R9). A usage record with no model, or with no table entry and no primary entry, SHALL be reported unpriced, never as a price of zero.
15. **R15 (community to organization).** `node crewrig author promote <skill|agent|command> <name> [--dry-run]` SHALL move one component from `artifacts/community/` to `artifacts/org/` of the organization directory. It SHALL, in this order and writing nothing before the last step: (a) refuse, exit 1 naming the path, when the source does not exist, when the destination exists (no overwrite, no merge), when a path of the component is a symbolic link or resolves outside the organization directory (the link rule of 0315 delta-04 R16), or when a component of the same name and type already exists in the destination tier; (b) run the checks of R12 on that component, and refuse when one reports an error, printing the findings; (c) with `--dry-run`, print the move and exit 0; (d) otherwise create `artifacts/org/<type>s/` when absent and move the component as a whole in one step, so that no second copy remains in the sandbox tier and the landing-zone collision of the format cannot arise. It SHALL NOT run `git`, change the component's text, or bump its version (a move is not a content change, R12 (c)); it SHALL print the three next steps: run `node crewrig build`, commit the move for review, and run `node crewrig setup` again, whose install record removes the sandbox placement and installs the organization one (0315 delta-04 R25). The review that precedes a promotion is the organization's own pull request review; the command enforces the checks, not the review.

16. **R16 (archive content).** The manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the generated reference of R4 and every module the new commands load (the checks of R12, the evals runner and its schema and the promotion; the price modules are those that spec 0319 R12 ships), each file by file or as a whole tree the closure enters, and the archive-closure test of 0315 R10 SHALL run each subcommand of R1 from an archive built from the manifest alone and fail on any missing file. The archive SHALL ship no file beneath `artifacts/org/` or `artifacts/community/` (0315 delta-04 R18). No delta of spec 0310 is needed: R3 of that spec enumerates no file, the manifest is the list of contents, and the generation runs inside the compile step that 0310 delta-01 R16 already orders, so no step of the release workflows changes.
17. **R17 (surfaces and documents).** The implementation pull requests SHALL, in the same diffs, update the rows of ADR-0022 *Public surfaces* in place with one dated change-log line each (the command `author` with its subcommands, options and the codes of R1, and, for `usage price`, only the `--org-dir` exception of R14, the rest of that row being spec 0319's, the organization paths `artifacts/org/` and `artifacts/community/` as the subject of the checks and the promotion, and `dist/evals/`), add to the README of the template one short table of the author commands, state in `docs/layers.md` how the tiers are read by them, and rebuild `docs/cli-matrix.md` from `docs/cli-matrix/rows/` only if a row source changes: the family is neutral to the four CLIs and the skill is a `library` skill compiled for each of them like the others, so no row is expected to change, and the pull request SHALL say so in its body after checking rows 3, 10 and 27.
18. **R18 (rows of the matrix and checks).** Each implementation pull request SHALL flip, in its own diff, the rows it covers, each with the requirement, the merged pull request and the check; every check SHALL build the archive from the manifest, extract it, run the command through the launcher against a fixture organization directory with a temporary `HOME`, never the checkout, on Linux and `windows-latest`. `authoring-format-reference` by R3 to R6 (0288 R38 (a), (d), (f), (h)), check `scripts/tests/crewrig-author-format.test.ts`; `authoring-skill` by R7 to R10, check `scripts/tests/crewrig-author-skill.test.ts`; `authoring-checks` by R11 to R13, check `scripts/tests/crewrig-author-check.test.ts`; `community-promotion` by R15, check `scripts/tests/crewrig-author-promote.test.ts`; `model-prices-org` by R14 together with 0315 delta-04 R23, in the pull request that lands after spec 0319's implementation (R19), check `scripts/tests/crewrig-usage-price-org.test.ts`. Rows owned by other packages SHALL NOT be touched: `ext-*`, `feedback-*`, `org-hooks`, `ci-scaffold`.
19. **R19 (delivery in several pull requests; merge order of the specs).** The specs merge in the order 0318, 0319, 0320, each delta of 0315 after its parent. The implementation SHALL be delivered as pull requests of one ticket, in this order: (1) the format reference generator, its markers in the source, the divergence and self-containment checks and `author format`; (2) `author check` and `author evals`; (3) `author promote`; (4) the authoring skill, whose steps and triggers name `author check` and promotion and so follow the pull requests that serve them; (5) the amendment of `usage price` (R14), which follows the implementation of spec 0319. Each pull request SHALL carry its own manifest entries, tests and matrix rows; none SHALL leave a command in the dispatch list without its behaviour, and none SHALL ship a skill that names a subcommand not yet served.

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

**Scenario:** The build rejects what the skill wrote

```text
Given an agent whose required universal field was removed by the author
When  the skill ends with `node crewrig build`
Then  it reports the build's own message, does not present the component as done, and helps correct it.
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

## Out of scope

- The family `usage`, its dispatch entry, its other subcommands, its exit codes and its environment policy, history import and every dead-instruction fix: spec 0319 (WP14, #2236). This spec amends only the effect of the organization price table on `usage price` (R14).
- Authoring references for `policies`, `mcp-servers`, `themes` and `hooks`: R8; organization hooks are WP11 (#2116).
- A CI scaffold, and the attestation gate that reads a pull request: `ci-scaffold` and the CI of the template, not this package.
- Enforcing the review before a promotion, a promotion from `org` back to `community`, and a promotion that copies: R15.
- Extensions (`ext-*`, #2156) and feedback routing (`feedback-*`, #2155).
- Running real evals in CI: they need a logged-in Claude Code, so CI exercises `--mock` only.

## Open questions

- **Resolved by the coordinator, the `usage` family.** Spec 0319 owns the family and its dispatch entry and keeps `usage price` with no claim on the organization table; this spec carries the exception of R14 and merges after it (R19). No question remains.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] the version rule for the tier `org`.** Fork mode governs `core`, `library` and `community`, not `org`, and governs every modified source. Proposal (R12 (c)): govern both tiers but only a component whose base already carries `metadata.provenance.version`, since an organization author is not required to write provenance. Alternative: the strict fork rule on both tiers, which would force a provenance block on every edited component.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] no key restriction on `metadata`.** Fork mode closes the keys of `metadata` on `core` and `library` only, and adopter tiers are not bound. Proposal (R12 (d)): keep them unbound and check only `metadata.model` and the SemVer of the provenance version. Alternative: close the keys for the tier `org` too.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] the home of the skill.** Proposal: the tier `library` (R7), which setup installs at user scope already. Alternative: a new core skill, refused because `core` skills compile into the CrewRig repository's own project tree and 0288 delta-04 R34 keeps `core` closed.
- **[RESOLVED 2026-12-11 owner gate: approved as proposed] no delta of 0310.** Proposal: none (R16), generation inside the existing compile step. If the review prefers an explicit amendment, a delta-03 of 0310 would add the generation to the ordered step list of R16 of its delta-01 and nothing else.
