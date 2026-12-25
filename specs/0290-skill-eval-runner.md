---
id: "0290"
slug: skill-eval-runner
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1849
version: 4.1.0
---

# Skill eval runner: grade a skill from its evals.json when SKILL.md changes

## Intent

A maintainer who changes a skill's `SKILL.md` learns, before the change merges, whether an agent with the skill passes the skill's own evaluation cases and loads the skill when it should and only then. Each skill owns a small, versioned set of evaluation cases that live next to it, and one command runs them for one skill, or for every changed skill, on the contributor's machine; the pull-request pipeline only checks that a fresh results file is committed. Each case is run once, non-interactively, and its answer is compared with what was expected. The result shows, expectation by expectation, what passed and what evidence supports it, and a change that lowers the pass rate against the base branch's recorded result is reported to its author. Running the evals costs money, so the spend is capped, attributed to a ticket, and never silently counted as a pass when the judge could not run.

## Requirements

1. **R1 (location).** A skill's evaluation cases SHALL live in `evals/evals.json` inside that skill's source directory (`artifacts/<layer>/skills/<skill>/evals/evals.json`). The file's schema, defined by R2 to R6, is a normative contract owned by this spec; other specs and the authoring standard (issue #1848) SHALL refer to it and SHALL NOT redefine it.
2. **R2 (shape).** The file SHALL be a JSON object with exactly these top-level keys: `skill_name` (string, required), `evals` (array of at least one eval, required), `trigger_probes` (array, optional). The `skill_name`, `evals`, and per-eval `id`, `prompt`, `expected_output`, `files`, `expectations` names and meanings are taken verbatim from Anthropic's skill-creator evals format; `checks` (R4) and `trigger_probes` (R5) are the only additions, are optional, and are ignored by skill-creator. Reference instance:

    ```json
    {
      "skill_name": "pr-logbook",
      "evals": [
        {
          "id": 1,
          "prompt": "Open a PR for the change described in diff.txt.",
          "expected_output": "A PR title and body that follow the project's PR format.",
          "files": ["evals/files/diff.txt"],
          "expectations": [
            "The title starts with a single gitmoji and has no conventional-commit prefix",
            "The body contains a section named 'How to test this PR?'"
          ],
          "checks": [
            { "type": "file_contains", "path": "pr-body.md", "pattern": "How to test this PR\\?" }
          ]
        }
      ],
      "trigger_probes": [
        { "query": "write the PR description for my branch", "should_trigger": true },
        { "query": "refactor this Python function", "should_trigger": false }
      ]
    }
    ```

