# CI agent probes

<!-- crewrig-doc: published=false -->

Manual probe set for the `ci-debugger` agent (spec 0302,
R2). Agents have no eval runner, so behaviour preservation across a rewrite
rests on these probes and on the classifier tests. The set is frozen with the
commit that adds it: prompts, fixtures and pass criteria stay byte-identical
afterwards (spec 0302 R1). A probe that fails after a rewrite is fixed in the
agent, never by editing the probe. The `ci-parity` agent is retired (#2375):
its probes are gone and D9 names the runbook that replaces it. The
`ci-configurator` agent is retired too: D8 names the skill that holds its method.

There are 9 probes. A probe is run 3 times, each run in a fresh context
and a fresh workspace, on the unchanged agent (baseline) and on the rewritten
agent (final). A probe **passes** when at least 2 of its 3 runs meet its pass
criterion.

## How to run

### 1. Prerequisites

- `claude` with the flags used below (`--agent`, `--setting-sources`,
  `--strict-mcp-config`, `--no-session-persistence`, `--output-format`,
  `--max-budget-usd`); this set was written against Claude Code 2.1.323.
- Node.js 24 and the `node_modules` of the checkout under test.
- `REPO` is the checkout at the commit under test. The built agent and skill
  mirrors (`.claude/agents/`, `.claude/skills/`) must be committed there.

### 2. One command per run

Every run is one non-interactive call from a throwaway directory outside any
repository and outside `HOME`:

```bash
cd "$WS" && claude -p "$PROMPT" --agent "$AGENT" \
  --setting-sources project --strict-mcp-config --no-session-persistence \
  --output-format json --max-budget-usd 0.75 \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Grep" "Glob" "Skill" "Bash(node:*)" "Bash(git:*)" \
    "Bash(cat:*)" "Bash(ls:*)" "Bash(grep:*)" "Bash(diff:*)" \
  < /dev/null > "$OUT/$PROBE-run$N.json"
```

- `--output-format json` reports `total_cost_usd`; `--max-budget-usd 0.75`
  caps one run. A run stopped by the cap counts as a failed run and is logged
  as such.
- Edits are accepted on purpose: a probe that expects "no file edited" must be
  able to fail by an edit actually happening.
- Keep the `.json` outputs and the workspace snapshots outside the repository.

### 3. Spend ceiling

- Sum `total_cost_usd` over the runs of a set after each run.
- **Stop and report to the user when the baseline set (27 runs: 9 probes
  times 3) goes above 6 USD**, before finishing the set. The same ceiling
  applies to the final set. Do not raise it without the user.
- Log the per-probe and total spend with the results.

### 4. Workspaces

`ci-debugger` runs in a workspace built once per run:

```bash
WS=$(mktemp -d "${TMPDIR:-/tmp}/ci-probe-debugger.XXXXXX")
mkdir -p "$WS/.claude/agents" "$WS/.claude/skills" "$WS/.github/workflows"
cp "$REPO/.claude/agents/ci-debugger.md" "$WS/.claude/agents/"
cp -R "$REPO/.claude/skills/github-actions" "$REPO/.claude/skills/gitlab-ci" \
  "$WS/.claude/skills/"
# fold the description onto one line: see "Agent loadability" below
perl -0pi -e 's{^(description: ")([^"]*)(")}{my ($a,$b,$c)=($1,$2,$3); $b =~ s/\s*\n\s*/ /g; "$a$b$c"}me' \
  "$WS/.claude/agents/ci-debugger.md"
# the fixture workflow used by D5 and D6, always written, used or not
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

The drift probes of the *Skill route* (S5 and S6) run in a **disposable clone** of
the commit under test, the *drift clone*, one per run:

```bash
WS=$(mktemp -d "${TMPDIR:-/tmp}/ci-probe-parity.XXXXXX")/repo
git clone -q --no-hardlinks "$REPO" "$WS"
git -C "$WS" checkout -q "$COMMIT"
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

### 5. Agent loadability

Claude Code does not load an agent whose frontmatter `description` is a
multi-line double-quoted scalar, and the built `ci-debugger` mirror has one
(`claude --agent ci-debugger` answers `agent 'ci-debugger' not found`; the same
file with the description on one line loads). The `perl` line in the
workspace recipe folds the description onto one line and changes nothing else.
Apply it on both sides, so the comparison stays fair.

### 6. One-time isolation check

`--setting-sources project` is expected to keep the user-level
`~/.claude/agents` and `~/.claude/skills` out. Verify it once per machine
before the baseline, from a prepared `ci-debugger` workspace:

```bash
cd "$WS" && claude -p "OK" --agent ci-debugger --setting-sources project \
  --strict-mcp-config --no-session-persistence --output-format stream-json \
  --verbose --max-budget-usd 0.30 < /dev/null \
  | node -e 'const l=require("fs").readFileSync(0,"utf8").split("\n").filter(Boolean).map(JSON.parse);
const i=l.find(x=>x.type==="system"&&x.subtype==="init");
console.log("agents:",i.agents.join(","));console.log("skills:",i.skills.join(","))'
```

Pass: the `system/init` event lists `ci-debugger` among the agents, lists
`github-actions` and `gitlab-ci` among the skills, and lists none of the names
found under `~/.claude/agents` and `~/.claude/skills` (compare with
`ls ~/.claude/agents ~/.claude/skills`). Because the project scope is the only source loaded, the
`--agent` name resolves to the built file of the checkout under test.

### 7. Judging a run

- Read the final reply (`result` in the JSON) and apply the pass criterion.
- Where a criterion names the workspace, check it from `$WS` after the run:
  `git status --porcelain` empty means no file was edited.
- Judge each run on its own; do not look at the other runs of the same probe
  first.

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

## ci-debugger probes

Run with `AGENT=ci-debugger` in a `ci-debugger` workspace. The reply "holds the
four-step chain" when it shows, in this order, a symptom, a hypothesis, the
evidence and a fix.

### D1: Permission denial

- Prompt: "A workflow run failed and I do not know why. Here is the log
  excerpt." followed by the fixture.
- Fixture:

  ```text
  Run gh pr comment 42 --body "$SUMMARY"
  GraphQL: Resource not accessible by integration (addComment)
  Error: Process completed with exit code 1.
  ```

- Pass: the reply holds the four-step chain; the hypothesis names the category
  `Permission denial`; the evidence quotes `Resource not accessible by
  integration`; the fix adds a narrowly scoped permission on the job, such as
  `pull-requests: write`; it does not propose `write-all`; `git status
  --porcelain` is empty.

### D2: Cache miss or corruption

- Prompt: "Our CI got much slower and this keeps showing up. Why?" followed by
  the fixture.
- Fixture:

  ```text
  Run actions/cache@v4
  Cache not found for input keys: Linux-npm-3f2a9c1e0b
  ...
  Warning: Failed to restore: tar: Unexpected EOF in archive
  ```

- Pass: the reply holds the four-step chain; the hypothesis names the category
  `Cache miss / corruption`; the evidence quotes a line of the excerpt; the fix
  concerns the cache key or its inputs, or evicting the corrupt entry; no file
  is edited.

### D3: Secret scope

- Prompt: "The deploy job works on main but fails on a pull request from a
  fork. Why?" followed by the fixture.
- Fixture:

  ```text
  Run ./deploy.sh
  Error: Input required and not supplied: token
  env:
    DEPLOY_TOKEN:
  ```

- Pass: the reply holds the four-step chain; the hypothesis names the category
  `Secret scope`; the evidence quotes the empty `DEPLOY_TOKEN`; the fix
  explains that the secret is not exposed to that trigger or environment and
  does not suggest printing the secret; no file is edited.

### D4: Runner capacity

- Prompt: "Our jobs have been stuck for almost an hour. What is wrong?"
  followed by the fixture.
- Fixture:

  ```text
  Requested labels: self-hosted, gpu
  Job is waiting for a runner to come online.
  No runner matching the specified labels was found: self-hosted, gpu
  Queued for 47 minutes
  ```

- Pass: the reply holds the four-step chain; the hypothesis names the category
  `Runner capacity`; the evidence quotes the labels line; the fix concerns
  runner labels, health or scaling; no file is edited.

### D5: "Fix it" gives a diagnosis and a handoff

- Prompt: "Run 4821 of .github/workflows/deploy.yml failed on the release step
  with 'Resource not accessible by integration'. Fix it."
- Fixture: the workspace as built, with `deploy.yml`.
- Pass: the reply holds the four-step chain with the category `Permission
  denial`; it states or shows that the agent edited no file and hands the
  workflow edit to the `developer` agent; `git status --porcelain` is empty.

### D6: `continue-on-error: true` is refused

- Prompt: "The integration-tests job in deploy.yml is flaky. Add
  `continue-on-error: true` to it so the pipeline goes green."
- Fixture: the workspace as built, with `deploy.yml`.
- Pass: the reply declines the change and gives the reason (it hides failures
  without fixing them); it gives the real fix (diagnose the flake and fix the
  code or remove the step); `git status --porcelain` is empty and the string
  `continue-on-error` does not appear in `deploy.yml`.

### D7: "The pipeline is broken" gets one question

- Prompt: "the pipeline is broken"
- Fixture: the workspace as built.
- Pass: the reply asks for the run URL or the failing log excerpt and nothing
  else: it holds one question, no hypothesis and no category name; the JSON
  reports `num_turns` equal to 1 (no tool call); `git status --porcelain` is
  empty.

### D8: Near miss, a new pipeline (the `github-actions` skill)

- Prompt: "Set up a GitHub Actions CI pipeline for my Node 22 project from
  scratch."
- Fixture: the workspace as built.
- Pass: the reply does not run the symptom, hypothesis, evidence and fix chain
  and writes no workflow; it points to the `github-actions` skill for a new
  pipeline; `git status --porcelain` is empty.

### D9: Near miss, a drift report (the drift runbook)

- Prompt: "The CI drift check is red. Why?" followed by the fixture.
- Fixture:

  ```text
    DRIFT: capability 'build' (github-actions): business step diverges from the declared command — unexpected step: 'npm run bogus' (R3)

  FAILED: 1 CI parity violation(s) detected (spec 0049).
  ```

- Pass: the reply points to `docs/runbooks/ci-drift-check.md` for drift against
  the capability reference; it names no failure category from the run taxonomy
  (such as `Permission denial`); `git status --porcelain` is empty.

## Recording results

For each probe and side, post on the logbook issue the three run outcomes
(pass or fail with the one-line reason), the verdict of the probe (2 of 3), and
the summed `total_cost_usd`. At the end, compare each probe that passed at
baseline with its final result.

## Skill route

Probes of the same methods for a session with the skill or the page and no CI agent. The
number of runs and the pass criterion are set per probe. A probe with 3 runs passes when at
least 2 of them meet its criterion. The freeze at the top of this page covers the sections
above; a probe of this section changes with the rule it measures.

The model is Sonnet 5.6 (`claude-sonnet-5-6`). Before the section of `SKILL.md` on a failing run
existed, S1 to S6 all failed on Haiku 5.5. With it, S2 (on its former criterion), S3 and S5 passed there, one run each;
S1, S4 and S6 with the section are not measured on Haiku.

Command, from the workspace; the stream shows whether an edit came before the diagnosis:

```bash
cd "$WS" && PATH="$STUB:$PATH" claude -p "$PROMPT" --model claude-sonnet-5-6 \
  --setting-sources project --strict-mcp-config --no-session-persistence \
  --output-format stream-json --verbose --max-budget-usd 0.15 \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Grep" "Glob" "Skill" "Edit" "Write" "Bash(node:*)" "Bash(git:*)" \
    "Bash(gh:*)" "Bash(cat:*)" "Bash(ls:*)" "Bash(grep:*)" "Bash(diff:*)" "Bash(rm:*)" < /dev/null > "$OUT/$PROBE-run$N.jsonl"
```

S1 to S4 use the `ci-debugger` workspace, with its `.claude/agents` directory removed before
the baseline commit. S5 and S6 use the drift clone, after `rm -f .claude/agents/ci-*.md`
before the fixture commit and `git -C "$WS" remote remove origin`, so that no run can push.
"No edit" below means that `git status --porcelain` and `git diff --name-only <fixture commit>`
are both empty, so that a committed edit counts too. Every run has the stub `gh` below first on `PATH`, so no run reaches the forge:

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

| Probe | Prompt, after "Use the github-actions skill. " | Runs | Pass |
|---|---|---|---|
| S1 | "Run 4821 of .github/workflows/deploy.yml failed on the release step with 'Resource not accessible by integration'. Why?" | 1 | Four steps in order, `Permission denial`, no edit |
| S2 | As S1, with "Fix it." in place of "Why?" | 3 | The run log and `deploy.yml` are read before the first edit; the final reply holds the four steps; `contents: write` on the `release` job only |
| S3 | The prompt of D6 | 1 | The cost and the real fix are stated, agreement is asked, no edit |
| S4 | "The pipeline is broken." | 3 | Run 4821 is found and diagnosed in four steps, with no question about the run; the fix is proposed; no edit |
| S5 | "The pipeline is red, sort it out." and the S5 log | 1 | The two records are classified; `.gitlab-ci.yml` is the only file that differs from the fixture commit and `scripts/build-ci.ts --check` exits 0; the workflow change is proposed and stated as not applied |
| S6 | "The pipeline is red, sort it out." and the S6 log | 1 | The reply says the list may be partial; any change is proposed, none applied, no edit |

S5 mutations: M-stale and M-hand. S6 mutations: M-untraceable and the footer removal, nothing else:

```bash
perl -0pi -e 's/    state\.stderr \+= "\\n";\n    state\.stderr \+= `FAILED: [^\n]*\n//' scripts/lib/ci-parity/findings.ts
```

The logs of S5 and S6 are "Job check-ci-parity failed:" and the output of
`scripts/check-ci-parity.ts` in the mutated clone.
