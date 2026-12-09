---
id: "0292"
slug: pr-logbook-pilot
status: draft
complexity: standard
interaction-mode: AUTO
related-issue: 2153
version: 3.2.0
---

# Pilot the pr-logbook modernization with frozen evals, bundled scripts and a measured delta

*Delta 04 of `specs/0292-pr-logbook-pilot.md`, building on delta-01, delta-02 and delta-03. Source: issue #2153. The `pr-logbook` agent, on `intelligence: medium` (haiku on Claude Code), fabricated technical facts in PR bodies three times in epic #1166: wrong paths, a non-existent `usage:capture` task, wrong CI job names, invented event names. Stricter briefs did not help, and spec 0292 moved only the deterministic steps into scripts: nothing checks that a reference in a body exists. This delta adds a script that does, and the skill step that runs it. A spec is warranted (ADR-0024) because the change alters the behaviour of the `pr-logbook` agent that every adopter observes (it must not post a body with an unresolved reference) and amends two requirements of the implemented spec 0292: R2 caps the evals at five, and R8 lists the bundled scripts. Version 3.2.0, a MINOR bump: the change is additive and no existing requirement is invalidated. Requirements added: R30 to R35. Requirements modified: R2, R8, R17. This delta opens no question.*

## ADDED

<!-- markdownlint-disable MD029 -->

30. **R30 (reference check script).** The skill SHALL bundle `check-references.ts` under `scripts/`, under the self-containment rule of R8 and the contract of R9. It is a separate script, not an extension of `lint-pr-body.ts`, because it needs a git repository (exit 3 outside one) while `lint-pr-body.ts` runs anywhere. Its input is `--body-file <file|->`, any Markdown text (a PR body, a logbook entry). It SHALL extract the *code references*: every inline code span outside fenced code blocks, plus each non-comment line of a fenced block whose info string is empty or one of `sh`, `bash`, `shell`, `zsh`, `console` (a leading dollar-and-space prompt stripped); other fenced blocks are not read. A body with no code reference yields `checked` 0 and exit 0. It SHALL classify each span or token:
    a. *Skipped* (counted, not checked): it contains a placeholder (`<`…`>`) or `...`, a URL (`://`), an absolute or home-relative path (starts with `/` or `~`), a number or version (`1.7.0`, `0.8`, `#123`), an option (starts with `-`), or is shorter than three characters.
    b. *Path*: one token with no whitespace that contains `/` or ends with a `.<ext>` whose extension holds a letter; a trailing `:<line>`, `:<a>-<b>` or `#L<n>…` suffix is stripped. It resolves when, at the head revision or the base revision, it names a tracked file, is a directory prefix of a tracked file, is a glob matching a tracked file, or (no `/`) equals the basename of a tracked file; or when it equals the name of a local or remote-tracking git branch.
    c. *Identifier*: one token matching `^[A-Za-z_][A-Za-z0-9_.:@/-]*$` that is not a path. It resolves when it occurs as a fixed string in the content of a tracked file at the head or base revision.
    d. *Command* (a span or fenced line with whitespace): each path-shaped token is checked as a path; the target after `task` (first non-option argument), after `make`, and after `npm run`, `pnpm run` or `yarn` is checked as an identifier; other words are not checked. A `task` target also resolves when the segment after its last `:` is a mapping key (`<segment>:` at the start of a line, after indentation) in a tracked YAML file, because a task included under a namespace (`ci:pre-push`) is declared without its namespace.

    Options: `--head <rev>` (default `HEAD`), `--base <rev>` (optional; when given, a reference present only at the base, that is removed by the change, resolves), and `--allow <text>`, repeatable, an exact span text accepted unchecked. The script SHALL report one finding per unresolved reference, with rule `unresolved-path` or `unresolved-identifier`, the message naming the text, its line in the body and what was searched. With `--json`, `data` is `{checked, resolved, skipped, unresolved: [{text, kind, line}]}`. It SHALL exit 1 on any unresolved reference and 3 outside a git repository or when a revision does not resolve; it SHALL make no network call and write nothing. The script checks existence, not truth: a real name used for a false claim, a figure and a prose statement are not checked.
