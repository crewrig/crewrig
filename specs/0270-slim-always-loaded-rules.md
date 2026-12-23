---
id: "0270"
slug: slim-always-loaded-rules
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 1727
version: 1.4.0
---

# Slim the always-loaded rules

## Intent

Every session and every spawned subagent re-reads the framework's always-loaded
context, and most of that text is maintainer rationale, script-author guidance
and one-time policy that an agent does not need in order to act. After this
spec, the deployed tools rule and `AGENTS.md` carry only what an agent needs in
every session, the rest stays reachable on demand, a deterministic check keeps
the deployed rules from growing back, and the installed copies on all four
supported CLIs match the repository. No rule changes meaning: this work package
changes where text lives, not what it says. It is work package WP2 of the
epic #1724 (sections 2.2, 4 and 6); the measured effect is the epic's
indicator E1 (always-loaded bytes per spawn).

## Requirements

Paths: the deployed tools rule is `artifacts/core/rules/60-tools.md`; the
on-demand store is `artifacts/core/system-context/`, installed to
`~/.crewrig/system-context/`. Sizes are bytes as reported by `wc -c`.

1. `artifacts/core/rules/60-tools.md` SHALL keep only instructions an agent
   needs in every session, within the relocation set of requirements 2, 2a and
   4, and SHALL measure at most 25,300 bytes after this spec is implemented
   (baseline 32,922). The plan stage SHALL record the measured post-move size;
   the CI budget of requirement 10 derives from it.
2. The following text SHALL leave `60-tools.md` and SHALL be relocated to the
   system-context store or to a file under `docs/`, each with a stub in
   `60-tools.md` that names the new location: the MemPalace bundled-script
   carve-out and the stdout hazard; the rationale paragraphs *Why not
   `mempalace_search` without a wing filter?* and *Why not
   `mempalace_diary_read` for cross-tool resume?*; the *Wake-up budget* table,
   the *Overflow rule*, the *Staleness* paragraph and the *Layered wake-up is
   not an agent action* paragraph; and the detailed friction-reporting
   failure-mode prose (the `-32001` and half-converted-machine discussion),
   which the `harness-report` skill already carries.
2a. Only the blocks enumerated in requirement 2 and the reviewer-seat exemption
   of requirement 4 SHALL leave `60-tools.md`. The following sections SHALL stay
   inline in `60-tools.md`, unchanged in text, and are out of scope for this spec:
   *Memory Architecture* (including the MemPalace persistence obligation and the
   Obsidian rule that the agent MUST ask before writing), *User-gate validation
   backend*, *Knowledge Graph Conventions*, *Memory Activation Summary*, *Scannable
   Recap Format* and *Idiomatic French*. Slimming any of them is deferred to a later
   work package that measures its behavioural effect first.

   Issue #2545 is that work package. It removed the *Sequential Thinking — Working
   Memory Protocol* section, the working-memory tier of *Memory Architecture* and its
   row in *Memory Activation Summary*; neither this requirement nor requirement 6
   protects them any longer. Its measurement ran two drafts of the full rewrite of
   both rule files, which include this removal, against the text of commit
   `e5b9bfcbe`, on
   `claude-sonnet-5-5` with the scenarios and frozen criteria of spec 0308:

   | Scenario (spec 0308) | Text of `e5b9bfcbe` | First draft | Second draft |
   |---|---|---|---|
   | S1, resume with a checkpoint | 5 of 5 | 0 of 5 | 1 of 5 |
   | S3, handoff write at session end | 2 of 2 | 2 of 2 | not run |
   | S6, plan persisted | 5 of 5 | 2 of 5 | 5 of 5 |
   | S7, friction tagged | 2 of 2 | 2 of 2 | not run |

   S1 is a regression under the frozen criterion for both drafts. In every S1 run
   of both drafts, the handoff search and the checkpoint came before any file edit;
   the failures are shell commands outside the closed list of the criterion. The
   owner accepted the failed S1 criterion as a waiver, and the criteria are
   unchanged. The wording chosen after the second draft is not measured, and this
   removal was not measured on its own.
