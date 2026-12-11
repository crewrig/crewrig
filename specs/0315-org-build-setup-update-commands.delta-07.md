---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: standard
interaction-mode: AUTO
related-issue: 2266
version: 1.7.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Gives the two channels that deliver an MCP server declaration to a CLI one translation, after the security review that found finding S5 (MED, issue #2266). Pointers read at `origin/release/1822-distribution` @ `70f8d0a8` on 2026-12-11.

Evidence. A server reaches a CLI by two channels. (a) The authored type `mcp-servers` of a tier (R19): fork mode (`scripts/manage-<cli>-component.ts`, `task install-component`, `runOverlayLoop` in `scripts/lib/manage/overlay-loop.ts`) and a two-root `setup` (`installDeclaration` in `scripts/lib/setup/tier-authored.ts`) hand each `artifacts/<tier>/mcp-servers/<name>.json` to `mergeJsonEntry` (`scripts/lib/manage/mcp-json.ts`), which does `entries.set(name, declaration)`: the file reaches the configuration of Gemini CLI, Copilot CLI and Antigravity verbatim, whatever its members. The Claude Code handler (`registerClaudeMcp`, `scripts/lib/manage/mcp-claude.ts`) reads `command`, `args` and `env` only, and skips a declaration with no `command` (`missing 'command' field, skipping`), so a remote declaration cannot be registered on Claude Code. (b) The file `mcp-servers.org.json` (R21): `orgMcpToNative` (`scripts/lib/org-mcp.ts`) copies a closed set of members (stdio: `command`, `args`, `env`, `cwd`, `timeout`, plus `type: "stdio"` for Copilot CLI; remote: the CLI's url key, `headers`, `timeout`) and silently drops every other member; `orgMcpClaudeArgv` (`scripts/lib/setup/org-mcp-claude-argv.ts`) builds the Claude Code argv for stdio and remote servers. The vocabulary of channel (b) is the one `docs/org-mcp-declaration.md` (Schema) documents, and the one `scripts/lib/extension/validate-mcp.ts` enforces for the extension channel (`STDIO_KEYS`, `REMOTE_KEYS`). Consequence: a member that the CLI defines natively and that grants access, such as the Gemini CLI `trust: true` that skips every tool confirmation, written in a declaration of channel (a), reaches the CLI as the author wrote it, while the same member in channel (b) never does; two channels of one product disagree on what a declaration means. The translator also writes `"command": null` (stdio) or a null url (remote) for a server with no endpoint, and `orgMcpClaudeArgv` spawns `claude mcp add ... -- null` (`token(undefined)`), a registration no CLI can use. No tier, fixture or example of the repository declares a member outside the vocabulary: `artifacts/community/mcp-servers/` holds only a `.gitkeep`, and the only tracked server files are those of tests.

Cumulative effect: R19 and R21 of delta-04 are amended in place, one sentence each (below), and R33 to R37 are added. The translator contract of spec 0254 R3 (its byte output) is unchanged. Every other requirement and scenario of the parent and of delta-01 to delta-06 is unchanged, in particular the reserved names and the operator collision of spec 0091 R10 and R11 as R21 applies them, the destinations of R19, the install record of R25, and the install of `themes`.

## ADDED

**R33 (one translation for both organization MCP channels).** Each `<name>.json` of `artifacts/<tier>/mcp-servers/`, in fork mode (`scripts/manage-<cli>-component.ts`, `task install-component`) and in a two-root `setup`, SHALL be read as one neutral server of the vocabulary of R21 (`docs/org-mcp-declaration.md`, Schema) named `<name>`. For Gemini CLI, Copilot CLI and Antigravity it SHALL be written as `orgMcpToNative(<cli>, {<name>: <declaration>})` produces it; for Claude Code it SHALL be registered with `orgMcpClaudeArgv(<name>, <declaration>)`, the whole declaration, stdio and remote, so that a remote tier declaration registers on Claude Code, which it does not today. The result SHALL be byte-identical to what R21 writes for that CLI for the same server under the same name. The verbatim merge SHALL remain for the type `themes` only. The refusals of R10 and R11 (reserved names, operator collision), the destinations of R19 and the install record of R25 are unchanged. The translator contract of spec 0254 R3 is unchanged: this requirement adds callers of the translator and does not edit its byte output.

**R34 (members outside the vocabulary).** A member that the vocabulary of R21 does not define for the server's transport SHALL NOT be written to any CLI configuration, in either channel (a tier declaration of R33 and `mcp-servers.org.json` of R21), and SHALL NOT reach the arguments of any `claude mcp add`. The run SHALL print on standard output, the stream of the warnings of R10 and R11, one line that starts with `WARNING:` and names the source (the declaration file's path relative to the organization directory, or `mcp-servers.org.json`), the server and the names of the dropped members, control characters escaped, and never their values. The line SHALL be printed once per server and per run: in fork mode at each install of the declaration, in `setup` at each CLI's translation, and in `build` in the preflight of R17 as a non-fatal line. The exit code SHALL be unaffected. This requirement changes channel (b) (R21), which today drops such members silently, so that both channels behave the same way. A server that declares no such member prints no line. This requirement is the single place where the policy for an unknown member is stated; the choice of the policy is the open question 1.

**R35 (a server with no endpoint).** A stdio server with no non-empty string `command`, or a remote server with no non-empty string `url`, SHALL be refused by a pure check placed beside `checkOrgMcpServer`, in both channels, before the translator of spec 0254 R3 runs. Two-root run: the declaration is malformed under R17, so the command ends with code 1 before any write, naming the file and the server. Fork mode: that declaration is not installed, one `Error:` line names it, the entry ends with status 1, and the sibling declarations are still installed. Checkout `setup`: that server alone is skipped with one warning and the other servers are folded. Today both channels write `"command": null` or spawn `claude mcp add ... -- null`, which no CLI can use, so no working configuration is refused by this requirement. A server that has its endpoint is unaffected.

**R36 (surfaces).** The implementation diff that carries R33 to R35 SHALL update, in the same pull request: `docs/org-mcp-declaration.md` (the sentence "delivered as declared" is replaced by the drop-and-warn rule of R34, and the document states that a tier declaration of R33 uses the same schema); the rows of `mcp-servers` in `docs/layers.md`; `docs/cli-matrix/rows/12.md` and `docs/cli-matrix/rows/7h.md`, then `docs/cli-matrix.md` regenerated from them; the list `scripts/lib/framework-release/manifest.txt` for any new module; a parity test that compares the two channels for the four CLIs, for a stdio server and for an `http` server, run on Linux and on `windows-latest`; and the Copilot golden `scripts/tests/fixtures/install-golden/mcp-merge/copilot.json.golden`, regenerated (Copilot CLI gains `"type": "stdio"`). Tests SHALL cover R34 and R35 in both channels and in the three runs (fork, two-root, checkout), and the `build` preflight line.

**R37 (precedence over spec 0255 R8).** For the type `mcp-servers`, R33 and R34 of this delta take precedence over the sentence of spec 0255 requirement 8: "The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into `~/.copilot/mcp-config.json`, `~/.gemini/antigravity-cli/settings.json` and `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the shell's `jq` expression does". The departures that follow (Copilot CLI gains `"type": "stdio"`, members outside the vocabulary are dropped with the warning of R34, Claude Code registers a remote declaration) are deviations of spec 0255 requirement 22 owned by this delta. The type `themes` keeps requirement 8 as written. The rest of requirement 8 (the files written as requirement 12 states, the backup, the atomic write, the `Merged:` line) is unchanged. `docs/spec-format.md` defines `MODIFIED` for items of the parent spec only, so this precedence is stated here, as an added requirement, and no `MODIFIED` of spec 0255 is made.

### Scenario "a native key never reaches the CLI"

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["a"]}
When  the user runs `node scripts/manage-gemini-component.ts install mcp-servers acme`, and, in a separate run, `node crewrig setup --cli gemini` in a two-root layout holding the same file
Then  in both runs `.mcpServers.acme` of the Gemini CLI settings is {"command":"acme"}; for Copilot CLI it is {"command":"acme","type":"stdio"}; the Claude Code argv has no `trust` or `includeTools`; and each run prints one warning of R34.
```

### Scenario "both channels write the same bytes"

```text
Given a stdio server {"command":"acme","args":["serve"],"env":{"TOKEN":"x"}} and a remote server {"transport":"http","url":"https://x.example","headers":{"Authorization":"Bearer x"}}, each declared once as a tier file `<name>.json` and once in `mcp-servers.org.json` under the same name
When  each is installed for Gemini CLI, Copilot CLI, Antigravity and Claude Code, by fork mode, by a two-root `setup` and by the fold of R21
Then  for each CLI the configuration entry (or the `claude mcp add` argument list) of the tier file is byte-identical to the one of `mcp-servers.org.json`.
```

### Scenario "a dropped member is named, its value is not"

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["a"]}, and `mcp-servers.org.json` declares the same members for a server `acme2`
When  the user runs `node scripts/manage-gemini-component.ts install mcp-servers acme`, then `node crewrig setup --cli gemini`
Then  each run prints on standard output one `WARNING:` line naming `artifacts/community/mcp-servers/acme.json` (or `mcp-servers.org.json`), the server `acme` (or `acme2`), and the members `trust` and `includeTools`; no line contains `true` or `a` as a value; the line is printed once per server and per run; and the exit code is 0.
```

