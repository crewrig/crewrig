---
id: "0002"
slug: spec-author-skill
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 168
version: 2.0.0
---

# `spec-author` skill and slim agent counterpart

## Intent

An author working on a non-trivial CrewRig ticket has a single,
mode-aware authoring surface that turns their raw intent into a draft
specification file under `/specs/` conforming to `docs/spec-format.md`.
Whether the author invokes the surface explicitly, is routed to it by
the orchestrator at the start of a ticket, or re-enters it after a
`spec`-class REVIEW finding, the qualification experience is the same:
a structured interview proportioned to the chosen interaction mode, an
explicit gate on unresolved questions, and exactly one Markdown artifact
that the rest of the lifecycle can consume without rework.

## Requirements

1. The repository SHALL contain a fat skill at
   `community-config/skills/spec-author/SKILL.md` and a slim agent
   wrapper at `community-config/agents/spec-author/AGENT.md`, both
   carrying `metadata.provenance.version: 1.0.0`.
2. The skill SHALL activate on any of the following triggers: an
   explicit user invocation (e.g. `/spec`), orchestrator routing of a
   fresh ticket whose complexity tier is not `trivial`, or a
   `spec`-class REVIEW finding on a ticket that already has a parent
   spec.
3. The skill SHALL support the four interaction modes `FULL`,
   `INTERMEDIATE`, `MINIMAL`, and `AUTO`, and SHALL select the mode in
   priority order: explicit invocation flag, parent ticket's declared
   mode, framework default `INTERMEDIATE`.
4. The skill MUST conduct a mode-keyed interview: zero questions in
   `AUTO`, three questions in `MINIMAL`, six questions in
   `INTERMEDIATE`, and `INTERMEDIATE` plus per-section sign-off in
   `FULL`.
5. The skill SHALL emit or amend exactly one Markdown file per invocation:
   `/specs/<NNNN>-<slug>.md` for an original spec, or, when a parent spec
   for the ticket already exists, that parent spec amended in place (amend
   mode, ADR-0029). It SHALL NOT create a `.delta-<NN>.md` file.
6. The skill MUST allocate `<NNNN>` as the next free monotonic id
   across `/specs/`, zero-padded to four digits, computed by listing
   numbered files (excluding `_template.md`, `README.md`, and
   `*.delta-*.md`), parsing each prefix, and selecting
   `max(existing) + 1` (or `0001` when none exist), and SHALL NOT
   reuse an id from an archived or superseded spec.
7. The skill MUST populate every required frontmatter field defined in
   `docs/spec-format.md` and SHALL ensure the filename slug matches
   the frontmatter `slug` exactly.
8. The skill MUST emit the five mandatory body sections `## Intent`,
   `## Requirements`, `## Scenarios`, `## Out of scope`, and
   `## Open questions`, in that order, with heading text verbatim;
   `## Requirements` SHALL contain only lines using `SHALL` or `MUST`,
   and `## Scenarios` SHALL contain at least one happy-path and at
   least one failure-path scenario in Given/When/Then form.
9. In amend mode, the skill MUST amend the parent spec in place and MUST
   NOT create a delta-spec file or emit the `## ADDED`, `## MODIFIED`, and
   `## REMOVED` sections. The five mandatory body sections stay in their
   order, and the amendment report carries the trace of
   `docs/spec-format.md` → *Trace template*.
10. In `MINIMAL`, `INTERMEDIATE`, and `FULL` modes, the skill SHALL
    block exit while any entry in `## Open questions` is unresolved,
    until the entry is either rewritten as a requirement, scenario, or
    out-of-scope bullet, or explicitly parked with the user's recorded
    consent under the `[USER-PARKED]` prefix; in `AUTO` mode the skill
    SHALL apply the same discipline with no user round-trip, parking
    unresolved items under the `[AUTO-PARKED]` prefix.
11. The skill MUST self-validate the drafted file before writing by
    re-reading `docs/spec-format.md` and confirming locally that all
    five headings are present in order, the frontmatter parses as
    YAML, and every required field has a value of the right type.
12. The skill SHALL invoke the `harness-report` skill — rather than
    reimplement the protocol inline — whenever any of the
    spec-author-specific friction triggers fires (twice-rewritten
    intent; self-validation failure root-caused to ambiguous
    `docs/spec-format.md` wording; malformed `<NNNN>` in `/specs/`;
    more than five `[AUTO-PARKED]` items in `AUTO` mode; a repeat
    `spec`-class finding citing a question the prior interview pass
    already attempted).
13. The slim `AGENT.md` MUST delegate operational detail to the skill,
    declare the same sole deliverable (one Markdown file under
    `/specs/`), and restate the open-questions discipline; it SHALL
    NOT duplicate the interview script.
