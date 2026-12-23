# Runbook — the organization hook runner probe

<!-- crewrig-doc: published=false -->

Use this probe to check, in a real session, that a CLI runs the organization
hook runner and obeys its answer. Spec 0324 R11 requires it for Copilot CLI and
Antigravity CLI before `pre-tool` is wired there. It also confirms the refusal
forms that `scripts/lib/org-hooks/verdict.ts` takes from vendor documentation.

- Copilot CLI `pre-tool` stays a `[GAP]` until a session of the native CLI runs
  the runner. A run in a container is recorded but does not lift the gap.
- `session-end` is wired on every CLI that has the event, whatever the result.

## Preconditions

- Node.js 24 or later, macOS or Linux. Windows is not covered.
- The CLI under test, installed and signed in.
- An extracted framework archive, so that the runner is measured where it ships.
  Build it from the commit under test: `node scripts/build-components.ts`, then
  `scripts/framework-release-build.ts` (its header gives the usage).
  `<CHECKOUT>` below is the extracted root for the runner and the digest, and
  `<RUNNER>` is its `hooks/org-hook-runner.cjs`. The probe sources come from the
  repository, because tests are not shipped.

## 1. Build one probe copy per CLI

The probe is `scripts/tests/fixtures/org-hooks/probe/org-hook-probe.ts`. The ratchet
admits no new JavaScript file, so the copy is made by stripping the types. Do
this for each `<cli>` in `claude`, `gemini`, `copilot` and `antigravity`:

```sh
PROBE=<COPY-ROOT>/<cli>/probe
mkdir -p "$PROBE"
cp <REPOSITORY>/scripts/tests/fixtures/org-hooks/probe/hook.json "$PROBE/hook.json"
node --disable-warning=ExperimentalWarning -e "const { stripTypeScriptTypes } = require('node:module'); const fs = require('node:fs'); fs.writeFileSync(process.argv[2], stripTypeScriptTypes(fs.readFileSync(process.argv[1], 'utf8')))" <REPOSITORY>/scripts/tests/fixtures/org-hooks/probe/org-hook-probe.ts "$PROBE/probe.mjs"
```

Then compute the digest of each copy, once it is final:

```sh
DIGEST=$(node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --input-type=module -e "import { pathDigest } from '<CHECKOUT>/scripts/lib/setup/tree-digest.ts'; console.log(pathDigest(process.argv[1]).sha256)" "$PROBE")
```

Do not change a copy after its digest is taken: the runner refuses it.

## 2. The command line of each CLI

Each command line runs the runner, which checks the digest of the probe copy and
then runs `probe.mjs` from it. `on-error` is `allow` in the first pass. The
`<COPY-ROOT>/<cli>/probe` directory and its digest are those of step 1.

| CLI | Native event (matcher) | Where the probe is wired | Command line |
|---|---|---|---|
| Claude Code | `PreToolUse` (matcher `Bash`) | a settings file given with `--settings`, with `--setting-sources project` | `node "<RUNNER>" claude pre-tool "<COPY-ROOT>/claude/probe" <DIGEST> allow` |
| Gemini CLI | `BeforeTool` (matcher `run_shell_command`) | the user's Gemini CLI settings | `node "<RUNNER>" gemini pre-tool "<COPY-ROOT>/gemini/probe" <DIGEST> allow` |
| Copilot CLI | `preToolUse` | the user's Copilot CLI hooks file | `node "<RUNNER>" copilot pre-tool "<COPY-ROOT>/copilot/probe" <DIGEST> allow` |
| Antigravity CLI | `PreToolUse` (grouped, matcher `run_command`), a named hook | `.agents/hooks.json` of an empty workspace | `node "<RUNNER>" antigravity pre-tool "<COPY-ROOT>/antigravity/probe" <DIGEST> allow` |

For Claude Code and Antigravity CLI the wiring above touches no user
configuration. The user's own Antigravity CLI hooks still run next to the probe.
For the other two, back up the file first.

Ask the session to run one harmless command that leaves a trace, for example
`echo ran > out.txt`, and to stop if it is refused. The file then shows whether
the call went through.

The `session-end` pairs keep the same form with `session-end` in place of
`pre-tool`, and no `tools` filter applies to them. Antigravity CLI has no
`session-end` event (spec 0324 R4, OQ1): leave it unwired.

