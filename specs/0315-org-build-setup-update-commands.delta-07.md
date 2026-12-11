---
id: "0315"
slug: org-build-setup-update-commands
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2266
version: 1.7.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Gives the two channels that deliver an MCP server declaration to a CLI one translation, after the security review that found finding S5 (MED, issue #2266). Pointers read at `origin/release/1822-distribution` @ `70f8d0a8` on 2026-12-11.

Evidence. A server reaches a CLI by two channels. (a) The authored type `mcp-servers` of a tier (R19): fork mode (`scripts/manage-<cli>-component.ts`, `task install-component`, `runOverlayLoop` in `scripts/lib/manage/overlay-loop.ts`) and a two-root `setup` (`installDeclaration` in `scripts/lib/setup/tier-authored.ts`) hand each `artifacts/<tier>/mcp-servers/<name>.json` to `mergeJsonEntry` (`scripts/lib/manage/mcp-json.ts`), which does `entries.set(name, declaration)`: the file reaches the configuration of Gemini CLI, Copilot CLI and Antigravity verbatim, whatever its members. The Claude Code handler (`registerClaudeMcp`, `scripts/lib/manage/mcp-claude.ts`) reads `command`, `args` and `env` only, and skips a declaration with no `command` (`missing 'command' field, skipping`), so a remote declaration cannot be registered on Claude Code. (b) The file `mcp-servers.org.json` (R21): `orgMcpToNative` (`scripts/lib/org-mcp.ts`) copies a closed set of members (stdio: `command`, `args`, `env`, `cwd`, `timeout`, plus `type: "stdio"` for Copilot CLI; remote: the CLI's url key, `headers`, `timeout`) and silently drops every other member; `orgMcpClaudeArgv` (`scripts/lib/setup/org-mcp-claude-argv.ts`) builds the Claude Code argv for stdio and remote servers. The vocabulary of channel (b) is the one `docs/org-mcp-declaration.md` (Schema) documents, and the one `scripts/lib/extension/validate-mcp.ts` enforces for the extension channel (`STDIO_KEYS`, `REMOTE_KEYS`). Consequence: a member that the CLI defines natively and that grants access, such as the Gemini CLI `trust: true` that skips every tool confirmation, written in a declaration of channel (a), reaches the CLI as the author wrote it, while the same member in channel (b) never does; two channels of one product disagree on what a declaration means. For a server with no endpoint the two channels differ: channel (a) writes the declaration verbatim, so a file without `command` lands without any `command` member, and the Claude Code fork handler skips it before any spawn; channel (b) writes `"command": null` (stdio) or a null url (remote) through the translator, and `orgMcpClaudeArgv` spawns `claude mcp add ... -- null` (`token(undefined)`), a registration no CLI can use. In the repository tree no tier, fixture or example declares a member outside the vocabulary: `artifacts/community/mcp-servers/` holds only a `.gitkeep`, and the only tracked server files are those of tests. Organization repositories are outside that tree, and the verbatim channel (a) accepts any native shape, which `docs/cli-matrix/rows/7h.md` documents as the CLIs' native keys (Gemini CLI `{"httpUrl": ...}` or `{"url": ...}`, Copilot CLI `{"type":"http","url": ...}`, Antigravity `{"serverUrl": ...}`): such a file works today for its CLI, so R33 breaks it (R33, "the break").

Cumulative effect: R19 and R21 of delta-04 are amended in place, one sentence each (below), and R33 to R37 are added. This delta breaks the tier declarations written in a CLI's native remote shape (R33, "the break"); the owner gate accepted that break (open question 4). The translator contract of spec 0254 R3 (its byte output) is unchanged. Every other requirement and scenario of the parent and of delta-01 to delta-06 is unchanged, in particular the reserved names and the operator collision of spec 0091 R10 and R11 as R21 applies them, the destinations of R19, the install record of R25, and the install of `themes`.

## ADDED

**R33 (one translation for both organization MCP channels).** Each `<name>.json` of `artifacts/<tier>/mcp-servers/`, in fork mode (`scripts/manage-<cli>-component.ts`, `task install-component`) and in a two-root `setup`, SHALL be read as one neutral server of the vocabulary of R21 (`docs/org-mcp-declaration.md`, Schema) named `<name>`. For Gemini CLI, Copilot CLI and Antigravity it SHALL be written as `orgMcpToNative(<cli>, {<name>: <declaration>})` produces it; for Claude Code it SHALL be registered with `orgMcpClaudeArgv(<name>, <declaration>)`, the whole declaration, stdio and remote, so that a remote tier declaration registers on Claude Code, which it does not today. The result SHALL be byte-identical to what R21 writes for that CLI for the same server under the same name. The verbatim merge SHALL remain for the type `themes` only. The refusals of spec 0091 R10 and R11 (reserved names, operator collision), the destinations of R19 and the install record of R25 are unchanged. The translator contract of spec 0254 R3 is unchanged: this requirement adds callers of the translator and does not edit its byte output.

The break. Today channel (a) accepts any native shape verbatim, as `docs/cli-matrix/rows/7h.md` documents: Gemini CLI `{"httpUrl": ...}` or `{"url": ...}`, Copilot CLI `{"type":"http","url": ...}`, Antigravity `{"serverUrl": ...}`. After this delta a tier declaration SHALL be in the neutral vocabulary only (R21, spec 0254 R3): `transport` and `url` (and `headers`, `timeout`) for a remote server; `command` (and `args`, `env`, `cwd`, `timeout`) for a stdio server. A native remote declaration stops working for every CLI: it has no `transport`, so it is read as a stdio server with no `command`, and R35 refuses it (two-root: code 1 before any write; fork mode: an `Error:` line, status 1, siblings installed; checkout `setup`: the whole manifest folds nothing, with one warning on standard error); and R34 would drop `httpUrl`, `serverUrl` and `type`. When the refusal of R35 or the warning of R34 recognises a known native remote key (`httpUrl`, `serverUrl`, `type` with the value `http` or `sse`, or `url` without `transport`), its line SHALL name the neutral replacement (for example: use "transport": "http" and "url"). Why neutral only: the same `<name>.json` is installed for every CLI that fork mode or `setup` runs for (`scripts/manage-*-component.ts`, `installDeclaration` in `scripts/lib/setup/tier-authored.ts`), and the four native remote shapes differ, so a verbatim native remote declaration was only ever correct for the one CLI whose shape it uses, and Claude Code never registered it (`registerClaudeMcp` requires `command`). The stdio shape `{command, args, env}` is common to the four CLIs and stays valid. Migration: rewrite the declaration in the neutral vocabulary; `docs/org-mcp-declaration.md` (R36) carries the migration note.

**R34 (members outside the vocabulary).** A member that the vocabulary of R21 does not define for the server's transport SHALL NOT be written to any CLI configuration, in either channel (a tier declaration of R33 and `mcp-servers.org.json` of R21), and SHALL NOT reach the arguments of any `claude mcp add`. The run SHALL print on standard output, the stream of the warnings of spec 0091 R10 and R11, one line that starts with `WARNING:` and names the source (the declaration file's path relative to the organization directory, or `mcp-servers.org.json`), the server and the names of the dropped members, control characters escaped, and never their values. The line SHALL be printed exactly once per server and per run. The preflight of R17, one function shared by `build` and a two-root `setup` (delta-04 R17), prints it as a non-fatal line, in `build` and in a two-root `setup`; the translation step prints it only in the runs that have no preflight, that is fork mode (at each install of the declaration) and a checkout `setup` (at each CLI's translation), so that a two-root `setup` never prints it twice. The exit code SHALL be unaffected. This requirement changes channel (b) (R21), which today drops such members silently, so that both channels behave the same way. A server that declares no such member prints no line. This requirement is the single place where the policy for an unknown member is stated; the policy was decided at the owner gate (open question 1).

**R35 (a server with no endpoint).** A stdio server with no non-empty string `command`, or a remote server with no non-empty string `url`, SHALL be refused by a pure check placed beside `checkOrgMcpServer`, in both channels, before the translator of spec 0254 R3 runs. Two-root run: the declaration is malformed under R17, so the command ends with code 1 before any write, naming the file and the server. Fork mode: that declaration is not installed, one `Error:` line names it, the entry ends with status 1, and the sibling declarations are still installed. Checkout `setup`: R35 applies to the manifest `mcp-servers.org.json` only, because a checkout run installs tier `mcp-servers` declarations as fork-mode installs and not through `tier-authored.ts`, which is two-root only; a manifest that holds a server R35 refuses folds nothing, with one warning on standard error naming the file and the server, as a manifest the translator refuses does today (`refusedOrgMcpManifest`, spec 0091), so no delta of spec 0091 is needed. The Claude Code fork handler follows the same rule as the other handlers: for a declaration with no endpoint it prints one `Error:` line naming the declaration and the server, spawns nothing and returns status 1, in place of the line `<name>: missing 'command' field, skipping`. Channel (b) today writes `"command": null` or spawns `claude mcp add ... -- null`, which no CLI can use, and channel (a) installs the declaration verbatim (Claude Code skips it); a native remote declaration (R33, "the break") is refused by this requirement, and its message names the neutral replacement. A server that has its endpoint is unaffected.

**R36 (surfaces).** The implementation diff that carries R33 to R35 SHALL update, in the same pull request: `docs/org-mcp-declaration.md` (the sentence "delivered as declared" is replaced by the drop-and-warn rule of R34, and the document states that a tier declaration of R33 uses the same schema); the rows of `mcp-servers` in `docs/layers.md`; `docs/cli-matrix/rows/12.md` and `docs/cli-matrix/rows/7h.md`, then `docs/cli-matrix.md` regenerated from them; the list `scripts/lib/framework-release/manifest.txt` for any new module; a parity test that compares the two channels for the four CLIs, for a stdio server and for an `http` server, run on Linux and on `windows-latest`; and the Copilot golden `scripts/tests/fixtures/install-golden/mcp-merge/copilot.json.golden`, regenerated (Copilot CLI gains `"type": "stdio"`). Tests SHALL cover R34 and R35 in both channels and in the three runs (fork, two-root, checkout), and the `build` preflight line.

**R37 (precedence over spec 0255 R8).** For the type `mcp-servers`, R33, R34 and R35 of this delta take precedence over two sentences of spec 0255 requirement 8. First, the `claude` sentence, in its fragments "spawn the `claude` binary (`claude mcp list`, then `claude mcp add --scope user <name> -- <command> <args…>`)" and "`<name>: missing 'command' field, skipping` (indented by two spaces)" and "return the shell's statuses": the argv is replaced by `orgMcpClaudeArgv(<name>, <declaration>)` (stdio and remote), and the `missing 'command' field, skipping` line is replaced by the refusal of R35 (one `Error:` line, status 1). Second, the sentence "The `copilot`, `antigravity` and `workspace` handlers SHALL merge the declaration into `~/.copilot/mcp-config.json`, `~/.gemini/antigravity-cli/settings.json` and `~/.gemini/settings.json` (key `mcpServers`, or the type's key for `workspace`) as the shell's `jq` expression does": the entry is replaced by what `orgMcpToNative` produces (R33), minus the members R34 drops, and a declaration with no endpoint is refused (R35). Unchanged and still as requirement 8 states them: the lines `<name>: already registered, skipping`, `<name>: registered (scope=user)` and `<name>: FAILED — re-run manually: claude mcp add …`, and the error for an absent `claude` binary (`Error: 'claude' CLI required to register MCP servers.`, exit 1). The departures that follow (Copilot CLI gains `"type": "stdio"`, members outside the vocabulary are dropped with the warning of R34, Claude Code registers a remote declaration, a declaration with no endpoint is refused with an `Error:` line instead of the `missing 'command' field, skipping` line, native remote declarations are refused) are deviations of spec 0255 requirement 22 owned by this delta. The type `themes` keeps requirement 8 as written. The rest of requirement 8 (the files written as requirement 12 states, the backup, the atomic write, the `Merged:` line) is unchanged. `docs/spec-format.md` defines `MODIFIED` for items of the parent spec only, so this precedence is stated here, as an added requirement, and no `MODIFIED` of spec 0255 is made.

For the type `mcp-servers`, this delta also narrows the out-of-scope line of spec 0091 "Validating, health-checking, deduplicating, or normalizing org-declared servers — they are delivered as declared, never audited": the shape of a declaration is normalized (R33, R34) and checked for an endpoint (R35); the content of `command`, `args`, `env`, `url` and `headers` stays unaudited, and no health check or deduplication is added.

### Scenario "a native key never reaches the CLI"

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["a"]}
When  the user runs, in separate runs, fork mode `node scripts/manage-workspace-component.ts install mcp-servers acme` (Gemini CLI), `manage-copilot-component.ts`, `manage-antigravity-component.ts` and `manage-claude-component.ts` with the same arguments, and, in a two-root layout holding the same file, `node crewrig setup --cli <cli>` for each of gemini, copilot, antigravity and claude
Then  `.mcpServers.acme` is {"command":"acme"} for Gemini CLI, {"command":"acme","type":"stdio"} for Copilot CLI and {"command":"acme"} for Antigravity; the Claude Code argv is `claude mcp add --scope user acme -- acme`, with no `trust` or `includeTools`; and each run prints one warning of R34.
```

### Scenario "both channels write the same bytes"

```text
Given a stdio server {"command":"acme","args":["serve"],"env":{"TOKEN":"x"}} and a remote server {"transport":"http","url":"https://x.example","headers":{"Authorization":"Bearer x"}}, each declared once as a tier file `<name>.json` and once in `mcp-servers.org.json` under the same name
When  each is installed for Gemini CLI, Copilot CLI, Antigravity and Claude Code, by fork mode, by a two-root `setup` and by the fold of R21
Then  for each CLI the configuration entry (or the `claude mcp add` argument list) of the tier file is byte-identical to the one of `mcp-servers.org.json`.
```

### Scenario "a dropped member is named, its value is not"

```text
Given a two-root layout whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true,"includeTools":["SENTINEL-VALUE-7f3a"],"x-note":"SENTINEL-VALUE-9c2e"}, and whose `mcp-servers.org.json` declares the same members for a server `acme2`
When  the user runs `node crewrig setup --cli gemini`, then, in fork mode, `node scripts/manage-workspace-component.ts install mcp-servers acme`
Then  the `setup` run prints on standard output exactly two `WARNING:` lines, one per server: the first names `artifacts/community/mcp-servers/acme.json`, the server `acme` and the dropped members `includeTools`, `trust` and `x-note`, the second names `mcp-servers.org.json`, the server `acme2` and the same members; the fork-mode run prints exactly one line, for `acme`; no output line contains `SENTINEL-VALUE`; each line is printed once per server and per run; and the exit code is 0.
```

### Scenario "build reports a dropped member without failing"

```text
Given an organization directory whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true}
When  the user runs `node crewrig build`
Then  the preflight of R17 prints one `WARNING:` line naming `acme.json`, `acme` and `trust`, and the exit code is 0.
```

### Scenario "a two-root setup warns once"

```text
Given a two-root layout whose `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","trust":true}
When  the user runs `node crewrig setup --cli gemini`
Then  exactly one `WARNING:` line naming `acme.json`, `acme` and `trust` is printed in the whole run, by the preflight of R17, and none by the translation step.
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
When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` (the JSON handlers: also `manage-copilot-component.ts` and `manage-antigravity-component.ts`)
Then  no `"command": null` entry is written for `broken`, one `Error:` line names `broken.json`, `acme` is installed, and the exit status is 1; in a two-root `setup` the same file ends the command with code 1 before any write, naming `broken.json` and `broken`.

