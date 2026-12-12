---
id: "0320"
slug: organization-author-tooling
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2237
version: 3.0.0
---

# Organization author tooling: authoring checks, format reference, authoring skill, promotion and prices (WP15 of epic 1822)

Delta 03 of [spec 0320](0320-organization-author-tooling.md), raised by the security re-checks of pull request 2311 (issue #2237). Pointers read at `origin/release/1822-distribution` @ `30fcab3b` on 2026-12-12.

Evidence. R12 (c) says that a directory that is not a git work tree, or with no base, "skips the check with one notice and does not change the code", and R11 says that `--strict` turns every warning into an error. The security re-check of pull request 2311 found two consequences. First, a skipped version check was not a warning, so `author check --strict` exited 0 on a directory whose version gate had not run at all, which defeats `--strict` in a continuous-integration job that has no upstream. Second, the version check compared names read from the base tree, and one path with an odd name (a control character, a line break, a leading quote or a byte that is not UTF-8) anywhere in that tree made the whole check a notice with exit 0, so a contributor could disable the gate by committing one such file. The implementation of R11 and R12 (c) in 2311, which is in flight, now behaves as this delta says; this delta aligns the text with it.

Cumulative effect: one sentence of R11 and one clause of R12 (c) are amended in place below, and one requirement is added, R25. Every other requirement and scenario of spec 0320 is unchanged, in particular R2, R12 (a), (b), (d) and (e), and R15, whose checks on a promoted component are those of R12. Version: MAJOR (`2.0.0` to `3.0.0`): R11 and R12 (c) are modified while their implementation (pull request 2311, open) is in flight, as `docs/spec-format.md` (Versioning) treats a modified requirement; 2311 is aligned with this delta in the same ticket. The `small` tier covers only the edits this delta makes in spec 0320's own text; the implementation stays in the pull requests of 0320 R19.

## ADDED

**R25 (component locations, odd names and a skipped version check).** A **component location** is a path beneath `artifacts/<tier>/skills/`, `artifacts/<tier>/agents/` or `artifacts/<tier>/commands/` with `<tier>` one of `org` and `community`. A path of the base tree is **odd** when it starts with the double-quote character `"`, or holds a Unicode control character (category Cc: the C0 controls, which include the tab, the line feed and the carriage return, DEL and the C1 controls) or the replacement character U+FFFD, which is also what a byte that is not valid UTF-8 decodes to, because git cannot name such a path unambiguously to the commands that judge it. The version check of R12 (c) SHALL NOT compare an odd path outside every component location and SHALL give no notice for it: the rest of the tree is compared as usual, so an unbumped modified source is still an error. When an odd path lies beneath a component location, the check SHALL be skipped as a whole with one notice that names the reason. These rules apply to a run that selects at least one component: with no component to check the version check does not run, and gives no notice and no finding, `--strict` included. A skipped version check, whatever its reason (not a git work tree, no base, an unresolvable base, a git command that the check needs failing (listing the base tree, reading the attributes of the working files, or hashing them), or an odd path beneath a component location), SHALL with `--strict` also give one error finding of rule `versions-skipped` and the exit code 1, and SHALL in the default run give the notice only and leave the exit code unchanged; with `--json` the finding is in `findings`, the notice stays in `data.notices`, `ok` is false under `--strict`, and `data.base` is null whenever the check was skipped, including when a base had been resolved and the check was then skipped (an odd path beneath a component location, or a failing git command), as well as when no base was resolved.

**Scenario:** An odd name outside a component does not disable the gate

```text
Given a git organization directory whose base tree holds `docs/a<TAB>b` and an unbumped, modified `artifacts/org/skills/alpha/SKILL.md` that carried a provenance version at the base
When  the author runs `node crewrig author check --base <ref>`
Then  the output holds the error of the version check of R12 (c) for that source (the version is not bumped), no notice, and the exit code is 1.
```

**Scenario:** An odd name beneath a component skips the check, and `--strict` fails it

```text
Given the same directory, with the odd name at `artifacts/org/skills/alpha/refs/a<TAB>b.md`
When  the author runs `node crewrig author check --base <ref>`, then the same command with `--strict`
Then  the first prints one `versions: skipped (...)` notice and exits 0, and the second also prints an error of the rule `versions-skipped` and exits 1.
```

**Scenario:** A directory that is not a git work tree under `--strict`

```text
Given an organization directory that is not a git work tree and holds at least one component
When  the author runs `node crewrig author check --strict`
Then  the notice `versions: skipped (...)` and an error `[versions-skipped]` are printed, and the exit code is 1; without `--strict` the notice alone is printed and the code is 0.
```

## MODIFIED

### R11 (`author check`)

One sentence changes; every other sentence of R11 is byte-identical.

Original sentence:

```text
`--strict` turns every warning into an error.
```

Replacement sentence:

```text
`--strict` turns every warning into an error, and a version check that was skipped is an error too (R25).
```

### R12 (c) (the version check)

One clause of item (c) changes; every other part of R12 is byte-identical.

Original clause:

```text
a directory that is not a git work tree, or with no base, skips the check with one notice and does not change the code.
```

Replacement clause:

```text
a directory that is not a git work tree, or with no base, skips the check with one notice and does not change the code, unless `--strict` makes the skip an error; an odd path of the base tree is handled as R25 says.
```

## REMOVED

(none)

Out of scope, for this delta: the checks (a), (b), (d) and (e) of R12; the order of the refusals of `author evals` (delta-02); the property of R15 that a promotion runs the checks on the promoted component only.
