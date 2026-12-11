---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2256
version: 1.1.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Extends the refusal of an escaping link of R16 of delta-04 to its class (i), after the security review of PR #2255 (finding 3, LOW, issue #2256). Pointers read at `origin/release/1822-distribution` @ `126930c6` on 2026-12-11.

Evidence. Delta-04 R16 refuses a source path that is, or passes through, a link resolving outside the organization directory for the classes (ii) to (iv) only. The class (i) row of `OVERLAY_CLASSES` in `scripts/lib/setup/org-roots.ts` (`organization-owned`: `config/ORGANIZATION.md`, `config/TOOLS.md`, `config/SOUL.md`, `config/PROFILE.md`, `config/teams`, `config/expertise`, `config/level`) carries `refuseEscapingLinks: false`, so `overlayPath` does not call `refuseEscapingLink` for it. A committed `config/TOOLS.md -> ~/.aws/credentials` in an organization repository is then copied into the CLI rules home, whence it reaches the model context. In this commit `build` (`compileOrganization`, the preflight of tiers and of `*.org.*` files) reads no class (i) path; `setup` reads them (`steps-rules.ts`, `steps-rules-pick.ts`).

Cumulative effect: R16 of delta-04 is amended in place for the one sentence that lists the refused classes (below), and R32 is added. Every other requirement and scenario of the parent and of delta-01 to delta-05 is unchanged, in particular the definition of "escaping" in R16, the absent case of R17, the personal files of R6 of the parent, and the checkout run of R16.

## ADDED

**R32 (no class of the table is exempt).** In a two-root run, a source path of class (i) of R16 SHALL be refused under the same rule as the classes (ii) to (iv): each entry listed in class (i), and any path beneath `config/teams`, `config/expertise` or `config/level` (a catalogue entry, or the directory itself), SHALL be refused when it is, or passes through, a symbolic link (or a Windows junction) that resolves outside the organization directory. "Escaping" has the meaning of R16: a link in the middle of the path counts as much as the last segment, a dangling link is judged by the place it names, and a link that loops is refused. The refusal ends the command with code 1 and a message naming the path (relative to the organization directory, control characters escaped), and nothing is read through the link. The refusal SHALL be raised before `setup` writes anything, by the preflight of R17, so that no file from before or after the refused one is installed either: nothing from a refused path SHALL be written into the CLI rules home or anywhere else, and no partial install of it remains. A link that resolves inside the organization directory (for instance `config/TOOLS.md -> shared/tools.md`) SHALL remain accepted and be read as a regular file; a class (i) path that does not exist SHALL keep its behavior as the absent case of R17 (and, for `config/SOUL.md` and `config/PROFILE.md`, the permitted absence of R6 of the parent), unchanged. No class of the table of R16 SHALL be exempt from the refusal: a test SHALL assert, for every row of the exported table, that a path of that row which is a link to a file outside the organization directory is refused, so that a row added later cannot regress silently, and a test SHALL assert the three results above (escaping refused, inside accepted, absent unchanged) for class (i).

### Scenario "a committed link to a credentials file is refused"

```text
Given an organization directory whose `config/TOOLS.md` is a committed symbolic link to `~/.aws/credentials`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/TOOLS.md`, and nothing is written into the CLI rules home or the rest of the CLI configuration, including the files that precede `config/TOOLS.md` in the install order.
```

### Scenario "a link in the middle of the path is refused"

```text
Given an organization directory whose `config/teams` is a symbolic link to a directory `/elsewhere/teams` outside it
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `config/teams`, and no team file is offered, read or installed from it.
```

### Scenario "a link that stays inside the organization directory is accepted"

```text
Given an organization directory whose `config/TOOLS.md` is a symbolic link to `shared/tools.md`, a regular file of the same directory
When  the user runs `node crewrig setup --cli claude`
Then  the command reads `config/TOOLS.md` as it would a regular file, installs its content, and exits 0.
```

### Scenario "an absent personal file is unchanged"

```text
Given an organization directory without `config/SOUL.md` and without `config/PROFILE.md`
When  the user runs `node crewrig setup --cli claude`
Then  the behavior is what it was before this delta: the command does not fail on the absence, and exits 0.
```

### Scenario "build is unchanged"

```text
Given an organization directory whose `config/TOOLS.md` is a symbolic link to a file outside it, and no other defect
When  the user runs `node crewrig build`
Then  the exit code and the output are those of a run before this delta, because `build` reads no class (i) path; the refusal is that of `setup`.
```

## MODIFIED

### Delta-04 R16, the sentence on refused classes

Original sentence:

```text
A source path of class (ii) to (iv) SHALL be refused, with the code 1 and a message naming the file, when it is, or passes through, a symbolic link that resolves outside the organization directory; a path that does not exist is the absent case of R17.
```

Replacement:

```text
A source path of class (i) to (iv) SHALL be refused, as R32 of delta-06 states for class (i), with the code 1 and a message naming the file, when it is, or passes through, a symbolic link that resolves outside the organization directory; a path that does not exist is the absent case of R17.
```

## REMOVED

(none)

Out of scope.

- The single-root (checkout) run: every path keeps resolving to the repository root and no link is judged, as R16 says.
- The reading of the link's target content, and any rule on which files an organization may commit: only a link that leaves the organization directory is refused.
- A deliberate escape hatch for a link to a file outside the organization directory (see the open question).
- The classes (ii) to (iv), whose refusal is unchanged.

Open questions.

- [AUTO-PARKED, proposed resolution: no] Does an owner want an escape hatch for the personal files `config/SOUL.md` and `config/PROFILE.md`, symlinked to a dotfiles repository outside the organization directory? Proposed answer: no, the same rule applies and the user copies the file, since those files reach the model context too. A search of `docs/` found no mention of such a symlink workflow, so nothing shows it as an intended one; R32 applies to them. The user audits this in the spec PR.
