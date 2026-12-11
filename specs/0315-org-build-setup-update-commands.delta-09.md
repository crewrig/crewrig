---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: standard
interaction-mode: AUTO
related-issue: 2292
version: 1.9.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Hardens the shared check of the two organization MCP channels, the Windows launch planner and the R34 warning, and states two rules the spec lacks (the header-name rule, the catalogue omission), after the deferred findings of the security reviews of PR #2289 (`i1-F2`, issue #2266, delta-07) and PR #2287 (`i2-F2`, issue #2256, delta-06), issue #2292. Pointers read at `origin/release/1822-distribution` @ `29cb372a` on 2026-12-11.

Evidence. (a) The shared check refuses the keys of `env` and `headers` only: `joined` in `scripts/lib/setup/org-mcp-claude-argv.ts` (lines 44-57) tests `ENV_KEY` (line 39) and `HEADER_NAME` (line 41, an RFC 7230 token, added by `cb3a3228`), and refuses a value that is neither a string nor null; it does not look inside a string value. `grep` of `specs/` and `docs/` for `ENV_KEY`, `HEADER_NAME`, "env key" and "header name" finds no statement of either key rule. Gemini CLI, Copilot CLI and Antigravity receive a value verbatim from `orgMcpToNative` (`scripts/lib/org-mcp.ts`, `remoteServer` lines 52-68 and `stdioServer` lines 45-50), so a CR, LF, NUL or DEL in a header or `env` value reaches their configuration; on POSIX it reaches the `claude mcp add` argv; the Windows `.cmd` path refuses it. (b) `stdioServer` copies `args`, `env`, `cwd` and `timeout` as they are when they are truthy in `jq`'s sense (`addIfTruthy`, lines 31-43: absent, null and false mean "not declared"; `0`, `""` and `[]` are declared), so `cwd: {"x":1}`, `timeout: "soon"` and `args: [{}, null, 3]` reach three CLIs as written, while `orgMcpClaudeArgv` stringifies the args through `token` (lines 33-36, line 205: `[{}, null, 3]` becomes `{}`, `null`, `3`) and refuses a non-array `args` (line 204). `orgMcpClaudeArgv` is called as a validation by the two-root preflight (`scripts/lib/setup/org-preflight.ts` line 116, `scripts/lib/setup/tier-preflight.ts` line 95) and by fork mode (`scripts/lib/manage/mcp-json.ts` line 99) for every CLI, but the checkout fold calls `checkOrgMcpEndpoint` only (`scripts/lib/setup/org-mcp-fold.ts` line 155). Types of `timeout`: the repository never states one. `docs/org-mcp-declaration.md` (Schema) says "Timeout threshold", spec 0185 and `docs/cli-matrix/rows/17c.md` pass it through without a type, and no tracked file shows what Copilot CLI or Antigravity accept; Gemini CLI documents a number of milliseconds, which this repository does not verify (open question 1). Claude Code receives no `timeout`: `claude mcp add` has no flag for it and it is not in the argv. (c) `STDIO_KEYS` and `REMOTE_KEYS` (`scripts/lib/extension/validate-mcp.ts` lines 21-22) are exported mutable `string[]`, and `droppedOrgMcpMembers` (`org-mcp-claude-argv.ts` lines 123-127) reads them to decide which members the R34 line names. (d) `UNSAFE_PATH` (`scripts/lib/worktree-claim/launch-windows.ts` line 34) is `/[%!"&|<>^\u0000-\u001f]/`: DEL and C1 pass; `isQuotablePath` (line 202) and the `resolved` path check (line 172) use it. `allowSpaces: true` (commit `8bd2f860`) quotes an argument that holds spaces or parentheses; `runClaude` (`scripts/lib/manage/mcp-claude.ts` lines 91-108) sets it, `createSpawner` (`scripts/lib/setup/spawner.ts` lines 50-71) does not, and the R21 channel spawns `claude mcp add` through that spawner (`scripts/lib/setup/mcp-claude-step.ts` line 101), so on Windows a header value such as `Authorization: Bearer x` is refused there while fork mode accepts it. `createSpawner` serves every setup step that spawns a process (`flow.ts` line 107, `prerequisites.ts`, `hooks-rewrite.ts`, `session-recording.ts`, `usage-capture*.ts`). (e) `droppedOrgMcpWarning` (lines 155-164) passes the member names, server name and source through `escapeControl` (`scripts/lib/escape-control.ts`), which writes C0, DEL and C1 as `\xNN` and leaves bidi controls (U+202A-U+202E, U+2066-U+2069) raw, so a member name can reorder the line on screen. (f) `catalogueEntries` (`scripts/lib/setup/catalogue.ts` lines 55-69, `UNSAFE_NAME` line 52, introduced by `9a71124c`, comment "Defense in depth (spec 0315 delta-06 R32)") omits, on every platform and without a line, a name that holds a backslash or a control character; R32 of delta-06 states the refusal of an escaping link and says nothing about such a name, so the omission is specified nowhere.