14. `AGENTS.md` SHALL contain a `#### Step 0 — spec-author (every
    non-trivial template)` subsection inserted before `#### Template
    1` in the *Standard Team Templates* section, and each of Templates
    1, 2, and 3 SHALL gain a one-line preamble immediately under its
    heading pointing back to that subsection.
15. In `MINIMAL`, `INTERMEDIATE`, and `FULL` modes, every batch of questions
    the skill emits to the user via `AskUserQuestion` (or the host CLI's
    equivalent interactive primitive) SHALL be preceded by a short prose
    paragraph that recalls the following four anchors, in this order:

    1. The originating ticket identifier (GitHub issue number or
       equivalent).
    2. The current lifecycle stage (here always `SPECS`) and the
       artifact being authored (e.g. *"amendment of spec 0002 in the implementation pull request"*).
    3. The current interview-pass position — which question of which
       mode (e.g. *"Question 4 of 6 — failure-path scenario"*).
    4. The decisions already taken in this session, summarized in one
       or two clauses (e.g. *"complexity tier already set to `small`,
       interaction mode to `INTERMEDIATE`"*).

    In addition:

    - **Acronym discipline.** Any acronym that is not part of the
      widely-used software-engineering vocabulary (examples of acronyms
      that DO need explanation at first use within the batch: `OQ` for
      *Open Question*, `R1` for *Requirement 1*, `NNNN` for the four-digit
      spec id; examples that do NOT need explanation: `PR`, `CI`, `URL`)
      SHALL be spelled out the first time it appears in a question,
      including the prose preface and every option `description` field.
    - **Description self-sufficiency.** The `description` field of each
      option in an `AskUserQuestion` call SHALL carry enough rationale for
      the user to make a decision without re-reading prior turns of the
      conversation. This is mandatory because the option `description`
      renders in a side panel disconnected from the question text and from
      any preceding chat history.

    The `AUTO` mode poses no questions and is therefore not in scope.
16. When the spec under authoring qualifies a **verification, audit, or
    sanity-check tool** whose acceptance is file-level (an `R<N>`-style
    requirement of the form *"the tool SHALL exit zero on a clean checkout"*
    or *"every generated artifact SHALL contain field X"* or any equivalent
    file-shape assertion), the `spec-author` skill SHALL execute a
    *pre-write grounding step* before writing the `## Requirements` section.
    The grounding step SHALL:

    1. Identify the **artifact class under verification** (e.g. "every built
       skill SKILL.md frontmatter", "every Gemini mirror agent file", "every
       generated bundle's `provenance` block").
    2. **Inspect at least one real instance** of that artifact class that
       currently exists in the repository under `main`. Read the file
       end-to-end (or the relevant section) with the same tools the skill
       normally uses to read repository content.
    3. **Compare the observed shape** to the requirements the skill is about
       to write. The comparison is informational: the skill cross-checks that
       the WHAT it is qualifying matches the WHAT that already lives in the
       codebase.

    - **Anomaly handling.** If the grounding inspection surfaces an anomaly
      between the spec's intended assertions and the observed artifact shape
      (a mandated field is missing, the file path is different from the
      spec's assumption, the layout diverges from the contract the spec
      implies), the skill SHALL emit a bullet into the spec's
      `## Open questions` section describing the anomaly in one line, prefixed
      with `[GROUNDING:]`. The bullet blocks skill exit in MINIMAL /
      INTERMEDIATE / FULL modes per R10's open-question discipline, forcing
      the user (or, in AUTO mode, the audit reader) to reconcile the spec with
      reality before the spec PR ships.
    - **Conforming-case silence.** If the grounding inspection confirms that
      the observed artifact shape is consistent with the requirements the skill
      is about to write, the skill SHALL NOT add any `[GROUNDING:]` bullet, any
      new section, or any other spec-level artifact reflecting the grounding
      work. The inspection is silently consumed; its only output in the
      conforming case is its absence of pushback. This keeps the spec body lean
      when grounding has nothing to flag.
    - **Mode applicability.** R16 applies to **all four interaction modes** —
      `MINIMAL`, `INTERMEDIATE`, `FULL`, and `AUTO`. The AUTO mode benefits
      especially from R16: AUTO has no interactive user round-trip to challenge
      the requirements list, so grounding inspection is the only safety net
      catching reality drift before the spec PR is opened.
    - **Out-of-scope-mode declaration.** When the spec under authoring does NOT
      qualify a verification / audit / sanity-check tool (e.g. brand-new
      component, pure documentation change, convention amendment with no
      built-artifact target), R16 SHALL NOT apply. The skill SHALL NOT
      manufacture a grounding inspection for specs that have no concrete
      artifact class to ground against — that would be ceremony with no signal.
    - **Trigger detection heuristic.** The skill SHALL classify the spec as
      in-scope for R16 when ANY of the following conditions holds for any
      drafted requirement:

      a. **Quantifier pattern.** The requirement contains *"every"* or *"each"*
         followed by a noun naming a built artifact class (e.g. *"every built
         SKILL.md frontmatter"*, *"each generated bundle"*).

      b. **File-level assertion.** The requirement asserts a property at the
         file level (an `exit zero`-style claim, a field-presence claim, a
         layout claim, or a content-shape claim).

      c. **Validation-verb on existing class.** The requirement uses a
         validation, rejection, refusal, or enforcement verb (*refuse*,
         *reject*, *validate*, *require*, *mandate*, *disallow*, *enforce*,
         *forbid*) acting on a property of an artifact class that the codebase
         already produces.

      d. **Semantic catch-all.** The drafted requirement describes the shape,
         structure, or content of a class of artifacts that the codebase already
         produces, regardless of the surface wording.

      When none of the four conditions holds, the spec is out of scope for R16.
      The skill SHALL prefer false positives (over-classifying as in-scope) over
      false negatives (missing a verification spec): grounding ceremony in an
      out-of-scope case is informational at worst, while grounding skipped in an
      in-scope case re-introduces the friction R16 exists to close.
    - **New field on existing artifact class.** When the spec mandates a field,
      attribute, or property that no instance of the artifact class currently
      exhibits on `main` (a *"new field on existing class"* case — exactly the
      PR-189 scenario that originated R16), the grounding step SHALL
      still execute against at least one real instance. The inspection's
      purpose in this case is NOT to confirm field presence (the field is by
      definition absent) but to confirm that:

      a. The artifact class genuinely exists in the codebase under the path the
         spec assumes (no typo, no stale path).

      b. The existing instances have a coherent shape into which the new field
         can be added without breaking the structure.

      The skill SHALL emit a `[GROUNDING:]` bullet under `## Open questions`
      stating explicitly that the new field is absent from every existing
      instance and naming who is responsible for the back-fill — the same
      implementation PR, a migration PR scoped in `## Out of scope`, or a
      separate follow-up ticket. This forces the back-fill-scope decision into
      the spec PR rather than deferring it to DEV time.
17. When the user's preferred language is not English (as declared by the user
    or inferred from the conversation register), the `spec-author` skill SHALL
    produce its user-facing prose — the contextualizing preface mandated by R15,
    the question text itself, the option `label` and `description` fields, and
    any inline progress messages — in **idiomatic** form in that language.
    Direct calques of English software-engineering jargon SHALL be avoided.

    - **Calque catalog.** The skill MAINTAINS the following non-exhaustive
      correspondence list, against which it self-checks before emitting any
      batch in French. Equivalent catalogs for other supported languages MAY be
      added by a later amendment of this spec; the French list is the seed.

      | English source | Calque to avoid (French) | Idiomatic French |
      |---|---|---|
      | `cold reviewer` (noun) | `cold reviewer` / `reviewer froid` | `contrôle indépendant` / `contrôleur indépendant` |
      | `verdict` (verb form *"to verdict"*) | `verdicter` / `a verdicté` | `rendre un verdict` / `trancher` / `prononcer un verdict` |
      | `to merge` (verb) | `merger` (calque) | `fusionner` |
      | `merge` (noun) | `un merge` | `une fusion` |
      | `to amend` (in the Git sense) | `amender` used as English `amend` | `modifier` / `rectifier` / *(for commits)* `corriger le commit` |
      | `in-branch` (adjective) | `en-branche` (calque) | `directement sur la branche` |
      | `pull request` (noun) | `PR` *(without first-use expansion)* | `pull-request` *(spelled out at first use)* |
      | `to spawn` (an agent) | `spawner` | `lancer` / `démarrer` |
      | `to push back` (idiomatic) | `pousser en arrière` | `contester` / `s'opposer à` |
      | `to ship` (a feature) | `shipper` | `livrer` / `publier` |

      The catalog is informational, not exhaustive. The skill is expected to
      extrapolate from the listed patterns to unlisted ones — a verb-form
      anglicism in `-er` derived from an English verb is the canonical red flag.

    - **Trigger detection.** The skill SHALL classify a session as "non-English
      preferred language" when ANY of the following holds:

      1. The user has explicitly declared a preferred language other than
         English (a configuration file, a memory record, or a direct
         conversational statement *"écris-moi en français"*, *"escríbeme en
         español"*, etc.).
      2. The user's last three messages were predominantly written in a language
         other than English.
      3. The session has previously emitted user-facing prose in a language other
         than English without correction.

      When in doubt, the skill SHALL default to producing the prose in the user's
      last-message language and apply R17 accordingly.

    - **AUTO mode applicability.** R17 applies in AUTO mode whenever AUTO emits
      any user-visible artifact in a language other than English — for example,
      a `[AUTO-PARKED]` open-question bullet addressing the user, a progress
      message logged for user review, or a logbook comment intended to be read by
      the user. AUTO is not exempt simply because no interactive question batch
      is emitted.
18. The `spec-author` skill SHALL enforce a mandatory self-check during the
    authoring phase of any specification. For each drafted requirement, the
    skill SHALL verify that the requirement explicitly answers the null/degenerate
    case and names a permitted path, rather than solely stating what is forbidden
    or describing only the happy path. If a requirement fails this check, the
    skill SHALL revise it before finalizing the draft.

## Scenarios

**Scenario:** Author invokes the skill explicitly on a fresh ticket

Given the user opens a non-trivial ticket and types `/spec --issue=421`
and `/specs/` already contains `0001-spec-format-self.md`
When  the skill runs in the default `INTERMEDIATE` mode and the user
      answers all six interview questions with no unresolved open
      questions left
Then  the skill writes `/specs/0002-<slug>.md` with `status: draft`,
      `interaction-mode: INTERMEDIATE`, `related-issue: 421`,
      `version: 1.0.0`, all five mandatory body sections present in
      order, and at least one happy-path and one failure-path scenario.

**Scenario:** Orchestrator routes a fresh non-trivial ticket through step 0

Given a fresh ticket whose complexity tier is `standard` is picked up
      by the orchestrator
When  the orchestrator follows the *Standard Team Templates* in
      `AGENTS.md`
Then  the `spec-author` skill runs as step 0 before any architect,
      developer, or tester role is spawned, and the spec PR is merged
      before the team proceeds to PLAN/DEV.

**Scenario:** Amend mode on a `spec`-class REVIEW finding

Given a merged parent spec `/specs/0042-build-dryrun.md` exists on
      `main` and the REVIEW loop has produced a `spec`-class finding
      on the implementation pull request of the same ticket
When  the skill is re-invoked by the routing engine
Then  the skill detects the parent spec, switches to amend mode,
      edits `/specs/0042-build-dryrun.md` in place on the implementation
      branch, bumps its `version`, and writes no delta file, while the
      spec on `main` is left untouched until the implementation pull
      request merges.

**Scenario:** Reviewer rejects an interview question batch with no contextualizing preface

Given the skill is running in `INTERMEDIATE` mode and is about to
      emit a question batch to the user
When  the batch is emitted without a prose preface recalling the
      ticket, the lifecycle stage, the interview-pass position, and
      the decisions already taken
Then  the cold spec-reviewer SHALL reject the resulting spec PR
and   the finding SHALL carry `class: tech` per the retroactive
      routing matrix

**Scenario:** Reviewer rejects an interview question batch with unexplained non-standard acronyms

Given the skill is running in `INTERMEDIATE` mode and is about to
      emit a question batch containing a non-standard
      software-engineering acronym at its first use within the batch
      (for example `OQ`, `R1`, `NNNN`)
When  the batch is emitted without spelling out the acronym at
      that first use, either in the question prose, in the option
      labels, or in the option `description` fields
Then  the cold spec-reviewer SHALL reject the resulting spec PR
and   the finding SHALL carry `class: tech` per the retroactive
      routing matrix

**Scenario:** Reviewer rejects an interview question batch whose option descriptions require prior-turn context to be understood

Given the skill is running in `INTERMEDIATE` mode and is about to
      emit a question batch whose options each have a `description`
      field
When  any option's `description` field references a decision,
      identifier, or concept introduced in an earlier conversation
      turn without restating it inline
Then  the cold spec-reviewer SHALL reject the resulting spec PR
and   the finding SHALL carry `class: tech` per the retroactive
      routing matrix

**Scenario:** Skill catches a built-artefact mismatch at qualification time via grounding inspection

Given the skill is authoring a spec that qualifies a verification
      tool whose drafted `R8` reads "every built SKILL.md
      frontmatter SHALL contain a `type` field"
When  the skill executes the pre-write grounding step and reads
      one real `community-config/skills/<any>/SKILL.md` frontmatter
Then  the skill SHALL detect that no `type` field exists in the
      observed file
and   the skill SHALL emit a bullet under `## Open questions`
      prefixed `[GROUNDING:]` describing the anomaly
and   skill exit SHALL block until the user or the AUTO-mode
      audit reader reconciles the requirement with reality.

**Scenario:** Reviewer rejects a verification/audit spec authored without grounding inspection

Given a spec PR is opened that qualifies a verification, audit,
      or sanity-check tool with at least one file-shape
      requirement
When  the cold spec-reviewer inspects the spec and finds no
      evidence of pre-write grounding (no `[GROUNDING:]` bullet
      under `## Open questions`, no logbook comment recording an
      inspection that confirmed conformance)
Then  the reviewer SHALL reject the spec PR
and   the finding SHALL carry `class: tech` per the retroactive
      routing matrix.

**Scenario:** Skill produces an idiomatic French interview prose in INTERMEDIATE mode

Given the skill is running in `INTERMEDIATE` mode and the user's
      preferred language is French (declared explicitly via memory
      record or inferred from the session's last messages)
When  the skill emits an interactive question batch
Then  the contextualizing preface, question text, option labels,
      and option descriptions SHALL be written in idiomatic French
and   no calque from the calque catalogue in R17 SHALL appear in
      the prose
and   the cold spec-reviewer audits the prose for idiomatic
      correctness and emits no `class: tech` finding.

**Scenario:** Reviewer rejects a French interview batch emitted with English-software-jargon calques

Given the skill is running in `INTERMEDIATE` mode with French as
      the user's preferred language
When  the emitted batch contains a calque listed in the R17
      catalogue (for example *"le cold reviewer a verdicté"*,
      *"amender en-branche"*, *"merger"* as a verb) anywhere in
      the preface, question text, option labels, or option
      descriptions
Then  the cold spec-reviewer SHALL reject the resulting spec PR
and   the finding SHALL carry `class: tech` per the retroactive
      routing matrix.

**Scenario:** Exit is blocked while an open question is unresolved

Given the skill is running in `INTERMEDIATE` mode and the user has
      answered the first five questions
When  the open-questions review surfaces an unresolved item and the
      user neither resolves it nor explicitly parks it
Then  the skill refuses to write the spec file and surfaces the
      unresolved item again on the next turn.

**Scenario:** `AUTO` mode parks unresolved gaps after the fact

Given the skill is invoked in `AUTO` mode against a ticket whose body
      leaves three behaviors unspecified
When  the skill drafts the spec end-to-end with no user round-trip
Then  the three unspecified behaviors appear in `## Open questions`
      with the `[AUTO-PARKED]` prefix and the spec is written with
      `status: draft` for the user to audit via the merged spec PR.

## Out of scope

- Build-time multi-CLI distribution of the skill and agent into
  `~/.claude/`, `~/.gemini/`, and `~/.copilot/` install paths —
  tracked in #174.
- Wiring the retroactive routing engine that re-invokes the skill on
  `spec`-class REVIEW findings — tracked in #172. The skill declares
  the activation trigger; the engine that fires it lives in #172.
- Complexity-tier selection logic beyond asking the user
  (`INTERMEDIATE`/`FULL`) or proposing a reasonable default
  (`AUTO`/`MINIMAL`) — tracked in #173.
- Plan format and plan-review protocol — tracked in #169. The skill
  produces specs, never plans.
- The spec linter that enforces the invariants listed in
  `docs/spec-format.md` → *Linting hints* — tracked in #178. The
  skill self-validates best-effort; enforcement is the linter's job.
- The dedicated spec-PR branching and ordering workflow — tracked in
  #170. The skill writes the file; the workflow that ships it is
  #170's responsibility.

## Open questions

- `[USER-PARKED]` Amendment interview depth. The skill detects amend
  mode but reuses the original interview script verbatim. Whether an
  amendment needs a constrained interview keyed to the requirement ids
  it changes is deferred until #172 wires the trigger end-to-end.
- `[USER-PARKED]` Slug collision policy. Two near-simultaneous tickets
  could converge on the same slug; the id collision policy handles
  ids but slugs are not unique-keyed. The current skill does not
  state a disambiguation rule; revisit when AUTO mode is used in
  earnest.
- `[USER-PARKED]` `/spec` activation-phrase parity across CLIs.
  Whether each CLI maps `/spec` to the skill identically is a #174
  concern; if the spelling differs the activation trigger documented
  in this spec will need an amendment of this spec.
- `[USER-PARKED]` Trivial-tier bypass enforcement. The skill states
  that trivial-tier tickets bypass it, but does not specify who
  pre-classifies the tier before the spec exists. The full tier
  engine is #173; until it lands, agents default to `standard` and
  run `spec-author` whenever in doubt.