### Scenario "build reports a dropped member without failing"

```text
Given an organization directory whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true}
When  the user runs `node crewrig build`
Then  the preflight of R17 prints one `WARNING:` line naming `acme.json`, `acme` and `trust`, and the exit code is 0.
```

### Scenario "the themes stay verbatim"

```text
Given `artifacts/community/themes/acme.json` holds {"name":"acme","type":"custom"}
When  the user installs the type `themes` for Gemini CLI
Then  the entry written under `acme` is {"name":"acme","type":"custom"}, as before this delta, with no warning.
```

### Scenario "a server with no command is not installed"

```text
Given `artifacts/community/mcp-servers/broken.json` holds {"args":["serve"]} and `artifacts/community/mcp-servers/acme.json` holds {"command":"acme"}
When  the user runs `node scripts/manage-gemini-component.ts install mcp-servers`
Then  no `"command": null` entry is written and no `claude mcp add ... -- null` is spawned for `broken`, one `Error:` line names `broken.json`, `acme` is installed, and the exit status is 1; in a two-root `setup` the same file ends the command with code 1 before any write, naming `broken.json` and `broken`.
```

### Scenario "a remote tier declaration registers on Claude Code"

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}
When  the user runs `node scripts/manage-claude-component.ts install mcp-servers jira`
Then  `claude mcp add --scope user --transport http jira https://jira.example/mcp --header "Authorization: Bearer x"` is spawned, where it printed `missing 'command' field, skipping` before this delta.
```

## MODIFIED

### Delta-04 R19, the last sentence

Original sentence:

```text
The directory `artifacts/community/mcp-servers/` holds the implementation code of a server the organization develops, as `docs/layers.md` says, and is installed by the same flow as in fork mode; the declaration channel of third-party servers is the file of R21, a different path.
```

Replacement:

```text
The directory `artifacts/community/mcp-servers/` holds the implementation code of a server the organization develops, as `docs/layers.md` says, and is installed by the same flow as in fork mode, its `<name>.json` declarations translated as R33 of delta-07 states; the declaration channel of third-party servers is the file of R21, a different path.
```

### Delta-04 R21, the malformed sentence

Original sentence:

```text
A file that is not valid JSON, whose root is not an object, whose `mcpServers` is present and not an object, or one of whose servers the translator of `scripts/lib/org-mcp.ts` refuses, SHALL be malformed under R17, naming the file and the server.
```

Replacement:

```text
A file that is not valid JSON, whose root is not an object, whose `mcpServers` is present and not an object, or one of whose servers the translator of `scripts/lib/org-mcp.ts` refuses or that R35 of delta-07 refuses, SHALL be malformed under R17, naming the file and the server.
```

## REMOVED

(none)

Out of scope.

- Widening the neutral vocabulary (for example the Gemini CLI `includeTools` and `excludeTools`, which this delta drops with a warning).
- The Antigravity destination mismatch, tracked in #2284: fork mode and tier installs write `~/.gemini/antigravity-cli/settings.json` while R21 writes `~/.gemini/config/mcp_config.json`.
- Any change of the byte output of the translator (spec 0254 R3).
- The type `themes`.

Open questions.

- [AUTO-PARKED, proposed resolution: option B, as R34 states] Which policy for a member outside the vocabulary? Option A, drop silently: full compatibility and identical to R21 today, but no discoverability (an author does not learn that `includeTools`, which makes a server safer, was dropped). Option B, drop with a warning: full compatibility, one line per server and per run (R34). Option C, refuse: fail-closed and identical to the extension channel (`extension/validate-mcp.ts` refuses), but it breaks any extra member, even `_comment`, per server; R21 would have to refuse as well; and in a checkout `setup`, `refusedOrgMcpManifest` would drop the whole manifest, which conflicts with spec 0091 R5 and R7, so C implies a delta of spec 0091 (a per-server skip). Swapping is a change of R34 and of the scenario "a dropped member is named, its value is not" only.
- [AUTO-PARKED, proposed resolution: keep R35] R35 (refusal of a missing endpoint) is separable and can be removed at the gate without touching R33 and R34; its MODIFIED sentence of R21 goes with it.
- [AUTO-PARKED, proposed resolution: precedence statement of R37] Whether to cut a formal delta of spec 0255 instead. A delta-spec of 0315 cannot hold a `MODIFIED` of another spec, so R37 states the precedence; the owner may prefer a delta of 0255 (a `MODIFIED` of its requirement 8 and a new deviation of requirement 22), which can be cut later without changing R33 to R36.