Cumulative effect: R39 to R46 are added and one sentence of delta-07 is amended in place (below). R33 to R35 of delta-07 keep their handling (R35's refusal channels are reused, R34's line is amended by R44 only). This delta breaks declarations accepted today (R39, R40, R41, "the break"). The byte output of the translator for a valid declaration (spec 0254 R3) is unchanged. Every other requirement and scenario of the parent and of delta-01 to delta-08 is unchanged.

## ADDED

**R39 (no control character in a header or `env` value).** A `headers` value and an `env` value SHALL be refused when it holds a character of U+0000 to U+001F (CR, LF, NUL and TAB included), U+007F (DEL) or U+0080 to U+009F (C1). The refusal SHALL be made by the pure check that R35 places beside `checkOrgMcpServer` and `checkOrgMcpEndpoint` in `scripts/lib/setup/org-mcp-claude-argv.ts`, in every place that check runs, so that it holds on both channels (a tier `mcp-servers` declaration of R33 in fork mode and in a two-root `setup`, and `mcp-servers.org.json` of R21 in a two-root `setup` and a checkout `setup`) and for the four CLIs (Gemini CLI, Copilot CLI, Antigravity, Claude Code) alike, before the translator of spec 0254 R3 runs. It is a malformed declaration handled exactly as R35 handles one: two-root run, code 1 before any write, naming the file and the server; fork mode, no install of that declaration, one `Error:` line, status 1, siblings installed; checkout `setup`, the manifest folds nothing, with one warning on standard error naming the file and the server. The message SHALL name the server and the member (`env.<KEY>` or `headers.<Name>`, the key with control characters escaped) and SHALL NOT contain the value, which may be a secret. C1 is refused with C0 and DEL for consistency with `escapeControl`, which treats the three ranges as one class of character that a terminal may act on (U+009B is a CSI). A value with no such character, an empty string and a null value (which `joined` reads as a bare key) stay accepted as today. The set is the same on POSIX and on Windows, so that the same declaration is accepted or refused on both.

**R40 (member types).** The same check SHALL refuse, for the four CLIs alike: a `cwd` that is not a string; a `timeout` that is not a JSON number, or a number that is negative or not finite; an `args` that is not an array, or that holds an element that is not a string (`{}`, `null`, `3`, `false`); an `env` or a `headers` that is not an object, or one of whose values is neither a string nor null. A member that is absent, null or false SHALL stay "not declared", as `addIfTruthy` reads it today, and be accepted; `timeout: 0` and an empty `cwd` string, `args` array or `env` object stay accepted as declared. A fraction is a JSON number and is accepted (open question 1 asks whether the CLIs require an integer). The check applies to the stdio members for a stdio server and to `headers` and `timeout` for a remote one; a member of the other transport is a member outside the vocabulary, which R34 drops, and it SHALL NOT be type-checked. The refusal is handled as R39 states, and its message names the server and the member (`cwd`, `timeout`, `args[<index>]`, `env.<KEY>`, `headers.<Name>`) and the expected type, never the value. Claude Code receives no `timeout`, but a `timeout` of the wrong type SHALL be refused for it too, so that one declaration is accepted by all four CLIs or by none.

