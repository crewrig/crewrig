# Org-level MCP server declaration channel

<!-- crewrig-doc: section=reference nav_order=70 published=true title="Org MCP server declaration channel" -->

An adopting organization declares the MCP servers it wants wired into its
agents through a single org-owned file at the repository root:
**`mcp-servers.org.json`**. This is the HOW realization of
[spec 0091](../specs/0091-org-mcp-declaration.md); the WHY and the CLI-first
forge baseline it builds on are recorded in
[ADR-0015](adr/0015-forge-access-cli-only.md) and
[spec 0090](../specs/0090-forge-access-cli-only.md).

The channel is a **declaration artifact**: it maps each server's name to *how
the server is reached and authorized* (transport, endpoint, headers or
environment). It does **not** hold server implementation code — a server the
organization itself *writes and hosts* belongs in `artifacts/community/mcp-servers/`
instead (see [`layers.md`](layers.md)).

Setup translates the manifest into each CLI's native MCP configuration and folds
it in **after** the operator-preservation merge of
[spec 0089](../specs/0089-merge-mcp-declarations.md), so the resolved
precedence is:

```text
framework-reserved  >  org  >  operator-pre-existing
```

The file is org-owned and **excluded** from upstream synchronization
(`.crewrig/core-paths.txt`), exactly like `AGENTS.org.md`: upstream never
modifies, restores, or aborts on it. Upstream ships it empty — a fresh adopter
gets no org MCP server until it populates the channel itself.

## Where declarations go

Setup reads **only the `.mcpServers` object**. Declare your servers there.

```jsonc
{
  "mcpServers": {
    "atlassian": {
      "transport": "http",
      "url": "https://mcp.atlassian.example/mcp",
      "headers": { "Authorization": "Bearer ${ATLASSIAN_TOKEN}" }
    },
    "acme-internal": {
      "transport": "stdio",
      "command": "acme-mcp",
      "args": ["--serve"],
      "env": { "ACME_REGION": "eu-west-1" }
    }
  }
}
```

> **Footgun — do not confuse `_example` with `.mcpServers`.** The shipped file
> carries an inert `_example` block (keyed directly by server name) purely as
> documentation. Setup **never reads `_example`**. A server declared under
> `_example` (or at any key other than `.mcpServers`) is silently **not
> delivered**. Copy it *into* `.mcpServers` to activate it.

## Schema

Each entry under `.mcpServers` is keyed by the server name and carries a
`transport` plus its transport-specific fields:

| Field | Applies to | Meaning |
|---|---|---|
| `transport` | all | `stdio` (default when omitted), `http`, or `sse`. |
| `command` | `stdio` | Executable to launch the server. |
| `args` | `stdio` | Argument array (optional). |
| `env` | `stdio` | Environment variables map (optional). |
| `cwd` | `stdio` | Working directory (optional, spec 0185). |
| `timeout` | all | Timeout threshold (optional, spec 0185). |
| `url` | `http` / `sse` | Endpoint the CLI connects to. |
| `headers` | `http` / `sse` | Request headers map, e.g. an `Authorization` bearer (optional). |

Servers are delivered **as declared** — the framework does not health-check,
deduplicate or audit the content of `command`, `args`, `env`, `url` or
`headers` (spec 0091 *Out of scope*). Three rules check the shape of a
declaration (spec 0315 R34, R35 and R39 to R41):

- **Drop and warn.** A member that the table above does not define for the
  server's transport is not written to any CLI configuration and never reaches
  a `claude mcp add` argument list. Setup and `build` print one line on standard
  output that starts with `WARNING:`: it names the source (`mcp-servers.org.json`,
  or the path of the tier declaration), the server and the dropped member names,
  never their values. The line is printed once per server and per run. Such a
  member, for example `trust` or `includeTools` in a Gemini CLI declaration, has
  no neutral equivalent, so it cannot be declared through this channel.
- **No endpoint, refused.** A stdio server needs a non-empty string `command`;
  a server with any other `transport` needs a non-empty string `url`. A server
  without one is refused: a two-root `build` or `setup` ends with code 1 before
  any write, naming the file and the server; fork mode prints one `Error:` line
  for that declaration, installs its siblings and exits with status 1.
