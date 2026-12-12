---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 2.0.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

Delta 02 of [spec 0320](0320-organization-author-tooling.md), raised while implementing R13 (issue #2237, pull request 2311). Pointers read at `origin/release/1822-distribution` @ `5aeb08b8` on 2026-12-12.

Evidence. R13 says that `author evals` without `--mock` "needs Claude Code installed and logged in" and exits 1 when it is not. The implementation of the command (scripts/lib/skill-evals/, the runner of fork mode) shows that a real run needs more than that, and that part of it cannot exist in an organization repository. The runner declares the spend of the run by executing `scripts/usage-task.ts` of the repository it is run in (`scripts/lib/skill-evals/usage.ts`): an organization repository holds no such file, the archive does not ship it, and running it from the organization directory would execute organization code. The runner also needs a branch named `<prefix>/<NNNN>-<slug>` or a `--ticket`, and an `origin` remote that names an `owner/repo`, to attribute the spend; the command accepts no `--ticket`. Its executor uses process groups and is Unix-only. A real run therefore exits 1 in every organization repository today, with a runner message that names options the command does not have.

Decision (the coordinator, on behalf of the owner, 2026-12-12): real evals runs are out of scope for the distribution model in this version. `author evals` keeps `--mock`, which exercises the wiring and the output rules offline, and refuses a real run with a clear message. A later delta of this spec may add real runs (open question 1).

Cumulative effect: one sentence of R13 and one bullet of the Out of scope list are amended in place below (no scenario is modified), and one requirement is added, R24. The Intent of spec 0320 and the P-authoring bullet of spec 0288 delta-05, which promise that the author can run the skill evals, are read as "run the skill evals offline with `--mock`" until the later delta of open question 1; neither text is edited. Every other requirement and scenario of spec 0320 is unchanged, in particular R2 (what the commands write), R19 and the `--out` rule of R13 itself. Version: MAJOR (`1.1.0` to `2.0.0`): R13 is modified in a way that invalidates the in-flight implementation of R13 (pull request 2311, open), which is aligned with this delta in the same ticket, as `docs/spec-format.md` (Versioning) says for a modified requirement. The `small` tier covers only the edits this delta makes in spec 0320's own text; the implementation stays in the pull requests of 0320 R19.

## ADDED

**R24 (a real evals run is refused, and says so).** `author evals` without `--mock` SHALL, after the checks below have passed and before the runner starts, exit 1 with one message, write nothing, start no child process and run no file of the organization directory. The message SHALL say that a real evals run is not offered from an organization repository in this version and that `--mock` checks the wiring offline; it SHALL promise nothing about where else evals run, name no option the command does not accept, no `task` target and no path that is not an organization-directory path (0288 R38 (d)). The order of the refusals is fixed so that an author sees the first real problem: (1) a usage error is exit 2; (2) a failed organization-directory check is exit 1; (3) an unknown skill, or a skill name that exists in both tiers (an ambiguous one), is exit 2, an extension of the usage errors of R1 on the model of R11, where an unknown component name is a usage error too: the argument names nothing the command can act on; (4) an `--out` that is not inside `dist/` is exit 1 (R13); (5) a skill with no evals file is exit 1 naming the expected path; (6) only then the refusal of a real run. Steps (1) to (5) apply with or without `--mock`, so that `author evals ghost --mock` is exit 2 as `author evals ghost` is. The content of an existing evals file is not read before the refusal: an invalid file is reported by a `--mock` run, which runs the checks of the runner.

**Scenario:** A real run is refused

```text
Given an organization directory with a skill that ships a valid `evals/evals.json`
When  the author runs `node crewrig author evals <skill>` without `--mock`
Then  the command exits 1 with one message that says a real run is not offered here and that `--mock` checks the wiring, starts no child process, and the tree of the organization directory, `.git` included, is unchanged.
```

**Scenario:** The refusal comes after the other checks

```text
Given an organization directory with no skill named `ghost`, and a skill with no `evals/evals.json`
When  the author runs `node crewrig author evals ghost`, then `node crewrig author evals <that skill>`, both without `--mock`
Then  the first exits 2 naming the unknown skill, the second exits 1 naming the expected evals path, and neither prints the refusal of a real run; and `--out ../x` with a valid skill and no `--mock` exits 1 with the `--out` refusal, not the refusal of a real run.
```

## MODIFIED

### R13 (`author evals`)

One sentence changes; every other sentence of R13 is byte-identical.

Original sentence:

```text
Without `--mock` it needs Claude Code installed and logged in and, when it is not, exits 1 with one message naming the missing precondition; `--mock` needs neither and exits with the outcome of the mock executor, so that CI can exercise the wiring offline.
```

Replacement sentence:

```text
Without `--mock` it SHALL refuse, as R24 says; `--mock` needs neither Claude Code nor a login and exits with the outcome of the mock executor, so that CI can exercise the wiring offline.
```

### Out of scope

The bullet "Running real evals in CI: they need a logged-in Claude Code, so CI exercises `--mock` only." is replaced by:

```text
- Running real evals from an organization repository (R24): they need a usage declaration, a ticket and a Unix host that an organization repository does not have; this version offers no way to run them, and a later delta of this spec may add one.
```

## REMOVED

(none)

Out of scope, for this delta: real evals runs (open question 1); the `--mock` behaviour and the `--out` rule, which R13 keeps.

## Open questions

- [RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed (option B)] 1. Real evals runs from an organization repository. Proposal: refuse them (R24) in this version, as decided. Alternative, for a later delta if the owner asks: the command declares the usage through the version root's usage command run from the organization directory, accepts an optional `--ticket`, and states the Unix-only constraint.