The break. A declaration accepted today is refused after R39 and R40: a header or `env` value that holds a control character, TAB and LF included, so that a TAB in a header value and a multi-line `env` value such as a PEM private key are refused (written as is by Gemini CLI, Copilot CLI and Antigravity today), and a `cwd`, `timeout` or `args` of the wrong type (written as is by the same three CLIs). This is deliberate: a CR or LF in a header value splits the HTTP request line of a CLI that writes it unescaped, a NUL or other control character is read differently by each CLI, and four CLIs that disagree on one declaration are the defect of finding S5 (delta-07). Migration: rewrite the value without control characters (a multi-line value must be removed or encoded by the server, for example in base64); give `timeout` as a JSON number, `cwd` as a string and `args` as an array of strings (write `3` as `"3"`). `docs/org-mcp-declaration.md` (R46) carries the migration note.

**R41 (key rules, on every CLI).** A `headers` key SHALL be an RFC 7230 token, that is, be one or more of the characters ``! # $ % & ' * + . ^ _ ` | ~ -``, digits and ASCII letters (`HEADER_NAME`), and an `env` key SHALL match `/^[A-Za-z_][A-Za-z0-9_]*$/` (`ENV_KEY`), as `joined` enforces for `claude mcp add` today. A key that fails SHALL be refused by the shared check, for the four CLIs and in every place R39 lists, as a malformed declaration handled as R39 states; the message names the server and the key with control characters escaped. The empty key, a key with a colon, a space, a non-ASCII character or a NUL fails the header rule; the empty key, a key with `=`, a leading digit or a leading `-` fails the env rule. Why: `claude mcp add --header "K: V"` splits at the first colon, and `-e K=V` at the first `=`, so a key outside these sets changes the meaning of the argument; the other three CLIs write a key as is, and one declaration SHALL NOT be valid for some CLIs only. This requirement states a rule that exists in code since `cb3a3228` and in no spec; where the check of a channel did not run it for a CLI before (the checkout fold of the other three CLIs), this requirement extends it, a break of the same kind as R39.

**R42 (frozen vocabulary lists).** `STDIO_KEYS` and `REMOTE_KEYS` of `scripts/lib/extension/validate-mcp.ts` SHALL be typed `readonly string[]` and SHALL be frozen (`Object.freeze`), since they decide which members the R34 line names; no caller SHALL be able to add to, remove from or reorder them at run time. Their contents and order are unchanged. The extension channel (`validateMcpShape`) reads them as before.

**R43 (Windows launch planner).** In `scripts/lib/worktree-claim/launch-windows.ts`, inside an argument that the planner wraps in quotes (`allowSpaces: true`), the characters refused SHALL be those `UNSAFE_PATH` refuses today (U+0000 to U+001F and `% ! " & | < > ^`) plus U+007F (DEL) and U+0080 to U+009F (C1); the same set SHALL apply to the resolved path of a `.cmd` or `.bat`, which `UNSAFE_PATH` also tests. A refused argument yields the `refused` plan of today and nothing is spawned. `createSpawner` (`scripts/lib/setup/spawner.ts`) SHALL pass `allowSpaces: true` to `planWindowsLaunch`, as `runClaude` does, so that on Windows a header value with a space (`Authorization: Bearer x`) or a path with spaces, given to a `.cmd` or `.bat` such as an npm `claude.cmd`, is quoted and spawned instead of refused, on the R21 channel as in fork mode. `planWindowsLaunch` has six callers: `scripts/lib/setup/spawner.ts:61` (`createSpawner`), `scripts/lib/manage/mcp-claude.ts:99` (`runClaude`), `scripts/lib/packaging/spawn-sync.ts:35`, `scripts/lib/worktree-claim/launch.ts:43`, `scripts/lib/install/spawn.ts:46` and `scripts/lib/monorepo-release/spawn.ts:41`. For every caller, a resolved `.cmd` or `.bat` path or an argument that holds DEL or C1 is newly refused (`UNSAFE_PATH` also judges the resolved path, `launch-windows.ts:172`). Effect on the other callers of `createSpawner` (`flow.ts`, `prerequisites.ts`, `hooks-rewrite.ts`, `session-recording.ts`, `usage-capture*.ts`), which receive the spaces and parentheses widening: the planner still refuses every `cmd.exe` metacharacter, control character, DEL and C1, and an argument that ends in a backslash; the only change is that a space or a parenthesis inside an argument, which a `.cmd` or `.bat` launch refused, is now quoted. A `.exe` or `.com` launch is unaffected (it is spawned without `cmd.exe`). This widening is accepted for all callers: within the quotes the wrapper adds, a space and a parenthesis are literal, as the comment of `UNSAFE_PATH` states.

