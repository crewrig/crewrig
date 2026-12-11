---
id: "0255"
slug: install-manage-link-typescript
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2284
version: 1.6.0
---

# Install, manage and link scripts in TypeScript

*Delta 06 of `specs/0255-install-manage-link-typescript.md`. Source: ticket 2284. It runs
under the release-branch regime of `specs/0288-distribution-model.md` (epic 1822): its
spec-PR targets `release/1822-distribution`. The `antigravity` manage handler (fork mode
`scripts/manage-antigravity-component.ts`, and the two-root `setup` tier install, which
reuses the same descriptor through `scripts/lib/setup/tier-authored.ts`) merges
`mcp-servers` declarations into `~/.gemini/antigravity-cli/settings.json`. Antigravity CLI
does not read MCP servers from that file. This delta moves that one destination to
`~/.gemini/config/mcp_config.json`.*

*Evidence (full text at
`https://github.com/crewrig/crewrig/issues/2284#issuecomment-7626333756`). Antigravity CLI
`agy` 1.5.29, run with an isolated `HOME` holding a distinct marker-spawning stdio server
in each candidate file: `agy mcp list` lists only the `~/.gemini/config/mcp_config.json`
server; `agy mcp add` writes to `mcp_config.json` and leaves `settings.json`
byte-identical; a headless `agy -p` run spawns only the `mcp_config.json` server (its
marker is written, the `settings.json` marker never). The `mcp-servers.org.json` channel
(spec 0315 delta-04 R21), MemPalace and Playwright already write `mcp_config.json`
(`scripts/lib/setup/cli-antigravity.ts:62`, `scripts/lib/mempalace-registration.ts:87`,
`scripts/lib/playwright-mcp-contract.ts:69`). Spec 0123 excluded this placement for want of an
observation (its out-of-scope note on the placement of Antigravity rules and MCP server
declarations); this is that observation, for `mcp-servers` only.*

*What moves and what does not. Only the file of the `mcp-servers` merge moves; its key
(`mcpServers`), its initial content (`{"mcpServers":{}}`), the `.bak` copy, the atomic
order-preserving write and the `Merged: <name> into mcpServers` line are those of
requirement 8, unchanged. The `policies` type stays in `~/.gemini/antigravity-cli/rules`,
the descriptor home stays `~/.gemini/antigravity-cli`, and the statusline entry of
`~/.gemini/antigravity-cli/settings.json` is untouched. The `claude`, `copilot` and
`workspace` handlers are unchanged. The implementation site is the single descriptor
value `ANTIGRAVITY.mcp.file` (`scripts/lib/manage/descriptors.ts:109`).*

*Cross-specs. Spec 0315 delta-07 R37 quotes the antigravity sentence of requirement 8
verbatim; the quote there is refreshed by spec 0315 delta-10 (ticket 2284), not by this
delta. How the install record of spec 0315 R25 treats a recorded placement whose
destination file changed is owned by that delta-10 as well. The amendment of 0315 R19
is also out of scope here. Spec 0263 row G18
(`specs/0263-setup-service-tests-typescript.md`, line 861) pins the old value
`mcp-target` == `<HOME>/.gemini/antigravity-cli/settings.json` as a spec 0123 exclusion;
this delta supersedes that one value, and the row stays as a historical mapping, noted
here and not edited (no change to spec 0263 in this change). The tests that assert the old
value are `scripts/tests/print-manage-declarations.test.ts` (the `mcp-target` assertion,
lines 144-147) and the golden pin in `scripts/tests/lib/install-golden-cases.ts` (line
109, `manage-antigravity-component`, `.gemini/antigravity-cli/settings.json`); the
implementation PR updates both to `<HOME>/.gemini/config/mcp_config.json`.*

*Deviation letter. The shell twin merged into `settings.json`, so this is a departure
from it. Earlier deltas listed such departures as deviations of requirement 22 (spec 0315
delta-07 does so for the translator, by precedence); this delta records it as letter (n),
the first free letter, and updates the example path of (l), which named the old
destination. Requirement 12 does not name the file and is unchanged; deviation (f) names
`settings.json` and `mcp-config.json` generically and stays true (the Gemini `workspace`
handler still writes `settings.json`).*

*Version and numbering. MINOR: no requirement is invalidated for an in-flight
implementation; the shipped code changes one constant, with its tests. Complexity stays
`small`. No new requirement is numbered; the change is two modified clauses and one
modified list of requirement 22, plus two scenarios.*

## ADDED

**Scenario:** The Antigravity MCP declaration lands in `mcp_config.json`

Given a fixture home with no `~/.gemini/config/mcp_config.json` and no
`~/.gemini/antigravity-cli/settings.json`, and an MCP declaration `<name>.json`
When `node scripts/manage-antigravity-component.ts install mcp-servers <name>` runs
Then it exits 0 and prints `Merged: <name> into mcpServers`; `<home>/.gemini/config/mcp_config.json`
holds `{"mcpServers":{"<name>":<declaration>}}`; and `<home>/.gemini/antigravity-cli/settings.json`
is not created.

