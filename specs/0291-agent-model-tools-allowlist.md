---
id: "0291"
slug: agent-model-tools-allowlist
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1851
version: 1.4.1
---

# Agent frontmatter: the model on Claude Code and a least-privilege tool allowlist

## Intent

A maintainer who reads a compiled Claude Code agent sees the model it runs on as a frontmatter field, not as a sentence appended to its description, because the hazard that once forced the sentence has been shown, on a recorded probe, not to break the other CLI that reads the same directory. A maintainer can also declare, in an agent's single source, which classes of tool the agent needs, and every CLI that has a tool allowlist receives it in that CLI's own tool names, so an agent that only reads and fetches no longer carries the tools that edit files or run commands. An agent that declares nothing behaves exactly as before. A CLI that cannot receive the declaration says so on the build's diagnostic stream and in the CLI matrix instead of staying silent, and a mistyped or unmappable declaration stops the build instead of producing an agent that fails to load or hangs.

## Requirements

1. **R1 (lift).** The Claude Code core mapping SHALL record its `copilot-shared-read` guard in the `directed` state, and every compiled `.claude/agents/<name>.md` of a core agent whose source declares an intelligence rung SHALL carry the `model:` frontmatter key that the mapping resolves for it (one of `haiku`, `sonnet`, `opus`, `fable`), placed after `description` and any `license`/`compatibility` line.
2. **R2 (one carrier at a time).** The `model` item SHALL be directed onto the guidance surface only when it is not directed onto the frontmatter surface: under a `withheld` guard, or when the resolved value is outside the frontmatter key's declared domain. Under a `directed` guard with a readable value, the declination SHALL be carried by the `model:` key alone, and the compiled Claude Code description SHALL NOT contain `Run this agent on the <model> model.`. The `reasoning` item follows the rule stated by R34: it is directed onto the guidance prose unless the guard is not `withheld` and the frontmatter carries it with a value inside the `effort` domain, so under a guard that is not `withheld` with such a value the compiled Claude Code description SHALL NOT contain `Give its work <rung> reasoning effort.`. Flipping the guard state alone is not enough: a trial build with the state flipped added `model: sonnet` and left the sentence, because spec 0197 R31 directs the `directed` state "additionally" onto the guidance surface. This requirement supersedes that word of R31 as a resolver rule, and so requires a change in `scripts/lib/model-resolve/resolve-item.ts` (the final `state.gd[idx]` assignment); the guidance surface and template of `model-mappings/claude.yml` (`carries: [model, reasoning]`) stay unchanged, so rule A20a is untouched. A trial of exactly this change (guard directed, both terms `false`) gave Claude files with `model:` and no sentence, and `check-model-mappings.ts` exit 0. The Antigravity description, whose target has no frontmatter model surface (spec 0197 Premise 1), SHALL keep its sentence unchanged.
3. **R3 (terms agree with the evidence).** The guard SHALL keep exactly two terms, each `holds: false`, each carrying non-empty `evidence` and a `holds` ground of kind `citation`, so that `node scripts/check-model-mappings.ts` exits 0 (rules A14a, A14b, A22, A23 of `scripts/lib/model-mappings/pass-guard.ts`). Term `defect-not-established-fixed` SHALL keep its id and be narrowed in its statement to "on a standard GitHub-hosted account", and SHALL cite the probe of 2026-11-10 on GitHub Copilot CLI 1.0.109 recorded in issue 1851; no term SHALL assert that the defect is fixed for a bring-your-own-key provider (R4). The second term SHALL be replaced by a term whose statement is the hazard itself, that a Copilot CLI reader of `.claude/agents/` fails or silently misroutes a subagent whose `model:` it cannot serve, under the new id `copilot-reader-fails-on-unserved-model`, whose evidence SHALL say how it differs from term 1: term 1 concerns the specific upstream defect (silent misrouting of a subagent on a standard account), term 2 concerns the observable outcome on a Copilot reader whatever the cause (the probe saw a warning and a fallback to the session model, so it does not hold), and an adopter on a bring-your-own-key provider flips term 2, not term 1, because it states what that adopter's Copilot readers may do, which no probe covers for them; the old id `copilot-reader-consumes-claude-surface` states a standing fact that the same probe confirms, so it cannot hold `false`. The guard's `spec` field SHALL cite this spec.
4. **R4 (scope of the evidence, residual risk).** The evidence SHALL state that the probe covers a standard GitHub-hosted account, with `model: sonnet`, `model: claude-sonnet-5-5` and `model: claude-sonnet-4.5` each producing a warning and a fallback to the session model, a subagent spawned through the `task` tool answering on the session model, and the run succeeding; it SHALL state that it does not cover a bring-your-own-key provider, which is where `github/copilot-cli#4437` was reported (Copilot 1.0.79, Ollama), nor an account on which Claude models are served. Spec 0143 R8 demands evidence for "BYOK/Ollama providers"; this spec narrows that clause to the standard account and records the bring-your-own-key case as an accepted, unverified residual risk, in the guard evidence, in the guard row of the CLI matrix, and as a `[GAP-confirmation]` bullet in `docs/cli-matrix/parity-gaps.md`. The maintainer has accepted that risk. The rollback is stated here so it is one step: set `guard.state` back to `withheld` and the term `copilot-reader-fails-on-unserved-model` back to `holds: true` in `model-mappings/claude.yml` (rule A23 requires both), then rebuild; by the mechanism of R5 the compiled Claude files return to their pre-change guard behavior, with no source change.
5. **R5 (an organization can re-withhold).** An organization mapping that sets `guard.state: withheld` and the term `copilot-reader-fails-on-unserved-model` to `holds: true` SHALL pass the checker as the mapping in force, and a build under it SHALL, for every Claude Code agent, write no `model:` key, keep the sentence `Run this agent on the <model> model.` in the description, and emit one `model-note ... guard-withheld` line (spec 0197 R31 withheld clause and R32, unchanged). Those are the only lines the guard drives: apart from the `tools:` line of R11, the R20 body sentence and the version bump of R24 on the sources those requirements edit, each compiled Claude file SHALL be byte-identical to the pre-change build of the same source, which is every unedited core agent in full. A trial of the guard-driven part, run before the source edits of R18 to R24 existed and with the old term id, gave files identical to the committed ones and one `guard-withheld` note per file. `docs/org-model-mapping-override.md` SHALL document this override as the path for an adopter on a bring-your-own-key provider.
6. **R6 (supersession is stated).** The superseded text SHALL be named where a reader meets the guard, in `docs/model-mapping-format.md` (*Guard*) and in the guard row of the CLI matrix: spec 0143 R8 (BYOK clause), spec 0197 R30 (second term), the word "additionally" in R31, R37 (recorded `withheld`) and the scenario "the shared-read guard is directed", spec 0197 ("stays withheld"), and the statements in spec 0200 that the guard stays `withheld`. R31's withheld clause, R32 and R35 stay in force. The superseding SHALL NOT edit those specs.
7. **R7 (diagnostic stream).** A drop record has six tab-separated fields, `<kind><TAB><agent><TAB><target><TAB><path><TAB><declared><TAB><reason>`, as `model-drop` already has (for example `model-drop<TAB>accessibility-auditor<TAB>copilot<TAB>metadata.model.intelligence<TAB>medium<TAB>unsupported-on-cli`); `tools-drop` (R13, R29, R39) SHALL use the same six fields with path `metadata.tools`. A plain `node scripts/build-components.ts --target all` SHALL emit no `guard-withheld` line. The plain run builds the library tier as well as the core tier (the build handles tiers generically, output of the library tier going under `dist/library/`). It SHALL emit one `model-drop` line per agent that declares an intelligence rung (`harness-curator` declares none, so it adds none), plus, for Antigravity, one `tools-drop` line, reason `no-equivalent-on-cli`, per agent that declares a class with no Antigravity name (R42), over the real tree and over the core-source root of `agent-profile-build.test.ts` alike. With `--check`, the `no-mapping` notes of the assembly test's synthetic root are added. The `tools-drop` counts SHALL be re-measured at implementation. `docs/agent-profile-migration.md` and the stream assertions of `agent-profile-build.test.ts` SHALL state the counts, and its sentence about the compiled description SHALL be updated.

