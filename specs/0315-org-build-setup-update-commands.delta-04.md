---
id: "0315"
slug: org-build-setup-update-commands
status: implemented
complexity: standard
interaction-mode: FULL
related-issue: 2234
version: 1.4.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Makes every organization overlay and tier that fork mode honors readable, compilable and installable from the organization directory, the work package P-overlays (WP12, issue #2234) of the parity work under spec 0288 delta-03 R32 to R35. Pointers read at `origin/release/1822-distribution` on 2026-12-10.

Evidence, one cause with several visible effects (a two-root run reads a closed list from the organization directory and everything else from the version root, where organization overlays never exist):

- `setup` reads only `ORGANIZATION_OWNED` from the organization directory (`scripts/lib/setup/org-roots.ts:13-21`, `sourceRoot` at `:73-76`); every other source path resolves under the version root, so `AGENTS.org.md` is silently skipped (`scripts/lib/setup/steps-rules.ts:198-199`, descriptors `cli-gemini.ts`, `cli-copilot.ts`, `cli-antigravity.ts`; Claude has no `66` rule file in its descriptor and relies on a native `@AGENTS.org.md` import that exists only in a checkout), `mcp-servers.org.json` is read at `ctx.repoDir` (`steps-mcp-common.ts:149-156`, `org-mcp-fold.ts:24-27`) and the fold degrades to an empty result on any read or parse failure, and `model-mappings/<target>.org.yml` is read from the framework root of the build (`scripts/lib/build-components/main.ts:150-151`, `scripts/lib/model-resolve/merge-mapping.ts:95-99`), so a two-root run never sees it.
- Only the tier `org` is offered and compiled (`org-roots.ts:87-93`, `scripts/lib/crewrig-cli/compile.ts:15`, `:70`), and `setup` installs only skills and agents of a tier (`scripts/lib/setup/tier-install.ts`); the authored `commands`, `policies`, `mcp-servers` and `themes` of a tier, which fork mode installs through `scripts/lib/install/workspace.ts` and the per-CLI component scripts (`docs/cli-matrix.md`, row 10), are never installed from an organization directory.
- `model-prices.org.json` (spec 0209) has no reader in a two-root run.

Rows of `docs/distribution-parity-matrix.md` owned by this delta: `agents-org`, `community-tier`, `authored-types`, `mcp-org`, `model-mappings-org`, `component-install-unlink` and, jointly with WP15 (#2237), `model-prices-org`. The mapping from each row to its requirement is in R28.

Cumulative effect: R5, R6, R7, R10, R13 and R14 are amended in place below; R16 to R28 are added; the scenarios below are added. R1 to R4, R8, R9, R11, R12 and every requirement and scenario of delta-01 to delta-03 are unchanged. The archive content of R10 changes in two ways only: it gains the `artifacts/library/` sources (R22, R27), and a module this delta adds under `scripts/lib/` that a command loads is shipped (R27). The excluded role and lifecycle skills and agents of spec 0288 delta-04 R34 stay excluded.

Open questions: none. The two questions of the first draft were confirmed as written at the user gate on 2026-12-10 (R25: removal is in scope; R22: the organization mapping applies to the `library` tier as well). Review s1 of spec-PR #2249 changed only their mechanisms: R25 now rests on an install record that `setup` writes under the user's `~/.crewrig/`, since the marker of spec 0316 is not carried by organization placements, and R22 now rests on `artifacts/library/` sources that the archive ships, since the archive held only the compiled `dist/library`.

## ADDED

**R16 (one rule for every organization overlay, 0288 R35 a).** The organization-root resolution of `scripts/lib/setup/org-roots.ts` SHALL own every organization overlay through one declarative table of path classes, and `sourceRoot`, `overlayTiersOf`, the compile of R5 and the validation of R17 SHALL all derive from that table and from nothing else: no overlay SHALL be read from the organization directory by code that names that overlay's file. In a two-root run a source path SHALL resolve to the organization directory when it belongs to one of these classes, and to the version root otherwise: (i) the entries that `ORGANIZATION_OWNED` lists today (`config/ORGANIZATION.md`, `config/TOOLS.md`, `config/SOUL.md`, `config/PROFILE.md`, `config/teams`, `config/expertise`, `config/level`), which become rows of the table; (ii) a path whose last segment has the form `<name>.org.<extension>`, at the root or inside `model-mappings/` (so `AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json` and `model-mappings/<target>.org.yml`); (iii) every path under `artifacts/community/` and `artifacts/org/`; (iv) every path under `extensions/org/`. The counterpart of an organization overlay that the framework owns (`model-mappings/<target>.yml`) SHALL keep resolving to the version root, and the version root's own file of class (ii) or (iii) (the empty `*.org.*` files that the archive carries) SHALL NOT be read in a two-root run, so that an organization with no overlay gets the framework's behavior and never the framework's placeholder. A source path of class (ii) to (iv) SHALL be refused, with the code 1 and a message naming the file, when it is, or passes through, a symbolic link that resolves outside the organization directory; a path that does not exist is the absent case of R17. In a checkout run every path SHALL keep resolving to the repository root. The table SHALL be exported in a form a test can extend, and a test SHALL add a path class that has no code of its own (for instance `extensions/org/` replaced by a new `policies.org.yml`) and show that `sourceRoot` resolves it to the organization directory with no other change; a second test SHALL list every path of class (ii) that the framework reads (found by a search of the setup and build modules for the `.org.` form) and show that each one is matched by the table.

**R17 (absent and malformed overlays: no silent skip, no error for absence).** Before `setup` or `build` writes anything, a preflight SHALL read every overlay of R16 that the run uses and give each exactly one of three results. Present and valid: it is used (R18 to R23). Absent (the file, or the directory, does not exist, or holds nothing but `.gitkeep`, or the file is empty or only whitespace): the run SHALL continue with the framework's behavior for that overlay and SHALL print on standard output one line that names each absent overlay file and says that nothing was deployed for it, the exit code SHALL be unaffected, and the line SHALL be printed on every run, so that an organization author who mistyped a name sees it. Present and malformed (R20 to R23 define malformed for each file): the command SHALL end with code 1 naming the file and the reason, before any file of the user's home or of a CLI configuration is written (the `dist/` of the previous successful `build` stays unchanged, as R5 says). The fork-mode rule that a malformed `mcp-servers.org.json` degrades to a warning and an empty result (`org-mcp-fold.ts`) SHALL NOT apply in a two-root run; a checkout run is unchanged. The preflight SHALL be one function shared by `build` and `setup`, so that what `build` reports as valid is what `setup` installs. In `build` the preflight SHALL run before every write, the `.gitignore` of R7 included: a malformed overlay ends `build` with code 1 and leaves the `.gitignore` as it was (R7 is amended below).

**R18 (the community tier, from the organization directory only).** `build` and `setup` SHALL compile the tiers `org` and `community` from the organization directory, in one compile that the two commands share (R5): the components of `artifacts/community/skills/`, `artifacts/community/agents/` and the authored types of R19, next to those of `artifacts/org/`. `overlayTiersOf` SHALL offer both tiers in a two-root run (today only `org`), and `setup` SHALL install each tier it built for the selected CLI. The tier `community` here means exactly the `artifacts/community/` directory of the organization directory (0314 R15); the `artifacts/community/` of the version root SHALL NOT be read, and the archive SHALL NOT ship any file under `artifacts/community/` or `artifacts/org/`, so that nothing CrewRig-owned is reintroduced: the role and lifecycle skills and agents that spec 0288 delta-04 R34 excludes are not in that directory in the archive and are installed by no tier. The tiers `core` and `library` stay those the archive ships. The directory `artifacts/community/hooks/` stays reserved and unread (R5, R6, WP11 #2116): the notice of R5 and R6 is unchanged and `hooks` is not one of the types of R19. A tier directory that is absent or holds only `.gitkeep` SHALL follow R17 (the absent case), and the message of R5 that the organization defines no component SHALL be said when neither tier holds a component of any type. A component of either tier that fails validation SHALL end the command with code 1 naming the source file, as R5 says.

**R19 (the authored types of a tier).** For each of the tiers `org` and `community`, `setup` SHALL install the authored types `commands`, `policies`, `mcp-servers` and `themes` that the organization directory holds under `artifacts/<tier>/<type>/`, next to the skills and agents of R18, to the destination that fork mode gives each pair of type and CLI (`docs/cli-matrix.md`, row 12, component management, with row 10 for the setup entries: Claude Code `policies` to its rules home and `mcp-servers` through its MCP registration; Gemini CLI all four types in its home and settings; Copilot CLI `commands` to its skills home and `mcp-servers` to its MCP configuration; Antigravity `policies` and `mcp-servers` to its rules and settings), and `build` SHALL compile `commands` into `dist/<tier>/` for the four CLIs as it compiles skills. A pair of type and CLI that fork mode has no destination for SHALL follow R26. The source of each type is the organization directory of R16 (iii); the install SHALL write nothing in the organization directory (R12). The directory `artifacts/community/mcp-servers/` holds the implementation code of a server the organization develops, as `docs/layers.md` says, and is installed by the same flow as in fork mode; the declaration channel of third-party servers is the file of R21, a different path.

**R20 (`AGENTS.org.md` reaches every CLI).** When the organization directory holds `AGENTS.org.md`, `setup` SHALL deploy it for the selected CLI so that the CLI loads it in every session, whatever repository the user works in: Gemini CLI as `66_ORG_RULES.md` and Copilot CLI as `66-org-rules.instructions.md` and Antigravity as `66_ORG_RULES.md` (the existing descriptors), and Claude Code as a rule file of the rules home that `setup` already writes for it, at the priority 66 after the organization tools. The mechanism that fork mode uses for Claude Code, a native `@AGENTS.org.md` import from a file of the repository, does not exist for a user who is not working inside the organization directory, so the Claude Code descriptor gains the rule file; the deployed copy is taken at `setup` time, as the other three are, and a change of the file reaches the user at the next `update` (R9). The file is Markdown and any text is valid: it is malformed only when it cannot be read as a regular file, which is the code 1 of R17. The descriptors SHALL read the file through R16 and SHALL NOT name an `optional` skip: the absent case is R17.

**R21 (`mcp-servers.org.json` is folded for every CLI).** When the organization directory holds `mcp-servers.org.json`, `setup` SHALL translate and fold it into the native MCP configuration of the selected CLI with the precedence of spec 0091 R10 and R11 (a framework-reserved name keeps its framework-managed configuration and the organization declaration is never applied silently in its place; an organization server wins over an operator-added entry of the same non-reserved name, and the warning naming the server that R11 requires SHALL be kept, not dropped): Claude Code through its MCP registration, Gemini CLI and Antigravity in their settings file, Copilot CLI in its MCP configuration. A file that is not valid JSON, whose root is not an object, whose `mcpServers` is present and not an object, or one of whose servers the translator of `scripts/lib/org-mcp.ts` refuses, SHALL be malformed under R17, naming the file and the server. A valid file with no `mcpServers` member, or an empty one, is valid and folds nothing, with no warning; a sibling `_example` or `_note` key stays inert (spec 0091). A server that the file declares under a reserved name SHALL be reported as the translator reports it today (spec 0091 R10), not silently dropped.

**R22 (`model-mappings/<target>.org.yml` is merged for every CLI).** When the organization directory holds `model-mappings/<target>.org.yml` for `<target>` one of `claude`, `gemini`, `copilot` and `antigravity`, the compile of R18 SHALL merge it over the framework's `model-mappings/<target>.yml` of the version root with the merge of spec 0199 (R8, R9, R15 to R17, R20 to R28 of that spec, unchanged), so that every component that `build` and `setup` compile from the organization directory carries the model that the merged mapping resolves for that CLI. The same mapping SHALL decide the model of every component that `setup` installs for that CLI, the precompiled tier `library` of the archive included: when at least one file of this class declares something (spec 0199 R9), `setup` SHALL compile that tier from the `artifacts/library/` sources that the archive ships (R27) into its temporary directory with the merged mapping, instead of installing the precompiled `dist/library`; when none does, the archive's `dist/library` is installed as today, and no recompile happens. A file that is not valid YAML, or whose structure spec 0199 refuses, SHALL be malformed under R17 naming the file. A file `model-mappings/<name>.org.yml` whose `<name>` is none of the four targets SHALL end with code 1 naming the file and the four names, since a typo would otherwise be an overlay that never applies. An absent file is the framework mapping alone (spec 0199 R8), with the line of R17.

**R23 (`model-prices.org.json` is resolved and validated).** This delta SHALL make `model-prices.org.json` of the organization directory the single source that the price-list reader of `scripts/lib/usage-price/` (spec 0209) takes its organization overrides from in a two-root run, through R16 and not through the path of a checkout, and SHALL validate it in the preflight of R17: it is malformed when it is not valid JSON, when its root is not an object, or when `entries` or `copilot` is present and not an object, and the code 1 names the file. An absent file is the primary source alone (spec 0209), with the line of R17. This delta adds no command, no pricing computation and no change to the format of the file: the command that computes prices from it belongs to WP15 (#2237, spec 0288 R32), which SHALL read the file through the resolver of this requirement and the validation of R17 and SHALL NOT add a second path rule.

**R24 (`extensions/org/`: the boundary with WP10).** This delta SHALL make `extensions/org/` resolvable through the class (iv) of R16, so that the work package of the extensions (WP10, #2156) reads organization extensions from the organization directory with no rule of its own. This delta SHALL NOT read the contents of `extensions/org/`, build, validate or install an extension, define the extension format, or add a command, and `build` and `setup` SHALL print no notice and take no action because that directory exists or does not exist. The rows `ext-org`, `ext-core`, `ext-library` and `ext-authoring` stay owned by WP10, and the install flow of an organization extension is that package's requirement.

**R25 (per-component install and removal: the row `component-install-unlink`).** The per-component install of fork mode (`install-component TYPE NAME`) SHALL be served in a two-root run by `setup`, which is idempotent (R6): a component added to either tier, or edited in place, SHALL be installed or replaced at the next `setup` run for the selected CLI, and a component that is unchanged SHALL leave its installed copy byte-identical; no command naming one component is added (0288 R35 b: the launcher is the only public surface and `task` targets are not forwarded). The per-component removal of fork mode (`unlink-component`) SHALL be served by the same run through an install record: for each CLI, `setup` SHALL write a record under the user's `~/.crewrig/` (never in the organization directory and never in the CLI's home) that lists every placement of the tiers `org` and `community` that it made for that CLI, namely the files and directories it placed (skills, agents, commands, policy files, the organization-rules file of R20) and the entries it wrote into settings or MCP files (the servers of R19 and R21, the themes of R19). On a later run, `setup` SHALL remove each recorded placement whose source the organization directory no longer holds, print one line per removal, and update the record to what it now holds. Only a recorded placement SHALL ever be removed: a file or entry that the record does not list, whatever its place and name, and every placement of the tiers `core` and `library` and of the `init-*` skills, SHALL be left untouched. A recorded placement that cannot be removed safely (its current digest differs from the recorded one, or it is gone) SHALL be named in one line and left as it is, and SHALL leave the record. A first run with no record SHALL remove nothing and SHALL write the record; an absent record is that case, not an error. A record that is not valid or not of the expected shape SHALL be treated as empty: the run SHALL say so in one line naming the record file, remove nothing, and write a new record, so that a damaged record never causes a deletion. For each placement the record SHALL hold its path or entry name and a SHA-256 digest of what `setup` wrote: of the content of the file or directory, or of the entry exactly as written into the settings or MCP file. A digest is not a secret, and the record SHALL hold no configuration value in clear. A recorded placement SHALL be removed only when its current digest equals the recorded one; on a mismatch it is left in place, named in one line, and stays in the record. The record's location and format are not a public surface beyond the statement of R27.

**R26 (no silent asymmetry between the four CLIs).** For each overlay of R19 to R23 and each of the four CLIs, `setup` SHALL either produce the effect that R19 to R22 name for that CLI, or print one line that names the overlay, the CLI and the reason nothing was installed, with an exit code unaffected, and the pair SHALL be recorded in `docs/cli-matrix.md` in the row of the overlay, so that a gap is a documented `[GAP]` and never an omission. Where fork mode already has an asymmetry (Copilot CLI refuses the type `agents` outside the `core` tier, `docs/cli-matrix.md` row 12), the same gap applies and is recorded, not widened.

**R27 (template, documents and surfaces).** The template `templates/org-repo/` SHALL gain no overlay file and no placeholder directory: absence is the defined state of R17, and a placeholder `mcp-servers.org.json` or `AGENTS.org.md` would be an organization file the author has to delete before it means something. The README of the template SHALL gain one short table naming the overlay paths of R16 and what each does, with the line that each is optional. The implementation pull request SHALL update, in the same diff: ADR-0022 *Public surfaces* table, surface 4 (organization directories), with the overlay paths of R16 and the statement that `extensions/org/` is resolvable and read by WP10 (R24), plus one dated change-log line (R13, 0288 R35 d); `docs/layers.md`, so that the rows of the overlay files say how a two-root run reads them; and `docs/cli-matrix.md` through the row sources under `docs/cli-matrix/rows/` (the file is generated): row 12 (components, where the Copilot `agents` gap of R26 already sits), row 10 (setup entries), row 7e (`AGENTS.org.md`: Claude Code now deploys a rule file in a two-root run), row 7h (organization-declared MCP servers) and row 35 (the organization mapping, including the `library` tier of R22). The archive manifest `scripts/lib/framework-release/manifest.txt` SHALL gain the `artifacts/library/` sources, which R22 compiles; the archive-closure check of R10 SHALL cover them. This does not reopen the exclusion of spec 0288 delta-04 R34: the `library` tier is one the archive already ships compiled and R34 says colleagues keep receiving, and the sources hold none of the excluded role and lifecycle skills and agents, which a check SHALL assert by name. ADR-0022 *Public surfaces* SHALL also gain, in the same dated line, the statement that `setup` writes an install record per CLI under `~/.crewrig/` (R25). A module that this delta adds under `scripts/lib/` and that a command loads SHALL be listed in `scripts/lib/framework-release/manifest.txt` and covered by the archive-closure check that already exists, and the archive SHALL stay free of any path of the CrewRig repository in shipped content (0288 R38 path classes): a message that a new line of this delta prints SHALL name no `task` target.

**R28 (rows of the matrix and checks, 0288 R33 and R36).** The implementation pull request SHALL flip these rows of `docs/distribution-parity-matrix.md` to `covered` in its own diff, each with the requirement, the merged pull request and the check, and each check SHALL run a two-root run on a fixture organization, on Linux and `windows-latest` (R14): `agents-org` by R20 and R26; `community-tier` by R18 and R16; `authored-types` by R19 and R26; `mcp-org` by R21; `model-mappings-org` by R22; `component-install-unlink` by R25 (its check runs the re-run scenario with an added, an edited and a deleted component, and shows that a core skill and an operator's own file are untouched). The row `model-prices-org` SHALL stay `open`, its evidence rewritten to say that the read, resolution and validation are covered by R23 (with the check that proves them) and that the command is owned by WP15; WP15's pull request flips it, citing R23 and its own requirement. The row `ext-org` is not touched by this delta (R24).

### Scenario "a fully equipped organization reaches all four CLIs"

```text
Given an organization directory with a valid `AGENTS.org.md`, a valid `mcp-servers.org.json` declaring one server, `model-mappings/claude.org.yml` declaring one override, a skill and a command under `artifacts/community/`, a policy file under `artifacts/org/policies/`, and a pinned version root whose archive holds no file under `artifacts/community/`
When  the user runs `node crewrig setup --cli <name>` for each of the four CLIs in turn
Then  each run exits 0, installs the organization rules at the CLI's destination of R20 (Claude Code at a rule file of its rules home), folds the server into the CLI's MCP configuration with the precedence of R21, installs the community skill and command and the organization policy at the destinations of R19, compiles every organization component with the merged mapping for the Claude Code run, and writes nothing in the organization directory.
```

### Scenario "a path class added to the table needs no code"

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

### Scenario "an organization with no overlay is unchanged and says so"

```text
Given an organization directory with no overlay file, no `artifacts/community/` content and no `model-mappings/`
When  the user runs `node crewrig setup --cli <name>` for each CLI
Then  each run exits 0, the framework's behavior applies for every overlay (the core mapping alone, no organization rules, no organization server, the primary price list), one line on standard output names the absent overlay files, and the placeholder `*.org.*` files of the version root are read by nobody.
```

### Scenario "a malformed overlay stops the run before any write"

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

### Scenario "the community tier is the organization's own"

```text
Given an organization directory whose `artifacts/community/skills/` holds one skill, and an archive whose version root holds no `artifacts/community/`
When  the user runs `node crewrig build` then `node crewrig setup --cli claude`
Then  `dist/community/` of the organization directory holds the compiled skill, it is installed in the Claude Code home, and none of the role or lifecycle skills of spec 0288 delta-04 R34 appears in `dist/` or in the home.
```

```text
Given `artifacts/community/hooks/` holding a file
When  `build` or `setup` runs
Then  the notice of R5 and R6 is printed once, the file is neither read nor installed, and the exit code is unaffected.
```

### Scenario "extensions/org is resolvable and otherwise untouched"

```text
Given an organization directory with a file under `extensions/org/`
When  `build` and `setup` run
Then  `sourceRoot` for that path resolves to the organization directory, no extension is built or installed, no notice is printed about it, and the exit code is 0.
```

### Scenario "re-running setup is the per-component install and removal"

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

### Scenario "a CLI with no destination for a type says so"

```text
Given a community `agents` directory with one agent and a `setup --cli copilot` run
When  the run reaches the type for which fork mode refuses the destination for Copilot CLI
Then  one line names the type, the CLI and the reason, the exit code is 0, and `docs/cli-matrix.md` records the same gap.
```

### Scenario "the checkout flow is unchanged"

```text
Given a checkout of the repository and a single-root run of `build` and of `setup --cli <name>`
When  both run
Then  the paths resolve to the repository root, a malformed `mcp-servers.org.json` still degrades to a warning, and the output is byte-identical to the run before this delta.
```

## MODIFIED

### R5, first sentence

Original sentence:

```text
`build` SHALL compile the components under `artifacts/org/skills/` and `artifacts/org/agents/` of the organization directory for the four CLIs, with the framework data it needs read from the version root, and SHALL write its output beneath `dist/` of the organization directory, a preview for the author that no other command reads: nothing under the version root, under `~/.crewrig/versions/`, or elsewhere in the organization directory (the `.gitignore` of R7 excepted).
```

Replacement:

```text
`build` SHALL compile the components of the tiers `org` and `community` of the organization directory (R18: skills and agents under `artifacts/org/` and `artifacts/community/`, and the commands of R19), for the four CLIs, with the framework data it needs read from the version root and the organization overlays of R16 (the model mappings of R22) read from the organization directory, and SHALL write its output beneath `dist/` of the organization directory, a preview for the author that no other command reads: nothing under the version root, under `~/.crewrig/versions/`, or elsewhere in the organization directory (the `.gitignore` of R7 excepted). It SHALL run the preflight of R17 first, before any write, the `.gitignore` of R7 included.
```

### R6, new sentences after the sentence on `artifacts/community/hooks/`

Original sentence (unchanged, the insertion point):

```text
The hook commands that `setup` writes SHALL name the scripts of the version root of the running version, so that a later `setup` from another pinned version rewires them.
```

Added after it, in the same requirement:

```text
`setup` SHALL also read from the organization directory every overlay of R16 and install it as R18 to R25 say, and the order of its checks SHALL be: first the check of the files the framework requires (`config/ORGANIZATION.md`, `config/TOOLS.md`; an absent one ends `setup` with code 1 naming it), then the preflight of R17, then any write or install. The preflight never runs when the first check has failed, and nothing is installed when either has failed.
```

### R13, surface 4 item

Original text:

```text
surface 4, organization directories: `config/SOUL.md` and `config/PROFILE.md` (personal, ignored, written by the user's skills), `config/SOUL.md.template` and `config/PROFILE.md.template` (optional, organization-owned, read first by the commands of R8), `.gitignore` with the three lines that `build` ensures (R7), and `dist/` as the ignored output of `build`, and the statement that `artifacts/community/hooks/` is reserved and not read in v1 (R6)
```

Replacement: the item is kept and gains, at its end, the overlay paths of R16 (`AGENTS.org.md`, `mcp-servers.org.json`, `model-prices.org.json`, `model-mappings/<target>.org.yml`, `artifacts/community/` and `artifacts/org/` with the types of R19, `extensions/org/`), each optional, and the statement of R24 that `extensions/org/` is resolvable and read by WP10.

### R14, tests

Original text (the insertion point is the end of the list of cases):

```text
`build` and `setup` on an organization whose `artifacts/community/hooks/` holds a file (the notice, the file not installed or wired, exit code unaffected)
```

Added to the list of cases: a fully equipped organization on the four CLIs, an organization with no overlay, one malformed file of each kind of R20 to R23 (code 1, nothing written, the previous `dist/` unchanged), the symbolic link of R16, the extension of R24, the re-run of R25 with an added, an edited and a deleted component, and the two tests of R16 on the path-class table. They run on Linux and `windows-latest` with no network beyond what R14 allows, and they are the checks that the rows of R28 cite.

### R5 and R7, the order of the `.gitignore` and the preflight

Original sentences (R5, and R7 on the same point):

```text
The `.gitignore` of R7 SHALL be ensured before the compile starts and SHALL stay as written when the compile fails.
```

```text
it does so before compiling, so that a failed compile still leaves the lines in place.
```

Replacement, for both: `build` SHALL ensure the lines of R7 after the preflight of R17 has passed and before the compile starts. When the preflight ends the command with code 1, the `.gitignore` SHALL be left as it was, since R17 protects every write; once the compile has started, a failure leaves the lines in place, as R7 says.

### R10, last sentence

Original sentence:

```text
A test SHALL run each of the three commands, and a hook script, from an archive built from the manifest alone, and fail on any missing file.
```

Replacement: the sentence is kept and is preceded by this one: the archive SHALL also contain the `artifacts/library/` sources (R22, R27), so that the closure test covers a `setup` that recompiles the `library` tier.

## REMOVED

(none)
