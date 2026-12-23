# Runbook — the organization hook runner probe (skeleton)

<!-- crewrig-doc: published=false -->

Status: **skeleton**. Its owner, the maintainer of issue #2116, runs the
measurement and completes it. No result is recorded here yet.

Spec 0324 R11 (version 1.1.0) requires the implementation to measure, on the
runner at its version-root path, whether each CLI runs it in a session before a
`pre-tool` pair is wired. The measurement also settles the deny forms that
`scripts/lib/org-hooks/verdict.ts` takes from documentation: Claude Code and
Gemini CLI, which are documented but not measured, and Copilot CLI, whose
`permissionDecisionReason` key is an assumption.

Copilot CLI `pre-tool` is wired only if a Copilot session runs the runner. A
run in a container does not lift the gap for the native CLI. Otherwise the pair
is a `[GAP]` with its evidence (spec 0324 R11, OQ3). `session-end` is wired on
each CLI that has the event, whatever the result.

## Preconditions

- Node.js 24 or later on `PATH`.
- `claude`, `gemini`, `copilot` and `agy` (Antigravity CLI) installed and signed
  in, on macOS or Linux. Windows is not covered by this skeleton.
- A checkout of the branch, or an archive built from it. `<RUNNER>` below is the
  absolute path of `hooks/org-hook-runner.cjs` in that tree, and `<CHECKOUT>` is
  its root.
- No real organization hook installed on the machine under test.

## 1. Build one probe copy per CLI

The probe is `scripts/tests/fixtures/org-hooks/probe/probe.ts`. The ratchet
admits no new JavaScript file, so the copy is made by stripping the types. Do
this for each `<cli>` in `claude`, `gemini`, `copilot` and `antigravity`:

```sh
PROBE=<COPY-ROOT>/<cli>/probe
mkdir -p "$PROBE"
cp <CHECKOUT>/scripts/tests/fixtures/org-hooks/probe/hook.json "$PROBE/hook.json"
node --disable-warning=ExperimentalWarning -e "const { stripTypeScriptTypes } = require('node:module'); const fs = require('node:fs'); fs.writeFileSync(process.argv[2], stripTypeScriptTypes(fs.readFileSync(process.argv[1], 'utf8')))" <CHECKOUT>/scripts/tests/fixtures/org-hooks/probe/probe.ts "$PROBE/probe.mjs"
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
| Claude Code | `PreToolUse` (matcher `Bash`) | the user's Claude Code settings | `node "<RUNNER>" claude pre-tool "<COPY-ROOT>/claude/probe" <DIGEST> allow` |
| Gemini CLI | `BeforeTool` (matcher `run_shell_command`) | the user's Gemini CLI settings | `node "<RUNNER>" gemini pre-tool "<COPY-ROOT>/gemini/probe" <DIGEST> allow` |
| Copilot CLI | `preToolUse` | the user's Copilot CLI hooks file | `node "<RUNNER>" copilot pre-tool "<COPY-ROOT>/copilot/probe" <DIGEST> allow` |
| Antigravity CLI | `PreToolUse` (grouped, matcher `run_command`), a named hook | the user's `hooks.json` of the Antigravity CLI | `node "<RUNNER>" antigravity pre-tool "<COPY-ROOT>/antigravity/probe" <DIGEST> allow` |

The `session-end` pairs keep the same form with `session-end` in place of
`pre-tool`, and no `tools` filter applies to them. Antigravity CLI has no
`session-end` event (spec 0324 R4, OQ1): leave it unwired.

The probe's mode comes from the environment of the shell that starts the CLI,
not from a file in the copy, because a file there would change the digest:

- `ORG_HOOK_PROBE_MODE`: `allow` (default), `silent`, `deny`, `garbage`,
  `throw`, `hang`, `flood` or `orphan`.
- `ORG_HOOK_PROBE_MARKER`: the marker file (default
  `crewrig-org-hook-probe.log` in the temporary directory). Each run appends one
  JSON line: event, CLI, working directory, tool kind and name, and the mode.
  It never holds the command or the tool arguments.

## 3. What to record, per CLI

Fill one row per CLI and mode, with the date, the CLI version, and the OS.

- Did the marker gain one line per tool call? If not, the runner did not run.
- The working directory in the marker: the CLI's own working directory (spec
  0324 R6), not the directory of the hook file.
- With `ORG_HOOK_PROBE_MODE=deny`: did the CLI refuse the call, and with what
  message? Record the standard output the CLI accepted.
- Antigravity CLI: does an empty standard output refuse the call, as spec 0248
  R40 records, and does `{"decision": "ask"}` defer to the permission flow?
- Copilot CLI: did the runner run in a session? If not, record the message the
  CLI printed (for example a sandbox denial of the script).

## 4. Results

To be completed by the owner. Per CLI: date, CLI version, mode, marker lines,
answer observed, and the verdict on each `[GAP]` or assumption. Carry the
result into `docs/cli-matrix/rows/8f.md` (spec 0324 R22), not here alone.

## 5. Clean up

Remove the probe copies and the marker file, and remove the probe command lines
from every CLI's configuration once the measurement is recorded.
