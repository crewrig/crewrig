---
id: "0292"
slug: pr-logbook-pilot
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 2167
version: 3.1.0
---

# Pilot the pr-logbook modernization with frozen evals, bundled scripts and a measured delta

*Delta 03 of `specs/0292-pr-logbook-pilot.md`, building on delta-01 and delta-02. Source: issue #2167, which gathers three friction reports (PR #2056 with `Refs #1868`, PR #2119 with `Refs #2114`, PR #1970), each resolved as `standalone` although the PR names the pre-existing feature issue that, under *Logbook Issues → Rule A*, is the logbook. R13 recognises only GitHub closing keywords, yet two PR classes can never carry one for their logbook issue: a spec-PR, whose `docs/spec-pr-workflow.md` *Independence rule* forbids a closing directive for the shared logbook issue, and a release-branch PR, whose issue is closed by hand (spec 0288 R21). The owner decided that a non-closing anchor reference also names the feature issue, and that a closing reference keeps precedence. Version 3.1.0, a MINOR bump: the change is additive, a body that resolved with a closing reference resolves exactly as before; only a body carrying an anchor reference and no closing reference changes outcome, from `standalone` to `feature-issue`, which is the defect being fixed, and the output shape is unchanged. Requirements modified: R13, and the scenario *Happy path — logbook target* is complemented. This delta opens no question.*

## ADDED

<!-- markdownlint-disable MD029 -->

29. **R29 (logbook target, packaging of the change).** The implementation SHALL bump the skill's `metadata.provenance.version` from `1.6.0` to `1.7.0` (MINOR, R22), SHALL regenerate the built components, SHALL align with R13 as modified the script's header comment, its `--help` text and `references/script-contract.md`, SHALL replace the existing test case asserting that `Refs #9` resolves to `standalone` (`scripts/tests/skill-scripts-pr-logbook-logbook-target.test.ts`) with the scenarios of this delta, and SHALL add one sentence to `docs/logbook-issues.md` *Rule A* stating that a closing reference or a non-closing anchor reference in a PR body names the feature issue. The `SKILL.md` body (everything but its `metadata.provenance.version` line) SHALL stay unchanged, so the eval content hash does not move and no paid eval run is due: its step 7 already limits the closed-issue check to an issue named by a closing keyword, which leaves an issue named only by an anchor reference open, as a spec-PR and a release-branch PR require.

## MODIFIED

**R13 (logbook target).** Original: "Given a PR body, `resolve-logbook-target.ts` SHALL return `data` of the form `{mode, issue, issues, label_required}`: when the body carries, outside inline code spans and fenced code blocks, at least one closing reference of the form `<keyword> #<N>` or `<keyword>: #<N>`, where `<keyword>` is one of GitHub's closing keywords (`close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, `resolved`, matched case-insensitively as a whole word), `mode` SHALL be `feature-issue`, `issues` SHALL list every referenced number once in order of first appearance, `issue` SHALL be the first of them and `label_required` SHALL be `false`; when it carries none, `mode` SHALL be `standalone`, `issue` SHALL be `null`, `issues` SHALL be empty and `label_required` SHALL be `true`. A reference to another repository (`owner/repo#N`) SHALL NOT count. The script SHALL make no network call and SHALL exit 0 in both modes."

Replacement: given a PR body, `resolve-logbook-target.ts` SHALL return `data` of the form `{mode, issue, issues, label_required}`, unchanged in shape and with no new field, resolved in this order:

a. **Closing references first.** When the body carries, outside inline code spans and fenced code blocks, at least one closing reference as defined by the original R13 (`<keyword> #<N>` or `<keyword>: #<N>`, with GitHub's nine closing keywords matched case-insensitively as whole words), `mode` SHALL be `feature-issue`, `issues` SHALL list the numbers of the closing references only, once each in order of first appearance, `issue` SHALL be the first of them and `label_required` SHALL be `false`. Non-closing anchor references then play no part: a body with `Closes #12` and `Refs #5` yields `issue` 12 and `issues` `[12]`.
b. **Anchor references otherwise.** When the body carries no closing reference and carries at least one *non-closing anchor reference*, `mode` SHALL be `feature-issue`, `issues` SHALL list every anchor-referenced number once in order of first appearance, `issue` SHALL be the first of them and `label_required` SHALL be `false`. A non-closing anchor reference is `<keyword> #<N>` or `<keyword>: #<N>` (the optional colon, then whitespace, then `#<N>`) outside inline code spans and fenced code blocks, where `<keyword>` is one of `ref`, `refs`, `references`, `related`, `related to`, `relates to`, `part of`, `tracking`, `logbook`, matched case-insensitively as a whole word, the words of a multi-word keyword separated by single spaces or tabs.
c. **Neither.** When the body carries no closing reference and no anchor reference, `mode` SHALL be `standalone`, `issue` SHALL be `null`, `issues` SHALL be empty and `label_required` SHALL be `true`.

A bare `#<N>` with no keyword (an evidence link, a PR number) SHALL NOT count, nor SHALL a word outside the two keyword lists (`see #9`). A reference to another repository (`owner/repo#N`) SHALL NOT count, as a closing or as an anchor reference. The script SHALL make no network call, SHALL NOT check that the referenced issue exists, and SHALL exit 0 in all three outcomes. The rest of the original R13 stands.

**Scenario *Happy path — logbook target*.** The scenario stands (closing references `Fixes #12` and `closes #40` give `issues` `[12, 40]`) and is complemented by the scenarios below, which together with it cover the logbook target.

- **Given** a PR body whose only reference is `Refs #1868`, **When** `resolve-logbook-target.ts --json` reads it, **Then** it prints `mode` `feature-issue`, `issue` 1868, `issues` `[1868]`, `label_required` `false`, and exits 0.
- **Given** a PR body containing `Related: #7`, **When** the script reads it, **Then** `mode` is `feature-issue`, `issue` is 7 and `issues` is `[7]`.
- **Given** a PR body containing `Part of #3` then `tracking #8` then `Relates to #3`, **When** the script reads it, **Then** `issue` is 3 and `issues` is `[3, 8]`.
- **Given** a PR body containing `Closes #12` and `Refs #5`, **When** the script reads it, **Then** `issue` is 12 and `issues` is `[12]`.
- **Given** a PR body containing `see #9` and, on another line, a bare `#9`, **When** the script reads it, **Then** `mode` is `standalone`, `issue` is `null`, `issues` is `[]`, `label_required` is `true`, and the exit code is 0.
- **Given** a PR body whose only reference is `` `Refs #3` `` in an inline code span, or `Refs #3` inside a fenced code block, **When** the script reads it, **Then** `mode` is `standalone`.
- **Given** a PR body whose only reference is `Refs owner/repo#4`, **When** the script reads it, **Then** `mode` is `standalone`.

## REMOVED

None.