**R44 (bidirectional controls in the R34 line).** The R34 line of `droppedOrgMcpWarning` SHALL write each bidirectional control character of the source, the server name and the member names (U+202A to U+202E and U+2066 to U+2069) as `\u` followed by four lower-case hexadecimal digits (U+202E as the six characters `\u202e`), in addition to the escaping of C0, DEL and C1 (`\xNN`) that the line carries today, so that the printed line holds no character that reorders it. This is limited to the R34 line: `escapeControl` and every other printed line keep their behavior, and a bidi character in a name stays valid there. The line carries no value, as R34 states.

**R45 (names the catalogue does not offer).** On POSIX a backslash is an ordinary byte of a file name, and only `path.sep` separates path segments. `catalogueEntries` (`scripts/lib/setup/catalogue.ts`) SHALL nevertheless, on every platform, omit from the entries it returns any `*.md` name that holds a backslash or a character of U+0000 to U+001F or U+007F, so that the choice made on one platform is the one made on the others, a backslash being a separator on Windows. The omission is deliberate and silent: no warning, no error, no change of an exit code, and the other entries are offered as before. A name with a C1 or bidi character is not omitted (it is escaped when printed, spec 0250 R35). This states what `UNSAFE_NAME` does since delta-06 and does not amend R32 of delta-06, which governs links.

**R46 (surfaces).** The implementation diff that carries R39 to R45 SHALL update, in the same pull request: `docs/org-mcp-declaration.md` (Schema: the header-name rule, the env-key rule, the refusal of control characters in values, the member types, and the migration note of "the break"); and the tests below, in two groups. (1) Regression tests for new behaviour, each failing before the fix and passing after: MALFORMED rows in `scripts/tests/manage-mcp-json.test.ts` (fork mode) and `scripts/tests/setup-org-mcp-channel-parity.test.ts` (both channels, the four CLIs) for CR, LF, NUL and DEL in a header value and in an `env` value, a C1 character in a value, a `cwd` object, a `timeout` string, a negative `timeout`, and an `args` holding `{}`, `null` and `3`, each asserting that no value appears in the message; the same rows in the checkout fold; the header-name rows (a colon, the empty key, a non-ASCII key, a NUL) and the env-key rows (`=`, a leading digit) on the checkout fold of `mcp-servers.org.json` for Gemini CLI, Copilot CLI and Antigravity, which `scripts/lib/setup/org-mcp-fold.ts:155` leaves unchecked today (it runs `checkOrgMcpEndpoint` only); Windows planner tests in `scripts/tests/manage-mcp-claude-windows.test.ts` for DEL and a C1 character inside a quoted argument; a `createSpawner` test on `win32` for a header value with a space and a path with spaces to a `.cmd` (`allowSpaces`); a bidi-escape test of the R34 line (U+202E in a member name and in the server name); and a test that `STDIO_KEYS` and `REMOTE_KEYS` are frozen and reject a `push`. (2) Characterization tests for behaviour that already exists, which pass before and after the fix and pin it: the header-name and env-key rules in fork mode and in the two-root preflight (`joined` at `scripts/lib/setup/org-mcp-claude-argv.ts:44`, called through `scripts/lib/manage/mcp-json.ts:99`, `scripts/lib/setup/org-preflight.ts:116` and `scripts/lib/setup/tier-preflight.ts:95`; rows exist at `scripts/tests/manage-mcp-json.test.ts:253-263`, to be completed with the colon, empty, non-ASCII, NUL and leading-digit cases); the refusal of each `cmd.exe` metacharacter `% ! " & | < > ^` by the Windows planner (`UNSAFE_PATH`, existing test `scripts/tests/manage-mcp-claude-windows.test.ts:70`); and a `catalogueEntries` test that a backslash name and a control-character name are omitted on POSIX with no output (R45). `docs/cli-matrix/rows/7h.md` SHALL be updated, and `docs/cli-matrix.md` regenerated from it, only if the implementation changes a behavior that row lists (that row states the vocabulary, the R34 line and the shared translation, so a sentence on the refusals of R39 to R41 is added there); no other CLI integration row changes.