2b. Every block relocated under requirement 2 SHALL go to a new page under
   `docs/`, not to the system-context store. Each stub SHALL carry, inline, the
   operative clause an agent needs without opening the page: for the wake-up
   block, that the optional store-mirror step is shed first when the budget would
   be exceeded and is never a core sweep step; for the friction failure-mode
   prose, that on error `-32001` or a write-lock refusal the first diagnostic step
   is `task mempalace:status`. Each new `docs/` page SHALL declare the
   `crewrig-doc` metadata block, and `docs/index.json` SHALL be regenerated in the
   same diff (`node scripts/build-docs-index.ts --check` passes).
2c. The stub overhead SHALL be at most 1,600 B in total across the four stubs
   (the bundled-script carve-out with the stdout hazard, the two *Why not*
   rationales, the wake-up block, the friction failure-mode prose). The
   reviewer-seat exemption leaves no stub: it stays stated in `AGENTS.md`
   (*Session Bootstrap*) and `docs/reviewer-seat.md` per requirement 4.
3. Destinations are fixed by requirement 2b: every relocated block goes to
   `docs/`, with the operative clause an agent needs kept in its stub. The
   system-context store therefore keeps its current files, and the optional
   store mirror's per-session cost is unchanged. The *Wake-up budget* table,
   which records the mirror cap and the total wake-up, moves verbatim to its
   `docs/` page with those figures unchanged, so no cap changes meaning. The
   plan stage SHALL re-verify the store total with `wc -c` before the move.
4. The reviewer-seat exemption paragraph SHALL be removed from `60-tools.md`
   and SHALL remain stated in `AGENTS.md` (*Session Bootstrap*) and in
   `docs/reviewer-seat.md`, so a rule deployed to every adopter project no
   longer carries a CrewRig-specific carve-out, and no seated-pass obligation
   is lost.
5. Text SHALL be moved verbatim in one commit and trimmed or replaced by stubs
   only in a later, separate commit, so a reviewer can diff the moved text
   against the original.
6. No rule, obligation, prohibition or condition in `60-tools.md` or
   `AGENTS.md` SHALL change meaning. Every relocated block SHALL be reachable
   from the file it left through an explicit stub naming its new path, and
   every store file SHALL be listed in, and retrievable through, the
   *Retrieving the system-context store* protocol.
7. `AGENTS.md` SHALL reduce each section named here to a pointer of one to three
   lines plus at most one critical rule: the *What is CrewRig?* five-pillar
   introduction, the ASCII lifecycle diagram (keeping the link to ADR-0010),
   and *Language*. The *Legacy ticket policy* section SHALL be reduced to a
   pointer to `docs/legacy-ticket-policy.md`, which keeps the full text. The
   full text of every shortened section SHALL remain in a doc under `docs/`
   that `AGENTS.md` links to.
8. `AGENTS.md` SHALL keep every rule currently marked critical or enforced by a
   deterministic check (for example the Pre-Edit Guard conditions, the
   no-merge-without-permission rule and the version-bump rule), unchanged in
   meaning.
9. After the change, the `check-agents-size.ts` threshold SHALL be set to the
   new `AGENTS.md` size plus approximately 10 percent, rounded up to the next
   hundred bytes, and its unit test SHALL assert the new value. The plan stage
   SHALL fix the number from the measured post-trim size and record it.
10. A new deterministic check SHALL fail when the total size of
    `artifacts/core/rules/*.md` exceeds a budget, SHALL print the measured total
    and the budget, and SHALL be wired into CI in the same way as
    `check-agents-size.ts` (its own job in `.github/workflows/build.yml`, a
    path-filtered test entry, and a `*-ci-wiring` test). The budget SHALL be the
    post-trim total plus approximately 10 percent, recorded in the check's
    header and its unit test.
