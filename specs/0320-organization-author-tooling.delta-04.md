---
id: "0320"
slug: organization-author-tooling
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 4.0.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

Delta 04 of [spec 0320](0320-organization-author-tooling.md), raised by the cold review and the security pass of pull request 2318 (issue #2237). Pointers read at `origin/release/1822-distribution` @ `2d3c89a0` on 2026-12-12.

Evidence. R15 says that `author promote` "SHALL NOT run `git`", while R15 (b) has it run the checks of R12, and the version check of R12 (c) reads git. The implementation in pull request 2318 runs only read-only plumbing for that check and no git command that changes state; the text says more than the behaviour and contradicts itself. R15 also prints a third next step, "run `node crewrig setup` again", and `setup` refuses a run with no `--cli` (spec 0315 R2, which requires one of `claude`, `gemini`, `copilot`, `antigravity`), so the printed step is not a command that works. Last, the implementation accepts for `<name>` only ASCII letters, digits, `.`, `_` and `-`, because the promotion builds paths from it and compares names case-folded; R15 says nothing of what a name may be, so a community component that `author check` accepts but whose name falls outside that rule cannot be promoted, with no requirement saying so.

Cumulative effect: one sentence of R15 is amended in place below, and one requirement is added, R26. Every other requirement and scenario of spec 0320 is unchanged, in particular R2 (what the commands write) and R12. Version: MAJOR (`3.0.0` to `4.0.0`): R15 is modified while its implementation (pull request 2318, open) is in flight, as `docs/spec-format.md` (Versioning) treats a modified requirement; 2318 is aligned with this delta in the same ticket. The `small` tier covers only the edits this delta makes in spec 0320's own text; the implementation stays in the pull requests of 0320 R19.

## ADDED

**R26 (what `author promote` may run, and which names it takes).** `author promote` SHALL run no git command that changes state (`add`, `mv`, `rm`, `commit`, `stash`, `checkout`, `reset`, `restore` or any other that writes the index, the work tree or the object store); the version check of R12 (c), which the checks of R15 (b) include, reads git through read-only plumbing only (`rev-parse`, `ls-tree`, `check-attr`, `hash-object`, `cat-file`), with `GIT_OPTIONAL_LOCKS=0`, so that `.git` is byte-identical before and after a run, whatever its outcome (R2). The `<name>` of a promotion SHALL be a single path segment made of ASCII letters, digits, `.`, `_` and `-`, starting with a letter or a digit, not ending with a dot or a space, and not a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9` and `LPT1` to `LPT9`, with or without an extension), so that it cannot name a path outside the component directory and so that the comparison of R15 by case-folded name is defined; any other `<name>` is a usage error, exit 2, writing nothing. A community component whose name falls outside that rule is therefore not promoted by this version, even when `author check` accepts it; the author renames it first (open question 1).

**Scenario:** A promotion runs no state-changing git

```text
Given an organization directory that is a git work tree with a community skill that passes the checks, and a git shim on the PATH that records its calls
When  the author runs `node crewrig author promote skill <name>`
Then  every recorded git call is one of `rev-parse`, `ls-tree`, `check-attr`, `hash-object` and `cat-file`, `.git` is byte-identical after the run, and the skill is moved.
```

**Scenario:** A non-ASCII name is not promoted

```text
Given a community skill whose directory name holds a non-ASCII letter and that `author check` accepts
When  the author runs `node crewrig author promote skill <that name>`
Then  the command exits 2 as a usage error and writes nothing; the same skill under an ASCII name is promoted.
```

**Scenario:** The printed next steps work

```text
Given a successful promotion
When  the author runs the third printed step with one of the four CLI names in place of `<cli>`
Then  `node crewrig setup --cli <cli>` is accepted by the setup command (it is not a usage error).
```

## MODIFIED

### R15 (community to organization)

One sentence changes; every other sentence of R15 is byte-identical.

Original sentence:

```text
It SHALL NOT run `git`, change the component's text, or bump its version (a move is not a content change, R12 (c)); it SHALL print the three next steps: run `node crewrig build`, commit the move for review, and run `node crewrig setup` again, whose install record removes the sandbox placement and installs the organization one (0315 delta-04 R25).
```

Replacement sentence:

```text
It SHALL NOT change the component's text or bump its version (a move is not a content change, R12 (c)), and it runs no git command that changes state (R26); it SHALL print the three next steps: run `node crewrig build`, commit the move for review, and run `node crewrig setup --cli <cli>` again, with `<cli>` one of `claude`, `gemini`, `copilot` and `antigravity` (0315 R2), whose install record removes the sandbox placement and installs the organization one (0315 delta-04 R25).
```

## REMOVED

(none)

Out of scope, for this delta: the checks of R12 and the order of the refusals of R15; any rule on the length of a name (no requirement of this spec or of spec 0315 owns a figure for it).

## Open questions

- [AUTO-PARKED] 1. Names outside ASCII. Proposal: refuse them in this version (R26), because the comparison of names by case folding and by Unicode normalization across file systems is not specified. Alternative, for a later delta: define the comparison (a normalization form and a folding) and accept such names.