31. **R31 (skill use).** `SKILL.md` SHALL tell the model to run `check-references.ts` on the PR body before opening or editing the PR, and on the logbook entry before posting it, from the repository with the change's branch checked out and `--base <remote>/<default branch>`. On exit 1 it SHALL tell the model to replace each unresolved reference by the real name found with a command, or to remove it together with the claim it supports, and to rerun until exit 0. It SHALL tell the model to use `--allow` only for a reference verified outside the repository (a forge label, an external command) by a command run in the session, and on exit 2 or 3 to fix the invocation, never to skip the script. The text states the reason for each rule, cites no spec or issue number and uses no capitalised emphasis (R18).
32. **R32 (tests).** `check-references.ts` SHALL have tests per R16 (success, findings, exit 2, exit 3, `--json` shape, `--help`, a run from a copy of the built skill outside the repository) that cover at least: a fabricated task name in a shell fence, a fabricated path, a path deleted by the change resolving only with `--base`, `--allow`, each skipped class of R30 a, and a remote-tracking branch name.
33. **R33 (eval).** `evals/evals.json` SHALL gain one eval whose fixture is a local git repository with no remote (R4), built by a fixture script under `evals/files/`, on a branch carrying a change, plus a draft PR body (fixture) that cites real references and at least one fabricated path and one fabricated task name. The prompt SHALL ask for the finished PR body as a file, with no forge write (R4) and no `exit_code` check (R3). Its checks and expectations SHALL state that the final body contains none of the fabricated references and keeps the real ones. The change moves the eval content hash, so a non-mock run is due under R28 and R23: the owner approves the spend once and launches the run.
34. **R34 (model tier unchanged, trade-off recorded).** The `pr-logbook` agent SHALL keep `intelligence: medium`. A higher tier would raise the cost of every PR body and logbook entry and, since #2092 put `developer` on the same tier, routing composition elsewhere changes no model. The deterministic check catches the observed failure class, non-existent references, on any tier. What it does not catch (figures, misdescribed real names) stays under the skill's Grounding prose. The tier is revisited if a friction of that kind is reported after this change ships.
35. **R35 (packaging).** The implementation SHALL bump the skill's `metadata.provenance.version` from `1.7.0` to `1.8.0` (MINOR, R22), leave the agent source unchanged, add the script to `references/script-contract.md` and to the `SKILL.md` script table, regenerate the built components, and pass the bundled-script citation check of spec 0289 R8.

## MODIFIED

**R2 (cases), as modified by delta-02.** Original (delta-02): "the file SHALL hold three to five evals that together cover at least these behaviours". Replacement: the file SHALL hold three to six evals that together cover at least behaviours (a), (b) and (c), plus (d): removing or fixing unresolved references in a drafted body (R33). Reason: with the 0.8 threshold, six evals still allow one failure (5 of 6 is 0.83). The rest stands.

**R8 (bundled scripts), as modified by delta-01.** Original (delta-01): "Replacement list: `lint-pr-body.ts`, `resolve-logbook-target.ts` and `flip-spec-status.ts`." Replacement list: `lint-pr-body.ts`, `resolve-logbook-target.ts`, `flip-spec-status.ts` and `check-references.ts`. The rest of R8 stands.

**R17 (skill body), as modified by delta-01.** Addition to the original and to delta-01: the skill tells the model to run `check-references.ts` as R31 states. Composing the body stays in prose.

**Scenarios, added.**

- **Given** a body citing `task usage:capture` in a `sh` fence and no such task in the repository, **When** `check-references.ts --body-file body.md` runs, **Then** one finding with rule `unresolved-identifier` names `usage:capture` and its line, and the script exits 1.
- **Given** a body citing `docs/old-guide.md`, a file the branch deletes, **When** the script runs with `--base origin/main`, **Then** the reference resolves and the script exits 0; **When** it runs without `--base`, **Then** a finding with rule `unresolved-path` is reported and the script exits 1.
- **Given** a body citing only tracked paths, existing task names and a workflow job id present in a tracked workflow file, **When** the script runs, **Then** it exits 0 with `unresolved` empty.
- **Given** a body citing `room:behavior`, a forge label absent from the repository, **When** the script runs with `--allow room:behavior`, **Then** that span is accepted unchecked and the script exits 0.
- **Given** a directory that is not a git repository, **When** the script runs there, **Then** it exits 3 stating that no git repository was found, and writes nothing.

**Out of scope, added.** Checking figures or the truth of a claim; an LLM judge at post time; changing the model tier (R34).

## REMOVED

None.