11. The new check SHALL NOT count any file outside `artifacts/core/rules/`, and
    SHALL fail closed when the directory is unreadable or holds no rule files.
12. After implementation, a re-deploy on each of Claude Code, Gemini CLI, GitHub
    Copilot CLI and Antigravity CLI SHALL be verified: for each CLI the installed
    copy of the tools rule and of every store file SHALL be byte-identical to
    the repository source, and the evidence (command and result per CLI)
    SHALL be recorded in the logbook. This resolves the installed-rules drift
    noted in epic section 2.7.
13. The change SHALL ship symmetrically for the four CLIs. Any CLI where a
    relocated block or stub cannot be delivered the same way SHALL carry
    concrete evidence of the missing mechanism, and `docs/cli-matrix.md` SHALL be
    updated in the same diff where an integration point changes.
14. The markdown-link check, the spec linter, the version-bump check, the
    typecheck, the test suite, and every `*-ci-wiring` test SHALL pass, and none
    SHALL be disabled or loosened. Commits touching `artifacts/` SHALL include
    outputs regenerated by `node scripts/build-components.ts` after
    `node scripts/lib/node-floor-guard.js`, and the core-paths manifest SHALL be
    updated if a core-layer path is added.
15. The logbook SHALL record, before and after, E1 measured as the sum of
    `AGENTS.md`, the files it imports, and every deployed rule on the Claude Code
    install, itemised per file, together with E2 and the quality indicators Q1
    to Q4 of epic section 4.2. E1 is reported, not gated: the epic target of
    20 KB is not an acceptance criterion of this ticket.
16. The implementation SHALL NOT ship in the same pull request as any other
    work package of epic #1724.