### Scenario "a CR in a header value is refused in two-root setup and in fork mode"

```text
Given `artifacts/community/mcp-servers/jira.json` holds {"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer SENTINEL-7f3a\r\nX-Evil: 1"}} and `artifacts/community/mcp-servers/acme.json` holds {"command":"acme"}
When  the user runs `node crewrig setup --cli gemini` in a two-root layout holding both files
Then  the command exits with code 1 before any write, and the message names `jira.json`, the server `jira` and the member `headers.Authorization`; no output line contains `SENTINEL-7f3a`.

When  the user runs `node scripts/manage-workspace-component.ts install mcp-servers` instead
Then  one `Error:` line names `jira.json`, `jira` and `headers.Authorization`, `acme` is installed, the exit status is 1, and no line contains `SENTINEL-7f3a`.
```

### Scenario "a timeout that is a string is refused for the four CLIs"

```text
Given `mcp-servers.org.json` declares {"mcpServers":{"acme":{"command":"acme","timeout":"soon"}}}, and `artifacts/community/mcp-servers/acme.json` holds the same declaration
When  the user runs, in separate runs, `node crewrig setup --cli <cli>` for gemini, copilot, antigravity and claude
Then  each run refuses the declaration the same way, naming the file, the server `acme` and the member `timeout`, and writes nothing, where today Gemini CLI, Copilot CLI and Antigravity write "soon" and Claude Code ignores it.
```

### Scenario "a header name with a colon is refused"

```text
Given `mcp-servers.org.json` declares {"mcpServers":{"jira":{"transport":"http","url":"https://jira.example/mcp","headers":{"X-A: b":"c"}}}}
When  the user runs `node crewrig setup --cli copilot` in a checkout holding `mcp-servers.org.json`
Then  the manifest folds nothing and one warning on standard error names `mcp-servers.org.json` and the server `jira` (R35 checkout handling), where today the declaration is written as is; a header name that is empty, holds a non-ASCII character or holds a NUL is refused the same way.
```

### Scenario "a bidi override in a member name is escaped in the R34 line"

```text
Given `artifacts/community/mcp-servers/acme.json` holds {"command":"acme","a\u202eb":1} (a JSON escape: the member name holds U+202E between `a` and `b`)
When  the user runs `node crewrig build`
Then  the one `WARNING:` line of R34 contains the six characters `\u202e` (backslash, u, 2, 0, 2, e) between `a` and `b`, no U+202E character, and the exit code is 0.
```

### Scenario "a header value with a space reaches a Windows .cmd claude"

```text
Given a Windows run where `claude` resolves to an npm `claude.cmd`, and `mcp-servers.org.json` declares {"mcpServers":{"jira":{"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}}}
When  the R21 channel spawns `claude mcp add` through `createSpawner`
Then  the plan is `%ComSpec% /d /s /c` with the argument `"Authorization: Bearer x"` quoted, the process is spawned, and the run registers `jira`, where it refused the argument before this delta.
```

