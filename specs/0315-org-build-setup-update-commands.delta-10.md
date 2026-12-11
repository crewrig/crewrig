---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2284
version: 1.10.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Gives the Antigravity `mcp-servers` of a tier the file that Antigravity CLI reads, after issue #2284. Pointers read at `origin/release/1822-distribution` @ `29cb372a` on 2026-12-11.

Evidence. R19 (delta-04) installs the authored type `mcp-servers` of a tier "to the destination that fork mode gives" and names, for Antigravity, "`policies` and `mcp-servers` to its rules and settings". Fork mode (`scripts/manage-antigravity-component.ts`) and the two-root `setup` tier install (`installDeclaration` in `scripts/lib/setup/tier-authored.ts`) reuse one descriptor, `ANTIGRAVITY.mcp.file` (`scripts/lib/manage/descriptors.ts:109`), which names `~/.gemini/antigravity-cli/settings.json`. Observation on issue #2284 (`https://github.com/crewrig/crewrig/issues/2284#issuecomment-7626333756`, `agy` 1.5.29, isolated `HOME`): only `~/.gemini/config/mcp_config.json` is listed by `agy mcp list`, written by `agy mcp add`, and spawned at start-up; a server in `settings.json` is neither listed nor spawned. The file `mcp-servers.org.json` (R21) already writes `~/.gemini/config/mcp_config.json` (`scripts/lib/setup/cli-antigravity.ts:62`), so one Antigravity run holds two destinations for one kind of entry, and the tier one never works. Spec 0255 delta-06 (ticket 2284, spec-PR #2295) owns the destination contract (requirements 6, 8 and 22 of spec 0255) and moves the descriptor value; this delta only brings R19 and the quote of delta-07 R37 into line.

Cumulative effect: R19 of delta-04 (as amended in place by delta-07) is amended in place, one clause; the quote of spec 0255 requirement 8 in R37 of delta-07 is refreshed in place, one sentence; the out-of-scope bullet of delta-07 that tracks #2284 is marked resolved. No requirement is added: R47 and above are not used (open question 1 states why R25 needs none). Every other requirement and scenario of the parent and of delta-01 to delta-09 is unchanged, in particular R21 and R33 to R37 (delta-07), R38 (delta-08), R39 to R46 (delta-09), the install record of R25, and the destination of `policies` (the Antigravity rules home).

## ADDED

No requirement. The destination precedence is owned by spec 0255 delta-06, and this delta states none.

The implementation pull request SHALL record the move where R26 requires it: `docs/cli-matrix/rows/12.md` (the Antigravity paragraph names `mcp-servers` to `settings.json`) and, where it states the Antigravity tier destination, `docs/cli-matrix/rows/10.md` SHALL name `~/.gemini/config/mcp_config.json` as the `mcp-servers` destination, then `docs/cli-matrix.md` SHALL be rebuilt from `docs/cli-matrix/rows/`. This follows R36 (delta-07), which already ties those rows to the same pull request.

### Scenario "a tier server and an organization server land in the same Antigravity file"

```text
Given a two-root layout whose `artifacts/org/mcp-servers/a.json` holds {"command":"a"} and whose `mcp-servers.org.json` declares a server `b` {"command":"b"}, and a fixture home whose `~/.gemini/antigravity-cli/settings.json` holds a statusline entry
When  the user runs `node crewrig setup --cli antigravity`
Then  `<home>/.gemini/config/mcp_config.json` holds both `a` and `b` under `mcpServers`, and `<home>/.gemini/antigravity-cli/settings.json` gains no `mcpServers` key and is otherwise byte-identical to its prior content.
```

## MODIFIED

### Delta-04 R19, the Antigravity clause (as amended by delta-07)

Original clause:

```text
Antigravity `policies` and `mcp-servers` to its rules and settings
```

Replacement:

```text
Antigravity `policies` to its rules home and `mcp-servers` to `~/.gemini/config/mcp_config.json`, the file of R21 (the destination is the one of spec 0255 delta-06), so that a tier server and a server of `mcp-servers.org.json` land in the same file
```

The sentence of delta-07 on the directory `artifacts/community/mcp-servers/` that closes R19 is unchanged.

### Delta-07 R37, the quoted sentence of spec 0255 requirement 8

Original sentence:

```text
Second, the sentence "The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into `~/.copilot/mcp-config.json`, `~/.gemini/antigravity-cli/settings.json` and `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the shell's `jq` expression does": the entry is replaced by what `orgMcpToNative` produces (R33), minus the members R34 drops, and a declaration with no endpoint is refused (R35).
```

Replacement:

```text
Second, the sentence "The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into `~/.copilot/mcp-config.json`, `~/.gemini/config/mcp_config.json` and `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the shell's `jq` expression does" (the path of `antigravity` as spec 0255 delta-06 amends it): the entry is replaced by what `orgMcpToNative` produces (R33), minus the members R34 drops, and a declaration with no endpoint is refused (R35).
```

### Delta-07, the out-of-scope bullet that tracks #2284

Original bullet:

```text
- The Antigravity destination mismatch, tracked in #2284: fork mode and tier installs write `~/.gemini/antigravity-cli/settings.json` while R21 writes `~/.gemini/config/mcp_config.json`.
```

Replacement:

```text
- The Antigravity destination mismatch, tracked in #2284 and resolved by delta-10 (R19) with spec 0255 delta-06: fork mode and tier installs now write `~/.gemini/config/mcp_config.json`, as R21 does.
```

## REMOVED

(none)

Out of scope.

- The destination contract itself (the descriptor value `ANTIGRAVITY.mcp.file`, the `.bak` copy, the `Merged:` line, deviation (n) of spec 0255 requirement 22): owned by spec 0255 delta-06.
- The placement of Antigravity `policies`, which stays in the rules home.
- Sweeping or migrating entries that earlier installs wrote into `~/.gemini/antigravity-cli/settings.json` (open question 1).
- Any change of R21 or of the byte output of the translator (spec 0254 R3).

Open questions.

- [AUTO-PARKED] Entries that earlier installs wrote into `~/.gemini/antigravity-cli/settings.json` are dead but harmless (Antigravity CLI never read them). Proposal: no sweep and no migration, the same as spec 0255 delta-06. R25 needs no new requirement for them: a placement recorded in the old file stays a recorded placement of that file, and its digest is checked there if its source disappears (the entry is then removed from the old file, correct and harmless); while its source is still held, the next `setup` writes the entry to `mcp_config.json`, records it there, and the old entry stays in place, unremoved and no longer reported, as R25 only removes a recorded placement whose source is gone. Nothing is misreported or wrongly removed. The owner decides at the gate whether a one-time sweep of the old entries (recorded ones only, digest-checked) is wanted.