8. **R8 (declaration).** An agent source MAY declare `metadata.tools`, a non-empty YAML list of strings drawn from the closed vocabulary `read`, `search`, `edit`, `execute`, `web`, `agent`, `skill`, `message`, without duplicates. The key is opt-in: it exists on agent sources only, and the declaration is CLI-agnostic, like `metadata.model` (spec 0195). A top-level `tools:` key SHALL NOT be used: `artifacts/FORMAT.md` keeps the root frontmatter to the agentskills.io fields, `metadata:` being the reserved place for the rest.
9. **R9 (key check).** `scripts/check-component-metadata-keys.ts` SHALL admit `tools` beneath `metadata:` on an `AGENT.md` under `artifacts/core/` or `artifacts/library/` and SHALL reject it, naming file and key, on a `SKILL.md` or command source there; its rejection message and `artifacts/FORMAT.md` (which states the admitted set is exactly two keys) SHALL name the new set. This supersedes spec 0200 R8 for `tools` on agents.
10. **R10 (build-time refusal).** The component build SHALL fail, naming the source file, the key, the offending value and the eight admitted classes, when `metadata.tools` is not a list, is empty, holds a string outside the vocabulary or holds a duplicate. The check SHALL run for every agent whichever CLI targets are selected, including a build of `--target antigravity` alone, and SHALL be a `BuildFailure` of the kind `emit-agent-antigravity.ts` already raises.
11. **R11 (mapping).** Each emitter SHALL translate the declared classes to its CLI's names, emitted in the vocabulary's order whatever the order in the source:

    | Class | Claude Code | Copilot CLI | Gemini CLI |
    |---|---|---|---|
    | `read` | `Read` | `read` | `read_file`, `read_many_files`, `list_directory` |
    | `search` | `Grep`, `Glob` | `search` | `grep_search`, `glob` |
    | `edit` | `Edit`, `Write` | `edit` | `write_file`, `replace` |
    | `execute` | `Bash` | `execute` | `run_shell_command` |
    | `web` | `WebFetch`, `WebSearch` | `web` | `web_fetch`, `google_web_search` |
    | `agent` | `Agent` | `agent` | none |
    | `skill` | `Skill` | none | `activate_skill` |
    | `message` | `SendMessage` | none | none |

    The names are grounded on documentation read on 2026-11-11, which states no CLI version: the Gemini tool identifiers in the table at <https://geminicli.com/docs/reference/tools/> (all ten, including `read_many_files` and `list_directory`), the Copilot primary names and compatible aliases at <https://docs.github.com/en/copilot/reference/custom-agents-configuration>, and the Claude Code names at <https://code.claude.com/docs/en/sub-agents>; the Gemini strict `tools` key is the one already recorded in row 43 (Gemini CLI 0.28.2, `agentLoader.js`). Claude Code (`.claude/agents/`) SHALL receive `tools: Read, Grep, Glob` (a comma-separated string, the form probed on the shared surface); Copilot CLI (`.github/agents/`) and Gemini CLI (`.gemini/agents/`) SHALL receive a one-line flow sequence such as `tools: [read, search]`. The key SHALL follow the directed lines (`model:`) and precede the provenance block. Antigravity CLI follows R14.