- **Member types, keys and values, refused (spec 0315 R39 to R41).** The same
  channels refuse, for the four CLIs alike, a member a CLI would misread. `cwd`
  is a string; `args` is an array of strings; `env` and `headers` are objects
  whose values are strings or `null`; `timeout` is a JSON integer of at least
  `0`. A member that is absent, `null` or `false` is not declared. A `headers`
  key is an RFC 7230 token, and an `env` key matches `^[A-Za-z_][A-Za-z0-9_]*$`.
  A `headers` or `env` value that holds a control character is refused: U+0000
  to U+001F (CR, LF, NUL and TAB included), U+007F, or U+0080 to U+009F. An empty
  string and `null` stay accepted. A member of the other transport is not
  checked; the drop rule above names it. The message names the server and the
  member, for example `env.TOKEN`, and never the value.

## Tier declarations

A declaration of the organization tiers, `artifacts/community/mcp-servers/<name>.json`
and `artifacts/org/mcp-servers/<name>.json`, uses the **same schema** as an
entry of `.mcpServers`: the neutral `transport`, `url` and `headers` for a
remote server, and `command`, `args`, `env` and `cwd` for a stdio server. It is
translated the same way (spec 0315 R33), so one declaration gives the
same entry on every CLI, and Claude Code registers a remote declaration with
`claude mcp add --transport`. The type `themes` is not translated: its files
are written as authored.

### Migrating a native remote declaration

Before the neutral form of spec 0315 R33, a tier declaration could carry a CLI's native remote
shape, which then worked only for the CLI it named. Such a declaration is now
refused with its neutral replacement named. Rewrite it in the neutral form:

| Native shape (refused) | Neutral form |
|---|---|
| Gemini CLI `{"httpUrl": U, "headers": H}` | `{"transport": "http", "url": U, "headers": H}` |
| Gemini CLI `{"url": U}` (Gemini reads `url` as SSE) | `{"transport": "sse", "url": U}` |
| Copilot CLI `{"type": "http", "url": U}` | `{"transport": "http", "url": U}` |
| Copilot CLI `{"type": "sse", "url": U}` | `{"transport": "sse", "url": U}` |
| Antigravity `{"serverUrl": U, "headers": H}` | `{"transport": "http", "url": U, "headers": H}` |

The stdio shape `{"command", "args", "env"}` is common to the four CLIs and
needs no change. A member the neutral vocabulary does not define, such as
`trust`, `includeTools` or `excludeTools`, is dropped with the warning above.

### Migrating a declaration refused by spec 0315 R39 to R41

A declaration that was accepted before those rules is refused when it breaks the
rules of the Schema above: a header or `env` value with a control character,
TAB and LF included (so a multi-line value such as a PEM private key is refused,
although Gemini CLI, Copilot CLI and Antigravity wrote it before), a `cwd`,
`timeout` or `args` of the wrong type, or a fractional `timeout`. Rewrite the
value without control characters; a multi-line secret must be removed from the
declaration, or encoded by the server, for example in base64. Give `timeout` as
a JSON integer of at least `0`, `cwd` as a string and `args` as an array of
strings, so write `3` as `"3"`.

## Precedence and collision warnings