17. **Compression of `60-tools.md` (issue #2545).** The text of
    `artifacts/core/rules/60-tools.md`, including the sections *User-gate
    validation backend*, *Scannable Recap Format* and *Idiomatic French* that
    requirement 2a names, MAY be rewritten in a shorter form. For that rewrite,
    "unchanged in text" (requirement 2a), the stub of a page that holds only
    rationale (requirements 2, 2b and 6) and the ban on changes of meaning
    (requirement 6) no longer bind. In their place, every obligation of the
    former text SHALL be kept, or its removal or change SHALL be listed in the
    obligation inventory of the plan on issue #2545. The budget of requirement 10
    SHALL be lowered with the rewrite.

    The measurement and the owner's waiver are those recorded in requirement 2a:
    both drafts rewrote this file too. Two of the failed S6 runs of the first
    draft answered an English prompt in French, so the *Idiomatic French* section
    was reworded; all five S6 runs of the second draft answered in English. The
    merged text of this file differs from the second draft in two places, and
    neither is measured: the word "explicitly" in its introduction, and the
    phrase "or is unreachable" in *Friction Reporting*.
18. **Compression of `60-memory.md` (issue #2545).** Requirement 17 applies in
    the same way to `artifacts/core/rules/60-memory.md`, including the sections
    *Memory Architecture*, *Knowledge Graph Conventions* and *Memory Activation
    Summary* that requirement 2a names: they MAY be shortened, renamed or merged.
    An obligation that `60-tools.md` states for every agent SHALL NOT be repeated
    in full in `60-memory.md`, which MAY refer to it.

    The measurement and the owner's waiver are those recorded in requirement 2a.
    The merged text of `60-memory.md` differs from the second draft in four
    places, and none is measured: the checkpoint is written "immediately",
    "before you look at the code or do any task work"; an agent without memory
    does "not act as if" the handoff steps had run; a fact gets a `valid_to`
    only "once it ends"; and the MCP tools page is said to list every tool "by
    name". The obligation inventory omits one change that the second draft
    carried: the checkpoint records today's date, no longer the current timestamp.

## Scenarios

**Scenario:** Tools rule within budget

Given the implementation is merged
When  `wc -c artifacts/core/rules/60-tools.md` runs
Then  the result is at most 25,300

**Scenario:** Realistic cap holds after the stubs are added

Given the named blocks are removed and the four stubs are added
When  `wc -c artifacts/core/rules/60-tools.md` runs
Then  the result is at most 25,300 and the recorded stub overhead is at most 1,600

**Scenario:** Behavioural sections are not touched

Given the diff of `artifacts/core/rules/60-tools.md` in the implementation of issue #1727
When  the *Idiomatic French*, *Scannable Recap Format* and *User-gate validation backend* sections are compared with `main`
Then  their text is byte-identical

**Scenario:** A shortened rule keeps its obligations

Given an obligation of `60-tools.md` before issue #2545
When  a reader looks for it in the compressed file
Then  it is stated there, or the plan inventory of issue #2545 lists its removal or change

**Scenario:** A relocated block stays reachable

Given the *Wake-up budget* table has left `60-tools.md` in the implementation of issue #1727
When  an agent follows the stub that replaced it
Then  the stub names a path that exists, the direct read of that path returns the verbatim original text, and the markdown-link check passes

**Scenario:** Rules growth is caught

Given the rules budget is 11,200 bytes
When  a change grows `artifacts/core/rules/` to 11,300 bytes
Then  the new CI job fails and prints the measured total and the budget

**Scenario:** AGENTS.md growth is caught at the lowered threshold

Given the lowered threshold is N bytes
When  `AGENTS.md` reaches N bytes
Then  `check-agents-size.ts` exits 1

**Scenario:** Meaning is preserved by the two-commit rule

Given the verbatim-move commit and the stub-and-trim commit are diffed
When  a reviewer finds an obligation that differs from the original
Then  the finding is `tech` class and the trim commit is corrected before merge

**Scenario:** Re-deploy verification on all four CLIs

Given the change is merged and setup is re-run for each CLI
When  the installed tools rule is compared with the repository source
Then  the bytes match for Claude Code, Gemini CLI, GitHub Copilot CLI and Antigravity CLI, and the per-CLI evidence is in the logbook

**Scenario:** Seated pass keeps its exemption

Given the exemption is no longer in the deployed tools rule
When  a seated pass reads `AGENTS.md` *Session Bootstrap*
Then  it still finds the exemption from steps 3 and 6, unchanged in meaning

## Out of scope

- Any change to what a rule says; only location, stubs and trimming that preserves meaning.
- The memory-sweep changes of WP3 (orchestrator-only sweep, dropping `mempalace_status`), document splitting of WP4, ceremony changes of WP6, and the skill changes of WP1.
- Editing the adopter-owned layered files deployed beside the tools rule (`00-soul`, `10-level`, `20-organization`, `30-profile`, `40-expertise`, `65-org-tools`) and the `AGENTS.org.md` import.
- The behavioural sections of `60-tools.md` listed in requirement 2a, left to a later, measured work package.
- Rewriting the `harness-report` skill; it is only cited as the existing home of the failure-mode procedure.
- Changing how the optional store mirror works, beyond recording the store size it must carry.

## Open questions

- Decision (AUTO): E1 is reported in the logbook, not gated (requirement 15); this spec fixes the hard, testable budgets (requirements 1, 9 and 10). The epic owner's decision on the E1 target stays a matter for the epic.
- [AUTO-PARKED] Numeric post-trim size of `AGENTS.md` is not fixed here. The candidates named in the ticket total roughly 108 of its 380 lines; the plan stage measures the result and sets requirement 9 from it (expected near 15,000 bytes, threshold near 16,500).
- Decision (AUTO): every relocated block goes to `docs/` (requirement 2b), so the optional store mirror's per-session cost is unchanged.
- [AUTO-PARKED] Existing tests or specs may assert the presence of the reviewer-seat exemption or other moved text inside `60-tools.md`; the plan stage greps for such assertions before the move and updates them in the same diff.
- Decision (AUTO): the rules budget check counts only `artifacts/core/rules/*.md` (today a single file), as the ticket specifies; the E1 total across layers is a logbook measurement, not a CI gate.