**Scenario:** An existing `mcp_config.json` keeps its other server and a settings file is not modified

Given a fixture home whose `~/.gemini/config/mcp_config.json` holds `mcpServers.other` (as
spec 0315 R21 writes it) and whose `~/.gemini/antigravity-cli/settings.json` holds a
statusline entry
When `node scripts/manage-antigravity-component.ts install mcp-servers <name>` runs
Then `mcp_config.json` holds `other` unchanged and `<name>`, in that key order, a
`mcp_config.json.bak` copy of the prior file exists, and `settings.json` is byte-identical
to its prior content.

**Scenario:** A tier MCP declaration of the two-root `setup` follows the same destination

Given a fixture home and an organization directory holding `artifacts/<tier>/mcp-servers/<name>.json`
When `setup` installs the tier for the `antigravity` CLI
Then the entry is under `mcpServers` of `<home>/.gemini/config/mcp_config.json` and
`<home>/.gemini/antigravity-cli/settings.json` gains no `mcpServers` key.

Added to `## Out of scope`:

- **The `policies` placement.** `policies` stay in `~/.gemini/antigravity-cli/rules`; spec
  0123's exclusion stands for them, for want of an observation.
- **The descriptor home and the statusline.** `~/.gemini/antigravity-cli` stays the
  descriptor home, and the statusline entry of its `settings.json` is untouched.
- **The `copilot`, `claude` and `workspace` handlers.**
- **The amendment of spec 0315 R19, the refresh of the R37 quote and the R25 install
  record.** Owned by spec 0315 delta-10 (ticket 2284).

Added to `## Open questions`:

- [AUTO-PARKED] Entries that earlier installs wrote into
  `~/.gemini/antigravity-cli/settings.json` are dead but harmless. Proposal: no sweep and
  no migration, since removing keys from a file the user may have edited is riskier than
  the residue, and a reinstall writes the entry to `mcp_config.json`. The owner decides at
  the gate.

## MODIFIED

**Requirement 6 — descriptors ("exactly today's values").** Original, the antigravity
clause:

> `antigravity` (`~/.gemini/antigravity-cli`, customization root `~/.gemini/config`;
> `antigravity-skills`, `policies`, `mcp-servers`; skills to `~/.gemini/config/skills`
> from `.agents/skills`, then the supersession migration of requirement 2; MCP servers
> merged into `settings.json`)

Replacement:

> `antigravity` (`~/.gemini/antigravity-cli`, customization root `~/.gemini/config`;
> `antigravity-skills`, `policies`, `mcp-servers`; skills to `~/.gemini/config/skills`
> from `.agents/skills`, then the supersession migration of requirement 2; MCP servers
> merged into `~/.gemini/config/mcp_config.json`, under the customization root)

This is the one value of the four descriptors that is no longer "today's"; the other
values, including `policies` to `~/.gemini/antigravity-cli/rules` and the home, stay.

**Requirement 8 — MCP registration and merge.** Original, the path list of the
`copilot`, `antigravity` and `workspace` sentence:

> The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into
> `~/.copilot/mcp-config.json`, `~/.gemini/antigravity-cli/settings.json` and
> `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the
> shell's `jq` expression does:

Replacement:

> The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into
> `~/.copilot/mcp-config.json`, `~/.gemini/config/mcp_config.json` and
> `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the
> shell's `jq` expression does, the destination of the `antigravity` handler being the
> departure listed as deviation (n) of requirement 22:

The rest of requirement 8 (initial content, `.bak` copy, indentation, atomic write, the
`Merged:` line and the error for a non-JSON entry) is unchanged. Where the destination
file is absent, the `antigravity` handler creates it, and its directory, as it does for
the other handlers.

**Requirement 22 — listed deviations, the example of (l).** Original, in deviation (l):

> (for example `~/.copilot/mcp-config.json`, `~/.gemini/settings.json` or
> `~/.gemini/antigravity-cli/settings.json` pointing into a directory that does not
> exist;

Replacement:

> (for example `~/.copilot/mcp-config.json`, `~/.gemini/settings.json` or
> `~/.gemini/config/mcp_config.json` pointing into a directory that does not
> exist;

**Requirement 22 — listed deviations, the closing sentence.** Original, as delta 03 left
it after deviation (m):

> […] Letters (n) onward are reserved for deviations the plan's differential test
> discovers; the next delta of this spec that is not already taken records them (delta
> 04 at authoring, since delta 03 retargets an assertion and records no deviation).

Replacement:

> […] (n) the `mcp-servers` merge of the `antigravity` manage entry, and of the `setup`
> tier install that reuses its descriptor, targets `~/.gemini/config/mcp_config.json`
> where the shell merged into `~/.gemini/antigravity-cli/settings.json`, because
> Antigravity CLI reads MCP servers from the former and not from the latter; the
> observable change is the file written, and the key, the initial content, the `.bak`
> copy, the atomic write and the `Merged:` line are the shell's. Letters (o) onward are
> reserved for deviations the plan's differential test discovers; the next delta of this
> spec that is not already taken records them (delta 07 at authoring).

## REMOVED

None.
