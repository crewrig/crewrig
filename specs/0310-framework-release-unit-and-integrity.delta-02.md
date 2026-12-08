---
id: "0310"
slug: framework-release-unit-and-integrity
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 2068
version: 1.2.0
---

# Framework release unit and release integrity (WP2 of epic 1822)

Delta 02 of [spec 0310](0310-framework-release-unit-and-integrity.md), raised by [#2068](https://github.com/crewrig/crewrig/issues/2068), a follow-up of the plan review of #2062 (finding v1-F2). R2 makes the extension release engine refuse an extension directory named exactly `crewrig`. A directory named `crewrig-<suffix>` (for example `crewrig-vscode`) produces the tag `crewrig-vscode-v1.0.0`, which the `crewrig-v*` tag rulesets of R8 match: ruleset (a) blocks its creation and ruleset (c) freezes it. The owner accepted the gap on 2026-11-18; no such extension exists today (`ls extensions/*/` lists `hello-world` only, in `extensions/core/`, checked on `release/1822-distribution`). The engine's guard is `assertNoCrewrigExtension` in `scripts/lib/monorepo-release/extension-dirs.ts`, called from `scripts/lib/monorepo-release/main.ts:76`; today it compares the directory basename for equality with `crewrig`.

The version is MINOR (1.1.0 to 1.2.0): the delta widens a refusal and invalidates no existing requirement or scenario, and delta 01 treated the same kind of tightening (modified wording, new requirements) as MINOR. No extension is affected today, so no adopter behaviour changes.

## ADDED

Nothing is added.

## MODIFIED

Original, R2:

> It SHALL refuse, exit non-zero and create no tag when a directory of `extensions/*/*` is named `crewrig`, which keeps `<ext>-v*` and `crewrig-v*` disjoint (0288 R9). When no extension is so named it SHALL behave exactly as before.

Replacement:

> It SHALL refuse, exit non-zero and create no tag when a directory of `extensions/*/*` has a name that starts with `crewrig` (the name `crewrig` itself included, `crewrig-vscode` for example), which keeps `<ext>-v*` and `crewrig-v*` disjoint (0288 R9): the tag of such an extension is matched by the `crewrig-v*` rulesets (a) and (c) of R8. The match SHALL be case-sensitive and on the directory basename only, so a name that merely contains `crewrig` elsewhere (`my-crewrig`) is not refused. The refusal message SHALL name the offending directory and the collision with the framework tag `crewrig-v*`. When no extension name starts with `crewrig` it SHALL behave exactly as before.

Original, R12:

> and a directory named `crewrig` under `extensions/*/*` (refused, R2).

Replacement:

> and a directory named `crewrig` and a directory with a prefixed name such as `crewrig-vscode` under `extensions/*/*` (both refused, R2), with a name that contains `crewrig` without starting with it, such as `my-crewrig`, not refused.

Original, scenario "An extension is named `crewrig`":

> Given a directory `extensions/core/crewrig`
> When `scripts/monorepo-release.ts` runs
> Then it exits non-zero naming the collision and creates no tag; with no such directory its output and tags are unchanged.

Replacement (the scenario is kept for the exact name and extended by the three below):

> Given a directory `extensions/core/crewrig`
> When `scripts/monorepo-release.ts` runs
> Then it exits non-zero naming the directory and the collision with `crewrig-v*` and creates no tag; with no extension name that starts with `crewrig` its output and tags are unchanged.

**Scenario:** An extension name starts with `crewrig`

Given a directory `extensions/core/crewrig-vscode`
When `scripts/monorepo-release.ts` runs
Then it exits non-zero, its message names `extensions/core/crewrig-vscode` and the collision with the framework tag `crewrig-v*`, and it creates no tag (`crewrig-vscode-v1.0.0` is never produced).

**Scenario:** A name that merely contains `crewrig` is accepted

Given a directory `extensions/core/my-crewrig`
When `scripts/monorepo-release.ts` runs
Then it is not refused on account of that name and behaves as before.

**Scenario:** The existing extension is unaffected

Given only `extensions/core/hello-world`
When `scripts/monorepo-release.ts` runs
Then its output and tags are exactly those of before this delta.

**Rejected alternative.** Refuse only the names that collide with the `crewrig-v*` patterns, that is `crewrig` and names starting with `crewrig-v`. Rejected: the owner asked for the whole `crewrig` prefix (#2068), which reserves the namespace for the framework and stays robust to a future `crewrig*` ruleset pattern. The cost accepted: a name such as `crewrigger` is refused although its tag would not collide today.

## REMOVED

Nothing is removed.

## Out of scope

- Case-insensitive matching (`CrewRig-vscode`): the match stays case-sensitive as today's equality is; the rulesets of R8 are themselves case-sensitive tag patterns, so a differently cased name does not collide.
- Any change to the tag format, the release-pull-request flow or the trigger of the extension engine, and to R10's exception.
- Renaming or migrating an existing extension; none starts with `crewrig`.

## Open questions

None.