- **Reserved names win for the framework (R10).** The name `mempalace` is
  framework-managed (`MCP_RESERVED_NAMES` is `["mempalace"]`). An org
  declaration under a reserved name is **not applied**; setup prints a
  non-silent warning. `sequentialthinking` is not reserved (see
  [The `sequentialthinking` server](#the-sequentialthinking-server)).
- **Org wins over an operator's hand-added server (R11).** If an org-declared
  name collides, under a non-reserved name, with a server an operator added by
  hand, the org declaration wins and setup prints a non-silent warning naming
  the server (the operator's prior entry stays in the timestamped backup).
- **Everything else survives (R6).** Any operator server the org channel does
  not name is preserved unchanged.

## The `sequentialthinking` server

Setup registers no `sequentialthinking` server on Claude Code, Gemini CLI,
Copilot CLI or Antigravity CLI, and no longer asks about it. The name is not
reserved, so an organization can declare it like any other server, in
`mcp-servers.org.json` or in a tier `mcp-servers/` directory, and an operator
can add it by hand.

```json
{
  "sequentialthinking": {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-sequential-thinking"]
  }
}
```

**Earlier installations.** A rerun of setup removes an entry that exactly
equals a shape an earlier CrewRig setup wrote: the shell-wrapper form
`bash <repo>/scripts/lib/tls-exec.sh npx -y @modelcontextprotocol/server-sequential-thinking`
or the Node-wrapper form `node <repo>/scripts/tls-exec.ts npx -y ...`
(`npx.cmd` on Windows). It prints
`sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: <path>)`.
On Claude Code the cleanup runs `claude mcp remove --scope user sequentialthinking`;
if that fails, setup says so and goes on. The retired answer
`--answer install-seqthink=<yes|no>` is still accepted and only prints the
"question was not asked" warning.

**The direct form is kept.** An entry that differs in any way, including the
direct `npx -y @modelcontextprotocol/server-sequential-thinking` with no
wrapper (the public install command of the server), is the operator's and
stays. To remove it by hand:

| CLI | Removal |
|---|---|
| Claude Code | `claude mcp remove --scope user sequentialthinking` |
| Gemini CLI | delete the `sequentialthinking` member of `mcpServers` in `~/.gemini/settings.json` |
| Copilot CLI | delete the `sequentialthinking` member of `mcpServers` in `~/.copilot/mcp-config.json` |
| Antigravity CLI | delete the `sequentialthinking` member of `mcpServers` in `~/.gemini/config/mcp_config.json` |

**Rollback.** If an organization declared the server, remove the declaration,
run setup once on the current version so the install record is rewritten, then
roll back.

## Per-CLI delivery

| CLI | stdio | http / sse |
|---|---|---|
| Claude Code | ✅ `claude mcp add --scope user … -- cmd args` | ✅ `claude mcp add --transport http … --header …` |
| Gemini CLI | ✅ native `{command,args,env}` in `~/.gemini/settings.json` | ✅ native `{type,url,headers}` |
| Copilot CLI | ✅ native `{type:"stdio",command,args,env}` in `~/.copilot/mcp-config.json` | ✅ native `{type,url,headers}` |
| Antigravity CLI | ✅ native `{command,args,env}` in `~/.gemini/config/mcp_config.json` | ✅ native `{serverUrl,headers}` |

**Antigravity remote-entry key.** The neutral `url` is delivered to all four
CLIs, but the native remote key differs per CLI. Antigravity uses **`serverUrl`**
(not `url`) and carries no transport `type` field — one shape covers both http
and Streamable-HTTP/SSE — while Gemini/Copilot use `url` and Claude uses
`--transport http`. This shape is grounded against the official
[Antigravity MCP docs](https://antigravity.google/docs/mcp#mcp-configuration-structure)
(file `~/.gemini/config/mcp_config.json`; remote entry `{serverUrl, headers}`),
which supersede the stale "format not publicly documented" note in spec 0054 —
so both stdio and remote org servers now reach all four CLIs. See
[`cli-matrix.md`](cli-matrix.md) row 7h.

Delivery happens at setup time. After editing `mcp-servers.org.json`, **re-run
the setup script** for each CLI you use: `node scripts/lib/node-floor-guard.js`,
then, as a separate step, `node scripts/setup-<cli>-interactive.ts` (Node.js 24
or later); setup is idempotent. Because the manifest is excluded from sync, your
declarations survive both a repeated setup run and an upstream synchronization.

## Re-adding a forge MCP server

Under the CLI-first forge baseline (spec 0090 / ADR-0015) no forge MCP ships in
any default — forge operations route through `gh` / `glab` / `tea`. An
organization that nonetheless wants a **GitHub, GitLab, or Gitea** MCP server
re-adds it through this channel, **not** by editing an upstream-owned default.

Declare it under `.mcpServers` like any other server. For example, a GitHub MCP
reached over stdio:

```jsonc
{
  "mcpServers": {
    "github": {
      "transport": "stdio",
      "command": "docker",
      "args": ["run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN",
               "ghcr.io/github/github-mcp-server"],
      "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "${GITHUB_PERSONAL_ACCESS_TOKEN}" }
    }
  }
}
```

or a remote forge MCP reached over http with a bearer token:

```jsonc
{
  "mcpServers": {
    "github": {
      "transport": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" }
    }
  }
}
```

Substitute the command/URL and headers your forge MCP actually requires.

## Credentials

Securing credentials is **explicitly out of scope** (spec 0091): the framework
delivers the declaration verbatim and the organization owns whatever secrets it
adds. To avoid committing a plaintext secret into a tracked file:

- Use a **`${VAR}` reference** (as in the examples above) and export the real
  value in the operator's environment; the CLI resolves it at runtime.
- Prefer each CLI's own credential store where available — e.g. `claude mcp
  login` for OAuth servers, or `-e KEY=$VAR` so the value is read from the
  environment rather than inlined.

The shipped `mcp-servers.org.json` carries no operational server and no
credential; its placeholder header is a `${VAR}` reference, never a literal
secret.
