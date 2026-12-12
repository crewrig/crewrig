---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 4.0.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

Delta 04 of [spec 0320](0320-organization-author-tooling.md), raised by the cold review and the security pass of pull request 2318 (issue #2237). Pointers read at `origin/release/1822-distribution` @ `2d3c89a0` on 2026-12-12.

Evidence. R15 says that `author promote` "SHALL NOT run `git`", while R15 (b) has it run the checks of R12, and the version check of R12 (c) reads git. The implementation in pull request 2318 runs only read-only plumbing for that check and no git command that changes state; the text says more than the behaviour and contradicts itself. R15 also prints a third next step, "run `node crewrig setup` again", and `setup` refuses a run with no `--cli` (spec 0315 R2, which requires one of `claude`, `gemini`, `copilot`, `antigravity`), so the printed step is not a command that works. Last, the implementation accepts for `<name>` only ASCII letters, digits, `.`, `_` and `-`, because the promotion builds paths from it; R15 says nothing of what a name may be, nor how two names collide beyond "the same name", so a community component that `author check` accepts but whose name falls outside that rule cannot be promoted, with no requirement saying so.

Cumulative effect: one sentence of R15 is amended in place below, and one requirement is added, R26. Every other requirement and scenario of spec 0320 is unchanged, in particular R2 (what the commands write) and R12. Version: MAJOR (`3.0.0` to `4.0.0`): R15 is modified while its implementation (pull request 2318, open) is in flight, as `docs/spec-format.md` (Versioning) treats a modified requirement; 2318 is aligned with this delta in the same ticket. The `small` tier covers only the edits this delta makes in spec 0320's own text; the implementation stays in the pull requests of 0320 R19.

## ADDED

**R26 (what `author promote` may run, which names it takes, and the order of its refusals).** `author promote` SHALL run no git command that changes state (`add`, `mv`, `rm`, `commit`, `stash`, `checkout`, `reset`, `restore` or any other that writes the index, the work tree or the object store); the version check of R12 (c), which the checks of R15 (b) include, reads git through read-only plumbing only (`rev-parse`, `ls-tree`, `check-attr`, `hash-object`, `cat-file`), with `GIT_OPTIONAL_LOCKS=0`, so that `.git` is byte-identical before and after a run, whatever its outcome (R2). The `<name>` of a promotion SHALL be a single path segment made of ASCII letters, digits, `.`, `_` and `-`, starting with a letter or a digit, not ending with a dot, and not a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9` and `LPT1` to `LPT9`, in any letter case, with or without an extension), so that it cannot name a path outside the component directory; a `<name>` that breaks that rule is a usage error, exit 2, writing nothing, which extends the usage errors of R1 as R24 does for an unknown skill. A community component whose name falls outside that rule is therefore not promoted by this version, even when `author check` accepts it; the author renames it first (open question 1). The collision rule of R15 (a) is this: a promotion is refused when the directory of the same type in `artifacts/org/` holds an entry whose name, with a `.md` suffix removed for a command, equals `<name>` after Unicode normalization to NFC or to NFD and conversion to lower case, and, because a command and a skill claim one landing zone (rule 6 of the format), when the directory of the other of these two types in `artifacts/org/` or in `artifacts/community/` holds such an entry; this makes `Foo` and `foo` collide even on a case-sensitive file system. The refusals come in this order, each exit 1 naming the path and writing nothing unless said otherwise: (1) a usage error, exit 2 (R1 and the name rule); (2) the organization-directory check; (3) a source that does not exist; (4) a link or a junction on the source path or inside the component, or a realpath outside the organization directory, then any entry of the component that is neither a regular file nor a directory (a pipe, a device, a socket) and any regular file that has more than one name (a hard link; not applied on a platform that does not report link counts); (5) a destination that exists or sits behind a link; (6) a name collision as above; (7) an error among the findings of the checks of R15 (b); only then a dry run prints the move and exits 0, or the move happens.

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

**Scenario:** A name that differs only by case collides

```text
Given an organization directory whose `artifacts/org/skills/` holds `Foo` and a community skill `foo` that passes the checks
When  the author runs `node crewrig author promote skill foo`
Then  the command exits 1 naming `artifacts/org/skills/Foo`, and nothing is written; the same holds for a command `foo.md` in `artifacts/org/commands/` against the skill `foo`.
```

**Scenario:** A component holding a pipe or a hard link is not promoted

```text
Given a community agent whose directory holds a named pipe, and a community skill holding a regular file with a second name
When  the author runs `node crewrig author promote` for each
Then  each exits 1 naming the entry and writes nothing, and no entry is opened.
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

Out of scope, for this delta: the checks of R12; any rule on the length of a name (no requirement of this spec or of spec 0315 owns a figure for it).

## Open questions

- [RESOLVED 2026-12-12 owner gate delegated to the coordinator: approved as proposed] 1. Names outside ASCII. Proposal: refuse them in this version (R26 limits a promoted name to ASCII; the comparison of R26 defines how an existing entry collides with it). Alternative, for a later delta: accept non-ASCII names for a promotion, which would need the rules of the format for such names.