When  the user runs `node scripts/manage-claude-component.ts install mcp-servers` instead
Then  no `claude mcp add` is spawned for `broken` (so no `-- null`), one `Error:` line names `broken.json` where `broken: missing 'command' field, skipping` was printed before this delta, `claude mcp add --scope user acme -- acme` is spawned, and the exit status is 1.
```

### Scenario "a native remote declaration is refused with its neutral replacement named"

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"httpUrl":"https://x.example/mcp"}
When  the user runs `node crewrig setup --cli gemini` in a two-root layout holding that file
Then  the command exits with code 1 before any write, and the message names the file `jira.json`, the server `jira`, the member `httpUrl` and the neutral replacement ("transport": "http" and "url").

When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` instead
Then  one `Error:` line carries the same names, siblings are installed, and the exit status is 1.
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
A file that is not valid JSON, whose root is not an object, whose `mcpServers` is present and not an object, or one of whose servers the translator of `scripts/lib/org-mcp.ts` refuses or that R35 of delta-07 refuses, SHALL be malformed under R17, naming the file and the server; in a checkout run such a manifest folds nothing, with one warning on standard error naming the file and the server (spec 0091).
```

## REMOVED

(none)

Out of scope.

- Widening the neutral vocabulary (for example the Gemini CLI `includeTools` and `excludeTools`, which this delta drops with a warning).
- The Antigravity destination mismatch, tracked in #2284: fork mode and tier installs write `~/.gemini/antigravity-cli/settings.json` while R21 writes `~/.gemini/config/mcp_config.json`.
- Any change of the byte output of the translator (spec 0254 R3).
- The type `themes`.

Open questions.

- [RESOLVED 2026-12-11 at the owner gate] Which policy for a member outside the vocabulary? Decision: option B, drop with one `WARNING:` line on standard output per server and per run, naming the members and never their values, as R34 states. Rejected: option A, drop silently, which keeps full compatibility but gives no discoverability (an author does not learn that `includeTools`, which makes a server safer, was dropped); option C, refuse, which is fail-closed like the extension channel but breaks any extra member, even `_comment`, and would have needed a delta of spec 0091 (a per-server skip in a checkout `setup`).
- [RESOLVED 2026-12-11 at the owner gate] R35 (refusal of a missing endpoint) is separable and can be removed without touching R33 and R34. Decision: R35 is kept, with its MODIFIED sentence of R21. It is linked to question 4: without R35 a native remote declaration (read as a stdio server with no `command`) would be written as `{"command":null}` (channel b) or skipped (Claude Code), a silent non-working entry.
- [RESOLVED 2026-12-11 at the owner gate] Whether to cut a formal delta of spec 0255 instead. Decision: not cut; R37 states the precedence over requirement 8, since a delta-spec of 0315 cannot hold a `MODIFIED` of another spec.
- [RESOLVED 2026-12-11 at the owner gate] Accept the break of the native tier shapes (R33, "the break"), or keep a compatibility read that maps the known native remote keys (`httpUrl`, `serverUrl`, `type` plus `url`) into the neutral vocabulary with a deprecation warning? Decision: the break is accepted with the migration notice of R36, as R33 "The break" states; no compatibility read (it would add a second input grammar that is ambiguous per CLI, for example the Gemini CLI `url` means SSE, Copilot CLI `url` needs `type`). Linked to question 2.