### Scenario "DEL in a Windows quoted argument is refused"

```text
Given a Windows run where `claude` resolves to a `claude.cmd`, and an argument that holds a space and a U+007F character
When  `planWindowsLaunch` plans it with `allowSpaces: true`
Then  the plan is `refused` and nothing is spawned; the same holds for a character of U+0080 to U+009F and for each of `% ! " & | < > ^`.
```

### Scenario "a backslash name is not offered"

```text
Given `config/teams/` holds `ops.md` and, on POSIX, a file named `a\b.md`
When  the user runs `setup` and reaches the team choice
Then  only `ops` is offered, on Linux, macOS and Windows alike, and no line mentions `a\b.md`.
```

## MODIFIED

### Delta-07, the closing sentence of the narrowing paragraph

Original sentence:

```text
For the type `mcp-servers`, this delta also narrows the out-of-scope line of spec 0091 "Validating, health-checking, deduplicating, or normalizing org-declared servers — they are delivered as declared, never audited": the shape of a declaration is normalized (R33, R34) and checked for an endpoint (R35); the content of `command`, `args`, `env`, `url` and `headers` stays unaudited, and no health check or deduplication is added.
```

Replacement:

```text
For the type `mcp-servers`, this delta also narrows the out-of-scope line of spec 0091 "Validating, health-checking, deduplicating, or normalizing org-declared servers — they are delivered as declared, never audited": the shape of a declaration is normalized (R33, R34) and checked for an endpoint (R35); delta-09 adds the key rules of `env` and `headers` (R41), the refusal of control characters in their values (R39) and the type checks of `cwd`, `timeout`, `args`, `env` and `headers` (R40); apart from those, the content of `command`, `args`, `env`, `url` and `headers` stays unaudited, and no health check or deduplication is added.
```

## REMOVED

(none)

Out of scope.

- Widening the neutral vocabulary.
- The Antigravity destination mismatch, tracked in #2284.
- Any change of the byte output of the translator for a valid declaration (spec 0254 R3).
- The type `themes`.
- The extension channel (`validateMcpShape`), apart from reading the frozen lists of R42.
- Bidi escaping on any printed line other than the R34 line, and any change of `escapeControl`.
- The content of `command`, `args` elements, `url` and `cwd` beyond the types of R40.

Open questions.

- [AUTO-PARKED, proposed resolution: number, finite, at least 0, fractions accepted] What type and range do the CLIs accept for `timeout`? The repository holds no evidence (see Evidence (b)); Gemini CLI documents milliseconds as a number, and Copilot CLI and Antigravity are unverified. R40 keeps the minimal check a number that is finite and not negative. If the implementation or a probe shows that a CLI requires an integer, a delta narrows R40. The user audits this in the spec PR.
- [AUTO-PARKED, proposed resolution: yes] Is U+0080 to U+009F refused in values (R39)? R39 refuses it, for consistency with `escapeControl` and because U+009B is a CSI on terminals that read 8-bit controls; the cost is that a value with a C1 character, never valid in an HTTP header or an environment variable in practice, is refused. The user audits this in the spec PR.
- [AUTO-PARKED, proposed resolution: keep R39 as written] Should R39 spare TAB and LF? Alternative: allow HTAB in header values (legal in an HTTP field value, RFC 7230 section 3.2) and LF, possibly TAB, in `env` values, so that a multi-line secret such as a PEM key keeps working, and refuse only NUL, CR and the other control characters. Gemini CLI, Copilot CLI and Antigravity write a JSON file that escapes such a character, and `claude mcp add -e K=V` receives one argv element with no shell. Trade-off: a narrower break and working multi-line secrets, against one uniform rule. A value with LF would still reach a Windows `.cmd` `claude`, where the planner refuses it anyway (`UNSAFE_PATH` refuses C0 inside a quoted argument, `launch-windows.ts` lines 179 and 202-203), so such a server would register on POSIX but not through a `.cmd` shim on Windows. The owner decides at the gate.
