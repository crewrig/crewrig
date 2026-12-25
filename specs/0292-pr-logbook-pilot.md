---
id: "0292"
slug: pr-logbook-pilot
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1880
version: 3.5.0
---

# Pilot the pr-logbook modernization with frozen evals, bundled scripts and a measured delta

## Intent

The `pr-logbook` skill and its agent are rewritten along the two principles of epic #1856: the title and section rules, the choice of the logbook target and the spec status transition run as scripts bundled with the skill, while composing the body and checking executable bits stay in prose, and the prompt keeps only the judgement those scripts cannot make. The effect of the rewrite is measured, not asserted: evaluation cases ship with the rewrite in one pull request, and one run measures the rewritten skill against the pass threshold. The rewrite is kept only when that run reaches the threshold. The before/after figures, their cost and the lessons learned are published for the authoring standard (#1848) before that standard is frozen. The skill stays generic: a project whose pull-request conventions differ from CrewRig's keeps using it without editing a script.

## Requirements

1. **R1 (one implementation pull request).** The work SHALL land as one implementation pull request that adds the evaluation cases (R2 to R5), the scripts and the rewritten skill and agent (R8 to R22), and the results of R23. It needs a `metadata.provenance.version` bump because it changes the skill and agent sources (R22).
2. **R2 (cases).** `artifacts/core/skills/pr-logbook/evals/evals.json` SHALL be valid under spec 0290 R1 to R6 and SHALL hold three to six evals that together cover at least these behaviours of the current skill: (a) composing a PR title and body for a described change, (b) choosing where a logbook entry goes and writing it, (c) recording a spec's `approved` to `implemented` transition, and (d) removing or fixing unresolved references in a drafted body (R33). Every expectation SHALL be stated on the observable output of the run (files produced, their content), never on how the output was produced, so that the same cases measure the skill before and after its steps move into scripts. Fixtures SHALL live under `evals/files/`.
3. **R3 (no check that presumes the rewrite).** No eval SHALL use a `checks` entry of type `exit_code`, because an `exit_code` check runs the head's script directly and says nothing about the agent's behaviour; `file_exists` and `file_contains` checks are permitted.
4. **R4 (no forge write during an eval).** An eval run executes with the contributor's real credentials (`docs/skill-evals.md` → *Filesystem reach*). No eval prompt SHALL ask the agent to create, edit, comment on or close a pull request, an issue or any other forge artifact; a case that exercises a forge action SHALL ask for the text and the command the agent would run to be written to files in the run's output directory instead. When a case needs a repository, its fixture SHALL be a local repository built from files under `evals/files/` with no remote configured.
5. **R5 (trigger probes).** The file SHALL carry four or five trigger probes, at least two positive and at least two negative, and the negatives SHALL be near-misses that share vocabulary with the skill's domain (for example reviewing a pull request, writing a spec, writing a commit message for an unpushed change) rather than unrelated requests.
6. **R6 — removed** (see #1880).
7. **R7 — removed** (see #1880).
8. **R8 (bundled scripts).** The skill SHALL bundle these scripts under `artifacts/core/skills/pr-logbook/scripts/`, each a single-file TypeScript program that runs on Node.js 24 from the installed skill directory with no file outside it and no import (built-ins through `process.getBuiltinModule`, as spec 0289 established): `lint-pr-body.ts`, `resolve-logbook-target.ts`, `flip-spec-status.ts` and `check-references.ts`.
9. **R9 (provisional script contract).** Every script of R8 SHALL: answer `--help` with its usage on stdout and exit 0; with `--json`, print exactly one JSON object `{ok, data, findings}` on stdout, where `ok` is a boolean, `data` is the script's result (or `null`) and `findings` is an array of objects each carrying at least `rule` and `message`, and print human-readable text on stderr only; without `--json`, print human-readable text; exit `0` when it succeeded with no finding, `1` when it reports at least one finding, `2` on a usage error (unknown option, missing or extra argument) and `3` when a precondition or the environment fails (an unreadable input, a missing `git`, not a git repository); and accept `--dry-run` when it can write anything, reporting what it would write and writing nothing. This contract SHALL be stated in `references/script-contract.md` of the skill and labelled provisional, pending its ratification or amendment by the authoring standard (#1848).
10. **R10 (template as data).** The PR body template SHALL be data: `assets/pr-body.template.md` SHALL hold the body template of `docs/pr-format.md`, and `lint-pr-body.ts` SHALL accept `--template <file>`, using the bundled asset when the option is absent. The set of required sections SHALL be derived from the second-level headings of the active template, in template order; no section heading SHALL be written in the script's code. Template text before the first second-level heading is the *preamble* (in the bundled template, the purpose sentences); template text under a heading, including a labelled line such as `Folded bugs:`, is placeholder guidance for that section. The script SHALL treat both as placeholders to be replaced by content and SHALL NOT check their wording; a rule on such a line (for example what `Folded bugs:` must list) stays in the skill's prose.
11. **R11 — removed** (see #1880).
12. **R12 (lint).** Given a title and a body, `lint-pr-body.ts` SHALL report a finding, naming the rule, for: a title longer than 70 characters counted in Unicode code points, a title ending with a period, a required section of the active template that is missing, duplicated or out of order, an empty preamble when the active template has one, and a literal CI skip directive (`[skip ci]`, `[ci skip]`, `[skip actions]`, `[no ci]`, matched case-insensitively) anywhere in the title or in the body outside inline code spans and fenced code blocks (`docs/pr-format.md` → *Continuous Integration directives*). With `--title-style gitmoji` it SHALL also report a title that does not start with exactly one emoji followed by a space, where one emoji is one extended grapheme cluster whose first code point has the Unicode `Extended_Pictographic` property, or that carries a conventional-commit prefix (a lowercase word, optionally followed by a parenthesised scope, then `:`, at the start of the text after the emoji or at the start of the title); without the option it SHALL apply no title-prefix rule. A title and body that break no rule SHALL exit 0.
13. **R13 (logbook target).** Given a PR body, `resolve-logbook-target.ts` SHALL return `data` of the form `{mode, issue, issues, label_required}`, resolved in this order:
    a. **Closing references first.** When the body carries, outside inline code spans and fenced code blocks, at least one closing reference of the form `<keyword> #<N>` or `<keyword>: #<N>`, where `<keyword>` is one of GitHub's closing keywords (`close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, `resolved`, matched case-insensitively as a whole word), `mode` SHALL be `feature-issue`, `issues` SHALL list the numbers of the closing references only, once each in order of first appearance, `issue` SHALL be the first of them and `label_required` SHALL be `false`. Non-closing anchor references then play no part: a body with `Closes #12` and `Refs #5` yields `issue` 12 and `issues` `[12]`.
    b. **Anchor references otherwise.** When the body carries no closing reference and carries at least one *non-closing anchor reference*, `mode` SHALL be `feature-issue`, `issues` SHALL list every anchor-referenced number once in order of first appearance, `issue` SHALL be the first of them and `label_required` SHALL be `false`. A non-closing anchor reference is `<keyword> #<N>` or `<keyword>: #<N>` (the optional colon, then whitespace, then `#<N>`) outside inline code spans and fenced code blocks, where `<keyword>` is one of `ref`, `refs`, `references`, `related`, `related to`, `relates to`, `part of`, `tracking`, `logbook`, matched case-insensitively as a whole word, the words of a multi-word keyword separated by single spaces or tabs.
    c. **Neither.** When the body carries no closing reference and no anchor reference, `mode` SHALL be `standalone`, `issue` SHALL be `null`, `issues` SHALL be empty and `label_required` SHALL be `true`.
    A bare `#<N>` with no keyword (an evidence link, a PR number) SHALL NOT count, nor SHALL a word outside the two keyword lists (`see #9`). A reference to another repository (`owner/repo#N`) SHALL NOT count, as a closing or as an anchor reference. The script SHALL make no network call, SHALL NOT check that the referenced issue exists, and SHALL exit 0 in all three outcomes.
14. **R14 (spec status flip).** Given the path of a spec file, `flip-spec-status.ts` SHALL rewrite the value of the frontmatter `status` key from `approved` to `implemented` and SHALL leave every other byte of the file unchanged, the line ending, any quoting of the value (`'approved'`, `"approved"`) and any trailing whitespace or `#` comment on that line included. On a spec already `implemented` it SHALL write nothing and exit 0 with `data.changed` false. On any other status it SHALL write nothing and exit 1 with a finding naming the status found. On a file with no frontmatter `status` line it SHALL exit 3. It SHALL NOT stage, commit or push anything.
15. **R15 — removed** (see #1880).
16. **R16 (script tests).** Each script SHALL have automated tests that run with no network and cover its success path, at least one finding path, the usage error (exit 2), a precondition failure (exit 3) where one exists, the `--json` shape of R9 and `--help`. A test SHALL run every script from a copy of the built skill directory placed outside the repository, proving R8's self-containment.
17. **R17 (skill body).** `SKILL.md` SHALL tell the model when to run each script of R8 and what each of its exit codes means, and SHALL keep in prose only what the scripts cannot decide: reading the project's own conventions, composing the PR body and choosing the content of each section, checking executable bits before a push, writing the logbook entry and the squash commit message, and the single-writer and grounding disciplines. The skill SHALL tell the model to run `lint-pr-body.ts` on the body it composed and `check-references.ts` as R31 states. Every behaviour of the current skill (its sections 1 to 7, *single writer per forge artifact* and *Grounding discipline*) SHALL remain, either as a script call or in prose; a behaviour dropped on purpose SHALL be listed with its reason in the rewrite PR body.
18. **R18 (prompt style).** The `SKILL.md` body and its `references/` SHALL NOT cite a spec or requirement number (`spec NNNN`, `R<N>`) or an issue number; a rule SHALL state the reason it exists instead of resting on capitalised emphasis (`MUST`, `NEVER`, `CRITICAL`); the body SHALL stay under 500 lines. Citations of the project's own documents by path and section (for example `AGENTS.md` → *Logbook Issues*) remain allowed.
19. **R19 (description).** The skill's `description` SHALL be written in the third person and SHALL state what the skill does, a `Use when` clause, and the trigger terms a delegating model looks for, within the description length limit in force when the rewrite PR merges (spec 0269 R11).
20. **R20 (friction pointer).** The skill and the agent SHALL point to the `harness-report` skill in one sentence for friction reporting and SHALL NOT cite `config/TOOLS.md`, which does not ship to adopters.
21. **R21 (agent).** `AGENT.md`'s `description` SHALL state when to delegate to the agent, with trigger terms. Its body SHALL keep the agent's role, its handoff boundaries and a pointer to the skill, and SHALL NOT restate rules the skill carries (the title rule, the body sections, the logbook entry layout, the grounding checks).
22. **R22 (packaging).** `compatibility` SHALL name Node.js 24 alongside `git` and the forge CLI. Both sources SHALL bump `metadata.provenance.version` (at least MINOR) and the built components SHALL be regenerated in the same change; every built `pr-logbook` skill directory, the Copilot user-scope install included, SHALL contain `scripts/`, `references/` and `assets/` and SHALL NOT contain `evals/` (spec 0290 R7). The bundled-script citation check of spec 0289 R8 SHALL pass.
23. **R23 (acceptance).** The pull request SHALL commit the `evals/results.json` of a non-mock run on its head. It SHALL be merged only when that run's status is `pass` under spec 0290: the eval pass rate and, since the file carries probes, the probe pass rate each at least `pass-threshold` on `main`. Acceptance rests on the threshold alone, with no comparison against a base run.
24. **R24 (regression path).** When a run on the pull request ends with a status other than `pass` (R23), the contributor SHALL revise the skill, the agent or the scripts, never the cases or fixtures, and measure again, within three measurement runs in total for the pull request. Every non-mock run on the pull request counts toward the three, whatever its cause. `evals.json` and the fixtures SHALL NOT change after the first non-mock run; a change to them restarts the count and needs the owner's approval of R28 again. If the third run still does not end with status `pass`, the pull request SHALL NOT be merged; the figures of the three runs SHALL be presented to the user, who decides between shipping the scripts with the original prose, abandoning the rewrite, or changing the pass threshold by a separate pull request that records the reason in `docs/skill-evals.md`, and the decision SHALL be recorded on the logbook of issue #1880.
25. **R25 — removed** (see #1880).
26. **R26 (report to the standard).** Whatever the outcome of R23 or R24, a comment on issue #1848 SHALL report: the eval pass rate and the probe pass rate of each non-mock run, how many evals ran with the skill loaded (`skill_loaded`), per run the executor runs, judge calls and `cost_usd`, which steps moved into scripts and which stayed in prose with the reason, and every point where the provisional contract of R9 proved awkward or insufficient.
27. **R27 (settings unchanged).** The work SHALL NOT change the eval runner, and no setting of `scripts/lib/skill-evals/settings.ts` SHALL change. That includes `pass-threshold`, `effort` and the blocking knobs (`REGRESSION_BLOCKING` and `MISSING_EVALS_BLOCKING`), which all stay `false`.
28. **R28 (one approval for the spend).** Before the first non-mock run, the owner SHALL approve the spend once for the ticket, on the plan the runner prints for one measurement (executor runs and judge calls) and on the cap of R24. The plan shown to the owner gives the executor runs, which are the evals plus the probes, and the judge calls, which are the evals with expectations plus the driver retry allowance; these are the figures the runner prints in mock mode. The owner launches each non-mock run in their own terminal; agents run mock mode only.
29. **R29 (logbook target, packaging of the change).** The implementation SHALL bump the skill's `metadata.provenance.version` (MINOR, R22), SHALL regenerate the built components, SHALL align with R13 the script's header comment, its `--help` text and `references/script-contract.md`, SHALL replace the existing test case asserting that `Refs #9` resolves to `standalone` (`scripts/tests/skill-scripts-pr-logbook-logbook-target.test.ts`) with the logbook-target scenarios, and SHALL add one sentence to `docs/logbook-issues.md` *Rule A* stating that a closing reference or a non-closing anchor reference in a PR body names the feature issue. In that change, the `SKILL.md` body (everything but its `metadata.provenance.version` line) SHALL stay unchanged (R31 and R33 govern the later change that edits the body and the evals), so the eval content hash does not move and no paid eval run is due.
30. **R30 (reference check script).** The skill SHALL bundle `check-references.ts` under `scripts/`, under the self-containment rule of R8 and the contract of R9. It is a separate script, not an extension of `lint-pr-body.ts`, because it needs a git repository (exit 3 outside one) while `lint-pr-body.ts` runs anywhere. Its input is `--body-file <file|->`, any Markdown text (a PR body, a logbook entry). It SHALL extract the *code references*: every inline code span outside fenced code blocks, plus each non-comment line of a fenced block whose info string is empty or one of `sh`, `bash`, `shell`, `zsh`, `console` (a leading dollar-and-space prompt stripped); other fenced blocks are not read. In a fence whose info string is `console` and that contains at least one line starting with the dollar-and-space prompt, only the prompted lines are read, with the prompt stripped; the other lines are command output. A `console` fence with no prompted line, and the fences with an empty info string, `sh`, `bash`, `shell` and `zsh`, are read line by line. An opening or closing fence may be indented by any number of spaces, so the lines of a fence inside a list item are read. A body with no code reference yields `checked` 0 and exit 0. It SHALL classify each span or token:
    a. *Skipped* (counted, not checked): it contains a placeholder (`<`…`>`) or `...`, a URL (`://`), an absolute or home-relative path (starts with `/` or `~`), a number or version (`1.7.0`, `0.8`, `#123`), an option (starts with `-`), or is shorter than three characters; or it is a bare extension, a `.` followed by 1 to 4 letters or digits (such as `.sh`, `.md`, `.html`), that does not resolve as a path under (b). A dot-name with five or more characters after the dot (`.npmrc`, `.github`, `.claude`) is still checked; `.abcd` (four) is skipped when untracked. The bare-extension test applies to the token as written, before any brace expansion, so `.{sh,md}` is not a bare extension and goes through brace expansion, each expansion then being resolved under (b) without the skip.
    b. *Path*: one token with no whitespace that contains `/`, or that ends with a `.<ext>` whose extension holds a letter; a trailing `:<line>`, `:<a>-<b>` or `#L<n>…` suffix is stripped. In a path token, each non-nested `{a,b,...}` group that contains a comma is expanded, up to 64 expansions in total (a token that would exceed the cap is checked unexpanded), and the token resolves only when every expansion resolves under this rule. It resolves when, at the head revision or the base revision, it names a tracked file, is a directory prefix of a tracked file, is a glob matching a tracked file, is a suffix, on whole path components, of a tracked file path or of one of its directories (when the token contains `/`), or (no `/`) equals the basename of a tracked file; or when it equals the name of a local or remote-tracking git branch. A token ending in `/` is a directory and is matched only against directories, so a single-component token such as `references/` resolves when a tracked directory of that name exists at any depth. A component is matched whole: `ts/check.ts` does not match `scripts/check.ts`. A token with no `/` that does not resolve as a path is then checked as an identifier (c) and resolves if either check does, because a dotted name such as `metadata.provenance.version` or `process.getBuiltinModule` is usually not a file.
    c. *Identifier*: one token matching `^[A-Za-z_][A-Za-z0-9_.:@-]*$` (no `/`, which makes a token a path), or a dotted token left unresolved by (b). A token of 7 to 40 lowercase hexadecimal characters that contains at least one letter from `a` to `f`, found in an inline span and not as a command word, is also an identifier, whether or not it starts with a digit. An identifier resolves when it occurs as a fixed string in the content of a tracked file at the head or base revision, or when `git rev-parse --verify --quiet <token>^{commit}` succeeds in the repository, that is when it names an existing commit object (an ambiguous prefix fails).
    d. *Command* (a span or fenced line with whitespace): each path-shaped token is checked as a path; the first non-option argument after `task`, after `make`, and after `npm run`, `pnpm run` or `yarn run` is checked as a *declared target*; other words are not checked, and a bare `yarn <word>` is not checked because it may be a yarn built-in and not a script. The first non-option argument is determined with a per-tool table. For `task`, these options take a value, and the next word is skipped: `-d`, `--dir`, `-t`, `--taskfile`, `-o`, `--output`, `-C`, `--concurrency`, `--interval`, `--sort`. For `make`: `-C`, `--directory`, `-f`, `--file`, `--makefile`, `-I`, `--include-dir`, `-o`, `--old-file`, `--assume-old`, `-W`, `--what-if`, `--new-file`, `--assume-new`. These options mean that the command has no target, and no target is checked for it. For `task`: `-l`, `--list`, `-a`, `--list-all`, `--version`, `-h`, `--help`, `-i`, `--init`. For `make`: `-v`, `--version`, `-h`, `--help`. An option in no table is skipped alone. The target checked for `make -C docs build` is `build`, not `docs`; `task --list-all exited null` has no target. A declared target resolves only where its tool declares it, never on mere text: a `task` target when the target itself, or any of its `:`-delimited suffixes, equals a declared task name, that is a mapping key, unquoted or quoted, indented under the top-level `tasks:` key of a tracked YAML file, the key being the text before the YAML separator (a `:` followed by whitespace or the end of the line), so a key may contain colons (for `e2e:build:claude` the candidates are `e2e:build:claude`, `build:claude` and `claude`; namespaces are not checked); a `make` target when `<target>:` starts a line of a tracked `Makefile`, `makefile`, `GNUmakefile` or `*.mk` file; an `npm run`, `pnpm run` or `yarn run` target when it is a key of the `scripts` object of a tracked `package.json`. A finding on a declared target has rule `unresolved-target`. Because an identifier (c) resolves on any tracked text, a name that the repository only mentions, in a spec or an issue transcript for example, passes the identifier check; the declared-target check does not have that gap.
    Options: `--head <rev>` (default `HEAD`), `--base <rev>` (optional) and `--allow <text>`, repeatable, an exact span text accepted unchecked. When `--base` is given, a reference present only at the base, that is removed by the change, resolves; a path also resolves when a commit in `<base>..<head>` added, modified or deleted a file at that path (`git log --name-only`), the suffix rule of (b) applying to those paths; an identifier (c, and a dotted token falling back to it under b) also resolves when a commit in that range changed its number of occurrences (`git log -S`, fixed string); and a declared target also resolves when a commit in `<base>..<head>` declares it, by the tool's own syntax (the same rules as (d)), in a file that the commit changed, read in its post-image (the file as that commit left it). Without `--base` none of this applies. The script SHALL report one finding per unresolved reference, with rule `unresolved-path`, `unresolved-identifier` or `unresolved-target`, the message naming the text, its line in the body and what was searched. With `--json`, `data` is `{checked, resolved, skipped, unresolved: [{text, kind, line}]}`. It SHALL exit 1 on any unresolved reference and 3 outside a git repository or when a revision does not resolve; it SHALL make no network call and write nothing. The script checks existence, not truth: a real name used for a false claim, a figure and a prose statement are not checked.
31. **R31 (skill use).** `SKILL.md` SHALL tell the model to run `check-references.ts` on the PR body before opening or editing the PR, and on the logbook entry before posting it, from the repository with the change's branch checked out and `--base <remote>/<default branch>`. On exit 1 it SHALL tell the model to replace each unresolved reference by the real name found with a command, or to remove it together with the claim it supports, and to rerun until exit 0. It SHALL tell the model to use `--allow` only for a reference verified outside the repository (a forge label, an external command) by a command run in the session, and on exit 2 or 3 to fix the invocation, never to skip the script. The paragraph of the skill body that tells the model how to write references SHALL be limited to what the script cannot resolve: it SHALL state, with its reason, that a path outside the repository or inside a fixture repository built by a script, a runtime output file, an issue or pull request number, a review seat and a forge label are written as plain text or as a link, or verified by a command and then passed to `--allow`, because the check searches the repository and these names are not in it; it SHALL keep the advice that output pasted in an `sh` or `bash` fence is read line by line as commands, so it goes in a `text` fence; and it MAY keep, as a one-sentence recommendation, the advice to give a path from the repository root. The text states the reason for each rule, cites no spec or issue number and uses no capitalised emphasis (R18).
32. **R32 (tests).** `check-references.ts` SHALL have tests per R16 (success, findings, exit 2, exit 3, `--json` shape, `--help`, a run from a copy of the built skill placed outside the repository, with a git fixture repository as the working directory) that cover at least the cases below, those from the suffix path onward each as its own test:
    - a fabricated task name in a shell fence, a task name mentioned in a tracked file but declared in no Taskfile, a namespaced task declared in an included Taskfile, a `make` target and a `package.json` script, a dotted identifier, a fabricated path, a path deleted by the change resolving only with `--base`, `--allow`, each skipped class of R30 a, and a remote-tracking branch name;
    - a namespaced task whose name contains a colon, declared in an included Taskfile and cited with its namespace (`e2e:build:claude`), a `yarn install` that is not checked, and a path created then deleted on the branch that resolves with `--base` and is unresolved without it, together with an identifier added then removed on the branch under the same two conditions;
    - a suffix path that resolves (`evals/results.json` for a deeper tracked file) and a directory suffix (`references/`);
    - a commit short hash that resolves and a fabricated hexadecimal token that fails, including a digit-leading one;
    - a bare extension (`.sh`) that is skipped and counted, and an untracked dot-name of five or more characters after the dot (`.abcde`) that is still checked and reported;
    - whole-component suffix matching: `ts/check.ts` does not resolve against a tracked `scripts/check.ts` only, and a token ending in `/` that names only a tracked file (`check.ts/`) does not resolve;
    - a brace group whose expansions all resolve, and one with a missing expansion that fails;
    - a `console` fence with prompted lines (output lines not read) and a `console` fence with no prompt (read as before);
    - an indented fence (four spaces, inside a list item) whose lines are read;
    - `make -C docs build` checks `build`, and `task --list-all` checks no target;
    - a target declared by a commit then removed by a later commit, which resolves with `--base` and fails without it;
    - guard tests: a fabricated path that no tracked path ends in, a fabricated identifier, a fabricated task target, and a fabricated path inside a brace group, each ending in a finding and exit 1.
33. **R33 (eval).** `evals/evals.json` SHALL gain one eval whose fixture is a local git repository with no remote (R4), built by a fixture script under `evals/files/`, on a branch carrying a change, plus a draft PR body (fixture) that cites real references and at least one fabricated path and one fabricated task name. The prompt SHALL ask for the finished PR body as a file, with no forge write (R4) and no `exit_code` check (R3). Its checks and expectations SHALL state that the final body contains none of the fabricated references and keeps the real ones. The change moves the eval content hash, so a non-mock run is due under R28 and R23: the owner approves the spend once and launches the run.
34. **R34 (model tier unchanged, trade-off recorded).** The `pr-logbook` agent SHALL keep `intelligence: medium`. A higher tier would raise the cost of every PR body and logbook entry and, since #2092 put `developer` on the same tier, routing composition elsewhere changes no model. The deterministic check catches the observed failure class, non-existent references, on any tier. What it does not catch (figures, misdescribed real names) stays under the skill's Grounding prose. The tier is revisited if a friction of that kind is reported after this change ships.
35. **R35 (packaging).** The implementation SHALL bump the skill's `metadata.provenance.version` (MINOR, R22), leave the agent source unchanged, add the script to `references/script-contract.md` and to the `SKILL.md` script table, regenerate the built components, and pass the bundled-script citation check of spec 0289 R8.
36. **R36 (packaging of the resolution rules).** The implementation SHALL bump the skill's `metadata.provenance.version` (MINOR, R22), leave the agent source unchanged, regenerate the built components, keep `references/script-contract.md` and the `--help` text of `check-references.ts` in line with the rules of R30, and pass the bundled-script citation check of spec 0289 R8.
37. **R37 (eval spend, owner-authorised deviation from R28).** No eval case changes: eval 6 (R33) still covers a fabricated path and a fabricated task name, and none of the resolution rules of R30 makes such a reference resolve (see the guard scenarios). The change to `SKILL.md` and to the script moves the skill content hash, so a non-mock run is due under R23 and R28. The owner pre-approved the spend for this ticket (at most the three runs that R24 allows) and authorised the orchestrator to launch the run. This is a deviation from R28, which says the owner launches each non-mock run in their own terminal, and it is owner-authorised on the same terms as ticket #2153. The pull request body and the logbook of issue #2227 SHALL record the deviation, the plan the runner printed and the figures of each run.

## Scenarios

### Happy path — rewrite accepted on the pass threshold

- **Given** one pull request with its evals, its trigger probes, its bundled scripts and the rewritten skill,
- **When** the owner runs the evals once and the run reports status `pass`, with eval and probe pass rates each at least 0.8,
- **Then** the pull request commits that `evals/results.json`, may be merged, and a comment on #1848 reports the figures.

### Happy path — a project with its own template

- **Given** a project whose PR body template has the headings `## Summary` and `## Testing`,
- **When** the model runs `lint-pr-body.ts --template <that file>` on a body that has both headings in that order,
- **Then** the script exits 0, and no CrewRig heading is required.

### Happy path — logbook target

- **Given** a PR body containing `Fixes #12` and later `closes #40`,
- **When** `resolve-logbook-target.ts --json` reads it,
- **Then** it prints `{"ok": true, "data": {"mode": "feature-issue", "issue": 12, "issues": [12, 40], "label_required": false}, "findings": []}` and exits 0.
- **Given** a PR body whose only reference is `Refs #1868`, **When** `resolve-logbook-target.ts --json` reads it, **Then** it prints `mode` `feature-issue`, `issue` 1868, `issues` `[1868]`, `label_required` `false`, and exits 0.
- **Given** a PR body containing `Related: #7`, **When** the script reads it, **Then** `mode` is `feature-issue`, `issue` is 7 and `issues` is `[7]`.
- **Given** a PR body containing `Part of #3` then `tracking #8` then `Relates to #3`, **When** the script reads it, **Then** `issue` is 3 and `issues` is `[3, 8]`.
- **Given** a PR body containing `Closes #12` and `Refs #5`, **When** the script reads it, **Then** `issue` is 12 and `issues` is `[12]`.
- **Given** a PR body containing `see #9` and, on another line, a bare `#9`, **When** the script reads it, **Then** `mode` is `standalone`, `issue` is `null`, `issues` is `[]`, `label_required` is `true`, and the exit code is 0.
- **Given** a PR body whose only reference is `` `Refs #3` `` in an inline code span, or `Refs #3` inside a fenced code block, **When** the script reads it, **Then** `mode` is `standalone`.
- **Given** a PR body whose only reference is `Refs owner/repo#4`, **When** the script reads it, **Then** `mode` is `standalone`.

### Failure path — pass threshold missed after three attempts

- **Given** a run on the pull request that reports status `fail` with an eval pass rate of 0.6 against the threshold 0.8,
- **When** two revisions of the skill text still leave a rate below 0.8 on the third measurement run,
- **Then** the pull request is not merged, the three runs are presented to the user with the three choices of R24, and the cases are unchanged.

### Failure path — spec in the wrong state

- **Given** a spec whose frontmatter says `status: draft`,
- **When** `flip-spec-status.ts` runs on it,
- **Then** the file is unchanged, a finding names the status `draft`, and the script exits 1.

### Failure path — missing section and skip directive

- **Given** the bundled template and a body that lacks `## How to test this PR?` and contains `[skip ci]`,
- **When** `lint-pr-body.ts` runs,
- **Then** it reports two findings, one naming the missing heading and one naming the skip directive, and exits 1.

### Failure path — an eval that would write to the forge

- **Given** a draft eval whose prompt asks the agent to open the pull request,
- **When** the pull request is reviewed,
- **Then** the case breaks R4 and is rewritten to ask for the title, the body and the `gh pr create` command as files.

### Failure path — script run outside a repository

- **Given** a directory that is not a git repository,
- **When** `check-references.ts` runs there,
- **Then** it exits 3 stating that no git repository was found, and writes nothing.

### Reference check — a task that is only mentioned

- **Given** a body citing `task usage:capture` in a `sh` fence and no task `capture` declared under `tasks:` in a tracked YAML file, even if the text `usage:capture` appears in a tracked spec,
- **When** `check-references.ts --body-file body.md` runs,
- **Then** one finding with rule `unresolved-target` names `usage:capture` and its line, and the script exits 1.

### Reference check — a file the change deletes

- **Given** a body citing `docs/old-guide.md`, a file the branch deletes,
- **When** the script runs with `--base origin/main`, **Then** the reference resolves and the script exits 0; **When** it runs without `--base`, **Then** a finding with rule `unresolved-path` is reported and the script exits 1.

### Reference check — only real references

- **Given** a body citing only tracked paths, existing task names and a workflow job id present in a tracked workflow file,
- **When** the script runs,
- **Then** it exits 0 with `unresolved` empty.

### Reference check — a reference verified outside the repository

- **Given** a body citing `room:behavior`, a forge label absent from the repository,
- **When** the script runs with `--allow room:behavior`,
- **Then** that span is accepted unchecked and the script exits 0.

### Reference check — a namespaced task

- **Given** a repository whose `Taskfile.yml` includes `taskfiles/e2e.yml` under the namespace `e2e` and whose `taskfiles/e2e.yml` declares the key `build:claude` under `tasks:`, and a body citing `task e2e:build:claude` in a `sh` fence,
- **When** `check-references.ts --body-file body.md` runs,
- **Then** the target resolves through its suffix `build:claude` and the script exits 0 with `unresolved` empty.
- **Given** a body citing `task e2e:build:codex` in a `sh` fence and no task named `e2e:build:codex`, `build:codex` or `codex`, **When** the script runs, **Then** one finding with rule `unresolved-target` names the text and its line, and the script exits 1.

### Reference check — a yarn built-in

- **Given** a body citing `yarn install` in a `sh` fence,
- **When** the script runs,
- **Then** that line is not checked and causes no finding.

### Reference check — a file added then removed on the branch

- **Given** a body citing `docs/scratch-notes.md`, a file that a commit of the branch added and a later commit deleted,
- **When** the script runs with `--base origin/main`, **Then** the reference resolves and the script exits 0; **When** it runs without `--base`, **Then** a finding with rule `unresolved-path` is reported and the script exits 1.

### Reference check — a suffix path

- **Given** a repository that tracks `artifacts/core/skills/pr-logbook/evals/results.json` and a body citing `evals/results.json`,
- **When** `check-references.ts --body-file body.md` runs,
- **Then** the reference resolves by suffix and the script exits 0 with `unresolved` empty.
- **Given** the same repository and a body citing `evals/results-missing.json`, **When** the script runs, **Then** one finding with rule `unresolved-path` names the text and its line, and the script exits 1.

### Reference check — a commit hash

- **Given** a body citing `` `f7ea8457` `` where `f7ea8457` is the abbreviated hash of a commit of the repository,
- **When** the script runs,
- **Then** the identifier resolves through `git rev-parse` and the script exits 0; **When** it cites a hash that names no commit (`` `0badf00d` ``), **Then** a finding with rule `unresolved-identifier` is reported and the script exits 1.

### Reference check — a console fence

- **Given** a body with a `console` fence holding the line `$ task ci:lint` followed by the output line `task lint-specs finished`,
- **When** the script runs,
- **Then** only the prompted line is read and the output line causes no finding; **Given** a `console` fence with no dollar-and-space line, **Then** each non-comment line is read as before.

### Reference check — a make option that takes a value

- **Given** a body citing `make -C docs build` in a `sh` fence and a tracked `Makefile` that declares `build:`,
- **When** the script runs,
- **Then** the target checked is `build`, it resolves, and `docs` is not checked as a target.

### Reference check — a target declared then removed on the branch

- **Given** a body citing `task docs:serve` in a `sh` fence, a task `docs:serve` that a commit of `<base>..<head>` declared under `tasks:` and a later commit removed,
- **When** the script runs with `--base origin/main`, **Then** the target resolves and the script exits 0; **When** it runs without `--base`, **Then** a finding with rule `unresolved-target` is reported and the script exits 1.

### Reference check — a fabricated target stays unresolved

- **Given** a body citing `task usage:capture` and no task of that name declared in the head, the base or any commit of the range,
- **When** the script runs with `--base origin/main`,
- **Then** the finding with rule `unresolved-target` remains and the script exits 1.

### Reference check — a bare extension

- **Given** a body citing `.sh` as an extension,
- **When** the script runs,
- **Then** the span is counted as skipped and the script exits 0.

### Reference check — a brace group

- **Given** a body citing `dist/library/.{claude,gemini}/skills/x/SKILL.md` where only the `.claude` expansion is tracked,
- **When** the script runs,
- **Then** one `unresolved-path` finding is reported and the script exits 1.

### Reference check — an indented fence

- **Given** a body whose `sh` fence is indented four spaces inside a list item and cites `task usage:capture`,
- **When** the script runs,
- **Then** the line is read and the target is reported.

## Out of scope

- The authoring standard and its linter (#1848): the 1,024-character description cap, the shared boilerplate reference (the idle and shutdown sections of the skill stay as they are), and `check-skill-quality.ts`. Ratifying the provisional contract of R9 is #1848's decision.
- The other six skills and agents of wave 1 (#1852), including removing the executable-bit step that `developer` duplicates: `developer` is unchanged by this ticket.
- A `metadata.tools` allowlist on the `pr-logbook` agent: the agent edits files (the spec status flip) and runs the forge CLI, so a least-privilege list would not remove a class.
- Making a regression or a missing evals directory blocking (`REGRESSION_BLOCKING`, `MISSING_EVALS_BLOCKING`).
- Any change to the eval runner or its settings (R27), including repeated runs per eval.
- Scripts for steps with no fixed outcome: the squash commit message and the logbook entry text stay in prose.
- A script to compose the PR body and a script to check executable bits (both stay in prose); a multi-run baseline and any calibration of a tolerance; bug #1882, which no longer blocks this ticket.
- Checking figures or the truth of a claim, and changing the model tier (R34).
- Reference-check resolution of paths outside the repository, paths inside a fixture repository built by a script, runtime output files and their JSON fields, placeholders and examples (`owner/repo`), review seats, and a trailing punctuation mark inside a span (`origin/main.`). They keep the writing rule of R31, or `--allow` after a verification. An LLM judge at post time is also out of scope.

## Open questions
