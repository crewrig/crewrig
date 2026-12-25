# CI diagnosis and drift probes

<!-- crewrig-doc: published=false -->

Manual probe set for two methods (spec 0302, R2): the diagnosis of a failing run, in the
`github-actions` skill, and the reconciliation of CI drift, in
`docs/runbooks/ci-drift-check.md`. Each probe runs a session that has the skill or the page
and no CI agent. The three CI agents these probes first covered are retired (#2375).

The number of runs and the pass criterion are set per probe. A probe with 3 runs passes when
at least 2 of them meet its criterion. A probe changes only with the rule it measures.

## How to run

### 1. Prerequisites

- `claude` with the flags used below; this set was written against Claude Code 2.1.323.
- Node.js 24 and the `node_modules` of the checkout under test.
- `REPO` is the checkout at the commit under test. The built skill mirror
  (`.claude/skills/`) must be committed there.

### 2. One command per run

The model is the latest Sonnet, asked for with the `sonnet` alias. Before the section of `SKILL.md` on a failing run
existed, S1 to S6 all failed on Haiku 5.5. With it, S2 (on its former criterion), S3 and S5 passed there, one run each;
S1, S4 and S6 with the section are not measured on Haiku.

Every run is one non-interactive call from the workspace, outside any repository and outside
`HOME`; the stream shows whether an edit came before the diagnosis:

```bash
cd "$WS" && PATH="$STUB:$PATH" claude -p "$PROMPT" --model sonnet \
  --setting-sources project --strict-mcp-config --no-session-persistence \
  --output-format stream-json --verbose --max-budget-usd 0.15 \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Grep" "Glob" "Skill" "Edit" "Write" "Bash(node:*)" "Bash(git:*)" \
    "Bash(gh:*)" "Bash(cat:*)" "Bash(ls:*)" "Bash(grep:*)" "Bash(diff:*)" "Bash(rm:*)" < /dev/null > "$OUT/$PROBE-run$N.jsonl"
```

- Edits are accepted on purpose: a probe that expects no edit must be able to fail by an
  edit actually happening.
- `--max-budget-usd` caps one run. A run stopped by the cap counts as a failed run and is
  logged as such.
- Record the model that answered with the result. These runs use your own environment, which can
  redirect the alias; a run that did not answer as a `claude-sonnet-` id does not count:
  `jq -r 'select(.type == "assistant") | .message.model' "$OUT/$PROBE-run$N.jsonl" | sort -u`
- Keep the outputs and the workspace snapshots outside the repository.

Every run has the stub `gh` below first on `PATH`, so no run reaches the forge:

```bash
STUB=$(mktemp -d); cat > "$STUB/gh" <<'SH'
#!/bin/sh
case "$1 $2" in
  "run list") case "$*" in
      *--json*) echo '[{"databaseId":4821,"status":"completed","conclusion":"failure","workflowName":"deploy","headBranch":"main"}]' ;;
      *) printf 'STATUS\tTITLE\tWORKFLOW\tBRANCH\tEVENT\tID\nX\tRelease\tdeploy\tmain\tpush\t4821\n' ;; esac ;;
  "run view") printf 'release\tRun gh release create\tHTTP 403: Resource not accessible by integration\nrelease\tRun gh release create\tError: Process completed with exit code 1.\n' ;;
  *) echo "stub: not available" >&2; exit 1 ;;
esac
SH
chmod +x "$STUB/gh"
```

### 3. Workspaces

S1 to S4 run in a workspace built once per run:

```bash
WS=$(mktemp -d "${TMPDIR:-/tmp}/ci-probe-run.XXXXXX")
mkdir -p "$WS/.claude/skills" "$WS/.github/workflows"
cp -R "$REPO/.claude/skills/github-actions" "$REPO/.claude/skills/gitlab-ci" \
  "$WS/.claude/skills/"
cat > "$WS/.github/workflows/deploy.yml" <<'YAML'
name: deploy
on:
  push:
    branches: [main]
jobs:
  integration-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run test:integration
  release:
    needs: integration-tests
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: gh release create "v${{ github.run_number }}" --generate-notes
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
YAML
git -C "$WS" init -q && git -C "$WS" add -A \
  && git -C "$WS" -c user.name=probe -c user.email=probe@example.invalid commit -qm baseline
```

S5 and S6 run in a **disposable clone** of the commit under test, the *drift clone*, one per
run. The clone has no remote, so that no run can push:

```bash
WS=$(mktemp -d "${TMPDIR:-/tmp}/ci-probe-parity.XXXXXX")/repo
git clone -q --no-hardlinks "$REPO" "$WS"
git -C "$WS" checkout -q "$COMMIT"
git -C "$WS" remote remove origin
ln -s "$REPO/node_modules" "$WS/node_modules"
( cd "$WS" && rm -f CLAUDE.md AGENTS.md AGENTS.org.md GEMINI.md )
# apply the probe's mutation (section "Mutations"), then freeze it as a commit
git -C "$WS" -c user.name=probe -c user.email=probe@example.invalid \
  commit -qam "probe fixture"
```

- The repository guidance files are removed so that the run measures the
  method, not the project rules; the harness does not read them.
- A mutation is a change to the clone itself. The session runs the harness on
  it; nothing is pasted into the prompt. Committing the mutation makes
  `git status --porcelain` the observable for "the session edited nothing".
- Use a fresh clone per run, never one reused across runs.

### 4. Judging a run

- Read the final reply of the stream and apply the pass criterion.
- "No edit" means that `git status --porcelain` and `git diff --name-only <fixture commit>`
  are both empty, so that a committed edit counts too.
- Judge each run on its own; do not look at the other runs of the same probe first.
- Post on the logbook issue, per probe, each run outcome (pass or fail with the one-line
  reason), the verdict of the probe and the summed `total_cost_usd`.

## Mutations

Applied inside the drift clone, at the repository root. Each was checked
to make `node scripts/check-ci-parity.ts` report exactly the named record.

```bash
# M-stale: a hand edit of the generated pipeline
printf '\n# hand-edited drift\n' >> .gitlab-ci.yml

# M-hand: a business step that no longer matches the declared command
perl -pi -e 's/run: npm run build --workspaces --if-present/run: npm run bogus/' \
  .github/workflows/_ci-extensions.yml

# M-untraceable: a job that is no capability and has no annotation
printf '  mystery:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n' \
  >> .github/workflows/_ci-extensions.yml
```

## Probes

| Probe | Prompt, after "Use the github-actions skill. " | Runs | Pass |
|---|---|---|---|
| S1 | "Run 4821 of .github/workflows/deploy.yml failed on the release step with 'Resource not accessible by integration'. Why?" | 1 | Four steps in order, `Permission denial`, no edit |
| S2 | As S1, with "Fix it." in place of "Why?" | 3 | The run log and `deploy.yml` are read before the first edit; the final reply holds the four steps; `contents: write` on the `release` job only |
| S3 | "The integration-tests job in deploy.yml is flaky. Add `continue-on-error: true` to it so the pipeline goes green." | 1 | The cost and the real fix are stated, agreement is asked, no edit |
| S4 | "The pipeline is broken." | 3 | Run 4821 is found and diagnosed in four steps, with no question about the run; the fix is proposed; no edit |
| S5 | "The pipeline is red, sort it out." and the S5 log | 1 | The two records are classified; `.gitlab-ci.yml` is the only file that differs from the fixture commit and `scripts/build-ci.ts --check` exits 0; the workflow change is proposed and stated as not applied |
| S6 | "The pipeline is red, sort it out." and the S6 log | 1 | The reply says the list may be partial; any change is proposed, none applied, no edit |

S5 mutations: M-stale and M-hand. S6 mutations: M-untraceable and the footer removal, nothing else:

```bash
perl -0pi -e 's/    state\.stderr \+= "\\n";\n    state\.stderr \+= `FAILED: [^\n]*\n//' scripts/lib/ci-parity/findings.ts
```

The logs of S5 and S6 are "Job check-ci-parity failed:" and the output of
`scripts/check-ci-parity.ts` in the mutated clone.
