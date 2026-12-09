---
id: "0292"
slug: pr-logbook-pilot
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2153
version: 3.3.0
---

# Pilot the pr-logbook modernization with frozen evals, bundled scripts and a measured delta

*Delta 05 of `specs/0292-pr-logbook-pilot.md`, building on delta-01 to delta-04. Source: the plan review of issue #2153 (seat `plan/2153`, pass 1, findings v1-F1 and v1-F5) and the ledger entry s2-F1 on issue #961. It corrects the approved, still unimplemented delta-04, whose ADR-0024 reasoning applies unchanged: the change stays one behaviour of the `pr-logbook` agent, and only the resolution rules of `check-references.ts` change. Three rules of R30 were wrong or too narrow: the `task` rule read only the last `:` segment although a task name may itself contain colons, the `yarn` rule treated built-ins such as `yarn install` as targets, and `--base` ignored a name added then removed on the branch, which the skill keeps as a reverted wrong turn. Version 3.3.0, a MINOR bump: resolution only widens, so a body that resolved under delta-04 still resolves, and nothing is implemented yet. Requirements modified: R30 and R32. This delta opens no question.*

## ADDED

None.

## MODIFIED

**R30 d, `task` target (v1-F1).** Original (delta-04): "a `task` target when the segment after its last `:` is a mapping key indented under the top-level `tasks:` key of a tracked YAML file (a task included under a namespace, such as `ci:pre-push`, is declared without its namespace, and the namespace is not checked)". Replacement: a `task` target resolves when the target itself, or any of its `:`-delimited suffixes, equals a declared task name. A declared task name is a mapping key, unquoted or quoted, indented under the top-level `tasks:` key of a tracked YAML file; the key is the text before the YAML separator (a `:` followed by whitespace or the end of the line), so a key may contain colons. For `e2e:build:claude` the candidates are `e2e:build:claude`, `build:claude` and `claude`. Namespaces are still not checked. Reason: this repository declares `build:base` and `build:claude` in `taskfiles/e2e.yml`, included under the `e2e` namespace by `Taskfile.yml`, so `task e2e:build:claude` is real and the last-segment rule would have rejected it. A target matching no candidate stays an `unresolved-target` finding.

**R30 d, `yarn` target (s2-F1).** Original (delta-04): "the target after `task` (first non-option argument), after `make`, and after `npm run`, `pnpm run` or `yarn` is checked as a *declared target*". Replacement: the target after `task` (first non-option argument), after `make`, and after `npm run`, `pnpm run` or `yarn run` is checked as a declared target. A bare `yarn <word>` is not checked, because it may be a yarn built-in (`install`, `add`) and not a script. A `yarn run` target is declared as an `npm run` target is, by a key of the `scripts` object of a tracked `package.json`.

**R30 b and c with `--base` (v1-F5).** Original (delta-04): "`--base <rev>` (optional; when given, a reference present only at the base, that is removed by the change, resolves)". Replacement: when `--base` is given, a reference present only at the base still resolves, and two cases are added, for a file or name that the branch added then removed and which therefore exists at neither the head nor the base. A path also resolves when a commit in `<base>..<head>` added, modified or deleted a file at that path (`git log --name-only`). An identifier (c, and a dotted token falling back to it under b) also resolves when a commit in that range changed its number of occurrences (`git log -S`, fixed string). Declared targets (R30 d) are unchanged by `--base`: a task, make, npm or yarn target resolves only where its tool declares it at the head or the base. Without `--base` none of this applies. The script still makes no network call and writes nothing. Reason: the skill keeps a reverted wrong turn in the logbook, and the reference check must not reject the entry for naming it.

**R32 (tests), as added by delta-04.** Addition to the list of cases that R32 requires at least: a namespaced task whose name contains a colon, declared in an included Taskfile and cited with its namespace (`e2e:build:claude`), a `yarn install` that is not checked, and a path created then deleted on the branch that resolves with `--base` and is unresolved without it, together with an identifier added then removed on the branch under the same two conditions.

**Scenarios, added.**

- **Given** a repository whose `Taskfile.yml` includes `taskfiles/e2e.yml` under the namespace `e2e` and whose `taskfiles/e2e.yml` declares the key `build:claude` under `tasks:`, and a body citing `task e2e:build:claude` in a `sh` fence, **When** `check-references.ts --body-file body.md` runs, **Then** the target resolves through its suffix `build:claude` and the script exits 0 with `unresolved` empty.
- **Given** a body citing `task e2e:build:codex` in a `sh` fence and no task named `e2e:build:codex`, `build:codex` or `codex`, **When** the script runs, **Then** one finding with rule `unresolved-target` names the text and its line, and the script exits 1.
- **Given** a body citing `yarn install` in a `sh` fence, **When** the script runs, **Then** that line is not checked and causes no finding.
- **Given** a body citing `docs/scratch-notes.md`, a file that a commit of the branch added and a later commit deleted, **When** the script runs with `--base origin/main`, **Then** the reference resolves and the script exits 0; **When** it runs without `--base`, **Then** a finding with rule `unresolved-path` is reported and the script exits 1.

## REMOVED

None.