The probe's mode comes from the environment of the shell that starts the CLI,
not from a file in the copy, because a file there would change the digest:

- `ORG_HOOK_PROBE_MODE`: `allow` (default), `silent`, `deny`, `garbage`,
  `throw`, `hang`, `flood` or `orphan`.
- `ORG_HOOK_PROBE_MARKER`: the marker file (default
  `crewrig-org-hook-probe.log` in the temporary directory). Each run appends one
  JSON line: event, CLI, working directory, tool kind and name, process id, and the
  mode.
  It never holds the command or the tool arguments.

## 3. What to record, per CLI

Fill one row per CLI and mode, with the date, the CLI version, and the OS.

- Did the marker gain one line per tool call? If not, the runner did not run.
- The working directory in the marker: the CLI's own working directory (spec
  0324 R6), not the directory of the hook file.
- With `ORG_HOOK_PROBE_MODE=deny`: did the CLI refuse the call, and with what
  message? Record the standard output the CLI accepted.
- Antigravity CLI: does `{"decision": "ask"}` let the call reach the permission
  flow of the CLI?
- Copilot CLI: did the runner run in a session? If not, record the message the
  CLI printed (for example a sandbox denial of the script).
- Copilot CLI: the tool arguments that `write_bash` and `write_powershell`
  send. Their names are not documented, so the runner does not count these tools
  as shell calls yet. Do this before `pre-tool` stops being a `[GAP]`.

## 4. Results

Measured on 2026-12-23, macOS 27.3.1, Node.js 24.24.0, from an archive built at
commit `fce6a948`. "Ran" says whether the shell command was executed.

| CLI | Script | `on-error` | Ran | Message shown by the CLI |
|---|---|---|---|---|
| Claude Code 2.1.357 | allows | `allow` | yes | none |
| Claude Code 2.1.357 | denies | `allow` | no | `PreToolUse:Bash hook error: org-hook probe: denied by mode deny` |
| Claude Code 2.1.357 | exits 3 | `deny` | no | `PreToolUse:Bash hook error: crewrig: org hook probe: it exited with status 3` |
| Claude Code 2.1.357 | exits 3 | `allow` | yes | none |
| Antigravity CLI 1.6.3 | allows | `allow` | yes | none |
| Antigravity CLI 1.6.3 | denies | `allow` | no | `tool call denied by pre-tool hook: org-hook probe: denied by mode deny` |
| Antigravity CLI 1.6.3 | exits 3 | `deny` | no | `tool call denied by pre-tool hook: crewrig: org hook probe: it exited with status 3` |

- Each session wrote one `pre-tool` line to the marker file for its one call.
  Each Claude Code session also wrote one `session-end` line.
- The marker's working directory was the workspace on both CLIs. Antigravity CLI
  documents that it starts the hook in the directory of `hooks.json`; the runner
  takes the working directory from the payload, so the script does not see it.
- On Antigravity CLI the allow answer `{"decision": "ask"}` let the call through
  both with `--dangerously-skip-permissions` and without it, in print mode. An
  interactive session was not measured.
- On Antigravity CLI `manage_task` with the `Action` `send_input` types into a
  shell that is already running, and `PreToolUse` fires for it with `Action`,
  `Input` and `TaskId`. The runner counts it as a shell call (spec 0324 R6).

| CLI | Result |
|---|---|
| Claude Code | measured: `pre-tool` and `session-end` work |
| Antigravity CLI | measured: `pre-tool` works; `session-end` is a `[GAP]` (spec 0324 R4) |
| Gemini CLI | not measured: CLI not available on 2026-12-23; its refusal form is documented only |
| Copilot CLI | not measured: CLI not available on 2026-12-23; `pre-tool` stays a `[GAP]` |

The table above measures hand-written command lines. The entries that `setup`
writes were tried too, on 2026-12-23, from an archive built at commit
`27929ce0`: `node crewrig setup --answer overlay.hooks=yes` ran on a temporary
home, and its organization entries were then given to a real session. On both
Claude Code and Antigravity CLI, a `pre-tool` hook with `tools: "shell"` let one
command through and refused the other with its own reason. On Claude Code, the
`session-end` hook ran once and received a session id.

Carry a new result into `docs/cli-matrix/rows/8f.md` (spec 0324 R22) and its
*Parity gaps* entries.

## 5. Clean up

Remove the probe copies, the workspaces and the marker files. If you changed a
user configuration file, restore your backup.
