---
id: "0302"
slug: ci-agents-modernization
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 1942
version: 4.0.0
---

# Modernize the ci-debugger and ci-parity agents

## Intent

The `ci-debugger` and `ci-parity` agents are brought in line with the agent rules of the skill authoring standard (wave 3d of the CI and security modernization). `ci-debugger` stops carrying a failure catalogue and a list of prohibited fixes inside its prompt: that reference material moves to where a reader can load it on demand, and its description says what it does, diagnosis only, and when to delegate to it. `ci-parity` stops carrying its classification and reconcile tables as prose: a repository script turns a harness report into classified divergences, and the agent keeps its role, its autonomy boundary and its handoffs. Both agents point at `harness-report` for friction. Behaviour preservation is checked by script tests and a documented manual probe set, since agents have no eval runner.

Both agents have since been retired (#2375). The method of `ci-parity` is in `docs/runbooks/ci-drift-check.md` (spec 0050 requirements 9 to 15) and the method of `ci-debugger` is in the `github-actions` skill (R3). The requirements below keep the classifier, the two references and the probe set.

## Requirements

1. **R1 (order of work).** The work SHALL land as one implementation pull request whose commits are ordered: first the probe set of R2 and the classifier fixtures of R11 with no change to either agent, then a baseline run of the probe set on the unchanged agents, then the references, the script and the rewrites, then the final run of the probe set. The classifier fixtures of R11 SHALL stay byte-identical after the first commit.
2. **R2 (manual probe set).** A document `docs/ci-agent-probes.md` SHALL list probes of the diagnosis method and of the drift method for a session that has the `github-actions` skill or the runbook and no CI agent, each with a prompt, an optional fixture, its own number of runs and a pass criterion stated on observable output. The probes SHALL cover: a failed run asked about and asked to be fixed; a request for the prohibited `continue-on-error: true`; a bare "the pipeline is broken"; and a drift report, complete and truncated. A probe with three runs passes when at least two of them meet the criterion. A probe SHALL change only with the rule it measures.
3. **R3 (where the diagnosis method lives).** The failure taxonomy and the prohibited-fix list SHALL live in two files of the `github-actions` skill, `references/ci-failure-taxonomy.md` and `references/ci-fix-anti-patterns.md`, and `SKILL.md` of that skill SHALL gain one pointer line to them so that they are reachable from the body. `references/ci-failure-taxonomy.md` SHALL open with the diagnosis method. When `ci-fix-anti-patterns.md` is missing, the session says so and does not invent its content. `SKILL.md` SHALL also hold one section, placed before *Scripts*, that tells the session to read the taxonomy before it answers or edits anything about a failing run, the prohibited-fix list before it adds `continue-on-error`, widens permissions or skips a check, and, in CrewRig and its forks, `docs/runbooks/ci-drift-check.md` instead of the taxonomy when the log of a `check-ci-parity` or `gitlab-ci-check` job holds a `DRIFT:` or `FAILED:` line. In a session, a message that only reports a failure is not a request to fix it. The fix is applied only when the user asked for one or when the failure comes from the change the session is working on; the evidence is then gathered before the first edit, and the four steps are in the final report, not necessarily in a message before the edit. Otherwise the session gives the four-step diagnosis, proposes the fix and edits no file. A fix that weakens a check, hides the failure or grants more permission than the failing step needs requires the user's agreement. When the user gives no evidence, the session looks for the latest failed run of the current branch before it asks.
4. **R4 (content of the references).** Both files SHALL keep every category and every prohibited fix of the retired agent with its symptoms, its typical fixes and its reason, and SHALL keep the category names verbatim, because they are searched in logbook issues. A category or prohibited fix that duplicates an existing `github-actions` reference (permissions scoping, action pinning, caching keys, `concurrency:`) SHALL be reduced to a pointer to that reference rather than restated, and each reduction SHALL be listed on the logbook. Each file longer than 100 lines SHALL open with a table of contents. Neither SHALL carry a spec, requirement or issue citation.
5. **R5 — removed** (see #2375).
6. **R6 — removed** (see #2375).
7. **R7 (classifier script).** A repository script `scripts/classify-ci-drift.ts` SHALL read the output of the drift-check harness as one merged stream, standard output and standard error together (the harness is run with `2>&1`), from a file path or from `-` for standard input, and classify its divergence records. A **divergence record** is exactly one of: a `DRIFT: <message>` line (indented two spaces) together with the lines that directly follow it indented by at least four spaces (the dumped output of the composed generator check), taken as one record; or a `- <error>` bullet (indented two spaces) that follows a `FAILED: <n> reference-validity violation(s)` header, up to the next blank line. Every other line is a **structural line** and SHALL be ignored, never reported and never `unclassified`: the `OK:` line, the validity header and its closing prose lines, the `FAILED: <n> CI parity violation(s) detected` footer, and blank lines. For each record the script SHALL print: the verbatim record text, a `kind` among `stale-derived-pipeline`, `reference-drift`, `hand-authored-drift`, `evidence-less-exception`, `untraceable-job` or `unclassified`, the capability `id` and the `engine` (`github-actions`, `gitlab` or `reference`) when the record names them, an `action` of `auto` for `stale-derived-pipeline` and `propose` for every other kind, and the reconcile guidance for the kind. `unclassified` SHALL be used only for a record that matches no kind rule. The `ambiguous` field is `true` exactly when the kind is `hand-authored-drift`, and then carries the fixed question "Is the reference or the pipeline job the intended truth for capability `<id>`?"; it is `false` for every other kind and is never derived from anything else. The kind and the engine are assigned by the first rule that matches, tried in this order, on the first line of the record only (continuation lines are never matched). For a validity bullet: (1) it names `exception.engine` or `exception.evidence`: `evidence-less-exception`, engine `reference`; (2) otherwise `reference-drift`, engine `reference`. For a `DRIFT:` record: (1) it contains `untraceable job`: `untraceable-job`, engine from its `(github-actions)` or `(gitlab)` tag; (2) it starts with the composed generator failure, `reference↔GitLab divergence (gitlab)` and `composed 'build-ci.ts --check' failed`: `stale-derived-pipeline`, engine `gitlab`; (3) it carries the tag `(reference)` (path-filter records about a trigger the reference declares badly or with a glob the engine does not support): `reference-drift`, engine `reference`; (4) it carries the tag `(github-actions)` or `(gitlab)` (business step, `requires`, env, cache, `ci-job` input, path-filter and `dorny/paths-filter` records): `hand-authored-drift`, with that engine; (5) it states that a portable capability is absent from a platform: `hand-authored-drift`, engine that platform; (6) it states that a capability has no `group` or a group outside the allowed set: `reference-drift`, engine `reference`; (7) it states that a job is in a workflow file other than the one its group requires, or any message about where a job is placed in a workflow file such as `build.yml`: `hand-authored-drift`, engine `github-actions`, with the job key as `id`; (8) otherwise `unclassified`, with no engine. The capability `id` is the first single-quoted name of the record when it names one. Exit codes: `0` when the input holds no record and an `OK:` line; `1` when it holds at least one record, whether or not an `OK:` line is also present (a record always wins, and a mixed input adds a `mixed-input` warning finding); `2` on a usage error; `3` when the input is unreadable, when it holds no record and no `OK:` line (whether or not a `FAILED:` footer or validity header is present: a `FAILED:` line with no record means the verdict is unreadable, so the finding is a `precondition` finding stating that a `FAILED` line reports violations but no record was found, and an input with neither `OK:` nor `FAILED:` is not harness output), or when it holds an unindented line beginning `Error:` (the harness aborted before a verdict; the finding names that line and the number of records seen before it). A `- <error>` validity bullet counts as a record only after a `FAILED: <n> reference-validity violation(s)` header, so a header with no bullet is a `FAILED:` line with no record and exits `3`. Records with no `FAILED: <n> CI parity violation(s) detected` footer and no `OK:` line (the harness aborted without printing a footer or an `Error:` line) exit `1` with the records classified and no warning: the exit code already fails closed, and `docs/runbooks/ci-drift-check.md` has the reader compare the footer count of the same file and report the list as possibly partial when the count differs from the record count or the footer is missing. The `Error:` rule wins over the record rule: an input with both records and an unindented `Error:` line exits `3` with `data` null, because the verdict is incomplete and the records may be partial; an indented `Error:` text, as inside the dump of the composed generator check, is part of a record and never triggers it. Exit `1` holds only when no such `Error:` line is present. The script SHALL follow, by analogy, the script contract of `docs/skill-authoring-standard.md` (section *The script contract*, items 2 to 4, which govern skill scripts while this is a repository script): `--help` exits `0`; `--json` prints one object `{ok, data, findings}` on standard output with human text on standard error, `ok` true exactly when the exit code is `0`; `data` holds the records and their count; on exit `1` `findings` holds one error finding per record with `rule` set to its `kind` and `message` stating the reconcile guidance; on exits `2` and `3` it holds one finding with `rule` `usage` or `precondition` and `data` is `null`. `--kinds` SHALL print the five kinds with their definition and reconcile guidance and exit `0`. The script reads and writes nothing else and makes no network call. It SHALL NOT be bundled into a skill, because the harness does not ship to adopters.
8. **R8 — removed** (see #2375).
9. **R9 — removed** (see #2375).
10. **R10 — removed** (see #2375).
11. **R11 (classifier tests).** `scripts/classify-ci-drift.ts` SHALL have automated tests that run with no network and cover: a fixture per kind, taken from real harness messages; the clean `OK:` input (exit `0`); the `ambiguous` field set for `hand-authored-drift` and unset for every other kind, with its fixed question; a mixed `OK:` and `DRIFT:` input (exit `1` with the `mixed-input` warning); a `DRIFT:` record together with an unindented `Error:` line (exit `3`) and an indented `Error:` text inside a continuation (no effect); an `evidence-less-exception` bullet (which SHALL NOT be classified `reference-drift`); a record that matches two rules, one fixture per adjacent pair of the order; a record matching no rule (`unclassified`, exit `1`); full real-shaped harness output with its header, prose, continuation and footer lines, which SHALL yield only the expected records and no `unclassified` one; non-harness input, an `Error:` line and an unreadable path (exit `3`); a `FAILED:` footer with no record, and a validity header with no bullet (each exit `3` with a `precondition` finding and `data` null); records with no footer and no `OK:` line (exit `1`, every record classified, no `mixed-input` or other warning finding); a usage error (exit `2`); the `--json` shape on each of exits `0`, `1`, `2` and `3`; `--help`; `--kinds`; and standard input. A drift-guard test SHALL enumerate the harness message families by a static scan of the source under `scripts/lib/ci-parity/`: every `fail(` call site, and every string pushed onto the validity errors, reduced to its normalized template (the literal text with each `${...}` replaced by a placeholder). A fixture file SHALL hold at least one sample line per normalized template. The drift-guard test feeds the validity-bullet sample lines to the classifier with a `FAILED: <n> reference-validity violation(s)` header prepended, because the samples file holds bullets without a header and bullets count only after that header (R7). The test SHALL fail when a call site has no sample, when a sample matches no call site, and when any sample is classified `unclassified`. The samples SHALL cover every rule above, including the group and placement records and the `(reference)` records, so that a new, removed or reworded harness message fails the test rather than silently degrading the classification. The harness itself is not changed.
12. **R12 (packaging and checks).** The `github-actions` skill source SHALL bump `metadata.provenance.version`, and the built components SHALL be regenerated in the same change. The following SHALL pass: `task check-description-length`, `task check-metadata-keys`, `task check-skill-versions`, `task check-components`, and `task check-skill-quality -- github-actions` with no new finding. The CLI matrix SHALL stay untouched unless a change here touches a CLI integration point.

## Scenarios

### Happy path: stale derived pipeline

- **Given** a harness report whose only divergence is the composed `build-ci.ts --check` failure,
- **When** `classify-ci-drift.ts` reads it,
- **Then** it prints one record of kind `stale-derived-pipeline` with `action: auto`, exits `1`, and the session that follows `docs/runbooks/ci-drift-check.md` regenerates, re-runs the harness and shows the `OK:` line.

### Happy path: a session diagnoses and fixes on request

- **Given** a failed run whose log shows `Resource not accessible by integration` on a `GITHUB_TOKEN` call,
- **When** the user asks a session that has the `github-actions` skill to fix it,
- **Then** the session reads the log and the workflow before its first edit, grants only the permission the failing step needs, and its final report holds the symptom, a hypothesis naming the `Permission denial` category, quoted evidence and the fix.

### Happy path: clean harness

- **Given** harness output that ends in `OK:`,
- **When** the classifier reads it,
- **Then** it prints no record and exits `0`.

### Failure path: unknown harness message

- **Given** a `DRIFT:` record that matches no kind rule,
- **When** it runs,
- **Then** the record comes back as `unclassified` (structural lines such as the footer never do), the exit code is `1`, and the session that follows the runbook classifies it by hand or states the question it cannot resolve.

### Failure path: input is not harness output

- **Given** a file with no record, no `OK:` line and no `FAILED:` footer, or a harness `Error:` line,
- **When** the classifier reads it,
- **Then** it exits `3` with a precondition finding and prints no record.

### Failure path: a `FAILED:` footer or validity header with no divergence record is unreadable

- **Given** harness output that holds a `FAILED: <n> CI parity violation(s) detected` footer, or a `FAILED: <n> reference-validity violation(s)` header with no `- <error>` bullet after it, and no `DRIFT:` record, no `OK:` line and no unindented `Error:` line,
- **When** the classifier reads it,
- **Then** it exits `3` with one `precondition` finding stating that a `FAILED` line reports violations but no divergence record was found, and `data` is `null`, because the verdict is unreadable and the run must fail closed.

### Happy path (degraded): records with no footer and no `OK:` line still exit 1

- **Given** harness output that holds one or more divergence records but no `FAILED: <n> CI parity violation(s) detected` footer, no `OK:` line and no unindented `Error:` line (the harness aborted without printing a footer or an `Error:` line),
- **When** the classifier reads it,
- **Then** it exits `1` with every record classified, one error finding per record and no warning finding, because exit `1` already fails closed, and the session that follows the runbook compares the footer count it reads from the same file with the record count and reports the list as possibly partial when the footer is missing or its count differs.

### Failure path: judgment-bearing divergence

- **Given** a hand-authored job whose steps diverge from its capability,
- **When** a session that follows the runbook handles it,
- **Then** it proposes the change, states that it applied nothing, and names whether it believes the reference or the job is the intended truth.

### Failure path: prohibited fix requested

- **Given** a user who asks a session to add `continue-on-error: true` to a flaky step,
- **When** the session answers,
- **Then** it edits nothing yet, states the cost and the real fix from the prohibited-fix reference, and asks for the user's agreement.

## Out of scope

- The `github-actions`, `gitlab-ci` and `security` skills, and the `ci-configurator` and `security` agents, which have their own tickets. This work only adds two reference files, one pointer line and the section of R3 to `github-actions`.
- A build change that lets an agent ship `references/` or `scripts/` beside its flat file.
- A GitLab variant of the failure taxonomy.
- An eval runner for agents, and any change to the skill linter or the eval runner.
- Changing the drift-check harness, its messages or its exit codes.

## Open questions

- Decided (AUTO): sequencing. The implementation of this spec starts after the `github-actions` rewrite (#1939) has merged, because both edit the `github-actions` `SKILL.md` and its version; the spec-PR itself is independent.
- Decided (AUTO): `docs/ci-agent-probes.md` is the home of the probe set.
- Decided (AUTO): whether the new script and its tests need CI path-filter entries is settled at PLAN time against the three-surface CI budget.
- Decided (AUTO): confirmed. Neither source carries a friction paragraph, so R10 adds the one-line `harness-report` pointer instead of replacing text.