12. **R12 (opt-in, byte-identical when absent).** An agent source with no `metadata.tools` SHALL produce no `tools` key on Claude Code, Copilot CLI and Gemini CLI; its compiled files for those CLIs are byte-identical to those the same source produced before this spec (Claude: but for R1 and R2). On Antigravity CLI it SHALL produce the line of R40. This holds for the other three CLIs because the emitters assemble frontmatter from `name`, `description`, the `license`/`compatibility` lines (Claude only) and the resolved directed lines alone (`scripts/lib/build-components/emit-agents.ts`).
13. **R13 (the `agent` class on Gemini).** Gemini CLI documents that "subagents cannot call other subagents", even with the `*` wildcard (<https://geminicli.com/docs/core/subagents/>, read 2026-11-11), so the class `agent` has no Gemini name. The Gemini emitter SHALL omit it, SHALL emit one `tools-drop` line for it (R7 grammar, declared `agent`, reason `no-equivalent-on-cli`), and SHALL fail the build, as R10, when omitting it leaves no tool, so that no empty list is ever written.
14. **R14 (Antigravity).** The Antigravity emitter SHALL handle `metadata.tools` as R37 to R41 and R45 state. The condition that lifted the former non-silent gap (each class's exact Antigravity name established by a probe on a named ticket) is met by the probe of issue #2049, with the exception of `skill`, which has no Antigravity name and is dropped by R39.
15. **R15 (golden tests).** Automated tests SHALL compare bytes for each emitter: every class alone, all eight together, each new class alone and the two together in vocabulary order, reversed source order, and the opt-in absence of R12, with the Gemini names of R11 (`activate_skill` included) pinned literally; and SHALL cover R10 (each invalid shape), R13, and the Antigravity cases of R43 (the `--target antigravity` alone case included). These cases SHALL be exercised by fixture agents written into a throwaway tree (as `scripts/tests/build-components-output-agents.test.ts` already does), never by a shipped agent: the build under test accepts the whole vocabulary, whereas the rule of R17 lives in the checker, not in the build. The tests SHALL be hermetic: no live CLI, no model call, no network.
16. **R16 (outside the vocabulary).** `artifacts/FORMAT.md` and `docs/authoring.md` SHALL state that a tool allowlist withholds every tool it does not name, and that on Claude Code this includes MCP tools unless listed, `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite` (<https://code.claude.com/docs/en/sub-agents>, read 2026-11-11. Stated there: `tools` is an allowlist; the restricting example "can't edit files, write files, or use any MCP tools"; MCP tools are available to an allowlisted subagent only when listed (for example `mcp__<server>__*`); a background subagent "keeps every MCP tool but only these built-in tools", a list that includes `SendMessage`, `Skill`, `ToolSearch` and `TodoWrite`. INFERENCE, not stated there: that a `tools` allowlist also withholds `SendMessage`, `ToolSearch` and `TodoWrite`; the page only says an allowlist excludes what it does not name), of which `SendMessage` and `Skill` are expressed by the classes `message` and `skill`; MCP tools, `ToolSearch` and `TodoWrite` remain outside the eight classes. An agent whose body requires one of the latter three SHALL NOT declare `metadata.tools` until the vocabulary covers it, and an agent whose body requires `Skill` or `SendMessage` SHALL name `skill` or `message` in its allowlist. On the shared `.claude/agents/` surface the same documentation SHALL state that Copilot treats `Bash`, `Read`, `Edit`, `Write`, `Grep`, `Glob`, `WebFetch`, `WebSearch` and `Task` as aliases, that `Agent` is not an alias and is ignored, and therefore that a declared `agent` class reaches Claude Code but not a Copilot reader of that directory, which fails toward fewer tools.
17. **R17 (the rule).** An allowlist MAY be declared for any agent, whatever its classes. The sentence "an allowlist withholds every tool it does not name, so an editing agent's allowlist names skill" SHALL appear in `artifacts/FORMAT.md` and `docs/authoring.md`, with its rationale: an allowlist withholds every tool it does not name, `Skill` and `SendMessage` included (R16), so an agent that has `edit` or `execute` and omits `skill` loses the skill listing and the `Skill` tool that its body tells the model to use, and an agent that reports to its caller through `SendMessage` and omits `message` loses that channel; the `skill` class SHALL therefore be named by every allowlist that contains `edit` or `execute`, and the `message` class SHALL be named by every allowlist of an agent whose body talks to its caller through `SendMessage` (ADR-0025, *Path to the targets*: a subagent in a vanilla session reaches 16,769 tokens only with an allowlist that includes `Skill`; row 4c of the CLI matrix). `scripts/check-component-metadata-keys.ts`, which admits `metadata.tools` (R9) and whose enforcement point is `scripts/lib/governance/metadata-keys.ts`, SHALL enforce the part it can decide: it SHALL reject, naming the file and the class `skill`, a `metadata.tools` that contains `edit` or `execute` and does not contain `skill` on an `AGENT.md` under `artifacts/core/` or `artifacts/library/`, its K2 message SHALL cite R17, and it SHALL accept every other combination of the eight classes, `[read, execute, skill]` and `[read, search, web]` included; it SHALL NOT judge `message`, which depends on the body and is left to review. The adopter tiers `artifacts/community/` and `artifacts/org/` are outside the check, as they are outside R9. The build and emitters (R10 to R14) are not bound by the rule and accept the whole vocabulary. The rationale that with `execute` the restriction protects nothing, because a shell can write files and mutate remote state, remains true and is why an allowlist is a context-size tool for such an agent (ADR-0025) and not a protection.

18. **R18 (agents).** The sources SHALL declare exactly the classes of the per-agent table below, which is `read`, `search`, `web` for `security` and for `seo-specialist`; no other core or library agent SHALL declare `metadata.tools` in this change. The mechanism of R8 to R16 ships in full even though no shipped agent uses `execute`, `edit` or `agent`.
19. **R19 (`pr-reviewer`).** The `claude:` section of `artifacts/core/agents/pr-reviewer/AGENT.md` (`allowed-tools: [Bash]`), which no agent emitter reads (`allowedToolsLines` is called from `emit-skills.ts` and `emit-commands.ts` only), SHALL be removed, and that is the only change to that source. In the change of issue #1851, `pr-reviewer` SHALL NOT declare `metadata.tools`, because R17 then excluded an agent that runs commands and no class covered `SendMessage`. R17 as amended excludes no agent and the class `message` exists, so a later change MAY declare an allowlist on it, under R17.
20. **R20 (bodies).** `security` and `seo-specialist`, the two agents that carry a `harness-report` paragraph and receive an allowlist, SHALL gain one sentence saying that, when its tool set withholds the MCP tool that records a friction, the agent reports the friction (offender, signal, evidence) in its final reply for the delegating session to tag. `seo-specialist` SHALL also state in its body that it audits built output files (read and search, for example a `dist/` directory) or a deployed URL (web) and does not start or reach a local server, replacing its "locally-served" wording. No other agent body changes: in particular `architect` keeps writing ADR and RFC files.

21. **R21 (FORMAT and docs).** `artifacts/FORMAT.md` (the agent override table, the `metadata.model` paragraph and the agent output examples), `docs/authoring.md` (*Declaring a model need*, and the Claude rows of the output table), `docs/model-mapping-format.md` (*Guard* and the conventions), `docs/org-model-mapping-override.md` (which SHALL also carry a migration note: an organization file that overrides the retired id `copilot-reader-consumes-claude-surface` is addressed by `guard/terms/<id>` as an added third term, which the mapping in force then fails under rule A22 "exactly two terms", so such an adopter SHALL rename the override to `copilot-reader-fails-on-unserved-model`) and `docs/agent-profile-migration.md` SHALL state the behavior of this spec, and `artifacts/FORMAT.md` and `docs/authoring.md` SHALL carry the sentence of R17.
22. **R22 (CLI matrix).** The sources of rows 4c, 32, 33, 34 and 43 under `docs/cli-matrix/rows/`, and `docs/cli-matrix/parity-gaps.md`, SHALL be updated and `docs/cli-matrix.md` regenerated (`task cli-matrix:build`, checked by `task cli-matrix:check`). Row 4c SHALL be rewritten for all four CLIs, because every cell is stale: it says Claude Code, Gemini and Copilot take no agent-level tools and that Antigravity maps `Bash` to `enable_write_tools`, which spec 0053 R13 retired. Row 33 (the guard) and row 34 SHALL record `directed` and Copilot CLI 1.0.109 as the verified version, with the residual risk of R4. Row 32 SHALL record that the same probe shows Copilot honoring `tools:` in `.claude/agents/`. Row 43 SHALL note that the Gemini 0.28.2 strict schema it cites admits `tools`, now emitted.
23. **R23 (built outputs).** The change SHALL include the outputs regenerated by `node scripts/lib/node-floor-guard.js` then `node scripts/build-components.ts`, staged in the same commit: every `.claude/agents/*.md`, and the four compiled outputs of each changed core source (`security`, `seo-specialist` and `pr-reviewer`). `node scripts/build-components.ts --check` SHALL pass.
24. **R24 (version bumps).** Every modified agent source (`security` and `seo-specialist` for R18, `pr-reviewer` for R19) SHALL bump `metadata.provenance.version` in the same diff, MINOR for a source that gains `tools`, PATCH for `pr-reviewer`, and `scripts/check-skill-versions.ts` SHALL pass. The other agent sources are not modified and SHALL NOT be bumped: the rule applies to a changed source, not to a changed compiled output.
25. **R25 (tests that encode the old state).** Every test whose expectation encodes the `withheld` Claude guard, the two old terms, the guidance `model` sentence or the guidance `reasoning` sentence next to an `effort:` key SHALL be updated (R36), among them `scripts/tests/agent-profile-build.test.ts` (its stream), `scripts/tests/agent-profile-committed.test.ts`, `scripts/tests/check-model-mappings-committed.test.ts`, a case for the rejection of R17 in the existing governance suites of R26, and the model-mapping, model-resolve and build-components conformance suites. The suites that failed on a trial flip of the guard state alone, and so are known to encode the old state, include `build-components-conformance.test.ts`, `-conformance-mutation.test.ts`, `-conformance-root.test.ts`, `build-install-scope-build.test.ts`, `check-model-mappings-org.test.ts`, the `model-ci-tooling-model-mappings*.test.ts` files, `windows-model-ci-tooling-models.test.ts`, `model-resolve-cases.test.ts`, `-mapping-access.test.ts`, `-merge-ops.test.ts` and `-select.test.ts`; the resolver change of R2 changes the outcome of the frozen cases that run a `directed` Claude guard. The shell-oracle goldens under `scripts/tests/fixtures/model-resolve-oracle/` are frozen shell output that the host cannot re-record (`scripts/tests/lib/model-resolve-golden-regen.ts` refuses to run off Linux); the PLAN SHALL choose how they stay valid and SHALL NOT edit a golden by hand.
26. **R26 (CI budget).** No new test SHALL add a CI capability or a line to the three CI surfaces (`.github/workflows/build.yml` and `_ci-*.yml`, `ci/ci-capabilities.yml`, `.gitlab-ci.yml`, whose ceiling spec 0287 R13 owns). New cases SHALL go into existing files that an existing capability already runs: emitter cases into `scripts/tests/build-components-output-agents.test.ts` (capability `build-components-ts`, run as `task ci:build-components-ts`), profile and stream cases into the `agent-profile-*.test.ts` files (capability `agent-profile-migration`), checker cases for the mapping into the files of capability `check-model-mappings`, and the R17 rejection case into the existing governance suites (`scripts/tests/governance-check-component-metadata-keys.test.ts` or `governance-metadata-keys-cases.test.ts`), which the existing capability `governance-checks-ts` runs through the glob `scripts/tests/governance-*.test.ts` of `taskfiles/ci/modules.yml`. Before the implementation PR opens, `node scripts/check-ci-parity.ts` and `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/ci-shrink-report.test.ts` SHALL pass locally.
27. **R27 (no live verification).** No step of this change's verification SHALL launch a CLI or call a model. The evidence for the guard is the recorded probe; every other claim is checked by the hermetic tests above.
28. **R28 (the two classes and their names).** The vocabulary of R8 gains `skill` and `message`, appended after `agent` so that the order of the vocabulary, which drives the emission order of R11, is `read`, `search`, `edit`, `execute`, `web`, `agent`, `skill`, `message`; a source that declares neither is compiled byte-identically to a build without the two classes. The table of R11 carries two rows for them:

    | Class | Claude Code | Copilot CLI | Gemini CLI |
    |---|---|---|---|
    | `skill` | `Skill` | none | `activate_skill` |
    | `message` | `SendMessage` | none | none |

    Grounding, read on 2026-11-14 (no CLI version stated): Claude Code, the background-subagent tool list of <https://code.claude.com/docs/en/sub-agents> already cited by R16, which names `SendMessage` and `Skill` (that an allowlist also withholds them remains the INFERENCE R16 labels, not a statement of the page); Gemini CLI, the table of <https://geminicli.com/docs/reference/tools/>, which lists `activate_skill` ("loads specialized procedural expertise from the `.gemini/skills` directory") and no tool that sends a message to a parent agent (`complete_task` "returns the result to the parent agent" and ends the mission, so it is not a message channel and SHALL NOT be mapped); Copilot CLI, <https://docs.github.com/en/copilot/reference/custom-agents-configuration>, whose primary aliases are `execute`, `read`, `edit`, `search`, `agent`, `web` and `todo` and which names no skill tool and no tool for messaging a caller. Evidence of search for the three empty cells (Copilot `skill`, Copilot `message`, Gemini `message`): beyond the pages above, <https://docs.github.com/en/copilot/concepts/agents/about-agent-skills> (read 2026-11-14) states no way to name a skill in a custom agent's `tools` list and no hook path, and lists the user-level (`~/.copilot/skills`, `~/.agents/skills`) and project-level (`.github/skills`, `.claude/skills`, `.agents/skills`) locations, which are skill discovery paths and not an allowlist name; <https://geminicli.com/docs/core/subagents/> (read 2026-11-14) states that a subagent "reports back to the main agent with its findings" on completion, describes user-level (`~/.gemini/agents/*.md`) and extension-bundled agents only as definitions, mentions hooks without any subagent channel, and never names `activate_skill` in the `tools` key (the name is grounded on the identifier table, like the other Gemini names). No user-level, hook-level or alternative-path mechanism supplying a name or a channel was found. That is evidence about the documented surface only, so the cells stay `[GAP-confirmation]` (R29) until a probe on a named ticket or a documentation change shows a name, which SHALL NOT be guessed.
29. **R29 (non-silent drop on Copilot and Gemini).** The Copilot emitter SHALL omit a class that has no Copilot name (`skill`, `message`), the Gemini emitter SHALL omit `message` (and `agent`, R13), and each SHALL emit one `tools-drop` line per omitting agent (R7 grammar, declared classes the omitted ones, reason `no-equivalent-on-cli`) on standard error and in the `--diagnostics` file. The failure of R13 generalizes: when omitting classes leaves a Copilot or Gemini agent no tool, the build SHALL fail as R10 and no empty list is written (an agent declaring only `[skill]` or `[message]` fails for Copilot). R13 stays otherwise unchanged; the error of the failure path is generalized, because `noGeminiTool` in `scripts/lib/build-components/agent-tools.ts`, thrown from `scripts/lib/build-components/emit-agents.ts`, words it for Gemini CLI today ("has no Gemini CLI name for ... subagents cannot call other subagents"), and its message SHALL name the CLI and the reason (no name on that CLI) for Copilot as for Gemini. The Antigravity emitter follows R37 to R41. On the shared `.claude/agents/` surface, a Copilot reader sees `Skill` and `SendMessage` as unknown names, which it ignores as it ignores `Agent` (R16), failing toward fewer tools; the docs SHALL say so. The gaps SHALL be recorded as `[GAP-confirmation]` in `docs/cli-matrix/parity-gaps.md`, with the condition that lifts each (a documented name or a probe on a named ticket).
30. **R30 (refusal text).** The refusal of R10 SHALL name the eight admitted classes, in vocabulary order: `read, search, edit, execute, web, agent, skill, message`.
31. **R31 (no agent source in this change).** No core or library agent source SHALL declare `skill` or `message`, and none SHALL be edited by this change, so no `metadata.provenance.version` is bumped, `scripts/check-skill-versions.ts` has nothing to flag, and no compiled agent output changes (R12 holds for every shipped agent). Declaring the classes is a per-agent decision with behavioural risk (an allowlist changes the tool set of a running agent) and belongs to a follow-up ticket, coordinated with issue #1992, which moves agents to `artifacts/library/` in parallel. Candidates for that follow-up, recorded here and not decided: `architect`, `accessibility-auditor`, `ci-debugger` and `harness-curator` (each runs commands, so `execute` and `skill`, plus `edit` for `architect`), and `pr-reviewer` (`read`, `execute`, `skill`, `message`, because its body sends the verdict through `SendMessage`); `security` and `seo-specialist` keep `read`, `search`, `web` and would gain `skill` only if their bodies activate a skill. Each candidate needs its own evidence from the agent body.
32. **R32 (docs and CLI matrix).** `artifacts/FORMAT.md` and `docs/authoring.md` SHALL list the eight classes, carry the sentence of R17 and the guidance of R16, and state the Copilot and Gemini drops of R29. `docs/cli-matrix/rows/4c.md` SHALL list the eight classes, replace its clause that an allowlist "is declared only for an agent whose classes exclude `execute` and `edit`" by the rule of R17, and state the two new rows per CLI with the grounding of R28; `docs/cli-matrix/parity-gaps.md` SHALL gain the entries of R29; `docs/cli-matrix.md` SHALL be regenerated (`task cli-matrix:build`, checked by `task cli-matrix:check`). `docs/adr/0025-slim-the-fixed-context-of-worker-and-subagent-sessions.md` is not edited; the issue logbook records that its F4 is delivered by this spec.
33. **R33 (tests and CI budget).** The goldens of R15 are extended in `scripts/tests/build-components-output-agents-tools.test.ts` (capability `build-components-ts`): for each emitter, `skill` alone, `message` alone and both together, written bytes in vocabulary order, including `[message, skill]` in reversed source order; Claude `tools: Skill`, `tools: SendMessage` and `tools: Skill, SendMessage`; Gemini `activate_skill` pinned literally, with `message` producing a `tools-drop` line and `[message]` alone failing; Copilot omitting both with `tools-drop` lines and `[skill]` alone failing; the R10 refusal naming the eight classes. The R17 cases (the scenario "an editing agent's allowlist must name skill") go into the existing governance suites named by R26: `scripts/tests/governance-metadata-keys-cases.test.ts` is rewritten where its cases (S4 and the neighbouring execute and edit cases, which encode the old ban, among them the library and tier cases) assert a rejection of `execute` or `edit`, and `scripts/tests/governance-check-component-metadata-keys.test.ts` is extended if needed. The tests that assert "six classes" in `scripts/tests/build-components-output-agents-tools.test.ts` (the title "all six classes: the ten Gemini names pinned literally, ..." and the R10 refusal case) are rewritten to eight, and an assertion that the R17 sentence appears in `artifacts/FORMAT.md` and `docs/authoring.md` is added to an existing governance suite (no new file). The tests SHALL be hermetic (R27). R26 holds: this spec adds no test file, no CI capability and no line to the three CI surfaces, whose total stays within the ceiling of spec 0287 R13, which has no headroom; if a case cannot live in an existing file the design SHALL be reduced and the cap SHALL NOT be raised.
34. **R34 (reasoning follows R2: one carrier at a time).** A `reasoning` item that the resolver directs at all SHALL be directed onto the guidance prose unless all three of these hold: the guard is not `withheld` (a mapping with no guard counts as directed, as R2 does for `model`), the frontmatter surface carries the item, and the projected value is inside the declared domain of the frontmatter key (`effort`: `low`, `medium`, `high`, `xhigh`, `max`; the `none` rung is declared `unmapped`, so it has no image). Under a `withheld` guard the item stays on the frontmatter (the `effort:` line is written) and the guidance prose carries it too; "not directed onto the frontmatter" SHALL NOT be read as "no `effort:` line". Under a guard that is not `withheld`, with a projected value inside that domain, the effort SHALL be carried by the `effort:` key alone, and the compiled Claude Code description SHALL NOT contain `Give its work <rung> reasoning effort.`. The permitted fallback is explicit: under a `withheld` guard, and on a target with no frontmatter surface for the item, the guidance sentence carries the effort, with the reasoning-rung substitution of spec 0197 unchanged. A reasoning value that the resolver already drops (the `none` rung, `out-of-range-for-target`, or a selected model that refuses the surface, `unsupported-on-model`) is not directed to any surface and stays so: it appears on neither the `effort:` line nor the guidance prose, with its diagnostic unchanged, and no resolver change is added for it. This requirement supersedes, for `reasoning`, the word "additionally" in spec 0197 R31, as R6 does for `model`. It is stated as an observable rule and prescribes no implementation; the resolver condition that suppresses the guidance surface for `reasoning` (the final `state.gd[idx]` assignment of `scripts/lib/model-resolve/resolve-item.ts`, which names only `model`) SHALL read the guard state as well as the frontmatter outcome, since the frontmatter outcome of `reasoning` does not depend on the guard and a condition on it alone would drop the sentence under `withheld`. The guidance surface and template of `model-mappings/claude.yml` (`carries: [model, reasoning]`) stay unchanged, so rule A20a is untouched.
35. **R35 (the other targets and the withheld guard are unchanged).** The Antigravity description, whose target has no frontmatter surface for reasoning, SHALL keep both its model sentence and its `Give its work <rung> reasoning effort.` sentence byte-identically. Under an organization mapping that sets `guard.state: withheld` (R5), a build SHALL, for every Claude Code agent, keep the `Run this agent on the <model> model.` sentence and the `Give its work <rung> reasoning effort.` sentence in the description, write no `model:` key and still write the `effort:` line of a declared reasoning; the output SHALL be byte-identical to the pre-change build (`effort: medium` plus both sentences), with the diagnostics unchanged (spec 0197 R31 withheld clause and R32). Gemini CLI and Copilot CLI outputs, which carry neither item on these surfaces, SHALL be byte-identical to the pre-change build.
36. **R36 (tests and docs follow).** Every test whose expectation encodes the Claude Code reasoning sentence next to an `effort:` key SHALL be updated (R25, extended to this sentence), including `scripts/tests/agent-profile-build.test.ts`, `scripts/tests/agent-profile-committed.test.ts` and the model-resolve and build-components suites whose frozen cases run a `directed` Claude guard with a reasoning item. The compiled Claude Code agents carrying a reasoning profile SHALL be rebuilt so that their descriptions lose the sentence and keep `effort:`. The statements in `docs/model-mapping-format.md` (*Guard*) and in the guard row of the CLI matrix that name R2 as the `model`-only rule SHALL name the extension and the supersession of "additionally" for `reasoning`. The tests SHALL be hermetic (R27) and add no test file, no CI capability and no line to the three CI surfaces (R26 holds).
37. **R37 (the Antigravity mapping).** The Antigravity emitter SHALL translate the declared classes of an agent that declares `metadata.tools` to the names below, in the vocabulary's order (R28) whatever the order in the source, and SHALL write each name once, at the position of its first occurrence:

    | Class | Antigravity CLI names |
    |---|---|
    | `read` | `read_file` |
    | `search` | `read_file` |
    | `edit` | `edit_file`, `write_file` |
    | `execute` | `run_command`, `manage_task` |
    | `web` | `search_web` |
    | `agent` | `invoke_subagent` |
    | `skill` | none |
    | `message` | `send_message` |

    The grounding rule is: a name comes from the vendor guide or from the probe, and always from the probe, so every emitted name SHALL be one that the probe showed reaching the model. The vendor guide maps `Read`, `Glob` and `Grep` to `read_file`, `Edit` and `MultiEdit` to `edit_file`, `Write` to `write_file`, `Bash` to `run_command` and `manage_task`, and `WebSearch` and `WebFetch` to `search_web`; `invoke_subagent` and `send_message` are absent from the vendor guide's mapping and rest on the probe alone. The probe of #2049 shows each emitted name reaching the model: `read_file`, `edit_file`, `write_file`, `run_command`, `search_web`, `invoke_subagent` and `send_message` were each accepted and each received as a tool, and a subagent given the vendor's "all tools" list created a file with `write_file`, changed it with `edit_file` and ran a command with `run_command`, the three effects checked on disk. `search` therefore has no dedicated name: the vendor maps `Glob` and `Grep` to `read_file`, and `grep_search`, `find_by_name`, `list_dir` and `read_url_content` pass the registry check **silently with no effect** (the name is accepted and no tool reaches the model, as main agent and as subagent; a subagent given `[read_file, grep_search, find_by_name, list_dir]` could not search, find or list). None of those four names SHALL be emitted, and no name that the probe did not show reaching the model SHALL be added to the table. The always-present tools of the probe (`call_mcp_tool`, `list_resources`, `read_resource`, `manage_task`) do not change this, with one explicit exception in the other direction: `manage_task` is always present whatever the list, so its being received proves nothing about the list, and it is emitted for `execute` only because the vendor guide pairs it with `Bash`.
38. **R38 (the `tools` line and its position).** The Antigravity emitter SHALL write the names as a one-line flow sequence `tools: [a, b]`, the names separated by a comma and a space, as the Copilot and Gemini emitters write theirs (R11). The line SHALL sit after `description` and before the `metadata` provenance block, so the frontmatter is `name`, `description`, `tools`, `metadata`, in that order. This supersedes the `tools` exclusion of the sentence of R12 of `specs/0053-antigravity-build-pipeline.md` that lists the keys the output SHALL NOT carry, and the clause "no `tools` emission" of the title and body of its R13: the build still reads no `antigravity.enable_*` key and still derives nothing from `claude.allowed-tools`, `Bash` included; only the `tools` line, now derived from `metadata.tools` or from R40, is written. A reader of those two requirements SHALL treat this spec as prevailing for the `tools` key, as R15 of that spec says of 0250 R13. The `model`, `license`, `compatibility` and `enable_*` keys stay unemitted by the rule of R12 of that spec, which this spec narrows only for `tools`; `mainAgent`, `subagent` and `inheritCustomizations` stay unemitted by R44.
39. **R39 (a class with no name is dropped, and the build fails when nothing is left).** A declared class that has no Antigravity name (`skill`) SHALL be omitted from the line, and the Antigravity emitter SHALL emit one `tools-drop` line for the agent (R7 grammar, target `antigravity`, path `metadata.tools`, declared the omitted classes comma-joined, reason `no-equivalent-on-cli`) on standard error and in the `--diagnostics` file, as R29 does for Copilot. When omitting classes leaves the agent no name (an agent declaring only `[skill]`), the build SHALL fail as R10 does, as a `BuildFailure` naming the source file, the key, the value and the CLI (`Antigravity CLI`) and the reason (no name on that CLI), and no empty list SHALL be written; `noToolName` in `scripts/lib/build-components/agent-tools.ts` SHALL accept `antigravity` as it accepts `gemini` and `copilot`. An agent that omits nothing (for example `[read, search]`, whose two classes both resolve to `read_file`) SHALL emit no `tools-drop` line, even though `search` is narrower than on the other CLIs; R45 records that narrowing in the docs. The `unsupported-on-cli` reason SHALL no longer be emitted for Antigravity; it stays admitted by the grammar for any future use.
40. **R40 (an agent without `metadata.tools` gets the vendor's all-tools line, with its two effects accepted).** An agent source with no `metadata.tools` SHALL produce, for Antigravity, the line `tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]`, the vendor guide's rendering of "no `tools` (meaning all tools)", and no `tools-drop` line; its Antigravity file differs from the pre-0291 one by this line only. The Claude Code, Copilot CLI and Gemini CLI outputs are unchanged (R12), and so is the validity check of R10, which still runs for every agent whichever CLI is selected. The line is written because an omitted key gives the read-only default of the probe, and the vendor guide says to always write the key. The line is the vendor's own rendering of "all tools", but its two effects differ from the omitted key and SHALL both be stated, not hidden behind that name. It **broadens**: every agent with no `metadata.tools` (shipped or adopter-owned) gains `run_command`, `edit_file` and `write_file`, which the omitted key withheld, so a review-only agent that declares no `metadata.tools` can run commands and write files on Antigravity. It **narrows**: the omitted key's default tools `schedule`, `generate_image` and, as main agent, `send_message` (a subagent keeps it as in the probe) are no longer received. Both effects are accepted, with the rationale that this is the vendor's own "all tools" line, and that no CrewRig agent uses `schedule` or `generate_image`, nor `send_message` as a main agent. The line itself is unchanged by this acceptance; an agent that must not write declares `metadata.tools` explicitly.
41. **R41 (the key is written whichever target is selected).** A build of `--target antigravity` alone SHALL write the `tools` line, with R39 and R40 applying, exactly as `--target all` does, and the validity check of R10 SHALL still run first.
42. **R42 (the diagnostic stream and its counts).** The plain `node scripts/build-components.ts --target all` SHALL emit one Antigravity `tools-drop` line, reason `no-equivalent-on-cli`, per agent that declares `skill`, and none for an agent that declares tools without it; the lines of the other targets (R29) and the `model-drop` lines are unchanged. The counts are derived, not measured, and SHALL be re-measured at implementation. `docs/agent-profile-migration.md` (the stream-count table) and the stream assertions of `scripts/tests/agent-profile-build.test.ts`, whose line pattern admits the reason `unsupported-on-cli` for `antigravity`, SHALL state the re-measured counts and the reason `no-equivalent-on-cli`.
43. **R43 (tests).** Automated tests SHALL compare bytes of the compiled Antigravity file, as R15 does for the other emitters, and SHALL cover: each class alone; all eight classes together (`tools: [read_file, edit_file, write_file, run_command, manage_task, search_web, invoke_subagent, send_message]`); the de-duplication (`[read, search]` yields `tools: [read_file]`); the reversed source order; the absent case of R40; a source declaring only `[skill]` (the build fails with the message of R39 and writes no file); a source declaring `[read, skill]` (one `tools-drop` line with declared `skill`, line `tools: [read_file]`); and the `--target antigravity` alone case of R41. The names SHALL be pinned literally in the expectations, and the four registry-accepted names with no effect of R37 SHALL be asserted absent from every output. The cases SHALL run on fixture agents written into a throwaway tree, never on a shipped agent, and SHALL be hermetic: no live CLI, no model call, no network (R15 and R27 hold). The tests whose expectation encodes the absence of a `tools` key or the `unsupported-on-cli` reason for Antigravity SHALL be updated, including `scripts/tests/agent-profile-build.test.ts` and the Antigravity emitter and committed-output suites.
44. **R44 (what stays unemitted).** The Antigravity emitter SHALL keep writing no `mainAgent`, no `subagent` and no `inheritCustomizations` key; the vendor defaults of the probe (an omitted `subagent` or `mainAgent` behaves as `true`) make that safe. The vendor guide recommends `subagent: true` and `mainAgent: false` for migrated subagents; whether CrewRig should emit them is not decided here (Open questions).
45. **R45 (docs and CLI matrix).** The Antigravity cell of row 4c in `docs/cli-matrix/rows/4c.md` SHALL lift the former `[GAP-confirmation]` on the Antigravity `tools` allowlist and SHALL record: the mapping of R37 with the grounding of the vendor guide and of the probe; the silent-acceptance trap (`grep_search`, `find_by_name`, `list_dir` and `read_url_content` pass the registry check and reach the model as nothing, so a name that the registry accepts is not proof that it works); the narrowing of `search` and of the `web` fetch half to `read_file` and `search_web`; the all-tools default line of R40; the drop of `skill`; and the version `agy` 1.5.9 and the date 2026-11-15 of the probe. The two Antigravity entries of `docs/cli-matrix/parity-gaps.md` (the `[GAP-confirmation]` entry on the Antigravity `tools` allowlist, and the `[GAP, intentional]` entry on the compiled agent shape) SHALL be updated: the first becomes a record of the lifted gap with its residual risk of R46, and the second no longer says that no tool restriction is emitted nor that every compiled agent is read-only; the entry of `skill` and `message` on Copilot CLI is unchanged. `docs/cli-matrix.md` SHALL be regenerated (`task cli-matrix:build`, checked by `task cli-matrix:check`). The documentation sweep SHALL cover every statement that R38 and R40 make false, at least: `artifacts/FORMAT.md` (a source that declares nothing gets no `tools` key on any CLI); `docs/authoring.md` (the same claim, and the Antigravity omission); `docs/cli-matrix/rows/4c.md` (the Antigravity file carries `name`, `description` and the `metadata` block only); `docs/cli-matrix/rows/4.md` (the same shape claim for the compiled agent); and `docs/agent-profile-migration.md` (the Antigravity file without `tools`). Row 4 (`docs/cli-matrix/rows/4.md`) is explicitly in scope: `task cli-matrix:check` only compares the generated `docs/cli-matrix.md` with its row sources and does not catch a stale row, so a stale row 4 would pass the check, and the implementer SHALL grep the repository for the old claims rather than rely on that check. The `tools-drop` comment and the header of `scripts/lib/build-components/emit-agent-antigravity.ts` SHALL stop saying that no key is written.
46. **R46 (compiled outputs, versions, and the residual risk).** Every compiled `.agents/agents/*.md` changes (the line of R38 or R40), so the committed dist outputs SHALL be rebuilt and committed in the implementation PR, and the committed-output check SHALL pass. No `AGENT.md` source is edited, so no `metadata.provenance.version` is bumped and `scripts/check-skill-versions.ts` has nothing to flag. The residual risk SHALL be named in the implementation PR body and in the record of R45: the mapping is pinned to `agy` 1.5.9. A future rename of a tool would fail loudly, because the registry check refuses an unknown name at agent start (`unknown component: tool "<name>" not found in registry`, as main agent in seconds and as subagent), whereas a name that becomes a silent no-op, as the four names of R37 are today, would not fail and would silently narrow an agent. Lifting that risk means re-probing the table of R37 on each Antigravity CLI bump; no automatic check is added by this spec. The risk of R27 of `specs/0053-antigravity-build-pipeline.md` (a compiled agent that cannot write) is closed by this spec for every agent that declares `edit` and `execute`.

### Per-agent declaration

Each row was checked against the agent body and the skill it activates (line numbers are in the files on `main` at the time of writing). A row with no classes is an agent that runs a command, which R17 excluded from an allowlist at that time; it kept its behavior in that change.

| Agent | Classes | Evidence |
|---|---|---|
| `security` | `read`, `search`, `web` | Findings, not patches (`AGENT.md`:24-26). Dependency audit reads the changelog and queries the GitHub Security Advisory database (`security/SKILL.md`:113-115), a fetch. No command is prescribed. |
| `seo-specialist` | `read`, `search`, `web` | Checks that sitemap entries answer 200 and that links have no redirect chain over one hop (`AGENT.md`:97, 105) on built files or a deployed URL, fetches. Forbidden to run audit tools (:152-153). The body is amended (R20) to drop the local server. |
| `architect` | none | Runs `wc -c` and `sed` measurements (`architect/SKILL.md`:96-110), opens the RFC issue with `gh` (:138) and writes the ADR file (:137): `execute` and `edit`, excluded by R17. |
| `accessibility-auditor` | none | Runs `@axe-core/cli` and Lighthouse (`AGENT.md`:44-50): `execute`, excluded by R17. |
| `ci-debugger` | none | `gh run view <id> --log-failed` (`AGENT.md`:59-61), `actionlint` (:236-240), `node scripts/simulate-job.ts` (:323-327): `execute`. |
| `harness-curator` | none | Runs `node scripts/curate.ts` and `task harness-curate` and opens issues with `gh issue create` (`harness-curator/SKILL.md`:60-63, 128-133): `execute`. |
| `pr-reviewer` | none | `gh pr diff`, `gh pr review`, `scripts/check-comment-size.ts` (`AGENT.md`:42-54, 87): `execute`; and `SendMessage` (:57-62), which no class covers (R19). |

## Scenarios

**Scenario:** the model is a frontmatter key on the Claude surface

```text
Given the mapping with its guard recorded directed and both terms holding false
When  node scripts/build-components.ts runs
Then  .claude/agents/security.md carries "model: sonnet" after description
And   its description does not contain "Run this agent on"
And   .agents/agents/security.md still carries that sentence
And   no line of the build's stream names guard-withheld
```

**Scenario:** an agent without a declaration is unchanged apart from the model

```text
Given an agent source with a model profile and no metadata.tools
When  it is built for all four CLIs
Then  no Claude, Copilot or Gemini file carries a tools key
And   its Gemini and Copilot files are byte-identical to the previous build
And   its Claude file differs by the added model line and the removed sentence only
And   its Antigravity file differs from the previous build by the all-tools line of R40 only
```

**Scenario:** one declaration, three spellings

```text
Given an agent source declaring metadata.tools: [read, search, web]
When  it is built
Then  the Claude file carries "tools: Read, Grep, Glob, WebFetch, WebSearch"
And   the Copilot file carries "tools: [read, search, web]"
And   the Gemini file carries "tools: [read_file, read_many_files, list_directory, grep_search, glob, web_fetch, google_web_search]"
And   the Antigravity file carries "tools: [read_file, search_web]" and the stream carries no tools-drop line for it
```

**Scenario:** a declaration the build cannot map stops the build

```text
Given an agent source declaring metadata.tools: [shell]
When  the build runs, for any target selection
Then  it exits non-zero naming the file, the key, the value "shell" and the six classes
And   no agent file with a guessed tool name is written
```

**Scenario:** the agent class alone has no Gemini name

```text
Given an agent source declaring metadata.tools: [agent]
When  the build runs for Gemini CLI
Then  it exits non-zero rather than writing an empty tools list
And   with metadata.tools: [read, agent] the Gemini file lists the read names only and the stream carries a tools-drop line with reason no-equivalent-on-cli
```

**Scenario:** an editing agent's allowlist must name skill

```text
Given an AGENT.md under artifacts/core declaring metadata.tools: [read, execute]
When  node scripts/check-component-metadata-keys.ts runs
Then  it exits 1 naming the file and the class skill
And   with metadata.tools: [read, execute, skill, message] it exits 0
And   with metadata.tools: [read, search, web] it exits 0
And   a fixture agent in a throwaway tree declaring [read, execute, edit] builds for all four CLIs, the Gemini file listing run_shell_command, write_file and replace
```

**Scenario:** the key is refused where it does not belong

```text
Given a SKILL.md source under artifacts/core carrying metadata.tools
When  node scripts/check-component-metadata-keys.ts runs
Then  it exits 1 naming the file and the key
```

**Scenario:** a guard that disagrees with its terms is refused

```text
Given a Claude mapping with guard.state directed and one term holding true
When  node scripts/check-model-mappings.ts runs
Then  it exits 1 with rule A23
```

**Scenario:** an adopter on a bring-your-own-key provider re-withholds

```text
Given an organization mapping setting guard.state withheld and the term copilot-reader-fails-on-unserved-model to holds true
When  the build runs
Then  the mapping in force passes the checker
And   no .claude/agents file carries a model key and each description keeps the sentence "Run this agent on the <model> model."
And   each unedited core agent's Claude file is byte-identical to its pre-change content
And   the stream carries one model-note ... guard-withheld line per agent
```

**Scenario:** the CI budget holds

```text
Given the change is complete
When  node scripts/check-ci-parity.ts and the ci-shrink-report test run
Then  both pass and the three CI surfaces total no more than the ceiling of spec 0287 R13
```

**Scenario:** the new classes in vocabulary order

```text
Given an agent source declaring metadata.tools: [message, skill, edit]
When  the component build runs for all four CLIs
Then  the Claude file carries "tools: Edit, Write, Skill, SendMessage"
And   the Gemini file carries "tools: [write_file, replace, activate_skill]" and the stream carries one tools-drop line for message with reason no-equivalent-on-cli
And   the Copilot file carries "tools: [edit]" and the stream carries one tools-drop line for skill, message with reason no-equivalent-on-cli
And   the Antigravity file carries "tools: [edit_file, write_file, send_message]" and the stream carries one tools-drop line for skill with reason no-equivalent-on-cli
```

**Scenario:** a declaration that leaves no tool on a CLI

```text
Given an agent source declaring metadata.tools: [skill, message]
When  the component build runs for the copilot target
Then  it exits non-zero, naming the file, the key and the declared classes, rather than writing an empty tools list
And   for the gemini target it writes "tools: [activate_skill]" and one tools-drop line for message
```

**Scenario:** the refusal names eight classes

```text
Given an agent source declaring metadata.tools: [shell]
When  the component build runs
Then  it fails naming the file, the key, the value shell and the admitted classes read, search, edit, execute, web, agent, skill, message
```

**Scenario:** no shipped agent changes

```text
Given the sources of the shipped agents unchanged
When  node scripts/build-components.ts --check runs
Then  it passes and no metadata.provenance.version differs from main
```

**Scenario:** Claude Code architect, effort carried by frontmatter only

```text
Given the guard is directed on the Claude Code mapping
And   the architect agent declares intelligence high and reasoning medium, resolving to model opus
When  the component build runs for the claude target
Then  the architect file carries "model: opus" and "effort: medium"
And   its description contains neither "Run this agent on the opus model." nor "Give its work medium reasoning effort."
```

**Scenario:** a withheld guard keeps both sentences

```text
Given an organization mapping sets guard.state withheld and the term copilot-reader-fails-on-unserved-model to holds true
And   an agent declares a model and a reasoning of medium
When  the component build runs for the claude target
Then  the file carries no model: key and carries "effort: medium"
And   the description keeps "Run this agent on the <model> model." and "Give its work medium reasoning effort."
And   the stream carries one model-note line with reason guard-withheld, as before
And   the whole file is byte-identical to the pre-change build
```

**Scenario:** Antigravity is unchanged

```text
Given an agent declares a model and a reasoning of medium
When  the component build runs for the antigravity target
Then  the description carries both the model sentence and "Give its work medium reasoning effort."
And   the file is byte-identical to the build before this change, but for the tools line of R38 or R40
```

**Scenario:** a reasoning value the resolver drops appears on no surface

```text
Given the guard is directed on the Claude Code mapping
And   an agent declares reasoning none, a rung the effort key does not map
When  the component build runs for the claude target
Then  the file carries no effort: key
And   the description carries no reasoning sentence
And   the stream carries the same out-of-range-for-target diagnostic as before
And   the model sentence is still absent when the model: key carries the model
```

**Scenario:** each class maps to its names, in vocabulary order, once

```text
Given a throwaway tree with an agent declaring metadata.tools [message, execute, search, read, edit, web, agent]
When  the component build runs for the antigravity target
Then  the file's frontmatter is name, description, tools, metadata, in that order
And   the tools line is "tools: [read_file, edit_file, write_file, run_command, manage_task, search_web, invoke_subagent, send_message]"
And   read_file appears once although read and search both map to it
And   the file contains none of grep_search, find_by_name, list_dir and read_url_content
And   the stream carries no tools-drop line for the agent
```

**Scenario:** a class with no Antigravity name is dropped, and said

```text
Given a throwaway tree with an agent declaring metadata.tools [read, skill]
When  the component build runs for the antigravity target
Then  the file carries "tools: [read_file]"
And   the stream and the --diagnostics file carry one line "tools-drop<TAB><agent><TAB>antigravity<TAB>metadata.tools<TAB>skill<TAB>no-equivalent-on-cli"
And   the stream carries no line with the reason unsupported-on-cli for that agent
```

**Scenario:** omitting the only class leaves no name

```text
Given a throwaway tree with an agent declaring metadata.tools [skill]
When  the component build runs for the antigravity target
Then  the build fails with status 1
And   the error names the source file, the key metadata.tools, the value skill and Antigravity CLI
And   no .agents/agents/<agent>.md is written and no empty tools list appears anywhere
```

**Scenario:** an agent without metadata.tools gets the vendor's all-tools line

```text
Given a throwaway tree with an agent that declares no metadata.tools
When  the component build runs with --target antigravity alone
Then  the file carries "tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]" between description and metadata
And   the stream carries no tools-drop line for the agent
And   the Claude Code, Copilot CLI and Gemini CLI files of the same agent are byte-identical to the build before this change
```

**Scenario:** the stream counts after the change

```text
Given the real tree, where some agents declare skill and others declare tools without it
When  a plain build runs with --target all
Then  the stream carries one tools-drop line for antigravity per agent that declares skill, each with the reason no-equivalent-on-cli, and none for an agent without skill
And   the counts documented in docs/agent-profile-migration.md and asserted in agent-profile-build.test.ts state the re-measured total
```

## Out of scope

- `effort`, `maxTurns`, `isolation`, `memory` and `skills` preload on agents (epic 1856).
- Verifying the guard against a bring-your-own-key provider, or against an account on which Claude models are served; R4 records the residual risk and R5 gives adopters the way out.
- An allowlist that omits `skill` for an agent with `edit` or `execute` (R17), a denylist, and the choice of which agents declare the new classes (R31): this spec delivers the vocabulary, the emitters, the docs and the tests only.
- A denylist form (`disallowedTools`): Gemini CLI and Copilot CLI offer allowlists only, and a Claude-only denylist would leave Copilot readers of the shared directory unrestricted.
- Editing any `description` (the `ci-debugger` "and fixing" wording stays), and adding a friction paragraph to `ci-debugger`.
- Running a live CLI or model to prove the emitted names (R27).
- Re-recording the frozen shell-oracle goldens by hand.
- The shell-oracle goldens under `scripts/tests/fixtures/model-resolve-oracle/` are untouched: they are frozen shell output that the host cannot re-record, and R25 already forbids a hand edit.
- The frozen conformance corpus: apart from two cases it declares no reasoning item, so its outcomes do not change. The two cases that declare reasoning under a directed guard, `M7_directed#0` and the organization case `xo_guard-id#0`, become documented deviations from their frozen expected output (the reasoning sentence leaves the guidance prose, `effort:` stays); their goldens are untouched and no golden is edited by hand.
- Spec 0197 and its deltas are not edited (the supersession is by this spec, as in R6); a parallel delta of 0197 (issue #2040) is a separate change.
- The Antigravity reasoning-rung substitution, the `none` rung's projection and the `effort` domain.
- Any new frontmatter key, any change to the guard state or terms, and any change to the model sentence rule of R2.
- Emitting `mainAgent`, `subagent` or `inheritCustomizations` on Antigravity (R44); the vendor guide's recommendation is an open question.
- Any change to the Claude Code, Copilot CLI or Gemini CLI emitters, to the vocabulary of eight classes, to R10 or to the checker (R17).
- Declaring or editing `metadata.tools` on any agent source, and any version bump of a shipped component (R46).
- A dedicated Antigravity name for `search`, for fetching a URL or for listing a directory: none reaches the model on `agy` 1.5.9 (R37). A later CLI version that adds one needs its own probe and its own amendment.
- An automatic guard that re-probes the table on a CLI bump (R46 names the manual re-probe only).
- The Antigravity setup scripts and the extension-plugin packaging, which copy compiled agents as they are.
- Running `agy` in any test: the tests are hermetic (R43).

## Open questions

Decisions taken at the user gate, recorded so no `spec`-class finding re-opens them:

- Bring-your-own-key risk: accepted; the rollback is in R4.
- `pr-reviewer`: no allowlist; only the dead `claude.allowed-tools` is removed (R19).
- `architect`: no behavior change; it keeps writing ADR and RFC files (R17, R20).
- `seo-specialist`: no `execute`; it audits built files or a deployed URL, and its body says so (R20).
- Scope of the allowlist: any agent that declares one (R17), which reverses for editing agents that name `skill` the departure from issue 1851 item 3.
- Copilot warning (decision, conditional): the maintainer accepts the stderr warning that Copilot printed for `model: sonnet` in `.claude/agents/` only if it fires when an agent is invoked. The probe in issue 1851 records the warning on the runs that used the agent and says nothing about Copilot startup or agent discovery, so the evidence does not establish that it fires on invocation only.

Open point, to confirm before PLAN opens: does the Copilot warning fire only when one of the agents is invoked, or also at Copilot startup or discovery, once per agent? If it fires at startup, the acceptance above does not hold and the rollback of R4 applies.

- [AUTO-PARKED] Should the Antigravity emitter write `subagent: true` and `mainAgent: false`, as the vendor guide recommends for migrated Claude Code subagents? The probe shows that omitted keys behave as `true`, so every compiled agent is both invocable as a subagent and selectable through `agy --agent`; `mainAgent: false` would remove the second route (`agy --agent <name>` exits with `unknown agent`), a behaviour change for any user who starts a session as `developer`. R44 leaves both keys unemitted; the owner decides in the spec PR whether a later amendment emits them.