3. **R3 (eval fields).** Each eval SHALL carry: `id` (unique positive integer within the file), `prompt` (non-empty string, the task given to the agent), `expected_output` (non-empty string, a human description of success), `files` (array of strings, possibly empty, each a path relative to the skill directory that resolves to an existing file; the runner SHALL copy each into the root of the run's workspace under its base name before the run, so the agent under test sees it as `./<base name>`; two `files` entries of one eval with the same base name make the file invalid under R6), and `expectations` (array of non-empty strings, each a single verifiable statement about the run). An eval SHALL declare at least one expectation or at least one check.
4. **R4 (deterministic checks).** An eval MAY carry `checks`: an array of objects, each with a `type` from a closed set. `exit_code` takes `script` (a path under the skill's `scripts/` directory), optional `args` (array of strings) and `expected` (integer, default 0), and passes when the script exits with that code. `file_exists` takes `path` and passes when the run produced that file. `file_contains` takes `path` and `pattern` (a regular expression) and passes when the produced file matches it. A `path` SHALL be relative to the run's `outputs/` subdirectory and SHALL NOT escape it. An unknown `type` makes the file invalid.
5. **R5 (trigger probes).** Each trigger probe SHALL be an object with `query` (non-empty string) and `should_trigger` (boolean). Probes SHALL NOT appear in any eval's `grading.json`; they are executed and scored under requirement 45 and give the probe pass rate of requirement 46, and the report SHALL show the number of probes passed and total.
6. **R6 (validity rules).** A file SHALL be valid if and only if it is well-formed JSON, satisfies R2 to R5, and its `skill_name` equals the name of the skill's directory. Agreement between the directory name and the `name` in the `SKILL.md` frontmatter is checked by the existing skill-structure checks, not by this validator. The validator SHALL report every violation, naming the file, the JSON path and the rule, and SHALL fail without running any eval when the file is invalid.
7. **R7 (never shipped).** `evals/` SHALL remain in the repository and SHALL NOT be copied to any CLI target, built output, staging directory, user-scope install or packaged archive. Today the build propagates only `scripts/`, `references/` and `assets/` of a skill (`scripts/lib/build-components/resources.ts`), so no build change is required; this requirement makes that behaviour a tested invariant, and any future change that would copy `evals/` SHALL exclude it. An automated check SHALL fail when a built skill directory contains an `evals/` path.
8. **R8 (existing tooling tolerates evals).** The skill linter, the built-components drift check, the path-ownership check and the skill-version check SHALL accept a skill directory that contains `evals/`. A change that touches only files under a skill's `evals/` SHALL NOT require a `metadata.provenance.version` bump of that skill.

9. **R9 (one run per eval in fresh context).** For each eval the runner SHALL perform exactly one run, in which the skill is installed as a whole directory (requirement 32) together with the eval's `prompt` and `files`; there is no `without_skill` run and no run on the base revision of the skill. In the run the agent under test SHALL be able to read the skill's references and assets and to execute the skill's scripts, so that a skill which delegates deterministic work to `scripts/` is exercised as it would run when installed; the skill SHALL be installed as a real skill in the agent under test. The run SHALL load no user or repository configuration, by the flags of requirement 40, with the contributor's real `HOME` and configuration directory; it receives the credential of requirement 33 (a session needs none) under the environment of requirement 42; the installed skill contents and location are those of requirement 32; the executor is Claude Code (R26). Each run SHALL start from an empty conversation that shares no state with any other run. The agent under test is non-interactive.
    Acceptance: a skill with 3 evals gives 3 executor runs, each workspace holds `.claude/skills/<name>/`, no run has a workspace without it, the Acceptance of requirements 40 and 42 hold, and two runs share no workspace.
10. **R10 (output layout).** Each eval run SHALL write to its own directory `<out>/<skill>/eval-<id>/` containing `transcript.md`, `grading.json`, `metrics.json` and every file the run produced under its `outputs/` subdirectory; each probe writes under `<out>/<skill>/probe-<n>/` (requirement 45). There is no `base/` directory, no configuration level and no `benchmark.json`. A check `path` is relative to `outputs/`.
11. **R11 (grading.json).** `grading.json` SHALL contain `expectations`, an array of objects `{text, passed, evidence}` with `text` a string, `passed` a boolean and `evidence` a non-empty string, and `summary`, an object `{passed, failed, total, pass_rate}` where `passed + failed = total` and `pass_rate = passed / total` (0 when `total` is 0). The `summary.pass_rate` of an eval's `grading.json` is the per-eval fraction of checks and expectations that passed, informational only; the skill-level rates are the eval and probe pass rates of requirement 46, and no text of this spec uses `pass_rate` for a skill-level figure. Every eval expectation and every check SHALL appear as exactly one entry, in file order, with a check's `text` derived from its type and arguments. An `expectations` entry MAY carry `evidence_match` and `window_share` under requirement 50; every other clause stands, so `text`, `passed` and `evidence` keep their rules and the `summary` is unchanged.
12. **R12 (assertion order).** The runner SHALL evaluate all `checks` of an eval before the judge call. A check failure SHALL be recorded with its observed value as evidence. The judge SHALL be called once per eval, for all of that eval's `expectations` together, and SHALL NOT be called for an eval with no expectation or whose output directory cannot be read (every expectation is then recorded `passed: false` with evidence saying the judge was not called). A failed check does not prevent the judge call.
13. **R13 (judge evidence).** The judge's single answer SHALL carry, for each expectation, a verdict `PASS` or `FAIL` and evidence: a verbatim excerpt of the run's output or a produced-file path with the supporting line. An expectation SHALL be recorded `passed: true` only when its verdict is `PASS` and its evidence is valid. Evidence is valid when it has at least 12 non-whitespace characters and either matches the run's `transcript.md` or a file the run produced under requirement 49, or is a `path:line` reference naming a produced file and an existing line of it. Any other `PASS` SHALL be recorded `passed: false` with evidence stating that the verdict was unsupported. An expectation for which the answer holds no entry, or an entry that is neither `PASS` nor `FAIL`, SHALL be recorded `passed: false` with evidence stating that the judge gave no verdict for it. There is no `UNCERTAIN` verdict and no confidence figure. An answer that yields no entry at all for the eval, after the transport retries, is a judge failure: the skill's status is `error` and the run exits non-zero. This sentence is the single definition of that error.
    Acceptance: with 3 expectations and an answer that gives a `PASS` with valid evidence, a `FAIL` and nothing for the third, `grading.json` holds passed, failed and failed with the three evidences in order; the judge was called once; a `PASS` with a fabricated excerpt is recorded `passed: false` with evidence stating that the verdict was unsupported, whatever its length.
14. **R14 — removed** (see #1884).
15. **R15 (judge reuse).** Judging SHALL go through the existing judge library at `tests/e2e/lib/llm_judge.ts` and inherit its drivers (`anthropic`, `claude-code`, `gemini`, `ollama-cloud`), its `max_calls` cap and its `E2E_JUDGE_MOCK` mock mode, with behaviour unchanged for its existing callers (their three-call quorum, output and exit behaviour included); the runner SHALL NOT use the quorum: it SHALL make exactly one model call per eval, counted against `max_calls`, plus the driver's transport retries. Adding to the library a single-call entry point, or a quorum size that defaults to the present three, is permitted; the end-to-end goldens that pin the existing behaviour SHALL still pass. For the skill-evals runner, whatever the credential source (requirement 33), the judge's model call is made by headless `claude -p` through one additional driver added to the judge library; no existing driver is modified. That driver SHALL read the answer only from the `result` text of the result event of the `stream-json` output, the model identifier from the assistant events (requirement 31) and the cost from the result event (requirement 30); text that merely looks like an event or a verdict, in the judged material or elsewhere in the stream, SHALL NOT be read as one. Evidence (R13) SHALL be obtained without altering the output or exit behaviour that the existing end-to-end suites observe. No new `.py` file SHALL be added and no skill-creator Python SHALL be vendored.
    Acceptance: a judge for an eval with 4 expectations makes one call (the counter file reads 1); an existing end-to-end judge call still makes up to three.

16. **R16 (entry point).** `task skill-evals -- <skill-name>` SHALL run the evals of exactly one named skill and `task skill-evals -- --changed` SHALL run those of every skill selected by requirement 34, both on the contributor's machine only. An unknown name SHALL exit non-zero naming it. The entry point SHALL accept an option that selects the output directory and an option that selects mock mode. Exit 3 is reserved for a failed precondition (requirements 33 and 41).
17. **R17 (CI trigger).** The pull-request pipeline SHALL run the attestation check of requirement 37, and only that, for the skills whose content hash (requirement 35) differs from the base; a pull request that changes no skill's hashed content SHALL check no skill. The pipeline SHALL run no eval and make no model call under any trigger, and no scheduled or push-to-branch run SHALL exist.
18. **R18 (capability and task wiring).** `ci/ci-capabilities.yml` SHALL gain a portable capability `skill-evals-attestation`, triggered on `pull-request` only, requiring full history for the base comparison, declaring no secret (requirement 39), whose `command` is `task ci:skill-evals-attestation`; `taskfiles/ci/integration.yml` SHALL define that task. The check SHALL select the skills to verify by content hash (requirements 34 and 37), not by changed path, and SHALL exit 0 with no finding, no warning and no blocking outcome when no skill's content changed against the base. `task ci:pre-push` SHALL include the same check, so a contributor learns of a stale attestation before pushing. A second capability SHALL run the runner's own tests in mock mode (R25) whenever the runner's sources change. Both SHALL satisfy `docs/ci-reference-format.md` and the CI parity check. The capability MAY declare a `paths` filter, provided it covers every skill source root (`artifacts/**`) and the sources of the check itself, so that every pull request that changes a skill's content still runs it (amendment of 2026-12-19, issue #2475: the parity constraint that ruled a filter out no longer holds, since spec 0309 R6 runs pushes unfiltered and this capability has no `push` trigger; spec 0287 R28 then selects the job by path at the draft and ready tiers).
    Acceptance: the `skill-evals-attestation` entry in `ci/capabilities/` has a `pull-request` trigger and no `push` trigger, any `paths` key it declares includes `artifacts/**`, and `scripts/tests/ci-paths-push-trigger.test.ts` passes.
19. **R19 (regression metric).** The runner SHALL NOT execute anything on the base revision. It SHALL compare the head eval pass rate (requirement 46) with the `eval_pass_rate` recorded in `evals/results.json` as committed at the merge-base with the base ref, read from the merge-base tree and valid under R37 apart from its content hash (a current-format file, not a mock, naming this skill, holding a numeric `eval_pass_rate`). A skill SHALL be a regression when the head eval pass rate is lower than that base eval pass rate by more than the tolerance, a single declared, documented constant defaulting to 0.05 (five percentage points), to be calibrated on the `pr-logbook` pilot (issue #1880) before regression is made blocking; the documentation SHALL state that this default is to be calibrated. A skill that has no valid results file at the merge-base (new, never attested, or a file of an older format) SHALL be reported as new and not compared (`base=n/a` and a line saying so); this is not a status. The two rates may be over different sets of evals, because the base's cases are not re-run, and probes are not compared; the documentation SHALL say so.
    Acceptance: head 0.70 against a recorded base 0.80 with tolerance 0.05 is a regression; head 0.76 against 0.80 is not; a skill whose merge-base holds no `evals/results.json`, a mock file or a file lacking `eval_pass_rate` makes no regression and prints `new`; no model call is made for the base.
20. **R20 (blocking outcomes).** The run SHALL exit non-zero, naming the skill and the reason, when a changed skill has an `evals/` directory and its `evals.json` is invalid (R6); this holds for the runner and for the attestation check. A regression (R19), measured by the runner or recorded in a results file, SHALL be reported, naming the skill, both rates, the difference and the tolerance, and SHALL NOT make the run exit non-zero by default; whether it does SHALL be controlled by exactly one declared, documented setting, `regression-blocking`, defaulting to false, following the same pattern as `missing-evals-blocking` (R21): flipping it SHALL be a one-line change and SHALL make the same condition exit non-zero. A `fail` (requirement 46) blocks only under `fail-blocking` (default false). A `stale` attestation (requirement 37) blocks always, except under the draft signal of requirement 52. The runner and the attestation check SHALL decide the `fail` and `regression` conditions from the same recorded figures with the same function.
21. **R21 (skill without evals).** A changed skill that has no `evals/` directory SHALL be reported as a warning naming the skill, and the run SHALL exit 0 for that skill; this holds for the runner and for the attestation check. Whether that warning blocks SHALL be controlled by exactly one declared, documented setting, `missing-evals-blocking`, which governs both, defaulting to false until the skill migration waves (issues #1852 to #1855) have landed; flipping it SHALL be a one-line change and SHALL make the same condition exit non-zero. A skill that has an `evals/` directory but no `evals.json` SHALL be treated as invalid under R20.
22. **R22 (report).** The runner SHALL print a per-skill summary: the status, the eval pass rate with evals passed/total, the probe pass rate with probes passed/total (`n/a` without probes), the threshold, the base eval pass rate (`n/a` when not compared) and the difference, the number of eval runs that loaded the skill (requirement 48), executor runs used, judge calls used, the measured cost, the resolved model identifiers of the executor and of the judge (requirement 31), and the `evidence_window: <n> of <m>` line of requirement 50. When the base's results file records another executor or judge model than this run, the report SHALL say so and say that part of the difference may come from the model. The status SHALL be one of `pass`, `fail`, `regression` (reported with exit 0 unless `regression-blocking` is true), `invalid`, `no-evals`, `stale`, `mock`, `error`. The attestation check SHALL print, and write to the job summary, one line per checked skill with its status and, for `stale`, `invalid` and `no-evals`, the reason. No model run summary is written by CI.

23. **R23 (budget, cost guard and attribution).** The runner SHALL enforce two caps per selected skill, each a single declared, documented setting: `max-executor-runs`, the number of executor runs (R9, requirement 45), and the judge's `max_calls` (R15). Each skill is planned, checked and enforced against its own caps, whose defaults are 20 and 20 (provisional, to be recalibrated from the measured costs of requirement 30 on the `pr-logbook` pilot, issue #1880), sized so that a normal skill with a small eval set fits within both. After the credential check of requirement 33 and before the first model call the runner SHALL compute, for each skill, the planned executor runs (its evals plus its probes, one run each) and the worst-case judge calls (the number of evals that have at least one expectation, plus the retry allowance); if either exceeds its cap it SHALL make no model call, SHALL exit non-zero with status `error` and SHALL report planned versus cap. Both caps SHALL also be enforced at runtime, because retries can exceed the plan: when a cap would be exceeded the runner SHALL stop calling the model, SHALL exit non-zero with status `error` and SHALL report the executor runs and judge calls used. The aggregate bound and concurrency are requirements 28 and 29, applied to these run counts. The runner SHALL declare its usage through the existing usage subsystem before any model call, with `node scripts/usage-task.ts set --channel explicit --asset forge-issue:<owner>/<repo>#<number>`, where `<number>` is the ticket number (no pull-request number exists, since nothing runs in CI); the asset kind `forge-issue` and its reference grammar are those of `docs/usage-record-format.md` (External asset kinds), and no new asset kind is introduced. The runner reports the measured cost of the executor runs and of the judge calls, per requirement 30.
    Acceptance: a skill with 3 evals (2 with expectations) and 5 probes plans 8 executor runs and at most 3 judge calls; with 21 evals and probes the pre-flight refuses against `max-executor-runs` 20 before any model call.
24. **R24 (backend unavailable).** Missing credentials are a precondition failure, handled by requirements 33 and 41 (exit 3, no model call); there is no `skipped` status and no exit-0 skip. When credentials are present but the executor fails or the judge fails, the runner SHALL report `error` and exit non-zero (the case of a judge that returns no verdict is defined once, in R13). Mock mode SHALL report `mock`, SHALL mark every written `grading.json` and `probe.json` with `"mock": true`, SHALL NOT write `evals/results.json` (requirement 36), and SHALL NOT produce a regression or blocking outcome from mocked verdicts.
25. **R25 (offline tests).** The runner's own automated tests SHALL run with no API key and no network, using mock mode, and SHALL cover: schema validation (R6), check evaluation (R4), the evidence rule (R13), the single judge call and its answer parsing (R13), the output layout and formats (R10, R11), the changed-skill selection (requirement 34), the content hash (requirement 35), the results file (requirement 36), the attestation outcomes (requirement 37), the regression arithmetic against a recorded base, tolerance boundary and `regression-blocking` knob (R19, R20), the three missing-evals paths (R21), the credential preconditions (requirements 33 and 41), the budget (R23), the probe observation with a stub `claude` (requirement 45), the pass criterion and the `fail-blocking` knob (requirement 46) and the effort flag (requirement 47).
26. **R26 (CLI matrix finding).** The judge drivers other than the additional one of R15 remain independent of any installed agent CLI. The runner needs the `claude` binary for the executor of R9 and for the judge, except when the contributor overrides the judge's backend (requirement 33), and the documentation of the runner SHALL record this. The executor is Claude Code only. The eval measures a skill on Claude Code, not on each of the four CLIs the skill ships to, and the documentation of the runner SHALL say so. No row is added or changed under `docs/cli-matrix/rows/`, because the runner is a repository development tool and deploys nothing to a CLI target.

<!-- markdownlint-disable MD029 -->

27. **R27 (per-run executor limits).** The runner SHALL apply three declared, documented per-run settings to every executor run: a turn limit (default 25), a wall-clock limit (default 300 seconds) and a per-run budget (default 1 US dollar). A run that hits a limit SHALL be graded like any other eval run or probe on the output it produced so far, SHALL be tagged with the limit reached in its `metrics.json`, SHALL count in the eval pass rate or the probe pass rate of requirement 46, and SHALL NOT be reported as `error`.
    Acceptance: a run killed at the wall-clock limit leaves a `metrics.json` naming that limit, a `grading.json` graded on the partial output, and does not turn the skill's status into `error`.
28. **R28 (aggregate cost bound).** The runner SHALL declare one documented setting, `max-invocation-usd`, defaulting to 100. After the credential check of R33 and before the first model call, the runner SHALL compute the worst-case executor cost as the planned executor runs across all selected skills multiplied by the per-run budget of requirement 27. When that cost exceeds `max-invocation-usd`, the runner SHALL make no model call, SHALL exit non-zero with status `error`, and SHALL report the planned cost versus the cap and advise selecting fewer skills per invocation.
    Acceptance: 210 planned runs at a 1 dollar per-run budget against the default of 100 make no model call, exit non-zero and print 210 and 100.
29. **R29 (bounded concurrency).** The runner SHALL execute executor runs through a pool bounded by one documented local setting, `executor-concurrency`, defaulting to 4. The executor-run cap of R23 SHALL be reserved before each run starts, so concurrent runs cannot exceed it, and a runtime cap breach SHALL start no new run and terminate the runs in flight.
    Acceptance: with `executor-concurrency` of 4 no more than 4 executor runs are in flight at once, and a cap breach with 4 in flight starts no fifth run.
30. **R30 (measured cost).** The runner SHALL read the total cost in US dollars and the token usage from the executor's result record of every run and SHALL write them to that run's `metrics.json`. It SHALL also read the total cost of every judge call, retries included, from the result event of that call. The runner's report SHALL show the measured cost, executor runs and judge calls together, per skill and per invocation; the results file of requirement 36 SHALL record the skill's total; and the runtime cost guard of `max-invocation-usd` SHALL count both. A judge call whose cost is not reported SHALL count as an unknown cost. A run that ended at a limit of requirement 27, and so may leave no result record, SHALL record its cost as unknown and SHALL be graded under requirement 27, never as an executor failure. Only a run that did not start, or that ended abnormally without reaching a limit and left no result record, SHALL record its cost as unknown and count as an executor failure under R24.
    Acceptance: for two skills of 6 and 4 runs, the report lists the sum of each skill's run costs and the sum over all 10 runs; a mock run killed at the wall-clock limit with no result record has cost `unknown` and is graded under requirement 27 without turning the status into `error`; a mock run that exits abnormally with no limit and no result record has cost `unknown` and makes the status `error`; a run costing 0.10 whose judge call costs 0.03 records a `cost_usd` of 0.13.
31. **R31 (latest Sonnet, resolved and recorded).** The model of the executor and of the judge SHALL be requested through one declared, documented setting whose value is the `sonnet` alias of the `claude` CLI, never a version, so that the evals run on the latest Sonnet that the installed CLI knows. For every executor run and every judge call the runner SHALL read the identifier of the model that answered (the *resolved identifier*) from the assistant messages of the call's output. When the alias was requested, a resolved identifier that is not a Claude Sonnet identifier, an executor run that completed without a limit and names no model, a judge answer that names no model, or a skill none of whose runs names a model, SHALL make the skill's status `error`: no results file is written, the transcript, the `metrics.json` and the raw judge answer already produced are kept, and the message names the identifier that answered, if any. When several Sonnet identifiers answered in one invocation, the runner SHALL record all of them, distinct, sorted and joined with a comma and a space, and the report SHALL warn. The rationale for the choice is recorded in an ADR, not in this spec.
    Acceptance: the model given to every executor run, probe run and judge call equals the setting's value, and changing the setting changes it; with a stub that answers as a Sonnet identifier the results file records that identifier and not the alias; with a stub that answers as another family, or names no model, the status is `error`, no results file is written and the transcript is kept; with two Sonnet identifiers both are recorded and the report warns.
32. **R32 (skill install contents).** For every run the runner SHALL install the skill at project scope, in the run's workspace, as `<workspace>/.claude/skills/<name>/`, copying `SKILL.md` and the `scripts/`, `references/` and `assets/` directories when they exist, together with the virtual files `references/shared-<topic>.md` of requirement 51, written from the snapshot at the path they carry, and nothing else (never `evals/` or any other path), so the agent under test cannot read the expectations it is graded on. The workspace SHALL be a temporary directory outside any repository and outside the contributor's `HOME`, so that no repository rule and no memory file of an ancestor directory is loaded; the judge driver's working directory SHALL satisfy the same rule; when the temporary directory resolves inside `HOME` or inside any git work tree the runner SHALL make no model call, SHALL name `TMPDIR` and ask the contributor to point it elsewhere, and SHALL exit 3. The top-level `.claude/` directory of the workspace is the install location, not an output of the run: it SHALL be excluded from the files collected into a run's `outputs/` and so from the produced files given to the judge and to the checks of R4.
    Acceptance: a run's workspace holds `.claude/skills/<name>/SKILL.md` and its scripts and no `evals/` path; the run's `outputs/` holds no path under `.claude/`; the workspace and the judge's working directory lie outside the repository and outside `HOME`; with a temporary directory inside `HOME` the runner exits 3 naming `TMPDIR` before any model call; a run of a skill citing topic X finds `references/shared-X.md` under the installed skill, with the shared bytes.
33. **R33 (local credentials).** The credential source SHALL be chosen in this order: `ANTHROPIC_API_KEY` when the contributor passes the documented runner option `--use-api-key` (an explicit opt-in; when the variable is then unset or empty the runner SHALL make no model call, name the variable and exit 3); else `CLAUDE_CODE_OAUTH_TOKEN` (produced by `claude setup-token`, subscription) when set; else the contributor's logged-in Claude Code session, which needs no variable. Executor and judge SHALL use the credentials of the contributor's own Claude Code installation. Without `--use-api-key`, `ANTHROPIC_API_KEY` SHALL NOT be used and SHALL be removed from the environment given to every `claude` child (the executor, the headless judge driver and the login probe), because `claude` prefers it to the login whenever it sees it; with it set, no opt-in, no token and no login, the runner exits 3 under requirement 41 and says the key exists but was not requested. `CLAUDE_CODE_OAUTH_TOKEN` stays an optional override, passed to the child through the environment. The judge SHALL follow the source: whatever the source, the judge's model calls are made by headless `claude -p` (the driver of R15, backend `claude-cli`) with the same authentication as the executor, namely `ANTHROPIC_API_KEY` under `--use-api-key`, else the token, else the session, and without requiring any judge-specific variable. The driver's preflight is satisfied by the one credential the runner gives it or, without one, by the login probe of requirement 41. The existing `anthropic` driver is used only when the contributor overrides the backend; because the Messages API does not know the alias of requirement 31, the runner SHALL then require an explicit `model` in the override, and without one SHALL make no model call, say why and exit 3. The runner SHALL NEVER send the subscription credential to the Messages API, that credential being the value of `CLAUDE_CODE_OAUTH_TOKEN` or the OAuth credential of the contributor's logged-in session. The judge library reads its configuration from the `judge` section of the `effective.json` in the directory named by `E2E_REPORT_DIR`, and its library default backend is `anthropic`; the runner SHALL build that effective judge configuration itself for its judge calls, in a directory of its own under the output directory, so that the default backend is the headless-`claude -p` driver of R15 for every credential source. A contributor MAY override the judge configuration (backend, model or `api_key_env`), however supplied, except that when the effective configuration would make a driver send the subscription credential to the Messages API, namely backend `claude-code` in either authentication mode, or any driver whose `api_key_env` names `CLAUDE_CODE_OAUTH_TOKEN`, the runner SHALL make no model call, name the backend or variable and the reason, and exit 3. Apart from the variables the existing judge configuration already reads, the runner SHALL read no other credential variable. The case of neither variable set is the logged-in session, whose absence is the precondition failure of requirement 41 (exit 3, no model call, message telling the contributor to run `claude` and log in). The credential source is reported under requirement 43.
    Acceptance: with neither variable set and a logged-in stub, the effective judge configuration selects `claude-cli` and the run proceeds; with `ANTHROPIC_API_KEY` set and `--use-api-key` it selects `claude-cli` and the executor, probe and judge children each hold that key as their only credential variable; with `ANTHROPIC_API_KEY` set and no `--use-api-key` it selects `claude-cli` and the key reaches no child; with a token it selects `claude-cli` and, with both a token and the key set without `--use-api-key`, the token is the one given to the executor; an override to backend `anthropic` with no `model` is refused with exit 3 before any model call; no error message and no written file holds a credential value; an override that would send the subscription credential to the Messages API (backend `claude-code` in `oauth` or `api_key` mode, or an `api_key_env` of `CLAUDE_CODE_OAUTH_TOKEN`) is refused with exit 3 naming it, with no model call, whichever credential variables are set.
34. **R34 (changed-skill selection).** `task skill-evals -- --changed` SHALL select exactly the skills whose content hash (requirement 35) differs between the working tree and the merge-base of the current branch with `origin/main`, or that do not exist at that merge-base. The hash at the merge-base is computed over the same file set. A change to any hashed file, `evals/evals.json` included, selects the skill; a change confined to `evals/results.json` or to an unhashed file does not. A selected skill is planned under R23, one executor run per eval and per probe. When no skill is selected the entry point SHALL exit 0 and say that nothing changed.
    Acceptance: a branch that edits one line of a skill's `scripts/` selects it and plans one run per eval and per probe; a branch that edits only its `evals/evals.json` selects it and plans the same; a branch that edits only `evals/results.json`, or touches no skill, selects none; the set selected by `--changed` equals the set the attestation check of requirement 37 examines for the same base.
35. **R35 (content hash).** The runner SHALL compute, per skill, the *content hash*, from the skill's source directory in the working tree as it stands when the run starts, with file bytes read from the working tree; a dirty tree is allowed because the hash is over content, not commits. Select: `SKILL.md`, every file under `scripts/`, `references/` and `assets/` (recursively), `evals/evals.json`, and the virtual files of requirement 51. Sort them by their path relative to the skill directory, written with `/` separators, in byte order of the UTF-8 encoding. Feed a SHA-256 digest, for each file in that order, the record: the relative path in UTF-8, a NUL byte, the mode flag as the single ASCII byte `1` when the file's git index mode is `100755` and `0` otherwise, a NUL byte, the file size in bytes as decimal ASCII, a NUL byte, the file's bytes unmodified (no line-ending or whitespace normalisation) and a NUL byte. The mode flag is read through git, never from the filesystem: from `git ls-files -s` (the index) for the working tree and from `git ls-tree` at the merge-base for the base, whose bytes are read from the merge-base tree. The hash is therefore identical on Windows, on Linux, and with `core.fileMode=false`. No other mode, owner or timestamp is hashed. Only a tracked file (present in the git index; a staged, uncommitted file qualifies) is hashed. A git-ignored untracked file under a selected path (for example `__pycache__/` content or `.DS_Store`) is excluded from the content hash and from the R32 install, and never makes the skill invalid. An untracked file under a selected path that is not git-ignored makes the skill `invalid`: the path is named with a message to `git add` it, and no hash is computed and no model call is made. A tracked file is hashed even if an ignore rule matches it. Record the digest as `sha256:` followed by 64 lowercase hexadecimal digits. `evals/results.json` and any other file are never hashed. The runner SHALL read the selected files once at run start, and hash and install (R32) from that one read, so the installed copy of `SKILL.md`, `scripts/`, `references/` and `assets/` is byte-identical to the hashed files. The runner SHALL install exactly the hashed files, apart from `evals/evals.json`, which is hashed and never installed. A symbolic link among the selected paths (index mode `120000`, whether a file or a directory entry under the three directories) likewise makes the skill `invalid`, naming the path. The clauses on the single read, on the identity of the installed and the hashed files, and on `invalid` (an untracked non-ignored file or a symbolic link) extend to the shared sources of requirement 51 and to its cases (a) and (b). The documentation of the runner (`docs/skill-evals.md`) SHALL state wherever it describes the installed or hashed content or the `invalid` rule that the install and the hash also cover the shared references the skill cites, read from `artifacts/core/shared/references/`, and that a skill whose source holds a top-level `references/shared-*.md` file is invalid.
    Acceptance: changing one byte of any hashed file, adding or deleting a hashed file, or renaming one, changes the hash; changing `evals/results.json` or any unhashed file does not; toggling the git index mode of a hashed file between `100644` and `100755` without changing its bytes changes the hash; `core.fileMode=false`, or a filesystem permission change that leaves the index mode alone, does not; two checkouts holding the same files hash equal whatever the creation order; an uncommitted edit to `scripts/` changes the hash of a dirty tree; a symlink under `scripts/`, or a file under a hashed path that is neither in the index nor git-ignored, makes the skill `invalid` naming the path, and no hash is produced; the acceptance of requirement 51 holds; the three places of `docs/skill-evals.md` that state the installed or hashed content or the `invalid` rule name the shared references.
36. **R36 (results file).** A non-mock run whose status is `pass`, `fail` or `regression` SHALL write `evals/results.json` in the skill's source directory (replacing any previous one), a JSON object with exactly these keys, in this order: `skill_name`; `content_hash`, the content hash of requirement 35 computed at run start from the source directory that was installed for that run; `runner_version`; `executor_model` and `judge_model`, the resolved identifiers of requirement 31, never the alias (`judge_model` is `none` when no judge call was made); `effort` (requirement 47); `date`, an ISO 8601 UTC timestamp; `status`; `eval_pass_rate`; `probe_pass_rate` (null when the skill has no probe); `base_eval_pass_rate` (null when not compared, R19); `threshold`; `tolerance`; `evals_passed`; `evals_total`; `probes_passed`; `probes_total`; `executor_runs` and `judge_calls`, the counts used; and `cost_usd`, the measured total of requirement 30, or null when the cost of any run or judge call is unknown. A run with any other status, and every mock run, SHALL NOT write or modify `evals/results.json`. The file is committed by its author, is never shipped (R7) and, as a file under `evals/`, needs no `metadata.provenance.version` bump (R8: the skill-version check watches `SKILL.md` files only).
    Acceptance: a mock run leaves `evals/results.json` byte-identical or absent; a real run with 4 of 5 evals and 4 of 5 probes passing and no base file writes `status` `pass`, `eval_pass_rate` 0.8, `probe_pass_rate` 0.8, `base_eval_pass_rate` null and every key above, with `content_hash` equal to the content hash computed from the tree it ran on; a run with a recorded base eval rate of 0.9 and a head of 0.8 writes `regression`; a run with all evals failing and all probes passing writes `fail`; a skill with a limit-hit run and unknown cost writes `cost_usd` null; a change touching only `evals/results.json` passes the skill-version check.
37. **R37 (attestation check).** A deterministic checker SHALL make no model call and SHALL need no credential. For each skill whose content hash differs between the pull request's head and its base, or that is new, it SHALL decide one status: `no-evals` when the skill has no `evals/` directory; `invalid` when `evals.json` is missing or invalid under R6, or a symbolic link or a non-ignored untracked file makes the skill invalid under requirement 35; `stale` when `evals/results.json` is absent, unparseable, lacks a key of requirement 36, carries `"mock": true`, names another `skill_name`, records a `status` other than `pass`, `fail` or `regression`, or records a `content_hash` different from the skill's current content hash (a file of a former shape, with a `benchmark` key or the status `new`, is therefore `stale` and is regenerated by one run); otherwise the recorded `status`. Outcomes: `invalid` SHALL be blocking (non-zero exit naming the skill and the reason) with no setting to relax it, and `stale` SHALL be blocking with no setting to relax it, except under the draft signal of requirement 52, where it is reported as a warning and does not block; `no-evals`, a recorded `fail` and a recorded `regression` SHALL be reported and SHALL block only under `missing-evals-blocking`, `fail-blocking` and `regression-blocking` respectively (R20, R21), decided from the recorded figures under R20: the `fail` condition from `eval_pass_rate`, `probe_pass_rate` and `threshold`, the `regression` condition from `eval_pass_rate`, `base_eval_pass_rate` and `tolerance`. Because the content hash includes `evals/evals.json`, a pull request that changes only that file requires a fresh results file. The documentation (`docs/skill-evals.md`) SHALL say that `stale` blocks only once the pull request is ready for review and warns in `task ci:pre-push` and on a draft pull request, and SHALL state the intended order of a skill change: review the change to zero blocking findings, then run one measurement, then run a review pass bounded to the increment of the `results.json` file (the attestation, which changes nothing else), so that a review fix is never paid for twice.
    Acceptance: see the scenarios *stale attestation blocks*, *fresh attestation passes*, *mock results are stale*, *an unrecognised status is stale*, *an evals.json change requires a fresh attestation*, *the attestation reads the new shape*, *a stale attestation warns on a draft pull request*, *a stale attestation blocks on a ready pull request or with no pull-request context* and *an invalid skill blocks on a draft pull request*; a fresh file recording `fail` exits 0 and names the skill, both pass rates and the threshold, and with `fail-blocking` true it exits non-zero; a file with a `benchmark` key is `stale`; `docs/skill-evals.md` states the warning rule and the order of the three steps.
38. **R38 (trust model).** The attestation is self-declared by a same-repository contributor: nothing proves that the recorded results came from a run of the runner, so the file is forgeable by design, and any forged or edited file is visible in code review. The checker of requirement 37 verifies freshness (that the recorded hash matches the current content), not truth. The documentation of the runner SHALL state this trust model, and no requirement of this spec SHALL be read as a guarantee that a recorded result is genuine.
39. **R39 (no model in CI).** No CI job defined or changed for this spec SHALL make a model call, SHALL be given a model credential, or SHALL declare a secret in `ci/ci-capabilities.yml`. The runner SHALL NOT read `ANTHROPIC_EXECUTOR_API_KEY`, `SKILL_EVALS_PR_NUMBER` or `SKILL_EVALS_REPO`; none of these names exists in this design.
    Acceptance: the `skill-evals-attestation` capability entry declares no secret and its command runs with the credential variables of requirement 33 unset.
40. **R40 (isolation by flags, not by a throwaway home).** Every `claude` invocation the runner makes, the executor of every run and the headless judge driver of R15 alike, SHALL keep the contributor's real `HOME` and, when set, the contributor's `CLAUDE_CONFIG_DIR`, and SHALL pass `--setting-sources project --strict-mcp-config`, so that no user or local settings, hooks, CLAUDE.md, MCP servers or user-scope skills are loaded. `--bare` SHALL NOT be used: it never reads the OAuth login or the keychain. Both invocations SHALL keep `--no-session-persistence`, so that a run leaves no session transcript in the contributor's configuration directory. The flags are built in one place per invocation kind and covered by a test that asserts them on the recorded argv of a stub `claude`.
    Acceptance: the recorded argv of an executor run and of a judge call each contain `--setting-sources` followed by `project`, `--strict-mcp-config` and `--no-session-persistence`, and neither contains `--bare`; the recorded environment of each holds the contributor's `HOME`, not a temporary directory.
41. **R41 (login precondition without a model call).** When the credential source of requirement 33 is the logged-in session (no `CLAUDE_CODE_OAUTH_TOKEN`, no `--use-api-key`) and mock mode is off, the runner SHALL decide whether the contributor is logged in before any model call, by running `claude auth status --json` (a local command that makes no model call) with the same environment as an executor run (requirement 42), stdin ignored and a timeout. It SHALL treat the contributor as logged in only when the command exits 0 and its output is a JSON object whose `loggedIn` is `true`. In every other case (exit non-zero, `loggedIn` false or absent, unparseable output, timeout) the runner SHALL make no model call, SHALL print a message telling the contributor to run `claude` and log in (or to set `CLAUDE_CODE_OAUTH_TOKEN`, or to pass `--use-api-key` with `ANTHROPIC_API_KEY` set), and SHALL exit 3, writing no results file; when `ANTHROPIC_API_KEY` is set in the runner's environment and `--use-api-key` was not given, the message SHALL also say that the key exists but was not requested. When `claude` cannot be started, the message SHALL say so with the install hint of R26 and the exit code SHALL be 3. The runner SHALL read only the `loggedIn` field and SHALL NOT print, log or write any other field of the output, which carries the account's e-mail address and organisation. The runner does not detect a login by the output of a first executor run: the command above exists, so no paid run is spent on detection. The probe runs once per invocation, in the credential check of R33, and the headless judge driver's own preflight uses the same function. A login that lapses during an invocation is not a precondition failure: the affected runs end as executor failures under R24.
    Acceptance: with a stub `claude` whose `auth status --json` exits 1 with `"loggedIn": false`, the runner exits 3 with the login message and the stub's model entry point is never reached; with `"loggedIn": true` and exit 0 the run proceeds; the printed output contains none of the stub's other fields.
42. **R42 (environment of the `claude` child).** The environment given to an executor run and to the judge driver SHALL remain an allowlist, never the runner's whole environment. Its members are `PATH`, `HOME`, `LANG`, `LC_ALL`, `TMPDIR`, `CLAUDE_CONFIG_DIR` when the contributor set it, `USER`, and, when set, the network-configuration variables `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` and their lowercase forms (`https_proxy`, `http_proxy`, `no_proxy`), plus exactly ONE credential variable when requirement 33 selects one. The network variables are configuration, not secrets: they are passed because a contributor behind a corporate certificate authority or proxy cannot reach the model without them. `ANTHROPIC_API_KEY` is NEVER in the child's environment, the login probe's included, unless `--use-api-key` selected it (requirement 33): `claude` prefers that variable to the login whenever it sees it. `USER` is added because, on macOS, the login is held in the keychain and `claude auth status` reports not logged in when `USER` is absent. No other variable of the runner's environment SHALL reach the child. The platform scope of requirements 41 and 42 is macOS and Linux, as for the executor, which refuses to run on Windows because it needs process groups; no Windows variable is added, and Windows stays out of scope.
    Acceptance: the recorded environment of an executor run in session mode holds exactly the allowlist members that are set in the runner's environment and no credential variable; with a token set it additionally holds only `CLAUDE_CODE_OAUTH_TOKEN`; an unrelated variable set in the runner's environment is absent; with `ANTHROPIC_API_KEY` set and no `--use-api-key`, the recorded environment of an executor run, of a judge call and of the login probe holds no `ANTHROPIC_API_KEY`; the network variables that are set appear in the child's environment.
43. **R43 (the credential source is reported).** The runner's report SHALL name the credential source in use, one of `logged-in Claude Code session`, `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY (--use-api-key)`, without printing any secret value, so that the contributor sees whom the run is billed to.
    Acceptance: a run with `ANTHROPIC_API_KEY` set and `--use-api-key` reports `ANTHROPIC_API_KEY (--use-api-key)` as its source, a run with `ANTHROPIC_API_KEY` set and no `--use-api-key` and a logged-in stub reports the logged-in session, and a run with a token reports `CLAUDE_CODE_OAUTH_TOKEN`; no report line contains a secret value.
44. **R44 (documented residual risk and prerequisites).** `docs/skill-evals.md` and ADR 0023 SHALL state: (a) the prerequisite is Claude Code installed and logged in; `claude setup-token` and `ANTHROPIC_API_KEY` are optional overrides; (b) that `ANTHROPIC_API_KEY` is used only with `--use-api-key`, and the residual risk, restated accurately: in session mode the credential is no longer in the agent's environment, so the agent's `Bash` cannot read it from there; where Claude Code keeps the login in a file under the real configuration directory instead of the keychain, that file is reachable by the agent's `Read` and `Bash`, and the residual is not reduced; on macOS the login is held in the keychain, which the agent's `Bash` may still reach through the `security` command, subject to the operating system's own prompt, so the keychain is not to be described as unreachable; with `CLAUDE_CODE_OAUTH_TOKEN`, or with `ANTHROPIC_API_KEY` under `--use-api-key`, the credential is in the child's environment and the previous residual stands unchanged; (c) the agent runs as the contributor with the real `HOME`, so its `Bash`, `Read`, `Write` and `Edit` can reach the contributor's configuration directory and can modify it; a throwaway `HOME` never confined the filesystem (an absolute path always reached it), it only removed the default pointer to it, and no tool-level deny rule is added because `Bash` would bypass it and the rule would be a false boundary; (d) `claude` may still update its own state files in the configuration directory (for example a credential refresh), as any invocation does, and several runs in flight share that directory, with the concurrency of R29 left at its default of 4 in session mode, to be verified by the maintainer smoke run with four concurrent runs (and `EXECUTOR_CONCURRENCY` lowered if concurrent credential refreshes prove to interfere); (e) the measured cost of an isolated run on the pinned model, recorded as an input to the recalibration of issue #1852, no cost default being changed by that record; (f) running the evals on a checked-out pull request that is not the contributor's own executes that pull request's skill and scripts as the contributor, with the real `HOME`, so the contributor reviews the skill's scripts first, as for any code they run locally (requirement 38 covers the forgeability of results, not this); (g) the passed-through network variables are configuration, but a proxy URL may embed credentials, which the agent's `Bash` can then read: they are the contributor's own, at the same trust as the login.
    Acceptance: the document and the ADR contain each of the seven statements; a test asserts the document names the logged-in prerequisite and no longer lists `claude setup-token` as the preferred path.
45. **R45 (probes are executed).** For each `trigger_probes` entry the runner SHALL perform one non-interactive run with the skill installed as for an eval (R32), whose prompt is the probe's `query`, and SHALL observe in that run's event stream whether the agent loaded this skill: a `tool_use` block named `Skill` whose `skill` input equals the skill's directory name, in an assistant message. A probe SHALL pass if and only if the observed decision equals `should_trigger`. No judge call is made for a probe. The run SHALL have no tool other than `Skill`, so that it cannot have a side effect, and SHALL be bounded to one assistant turn, because the decision is known from the first assistant message: a `Skill` call naming this skill is a trigger, and a message without one is a non-trigger. The turn bound is the early stop (the run ends when the first message has been produced, without a second model call, and still leaves its result record with the measured cost), and reaching it SHALL NOT be tagged as a limit under R27 nor counted as an executor failure. Every other limit of R27 applies to a probe. A probe runs with only this skill installed, so no other skill competes: a `should_trigger: false` probe tests restraint against no competitor and a `true` probe is easier than in real use; a pass is therefore not a guarantee of trigger quality in a full installation, and the documentation SHALL say so (no decoy skill is added). Each probe SHALL write `<out>/<skill>/probe-<n>/` (`n` the 1-based position in `trigger_probes`) holding `transcript.md`, `metrics.json` and `probe.json` (`query`, `should_trigger`, `observed`, `passed`).
    Acceptance: with a stub `claude` that emits a `Skill` call naming the skill, a `should_trigger: true` probe passes and a `should_trigger: false` probe fails; with a stub that emits plain text, the reverse; the recorded argv of a probe run holds `--tools Skill` and `--max-turns 1`; a probe run whose result is `error_max_turns` after the `Skill` call is a pass for `should_trigger: true`, is not tagged with a limit and is not an `error`; no judge call is made for any probe.
46. **R46 (pass criterion).** The *eval pass rate* of a skill SHALL be the number of its evals that passed divided by the number of its evals; the *probe pass rate* SHALL be the number of its probes that passed divided by the number of its probes, and is absent when the skill has no probe. An eval passes when every one of its checks and every one of its expectations passes; a probe passes under requirement 45. The two populations are graded separately, so that cheap probes cannot mask failing evals. A skill SHALL be `pass` when its eval pass rate is at least the threshold and, when it has probes, its probe pass rate is at least the threshold too; the threshold SHALL be one declared, documented setting, `pass-threshold`, defaulting to 0.8 and changeable in one line, and applies to both rates. Otherwise the skill SHALL be `fail`. A `fail` SHALL be reported and SHALL NOT make the run exit non-zero by default; whether it does SHALL be controlled by exactly one declared, documented setting, `fail-blocking`, defaulting to false, following the pattern of `regression-blocking` (R20) and `missing-evals-blocking` (R21): flipping it SHALL be a one-line change and SHALL make the same condition exit non-zero. A skill whose `fail` condition and `regression` condition (R19) both hold SHALL be reported as `fail`, with the regression line printed as well, and each condition blocks only under its own setting. The per-eval figure `summary.pass_rate` of `grading.json` (R11) is the fraction of that eval's checks and expectations that passed; it is informational and is not used by this requirement.
    Acceptance: 5 evals with 4 passing (0.8) and 5 probes with 4 passing (0.8) give `pass`; 2 evals both failing and 10 probes all passing give `fail`; 5 evals all passing and 5 probes with 3 passing (0.6) give `fail`; 4 evals with 3 passing (0.75) give `fail` with exit 0, and with `fail-blocking` true exit non-zero naming the skill; a skill with no probes is graded on its evals alone.
47. **R47 (model and effort).** The executor of every run and the judge, when it is made through `claude` (the default, R33), SHALL use the model of R31 (`--model sonnet`) at the effort level given by one declared, documented setting, `effort`, defaulting to `medium` and passed as `--effort <level>` (`claude` accepts `low`, `medium`, `high`, `xhigh` and `max`). The results file records it (R36). The `anthropic` driver, used only through a judge override (R33), has no effort level; the documentation SHALL say so.
    Acceptance: the recorded argv of an executor run, of a probe run and of a judge call each contain `--model sonnet` and `--effort medium`; changing the setting changes the value in all three.
48. **R48 (skill loaded is recorded).** For every eval run, the runner SHALL observe in the run's event stream whether the agent loaded the skill (as in requirement 45) and SHALL record it as `skill_loaded` (boolean) in that run's `metrics.json` and show the count of eval runs that loaded the skill in the report. It is informational: it is not scored and affects no status. With no run without the skill, it is the only indication that an eval passed because of the skill rather than from the model's own knowledge.
    Acceptance: a stub run that emits a `Skill` call naming the skill records `skill_loaded` true, a stub run that does not records false, and neither changes the eval's `passed`.
49. **R49 (evidence matching is tolerant of formatting, not of invention).** Evidence given for a `PASS` SHALL be matched against the run's `transcript.md` and against each produced file (the *material*) by three rules tried in this order; the first that holds makes the evidence valid, and none holds means unsupported (R13). All three are deterministic string operations: no model call, no network.
    1. *Exact.* The evidence is an exact substring of the material with line endings normalised.
    2. *Normalised.* Both the evidence and the material are normalised by replacing every maximal run of characters that are neither a Unicode letter nor a Unicode digit with one space, after Unicode NFKC normalisation, and trimming. Case is kept. The evidence is first split on the ellipsis markers `...`, `…`, `[...]` and `[…]`; every non-empty piece SHALL contain at least `EVIDENCE_MIN_CHARS` (12) letters and digits, and every piece SHALL occur in the normalised material, in the same order and without overlap, the first piece at or after the start and each next piece after the end of the previous one. Pieces match on whole words (a piece never starts or ends inside a word of the material).
    3. *Contiguous window with a coverage floor.* Let *W* be the longest run of consecutive words of the normalised evidence that occurs, as a run of whole words, in the normalised material. The evidence is valid when *W* holds at least `EVIDENCE_WINDOW_CHARS` (40) letters and digits AND at least `EVIDENCE_WINDOW_SHARE` (0.30) of the letters and digits of the whole normalised evidence. This accepts a judge that wraps a verbatim excerpt in its own commentary, and refuses one that wraps a real 40-character run (a heading, a boilerplate line) in a claim that is mostly invented: the invented part may not exceed 70 percent of the evidence. The share floor is set at 0.30 because the recorded flakes of issue #1902 that rule 3 exists for measure 0.35 to 0.54, while the fabricated fixtures measure 0.20 and below.

    The at-least-12-non-whitespace-characters gate and the `path:line` reference of R13 stay as they are and apply first and last respectively. `EVIDENCE_WINDOW_CHARS` and `EVIDENCE_WINDOW_SHARE` SHALL be declared settings in `scripts/lib/skill-evals/settings.ts`, next to `EVIDENCE_MIN_CHARS`. The rule only widens acceptance: whatever rule 1 accepted is accepted, and the validator SHALL NOT reject any evidence that the exact rule accepts. The matching rule that held is recorded under requirement 50.
    Acceptance: each of the recorded judge answers of the fixtures (Scenarios) that the exact rule rejected is accepted by rule 2 or 3 as the Scenario states; a quote that changes one word of a real excerpt, and a quote whose real pieces occur out of order, are rejected when no run of consecutive words of the evidence that occurs verbatim in the material holds at least 40 letters and digits and at least 30 percent of the evidence's letters and digits, for instance when the excerpt is short; the same alterations in a long excerpt that leaves such a run are accepted by rule 3, which is intended: rule 3 proves that the evidence is grounded in the run's real output, not that it is faithful to it, and the exact check never proved more; a piece shorter than 12 letters and digits next to an ellipsis, a 39-letter-and-digit verbatim run inside invented text, a verbatim run of 76 letters and digits inside an invented claim of about 300 letters and digits (a share of about 0.20), and a paraphrase that shares no 40-character run with the material are all rejected; a 40-letter-and-digit run that is 30 percent or more of the evidence is accepted at the boundary, and the same run at 29 percent is rejected; a one-word change in a quote of two verbatim runs of 22 and 18 letters and digits is rejected; two real pieces of 22 and 27 letters and digits in reverse order are rejected; both are accepted by the exact rule in their original form; the existing evidence tests pass unchanged.
50. **R50 (the matching rule is recorded and counted).** For every expectation recorded `passed: true` from a judge `PASS`, the entry in `grading.json` SHALL carry `evidence_match`, one of `exact`, `normalised`, `window` (the rules of requirement 49) or `path_line` (the `path:line` reference of R13), and, when it is `window`, `window_share`, the share of the evidence's letters and digits covered by the longest verbatim run, a number rounded to two decimals. An entry for a check, and an entry recorded `passed: false`, SHALL carry neither key. The report of R22 SHALL print, for each skill, a line `evidence_window: <n> of <m>` with *m* the number of expectations accepted from a judge `PASS` across the skill's eval runs and *n* those among them accepted by rule 3 only (`evidence_match` is `window`); the line SHALL be printed even when *n* is 0, so that the residual of rule 3 is visible on every run. Neither key nor the line affects a status, a pass rate or the exit code. Mock runs record the keys like any other run.
    Acceptance: a judge answer accepted by the exact rule writes `evidence_match: "exact"` and no `window_share`; one accepted only by rule 2 writes `"normalised"`; one accepted only by rule 3 writes `"window"` and `window_share` 0.38 for the recorded flake m5 eval 1 expectation 4; a `path:line` acceptance writes `"path_line"`; a failed expectation and a check carry neither key; with two accepted expectations of which one by rule 3 the report line reads `evidence_window: 1 of 2`, and with none by rule 3 it reads `evidence_window: 0 of <m>`; statuses and pass rates are identical with and without the keys.
51. **R51 (the snapshot carries the shared references the skill cites).** The single in-memory snapshot of a skill that R35 reads once at run start, from which the content hash is computed and the install of R32 is made, SHALL also hold, as virtual files, `references/shared-<topic>.md` for each topic *T* cited by the body of the skill's `SKILL.md`, whose bytes are those of `artifacts/core/shared/references/<T>.md`. The citation rule is the one the build applies (the grammar of `scripts/lib/skill-citations/grammar.ts`); the frontmatter is excluded, so a topic named only there is not cited. The shared sources are read from `artifacts/core/shared/references/` whatever the layer of the skill. For the head snapshot they are read from the working tree, tracked files only, with the exec flag taken from the git index mode like any other file (normally `0`); for the base snapshot they are read from the merge-base revision (`git ls-tree` and blobs) in the same way. The same scheme applies on both sides, so the head and the base hash identically for identical content, and neither the hash nor the install reads or depends on any built CLI tree, nor on those trees being up to date. A virtual file takes part in the hash record of R35 exactly as a file of the skill directory, under its path `references/shared-<T>.md`, and is installed by R32 at that path. A skill that cites no topic has no virtual file, and its hash is unchanged. The snapshot SHALL be `invalid` (R35: the path or topic is named, no hash is computed and no model call is made) when: (a) a cited topic has no tracked file `artifacts/core/shared/references/<T>.md`; (b) the skill source directory holds, at the top level of `references/`, a tracked file whose name matches `shared-*.md` (the prefix is reserved, the same rule the build applies; the snapshot reads the git index, so a tracked file deleted in the working tree is absent from the snapshot and does not count); (c) a shared source file is an untracked file that is not git-ignored, or a symbolic link (index mode `120000`), by the rules R35 applies to every other hashed file; a git-ignored untracked shared source, and a tracked shared source deleted in the working tree, are treated as absent, case (a). The body of `SKILL.md` is extracted exactly as the build extracts it, line endings normalised to LF before the frontmatter is removed, so a `SKILL.md` stored with CRLF line endings yields the same cited topics in the snapshot as in the build; the implementation SHALL reuse the build's `citedTopics` function. When the snapshot read at the merge-base is `invalid`, the runner and the attestation check SHALL treat the skill as absent at the merge-base: it is selected as new, and its rate is not compared (R19). The sibling skills a skill refers to are NOT installed: R32 installs one skill, siblings are separate artifacts that an adopter installs separately, and installing them would make one skill's hash depend on another skill's content.
    Acceptance: for a skill whose body cites topic X, the head snapshot holds `references/shared-X.md` with the bytes of `artifacts/core/shared/references/X.md`, and the snapshot of the merge-base revision holds `references/shared-X.md` with the bytes of that file at the merge-base, even when the working-tree copy differs; editing `artifacts/core/shared/references/X.md` changes the content hash of the skill; the installed `<workspace>/.claude/skills/<name>/references/shared-X.md` is byte-identical to the hashed bytes; a topic named only in the frontmatter, or a topic never cited, adds no file; a skill citing no topic, for instance `pr-logbook`, has the same hash as without this requirement; a `SKILL.md` stored with CRLF line endings yields the same cited topics as the build (parity test against `citedTopics`); a cited topic without a source file, a skill source holding `references/shared-<anything>.md` at the top level of `references/`, and an untracked non-ignored or symlinked shared source each make the skill `invalid` with no hash and no model call, naming the path; no file under a CLI build tree is read.
52. **R52 (a `stale` attestation warns until the pull request is ready for review).** The attestation check of R37 SHALL read one engine-neutral input, the environment variable `CREWRIG_PR_DRAFT`, the one that spec 0168 (R9 to R11) defines for the spec linter; only the exact string `true` has an effect. When it is `true`, a `stale` outcome SHALL be reported as a warning: the finding line ends with the suffix `[warning]`, after a space, in place of `[blocking]`, the `stale` outcome does not make the run exit non-zero, and the reason is printed unchanged. Under any other value, including unset and empty, a `stale` outcome blocks as before. The outcome `invalid`, and the other outcomes of R37, are unaffected by the variable: `invalid` blocks whatever its value. The input is wired as follows. (a) `task ci:pre-push` SHALL export `CREWRIG_PR_DRAFT=true` to the task `skill-evals-attestation`, as it already does to `lint-specs` and to no other task, and SHALL still remove any ambient `CREWRIG_PR_DRAFT` from every task environment before it does so: a push is made before a pull request is ready for review, so the warning applies on that path whatever the caller exports. (b) In the GitHub pull-request pipeline, the job running the check SHALL set `CREWRIG_PR_DRAFT` from the draft state of the pull request, with the mapping of spec 0168 (`true` for a draft pull request, the empty string otherwise), and the workflow SHALL run on the `ready_for_review` and `converted_to_draft` transitions, as the existing triggers of `build.yml` already do, so that a pull request marked ready is checked again with `stale` blocking. (c) In the GitLab pipeline, the capability `skill-evals-attestation` of `ci/ci-capabilities.yml` SHALL declare `CREWRIG_PR_DRAFT: "$CI_MERGE_REQUEST_DRAFT"` as the capability `lint-specs` does, and the derived `.gitlab-ci.yml` SHALL be regenerated, so the drift check of spec 0049 stays green. (d) A run with no pull-request context leaves the variable unset and keeps the blocking behaviour. The check SHALL read no other variable to decide this, and SHALL NOT infer the draft state itself.
    Acceptance: with `CREWRIG_PR_DRAFT=true`, a skill whose `results.json` is stale (absent, or carrying another content hash) yields a `[warning]` line, exit 0; with the variable unset, empty or `false`, the same skill yields `[blocking]`, exit 1; with `true`, an `invalid` skill still yields `[blocking]`, exit 1, and a mix of one `stale` and one `invalid` skill exits 1 naming only the `invalid` one as blocking; `task ci:pre-push` runs the attestation task with `CREWRIG_PR_DRAFT=true` and every other task but `lint-specs` and the attestation without it, even when the caller exports it; the GitHub job and the GitLab capability carry the mapping and `check-ci-parity` passes.

## Scenarios

**Scenario:** invalid evals.json blocks before any model call

```text
Given a changed skill whose evals.json has two evals with id 1 and a skill_name that differs from the directory name
When  the runner validates the file
Then  it reports both violations with file and JSON path
And   it makes no model call and no judge call
And   the run exits non-zero with status invalid
```

**Scenario:** skill without evals warns and does not block by default

```text
Given a changed skill with no evals/ directory and missing-evals-blocking left at its default
When  the runner processes it
Then  the report shows status no-evals with a warning naming the skill
And   the run exits 0
```

**Scenario:** the blocking knob flips the same condition

```text
Given the same skill with no evals/ directory and missing-evals-blocking set to true
When  the runner processes it
Then  the run exits non-zero naming the skill
```

**Scenario:** judge outage is an error, not a pass

```text
Given credentials are present and the judge backend returns no verdict after its retries
When  the runner processes a changed skill
Then  the status is error
And   the run exits non-zero
```

**Scenario:** an over-budget plan is refused before any call

```text
Given a changed skill whose planned executor runs exceed max-executor-runs
When  the runner computes its plan
Then  no model call is made
And   the status is error with planned versus cap reported
And   the run exits non-zero
```

**Scenario:** a runtime cap stops the run

```text
Given a plan within both caps and retries that push the judge calls past max_calls
When  the cap would be exceeded
Then  the runner stops calling the model, reports the executor runs and judge calls used and exits non-zero with status error
```

**Scenario:** evals are not shipped

```text
Given a skill with an evals/ directory
When  the components are built for every CLI target
Then  no built skill directory contains an evals/ path
And   the built-components drift check passes
```

**Scenario:** runner tests need no key

```text
Given no API key and no network access
When  the runner's own tests run in mock mode
Then  they pass and every grading.json and probe.json they produce carries "mock": true
```

**Scenario:** stale attestation blocks

```text
Given a pull request changes scripts/ of a skill after its evals/results.json was written
And   CREWRIG_PR_DRAFT is not "true"
When  the attestation check runs
Then  the recorded content_hash differs from the current content hash
And   the status is stale, the check names the skill and the reason, and exits non-zero
And   no model call is made
```

**Scenario:** fresh attestation passes

```text
Given a pull request changes a skill's SKILL.md and its evals/results.json records the current content hash with status pass
When  the attestation check runs with no credential variable set
Then  the status is pass and the check exits 0
```

**Scenario:** mock results are stale

```text
Given a changed skill whose evals/results.json carries "mock": true
When  the attestation check runs
Then  the status is stale and the check exits non-zero
```

**Scenario:** changed-skill selection follows the content hash

```text
Given a branch that edits one line of a skill's references/ file and another skill's evals/results.json only
When  the contributor runs task skill-evals -- --changed
Then  the first skill is selected and the second is not
```

**Scenario:** the hash ignores the filesystem mode

```text
Given the same skill checked out with core.fileMode=false, or on a filesystem without permission bits
When  the content hash is computed
Then  it equals the hash computed on a Linux checkout holding the same index modes and bytes
```

**Scenario:** an untracked file makes the skill invalid, an ignored file does not

```text
Given a changed skill with a new, never-added, non-ignored file scripts/helper.sh
When  the runner or the attestation check examines it
Then  the status is invalid naming scripts/helper.sh with a message to git add it
And   no hash is computed and no model call is made

Given the same skill with only a git-ignored scripts/__pycache__/x.pyc and a .DS_Store
When  the content hash is computed
Then  the skill is not invalid, the hash equals the hash without those files, and neither file is installed
```

**Scenario:** the token is never sent to the Messages API

```text
Given only CLAUDE_CODE_OAUTH_TOKEN is set and the judge configuration is left at its default
When  the runner judges an expectation
Then  the judge's model call is made by headless claude -p
And   no request is sent to the Messages API with the token
```

**Scenario:** a judge configuration that would send the subscription credential is refused

```text
Given a contributor override that sets the judge backend to claude-code in oauth mode, or sets api_key_env to CLAUDE_CODE_OAUTH_TOKEN
When  the contributor runs task skill-evals -- pr-logbook
Then  no model call is made
And   the message names the backend or variable and says it would send the subscription credential to the Messages API
And   the run exits 3
```

**Scenario:** an API key alone authenticates the judge

```text
Given only ANTHROPIC_API_KEY is set, --use-api-key is given and no judge-specific key variable
When  the runner judges an expectation
Then  the judge's model call is made by headless claude -p, whose environment holds that key as its only credential variable
```

**Scenario:** an evals.json change requires a fresh attestation

```text
Given a pull request that modifies only a skill's evals/evals.json, whose results file records the previous content hash
When  the attestation check runs
Then  the skill is checked, its status is stale and the check exits non-zero
```

**Scenario:** an unrecognised status is stale

```text
Given a changed skill whose results file carries the current content hash and the status "error"
When  the attestation check runs
Then  the status is stale and the check exits non-zero
```

**Scenario:** a symlink makes the skill invalid

```text
Given a changed skill with a symbolic link under scripts/
When  the runner or the attestation check examines it
Then  the status is invalid naming the path, no hash is computed and no model call is made
```

**Scenario:** a limit-ended run without a result record is not an error

```text
Given a mock executor run killed at the wall-clock limit that leaves no result record
When  the runner grades it
Then  its cost is unknown and it is graded on its partial output under requirement 27
And   the skill's status is not error and the results file records cost_usd null
```

**Scenario:** a limit hit is graded on partial output

```text
Given an executor run that reaches the 300 second wall-clock limit after producing part of its output
When  the runner grades that run
Then  grading.json reflects the partial output
And   metrics.json names the wall-clock limit
And   the eval counts in the eval pass rate and the skill's status is not error
```

**Scenario:** evals are not installed with the skill

```text
Given a skill with SKILL.md, scripts/ and evals/
When  the runner installs it for a run
Then  the installed directory (<workspace>/.claude/skills/<name>/) holds SKILL.md and scripts/ and no evals/ path
```

**Scenario:** a pull request touching no skill content runs the check and nothing blocks

```text
Given a pull request that changes only docs/ and no file under any skill's source directory
When  the skill-evals-attestation capability runs on that pull request
Then  the check either is not selected, because its path filter matches no changed file, or runs and
      computes no stale attestation, since no skill's content hash differs from the base
And   it exits 0 and reports nothing to block, with no warning
```

**Scenario:** a contributor who is not logged in exits 3

```text
Given neither CLAUDE_CODE_OAUTH_TOKEN nor --use-api-key is given, mock mode is off, and claude auth status reports loggedIn false
When  the contributor runs task skill-evals -- pr-logbook
Then  no model call is made
And   the message tells the contributor to run claude and log in
And   the run exits 3, and no results file is written
```

**Scenario:** an API key that was not requested is ignored and named

```text
Given ANTHROPIC_API_KEY is set, --use-api-key is not given, no token is set and claude auth status reports loggedIn false
When  the contributor runs task skill-evals -- pr-logbook
Then  no model call is made and the run exits 3
And   the message says the key exists but was not requested, and names --use-api-key
```

**Scenario:** the unrequested key never reaches a child

```text
Given ANTHROPIC_API_KEY is set, --use-api-key is not given, and claude auth status reports loggedIn true
When  the runner probes the login, runs an executor run and makes a judge call
Then  none of the three children has ANTHROPIC_API_KEY in its environment
And   the report names the logged-in session as the credential source
```

**Scenario:** the explicit opt-in selects the key

```text
Given ANTHROPIC_API_KEY is set and the contributor passes --use-api-key
When  the runner runs
Then  the executor child and the judge child each receive that key as their only credential variable
And   the report names ANTHROPIC_API_KEY (--use-api-key) as the credential source
```

**Scenario:** a logged-in contributor needs no variable

```text
Given no token is set, --use-api-key is not given and claude auth status reports loggedIn true
When  the contributor runs task skill-evals -- pr-logbook
Then  the run proceeds, the executor and the judge use the logged-in session
And   the report names the logged-in Claude Code session as the credential source
And   no credential variable is present in the child's environment
```

**Scenario:** the judge follows the credential source

```text
Given no judge override
When  the runner prepares its judge calls with a logged-in session and no variable, or with only CLAUDE_CODE_OAUTH_TOKEN
Then  its effective judge configuration, in a directory of its own, selects the headless-claude backend
And   with ANTHROPIC_API_KEY set and --use-api-key it selects the same backend
```

**Scenario:** the subscription credential is never sent to the Messages API, in session mode either

```text
Given a logged-in session and no variable, and the judge configuration left at its default
When  the runner judges an expectation
Then  the judge's model call is made by headless claude -p
And   no request is sent to the Messages API
```

**Scenario:** the run is isolated by flags and keeps the real home

```text
Given a contributor whose real HOME holds user settings, hooks, a CLAUDE.md and a user-scope skill
When  the runner starts an executor run and a judge call
Then  each claude child receives --setting-sources project, --strict-mcp-config and --no-session-persistence, and no --bare
And   each child's HOME is the contributor's own HOME, not a temporary directory
And   no variable outside the allowlist of requirement 42 reaches the child
```

**Scenario:** the login probe never leaks the account

```text
Given claude auth status prints the account's e-mail address and organisation alongside loggedIn
When  the runner probes the login, whether it succeeds or fails
Then  neither the runner's output nor any written file contains that e-mail address or organisation
```

**Scenario:** one run and one judge call per eval

```text
Given a skill with 3 evals, two of them with expectations, and no probes, logged in to Claude Code
When  the contributor runs task skill-evals -- pr-logbook
Then  3 executor runs are made, each with the skill installed, and no run without it or on the base revision
And   the judge is called twice, once per eval with expectations, each call carrying all that eval's expectations
And   every claude argv holds --model sonnet and --effort medium
```

**Scenario:** the alias resolves to another family

```text
Given the CLI answers the sonnet alias with a model that is not a Sonnet
When  the contributor runs task skill-evals -- pr-logbook
Then  the status is error and the message names the model that answered
And   the transcript of the paid run is kept and no evals/results.json is written
```

**Scenario:** the base score comes from another model

```text
Given a merge-base results file that records an older Sonnet than the one that answers today
When  the run completes
Then  evals/results.json records the identifier that answered, not the alias
And   the report says that the base used another model and that part of the difference may come from it
And   the attestation check does not compare the models
```

**Scenario:** the judge answer maps to each expectation

```text
Given an eval with three expectations and a judge answer that passes the first with a verbatim excerpt, fails the second and says nothing of the third
When  the runner records the eval
Then  grading.json holds passed, failed and failed in file order, the third saying the judge gave no verdict
And   the eval fails
```

**Scenario:** a probe that should trigger observes the skill load

```text
Given a probe {query, should_trigger: true} and a stub claude that emits a Skill call naming the skill
When  the runner executes the probe
Then  the run has only the Skill tool and a turn bound of one
And   probe.json records observed true and passed true, and no judge call is made
```

**Scenario:** a probe that should not trigger passes on plain text

```text
Given a probe {query, should_trigger: false} and a stub claude that answers with text only
When  the runner executes the probe
Then  probe.json records observed false and passed true
```

**Scenario:** the turn bound is the early stop, not a failure

```text
Given a should_trigger probe whose run ends with the result error_max_turns after the Skill call and carries a cost
When  the runner records the probe
Then  the probe passes, its metrics.json carries no limit tag and its cost, and the skill's status is not error
```

**Scenario:** the pass rate decides pass or fail

```text
Given a skill with 4 evals of which 3 pass and 4 probes that all pass, and fail-blocking at its default
When  the runner reports it
Then  the eval pass rate is 0.75 against the threshold 0.8 and the status is fail
And   the run exits 0 and evals/results.json is written with status fail
```

**Scenario:** the threshold boundary passes

```text
Given 5 evals of which 4 pass and 5 probes of which 4 pass
When  the runner reports the skill
Then  both rates are 0.8 and the status is pass
```

**Scenario:** probes cannot mask failing evals

```text
Given a skill with 2 evals that both fail and 10 probes that all pass
When  the runner reports it
Then  the eval pass rate is 0 and the status is fail
And   evals/results.json records eval_pass_rate 0 and probe_pass_rate 1.0
```

**Scenario:** a low probe rate fails the skill

```text
Given a skill with 5 evals that all pass and 5 probes of which 3 pass
When  the runner reports it
Then  the probe pass rate is 0.6 and the status is fail
```

**Scenario:** skill_loaded is recorded and not scored

```text
Given an eval run in which the agent never calls the Skill tool and the eval passes
When  the runner records it
Then  metrics.json holds skill_loaded false, the eval is still passed, and the report counts the eval runs that loaded the skill
```

**Scenario:** the fail-blocking knob flips the same condition

```text
Given the same skill and fail-blocking set to true
When  the runner reports it, or the attestation check reads the recorded fail
Then  the run or the check exits non-zero naming the skill
```

**Scenario:** regression is a free comparison with the recorded base

```text
Given the merge-base holds an evals/results.json recording eval_pass_rate 0.90 for the skill, and the head eval pass rate is 0.80
When  the runner compares them with the default tolerance of 0.05
Then  the status is regression, naming the skill, 0.90, 0.80, the difference and the tolerance
And   no run is made on the base revision, and the run exits 0 unless regression-blocking is true
```

**Scenario:** a skill with no base results is new

```text
Given the merge-base holds no evals/results.json for the skill, or one of the former shape
When  the runner reports the skill
Then  the base eval pass rate is n/a and a line says the skill is new and not compared
And   the status is pass or fail on the threshold alone
```

**Scenario:** a with-skill run can execute the skill's scripts

```text
Given a skill whose scripts/ holds a script and an eval whose expectation can only be met by running it
When  the runner performs the run
Then  the agent runs the script and the expectation passes
```

**Scenario:** deterministic checks run before the one judge call

```text
Given an eval with a file_exists check that fails and two expectations
When  the runner grades the run
Then  the failed check appears first in grading.json with its observed value as evidence
And   the judge is called once, for the two expectations together
```

**Scenario:** an unsupported PASS is rejected

```text
Given the judge answers PASS for an expectation with an excerpt absent from the run's output, or with the evidence "ok"
When  the runner records the expectation
Then  passed is false and the evidence states the verdict was unsupported
```

**Scenario:** the plan counts evals and probes

```text
Given a skill with 3 evals, two with expectations, and 5 probes
When  the runner plans it
Then  8 executor runs and at most 3 judge calls are planned, against max-executor-runs 20 and max_calls 20
And   with 21 evals and probes the plan is refused before any model call
```

**Scenario:** an evals-only change plans one run per case

```text
Given a skill whose only change is evals/evals.json, with 2 evals and 1 probe
When  the contributor runs task skill-evals -- --changed
Then  the skill is selected and 3 executor runs are planned
And   evals/results.json is written
```

**Scenario:** the attestation reads the new shape

```text
Given a changed skill whose results file carries the current content hash, the keys of requirement 36 and status pass
When  the attestation check runs with no credential variable set
Then  the status is pass and the check exits 0
And   a results file with a benchmark key or the status new is stale and the check exits non-zero
```

**Scenario:** the executable bit still changes the content hash

```text
Given a skill with a tracked script at index mode 100644 whose mode is changed to 100755 with the bytes unchanged
When  the content hash is computed
Then  it changes, and a results file recording the previous hash is stale
```

**Scenario:** the skill is installed at project scope in the workspace

```text
Given a skill with SKILL.md, scripts/, references/, assets/ and evals/
When  the runner performs an eval run or a probe run
Then  the workspace holds .claude/skills/<name>/ with SKILL.md, scripts/, references/ and assets/ and no evals/ path
And   the workspace is a temporary directory outside any repository and outside HOME
And   the run's outputs/ holds no path under .claude/
```

**Scenario:** a bullet list joined onto one line is accepted

```text
Given a produced spec holds "### Failure path: service error mid-export", then a blank line, then the bullets "- **Given** the widgets service fails after part of the list has been retrieved" and "- **When** the caller runs `widgets export --out widgets.csv` and no such file existed"
And   the judge answers PASS with the evidence "### Failure path: service error mid-export - **Given** the widgets service fails after part of the list has been retrieved - **When** the caller runs `widgets export --out widgets.csv`"
When  the evidence is validated against the run
Then  it is valid by rule 2 and the expectation is recorded passed: true
```

**Scenario:** an ellipsis between two real excerpts is accepted

```text
Given a produced spec holds "### Failure path: service failure" and, a few lines later, "- **Then** the command prints a clear error, exits with a non-zero status, and no `widgets.csv` exists (or, if one existed before, it is unchanged)."
And   the judge answers PASS with the evidence "### Failure path: service failure ... **Then** the command prints a clear error, exits with a non-zero status, and no `widgets.csv` exists (or, if one existed before, it is unchanged)."
When  the evidence is validated
Then  it is valid by rule 2
```

**Scenario:** a real excerpt inside commentary is accepted, a pure paraphrase is not

```text
Given a produced spec whose out-of-scope list holds "Extra columns, column selection, filtering, sorting or date-range options."
When  the judge's evidence is "The only columns are `id,name,owner,created_at` and the only option is `--out`, both from the ticket. The out-of-scope list states 'Extra columns, column selection, filtering, sorting or date-range options.'"
Then  it is valid by rule 3 (the longest verbatim run is 61 of 159 letters and digits, 0.38)
But   when the evidence is only "The spec adds no extra columns, no column selection, no filtering, sorting or date-range options beyond the ticket"
Then  it is unsupported
```

**Scenario:** a fabricated quote is rejected

```text
Given the recorded fixtures of the three flakes above
When  one word of a real excerpt is changed, or the second piece of an ellipsis quote is invented, or the pieces are put in the wrong order, or a verbatim run of 39 letters and digits is surrounded by invented text
Then  the validator reports the evidence as unsupported and the expectation is recorded passed: false with evidence stating that the verdict was unsupported
```

**Scenario:** a real run inside a much longer invented claim is rejected

```text
Given a produced spec holding the heading "### Failure path: existing file preserved" and the line "- **Given** `widgets.csv` already exists with prior content", 76 letters and digits in all as one run of the file
When  the judge's evidence is that run followed by about 300 letters and digits of invented claims about behaviour the spec does not state
Then  the run is at least 40 letters and digits but about 0.20 of the evidence, below EVIDENCE_WINDOW_SHARE, and the evidence is unsupported
```

**Scenario:** nothing the exact rule accepted is rejected

```text
Given the evidence test suite written for the exact rule
When  it runs against the new validator
Then  every case passes unchanged, including "abcdefghijkl and nothing else" and "twelve chars" being unsupported
```

**Scenario:** a short quote with one altered word is rejected

```text
Given a produced spec that holds "Given the widgets service fails after part of the list"
When  the judge's evidence reads "Given the widgets service succeeds after part of the list"
Then  the longest verbatim run is 22 letters and digits, below 40, and the evidence is unsupported
```

**Scenario:** a skill citing a shared topic is measured as shipped

```text
Given a skill whose SKILL.md body cites the topic "finding-class-taxonomy" and whose source holds no references/shared- file
When  the runner reads the snapshot, hashes it and installs it for a with_skill run
Then  the snapshot holds references/shared-finding-class-taxonomy.md with the bytes of artifacts/core/shared/references/finding-class-taxonomy.md
And   the installed skill holds that file with the same bytes, and the hash covers it
```

**Scenario:** a cited topic has no source

```text
Given a skill whose SKILL.md body cites a topic with no tracked file under artifacts/core/shared/references/
When  the runner reads the snapshot
Then  the skill is invalid, the topic is named, no hash is computed and no model call is made
```

**Scenario:** a stale attestation warns on a draft pull request

```text
Given a skill whose SKILL.md changed and whose evals/results.json records another content hash
And   CREWRIG_PR_DRAFT is "true"
When  the attestation check runs
Then  the finding line ends with "[warning]" and the run exits 0
```

**Scenario:** a stale attestation blocks on a ready pull request or with no pull-request context

```text
Given the same skill
And   CREWRIG_PR_DRAFT is unset, empty or "false"
When  the attestation check runs
Then  the finding line ends with "[blocking]" and the run exits 1
```

**Scenario:** an invalid skill blocks on a draft pull request

```text
Given a skill whose evals.json is invalid and CREWRIG_PR_DRAFT is "true"
When  the attestation check runs
Then  the finding line ends with "[blocking]" and the run exits 1
```

## Out of scope

- The authoring standard, `check-skill-quality.ts` and any rule on what a good eval contains (issue #1848); that work refers to the contract in R1 to R6.
- Writing `evals/evals.json` for any existing skill; that belongs to the migration waves (issues #1852 to #1855).
- Evals for agents and commands, and evals of a skill's `scripts/` beyond the `exit_code` check.
- No scheduled run, no history of results and no dashboards; the one committed `evals/results.json` is the baseline of R19.
- Per-skill cost breakdown in the usage dashboard; cost is attributed to the ticket only (R23).
- Loading the output layout of R10 in skill-creator's results viewer: the viewer reads a paired benchmark, and this runner makes no paired runs.
- Vendoring or porting skill-creator's Python scripts or its description-optimization loop.
- Changing the judge library's three-call quorum, its existing drivers or the end-to-end suites that call it, beyond R15 (the additional driver and a single-call entry point are permitted there; the runner does not use the quorum).
- Flipping `missing-evals-blocking`, `regression-blocking` or `fail-blocking` to true; each is a later in-place amendment of this spec (the first once the migration waves land, the second once the tolerance is calibrated on the `pr-logbook` pilot, issue #1852).
- Running or re-running evals in CI under any trigger; verifying that a results file was produced by the runner (signing, provenance, re-execution); CI-side execution settings such as a job timeout sized for runner execution.
- Measuring the skill's contribution against a run without it (`skill_loaded` of requirement 48 is the only indication) and measuring trigger quality against competing skills (requirement 45).
- A second judge call to obtain a verbatim quote, a change to the judge prompt, and any change to the judge library `tests/e2e/lib/llm_judge.ts`.
- Any change to the shape of `grading.json` beyond requirement 50, or of `results.json`.
- Proving that a quoted excerpt entails the expectation: the rule checks grounding, as before.
- Re-measuring any skill, and refreshing any committed results file.
- Any change to the matching rules or their figures (requirement 49).
- Installing sibling skills (for instance `pr-reviewer` for `architect`): R32 defines the install of one skill, siblings are installed separately by an adopter, and installing them would change the isolation contract and make one skill's hash depend on another's content. A skill that needs a sibling carries the operative text itself, as #1915 does with one operative sentence beside each shared citation.
- Building the CLI trees, reading them, or any change to the build (`scripts/lib/build-components/`).
- Re-measuring the skills whose content hash changes through requirement 51, or any hash-scheme versioning or attestation migration.
- Requiring a confirmed regression (a second run, or a re-run of the failing evals) before a recorded `regression` blocks.
- Any change to `no-evals`, `fail` or `regression` handling, to the content hash or to the runner.
- Any other task of `ci:pre-push` receiving the draft signal.

## Open questions

None.
