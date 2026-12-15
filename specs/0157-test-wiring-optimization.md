---
id: "0157"
slug: test-wiring-optimization
status: implemented
complexity: standard
interaction-mode: MINIMAL
related-issue: 939
version: 2.0.0
---

# test-wiring job optimization

## Intent

The `test-wiring` CI job completes in well under two minutes. The `Check Test Strays` step, which today takes about eight minutes by serially executing all 74 test suites just to scan their output for stray `command not found` errors, runs a static syntax check of every test suite and executes none. A stray command in a suite is detected once, in the job that owns the suite. A contributor editing one or two test suites sees the `Check Test Strays` step finish in seconds.

## Requirements

1. The `test-wiring` job's `Check Test Strays` step SHALL complete in under two seconds, matching spec 0170 delta-01 requirement R9.
2. **R2 — removed** (see #1445).
3. **R3 — removed** (see #1445).
4. **R4 — removed** (see #1445).
5. **R5 — removed** (see #1445).
6. **R6 — removed** (see #1445).
7. **R7 — removed** (see #1445).
8. The change SHALL preserve the GitHub-GitLab parity contract (spec 0049): `.github/workflows/build.yml` and the generated `.gitlab-ci.yml` SHALL be updated symmetrically, and `scripts/check-ci-parity.sh` SHALL remain green.
9. The behavior of the other `test-wiring` steps (`Check Test Wiring`, `Test Check Test Wiring`, `Test Check Test Strays`, `Test Worktree Git Guard`) SHALL be unchanged, except that the three steps that execute a test suite are checked for strays as suite commands under spec 0170 delta-01 requirements R10 and R11.
10. The stray verdict of a changed test suite SHALL be produced by the job that owns the suite, as specified by spec 0170 delta-01 requirements R10 and R11, and SHALL NOT be produced by the `Check Test Strays` step.

## Scenarios

**Scenario:** no test suites changed

Given any pull request, whatever files it changes
When the `Check Test Strays` step runs
Then it performs no suite execution and completes in under two seconds

## Out of scope

- Changing the logic or behavior of the other `test-wiring` steps.
- Changing the `check-test-wiring.sh` script or its wiring registry.
- Introducing new checks or new test coverage.
- Reducing the number or frequency of checks performed elsewhere in the pipeline.
- Optimizing the runtime of individual heavy test suites (e.g. `test-mcp-daemon.sh`, `test-component-tier-resolution.sh`) — only the strays-scan scheduling changes.
- Migrating the CI to a different engine or runner provider.

## Open questions

- None.
